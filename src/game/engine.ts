import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SoundEngine } from './audio';
import {
  buildCoastalPinePrototypes,
  buildCorrugatedGuardrailGeometry,
  buildHillsideShrubGeometry,
  buildMountainRangeGeometry,
  createRetroVehicle,
  createSkaterRig,
  createToriiGate,
  preloadVehicleAssets,
  updateSkaterPose,
  type SkaterRig,
  type TreePrototype,
  type VehicleKind,
} from './models';
import {
  bakeSkyTexture,
  createAsphaltPBRMaps,
  createBarkMaps,
  createBarrierTexture,
  createChevronTexture,
  createContactShadowTexture,
  createCurbTexture,
  createDropletStreakTexture,
  createFoliageClusterTexture,
  createFoliageMaterial,
  createGrassTerrainMaps,
  createHillsideTerrainMaterial,
  createMountainMaterial,
  createOceanMaterial,
  createRoosterTailTexture,
  createSeamlessNoiseTexture,
  createSkyDisplayMaterial,
  createWakeFoamTexture,
  createWaterFanTexture,
  createWaterSheetMaterial,
  createWetRoadMaterial,
  type AsphaltPBRMaps,
} from './shaders';
import { buildTrack, type TrackData } from './tracks';
import {
  TRACK_PALETTES,
  type FinishSummary,
  type GamePhase,
  type HudPopup,
  type HudSnapshot,
  type TrackId,
} from './types';

export type LoadProgressCallback = (percent: number, label: string) => void;

// Layer 0 = main camera (all objects), Layer 1 = planar mirror reflection (hero sky-reflecting objects only!)
const REFLECT_LAYER = 1;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function enableReflectLayer(obj: THREE.Object3D, skip?: Set<THREE.Object3D>): void {
  obj.traverse((child) => {
    if (skip && skip.has(child)) return;
    child.layers.enable(REFLECT_LAYER);
  });
}

interface TrafficCar {
  group: THREE.Group;
  wheels: THREE.Object3D[];
  wheelRadius: number;
  shadow: THREE.Mesh;
  s: number;
  lateral: number;
  speed: number;
  width: number;
  length: number;
  kind: VehicleKind;
  closePassed: boolean;
  hit: boolean;
}

interface DropletParticle {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  width: number;
  baseLen: number;
}

interface WakeSegment {
  alive: boolean;
  pos: THREE.Vector3;
  yaw: number;
  age: number;
  life: number;
  width: number;
  length: number;
}

const BEST_TIME_KEY = 'aoi_slope_best_times_v1';

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function loadBestTimes(): Partial<Record<TrackId, number>> {
  try {
    const raw = window.localStorage.getItem(BEST_TIME_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveBestTime(trackId: TrackId, timeSec: number): void {
  try {
    const map = loadBestTimes();
    map[trackId] = timeSec;
    window.localStorage.setItem(BEST_TIME_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export class SkateGameEngine {
  private container: HTMLElement;
  private onHudUpdate: (snap: HudSnapshot) => void;
  private isSoftwareGl: boolean;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private mirrorCamera!: THREE.PerspectiveCamera;
  private mirrorRT!: THREE.WebGLRenderTarget;
  private mirrorClipPlane = new THREE.Plane();
  private pmremGenerator!: THREE.PMREMGenerator;

  private audio = new SoundEngine();

  // Track & world groups
  private trackId: TrackId = 'coastal';
  private track!: TrackData;
  private worldGroup = new THREE.Group();
  private skyMesh!: THREE.Mesh;
  private skyMat!: THREE.ShaderMaterial;
  private skyRT: THREE.WebGLRenderTarget | null = null;
  private bakedSkyTrackId: TrackId | null = null;
  private roadNoiseTex: THREE.DataTexture | null = null;
  private _prevCarShadowVis: boolean[] = [];
  private oceanMesh!: THREE.Mesh;
  private oceanMat!: THREE.ShaderMaterial;
  private roadMesh!: THREE.Mesh;
  private wetRoadMat!: THREE.ShaderMaterial;
  private foliageMat!: THREE.ShaderMaterial;
  private keyLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private contactShadowTex!: THREE.CanvasTexture;
  private barrierTex!: THREE.CanvasTexture;
  private fanTex!: THREE.CanvasTexture;
  private roosterTex!: THREE.CanvasTexture;
  private dropletTex!: THREE.CanvasTexture;
  private wakeTex!: THREE.CanvasTexture;
  private chevRightTex: THREE.CanvasTexture | null = null;
  private chevLeftTex: THREE.CanvasTexture | null = null;
  private asphaltMaps: AsphaltPBRMaps | null = null;
  private grassMaps: { albedoMap: THREE.CanvasTexture; normalMap: THREE.CanvasTexture; dispose: () => void } | null = null;
  private barkMaps: { albedoMap: THREE.CanvasTexture; normalMap: THREE.CanvasTexture; dispose: () => void } | null = null;
  private foliageTex: THREE.CanvasTexture | null = null;
  private curbTex: THREE.CanvasTexture | null = null;
  private treeProtos: TreePrototype[] = [];
  private shrubGeo: THREE.BufferGeometry | null = null;
  private maxAnisotropy = 1;
  private tabHidden = false;
  private engineStarted = false;

  // Characters
  private playerRig!: SkaterRig;
  private rivalRig!: SkaterRig;

  // Dynamic entities
  private hazardMeshes = new Map<number, THREE.Group>();
  private traffic: TrafficCar[] = [];

  // Non-circular AAA Anime Water Spray & V-Wake System (zero circles, dots, or spheres!)
  private waterFxGroup = new THREE.Group();
  private fanLeft!: THREE.Mesh;
  private fanRight!: THREE.Mesh;
  private fanFrontLeft!: THREE.Mesh;
  private fanFrontRight!: THREE.Mesh;
  private fanLeftMat!: THREE.ShaderMaterial;
  private fanRightMat!: THREE.ShaderMaterial;
  private fanFrontLeftMat!: THREE.ShaderMaterial;
  private fanFrontRightMat!: THREE.ShaderMaterial;
  private fanIntensity = 0;

  private roosterMesh!: THREE.Mesh;
  private roosterMat!: THREE.ShaderMaterial;
  private roosterIntensity = 0;

  private dropletInst!: THREE.InstancedMesh;
  private droplets: DropletParticle[] = [];
  private dropletAlphas!: Float32Array;
  private readonly dropletMax = 320;
  private dropletCursor = 0;

  private wakeInst!: THREE.InstancedMesh;
  private wakes: WakeSegment[] = [];
  private wakeAlphas!: Float32Array;
  private readonly wakeMax = 180;
  private wakeCursor = 0;
  private wakeSpawnTimer = 0;

  // Simulation state
  private phase: GamePhase = 'title';
  private totalElapsed = 0;
  private raceTime = 0;
  private playerS = 6;
  private playerLat = 0.0;
  private playerLatVel = 0;
  private playerSpeed = 12; // m/s (1 m/s = 3.6 km/h)
  private playerY = 0;      // jump height above road
  private playerVy = 0;
  private airborne = false;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private airTime = 0;
  private trickType: 'none' | 'kickflip' | 'varial' = 'none';
  private trickCounter = 0;
  private clearedHazardThisJump = false;

  // Slide state
  private sliding = false;
  private slideDir = 1;
  private slidePointsAcc = 0;
  private slideTimeAcc = 0;

  // Score, combo & popups
  private score = 0;
  private combo = 1;
  private comboTimer = 0;
  private tricksLanded = 0;
  private popups: HudPopup[] = [];
  private nextPopupId = 1;
  private finishSummary: FinishSummary | null = null;

  // Rival state
  private rivalS = 14;
  private rivalLat = -1.6;
  private rivalSpeed = 17;
  private rivalWasAhead = true;
  private overtakeCooldown = 0;
  private rivalFinishTime: number | null = null;

  // Feel: hitstop, shake, invulnerability, camera smoothing
  private hitstopTimer = 0;
  private shakeTimer = 0;
  private shakeMag = 0;
  private invulnTimer = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camRoll = 0;
  private camFov = 62;
  private victoryOrbitAngle = 0;
  private inPuddle = false;
  private lastHudEmit = 0;
  private lastFrameTs = 0;
  private frameId = 0;
  private disposed = false;

  // Input state
  private held = {
    left: false,
    right: false,
    up: false,
    slide: false,
  };
  private touchHeld = {
    left: false,
    right: false,
    up: false,
    slide: false,
  };
  private touchSteer = 0;

  // Reusable zero-GC math scratch objects
  private _pos = new THREE.Vector3();
  private _tan = new THREE.Vector3();
  private _right = new THREE.Vector3();
  private _up = new THREE.Vector3(0, 1, 0);
  private _rPos = new THREE.Vector3();
  private _rTan = new THREE.Vector3();
  private _rRight = new THREE.Vector3();
  private _lookTarget = new THREE.Vector3();
  private _camFwd = new THREE.Vector3();
  private _camUp = new THREE.Vector3();
  private _camPosRef = new THREE.Vector3();
  private _planePt = new THREE.Vector3();
  private _planeN = new THREE.Vector3();
  private _mEye = new THREE.Vector3();
  private _mLook = new THREE.Vector3();
  private _mUp = new THREE.Vector3();
  private _tmp = new THREE.Vector3();
  private _tmp2 = new THREE.Vector3();
  private _sunDir = new THREE.Vector3();
  private _clearCol = new THREE.Color();
  private _mat4 = new THREE.Matrix4();
  private _dummy = new THREE.Object3D();
  private _fxQuat = new THREE.Quaternion();
  private _xAxis = new THREE.Vector3(1, 0, 0);
  private _yAxis = new THREE.Vector3(0, 1, 0);
  private _camDesired = new THREE.Vector3();
  private _camLookTmp = new THREE.Vector3();
  private _shTarget = new THREE.Vector3();
  private _shRight = new THREE.Vector3();
  private _shUp = new THREE.Vector3();
  private _tmpQuat = new THREE.Quaternion();
  private _tmpScale = new THREE.Vector3();
  private _tmpEuler = new THREE.Euler();
  private _tmpColor = new THREE.Color();

  public static async createAsync(
    container: HTMLElement,
    onHudUpdate: (snap: HudSnapshot) => void,
    onProgress?: LoadProgressCallback
  ): Promise<SkateGameEngine> {
    const engine = new SkateGameEngine(container, onHudUpdate, true);
    const report = (pct: number, label: string) => {
      if (onProgress && !engine.disposed) onProgress(Math.round(pct), label);
    };

    // Stage 0–15%: Renderer, tone mapping, lighting, shadow rig & smart mirror RT
    report(4, 'Initializing WebGL renderer...');
    await nextFrame();
    if (engine.disposed) return engine;
    engine.initRendererAndLights();
    report(15, 'Lighting & shadow rig ready');
    await nextFrame();
    if (engine.disposed) return engine;

    // Stage 15–35%: Generate & cache all high-res procedural PBR textures
    report(20, 'Painting wet asphalt & terrain textures...');
    await nextFrame();
    if (engine.disposed) return engine;
    engine.initCoreTextures();
    report(28, 'Caching foliage & vehicle textures...');
    await nextFrame();
    if (engine.disposed) return engine;
    engine.initWorldTextures();
    preloadVehicleAssets(engine.maxAnisotropy);
    report(35, 'Textures cached at max clarity');
    await nextFrame();
    if (engine.disposed) return engine;

    // Stage 35–55%: Track spline, wet-road puddle shader, sky dome, clouds, ocean & mountains
    report(40, 'Sculpting coastal road & sky dome...');
    await nextFrame();
    if (engine.disposed) return engine;
    engine.setupSkyAndOcean();
    engine.scene.add(engine.worldGroup);
    engine.trackId = 'coastal';
    const pal = TRACK_PALETTES[engine.trackId];
    engine.track = buildTrack(engine.trackId);
    engine.applyTrackPalette(pal);
    engine.clearWorldGroup();
    engine.buildRoadAndTerrain(pal);
    report(55, 'Wet road & clouds built');
    await nextFrame();
    if (engine.disposed) return engine;

    // Stage 55–75%: Instanced pine forest, shrubs, guardrail, utility poles, power lines, signs & Torii gate
    report(62, 'Planting coastal pines & props...');
    await nextFrame();
    if (engine.disposed) return engine;
    engine.buildRoadsideProps(pal);
    report(75, 'Guardrail, wires & Torii placed');
    await nextFrame();
    if (engine.disposed) return engine;

    // Stage 75–90%: Characters, skateboards, traffic pool, instanced cones/barriers & spray particles
    report(80, 'Rigging skaters & retro vehicles...');
    await nextFrame();
    if (engine.disposed) return engine;
    engine.initCharactersAndSpray(pal);
    engine.buildHazards();
    engine.spawnTraffic();
    engine.resetRunState();
    engine.positionActors(0.016);
    engine.snapCameraToStart();
    report(90, 'World & characters ready');
    await nextFrame();
    if (engine.disposed) return engine;

    // Stage 90–98%: Shader pre-compilation & 2 hidden warm-up render frames (including planar reflection pass!)
    report(93, 'Compiling shaders & reflections...');
    await nextFrame();
    if (engine.disposed) return engine;
    if (!engine.isSoftwareGl) {
      engine.renderer.compile(engine.scene, engine.camera);
    }
    engine.updateUniformsAndShadow();
    engine.renderMirrorReflection();
    engine.renderer.render(engine.scene, engine.camera);
    report(96, 'Warming mirror render target...');
    await nextFrame();
    if (engine.disposed) return engine;
    engine.renderMirrorReflection();
    engine.renderer.render(engine.scene, engine.camera);
    report(98, 'Shaders warmed up');
    await nextFrame();
    if (engine.disposed) return engine;

    // Stage 98–100%: Audio synth ready (unlocks on click), bind events & kick off live scenic loop
    engine.bindEvents();
    engine.emitHud(true);
    engine.lastFrameTs = performance.now();
    engine.engineStarted = true;
    report(100, 'Ready to ride');
    engine.scheduleNextFrame();
    return engine;
  }

  constructor(container: HTMLElement, onHudUpdate: (snap: HudSnapshot) => void, deferInit = false) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareGl();

    if (!deferInit) {
      this.initRendererAndLights();
      this.initCoreTextures();
      this.initWorldTextures();
      preloadVehicleAssets(this.maxAnisotropy);
      this.setupSkyAndOcean();
      this.scene.add(this.worldGroup);
      this.initCharactersAndSpray(TRACK_PALETTES[this.trackId]);
      this.loadTrack('coastal');
      this.bindEvents();
      if (!this.isSoftwareGl) {
        this.renderer.compile(this.scene, this.camera);
      }
      this.emitHud(true);
      this.lastFrameTs = performance.now();
      this.engineStarted = true;
      this.scheduleNextFrame();
    }
  }

  private getMirrorRTSize(): { w: number; h: number } {
    if (this.isSoftwareGl) return { w: 512, h: 288 };
    const bufW = Math.max(1, this.renderer.domElement.width);
    const bufH = Math.max(1, this.renderer.domElement.height);
    const aspect = bufW / bufH;
    // Cap mirror RT at 960px wide: razor-sharp on wet puddles while cutting fill-rate ~44%!
    const rtW = Math.min(bufW, 960);
    const rtH = Math.max(1, Math.round(rtW / aspect));
    return { w: rtW, h: rtH };
  }

  private initRendererAndLights(): void {
    const w = Math.max(320, this.container.clientWidth || window.innerWidth);
    const h = Math.max(240, this.container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    // Smart DPR cap at 1.5x: crisp Retina sharpness without melting laptop iGPUs / mobile GPUs
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();

    // Procedural studio environment map for crisp metallic trucks, rims, clearcoat paint & glass
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = this.pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;

    this.camera = new THREE.PerspectiveCamera(62, w / h, 0.5, 1800);
    this.mirrorCamera = new THREE.PerspectiveCamera(62, w / h, 0.5, 1800);
    // Planar mirror renders ONLY hero sky-reflecting elements on REFLECT_LAYER (2x faster, same clarity!)
    this.mirrorCamera.layers.set(REFLECT_LAYER);

    const { w: rtW, h: rtH } = this.getMirrorRTSize();
    this.mirrorRT = new THREE.WebGLRenderTarget(rtW, rtH, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.mirrorRT.texture.colorSpace = THREE.NoColorSpace;
    this.mirrorRT.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.mirrorRT.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.mirrorRT.texture.generateMipmaps = false;

    this.setupLighting();
  }

  private initCoreTextures(): void {
    const aniso = Math.max(1, this.maxAnisotropy);
    this.contactShadowTex = createContactShadowTexture();
    this.barrierTex = createBarrierTexture();
    this.barrierTex.anisotropy = aniso;
    this.fanTex = createWaterFanTexture();
    this.fanTex.anisotropy = aniso;
    this.roosterTex = createRoosterTailTexture();
    this.roosterTex.anisotropy = aniso;
    this.dropletTex = createDropletStreakTexture();
    this.dropletTex.anisotropy = aniso;
    this.wakeTex = createWakeFoamTexture();
    this.wakeTex.anisotropy = aniso;
    if (!this.roadNoiseTex) {
      this.roadNoiseTex = createSeamlessNoiseTexture();
    }
  }

  private initWorldTextures(): void {
    const aniso = Math.max(1, this.maxAnisotropy);
    if (!this.grassMaps) this.grassMaps = createGrassTerrainMaps(aniso);
    if (!this.curbTex) this.curbTex = createCurbTexture(aniso);
    if (!this.barkMaps) this.barkMaps = createBarkMaps(aniso);
    if (!this.foliageTex) this.foliageTex = createFoliageClusterTexture(aniso);
    if (!this.chevRightTex) {
      this.chevRightTex = createChevronTexture(true);
      this.chevRightTex.anisotropy = aniso;
    }
    if (!this.chevLeftTex) {
      this.chevLeftTex = createChevronTexture(false);
      this.chevLeftTex.anisotropy = aniso;
    }
    if (this.treeProtos.length === 0) this.treeProtos = buildCoastalPinePrototypes();
    if (!this.shrubGeo) this.shrubGeo = buildHillsideShrubGeometry();
  }

  private initCharactersAndSpray(pal: (typeof TRACK_PALETTES)[TrackId]): void {
    this.playerRig = createSkaterRig({
      isRival: false,
      shadowTex: this.contactShadowTex,
      palette: pal,
      maxAnisotropy: this.maxAnisotropy,
    });
    this.rivalRig = createSkaterRig({
      isRival: true,
      shadowTex: this.contactShadowTex,
      palette: pal,
      maxAnisotropy: this.maxAnisotropy,
    });
    // Reflect both skaters & skateboards cleanly (skip flat contact shadows!)
    enableReflectLayer(this.playerRig.root, new Set([this.playerRig.shadow]));
    enableReflectLayer(this.rivalRig.root, new Set([this.rivalRig.shadow]));
    this.scene.add(this.playerRig.root);
    this.scene.add(this.rivalRig.root);

    this.setupSprayParticles();
    if (this.fanLeftMat) this.fanLeftMat.uniforms.uSunColor.value.set(pal.sunColor);
    if (this.fanRightMat) this.fanRightMat.uniforms.uSunColor.value.set(pal.sunColor);
    if (this.fanFrontLeftMat) this.fanFrontLeftMat.uniforms.uSunColor.value.set(pal.sunColor);
    if (this.fanFrontRightMat) this.fanFrontRightMat.uniforms.uSunColor.value.set(pal.sunColor);
    if (this.roosterMat) this.roosterMat.uniforms.uSunColor.value.set(pal.sunColor);
  }

  private applyTrackPalette(pal: (typeof TRACK_PALETTES)[TrackId]): void {
    this.scene.fog = new THREE.FogExp2(pal.fogColor, pal.fogDensity);
    this.renderer.toneMappingExposure = pal.exposure;

    this._sunDir.set(pal.sunDir[0], pal.sunDir[1], pal.sunDir[2]).normalize();
    if (this.bakedSkyTrackId !== this.trackId || !this.skyRT) {
      const nextSkyRT = bakeSkyTexture(this.renderer, pal, this.isSoftwareGl);
      if (this.skyRT) this.skyRT.dispose();
      this.skyRT = nextSkyRT;
      this.bakedSkyTrackId = this.trackId;
      this.skyMat.uniforms.uSkyTex.value = this.skyRT.texture;
    }
    this.skyMat.uniforms.uSunColor.value.set(pal.sunColor);
    this.skyMat.uniforms.uSunDir.value.copy(this._sunDir);

    this.oceanMat.uniforms.uDeep.value.set(pal.oceanDeep);
    this.oceanMat.uniforms.uShallow.value.set(pal.oceanShallow);
    this.oceanMat.uniforms.uFoam.value.set(pal.oceanFoam);
    this.oceanMat.uniforms.uFogColor.value.set(pal.fogColor);
    this.oceanMat.uniforms.uSunColor.value.set(pal.sunColor);
    this.oceanMat.uniforms.uSunDir.value.copy(this._sunDir);

    this.hemiLight.color.set(pal.hemiSkyColor);
    this.hemiLight.groundColor.set(pal.hemiGroundColor);
    this.hemiLight.intensity = pal.hemiIntensity;
    this.keyLight.color.set(pal.keyLightColor);
    this.keyLight.intensity = pal.keyLightIntensity;
    if (this.playerRig) this.playerRig.updatePalette(pal);
    if (this.rivalRig) this.rivalRig.updatePalette(pal);
  }

  private setupLighting(): void {
    const pal = TRACK_PALETTES[this.trackId];
    this.hemiLight = new THREE.HemisphereLight(pal.hemiSkyColor, pal.hemiGroundColor, pal.hemiIntensity);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(pal.keyLightColor, pal.keyLightIntensity);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 150;
    const d = 35;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.radius = 2.5;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.025;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);
  }

  private setupSkyAndOcean(): void {
    const pal = TRACK_PALETTES[this.trackId];
    this.skyRT = bakeSkyTexture(this.renderer, pal, this.isSoftwareGl);
    this.bakedSkyTrackId = this.trackId;
    this.skyMat = createSkyDisplayMaterial(pal, this.skyRT.texture);
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1650, 48, 28), this.skyMat);
    this.skyMesh.renderOrder = -100;
    this.skyMesh.layers.enable(REFLECT_LAYER);
    this.scene.add(this.skyMesh);

    this.oceanMat = createOceanMaterial(pal);
    this.oceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(6200, 6200, 48, 48), this.oceanMat);
    this.oceanMesh.rotation.x = -Math.PI / 2;
    this.oceanMesh.position.set(1100, -14, -900);
    this.scene.add(this.oceanMesh);
  }

  private setupSprayParticles(): void {
    this.scene.add(this.waterFxGroup);

    // 1. Twin V-Shaped Liquid Water Sheet Fans (front & rear wheel contact pairs, curving cleanly backward)
    const fanGeo = new THREE.PlaneGeometry(1.55, 1.35, 5, 4);
    const fPos = fanGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < fPos.count; i++) {
      const fx = fPos.getX(i);
      const fy = fPos.getY(i);
      // Shift origin to bottom-inner corner so it pivots directly at the wheel contact point
      const nx = fx + 0.775;
      const ny = fy + 0.675;
      fPos.setXYZ(i, nx, ny, Math.sin(nx * 1.15) * 0.28);
    }
    fanGeo.computeVertexNormals();

    this.fanLeftMat = createWaterSheetMaterial(this.fanTex);
    this.fanRightMat = createWaterSheetMaterial(this.fanTex);
    this.fanFrontLeftMat = createWaterSheetMaterial(this.fanTex);
    this.fanFrontRightMat = createWaterSheetMaterial(this.fanTex);

    this.fanLeft = new THREE.Mesh(fanGeo, this.fanLeftMat);
    this.fanRight = new THREE.Mesh(fanGeo, this.fanRightMat);
    this.fanFrontLeft = new THREE.Mesh(fanGeo, this.fanFrontLeftMat);
    this.fanFrontRight = new THREE.Mesh(fanGeo, this.fanFrontRightMat);

    for (const f of [this.fanLeft, this.fanRight, this.fanFrontLeft, this.fanFrontRight]) {
      f.rotation.order = 'YXZ';
      f.frustumCulled = false;
      this.waterFxGroup.add(f);
    }

    // 2. Wide sweeping crescent rooster-tail liquid sheet pushed off the angled deck edge on Space slides
    const roosterGeo = new THREE.PlaneGeometry(2.35, 1.35, 5, 3);
    const rPos = roosterGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < rPos.count; i++) {
      const rx = rPos.getX(i);
      const ry = rPos.getY(i);
      const nx = rx + 1.175;
      const ny = ry + 0.675;
      rPos.setXYZ(i, nx, ny, Math.sin(nx * 0.9) * 0.36);
    }
    roosterGeo.computeVertexNormals();
    this.roosterMat = createWaterSheetMaterial(this.roosterTex);
    this.roosterMesh = new THREE.Mesh(roosterGeo, this.roosterMat);
    this.roosterMesh.rotation.order = 'YXZ';
    this.roosterMesh.frustumCulled = false;
    this.roosterMesh.visible = false;
    this.waterFxGroup.add(this.roosterMesh);

    // Helper for crisp instanced alpha-masked shader material
    const makeInstMat = (tex: THREE.CanvasTexture, baseTint: THREE.Color, warmRim = 0.0, isDecal = false) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: isDecal,
        polygonOffsetFactor: isDecal ? -1 : 0,
        polygonOffsetUnits: isDecal ? -1 : 0,
        uniforms: {
          uMap: { value: tex },
          uTint: { value: baseTint },
          uWarmRim: { value: warmRim },
        },
        vertexShader: `
          attribute float aAlpha;
          varying vec2 vUv;
          varying float vAlpha;
          void main() {
            vUv = uv;
            vAlpha = aAlpha;
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          uniform vec3 uTint;
          uniform float uWarmRim;
          varying vec2 vUv;
          varying float vAlpha;
          void main() {
            if (vAlpha < 0.01) discard;
            vec4 tex = texture2D(uMap, vUv);
            float a = tex.a * vAlpha;
            if (a < 0.015) discard;
            vec3 col = mix(uTint, vec3(1.0, 0.995, 0.98), clamp(tex.r * 0.68 + uWarmRim, 0.0, 1.0));
            col = clamp(col, 0.0, 4.0);
            gl_FragColor = vec4(col, a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      });

    // 3. 320 Razor-Thin Needle-Like White/Silver Spray Streaks (velocity-aligned quads, zero round dots!)
    const dropGeo = new THREE.PlaneGeometry(1, 0.085);
    this.dropletAlphas = new Float32Array(this.dropletMax);
    dropGeo.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(this.dropletAlphas, 1));
    this.dropletInst = new THREE.InstancedMesh(
      dropGeo,
      makeInstMat(this.dropletTex, new THREE.Color(0xf4f7fa), 0.35),
      this.dropletMax
    );
    this.dropletInst.frustumCulled = false;
    this.dropletInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.dropletMax; i++) {
      this.droplets.push({
        alive: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.32,
        width: 0.08,
        baseLen: 0.42,
      });
      this._dummy.position.set(0, -999, 0);
      this._dummy.scale.set(0, 0, 0);
      this._dummy.updateMatrix();
      this.dropletInst.setMatrixAt(i, this._dummy.matrix);
    }
    this.dropletInst.instanceMatrix.needsUpdate = true;
    this.waterFxGroup.add(this.dropletInst);

    // 4. 180 Persistent Diverging V-Cut Water Wake Ribbon Quads laid flush onto glass puddles (~1.5s fade)
    const wakeGeo = new THREE.PlaneGeometry(1, 1);
    wakeGeo.rotateX(-Math.PI / 2);
    wakeGeo.rotateY(Math.PI);
    this.wakeAlphas = new Float32Array(this.wakeMax);
    wakeGeo.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(this.wakeAlphas, 1));
    this.wakeInst = new THREE.InstancedMesh(
      wakeGeo,
      makeInstMat(this.wakeTex, new THREE.Color(0xf5f8fb), 0.14, true),
      this.wakeMax
    );
    this.wakeInst.renderOrder = 2;
    this.wakeInst.frustumCulled = false;
    this.wakeInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.wakeMax; i++) {
      this.wakes.push({
        alive: false,
        pos: new THREE.Vector3(),
        yaw: 0,
        age: 0,
        life: 1.5,
        width: 0.65,
        length: 1.6,
      });
      this._dummy.position.set(0, -999, 0);
      this._dummy.scale.set(0, 0, 0);
      this._dummy.updateMatrix();
      this.wakeInst.setMatrixAt(i, this._dummy.matrix);
    }
    this.wakeInst.instanceMatrix.needsUpdate = true;
    this.waterFxGroup.add(this.wakeInst);
  }

  private clearWorldGroup(): void {
    while (this.worldGroup.children.length > 0) {
      const child = this.worldGroup.children.pop()!;
      this.worldGroup.remove(child);
    }
    this.hazardMeshes.clear();
    this.traffic = [];
  }

  public loadTrack(id: TrackId): void {
    this.trackId = id;
    const pal = TRACK_PALETTES[id];
    this.track = buildTrack(id);
    this.applyTrackPalette(pal);

    this.clearWorldGroup();
    this.buildRoadAndTerrain(pal);
    this.buildRoadsideProps(pal);
    this.buildHazards();
    this.spawnTraffic();

    this.resetRunState();
    this.positionActors(0.016);
    this.snapCameraToStart();
  }

  private buildRoadAndTerrain(pal: (typeof TRACK_PALETTES)[TrackId]): void {
    const tr = this.track;
    const segs = 360;
    const hw = tr.roadWidth * 0.5;

    // 1. Road Ribbon Geometry (hero wet asphalt + real-time puddle reflections)
    const roadPos = new Float32Array((segs + 1) * 2 * 3);
    const roadNorm = new Float32Array((segs + 1) * 2 * 3);
    const roadUv = new Float32Array((segs + 1) * 2 * 2);
    const roadIdx: number[] = [];

    for (let i = 0; i <= segs; i++) {
      const s = (i / segs) * tr.totalLength;
      const sp = tr.getFrameAtS(s, this._pos, this._tan, this._right);
      const lx = this._pos.x - this._right.x * hw;
      const ly = this._pos.y - this._right.y * hw;
      const lz = this._pos.z - this._right.z * hw;
      const rx = this._pos.x + this._right.x * hw;
      const ry = this._pos.y + this._right.y * hw;
      const rz = this._pos.z + this._right.z * hw;

      const v = i / segs;
      const b = i * 6;
      roadPos[b] = lx; roadPos[b + 1] = ly; roadPos[b + 2] = lz;
      roadPos[b + 3] = rx; roadPos[b + 4] = ry; roadPos[b + 5] = rz;

      roadNorm[b] = sp.up.x; roadNorm[b + 1] = sp.up.y; roadNorm[b + 2] = sp.up.z;
      roadNorm[b + 3] = sp.up.x; roadNorm[b + 4] = sp.up.y; roadNorm[b + 5] = sp.up.z;

      const ub = i * 4;
      roadUv[ub] = 0; roadUv[ub + 1] = v;
      roadUv[ub + 2] = 1; roadUv[ub + 3] = v;

      if (i < segs) {
        const a0 = i * 2;
        const a1 = a0 + 1;
        const b0 = a0 + 2;
        const b1 = a0 + 3;
        roadIdx.push(a0, a1, b0, a1, b1, b0);
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('normal', new THREE.BufferAttribute(roadNorm, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(roadUv, 2));
    roadGeo.setIndex(roadIdx);
    // Guarantee clean unit upward normals along tight spline bends (zero NaNs)
    const rNormAttr = roadGeo.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < rNormAttr.count; i++) {
      const nx = rNormAttr.getX(i);
      const ny = rNormAttr.getY(i);
      const nz = rNormAttr.getZ(i);
      const lenSq = nx * nx + ny * ny + nz * nz;
      if (!Number.isFinite(lenSq) || lenSq < 1e-6) {
        rNormAttr.setXYZ(i, 0, 1, 0);
      } else {
        const inv = 1 / Math.sqrt(lenSq);
        rNormAttr.setXYZ(i, nx * inv, ny * inv, nz * inv);
      }
    }
    rNormAttr.needsUpdate = true;

    if (this.asphaltMaps) {
      this.asphaltMaps.dispose();
    }
    this.asphaltMaps = createAsphaltPBRMaps(pal, this.maxAnisotropy, tr.roadWidth);
    tr.puddleMaskTex.anisotropy = 1;
    tr.puddleMaskTex.needsUpdate = true;

    this.wetRoadMat = createWetRoadMaterial(
      pal,
      tr.puddleMaskTex,
      this.mirrorRT.texture,
      this.asphaltMaps,
      tr.totalLength,
      this.roadNoiseTex ?? undefined
    );
    this.wetRoadMat.uniforms.uRoadWidth.value = tr.roadWidth;
    if (this.fanLeftMat) this.fanLeftMat.uniforms.uSunColor.value.set(pal.sunColor);
    if (this.fanRightMat) this.fanRightMat.uniforms.uSunColor.value.set(pal.sunColor);
    if (this.fanFrontLeftMat) this.fanFrontLeftMat.uniforms.uSunColor.value.set(pal.sunColor);
    if (this.fanFrontRightMat) this.fanFrontRightMat.uniforms.uSunColor.value.set(pal.sunColor);
    if (this.roosterMat) this.roosterMat.uniforms.uSunColor.value.set(pal.sunColor);
    this.roadMesh = new THREE.Mesh(roadGeo, this.wetRoadMat);
    this.roadMesh.receiveShadow = true;
    this.worldGroup.add(this.roadMesh);

    // 2. Concrete curb shoulders & terraced lush hillside (left) + coastal cliff slope (right)
    // 2. High-res 1024x1024 painterly anime grass hillside + weathered concrete curbs
    if (!this.grassMaps) {
      this.grassMaps = createGrassTerrainMaps(this.maxAnisotropy);
    }
    if (!this.curbTex) {
      this.curbTex = createCurbTexture(this.maxAnisotropy);
    }
    const grassMat = createHillsideTerrainMaterial(
      pal,
      this.grassMaps.albedoMap,
      this.grassMaps.normalMap
    );

    const buildRibbon = (
      offsets: Array<{ lat: number; dy: number; edge?: number }>,
      mat: THREE.Material,
      uvScale = 1
    ) => {
      const cols = offsets.length;
      const gSegs = segs;
      const pos = new Float32Array((gSegs + 1) * cols * 3);
      const uvs = new Float32Array((gSegs + 1) * cols * 2);
      const roadEdge = new Float32Array((gSegs + 1) * cols);
      const idx: number[] = [];

      const flipWinding = offsets.length >= 2 && offsets[1].lat < offsets[0].lat;
      for (let i = 0; i <= gSegs; i++) {
        const s = (i / gSegs) * tr.totalLength;
        tr.getFrameAtS(s, this._pos, this._tan, this._right);
        const wave = Math.sin(s * 0.017) * 4.2 + Math.cos(s * 0.031) * 2.4;

        for (let c = 0; c < cols; c++) {
          const o = offsets[c];
          const extraH = Math.abs(o.lat) > hw + 10 ? wave * Math.min(1, (Math.abs(o.lat) - 10) / 30) : 0;
          const vi = i * cols + c;
          const k = vi * 3;
          pos[k] = this._pos.x + this._right.x * o.lat;
          pos[k + 1] = this._pos.y + o.dy + extraH;
          pos[k + 2] = this._pos.z + this._right.z * o.lat;

          uvs[vi * 2] = (c / Math.max(1, cols - 1)) * uvScale;
          uvs[vi * 2 + 1] = (s / 4.5) * uvScale;
          roadEdge[vi] = o.edge ?? 0;
        }
        if (i < gSegs) {
          for (let c = 0; c < cols - 1; c++) {
            const a0 = i * cols + c;
            const a1 = a0 + 1;
            const b0 = a0 + cols;
            const b1 = b0 + 1;
            if (flipWinding) {
              idx.push(a0, b0, a1, a1, b0, b1);
            } else {
              idx.push(a0, a1, b0, a1, b1, b0);
            }
          }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      g.setAttribute('aRoadEdge', new THREE.BufferAttribute(roadEdge, 1));
      g.setIndex(idx);
      g.computeVertexNormals();
      const normAttr = g.getAttribute('normal') as THREE.BufferAttribute;
      for (let i = 0; i < normAttr.count; i++) {
        const nx = normAttr.getX(i);
        const ny = normAttr.getY(i);
        const nz = normAttr.getZ(i);
        const lenSq = nx * nx + ny * ny + nz * nz;
        if (!Number.isFinite(lenSq) || lenSq < 1e-6) {
          normAttr.setXYZ(i, 0, 1, 0);
        }
      }
      normAttr.needsUpdate = true;
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      this.worldGroup.add(mesh);
    };

    // Left upward terraced lush grassy hillside (starts cleanly outside concrete curb)
    buildRibbon(
      [
        { lat: -hw - 0.42, dy: -0.18, edge: 1.0 },
        { lat: -hw - 2.6, dy: 0.48, edge: 0.25 },
        { lat: -hw - 10, dy: 4.6, edge: 0.0 },
        { lat: -hw - 24, dy: 12.6, edge: 0.0 },
        { lat: -hw - 52, dy: 26.8, edge: 0.0 },
        { lat: -hw - 98, dy: 45.0, edge: 0.0 },
        { lat: -hw - 175, dy: 60.0, edge: 0.0 },
      ],
      grassMat
    );

    // Right coastal cliff meadow sloping down to the turquoise bay
    buildRibbon(
      [
        { lat: hw + 0.42, dy: -0.18, edge: 1.0 },
        { lat: hw + 2.4, dy: -0.35, edge: 0.3 },
        { lat: hw + 11, dy: -4.2, edge: 0.0 },
        { lat: hw + 28, dy: -16.5, edge: 0.0 },
        { lat: hw + 66, dy: -34.0, edge: 0.0 },
      ],
      grassMat
    );

    // Weathered concrete curb strips bordering asphalt (offset cleanly outside road edges)
    const curbMat = new THREE.MeshStandardMaterial({
      map: this.curbTex,
      roughness: 0.82,
      metalness: 0.04,
    });
    buildRibbon([{ lat: -hw - 0.58, dy: 0.15 }, { lat: -hw - 0.04, dy: 0.03 }], curbMat, 1.0);
    buildRibbon([{ lat: hw + 0.04, dy: 0.03 }, { lat: hw + 0.58, dy: 0.15 }], curbMat, 1.0);

    // 3. Layered Multi-Ridge Atmospheric Coastal Mountain Ranges (NO bare cone spikes!)
    const mtNearMat = createMountainMaterial(pal, 0.14, pal.mountainNear);
    const mtMidMat = createMountainMaterial(pal, 0.48, pal.mountainNear);
    const mtFarMat = createMountainMaterial(pal, 0.78, pal.mountainFar);

    const ranges: Array<{
      geo: THREE.BufferGeometry;
      mat: THREE.Material;
    }> = [
      // Near forested headland sweeping along the right coastal bay
      {
        geo: buildMountainRangeGeometry({
          radius: 760,
          arcStart: -0.85,
          arcEnd: 0.48,
          centerX: 80,
          centerZ: -520,
          baseY: -18,
          maxHeight: 142,
          depth: 260,
          seed: 1.3,
          segs: 108,
        }),
        mat: mtNearMat,
      },
      // Mid-distance teal-blue ridge curving behind bay into ahead horizon
      {
        geo: buildMountainRangeGeometry({
          radius: 960,
          arcStart: -1.65,
          arcEnd: 0.35,
          centerX: 80,
          centerZ: -560,
          baseY: -18,
          maxHeight: 190,
          depth: 260,
          seed: 4.7,
          segs: 120,
        }),
        mat: mtMidMat,
      },
      // Far misty cerulean alpine range fading gracefully into sky horizon (kept inside far clip plane)
      {
        geo: buildMountainRangeGeometry({
          radius: 1120,
          arcStart: -2.05,
          arcEnd: 0.42,
          centerX: 50,
          centerZ: -540,
          baseY: -20,
          maxHeight: 245,
          depth: 300,
          seed: 8.9,
          segs: 128,
        }),
        mat: mtFarMat,
      },
    ];
    for (const r of ranges) {
      const m = new THREE.Mesh(r.geo, r.mat);
      m.layers.enable(REFLECT_LAYER);
      this.worldGroup.add(m);
    }

    // 4. Grand Vermilion-Red Torii Gate Finish Line (road continues scenically beyond finishS)
    const finS = tr.finishS;
    tr.getFrameAtS(finS, this._pos, this._tan, this._right);
    const torii = createToriiGate(tr.roadWidth, pal);
    torii.position.copy(this._pos);
    const yaw = Math.atan2(-this._tan.x, -this._tan.z);
    torii.rotation.y = yaw;
    enableReflectLayer(torii);
    this.worldGroup.add(torii);

    // Subtle checkered/painted finish bar across asphalt right under Torii gate
    const lineMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(tr.roadWidth - 0.6, 0.9),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    lineMesh.position.set(this._pos.x, this._pos.y + 0.022, this._pos.z);
    lineMesh.rotation.order = 'YXZ';
    lineMesh.rotation.set(-Math.PI / 2, yaw, 0);
    lineMesh.renderOrder = 1;
    this.worldGroup.add(lineMesh);
  }

  private buildRoadsideProps(pal: (typeof TRACK_PALETTES)[TrackId]): void {
    const tr = this.track;
    const hw = tr.roadWidth * 0.5;

    // 1. Blue painted corrugated W-beam coastal metal guardrail on the right cliffside
    const railPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 260; i++) {
      const s = (i / 260) * tr.totalLength;
      tr.getFrameAtS(s, this._pos, this._tan, this._right);
      railPts.push(
        new THREE.Vector3(
          this._pos.x + this._right.x * (hw + 0.52),
          this._pos.y + 0.66,
          this._pos.z + this._right.z * (hw + 0.52)
        )
      );
    }
    const railMat = new THREE.MeshStandardMaterial({
      color: pal.guardrailColor,
      roughness: 0.30,
      metalness: 0.62,
      side: THREE.DoubleSide,
    });
    const railGeo = buildCorrugatedGuardrailGeometry(railPts, 310);
    const cleanRail = new THREE.Mesh(railGeo, railMat);
    cleanRail.castShadow = !this.isSoftwareGl;
    cleanRail.receiveShadow = true;
    cleanRail.layers.enable(REFLECT_LAYER);
    this.worldGroup.add(cleanRail);

    // Guardrail steel posts & bright white reflector tabs (InstancedMesh)
    const postCount = Math.floor(tr.totalLength / 6);
    const postGeo = new THREE.BoxGeometry(0.11, 0.88, 0.14);
    const postInst = new THREE.InstancedMesh(postGeo, railMat, postCount);
    const reflMat = new THREE.MeshBasicMaterial({ color: 0xf8fbff });
    const reflGeo = new THREE.BoxGeometry(0.06, 0.14, 0.04);
    const reflInst = new THREE.InstancedMesh(reflGeo, reflMat, Math.ceil(postCount / 2));
    const dummy = this._dummy;
    let reflIdx = 0;
    for (let i = 0; i < postCount; i++) {
      const s = i * 6;
      tr.getFrameAtS(s, this._pos, this._tan, this._right);
      const pyaw = Math.atan2(-this._tan.x, -this._tan.z);
      dummy.position.set(
        this._pos.x + this._right.x * (hw + 0.60),
        this._pos.y + 0.41,
        this._pos.z + this._right.z * (hw + 0.60)
      );
      dummy.rotation.set(0, pyaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postInst.setMatrixAt(i, dummy.matrix);

      if (i % 2 === 0 && reflIdx < reflInst.count) {
        dummy.position.set(
          this._pos.x + this._right.x * (hw + 0.47),
          this._pos.y + 0.67,
          this._pos.z + this._right.z * (hw + 0.47)
        );
        dummy.updateMatrix();
        reflInst.setMatrixAt(reflIdx++, dummy.matrix);
      }
    }
    postInst.instanceMatrix.needsUpdate = true;
    postInst.computeBoundingSphere();
    postInst.layers.enable(REFLECT_LAYER);
    reflInst.instanceMatrix.needsUpdate = true;
    reflInst.computeBoundingSphere();
    this.worldGroup.add(postInst);
    this.worldGroup.add(reflInst);

    // 2. BATCHED Instanced Japanese utility poles + SINGLE LineSegments power lines (~300 draw calls -> 6!)
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b3532, roughness: 0.88 });
    const insMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.18, metalness: 0.12 });
    const drumMat = new THREE.MeshStandardMaterial({ color: 0x5c646d, roughness: 0.52, metalness: 0.38 });
    const wireMat = new THREE.LineBasicMaterial({ color: 0x1b212a, transparent: true, opacity: 0.82 });
    const wireOffsets = [-1.15, 0.0, 1.15];
    const poleTops: THREE.Vector3[][] = [[], [], []];

    const polePositions: Array<{ px: number; py: number; pz: number; yaw: number; rx: number; rz: number; fx: number; fz: number }> = [];
    const poleSpacing = 48;
    for (let s = 18; s < tr.totalLength - 20; s += poleSpacing) {
      if (Math.abs(s - tr.finishS) < 12) continue;
      tr.getFrameAtS(s, this._pos, this._tan, this._right);
      const px = this._pos.x + this._right.x * (hw + 1.45);
      const py = this._pos.y;
      const pz = this._pos.z + this._right.z * (hw + 1.45);
      const yaw = Math.atan2(-this._tan.x, -this._tan.z);
      polePositions.push({ px, py, pz, yaw, rx: this._right.x, rz: this._right.z, fx: this._tan.x, fz: this._tan.z });
      wireOffsets.forEach((wo, wi) => {
        poleTops[wi].push(new THREE.Vector3(px + this._right.x * wo, py + 9.64, pz + this._right.z * wo));
      });
    }

    const pN = polePositions.length;
    if (pN > 0) {
      const mastInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.10, 0.16, 10.6, 10), poleMat, pN);
      const arm1Inst = new THREE.InstancedMesh(new THREE.BoxGeometry(2.75, 0.12, 0.12), poleMat, pN);
      const arm2Inst = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 0.1, 0.1), poleMat, pN);
      const drumInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.24, 0.24, 0.72, 10), drumMat, pN);
      const insInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.055, 0.075, 0.16, 8), insMat, pN * 3);
      mastInst.castShadow = !this.isSoftwareGl;

      let insIdx = 0;
      for (let i = 0; i < pN; i++) {
        const p = polePositions[i];
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(1, 1, 1);

        dummy.position.set(p.px, p.py + 5.2, p.pz);
        dummy.updateMatrix();
        mastInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(p.px, p.py + 9.45, p.pz);
        dummy.updateMatrix();
        arm1Inst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(p.px, p.py + 8.45, p.pz);
        dummy.updateMatrix();
        arm2Inst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(p.px - p.rx * 0.32, p.py + 7.6, p.pz - p.rz * 0.32);
        dummy.updateMatrix();
        drumInst.setMatrixAt(i, dummy.matrix);

        for (const wo of wireOffsets) {
          dummy.position.set(p.px + p.rx * wo, p.py + 9.58, p.pz + p.rz * wo);
          dummy.updateMatrix();
          insInst.setMatrixAt(insIdx++, dummy.matrix);
        }
      }
      for (const inst of [mastInst, arm1Inst, arm2Inst, drumInst, insInst]) {
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
        inst.layers.enable(REFLECT_LAYER);
        this.worldGroup.add(inst);
      }
    }

    // Batch ALL sagging catenary power lines into ONE single LineSegments draw call!
    const wireVerts: number[] = [];
    const segPerSpan = 16;
    const midPt = new THREE.Vector3();
    for (let wi = 0; wi < 3; wi++) {
      const anchors = poleTops[wi];
      for (let p = 0; p < anchors.length - 1; p++) {
        const a = anchors[p];
        const b = anchors[p + 1];
        midPt.addVectors(a, b).multiplyScalar(0.5);
        midPt.y -= 1.15;
        const cat = new THREE.QuadraticBezierCurve3(a, midPt, b);
        const pts = cat.getPoints(segPerSpan);
        for (let k = 0; k < pts.length - 1; k++) {
          wireVerts.push(pts[k].x, pts[k].y, pts[k].z, pts[k + 1].x, pts[k + 1].y, pts[k + 1].z);
        }
      }
    }
    if (wireVerts.length > 0) {
      const wireGeo = new THREE.BufferGeometry();
      wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wireVerts, 3));
      const allWires = new THREE.LineSegments(wireGeo, wireMat);
      allWires.layers.enable(REFLECT_LAYER);
      this.worldGroup.add(allWires);
    }

    // 3. BATCHED Instanced red-and-white roadside delineator posts (~220 draw calls -> 2!)
    const delWhite = new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.42 });
    const delRed = new THREE.MeshStandardMaterial({ color: 0xe63529, roughness: 0.36 });
    const delCount = Math.floor(tr.totalLength / 26);
    const delBodies: THREE.Matrix4[] = [];
    const delTips: THREE.Matrix4[] = [];
    for (let i = 0; i < delCount; i++) {
      const s = 14 + i * 26;
      if (s > tr.totalLength - 22 || Math.abs(s - tr.finishS) < 9) continue;
      tr.getFrameAtS(s, this._pos, this._tan, this._right);
      const yaw = Math.atan2(-this._tan.x, -this._tan.z);
      for (const side of [-1, 1]) {
        const dx = this._pos.x + this._right.x * side * (hw + 0.35);
        const dz = this._pos.z + this._right.z * side * (hw + 0.35);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(dx, this._pos.y + 0.46, dz);
        dummy.updateMatrix();
        delBodies.push(dummy.matrix.clone());
        dummy.position.set(dx, this._pos.y + 0.78, dz);
        dummy.updateMatrix();
        delTips.push(dummy.matrix.clone());
      }
    }
    if (delBodies.length > 0) {
      const bodyInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 0.92, 0.08), delWhite, delBodies.length);
      const tipInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.22, 0.09), delRed, delTips.length);
      for (let i = 0; i < delBodies.length; i++) {
        bodyInst.setMatrixAt(i, delBodies[i]);
        tipInst.setMatrixAt(i, delTips[i]);
      }
      bodyInst.instanceMatrix.needsUpdate = true;
      tipInst.instanceMatrix.needsUpdate = true;
      bodyInst.computeBoundingSphere();
      tipInst.computeBoundingSphere();
      this.worldGroup.add(bodyInst);
      this.worldGroup.add(tipInst);
    }

    // 4. BATCHED Instanced yellow-and-black chevron curve-warning signs (~70 draw calls -> 3!)
    if (!this.chevRightTex) {
      this.chevRightTex = createChevronTexture(true);
      this.chevRightTex.anisotropy = Math.max(1, this.maxAnisotropy);
    }
    if (!this.chevLeftTex) {
      this.chevLeftTex = createChevronTexture(false);
      this.chevLeftTex.anisotropy = Math.max(1, this.maxAnisotropy);
    }
    const chevRightMat = new THREE.MeshStandardMaterial({ map: this.chevRightTex, roughness: 0.32 });
    const chevLeftMat = new THREE.MeshStandardMaterial({ map: this.chevLeftTex, roughness: 0.32 });
    const signPoleMat = new THREE.MeshStandardMaterial({ color: 0x626b75, roughness: 0.56, metalness: 0.52 });

    const signPoles: THREE.Matrix4[] = [];
    const chevRightMats: THREE.Matrix4[] = [];
    const chevLeftMats: THREE.Matrix4[] = [];
    for (let s = 45; s < tr.totalLength - 45; s += 20) {
      if (Math.abs(s - tr.finishS) < 12) continue;
      const curv = tr.getCurvatureAtS(s);
      if (Math.abs(curv) < 0.0052) continue;
      const turnRight = curv > 0;
      const side = turnRight ? -1 : 1;
      tr.getFrameAtS(s, this._pos, this._tan, this._right);
      const sx = this._pos.x + this._right.x * side * (hw + 1.05);
      const sz = this._pos.z + this._right.z * side * (hw + 1.05);
      dummy.rotation.set(0, Math.atan2(-this._tan.x, -this._tan.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(sx, this._pos.y + 1.0, sz);
      dummy.updateMatrix();
      signPoles.push(dummy.matrix.clone());
      dummy.position.set(sx, this._pos.y + 1.85, sz);
      dummy.updateMatrix();
      if (turnRight) chevRightMats.push(dummy.matrix.clone());
      else chevLeftMats.push(dummy.matrix.clone());
    }
    if (signPoles.length > 0) {
      const spInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.055, 0.065, 2.0, 8), signPoleMat, signPoles.length);
      for (let i = 0; i < signPoles.length; i++) spInst.setMatrixAt(i, signPoles[i]);
      spInst.instanceMatrix.needsUpdate = true;
      spInst.computeBoundingSphere();
      spInst.layers.enable(REFLECT_LAYER);
      this.worldGroup.add(spInst);
    }
    const chevPlateGeo = new THREE.BoxGeometry(1.08, 1.08, 0.08);
    if (chevRightMats.length > 0) {
      const crInst = new THREE.InstancedMesh(chevPlateGeo, chevRightMat, chevRightMats.length);
      for (let i = 0; i < chevRightMats.length; i++) crInst.setMatrixAt(i, chevRightMats[i]);
      crInst.instanceMatrix.needsUpdate = true;
      crInst.computeBoundingSphere();
      crInst.layers.enable(REFLECT_LAYER);
      this.worldGroup.add(crInst);
    }
    if (chevLeftMats.length > 0) {
      const clInst = new THREE.InstancedMesh(chevPlateGeo, chevLeftMat, chevLeftMats.length);
      for (let i = 0; i < chevLeftMats.length; i++) clInst.setMatrixAt(i, chevLeftMats[i]);
      clInst.instanceMatrix.needsUpdate = true;
      clInst.computeBoundingSphere();
      clInst.layers.enable(REFLECT_LAYER);
      this.worldGroup.add(clInst);
    }

    // 5. Dense Instanced Japanese Coastal Pine & Cedar Forest (4 organic prototypes, ZERO cones/spheres!)
    if (!this.barkMaps) this.barkMaps = createBarkMaps(this.maxAnisotropy);
    if (!this.foliageTex) this.foliageTex = createFoliageClusterTexture(this.maxAnisotropy);
    if (this.treeProtos.length === 0) this.treeProtos = buildCoastalPinePrototypes();
    if (!this.shrubGeo) this.shrubGeo = buildHillsideShrubGeometry();

    const trunkMat = new THREE.MeshStandardMaterial({
      map: this.barkMaps.albedoMap,
      normalMap: this.barkMaps.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.92,
      metalness: 0.0,
    });
    const foliageMat = createFoliageMaterial(pal, this.foliageTex);
    this.foliageMat = foliageMat;

    const protoMatrices: THREE.Matrix4[][] = this.treeProtos.map(() => []);
    const protoColors: THREE.Color[][] = this.treeProtos.map(() => []);
    const shrubMatrices: THREE.Matrix4[] = [];
    const shrubColors: THREE.Color[] = [];
    const flowerMatrices: THREE.Matrix4[] = [];
    const flowerColors: THREE.Color[] = [];

    const tmpMat = new THREE.Matrix4();
    const tmpQuat = new THREE.Quaternion();
    const tmpPos = new THREE.Vector3();
    const tmpScale = new THREE.Vector3();
    const tmpEuler = new THREE.Euler();
    const upY = new THREE.Vector3(0, 1, 0);

    const addTreeInstance = (protoIdx: number, x: number, y: number, z: number, scale: number, yaw: number, tintVal: number) => {
      tmpQuat.setFromAxisAngle(upY, yaw);
      tmpPos.set(x, y, z);
      tmpScale.set(scale * (0.94 + (tintVal * 0.14)), scale, scale * (0.96 + (1 - tintVal) * 0.12));
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      protoMatrices[protoIdx].push(tmpMat.clone());
      protoColors[protoIdx].push(new THREE.Color().setRGB(0.90 + tintVal * 0.22, 0.92 + tintVal * 0.16, 0.88 + (1 - tintVal) * 0.18));
    };

    const hillHeightAt = (lat: number, s: number) => {
      const wave = Math.sin(s * 0.017) * 4.2 + Math.cos(s * 0.031) * 2.4;
      const distOut = Math.abs(lat) - hw;
      const extraH = distOut > 10 ? wave * Math.min(1, (distOut - 10) / 30) : 0;
      if (lat < 0) {
        if (distOut <= 2.6) return 0.48 * Math.max(0, (distOut - 0.42) / 2.18) + extraH;
        if (distOut <= 10) return 0.48 + ((distOut - 2.6) / 7.4) * 4.12 + extraH;
        if (distOut <= 24) return 4.6 + ((distOut - 10) / 14) * 8.0 + extraH;
        if (distOut <= 52) return 12.6 + ((distOut - 24) / 28) * 14.2 + extraH;
        return 26.8 + ((distOut - 52) / 46) * 18.2 + extraH;
      }
      return -4.2 - Math.max(0, distOut - 11) * 0.65;
    };

    // Deterministic lush forest placement across 3 hillside tiers + sparse right bluff framing pines
    let stepIdx = 0;
    for (let s = 10; s < tr.totalLength + 20; s += 11.5) {
      stepIdx++;
      tr.getFrameAtS(Math.min(s, tr.totalLength), this._pos, this._tan, this._right);
      const rA = Math.abs(Math.sin(s * 0.371 + 1.1));
      const rB = Math.abs(Math.cos(s * 0.613 + 2.7));
      const rC = Math.abs(Math.sin(s * 0.941 + 4.3));

      // Tier 1: roadside forest canopy
      const lat1 = -(hw + 6.2 + rA * 7.8);
      addTreeInstance(
        stepIdx % this.treeProtos.length,
        this._pos.x + this._right.x * lat1,
        this._pos.y + hillHeightAt(lat1, s) - 0.6,
        this._pos.z + this._right.z * lat1,
        0.78 + rB * 0.50,
        rC * Math.PI * 2,
        rA
      );

      // Tier 2: mid-hillside dense layered forest
      if (stepIdx % 2 === 0) {
        const lat2 = -(hw + 19.0 + rB * 18.0);
        addTreeInstance(
          (stepIdx + 1) % this.treeProtos.length,
          this._pos.x + this._right.x * lat2,
          this._pos.y + hillHeightAt(lat2, s) - 0.9,
          this._pos.z + this._right.z * lat2,
          0.95 + rC * 0.62,
          rA * Math.PI * 2,
          rB
        );
      }

      // Tier 3: high ridge silhouette pines & cedars against the bright blue sky
      if (stepIdx % 3 === 0) {
        const lat3 = -(hw + 42.0 + rC * 28.0);
        addTreeInstance(
          (stepIdx + 2) % this.treeProtos.length,
          this._pos.x + this._right.x * lat3,
          this._pos.y + hillHeightAt(lat3, s) - 1.2,
          this._pos.z + this._right.z * lat3,
          1.18 + rA * 0.65,
          rB * Math.PI * 2,
          rC
        );
      }

      // Sparse scenic coastal pines framing right bluff (keeping turquoise ocean bay wide open!)
      if (stepIdx % 7 === 1 && s < tr.totalLength - 60 && Math.abs(s - tr.finishS) > 16) {
        const latR = hw + 9.2 + rB * 4.2;
        addTreeInstance(
          (stepIdx + 2) % this.treeProtos.length,
          this._pos.x + this._right.x * latR,
          this._pos.y + hillHeightAt(latR, s) - 0.8,
          this._pos.z + this._right.z * latR,
          0.74 + rA * 0.34,
          rC * Math.PI * 2,
          rB
        );
      }

      // Lush low embankment shrubs hugging left grassy slope
      if (stepIdx % 2 === 1) {
        const sLat = -(hw + 2.2 + rC * 4.4);
        tmpEuler.set(0, rA * Math.PI * 2, 0);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.set(
          this._pos.x + this._right.x * sLat,
          this._pos.y + hillHeightAt(sLat, s) - 0.14,
          this._pos.z + this._right.z * sLat
        );
        const sSc = 0.72 + rB * 0.65;
        tmpScale.set(sSc * 1.15, sSc * 0.82, sSc);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        shrubMatrices.push(tmpMat.clone());
        shrubColors.push(new THREE.Color().setRGB(0.95 + rA * 0.18, 0.98 + rB * 0.14, 0.85 + rC * 0.12));
      }

      // Subtle delicate roadside wildflower specks along embankment grass
      if (rB > 0.38) {
        const fLat = -(hw + 1.45 + rA * 2.5);
        tmpEuler.set(0, rC * Math.PI * 2, 0);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.set(
          this._pos.x + this._right.x * fLat,
          this._pos.y + hillHeightAt(fLat, s) + 0.12,
          this._pos.z + this._right.z * fLat
        );
        const fSc = 0.8 + rC * 0.7;
        tmpScale.setScalar(fSc);
        tmpMat.compose(tmpPos, tmpQuat, tmpScale);
        flowerMatrices.push(tmpMat.clone());
        const fCol = rA > 0.68 ? 0xfff8d2 : rA > 0.34 ? 0xffe46b : 0xd2ecff;
        flowerColors.push(new THREE.Color(fCol));
      }
    }

    // Create InstancedMesh pairs for all 4 pine/cedar prototypes
    for (let p = 0; p < this.treeProtos.length; p++) {
      const mats = protoMatrices[p];
      if (mats.length === 0) continue;
      const proto = this.treeProtos[p];
      const wInst = new THREE.InstancedMesh(proto.woodGeo, trunkMat, mats.length);
      const cInst = new THREE.InstancedMesh(proto.canopyGeo, foliageMat, mats.length);
      wInst.castShadow = !this.isSoftwareGl;
      cInst.castShadow = !this.isSoftwareGl;
      wInst.receiveShadow = true;
      for (let i = 0; i < mats.length; i++) {
        wInst.setMatrixAt(i, mats[i]);
        cInst.setMatrixAt(i, mats[i]);
        cInst.setColorAt(i, protoColors[p][i]);
      }
      wInst.instanceMatrix.needsUpdate = true;
      cInst.instanceMatrix.needsUpdate = true;
      if (cInst.instanceColor) cInst.instanceColor.needsUpdate = true;
      wInst.computeBoundingSphere();
      cInst.computeBoundingSphere();
      wInst.layers.enable(REFLECT_LAYER);
      cInst.layers.enable(REFLECT_LAYER);
      this.worldGroup.add(wInst);
      this.worldGroup.add(cInst);
    }

    // Create InstancedMesh for low embankment shrubs
    if (shrubMatrices.length > 0) {
      const shInst = new THREE.InstancedMesh(this.shrubGeo, foliageMat, shrubMatrices.length);
      for (let i = 0; i < shrubMatrices.length; i++) {
        shInst.setMatrixAt(i, shrubMatrices[i]);
        shInst.setColorAt(i, shrubColors[i]);
      }
      shInst.instanceMatrix.needsUpdate = true;
      if (shInst.instanceColor) shInst.instanceColor.needsUpdate = true;
      shInst.computeBoundingSphere();
      this.worldGroup.add(shInst);
    }

    // Delicate wildflower petal tufts
    if (flowerMatrices.length > 0) {
      const petalGeo = new THREE.OctahedronGeometry(0.085, 0);
      petalGeo.scale(1.0, 0.45, 1.0);
      const petalMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const fInst = new THREE.InstancedMesh(petalGeo, petalMat, flowerMatrices.length);
      for (let i = 0; i < flowerMatrices.length; i++) {
        fInst.setMatrixAt(i, flowerMatrices[i]);
        fInst.setColorAt(i, flowerColors[i]);
      }
      fInst.instanceMatrix.needsUpdate = true;
      if (fInst.instanceColor) fInst.instanceColor.needsUpdate = true;
      fInst.computeBoundingSphere();
      this.worldGroup.add(fInst);
    }
  }

  private buildHazards(): void {
    const tr = this.track;
    const coneMats: THREE.Matrix4[] = [];
    const barrierMats: THREE.Matrix4[] = [];
    const dummy = this._dummy;

    for (const h of tr.hazards) {
      h.cleared = false;
      h.hit = false;

      if (h.type === 'coneRow') {
        for (let i = 0; i < h.count; i++) {
          const cs = h.s + i * 1.65;
          tr.getFrameAtS(cs, this._pos, this._tan, this._right);
          dummy.position.set(
            this._pos.x + this._right.x * h.lateral,
            this._pos.y,
            this._pos.z + this._right.z * h.lateral
          );
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          coneMats.push(dummy.matrix.clone());
        }
      } else {
        tr.getFrameAtS(h.s, this._pos, this._tan, this._right);
        dummy.position.set(
          this._pos.x + this._right.x * h.lateral,
          this._pos.y,
          this._pos.z + this._right.z * h.lateral
        );
        dummy.rotation.set(0, Math.atan2(-this._tan.x, -this._tan.z), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        barrierMats.push(dummy.matrix.clone());
      }
    }

    // Batch ALL traffic cones into 3 InstancedMeshes!
    if (coneMats.length > 0) {
      const orangeMat = new THREE.MeshStandardMaterial({ color: 0xff5e1a, roughness: 0.42, metalness: 0.05 });
      const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8f9fc, roughness: 0.35, metalness: 0.05 });
      const baseGeo = new THREE.BoxGeometry(0.46, 0.06, 0.46).translate(0, 0.03, 0);
      const coneGeo = new THREE.ConeGeometry(0.18, 0.68, 12).translate(0, 0.38, 0);
      const stripeGeo = new THREE.CylinderGeometry(0.088, 0.125, 0.16, 12).translate(0, 0.44, 0);

      const baseInst = new THREE.InstancedMesh(baseGeo, orangeMat, coneMats.length);
      const coneInst = new THREE.InstancedMesh(coneGeo, orangeMat, coneMats.length);
      const stripeInst = new THREE.InstancedMesh(stripeGeo, whiteMat, coneMats.length);
      coneInst.castShadow = !this.isSoftwareGl;
      for (let i = 0; i < coneMats.length; i++) {
        baseInst.setMatrixAt(i, coneMats[i]);
        coneInst.setMatrixAt(i, coneMats[i]);
        stripeInst.setMatrixAt(i, coneMats[i]);
      }
      for (const inst of [baseInst, coneInst, stripeInst]) {
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
        this.worldGroup.add(inst);
      }
    }

    // Batch ALL road barriers into 3 InstancedMeshes!
    if (barrierMats.length > 0) {
      const frameMat = new THREE.MeshStandardMaterial({ color: 0xd9dce2, roughness: 0.5, metalness: 0.4 });
      const boardMat = new THREE.MeshStandardMaterial({ map: this.barrierTex, roughness: 0.45, metalness: 0.05 });
      const legGeo = new THREE.BoxGeometry(0.08, 1.02, 0.08);
      const boardGeo = new THREE.BoxGeometry(2.28, 0.46, 0.11).translate(0, 0.72, 0);

      const legInst = new THREE.InstancedMesh(legGeo, frameMat, barrierMats.length * 4);
      const boardInst = new THREE.InstancedMesh(boardGeo, boardMat, barrierMats.length);
      boardInst.castShadow = !this.isSoftwareGl;
      boardInst.layers.enable(REFLECT_LAYER);

      const localMat = new THREE.Matrix4();
      const legOffsets: Array<[number, number, number]> = [
        [-0.92, -0.18, 0.24],
        [-0.92, 0.18, -0.24],
        [0.92, -0.18, 0.24],
        [0.92, 0.18, -0.24],
      ];
      let li = 0;
      for (let i = 0; i < barrierMats.length; i++) {
        boardInst.setMatrixAt(i, barrierMats[i]);
        for (const [lx, lz, rx] of legOffsets) {
          dummy.position.set(lx, 0.48, lz);
          dummy.rotation.set(rx, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          localMat.multiplyMatrices(barrierMats[i], dummy.matrix);
          legInst.setMatrixAt(li++, localMat);
        }
      }
      legInst.instanceMatrix.needsUpdate = true;
      boardInst.instanceMatrix.needsUpdate = true;
      legInst.computeBoundingSphere();
      boardInst.computeBoundingSphere();
      this.worldGroup.add(legInst);
      this.worldGroup.add(boardInst);
    }
  }

  private spawnTraffic(): void {
    const kinds: VehicleKind[] = ['camperVan', 'sedan', 'coupe', 'suv', 'keiTruck'];
    const total = this.track.finishS;
    let idx = 0;
    for (let s = 145; s < total - 84; s += 112) {
      const kind = kinds[idx % kinds.length];
      idx++;
      const built = createRetroVehicle(kind, this.maxAnisotropy);
      // Oncoming vehicles drive up the LEFT lane (or occasionally right shoulder for excitement!)
      const onLeft = idx % 4 !== 0;
      const lateral = onLeft ? -2.45 : 2.35;
      const speed = onLeft ? 9.5 + (idx % 3) * 1.6 : 7.5 + (idx % 2) * 1.5;

      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(built.width * 1.32, built.length * 1.18),
        new THREE.MeshBasicMaterial({
          map: this.contactShadowTex,
          transparent: true,
          opacity: 0.56,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.028;
      shadow.renderOrder = 1;
      built.group.add(shadow);

      // Reflect vehicle chassis/wheels cleanly in puddles (skip flat contact shadow!)
      enableReflectLayer(built.group, new Set([shadow]));

      this.worldGroup.add(built.group);
      this.traffic.push({
        group: built.group,
        wheels: built.wheels,
        wheelRadius: built.wheelRadius,
        shadow,
        s,
        lateral,
        speed,
        width: built.width,
        length: built.length,
        kind,
        closePassed: false,
        hit: false,
      });
    }
  }

  private resetRunState(): void {
    this.raceTime = 0;
    this.playerS = 8;
    this.playerLat = 0.2;
    this.playerLatVel = 0;
    this.playerSpeed = 10.5;
    this.playerY = 0;
    this.playerVy = 0;
    this.airborne = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.airTime = 0;
    this.trickType = 'none';
    this.clearedHazardThisJump = false;

    this.sliding = false;
    this.slideDir = 1;
    this.slidePointsAcc = 0;
    this.slideTimeAcc = 0;

    this.score = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.tricksLanded = 0;
    this.popups = [];
    this.finishSummary = null;

    this.rivalS = 14.5;
    this.rivalLat = -1.6;
    this.rivalSpeed = 16.5;
    this.rivalWasAhead = true;
    this.overtakeCooldown = 0;
    this.rivalFinishTime = null;

    this.hitstopTimer = 0;
    this.shakeTimer = 0;
    this.shakeMag = 0;
    this.invulnTimer = 0;
    this.camRoll = 0;
    this.camFov = 62;
    this.victoryOrbitAngle = 0;
    this.inPuddle = false;
    this.fanIntensity = 0;
    this.roosterIntensity = 0;
    this.wakeSpawnTimer = 0;

    for (const d of this.droplets) d.alive = false;
    for (const w of this.wakes) w.alive = false;

    for (const h of this.track.hazards) {
      h.cleared = false;
      h.hit = false;
    }
    for (const hz of this.track.hintZones) {
      hz.triggered = false;
    }
    for (const car of this.traffic) {
      car.closePassed = false;
      car.hit = false;
    }
    this.positionActors(0.016);
  }

  public startRace(): void {
    this.audio.unlock();
    this.audio.setMusicActive(true);
    this.resetRunState();
    this.phase = 'playing';
    this.snapCameraToStart();
    this.emitHud(true);
  }

  public restartRace(): void {
    this.audio.unlock();
    this.audio.setMusicActive(true);
    this.resetRunState();
    this.phase = 'playing';
    this.snapCameraToStart();
    this.emitHud(true);
  }

  public chooseTrack(id: TrackId, startImmediately = false): void {
    this.audio.unlock();
    this.loadTrack(id);
    if (startImmediately) {
      this.audio.setMusicActive(true);
      this.phase = 'playing';
      this.snapCameraToStart();
    } else {
      this.audio.setMusicActive(false);
      this.phase = 'title';
    }
    this.emitHud(true);
  }

  public returnToTitle(): void {
    this.audio.setMusicActive(false);
    this.resetRunState();
    this.phase = 'title';
    this.emitHud(true);
  }

  public togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.audio.updateContinuous({ active: false, speedKmh: 0, inPuddle: false, sliding: false, airborne: false });
      this.emitHud(true);
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      this.lastFrameTs = performance.now();
      this.emitHud(true);
    }
  }

  public toggleMute(): void {
    this.audio.unlock();
    this.audio.toggleMute();
    this.emitHud(true);
  }

  public setTouchInput(key: 'left' | 'right' | 'up' | 'slide', active: boolean): void {
    this.touchHeld[key] = active;
  }

  public setTouchSteer(value: number): void {
    this.touchSteer = THREE.MathUtils.clamp(value, -1, 1);
  }

  private getCombinedSteer(): number {
    const keySteer = (this.held.right || this.touchHeld.right ? 1 : 0) - (this.held.left || this.touchHeld.left ? 1 : 0);
    if (keySteer !== 0) return keySteer;
    return this.touchSteer;
  }

  public triggerJump(): void {
    this.audio.unlock();
    this.jumpBufferTimer = 0.14;
  }

  private pushPopup(text: string, subtext?: string, tone: 'white' | 'gold' | 'cyan' = 'white', duration = 1.65): void {
    const id = this.nextPopupId++;
    this.popups.push({
      id,
      text,
      subtext,
      tone,
      createdAt: performance.now(),
      duration,
    });
    if (this.popups.length > 3) this.popups.shift();
  }

  private addScore(basePoints: number, label: string, boostCombo = false, tone: 'white' | 'gold' | 'cyan' = 'white', isOvertake = false): void {
    if (boostCombo) {
      this.combo = Math.min(5, this.combo + 1);
      this.comboTimer = 5.5;
    } else if (this.combo > 1) {
      this.comboTimer = Math.max(this.comboTimer, 3.8);
    }
    const mult = this.combo;
    const gained = Math.round(basePoints * mult);
    this.score += gained;
    const sub = mult > 1 ? `+${gained} x${mult}` : `+${gained}`;
    this.pushPopup(label, sub, mult > 1 ? 'gold' : tone, 1.7);
    this.audio.playChime(mult, isOvertake);
  }

  private snapCameraToStart(): void {
    this.track.getFrameAtS(this.playerS, this._pos, this._tan, this._right);
    this.camPos.copy(this._pos).addScaledVector(this._tan, -6.2).addScaledVector(this._right, this.playerLat * 0.5);
    this.camPos.y += 2.35;
    this.camLook.copy(this._pos).addScaledVector(this._tan, 12);
    this.camLook.y += 1.45;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  private positionActors(dt: number): void {
    const tr = this.track;
    // Player transform
    tr.getFrameAtS(this.playerS, this._pos, this._tan, this._right);
    this.playerRig.root.position.set(
      this._pos.x + this._right.x * this.playerLat,
      this._pos.y + this.playerY,
      this._pos.z + this._right.z * this.playerLat
    );
    const pYaw = Math.atan2(-this._tan.x, -this._tan.z);
    this.playerRig.root.rotation.set(0, pYaw, 0);
    // Keep contact shadow flush on road even during jump!
    this.playerRig.shadow.position.y = -this.playerY + 0.025;

    const steerInput = this.getCombinedSteer();
    const tuckInput = this.held.up || this.touchHeld.up;
    const playerTurnVel = this.phase === 'title'
      ? Math.sin(this.totalElapsed * 0.8 + 0.5) * 0.16
      : THREE.MathUtils.clamp(this.playerLatVel / 9.5, -1.2, 1.2);
    updateSkaterPose(
      this.playerRig,
      {
        time: this.totalElapsed,
        speedNorm: THREE.MathUtils.clamp(this.playerSpeed / 26, 0, 1.2),
        steer: this.phase === 'title' ? Math.sin(this.totalElapsed * 0.8) * 0.18 : steerInput,
        tucking: tuckInput && this.phase === 'playing',
        sliding: this.sliding && this.phase === 'playing',
        slideDir: this.slideDir,
        airborne: this.airborne,
        airProgress: THREE.MathUtils.clamp(this.airTime / 0.68, 0, 1),
        trickType: this.trickType,
        victory: this.phase === 'finished',
        heightAboveRoad: this.playerY,
        turnVel: playerTurnVel,
        jumpVel: this.airborne ? THREE.MathUtils.clamp(this.playerVy / 8.6, -1.2, 1.2) : 0,
      },
      dt
    );

    // Subtle invulnerability blink after bump
    if (this.invulnTimer > 0 && this.phase === 'playing') {
      this.playerRig.bodyPivot.visible = Math.floor(this.invulnTimer * 18) % 2 === 0;
    } else {
      this.playerRig.bodyPivot.visible = true;
    }

    // Rival ("Ren") transform
    tr.getFrameAtS(Math.min(this.rivalS, tr.totalLength + 25), this._rPos, this._rTan, this._rRight);
    this.rivalRig.root.position.set(
      this._rPos.x + this._rRight.x * this.rivalLat,
      this._rPos.y,
      this._rPos.z + this._rRight.z * this.rivalLat
    );
    this.rivalRig.root.rotation.set(0, Math.atan2(-this._rTan.x, -this._rTan.z), 0);
    const rivalCurv = tr.getCurvatureAtS(this.rivalS);
    updateSkaterPose(
      this.rivalRig,
      {
        time: this.totalElapsed + 1.2,
        speedNorm: THREE.MathUtils.clamp(this.rivalSpeed / 26, 0, 1.15),
        steer: THREE.MathUtils.clamp(rivalCurv * 90, -0.8, 0.8),
        tucking: true,
        sliding: Math.abs(rivalCurv) > 0.008,
        slideDir: Math.sign(rivalCurv || 1),
        airborne: false,
        airProgress: 0,
        trickType: 'none',
        victory: this.rivalS >= tr.finishS,
        heightAboveRoad: 0,
        turnVel: THREE.MathUtils.clamp(rivalCurv * 95, -1.0, 1.0),
        jumpVel: 0,
      },
      dt
    );

    // Position oncoming retro Japanese traffic cars
    for (const car of this.traffic) {
      tr.getFrameAtS(car.s, this._rPos, this._rTan, this._rRight);
      car.group.position.set(
        this._rPos.x + this._rRight.x * car.lateral,
        this._rPos.y,
        this._rPos.z + this._rRight.z * car.lateral
      );
      // Oncoming car faces opposite to road tangent (coming uphill toward the player!)
      const yaw = Math.atan2(this._rTan.x, this._rTan.z);
      car.group.rotation.set(0, yaw, 0);
      const safeDt = Math.min(Math.max(dt, 0), 0.05);
      for (const w of car.wheels) {
        w.rotation.x -= (car.speed * safeDt) / car.wheelRadius;
      }
    }
  }

  private spawnSprayFan(count: number, extraBoost = 1.0): void {
    const tr = this.track;
    tr.getFrameAtS(this.playerS, this._pos, this._tan, this._right);
    const px = this._pos.x + this._right.x * this.playerLat;
    const py = this._pos.y + 0.05;
    const pz = this._pos.z + this._right.z * this.playerLat;
    const speedFactor = THREE.MathUtils.clamp(this.playerSpeed / 24, 0.42, 1.48);

    // Motion-blurred needle-thin elongated spray streaks flung outward/backward at ~38–48° from front & rear wheels
    const dropCount = Math.min(28, Math.round(count * 2.0));
    for (let i = 0; i < dropCount; i++) {
      const d = this.droplets[this.dropletCursor];
      this.dropletCursor = (this.dropletCursor + 1) % this.dropletMax;
      const side = i % 2 === 0 ? -1 : 1;
      const isFront = (i & 2) === 0;
      const axleAlong = isFront ? 0.32 : -0.30;
      const wheelOut = isFront ? 0.14 : 0.16;
      const spread = (0.78 + Math.random() * 0.85) * extraBoost;
      const angleRad = (36 + Math.random() * 14) * (Math.PI / 180);
      const launchSpd = (3.6 + Math.random() * 4.8) * spread * speedFactor;

      d.alive = true;
      d.age = 0;
      d.life = 0.20 + Math.random() * 0.22;
      d.width = 0.06 + Math.random() * 0.08;
      d.baseLen = 0.34 + Math.random() * 0.48 * speedFactor;
      d.pos.set(
        px + this._right.x * side * (wheelOut + Math.random() * 0.12) + this._tan.x * (axleAlong - Math.random() * 0.14),
        py + Math.random() * 0.05,
        pz + this._right.z * side * (wheelOut + Math.random() * 0.12) + this._tan.z * (axleAlong - Math.random() * 0.14)
      );
      const outMag = Math.sin(angleRad) * launchSpd;
      const backMag = Math.cos(angleRad) * launchSpd * 0.88;
      d.vel.set(
        this._right.x * side * outMag - this._tan.x * backMag,
        (1.0 + Math.random() * 2.1) * spread,
        this._right.z * side * outMag - this._tan.z * backMag
      );
    }
  }

  private spawnWakeSegment(width: number, length: number): void {
    const tr = this.track;
    tr.getFrameAtS(this.playerS, this._pos, this._tan, this._right);
    const w = this.wakes[this.wakeCursor];
    this.wakeCursor = (this.wakeCursor + 1) % this.wakeMax;
    w.alive = true;
    w.age = 0;
    w.life = 1.5;
    w.width = width;
    w.length = length;
    w.yaw = Math.atan2(-this._tan.x, -this._tan.z);
    w.pos.set(
      this._pos.x + this._right.x * this.playerLat - this._tan.x * 0.34,
      this._pos.y + 0.032,
      this._pos.z + this._right.z * this.playerLat - this._tan.z * 0.34
    );
  }

  private updateSpray(dt: number): void {
    // Update front & rear twin V-shaped liquid water sheet fans hugging the mirror puddle surface
    const speedNorm = THREE.MathUtils.clamp(this.playerSpeed / 26, 0, 1.35);
    const targetFan = this.inPuddle && this.phase === 'playing' && this.playerSpeed > 6
      ? THREE.MathUtils.clamp(0.42 + speedNorm * 0.45 + (this.sliding ? 0.34 : 0), 0, 1.0)
      : 0;
    this.fanIntensity = THREE.MathUtils.damp(this.fanIntensity, targetFan, 14, dt);

    const targetRooster = this.inPuddle && this.phase === 'playing' && this.sliding && this.playerSpeed > 8
      ? THREE.MathUtils.clamp(0.55 + speedNorm * 0.45, 0, 1.0)
      : 0;
    this.roosterIntensity = THREE.MathUtils.damp(this.roosterIntensity, targetRooster, 12, dt);

    this.fanLeftMat.uniforms.uTime.value = this.totalElapsed;
    this.fanRightMat.uniforms.uTime.value = this.totalElapsed;
    this.fanFrontLeftMat.uniforms.uTime.value = this.totalElapsed + 0.37;
    this.fanFrontRightMat.uniforms.uTime.value = this.totalElapsed + 0.53;
    this.roosterMat.uniforms.uTime.value = this.totalElapsed + 0.19;

    this.fanLeftMat.uniforms.uOpacity.value = this.fanIntensity * 0.90;
    this.fanRightMat.uniforms.uOpacity.value = this.fanIntensity * 0.90;
    this.fanFrontLeftMat.uniforms.uOpacity.value = this.fanIntensity * 0.62;
    this.fanFrontRightMat.uniforms.uOpacity.value = this.fanIntensity * 0.62;
    this.roosterMat.uniforms.uOpacity.value = this.roosterIntensity * 0.94;

    if (this.fanIntensity > 0.02 || this.roosterIntensity > 0.02) {
      this.track.getFrameAtS(this.playerS, this._pos, this._tan, this._right);
      const pYaw = Math.atan2(-this._tan.x, -this._tan.z);
      const rearScaleX = (0.72 + speedNorm * 0.72) * (this.sliding ? 1.48 : 1.0);
      const rearScaleY = (0.46 + speedNorm * 0.38) * (this.sliding ? 1.12 : 1.0);
      const frontScaleX = rearScaleX * 0.64;
      const frontScaleY = rearScaleY * 0.58;
      // 38°–48° outward/backward diverging V-wake sweep (zero circular blobs)
      const vSweep = 0.72 + (this.sliding ? 0.12 : 0.0);

      // Rear wheels pair (low skimming liquid sheets flaring left/right & backward)
      this.fanLeft.visible = this.fanIntensity > 0.02;
      this.fanLeft.position.set(
        this._pos.x + this._right.x * (this.playerLat - 0.16) - this._tan.x * 0.28,
        this._pos.y + 0.032,
        this._pos.z + this._right.z * (this.playerLat - 0.16) - this._tan.z * 0.28
      );
      this.fanLeft.rotation.set(0.68, pYaw + vSweep, 0.24 + (this.sliding ? 0.16 : 0));
      this.fanLeft.scale.set(-rearScaleX, rearScaleY, 1);

      this.fanRight.visible = this.fanIntensity > 0.02;
      this.fanRight.position.set(
        this._pos.x + this._right.x * (this.playerLat + 0.16) - this._tan.x * 0.28,
        this._pos.y + 0.032,
        this._pos.z + this._right.z * (this.playerLat + 0.16) - this._tan.z * 0.28
      );
      this.fanRight.rotation.set(0.68, pYaw - vSweep, -0.24 - (this.sliding ? 0.16 : 0));
      this.fanRight.scale.set(rearScaleX, rearScaleY, 1);

      // Front wheels pair (tighter low V-cut blades slicing ahead of rear fans)
      this.fanFrontLeft.visible = this.fanIntensity > 0.02;
      this.fanFrontLeft.position.set(
        this._pos.x + this._right.x * (this.playerLat - 0.14) + this._tan.x * 0.30,
        this._pos.y + 0.028,
        this._pos.z + this._right.z * (this.playerLat - 0.14) + this._tan.z * 0.30
      );
      this.fanFrontLeft.rotation.set(0.84, pYaw + (vSweep - 0.08), 0.30);
      this.fanFrontLeft.scale.set(-frontScaleX, frontScaleY, 1);

      this.fanFrontRight.visible = this.fanIntensity > 0.02;
      this.fanFrontRight.position.set(
        this._pos.x + this._right.x * (this.playerLat + 0.14) + this._tan.x * 0.30,
        this._pos.y + 0.028,
        this._pos.z + this._right.z * (this.playerLat + 0.14) + this._tan.z * 0.30
      );
      this.fanFrontRight.rotation.set(0.84, pYaw - (vSweep - 0.08), -0.30);
      this.fanFrontRight.scale.set(frontScaleX, frontScaleY, 1);

      // Sweeping rooster-tail water sheet erupting off the outside angled deck edge during Space slides
      if (this.roosterIntensity > 0.02) {
        const outSide = -this.slideDir; // throws water outward from carved corner line
        const rScaleX = 0.85 + speedNorm * 0.62;
        const rScaleY = 0.72 + speedNorm * 0.44;
        this.roosterMesh.visible = true;
        this.roosterMesh.position.set(
          this._pos.x + this._right.x * (this.playerLat + outSide * 0.18) - this._tan.x * 0.16,
          this._pos.y + 0.04,
          this._pos.z + this._right.z * (this.playerLat + outSide * 0.18) - this._tan.z * 0.16
        );
        this.roosterMesh.rotation.set(0.42, pYaw - outSide * 0.56, -outSide * 0.30);
        this.roosterMesh.scale.set(outSide * rScaleX, rScaleY, 1);
      } else {
        this.roosterMesh.visible = false;
      }

      // Emit persistent diverging V-cut wake ribbon segments strictly inside puddles
      if (this.inPuddle && this.phase === 'playing') {
        this.wakeSpawnTimer += dt;
        if (this.wakeSpawnTimer >= 0.032) {
          this.wakeSpawnTimer = 0;
          const wakeW = (this.sliding ? 1.42 : 0.72) + speedNorm * 0.24;
          const wakeL = Math.max(1.25, this.playerSpeed * 0.098);
          this.spawnWakeSegment(wakeW, wakeL);
        }
      }
    } else {
      this.fanLeft.visible = false;
      this.fanRight.visible = false;
      this.fanFrontLeft.visible = false;
      this.fanFrontRight.visible = false;
      this.roosterMesh.visible = false;
    }

    // Update velocity-aligned razor-thin needle spray streak instances
    const dropAlphaAttr = this.dropletInst.geometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < this.dropletMax; i++) {
      const d = this.droplets[i];
      if (!d.alive) {
        this.dropletAlphas[i] = 0;
        continue;
      }
      d.age += dt;
      if (d.age >= d.life) {
        d.alive = false;
        this.dropletAlphas[i] = 0;
        this._dummy.position.set(0, -999, 0);
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        this.dropletInst.setMatrixAt(i, this._dummy.matrix);
        continue;
      }
      d.vel.y -= 13.8 * dt;
      d.pos.addScaledVector(d.vel, dt);
      const t = d.age / d.life;
      this.dropletAlphas[i] = (1 - t) * (1 - t * 0.65) * 0.90;

      // Orient needle-thin streak quad directly along velocity vector
      const speed = d.vel.length();
      if (speed > 0.05) {
        this._tmp.copy(d.vel).divideScalar(speed);
        this._fxQuat.setFromUnitVectors(this._xAxis, this._tmp);
      }
      this._dummy.position.copy(d.pos);
      this._dummy.quaternion.copy(this._fxQuat);
      const stretch = d.baseLen * (0.75 + speed * 0.095);
      this._dummy.scale.set(stretch, d.width * (1.0 - t * 0.35), 1);
      this._dummy.updateMatrix();
      this.dropletInst.setMatrixAt(i, this._dummy.matrix);
    }
    this.dropletInst.instanceMatrix.needsUpdate = true;
    dropAlphaAttr.needsUpdate = true;

    // Update persistent road-hugging wake foam trail quads
    const wakeAlphaAttr = this.wakeInst.geometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < this.wakeMax; i++) {
      const w = this.wakes[i];
      if (!w.alive) {
        this.wakeAlphas[i] = 0;
        continue;
      }
      w.age += dt;
      if (w.age >= w.life) {
        w.alive = false;
        this.wakeAlphas[i] = 0;
        this._dummy.position.set(0, -999, 0);
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        this.wakeInst.setMatrixAt(i, this._dummy.matrix);
        continue;
      }
      const t = w.age / w.life;
      this.wakeAlphas[i] = (1 - t) * (1 - t) * 0.72;
      this._dummy.position.copy(w.pos);
      this._fxQuat.setFromAxisAngle(this._yAxis, w.yaw);
      this._dummy.quaternion.copy(this._fxQuat);
      // Wake gently fans wider as it dissipates over the puddle
      this._dummy.scale.set(w.width * (1 + t * 0.85), 1, w.length * (1 + t * 0.25));
      this._dummy.updateMatrix();
      this.wakeInst.setMatrixAt(i, this._dummy.matrix);
    }
    this.wakeInst.instanceMatrix.needsUpdate = true;
    wakeAlphaAttr.needsUpdate = true;
  }

  private updatePlaying(dt: number): void {
    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    this.raceTime += dt;
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.overtakeCooldown = Math.max(0, this.overtakeCooldown - dt);

    if (this.combo > 1) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 1;
        this.comboTimer = 0;
      }
    }

    const tr = this.track;
    const slope = tr.getSlopeAtS(this.playerS);
    const curv = tr.getCurvatureAtS(this.playerS);

    const steer = this.getCombinedSteer();
    const tuck = this.held.up || this.touchHeld.up;
    const wantSlide = this.held.slide || this.touchHeld.slide;

    // Speed dynamics (~30 to 105 km/h depending on slope & tuck!)
    const targetSpeed = tuck
      ? 24.8 + slope * 78.0
      : 16.5 + slope * 68.0;
    const accelRate = tuck ? 4.8 : 2.6;
    if (this.playerSpeed < targetSpeed) {
      this.playerSpeed += accelRate * dt;
    } else {
      this.playerSpeed += (targetSpeed - this.playerSpeed) * Math.min(1, dt * 1.4);
    }

    // Slide / drift mechanic (Space hold)
    if (wantSlide && !this.airborne && this.playerSpeed > 11.5) {
      if (!this.sliding) {
        this.sliding = true;
        this.slideDir = Math.abs(steer) > 0.1 ? Math.sign(steer) : Math.sign(curv || 1);
        this.slidePointsAcc = 0;
        this.slideTimeAcc = 0;
      }
      this.slideTimeAcc += dt;
      // Gentle speed scrub during drift (faster through bends!)
      this.playerSpeed = Math.max(13.5, this.playerSpeed - dt * 1.65);
      // Award slide points proportional to speed & cornering curvature
      const rate = 115 + Math.abs(curv) * 18000 + this.playerSpeed * 2.5;
      this.slidePointsAcc += rate * dt;
      // Water spray wake ONLY when slicing through puddle sheets (no splash on dry asphalt!)
      if (this.inPuddle) {
        this.spawnSprayFan(8, 1.48);
      }
    } else if (this.sliding) {
      this.sliding = false;
      const pts = Math.round(this.slidePointsAcc / 10) * 10;
      if (pts >= 60 && this.slideTimeAcc >= 0.35) {
        this.addScore(pts, 'Slide', false, 'white');
      }
      this.slidePointsAcc = 0;
      this.slideTimeAcc = 0;
    }

    // Steering + centrifugal push through sharp curves
    const steerAuthority = this.sliding ? 11.2 : 8.4;
    const centrifugal = curv * this.playerSpeed * this.playerSpeed * (this.sliding ? 0.35 : 0.88);
    const targetLatVel = steer * steerAuthority - centrifugal;
    this.playerLatVel = THREE.MathUtils.damp(this.playerLatVel, targetLatVel, 9.5, dt);
    this.playerLat += this.playerLatVel * dt;

    const maxLat = tr.roadWidth * 0.5 - 0.75;
    if (Math.abs(this.playerLat) > maxLat) {
      this.playerLat = Math.sign(this.playerLat) * maxLat;
      this.playerLatVel *= -0.25;
      this.playerSpeed = Math.max(11, this.playerSpeed - dt * 4.5);
    }

    this.playerSpeed = THREE.MathUtils.clamp(this.playerSpeed, 8.5, 30.2); // max ~108 km/h
    this.playerS += this.playerSpeed * dt;

    // Jump buffering & coyote time
    if (!this.airborne) {
      this.coyoteTimer = 0.1;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer -= dt;
      if (this.coyoteTimer > 0) {
        this.airborne = true;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
        this.playerVy = 8.6;
        this.airTime = 0;
        this.clearedHazardThisJump = false;
        this.sliding = false;
        this.trickType = this.trickCounter % 2 === 0 ? 'kickflip' : 'varial';
        this.trickCounter++;
        this.audio.playJump();
      }
    }

    // Vertical jump arc
    if (this.airborne) {
      this.airTime += dt;
      this.playerVy -= 23.5 * dt;
      this.playerY += this.playerVy * dt;
      if (this.playerY <= 0) {
        this.playerY = 0;
        this.playerVy = 0;
        this.airborne = false;
        const wetnessNow = tr.getPuddleWetness(this.playerS, this.playerLat);
        this.audio.playLand(wetnessNow > 0.34);
        if (wetnessNow > 0.34) {
          this.spawnSprayFan(18, 1.55);
        }

        if (this.airTime >= 0.32 && this.trickType !== 'none') {
          this.tricksLanded++;
          if (this.clearedHazardThisJump) {
            this.addScore(240, 'Over the cones', true, 'gold');
          } else if (this.trickType === 'kickflip') {
            this.addScore(150, 'Big kickflip', false, 'gold');
          } else {
            this.addScore(150, 'Big varial', false, 'gold');
          }
        }
        this.trickType = 'none';
      }
    }

    // Puddle wetness check (100% synced with elongated rain-sheet mask!)
    const wetness = tr.getPuddleWetness(this.playerS, this.playerLat);
    this.inPuddle = !this.airborne && wetness > 0.34;
    if (this.inPuddle && this.playerSpeed > 7) {
      this.spawnSprayFan(this.sliding ? 8 : 5, 0.85 + this.playerSpeed / 30);
    }

    // Corner hint zone
    for (const hz of tr.hintZones) {
      if (!hz.triggered && this.playerS >= hz.s) {
        hz.triggered = true;
        this.pushPopup('Hold space', 'to slide through the bend', 'white', 2.4);
      }
    }

    // Hazard collision & jumping-over-cones detection
    for (const h of tr.hazards) {
      const ds = h.s - this.playerS;
      const inLong = h.type === 'coneRow'
        ? this.playerS >= h.s - 0.8 && this.playerS <= h.s + h.length + 0.6
        : Math.abs(ds) < 0.9;
      if (!inLong) continue;

      const dLat = Math.abs(this.playerLat - h.lateral);
      if (dLat < h.width * 0.5 + 0.42) {
        if (this.airborne && this.playerY > 0.58) {
          if (!h.cleared) {
            h.cleared = true;
            this.clearedHazardThisJump = true;
          }
        } else if (!h.hit && this.invulnTimer <= 0) {
          h.hit = true;
          this.handleCollision(h.lateral < this.playerLat ? 1 : -1);
        }
      }
    }

    // Oncoming retro vehicles movement, collisions & close-pass bonus
    for (const car of this.traffic) {
      // Advance cars smoothly around player's sightline so traffic stays lively
      car.s -= car.speed * dt;
      if (car.s < this.playerS - 45 && car.s < tr.finishS - 74) {
        car.s += 112 * this.traffic.length;
        car.closePassed = false;
        car.hit = false;
        if (car.s > tr.finishS - 79) car.s = -200; // hide behind start after finish line
      }
      if (car.s < 0) continue;

      const ds = Math.abs(car.s - this.playerS);
      const dLat = Math.abs(this.playerLat - car.lateral);
      const hitLat = car.width * 0.5 + 0.34;
      const hitLong = car.length * 0.5 + 0.32;

      if (ds < hitLong && dLat < hitLat) {
        if (this.playerY < 1.25 && !car.hit && this.invulnTimer <= 0) {
          car.hit = true;
          this.handleCollision(this.playerLat >= car.lateral ? 1 : -1);
        }
      } else if (!car.closePassed && !car.hit && ds < hitLong + 0.9 && dLat < hitLat + 1.35) {
        car.closePassed = true;
        this.addScore(120, 'Close pass', false, 'cyan');
      }
    }

    // Rival ("Ren") tension-balanced AI pacing
    const gap = this.rivalS - this.playerS;
    const rivalBase = tr.getSlopeAtS(this.rivalS) * 62 + 17.6;
    const rubberBand = THREE.MathUtils.clamp(-gap * 0.09, -3.4, 2.9);
    const targetRivalSpeed = THREE.MathUtils.clamp(rivalBase + rubberBand, 14.5, 25.4);
    this.rivalSpeed = THREE.MathUtils.damp(this.rivalSpeed, targetRivalSpeed, 2.2, dt);
    this.rivalS += this.rivalSpeed * dt;
    // Gentle lane weaving around oncoming traffic
    const desiredRivalLat = Math.sin(this.rivalS * 0.015) * 1.65 + (Math.abs(tr.getCurvatureAtS(this.rivalS)) > 0.006 ? 0.8 : 0);
    this.rivalLat = THREE.MathUtils.damp(this.rivalLat, THREE.MathUtils.clamp(desiredRivalLat, -2.5, 2.6), 3.0, dt);

    if (this.rivalFinishTime === null && this.rivalS >= tr.finishS) {
      this.rivalFinishTime = this.raceTime;
    }

    // Overtake bonus ("Past Ren +250")
    const rivalAheadNow = this.rivalS > this.playerS;
    if (this.rivalWasAhead && !rivalAheadNow && this.overtakeCooldown <= 0 && this.raceTime > 2.5) {
      this.overtakeCooldown = 6.5;
      this.addScore(250, 'Past Ren', false, 'cyan', true);
    }
    this.rivalWasAhead = rivalAheadNow;

    // Cross Torii Gate Finish Line!
    if (this.playerS >= tr.finishS) {
      this.finishRace();
    }
  }

  private handleCollision(pushDir: number): void {
    this.hitstopTimer = 0.055;
    this.shakeTimer = 0.34;
    this.shakeMag = 0.42;
    this.invulnTimer = 1.25;
    this.combo = 1;
    this.comboTimer = 0;
    this.playerSpeed = Math.max(9.0, this.playerSpeed * 0.56);
    this.playerLatVel = pushDir * 6.5;
    this.audio.playCrash();
  }

  private finishRace(): void {
    this.phase = 'finished';
    this.sliding = false;
    this.audio.updateContinuous({ active: false, speedKmh: 0, inPuddle: false, sliding: false, airborne: false });
    const won = this.rivalFinishTime === null || this.playerS >= this.rivalS;
    this.audio.playVictory(won);

    const bestMap = loadBestTimes();
    const prevBest = bestMap[this.trackId];
    const isNewBest = prevBest === undefined || this.raceTime < prevBest;
    const bestTimeSec = isNewBest ? this.raceTime : prevBest!;
    if (isNewBest) saveBestTime(this.trackId, this.raceTime);

    const fastTimeBonus = Math.max(250, Math.round((105 - this.raceTime) * 98));
    const totalScore = this.score + fastTimeBonus;

    this.finishSummary = {
      won,
      timeSec: this.raceTime,
      bestTimeSec,
      isNewBest,
      trickScore: this.score,
      fastTimeBonus,
      totalScore,
      tricksLanded: this.tricksLanded,
      rivalTimeSec: this.rivalFinishTime ?? this.raceTime + Math.max(0.8, (this.playerS - this.rivalS) / 20),
    };
    this.emitHud(true);
  }

  private updateCamera(dt: number): void {
    const tr = this.track;
    tr.getFrameAtS(Math.min(this.playerS, tr.totalLength), this._pos, this._tan, this._right);

    if (this.phase === 'title') {
      // Sweeping atmospheric establishing shot behind & slightly right of the poised skater overlooking ocean + clouds!
      const sway = Math.sin(this.totalElapsed * 0.28) * 1.4;
      this._camDesired
        .copy(this._pos)
        .addScaledVector(this._tan, -5.6)
        .addScaledVector(this._right, -0.8 + sway);
      this._camDesired.y += 2.1 + Math.sin(this.totalElapsed * 0.35) * 0.16;
      this._camLookTmp.copy(this._pos).addScaledVector(this._tan, 24).addScaledVector(this._right, 3.2);
      this._camLookTmp.y += 1.4;
      this.camPos.lerp(this._camDesired, Math.min(1, dt * 3));
      this.camLook.lerp(this._camLookTmp, Math.min(1, dt * 3));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camFov = THREE.MathUtils.damp(this.camFov, 58, 4, dt);
      if (Math.abs(this.camera.fov - this.camFov) > 0.05) {
        this.camera.fov = this.camFov;
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    if (this.phase === 'finished') {
      // Keep rolling gently under/past the Torii gate into a celebratory orbit showing the cheering skater & Ren behind!
      this.playerSpeed = THREE.MathUtils.damp(this.playerSpeed, 5.5, 1.4, dt);
      this.playerS = Math.min(Math.min(tr.totalLength - 40, tr.finishS + 32), this.playerS + this.playerSpeed * dt);
      this.rivalS = Math.min(Math.min(tr.totalLength - 50, tr.finishS + 20), this.rivalS + 7.2 * dt);
      this.victoryOrbitAngle += dt * 0.42;

      tr.getFrameAtS(Math.min(this.playerS, tr.totalLength), this._pos, this._tan, this._right);
      const px = this._pos.x + this._right.x * this.playerLat;
      const py = this._pos.y;
      const pz = this._pos.z + this._right.z * this.playerLat;

      const angle = Math.atan2(this._tan.x, this._tan.z) + 0.55 + Math.sin(this.victoryOrbitAngle) * 0.72;
      const dist = 5.4;
      this._camDesired.set(px + Math.sin(angle) * dist, py + 1.55, pz + Math.cos(angle) * dist);
      this._camLookTmp.set(px, py + 1.12, pz);

      this.camPos.lerp(this._camDesired, Math.min(1, dt * 2.8));
      this.camLook.lerp(this._camLookTmp, Math.min(1, dt * 3.5));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camFov = THREE.MathUtils.damp(this.camFov, 56, 3, dt);
      if (Math.abs(this.camera.fov - this.camFov) > 0.05) {
        this.camera.fov = this.camFov;
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    // Dynamic high-speed downhill chase camera!
    const speedNorm = THREE.MathUtils.clamp(this.playerSpeed / 27.5, 0, 1.15);
    const curv = tr.getCurvatureAtS(this.playerS);
    const steer = this.getCombinedSteer();

    const backDist = 4.65 + speedNorm * 0.95;
    const height = 1.98 + this.playerY * 0.35 + (this.sliding ? -0.18 : 0);

    const desiredPos = this._tmp
      .copy(this._pos)
      .addScaledVector(this._right, this.playerLat * 0.86)
      .addScaledVector(this._tan, -backDist);
    desiredPos.y += height;

    const desiredLook = this._lookTarget
      .copy(this._pos)
      .addScaledVector(this._right, this.playerLat * 0.65)
      .addScaledVector(this._tan, 16.5);
    desiredLook.y += 1.48 + this.playerY * 0.45;

    this.camPos.x = THREE.MathUtils.damp(this.camPos.x, desiredPos.x, 12, dt);
    this.camPos.y = THREE.MathUtils.damp(this.camPos.y, desiredPos.y, 11, dt);
    this.camPos.z = THREE.MathUtils.damp(this.camPos.z, desiredPos.z, 12, dt);
    this.camLook.x = THREE.MathUtils.damp(this.camLook.x, desiredLook.x, 14, dt);
    this.camLook.y = THREE.MathUtils.damp(this.camLook.y, desiredLook.y, 12, dt);
    this.camLook.z = THREE.MathUtils.damp(this.camLook.z, desiredLook.z, 14, dt);

    this.camera.position.copy(this.camPos);

    // Camera shake on collisions
    if (this.shakeTimer > 0) {
      this.shakeTimer -= dt;
      const m = this.shakeMag * (this.shakeTimer / 0.34);
      this.camera.position.x += (Math.random() - 0.5) * m;
      this.camera.position.y += (Math.random() - 0.5) * m * 0.7;
    }

    this.camera.lookAt(this.camLook);

    // Dramatic smooth Dutch-angle roll leaning into bends & slides!
    const targetRoll = THREE.MathUtils.clamp(
      -curv * 14.5 - steer * 0.055 - (this.sliding ? this.slideDir * 0.085 : 0),
      -0.22,
      0.22
    );
    this.camRoll = THREE.MathUtils.damp(this.camRoll, targetRoll, 6.5, dt);
    this.camera.rotateZ(this.camRoll);

    // Dynamic FOV widening with speed (crisp anime rush near 90-105 km/h!)
    const targetFov = 60 + Math.pow(speedNorm, 1.35) * 18;
    this.camFov = THREE.MathUtils.damp(this.camFov, targetFov, 5.5, dt);
    if (Math.abs(this.camera.fov - this.camFov) > 0.05) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private renderMirrorReflection(): void {
    // Anchor the planar mirror directly on the road plane beneath the skater!
    this.track.getFrameAtS(Math.min(this.playerS, this.track.totalLength), this._planePt, this._tan, this._right);
    this._planePt.y += 0.015;
    // Slight slope-normal alignment blended gently toward world up for rock-solid reflections
    this._tmp2.crossVectors(this._tan, this._right).negate();
    if (this._tmp2.lengthSq() > 1e-6) this._tmp2.normalize();
    else this._tmp2.set(0, 1, 0);
    this._planeN.copy(this._up).lerp(this._tmp2, 0.28);
    if (this._planeN.lengthSq() > 1e-6) this._planeN.normalize();
    else this._planeN.set(0, 1, 0);
    if (this._planeN.y < 0) this._planeN.negate();

    // Reflect main camera eye, forward look point, and up vector across the local road plane
    this._camPosRef.copy(this.camera.position);
    this.camera.getWorldDirection(this._camFwd);
    this._camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();

    const reflectPoint = (pt: THREE.Vector3, out: THREE.Vector3) => {
      const dist = this._tmp.subVectors(pt, this._planePt).dot(this._planeN);
      out.copy(pt).addScaledVector(this._planeN, -2 * dist);
    };
    const reflectDir = (dir: THREE.Vector3, out: THREE.Vector3) => {
      const d = dir.dot(this._planeN);
      out.copy(dir).addScaledVector(this._planeN, -2 * d);
      if (out.lengthSq() > 1e-6) out.normalize();
      else out.set(0, 1, 0);
    };

    reflectPoint(this._camPosRef, this._mEye);
    const lookWorld = this._tmp.copy(this._camPosRef).addScaledVector(this._camFwd, 20);
    reflectPoint(lookWorld, this._mLook);
    reflectDir(this._camUp, this._mUp);

    this.mirrorCamera.fov = this.camera.fov;
    this.mirrorCamera.aspect = this.camera.aspect;
    this.mirrorCamera.near = this.camera.near;
    this.mirrorCamera.far = this.camera.far;
    this.mirrorCamera.position.copy(this._mEye);
    this.mirrorCamera.up.copy(this._mUp);
    this.mirrorCamera.lookAt(this._mLook);
    this.mirrorCamera.updateMatrixWorld(true);
    this.mirrorCamera.updateProjectionMatrix();

    // Pass mirror projection*view matrix directly to wet-road shader!
    this._mat4.multiplyMatrices(this.mirrorCamera.projectionMatrix, this.mirrorCamera.matrixWorldInverse);
    this.wetRoadMat.uniforms.uMirrorMatrix.value.copy(this._mat4);

    // Clip geometry under road during reflection pass
    this.mirrorClipPlane.setFromNormalAndCoplanarPoint(
      this._planeN,
      this._tmp.copy(this._planePt).addScaledVector(this._planeN, -0.08)
    );

    const prevRoadVis = this.roadMesh.visible;
    const prevOceanVis = this.oceanMesh.visible;
    const prevWaterFxVis = this.waterFxGroup.visible;
    const prevWakeVis = this.wakeInst.visible;
    const prevPShadowVis = this.playerRig.shadow.visible;
    const prevRShadowVis = this.rivalRig.shadow.visible;
    const prevShadowAuto = this.renderer.shadowMap.autoUpdate;
    const prevClearCol = this.renderer.getClearColor(this._clearCol);
    const prevClearAlpha = this.renderer.getClearAlpha();

    // Prevent WebGLRenderTarget feedback loops & exclude ground decals/under-road ocean during reflection pass
    this.roadMesh.visible = false;
    this.oceanMesh.visible = false;
    this.waterFxGroup.visible = false;
    this.wakeInst.visible = false;
    this.playerRig.shadow.visible = false;
    this.rivalRig.shadow.visible = false;
    const prevVis = this._prevCarShadowVis;
    prevVis.length = this.traffic.length;
    for (let i = 0; i < this.traffic.length; i++) {
      prevVis[i] = this.traffic[i].shadow.visible;
      this.traffic[i].shadow.visible = false;
    }
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.clippingPlanes = [this.mirrorClipPlane];

    try {
      this.renderer.setClearColor(TRACK_PALETTES[this.trackId].skyHorizon, 1);
      this.renderer.setRenderTarget(this.mirrorRT);
      this.renderer.clear(true, true, false);
      this.renderer.render(this.scene, this.mirrorCamera);
    } finally {
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(prevClearCol, prevClearAlpha);
      this.renderer.clippingPlanes = [];
      this.renderer.shadowMap.autoUpdate = prevShadowAuto;
      this.roadMesh.visible = prevRoadVis;
      this.oceanMesh.visible = prevOceanVis;
      this.waterFxGroup.visible = prevWaterFxVis;
      this.wakeInst.visible = prevWakeVis;
      this.playerRig.shadow.visible = prevPShadowVis;
      this.rivalRig.shadow.visible = prevRShadowVis;
      for (let i = 0; i < this.traffic.length; i++) {
        this.traffic[i].shadow.visible = prevVis[i];
      }
    }
  }

  private emitHud(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastHudEmit < 48) return; // ~20Hz HUD update, zero React render spam
    this.lastHudEmit = now;

    // Prune expired popups
    this.popups = this.popups.filter((p) => now - p.createdAt < p.duration * 1000);

    const speedKmh = Math.round(this.playerSpeed * 3.6);
    const speedLineIntensity =
      this.phase === 'playing' && speedKmh > 72
        ? THREE.MathUtils.clamp((speedKmh - 72) / 28, 0, 1)
        : 0;

    this.onHudUpdate({
      phase: this.phase,
      trackId: this.trackId,
      timeSec: this.raceTime,
      speedKmh,
      score: this.score,
      combo: this.combo,
      comboTimer: this.comboTimer,
      rivalGapMeters: Math.round(this.rivalS - this.playerS),
      progress: THREE.MathUtils.clamp(this.playerS / this.track.finishS, 0, 1),
      playerMapPos: this.track.projectToMinimap(this.playerS),
      rivalMapPos: this.track.projectToMinimap(this.rivalS),
      speedLineIntensity,
      inPuddle: this.inPuddle,
      sliding: this.sliding,
      airborne: this.airborne,
      popups: [...this.popups],
      finish: this.finishSummary,
      muted: this.audio.isMuted(),
    });
  }

  public getMinimapPoints() {
    return this.track.minimapPoints;
  }

  private updateUniformsAndShadow(): void {
    // Texel-snapped tight ±35m DirectionalLight shadow camera centered on player (zero shadow shimmering!)
    const sd = TRACK_PALETTES[this.trackId].sunDir;
    this._sunDir.set(sd[0], sd[1], sd[2]).normalize();
    const pPos = this.playerRig.root.position;
    if (!this.isSoftwareGl && this.keyLight.castShadow) {
      const frustumWorldWidth = 70; // ±35m
      const texelSize = frustumWorldWidth / 2048;
      this._shRight.crossVectors(this._up, this._sunDir);
      if (this._shRight.lengthSq() < 1e-6) this._shRight.set(1, 0, 0);
      else this._shRight.normalize();
      this._shUp.crossVectors(this._sunDir, this._shRight).normalize();

      const rx = Math.round(pPos.dot(this._shRight) / texelSize) * texelSize;
      const ry = Math.round(pPos.dot(this._shUp) / texelSize) * texelSize;
      const rz = pPos.dot(this._sunDir);
      this._shTarget
        .set(0, 0, 0)
        .addScaledVector(this._shRight, rx)
        .addScaledVector(this._shUp, ry)
        .addScaledVector(this._sunDir, rz);
      this.keyLight.target.position.copy(this._shTarget);
      this.keyLight.position.copy(this._shTarget).addScaledVector(this._sunDir, 62);
    } else {
      this.keyLight.target.position.copy(pPos);
      this.keyLight.position.copy(pPos).addScaledVector(this._sunDir, 62);
    }

    // Keep sky dome centered on camera
    this.skyMesh.position.copy(this.camera.position);

    // Update shader uniforms (pass player forward tangent for V-wake shear inside mirror puddles)
    this.track.getFrameAtS(Math.min(this.playerS, this.track.totalLength), this._pos, this._tan, this._right);
    this.skyMat.uniforms.uTime.value = this.totalElapsed;
    this.oceanMat.uniforms.uTime.value = this.totalElapsed;
    this.wetRoadMat.uniforms.uTime.value = this.totalElapsed;
    this.wetRoadMat.uniforms.uPlayerPos.value.copy(pPos);
    this.wetRoadMat.uniforms.uPlayerFwd.value.copy(this._tan);
    this.wetRoadMat.uniforms.uPlayerInPuddle.value = this.inPuddle ? 1.0 : 0.0;
    if (this.foliageMat) this.foliageMat.uniforms.uTime.value = this.totalElapsed;
  }

  private tick = (): void => {
    if (this.disposed) return;

    // Throttle cleanly when browser tab is hidden (zero wasted GPU cycles!)
    if (this.tabHidden) {
      this.lastFrameTs = performance.now();
      this.scheduleNextFrame();
      return;
    }

    const now = performance.now();
    const rawDt = (now - this.lastFrameTs) * 0.001;
    this.lastFrameTs = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    if (this.phase !== 'paused') {
      this.totalElapsed += dt;

      if (this.phase === 'playing') {
        this.updatePlaying(dt);
      }
      this.positionActors(dt);
      this.updateSpray(dt);
      this.updateCamera(dt);
      this.updateUniformsAndShadow();

      this.audio.updateContinuous({
        active: this.phase === 'playing',
        speedKmh: this.playerSpeed * 3.6,
        inPuddle: this.inPuddle,
        sliding: this.sliding,
        airborne: this.airborne,
      });

      // Hero pass: real-time planar mirror reflection inside road puddles (REFLECT_LAYER only, 2x faster!)
      this.renderMirrorReflection();
      this.renderer.render(this.scene, this.camera);
      this.emitHud(false);
    }

    this.scheduleNextFrame();
  };

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      // Pace software WebGL cleanly via GPU fenceSync + 80ms pause (per Three.js skill)
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(this.tick, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }
    this.audio.unlock();

    if (code === 'KeyA' || code === 'ArrowLeft') this.held.left = true;
    if (code === 'KeyD' || code === 'ArrowRight') this.held.right = true;
    if (code === 'KeyW' || code === 'ArrowUp') this.held.up = true;
    if (code === 'Space') {
      if (this.phase === 'title') {
        this.startRace();
        return;
      }
      this.held.slide = true;
    }
    if (code === 'Enter' && this.phase === 'title') {
      this.startRace();
    }
    if ((code === 'KeyJ' || code === 'KeyK') && !e.repeat && this.phase === 'playing') {
      this.triggerJump();
    }
    if ((code === 'Escape' || code === 'KeyP') && !e.repeat && (this.phase === 'playing' || this.phase === 'paused')) {
      this.togglePause();
    }
    if (code === 'KeyM' && !e.repeat) {
      this.toggleMute();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const code = e.code;
    if (code === 'KeyA' || code === 'ArrowLeft') this.held.left = false;
    if (code === 'KeyD' || code === 'ArrowRight') this.held.right = false;
    if (code === 'KeyW' || code === 'ArrowUp') this.held.up = false;
    if (code === 'Space') this.held.slide = false;
  };

  private onBlur = (): void => {
    this.held.left = false;
    this.held.right = false;
    this.held.up = false;
    this.held.slide = false;
    this.touchHeld.left = false;
    this.touchHeld.right = false;
    this.touchHeld.up = false;
    this.touchHeld.slide = false;
    this.touchSteer = 0;
  };

  private onVisibilityChange = (): void => {
    this.tabHidden = document.hidden;
    if (!this.tabHidden) {
      this.lastFrameTs = performance.now();
    }
  };

  private onResize = (): void => {
    const w = Math.max(320, this.container.clientWidth || window.innerWidth);
    const h = Math.max(240, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    const { w: rtW, h: rtH } = this.getMirrorRTSize();
    this.mirrorRT.setSize(rtW, rtH);
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.audio.dispose();
    if (this.playerRig) this.playerRig.dispose();
    if (this.rivalRig) this.rivalRig.dispose();
    if (this.asphaltMaps) this.asphaltMaps.dispose();
    if (this.grassMaps) this.grassMaps.dispose();
    if (this.barkMaps) this.barkMaps.dispose();
    if (this.foliageTex) this.foliageTex.dispose();
    if (this.curbTex) this.curbTex.dispose();
    if (this.chevRightTex) this.chevRightTex.dispose();
    if (this.chevLeftTex) this.chevLeftTex.dispose();
    for (const p of this.treeProtos) {
      p.woodGeo.dispose();
      p.canopyGeo.dispose();
    }
    this.treeProtos = [];
    if (this.shrubGeo) {
      this.shrubGeo.dispose();
      this.shrubGeo = null;
    }
    if (this.fanTex) this.fanTex.dispose();
    if (this.roosterTex) this.roosterTex.dispose();
    if (this.dropletTex) this.dropletTex.dispose();
    if (this.wakeTex) this.wakeTex.dispose();
    if (this.contactShadowTex) this.contactShadowTex.dispose();
    if (this.barrierTex) this.barrierTex.dispose();
    if (this.mirrorRT) this.mirrorRT.dispose();
    if (this.skyRT) this.skyRT.dispose();
    if (this.roadNoiseTex) this.roadNoiseTex.dispose();
    if (this.pmremGenerator) this.pmremGenerator.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      if (this.renderer.domElement.parentNode === this.container) {
        this.container.removeChild(this.renderer.domElement);
      }
    }
  }
}
