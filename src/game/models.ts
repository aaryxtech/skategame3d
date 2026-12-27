import * as THREE from 'three';
import {
  createAnimeCharMaterial,
  createBarrierTexture,
  createCarBodyTexture,
  createCarGlassTexture,
  createCarGrilleTexture,
  createContactShadowTexture,
  createDeckBottomTexture,
  createDeckGripTexture,
  createHairTexture,
  createHeadlightLensTexture,
  createHeadWrapTexture,
  createHoodieTexture,
  createJapanesePlateTexture,
  createOutlineMaterial,
  createShortsTexture,
  createSneakerTexture,
  createSurfboardTexture,
  createTaillightLensTexture,
  createTireSidewallTexture,
  createTireTreadTexture,
  createToriiPlaqueTexture,
  createWindbreakerTexture,
  type SharedCharWindUniforms,
} from './shaders';
import type { TrackPalette } from './types';

// Exact vertical skateboard stack constants (NO magic guessed numbers!)
export const WHEEL_RADIUS = 0.032;
export const TRUCK_HEIGHT = 0.055;
export const DECK_THICKNESS = 0.016;
export const DECK_BOT_Y = WHEEL_RADIUS * 2 + TRUCK_HEIGHT; // 0.119 m
export const DECK_TOP_Y = DECK_BOT_Y + DECK_THICKNESS;     // 0.135 m
const TRUCK_OFFSET_Z = 0.215;
const FOOT_BOLT_Z = 0.195;
const THIGH_LEN = 0.37;
const SHIN_LEN = 0.36;
const ANKLE_HEIGHT = 0.062; // sole bottom sits at exact y = 0.000 in characterGroup!

// Reusable module-scope math helpers (zero GC inside animation loop!)
const _worldUp = new THREE.Vector3(0, 1, 0);
const _hipL = new THREE.Vector3();
const _hipR = new THREE.Vector3();
const _ankleL = new THREE.Vector3();
const _ankleR = new THREE.Vector3();
const _ikToAnkle = new THREE.Vector3();
const _ikDir = new THREE.Vector3();
const _ikFwd = new THREE.Vector3();
const _ikBackRef = new THREE.Vector3();
const _ikRight = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikKnee = new THREE.Vector3();
const _ikUp = new THREE.Vector3();
const _ikBack = new THREE.Vector3();
const _ikMat = new THREE.Matrix4();
const _ikShinQ = new THREE.Quaternion();
const _ikFootQ = new THREE.Quaternion();

export interface HairStrand {
  pivot: THREE.Group;
  lowerPivot?: THREE.Group;
  basePitch: number;
  baseRoll: number;
  baseYaw: number;
  sideOffset: number;
  phase: number;
  swayScale: number;
  pitch: number;
  pitchVel: number;
  roll: number;
  rollVel: number;
  yaw: number;
  yawVel: number;
  lowerPitch: number;
  lowerPitchVel: number;
  lowerRoll: number;
  lowerRollVel: number;
}

export interface SkaterRig {
  root: THREE.Group;         // skaterRoot positioned at exactRoadSurfaceY
  bodyPivot: THREE.Group;    // alias to leanPivot (used by invuln blink & tilt)
  leanPivot: THREE.Group;    // shared carve/tilt container around asphalt contact line y=0
  boardPivot: THREE.Group;   // boardGroup sitting flush at y=0 (wheel bottoms = exact y=0.0)
  boardMesh: THREE.Group;    // spinning trick pivot inside boardGroup
  characterGroup: THREE.Group; // sibling inside leanPivot, locked at y = DECK_TOP_Y + flipGap
  wheels: THREE.Mesh[];
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  hairStrands: HairStrand[];
  leftUpperArm: THREE.Group;
  leftForearm: THREE.Group;
  rightUpperArm: THREE.Group;
  rightForearm: THREE.Group;
  leftThigh: THREE.Group;
  leftShin: THREE.Group;
  leftFoot: THREE.Group;
  rightThigh: THREE.Group;
  rightShin: THREE.Group;
  rightFoot: THREE.Group;
  shadow: THREE.Mesh;
  animMaterials: THREE.ShaderMaterial[];
  windUniforms: SharedCharWindUniforms;
  wasAirborne: boolean;
  landingSquash: number;
  turnVelSmooth: number;
  jumpVelSmooth: number;
  updatePalette: (pal: TrackPalette) => void;
  dispose: () => void;
}

export interface SkaterPoseInput {
  time: number;
  speedNorm: number;     // 0..1.2
  steer: number;         // -1..1
  turnVel?: number;      // lateral carving force (-1..1)
  jumpVel?: number;      // vertical velocity (-1..1, >0 rising, <0 falling)
  tucking: boolean;
  sliding: boolean;
  slideDir: number;      // -1..1
  airborne: boolean;
  airProgress: number;   // 0..1
  trickType: 'none' | 'kickflip' | 'varial';
  victory: boolean;
  heightAboveRoad: number;
}

function setOrderYXZ(obj: THREE.Object3D): void {
  obj.rotation.order = 'YXZ';
}

// Smooth exponential damping (frame-rate independent, never explodes on frame drops!)
function expDamp(cur: number, target: number, speed: number, dt: number): number {
  const alpha = 1 - Math.exp(-speed * dt);
  return cur + (target - cur) * alpha;
}

// Attach ultra-thin, polygonOffset-protected inverted-hull outline strictly on closed convex hulls
function addClosedOutline(mesh: THREE.Mesh, outlineMat: THREE.ShaderMaterial): void {
  const ol = new THREE.Mesh(mesh.geometry, outlineMat);
  ol.castShadow = false;
  ol.receiveShadow = false;
  mesh.add(ol);
}

// High-segment LatheGeometry with guaranteed OUTWARD normals, upright UVs (bottom y -> top y),
// and seam-averaged smooth normals so there is ZERO vertical lighting seam down limbs/hoodie!
function makeLatheSegment(
  radii: Array<[number, number]>,
  radialSegs = 28,
  scaleX = 1,
  scaleZ = 1
): THREE.BufferGeometry {
  const pts = radii.map(([r, y]) => new THREE.Vector2(Math.max(0.002, r), y));
  if (pts.length >= 2 && pts[0].y > pts[pts.length - 1].y) {
    pts.reverse();
  }
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  if (scaleX !== 1 || scaleZ !== 1) geo.scale(scaleX, 1, scaleZ);
  geo.computeVertexNormals();

  // Average normals across the lathe wrap seam (column 0 and column radialSegs share the same ring!)
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const ringCount = pts.length;
  for (let r = 0; r < ringCount; r++) {
    const i0 = r;
    const i1 = radialSegs * ringCount + r;
    if (i1 < norm.count) {
      const nx = norm.getX(i0) + norm.getX(i1);
      const ny = norm.getY(i0) + norm.getY(i1);
      const nz = norm.getZ(i0) + norm.getZ(i1);
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-6) {
        norm.setXYZ(i0, nx / len, ny / len, nz / len);
        norm.setXYZ(i1, nx / len, ny / len, nz / len);
      }
    }
  }
  norm.needsUpdate = true;
  return geo;
}

// Closed single-sided tapered sculpted hair lock along CatmullRomCurve3 (zero double-sided flicker!)
function makeTaperedHairTube(
  points: THREE.Vector3[],
  radiusStart: number,
  radiusMid: number,
  radiusTip: number,
  flatX = 1.0,
  flatZ = 0.65,
  tubularSegs = 14,
  radialSegs = 12
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const pos = new Float32Array((tubularSegs + 1) * (radialSegs + 1) * 3);
  const uv = new Float32Array((tubularSegs + 1) * (radialSegs + 1) * 2);
  const idx: number[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const center = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    // Smooth tapered anime lock profile (full upper body -> crisp tapered point)
    let rad: number;
    if (t < 0.35) {
      rad = THREE.MathUtils.lerp(radiusStart, radiusMid, t / 0.35);
    } else {
      const k = (t - 0.35) / 0.65;
      rad = Math.max(radiusTip, radiusMid * Math.pow(Math.max(0, 1 - k), 1.15));
    }

    for (let j = 0; j <= radialSegs; j++) {
      const v = j / radialSegs;
      const ang = v * Math.PI * 2;
      const ca = Math.cos(ang) * rad * flatX;
      const sa = Math.sin(ang) * rad * flatZ;
      const k = (i * (radialSegs + 1) + j) * 3;
      pos[k] = center.x + N.x * ca + B.x * sa;
      pos[k + 1] = center.y + N.y * ca + B.y * sa;
      pos[k + 2] = center.z + N.z * ca + B.z * sa;
      const u = (i * (radialSegs + 1) + j) * 2;
      uv[u] = v;
      uv[u + 1] = 1 - t; // canvas top (root) -> bottom (tip)
    }

    if (i < tubularSegs) {
      for (let j = 0; j < radialSegs; j++) {
        const a = i * (radialSegs + 1) + j;
        const b = a + 1;
        const c = a + (radialSegs + 1);
        const d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// 2-Bone Analytic IK Solver locking sneakers 100% flush onto front & rear skateboard truck bolts!
function solveLegIK(
  thigh: THREE.Group,
  shin: THREE.Group,
  foot: THREE.Group,
  hipPos: THREE.Vector3,
  ankleTarget: THREE.Vector3,
  facingYaw: number,
  footYaw: number,
  side: -1 | 1
): void {
  _ikToAnkle.subVectors(ankleTarget, hipPos);
  const rawDist = _ikToAnkle.length();
  const maxReach = THIGH_LEN + SHIN_LEN - 0.012;
  const dist = THREE.MathUtils.clamp(rawDist, 0.24, maxReach);
  if (rawDist > 1e-5) _ikDir.copy(_ikToAnkle).divideScalar(rawDist);
  else _ikDir.set(0, -1, 0);

  // Law of cosines for knee bend angle
  const cosA = THREE.MathUtils.clamp(
    (THIGH_LEN * THIGH_LEN + dist * dist - SHIN_LEN * SHIN_LEN) / (2 * THIGH_LEN * dist),
    -1,
    1
  );
  const along = THIGH_LEN * cosA;
  const perp = Math.sqrt(Math.max(0, THIGH_LEN * THIGH_LEN - along * along));

  // Knee points naturally forward along skater facing direction with subtle outward splay
  _ikFwd.set(-Math.sin(facingYaw), 0, -Math.cos(facingYaw));
  _ikRight.set(Math.cos(facingYaw), 0, -Math.sin(facingYaw));
  _ikPole.copy(_ikFwd).addScaledVector(_ikRight, side * 0.18).normalize();
  _ikPole.addScaledVector(_ikDir, -_ikPole.dot(_ikDir));
  if (_ikPole.lengthSq() > 1e-6) _ikPole.normalize();
  else _ikPole.copy(_ikFwd);

  _ikKnee.copy(hipPos).addScaledVector(_ikDir, along).addScaledVector(_ikPole, perp);
  _ikBackRef.copy(_ikFwd).negate();

  // Orient Thigh (local -Y goes hip -> knee, local -Z faces forward)
  _ikUp.subVectors(hipPos, _ikKnee);
  if (_ikUp.lengthSq() > 1e-6) _ikUp.normalize();
  else _ikUp.set(0, 1, 0);
  _ikRight.crossVectors(_ikUp, _ikBackRef);
  if (_ikRight.lengthSq() > 1e-6) _ikRight.normalize();
  else _ikRight.set(1, 0, 0);
  _ikBack.crossVectors(_ikRight, _ikUp).normalize();
  _ikMat.makeBasis(_ikRight, _ikUp, _ikBack);

  thigh.position.copy(hipPos);
  thigh.quaternion.setFromRotationMatrix(_ikMat);

  // Orient Shin (local -Y goes knee -> ankleTarget)
  _ikUp.subVectors(_ikKnee, ankleTarget);
  if (_ikUp.lengthSq() > 1e-6) _ikUp.normalize();
  else _ikUp.set(0, 1, 0);
  _ikRight.crossVectors(_ikUp, _ikBackRef);
  if (_ikRight.lengthSq() > 1e-6) _ikRight.normalize();
  else _ikRight.set(1, 0, 0);
  _ikBack.crossVectors(_ikRight, _ikUp).normalize();
  _ikMat.makeBasis(_ikRight, _ikUp, _ikBack);
  _ikShinQ.setFromRotationMatrix(_ikMat);

  shin.position.set(0, -THIGH_LEN, 0);
  shin.quaternion.copy(thigh.quaternion).invert().multiply(_ikShinQ);

  // Keep Sneaker Foot 100% level & aligned cleanly over the skateboard deck!
  foot.position.set(0, -SHIN_LEN, 0);
  _ikFootQ.setFromAxisAngle(_worldUp, footYaw);
  foot.quaternion.copy(_ikShinQ).invert().multiply(_ikFootQ);
}

// Curved popsicle skateboard deck built strictly from DECK_BOT_Y / DECK_TOP_Y stack constants
function buildCurvedDeckGeometries(): {
  topGeo: THREE.BufferGeometry;
  botGeo: THREE.BufferGeometry;
  rimGeo: THREE.BufferGeometry;
} {
  const halfLen = 0.425;
  const flatHalfLen = 0.235;
  const maxHalfW = 0.122;
  const lenSegs = 28;
  const widSegs = 12;

  const halfWidthAt = (u: number): number => {
    const au = Math.abs(u);
    if (au <= 0.62) return maxHalfW;
    const t = Math.min(1, (au - 0.62) / 0.38);
    return Math.max(0.01, maxHalfW * Math.sqrt(Math.max(0, 1 - t * t)));
  };

  const centerYAt = (z: number): number => {
    const az = Math.abs(z);
    if (az <= flatHalfLen) return DECK_BOT_Y;
    const kt = Math.min(1, (az - flatHalfLen) / (halfLen - flatHalfLen));
    return DECK_BOT_Y + Math.pow(kt, 1.8) * 0.052;
  };

  const concaveAt = (vNorm: number, z: number): number => {
    const az = Math.abs(z);
    const fade = az > flatHalfLen ? Math.max(0.45, 1.0 - (az - flatHalfLen) * 2.2) : 1.0;
    return vNorm * vNorm * 0.009 * fade;
  };

  const vertCount = (lenSegs + 1) * (widSegs + 1);
  const topPos = new Float32Array(vertCount * 3);
  const topUv = new Float32Array(vertCount * 2);
  const botPos = new Float32Array(vertCount * 3);
  const botUv = new Float32Array(vertCount * 2);
  const topIdx: number[] = [];
  const botIdx: number[] = [];

  for (let i = 0; i <= lenSegs; i++) {
    const iu = i / lenSegs;
    const uNorm = iu * 2 - 1;
    const z = uNorm * halfLen;
    const hw = halfWidthAt(uNorm);
    const cy = centerYAt(z);

    for (let j = 0; j <= widSegs; j++) {
      const iv = j / widSegs;
      const vNorm = iv * 2 - 1;
      const x = vNorm * hw;
      const cc = concaveAt(vNorm, z);
      const yBot = cy + cc;
      const yTop = yBot + DECK_THICKNESS;

      const idx = i * (widSegs + 1) + j;
      topPos[idx * 3] = x; topPos[idx * 3 + 1] = yTop; topPos[idx * 3 + 2] = z;
      topUv[idx * 2] = 0.5 + x / (maxHalfW * 2);
      topUv[idx * 2 + 1] = 1 - iu;

      botPos[idx * 3] = x; botPos[idx * 3 + 1] = yBot; botPos[idx * 3 + 2] = z;
      botUv[idx * 2] = 0.5 - x / (maxHalfW * 2);
      botUv[idx * 2 + 1] = 1 - iu;
    }

    if (i < lenSegs) {
      for (let j = 0; j < widSegs; j++) {
        const a = i * (widSegs + 1) + j;
        const b = a + 1;
        const c = a + (widSegs + 1);
        const d = c + 1;
        topIdx.push(a, c, b, b, c, d);
        botIdx.push(a, b, c, b, d, c);
      }
    }
  }

  // Watertight laminated 7-ply wood rim
  const ringTop: THREE.Vector3[] = [];
  const ringBot: THREE.Vector3[] = [];
  const pushPt = (i: number, j: number) => {
    const k = (i * (widSegs + 1) + j) * 3;
    ringTop.push(new THREE.Vector3(topPos[k], topPos[k + 1], topPos[k + 2]));
    ringBot.push(new THREE.Vector3(botPos[k], botPos[k + 1], botPos[k + 2]));
  };
  for (let i = 0; i <= lenSegs; i++) pushPt(i, widSegs);
  for (let j = widSegs - 1; j >= 0; j--) pushPt(lenSegs, j);
  for (let i = lenSegs - 1; i >= 0; i--) pushPt(i, 0);
  for (let j = 1; j < widSegs; j++) pushPt(0, j);

  const rn = ringTop.length;
  const rimPos = new Float32Array((rn + 1) * 2 * 3);
  const rimUv = new Float32Array((rn + 1) * 2 * 2);
  const rimIdx: number[] = [];
  for (let i = 0; i <= rn; i++) {
    const k = i % rn;
    const t = ringTop[k];
    const b = ringBot[k];
    const o = i * 6;
    rimPos[o] = t.x; rimPos[o + 1] = t.y; rimPos[o + 2] = t.z;
    rimPos[o + 3] = b.x; rimPos[o + 4] = b.y; rimPos[o + 5] = b.z;
    const u = i / rn;
    rimUv[i * 4] = u * 4; rimUv[i * 4 + 1] = 1;
    rimUv[i * 4 + 2] = u * 4; rimUv[i * 4 + 3] = 0;
    if (i < rn) {
      const a0 = i * 2;
      const a1 = a0 + 1;
      const b0 = a0 + 2;
      const b1 = a0 + 3;
      rimIdx.push(a0, b0, a1, a1, b0, b1);
    }
  }

  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.BufferAttribute(topPos, 3));
  topGeo.setAttribute('uv', new THREE.BufferAttribute(topUv, 2));
  topGeo.setIndex(topIdx);
  topGeo.computeVertexNormals();

  const botGeo = new THREE.BufferGeometry();
  botGeo.setAttribute('position', new THREE.BufferAttribute(botPos, 3));
  botGeo.setAttribute('uv', new THREE.BufferAttribute(botUv, 2));
  botGeo.setIndex(botIdx);
  botGeo.computeVertexNormals();

  const rimGeo = new THREE.BufferGeometry();
  rimGeo.setAttribute('position', new THREE.BufferAttribute(rimPos, 3));
  rimGeo.setAttribute('uv', new THREE.BufferAttribute(rimUv, 2));
  rimGeo.setIndex(rimIdx);
  rimGeo.computeVertexNormals();

  return { topGeo, botGeo, rimGeo };
}

function makeSkateboard(opts: {
  isRival: boolean;
  sunDir: [number, number, number];
  sunColor: string;
  maxAnisotropy: number;
  animMaterials: THREE.ShaderMaterial[];
  texturesToDispose: THREE.Texture[];
  geosToDispose: THREE.BufferGeometry[];
  matsToDispose: THREE.Material[];
}): { group: THREE.Group; wheels: THREE.Mesh[] } {
  const { isRival, sunDir, sunColor, maxAnisotropy, animMaterials, texturesToDispose, geosToDispose, matsToDispose } = opts;
  const group = new THREE.Group();
  setOrderYXZ(group);

  const gripTex = createDeckGripTexture(maxAnisotropy, isRival);
  const botTex = createDeckBottomTexture(maxAnisotropy, isRival);
  texturesToDispose.push(gripTex, botTex);

  const { topGeo, botGeo, rimGeo } = buildCurvedDeckGeometries();
  geosToDispose.push(topGeo, botGeo, rimGeo);

  // NO inverted-hull outlines on thin open deck sheets => zero Z-fighting!
  const gripMat = createAnimeCharMaterial({
    baseColor: 0xffffff,
    shadowColor: '#8d96aa',
    terminatorColor: '#6f788c',
    rimColor: '#dceaff',
    rimStrength: 0.24,
    rimPower: 3.4,
    sunDir,
    sunColor,
    map: gripTex,
    gloss: 0.04,
  });
  const botMat = createAnimeCharMaterial({
    baseColor: 0xffffff,
    shadowColor: isRival ? '#7c9ec2' : '#d16b4a',
    terminatorColor: isRival ? '#6e94ba' : '#f28546',
    rimColor: isRival ? '#b8efff' : '#fff0c8',
    rimStrength: 0.50,
    rimPower: 2.8,
    sunDir,
    sunColor,
    map: botTex,
    gloss: 0.85,
  });
  const rimMat = createAnimeCharMaterial({
    baseColor: isRival ? '#d9a166' : '#f0863a',
    shadowColor: isRival ? '#8a5d32' : '#a84718',
    rimColor: '#ffe3b8',
    rimStrength: 0.32,
    sunDir,
    sunColor,
    gloss: 0.30,
  });
  animMaterials.push(gripMat, botMat, rimMat);
  matsToDispose.push(gripMat, botMat, rimMat);

  const topMesh = new THREE.Mesh(topGeo, gripMat);
  topMesh.castShadow = true;
  topMesh.receiveShadow = true;
  group.add(topMesh);

  const botMesh = new THREE.Mesh(botGeo, botMat);
  botMesh.castShadow = true;
  group.add(botMesh);

  const rimMesh = new THREE.Mesh(rimGeo, rimMat);
  rimMesh.castShadow = true;
  group.add(rimMesh);

  // Cast-aluminum trucks connecting exact wheel axle (y=WHEEL_RADIUS=0.032) up to DECK_BOT_Y (0.119)
  const truckMat = new THREE.MeshStandardMaterial({ color: 0xd0d9e4, roughness: 0.22, metalness: 0.88 });
  const bushingMat = new THREE.MeshStandardMaterial({ color: isRival ? 0x26b4dc : 0xff6b22, roughness: 0.45, metalness: 0.08 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x3b424d, roughness: 0.38, metalness: 0.82 });
  matsToDispose.push(truckMat, bushingMat, darkMetalMat);

  const baseGeo = new THREE.BoxGeometry(0.068, 0.010, 0.092);
  const boltGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.007, 6);
  const pivotGeo = new THREE.CylinderGeometry(0.012, 0.016, 0.078, 12);
  const hangerGeo = new THREE.CylinderGeometry(0.014, 0.016, 0.215, 12).rotateZ(Math.PI / 2);
  const axleGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.285, 8).rotateZ(Math.PI / 2);
  const kingpinGeo = new THREE.CylinderGeometry(0.0075, 0.0075, 0.078, 8);
  const bushingGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.015, 12);
  geosToDispose.push(baseGeo, boltGeo, pivotGeo, hangerGeo, axleGeo, kingpinGeo, bushingGeo);

  const wheelZList = [-TRUCK_OFFSET_Z, TRUCK_OFFSET_Z];
  wheelZList.forEach((tz, idx) => {
    const sign = idx === 0 ? -1 : 1;
    const baseplate = new THREE.Mesh(baseGeo, truckMat);
    baseplate.position.set(0, DECK_BOT_Y - 0.005, tz);
    baseplate.castShadow = true;
    group.add(baseplate);

    for (const bx of [-0.024, 0.024]) {
      for (const bz of [-0.032, 0.032]) {
        const b = new THREE.Mesh(boltGeo, darkMetalMat);
        b.position.set(bx, DECK_BOT_Y - 0.011, tz + bz);
        group.add(b);
      }
    }

    const pivotArm = new THREE.Mesh(pivotGeo, truckMat);
    pivotArm.position.set(0, (DECK_BOT_Y + WHEEL_RADIUS) * 0.5, tz - sign * 0.016);
    pivotArm.rotation.x = sign * 0.42;
    group.add(pivotArm);

    const hanger = new THREE.Mesh(hangerGeo, truckMat);
    hanger.position.set(0, WHEEL_RADIUS, tz);
    hanger.castShadow = true;
    group.add(hanger);

    const axle = new THREE.Mesh(axleGeo, darkMetalMat);
    axle.position.set(0, WHEEL_RADIUS, tz);
    group.add(axle);

    const kingpin = new THREE.Mesh(kingpinGeo, darkMetalMat);
    kingpin.position.set(0, (DECK_BOT_Y + WHEEL_RADIUS) * 0.5, tz + sign * 0.014);
    kingpin.rotation.x = -sign * 0.22;
    group.add(kingpin);

    const bushingTop = new THREE.Mesh(bushingGeo, bushingMat);
    bushingTop.position.set(0, WHEEL_RADIUS + 0.048, tz + sign * 0.011);
    group.add(bushingTop);

    const bushingBot = new THREE.Mesh(bushingGeo, bushingMat);
    bushingBot.position.set(0, WHEEL_RADIUS + 0.024, tz + sign * 0.016);
    group.add(bushingBot);
  });

  // 4 Wide sculpted urethane wheels (radius = EXACT WHEEL_RADIUS = 0.032 => bottoms kiss y = 0.000!)
  const wheelProfile = [
    new THREE.Vector2(0.010, -0.021),
    new THREE.Vector2(0.026, -0.021),
    new THREE.Vector2(0.031, -0.017),
    new THREE.Vector2(WHEEL_RADIUS, -0.010),
    new THREE.Vector2(WHEEL_RADIUS, 0.010),
    new THREE.Vector2(0.031, 0.017),
    new THREE.Vector2(0.026, 0.021),
    new THREE.Vector2(0.010, 0.021),
  ];
  const wheelGeo = new THREE.LatheGeometry(wheelProfile, 24);
  wheelGeo.rotateZ(Math.PI / 2);
  wheelGeo.computeVertexNormals();

  const bearingGeo = new THREE.CylinderGeometry(0.0115, 0.0115, 0.044, 14).rotateZ(Math.PI / 2);
  const nutGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.050, 6).rotateZ(Math.PI / 2);
  geosToDispose.push(wheelGeo, bearingGeo, nutGeo);

  const wheelMat = createAnimeCharMaterial({
    baseColor: isRival ? '#2ec2e6' : '#e83e2a',
    shadowColor: isRival ? '#16607d' : '#851e16',
    rimColor: isRival ? '#c4f6ff' : '#ffd8bf',
    rimStrength: 0.42,
    sunDir,
    sunColor,
    gloss: 0.52,
  });
  animMaterials.push(wheelMat);
  matsToDispose.push(wheelMat);

  const wheels: THREE.Mesh[] = [];
  for (const tz of wheelZList) {
    for (const tx of [-0.125, 0.125]) {
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.position.set(tx, WHEEL_RADIUS, tz);
      wheel.castShadow = true;
      wheel.add(new THREE.Mesh(bearingGeo, darkMetalMat));
      wheel.add(new THREE.Mesh(nutGeo, truckMat));
      group.add(wheel);
      wheels.push(wheel);
    }
  }

  return { group, wheels };
}

// Sculpted rounded low-top skate sneaker whose sole bottom sits at EXACT y = -ANKLE_HEIGHT (-0.062)
function buildSkateSneaker(
  shoeMat: THREE.ShaderMaterial,
  soleMat: THREE.ShaderMaterial,
  laceMat: THREE.ShaderMaterial,
  geosToDispose: THREE.BufferGeometry[]
): THREE.Group {
  const g = new THREE.Group();
  setOrderYXZ(g);

  // Sole top at -0.038, depth 0.020 + bevel 0.004 => exact bottom y = -0.062!
  const soleShape = new THREE.Shape();
  soleShape.moveTo(-0.043, 0.056);
  soleShape.quadraticCurveTo(-0.047, -0.02, -0.045, -0.088);
  soleShape.quadraticCurveTo(-0.042, -0.144, 0, -0.146);
  soleShape.quadraticCurveTo(0.042, -0.144, 0.045, -0.088);
  soleShape.quadraticCurveTo(0.047, -0.02, 0.043, 0.056);
  soleShape.quadraticCurveTo(0.035, 0.075, 0, 0.075);
  soleShape.quadraticCurveTo(-0.035, 0.075, -0.043, 0.056);
  soleShape.closePath();

  const soleGeo = new THREE.ExtrudeGeometry(soleShape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.002,
    bevelSegments: 2,
  });
  soleGeo.rotateX(Math.PI / 2);
  soleGeo.computeVertexNormals();
  geosToDispose.push(soleGeo);

  const sole = new THREE.Mesh(soleGeo, soleMat);
  sole.position.set(0, -0.041, 0); // bottom = -0.041 - 0.018 - 0.003 = -0.062 = -ANKLE_HEIGHT!
  sole.castShadow = true;
  g.add(sole);

  const upperShape = new THREE.Shape();
  upperShape.moveTo(-0.038, 0.048);
  upperShape.quadraticCurveTo(-0.041, -0.02, -0.039, -0.080);
  upperShape.quadraticCurveTo(-0.037, -0.128, 0, -0.132);
  upperShape.quadraticCurveTo(0.037, -0.128, 0.039, -0.080);
  upperShape.quadraticCurveTo(0.041, -0.02, 0.038, 0.048);
  upperShape.quadraticCurveTo(0.030, 0.066, 0, 0.066);
  upperShape.quadraticCurveTo(-0.030, 0.066, -0.038, 0.048);
  upperShape.closePath();

  const upperGeo = new THREE.ExtrudeGeometry(upperShape, {
    depth: 0.046,
    bevelEnabled: true,
    bevelThickness: 0.010,
    bevelSize: 0.002,
    bevelSegments: 3,
  });
  upperGeo.rotateX(Math.PI / 2);
  const uPos = upperGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < uPos.count; i++) {
    const z = uPos.getZ(i);
    const y = uPos.getY(i);
    if (z < -0.015 && y > -0.03) {
      uPos.setY(i, y - Math.min(1, (-0.015 - z) / 0.115) * 0.024);
    }
  }
  upperGeo.computeVertexNormals();
  geosToDispose.push(upperGeo);

  const upper = new THREE.Mesh(upperGeo, shoeMat);
  upper.position.set(0, 0.011, 0);
  upper.castShadow = true;
  g.add(upper);

  // Rounded heel counter & white rubber toe bumper
  const toeGeo = new THREE.SphereGeometry(0.040, 14, 10);
  toeGeo.scale(0.95, 0.42, 0.88);
  geosToDispose.push(toeGeo);
  const toe = new THREE.Mesh(toeGeo, soleMat);
  toe.position.set(0, -0.028, -0.106);
  g.add(toe);

  // Subtle flat white laces
  const laceGeo = new THREE.BoxGeometry(0.046, 0.0045, 0.0085);
  geosToDispose.push(laceGeo);
  for (let i = 0; i < 3; i++) {
    const l = new THREE.Mesh(laceGeo, laceMat);
    l.position.set(0, 0.005 - i * 0.007, -0.014 - i * 0.022);
    l.rotation.x = 0.28;
    g.add(l);
  }

  return g;
}

// Sculpted anime hand with contoured palm, thumb, and 4 slender fingers (zero sphere mittens!)
function buildSculptedHand(
  side: -1 | 1,
  skinMat: THREE.ShaderMaterial,
  geosToDispose: THREE.BufferGeometry[]
): THREE.Group {
  const hand = new THREE.Group();
  setOrderYXZ(hand);

  const palmGeo = makeLatheSegment(
    [
      [0.009, -0.070],
      [0.026, -0.065],
      [0.030, -0.042],
      [0.027, -0.016],
      [0.018, 0.0],
    ],
    18,
    0.86,
    0.50
  );
  geosToDispose.push(palmGeo);
  const palm = new THREE.Mesh(palmGeo, skinMat);
  palm.castShadow = true;
  hand.add(palm);

  const thumbGeo = makeTaperedHairTube(
    [
      new THREE.Vector3(-side * 0.020, -0.022, -0.005),
      new THREE.Vector3(-side * 0.034, -0.042, -0.016),
      new THREE.Vector3(-side * 0.042, -0.058, -0.024),
    ],
    0.009, 0.0075, 0.004, 1, 1, 6, 8
  );
  geosToDispose.push(thumbGeo);
  hand.add(new THREE.Mesh(thumbGeo, skinMat));

  const fSpecs = [
    { x: 0.017, len: 0.042 },
    { x: 0.006, len: 0.052 },
    { x: -0.006, len: 0.054 },
    { x: -0.017, len: 0.045 },
  ];
  for (let i = 0; i < 4; i++) {
    const sp = fSpecs[i];
    const fx = sp.x * -side;
    const fGeo = makeTaperedHairTube(
      [
        new THREE.Vector3(fx, -0.060, -0.002),
        new THREE.Vector3(fx * 1.05, -0.060 - sp.len * 0.55, -0.008),
        new THREE.Vector3(fx * 1.08, -0.060 - sp.len, -0.016),
      ],
      0.0068, 0.0056, 0.0026, 1, 1, 5, 8
    );
    geosToDispose.push(fGeo);
    hand.add(new THREE.Mesh(fGeo, skinMat));
  }

  return hand;
}

export function createSkaterRig(options: {
  isRival?: boolean;
  shadowTex?: THREE.CanvasTexture;
  palette?: TrackPalette;
  maxAnisotropy?: number;
}): SkaterRig {
  const isRival = Boolean(options.isRival);
  const maxAnisotropy = options.maxAnisotropy ?? 8;
  const sunDir: [number, number, number] = options.palette?.sunDir ?? [0.42, 0.56, -0.71];
  const sunColor = options.palette?.sunColor ?? '#fff9e8';

  const animMaterials: THREE.ShaderMaterial[] = [];
  const texturesToDispose: THREE.Texture[] = [];
  const geosToDispose: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [];

  // Shared root container locked to exact road spline surface!
  const root = new THREE.Group();
  setOrderYXZ(root);

  // Shared lean pivot tilting BOTH skateboard AND character cleanly around asphalt contact y=0
  const leanPivot = new THREE.Group();
  setOrderYXZ(leanPivot);
  root.add(leanPivot);

  // Skateboard group at EXACT y = 0.000 (wheel bottoms kiss road!)
  const boardPivot = new THREE.Group();
  setOrderYXZ(boardPivot);
  leanPivot.add(boardPivot);

  const { group: boardMesh, wheels } = makeSkateboard({
    isRival,
    sunDir,
    sunColor,
    maxAnisotropy,
    animMaterials,
    texturesToDispose,
    geosToDispose,
    matsToDispose,
  });
  boardPivot.add(boardMesh);

  // Character group locked directly inside leanPivot at EXACT y = DECK_TOP_Y (0.135m)!
  const characterGroup = new THREE.Group();
  setOrderYXZ(characterGroup);
  characterGroup.position.set(0, DECK_TOP_Y, 0);
  leanPivot.add(characterGroup);

  // High-res painterly anime procedural canvas textures
  const topTex = isRival ? createWindbreakerTexture(maxAnisotropy) : createHoodieTexture(maxAnisotropy);
  const shortsTex = createShortsTexture(maxAnisotropy, isRival);
  const sneakerTex = createSneakerTexture(maxAnisotropy, isRival);
  const headTex = createHeadWrapTexture(maxAnisotropy, isRival);
  const hairTex = createHairTexture(maxAnisotropy, isRival);
  texturesToDispose.push(topTex, shortsTex, sneakerTex, headTex, hairTex);

  // Shared zero-GC wind physics uniform references across all garments, hair & outlines
  const windUniforms: SharedCharWindUniforms = {
    uTime: { value: 0.0 },
    uSpeedNorm: { value: 0.35 },
    uTurnVel: { value: 0.0 },
    uJumpVel: { value: 0.0 },
  };

  // NaN-safe 2-step soft anime film materials with velvet cotton sheen, warm peach skin & real-time wind!
  const skinMat = createAnimeCharMaterial({
    baseColor: isRival ? '#f8d7c0' : '#ffe5d2',
    shadowColor: '#deb7c3',
    terminatorColor: '#f69f8c',
    rimColor: '#cfeaff',
    rimStrength: 0.42,
    rimPower: 3.0,
    sunDir,
    sunColor,
    gloss: 0.05,
  });

  const headMat = createAnimeCharMaterial({
    baseColor: 0xffffff,
    shadowColor: '#e2c0cc',
    terminatorColor: '#f7b2a2',
    rimColor: '#d4eeff',
    rimStrength: 0.34,
    rimPower: 3.1,
    sunDir,
    sunColor,
    map: headTex,
    gloss: 0.04,
  });

  const hairMat = createAnimeCharMaterial({
    baseColor: 0xffffff,
    shadowColor: isRival ? '#64799e' : '#855c50',
    terminatorColor: isRival ? '#7c99c4' : '#b27456',
    rimColor: isRival ? '#aee6ff' : '#ffe2b8',
    rimStrength: 0.58,
    rimPower: 2.7,
    sunDir,
    sunColor,
    map: hairTex,
    hairShine: true,
    hairShineColor: isRival ? '#8cd8fc' : '#ffdca8',
    gloss: 0.26,
    windMode: 'hair',
    windStrength: isRival ? 0.55 : 0.95,
    sharedUniforms: windUniforms,
  });

  // Matte cotton hoodie / sporty nylon windbreaker with plush sky-blue velvet sheen & billowing lower hem!
  const hoodieTorsoMat = createAnimeCharMaterial({
    baseColor: 0xffffff,
    shadowColor: isRival ? '#6c85ae' : '#7488ba',
    terminatorColor: isRival ? '#86a9d2' : '#96a8de',
    rimColor: '#cfeaff',
    rimStrength: 0.58,
    rimPower: 2.75,
    sheenColor: isRival ? '#c6e6ff' : '#dceeff',
    sheenStrength: isRival ? 0.22 : 0.30,
    sunDir,
    sunColor,
    map: topTex,
    gloss: isRival ? 0.22 : 0.02,
    windMode: 'torsoHem',
    windStrength: isRival ? 0.85 : 1.15,
    sharedUniforms: windUniforms,
  });

  const hoodieSleeveMat = createAnimeCharMaterial({
    baseColor: 0xffffff,
    shadowColor: isRival ? '#6c85ae' : '#7488ba',
    terminatorColor: isRival ? '#86a9d2' : '#96a8de',
    rimColor: '#cfeaff',
    rimStrength: 0.56,
    rimPower: 2.8,
    sheenColor: isRival ? '#c6e6ff' : '#dceeff',
    sheenStrength: isRival ? 0.20 : 0.26,
    sunDir,
    sunColor,
    map: topTex,
    gloss: isRival ? 0.20 : 0.02,
    windMode: 'sleeve',
    windStrength: isRival ? 0.65 : 1.15,
    sharedUniforms: windUniforms,
  });

  const hoodieStaticMat = createAnimeCharMaterial({
    baseColor: 0xffffff,
    shadowColor: isRival ? '#6c85ae' : '#7488ba',
    terminatorColor: isRival ? '#86a9d2' : '#96a8de',
    rimColor: '#cfeaff',
    rimStrength: 0.54,
    rimPower: 2.85,
    sheenColor: isRival ? '#c6e6ff' : '#dceeff',
    sheenStrength: isRival ? 0.18 : 0.26,
    sunDir,
    sunColor,
    map: topTex,
    gloss: isRival ? 0.20 : 0.02,
  });

  const hoodieTrimMat = createAnimeCharMaterial({
    baseColor: isRival ? '#e4eff7' : '#1b2540',
    shadowColor: isRival ? '#9ab6cf' : '#10172b',
    rimColor: '#cbe8ff',
    rimStrength: 0.42,
    sheenColor: '#d0e8ff',
    sheenStrength: 0.16,
    sunDir,
    sunColor,
    gloss: 0.03,
  });

  const shortsMat = createAnimeCharMaterial({
    baseColor: 0xffffff,
    shadowColor: '#8692b0',
    rimColor: '#c4e2ff',
    rimStrength: 0.36,
    rimPower: 3.0,
    sheenColor: '#b8d8f8',
    sheenStrength: 0.18,
    sunDir,
    sunColor,
    map: shortsTex,
    gloss: 0.02,
    windMode: 'shortsHem',
    windStrength: 0.85,
    sharedUniforms: windUniforms,
  });

  const sockMat = createAnimeCharMaterial({
    baseColor: '#f6f8fd',
    shadowColor: '#bac6dc',
    rimColor: '#e8f5ff',
    rimStrength: 0.28,
    sheenColor: '#ffffff',
    sheenStrength: 0.14,
    sunDir,
    sunColor,
  });

  const shoeMat = createAnimeCharMaterial({
    baseColor: 0xffffff,
    shadowColor: '#98a4bc',
    rimColor: '#d8eeff',
    rimStrength: 0.38,
    sunDir,
    sunColor,
    map: sneakerTex,
    gloss: 0.20,
  });

  const soleMat = createAnimeCharMaterial({
    baseColor: '#f6f7fa',
    shadowColor: '#c2ccdd',
    rimColor: '#ffffff',
    rimStrength: 0.24,
    sunDir,
    sunColor,
    gloss: 0.12,
  });

  const cordMat = createAnimeCharMaterial({
    baseColor: '#eff2f8',
    shadowColor: '#aebbd2',
    rimColor: '#ffffff',
    rimStrength: 0.26,
    sunDir,
    sunColor,
  });

  // Subtle flicker-free polygonOffset outlines strictly on closed convex hulls (shared wind = zero detach!)
  const outlineTorso = createOutlineMaterial(
    isRival ? '#0f1828' : '#0f162c',
    0.0040,
    'torsoHem',
    isRival ? 0.85 : 1.15,
    windUniforms
  );
  const outlineShorts = createOutlineMaterial(
    isRival ? '#0f1828' : '#0f162c',
    0.0038,
    'shortsHem',
    0.85,
    windUniforms
  );
  const outlineHood = createOutlineMaterial(isRival ? '#0f1828' : '#0f162c', 0.0036);
  const outlineSkin = createOutlineMaterial('#4f2e26', 0.0030);

  animMaterials.push(
    skinMat, headMat, hairMat, hoodieTorsoMat, hoodieSleeveMat, hoodieStaticMat,
    hoodieTrimMat, shortsMat, sockMat, shoeMat, soleMat, cordMat
  );
  matsToDispose.push(
    skinMat, headMat, hairMat, hoodieTorsoMat, hoodieSleeveMat, hoodieStaticMat,
    hoodieTrimMat, shortsMat, sockMat, shoeMat, soleMat, cordMat,
    outlineTorso, outlineShorts, outlineHood, outlineSkin
  );

  // Hips root inside characterGroup (IK drives exact height so feet NEVER detach from grip tape!)
  const hips = new THREE.Group();
  setOrderYXZ(hips);
  hips.position.set(0, 0.72, 0);
  characterGroup.add(hips);

  // Flared black athletic shorts pelvis (30 radial segs, wide clean silhouette over hips!)
  const pelvisGeo = makeLatheSegment(
    [
      [0.118, -0.152],
      [0.166, -0.125],
      [0.168, -0.048],
      [0.146, 0.036],
      [0.116, 0.108],
    ],
    30,
    isRival ? 1.06 : 1.11,
    0.82
  );
  geosToDispose.push(pelvisGeo);
  const pelvis = new THREE.Mesh(pelvisGeo, shortsMat);
  pelvis.castShadow = true;
  addClosedOutline(pelvis, outlineShorts);
  hips.add(pelvis);

  // Softly flared shorts thigh cuffs (generous clearance > thigh radius = zero clipping/Z-fighting!)
  const shortsLegGeo = makeLatheSegment(
    [
      [0.094, -0.156],
      [0.098, -0.142],
      [0.092, -0.060],
      [0.084, 0.028],
    ],
    28,
    1.0,
    0.98
  );
  geosToDispose.push(shortsLegGeo);

  // Seamless sculpted anime legs (>= 28-30 radial segs, soft knee curve, bunched crew socks!)
  const buildIKLeg = (): { thigh: THREE.Group; shin: THREE.Group; foot: THREE.Group } => {
    const thigh = new THREE.Group();
    thigh.rotation.order = 'YXZ';
    characterGroup.add(thigh);

    // Flared shorts cuff floating cleanly around upper thigh
    const cuff = new THREE.Mesh(shortsLegGeo, shortsMat);
    cuff.castShadow = true;
    thigh.add(cuff);

    // Seamless high-segment thigh curve tapering softly toward knee contour
    const thighGeo = makeLatheSegment(
      isRival
        ? [
            [0.043, -THIGH_LEN - 0.022],
            [0.045, -0.34],
            [0.050, -0.28],
            [0.058, -0.20],
            [0.065, -0.10],
            [0.068, -0.02],
          ]
        : [
            [0.040, -THIGH_LEN - 0.022],
            [0.042, -0.34],
            [0.049, -0.27],
            [0.060, -0.19],
            [0.068, -0.10],
            [0.070, -0.02],
          ],
      30,
      0.97,
      1.04
    );
    geosToDispose.push(thighGeo);
    const thighMesh = new THREE.Mesh(thighGeo, skinMat);
    thighMesh.castShadow = true;
    thigh.add(thighMesh);

    const shin = new THREE.Group();
    shin.rotation.order = 'YXZ';
    shin.position.set(0, -THIGH_LEN, 0);
    thigh.add(shin);

    // Smooth blended knee curve overlapping thigh top & calf seamlessly (no bare sphere ball-joint look!)
    const kneeGeo = new THREE.SphereGeometry(isRival ? 0.044 : 0.041, 24, 18);
    kneeGeo.scale(0.95, 1.18, 1.05);
    geosToDispose.push(kneeGeo);
    const kneeMesh = new THREE.Mesh(kneeGeo, skinMat);
    kneeMesh.position.set(0, -0.004, -0.002);
    shin.add(kneeMesh);

    // Contoured anime calf -> slender ankle (30 radial segs!)
    const calfGeo = makeLatheSegment(
      isRival
        ? [
            [0.030, -SHIN_LEN + 0.005],
            [0.031, -0.30],
            [0.036, -0.24],
            [0.046, -0.16],
            [0.049, -0.09],
            [0.046, -0.03],
            [0.043, 0.014],
          ]
        : [
            [0.026, -SHIN_LEN + 0.005],
            [0.028, -0.30],
            [0.034, -0.24],
            [0.045, -0.16],
            [0.048, -0.095],
            [0.044, -0.035],
            [0.040, 0.014],
          ],
      30,
      0.96,
      1.05
    );
    geosToDispose.push(calfGeo);
    const calf = new THREE.Mesh(calfGeo, skinMat);
    calf.castShadow = true;
    shin.add(calf);

    // Softly bunched white crew socks with subtle cloth fold rings (28 radial segs!)
    const sockGeo = makeLatheSegment(
      [
        [0.035, -SHIN_LEN + 0.004],
        [0.041, -0.315],
        [0.037, -0.292],
        [0.043, -0.268],
        [0.039, -0.244],
        [0.044, -0.220],
        [0.042, -0.194],
      ],
      28
    );
    geosToDispose.push(sockGeo);
    const sock = new THREE.Mesh(sockGeo, sockMat);
    sock.castShadow = true;
    shin.add(sock);

    // Rounded skate sneaker whose sole bottom sits at EXACT y = -ANKLE_HEIGHT (-0.062)
    const foot = buildSkateSneaker(shoeMat, soleMat, cordMat, geosToDispose);
    foot.position.set(0, -SHIN_LEN, 0);
    shin.add(foot);

    return { thigh, shin, foot };
  };

  const leftLeg = buildIKLeg();
  const rightLeg = buildIKLeg();

  // Upper Body Torso: draped oversized navy hoodie (Girl) / structured dark slate windbreaker (Ren)
  const torso = new THREE.Group();
  setOrderYXZ(torso);
  torso.position.set(0, 0.04, 0);
  hips.add(torso);

  // Seamless 32-segment draped torso silhouette with flared lower hem lifted slightly off shorts!
  const torsoGeo = makeLatheSegment(
    isRival
      ? [
          [0.148, -0.025], // loose flapping jacket tail hem
          [0.160, 0.015],
          [0.154, 0.11],
          [0.160, 0.24],
          [0.184, 0.368], // athletic broader boy shoulders
          [0.152, 0.432],
          [0.072, 0.462],
        ]
      : [
          [0.168, -0.036], // slightly lifted loose oversized bottom hem
          [0.186, 0.008],
          [0.192, 0.088],  // cozy billowing oversized navy hoodie drape
          [0.172, 0.195],
          [0.174, 0.315],
          [0.158, 0.410],  // soft sloped raglan shoulders
          [0.076, 0.448],
        ],
    32,
    isRival ? 1.15 : 1.07,
    0.82
  );
  // Subtle sculptural rear drape lift on lower hem (zero stiffness!)
  const tPos = torsoGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const y = tPos.getY(i);
    const z = tPos.getZ(i);
    if (y < 0.12 && z > 0) {
      const k = Math.max(0, (0.12 - y) / 0.156);
      tPos.setZ(i, z + k * (isRival ? 0.022 : 0.036));
      tPos.setY(i, y + k * (isRival ? 0.008 : 0.014));
    }
  }
  torsoGeo.computeVertexNormals();
  geosToDispose.push(torsoGeo);
  const torsoBody = new THREE.Mesh(torsoGeo, hoodieTorsoMat);
  torsoBody.castShadow = true;
  addClosedOutline(torsoBody, outlineTorso);
  torso.add(torsoBody);

  // Soft sloped shoulder transition mantle blending torso into raglan sleeves
  const shoulderGeo = new THREE.SphereGeometry(isRival ? 0.122 : 0.118, 28, 18);
  shoulderGeo.scale(isRival ? 1.76 : 1.64, 0.56, 0.96);
  geosToDispose.push(shoulderGeo);
  const shoulders = new THREE.Mesh(shoulderGeo, hoodieStaticMat);
  shoulders.position.set(0, isRival ? 0.400 : 0.394, 0);
  shoulders.castShadow = true;
  torso.add(shoulders);

  if (!isRival) {
    // Soft folded hood bunched naturally behind her neck & upper back (32 tubular segs!)
    const hoodCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.088, 0.436, -0.056),
      new THREE.Vector3(-0.124, 0.430, 0.052),
      new THREE.Vector3(0.0, 0.396, 0.180),
      new THREE.Vector3(0.124, 0.430, 0.052),
      new THREE.Vector3(0.088, 0.436, -0.056),
    ]);
    const hoodGeo = new THREE.TubeGeometry(hoodCurve, 32, 0.058, 18, false);
    hoodGeo.scale(1.06, 0.84, 1.02);
    hoodGeo.computeVertexNormals();
    geosToDispose.push(hoodGeo);
    const hoodCowl = new THREE.Mesh(hoodGeo, hoodieStaticMat);
    hoodCowl.castShadow = true;
    addClosedOutline(hoodCowl, outlineHood);
    torso.add(hoodCowl);

    // Molded kangaroo pocket contour wrapped organically along the front hoodie belly
    const pocketGeo = new THREE.SphereGeometry(0.112, 24, 14);
    pocketGeo.scale(1.30, 0.62, 0.24);
    geosToDispose.push(pocketGeo);
    const pocket = new THREE.Mesh(pocketGeo, hoodieTrimMat);
    pocket.position.set(0, 0.115, -0.144);
    torso.add(pocket);

    // Soft curved drooping hoodie drawstrings with tiny tip aglets
    const agletGeo = new THREE.CylinderGeometry(0.0046, 0.0046, 0.016, 10);
    geosToDispose.push(agletGeo);
    for (const s of [-1, 1]) {
      const cCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.042, 0.422, -0.098),
        new THREE.Vector3(s * 0.052, 0.362, -0.132),
        new THREE.Vector3(s * 0.046, 0.292, -0.146),
      ]);
      const cGeo = new THREE.TubeGeometry(cCurve, 12, 0.0040, 8, false);
      geosToDispose.push(cGeo);
      torso.add(new THREE.Mesh(cGeo, cordMat));
      const ag = new THREE.Mesh(agletGeo, hoodieTrimMat);
      ag.position.set(s * 0.046, 0.285, -0.146);
      torso.add(ag);
    }
  } else {
    // Ren's crisp stand-up popped windbreaker collar & sleek curved front zipper line
    const collarGeo = makeLatheSegment(
      [
        [0.090, 0.432],
        [0.080, 0.486],
        [0.072, 0.502],
      ],
      28
    );
    geosToDispose.push(collarGeo);
    const collar = new THREE.Mesh(collarGeo, hoodieTrimMat);
    collar.castShadow = true;
    addClosedOutline(collar, outlineHood);
    torso.add(collar);

    const zipCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.01, -0.132),
      new THREE.Vector3(0, 0.22, -0.136),
      new THREE.Vector3(0, 0.435, -0.105),
    ]);
    const zipGeo = new THREE.TubeGeometry(zipCurve, 14, 0.0065, 8, false);
    geosToDispose.push(zipGeo);
    torso.add(new THREE.Mesh(zipGeo, cordMat));
  }

  // Wide baggy fluttering hoodie sleeves (Girl) / structured athletic sleeves (Ren) + sculpted hands
  const buildArm = (side: -1 | 1): { upper: THREE.Group; forearm: THREE.Group } => {
    const upper = new THREE.Group();
    setOrderYXZ(upper);
    upper.position.set(side * (isRival ? 0.212 : 0.204), 0.388, 0);
    torso.add(upper);

    const sleeveUGeo = makeLatheSegment(
      isRival
        ? [
            [0.056, -0.258],
            [0.060, -0.16],
            [0.068, -0.055],
            [0.064, 0.038],
          ]
        : [
            [0.070, -0.258], // loose overhanging baggy raglan upper sleeve
            [0.082, -0.160],
            [0.078, -0.055],
            [0.072, 0.038],
          ],
      28
    );
    geosToDispose.push(sleeveUGeo);
    const sleeveU = new THREE.Mesh(sleeveUGeo, hoodieSleeveMat);
    sleeveU.castShadow = true;
    upper.add(sleeveU);

    const forearm = new THREE.Group();
    setOrderYXZ(forearm);
    forearm.position.set(0, -0.242, 0);
    upper.add(forearm);

    const sleeveFGeo = makeLatheSegment(
      isRival
        ? [
            [0.043, -0.228],
            [0.050, -0.158],
            [0.056, -0.072],
            [0.056, 0.020],
          ]
        : [
            [0.048, -0.226], // flared gathered drape tapering into wrist cuff
            [0.072, -0.162],
            [0.080, -0.078],
            [0.070, 0.020],
          ],
      28
    );
    geosToDispose.push(sleeveFGeo);
    const sleeveF = new THREE.Mesh(sleeveFGeo, hoodieSleeveMat);
    sleeveF.castShadow = true;
    forearm.add(sleeveF);

    // Pleated ribbed knit sleeve cuff gripping cleanly around slender wrist
    const cuffGeo = makeLatheSegment(
      [
        [0.034, -0.262],
        [0.042, -0.250],
        [0.046, -0.218],
      ],
      26
    );
    geosToDispose.push(cuffGeo);
    forearm.add(new THREE.Mesh(cuffGeo, hoodieTrimMat));

    const hand = buildSculptedHand(side, skinMat, geosToDispose);
    hand.position.set(0, -0.256, 0);
    hand.rotation.y = -side * 1.1;
    forearm.add(hand);

    return { upper, forearm };
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // Delicate Neck & Single Watertight Sculpted Anime Head (ZERO overlapping face shell!)
  const head = new THREE.Group();
  setOrderYXZ(head);
  head.position.set(0, isRival ? 0.458 : 0.448, 0);
  torso.add(head);

  const neckGeo = makeLatheSegment(
    [
      [0.045, -0.015],
      [0.035, 0.045],
      [0.037, 0.098],
    ],
    28
  );
  geosToDispose.push(neckGeo);
  const neck = new THREE.Mesh(neckGeo, skinMat);
  neck.castShadow = true;
  head.add(neck);

  // Single watertight sculpted anime head with phiStart = PI*0.5 so u=0.5 centers EXACTLY on -Z face!
  const skullGeo = new THREE.SphereGeometry(0.112, 36, 26, Math.PI * 0.5, Math.PI * 2);
  const sPos = skullGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < sPos.count; i++) {
    let x = sPos.getX(i);
    let y = sPos.getY(i);
    let z = sPos.getZ(i);
    if (y < 0.0) {
      const jt = Math.min(1, -y / 0.112);
      const jawTaper = 1.0 - jt * (isRival ? 0.24 : 0.34);
      x *= jawTaper;
      z *= 1.0 - jt * 0.14;
      y *= 1.12;
      if (z < 0) z -= jt * 0.012;
    } else {
      x *= 0.96;
      y *= 1.02;
    }
    sPos.setXYZ(i, x, y, z);
  }
  skullGeo.computeVertexNormals();
  geosToDispose.push(skullGeo);
  const skull = new THREE.Mesh(skullGeo, headMat);
  skull.position.set(0, 0.172, 0);
  skull.castShadow = true;
  addClosedOutline(skull, outlineSkin);
  head.add(skull);

  // Subtle sculpted anime ears
  const earGeo = new THREE.SphereGeometry(0.022, 16, 12);
  earGeo.scale(0.42, 1.04, 0.72);
  geosToDispose.push(earGeo);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.position.set(s * 0.104, 0.155, 0.008);
    head.add(ear);
  }

  // Close-fitting sculpted hair base shell (hugging skull cleanly with anisotropic angel-ring sheen!)
  const crownGeo = new THREE.SphereGeometry(0.119, 32, 24);
  crownGeo.scale(1.01, 1.02, 1.06);
  const cPos = crownGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < cPos.count; i++) {
    const x = cPos.getX(i);
    const y = cPos.getY(i);
    const z = cPos.getZ(i);
    if (z < -0.028 && y < 0.056) {
      cPos.setY(i, 0.058 + Math.abs(x) * 0.16);
      cPos.setZ(i, z + 0.036);
    }
  }
  crownGeo.computeVertexNormals();
  geosToDispose.push(crownGeo);
  const crown = new THREE.Mesh(crownGeo, hairMat);
  crown.position.set(0, 0.194, 0.016);
  crown.castShadow = true;
  head.add(crown);

  // Layered solid single-sided curved hair locks with 2-segment damped spring chains!
  const hairStrands: HairStrand[] = [];
  const makeSpringStrand = (
    pivot: THREE.Group,
    lowerPivot: THREE.Group | undefined,
    basePitch: number,
    baseRoll: number,
    baseYaw: number,
    sideOffset: number,
    phase: number,
    swayScale: number
  ): HairStrand => ({
    pivot,
    lowerPivot,
    basePitch,
    baseRoll,
    baseYaw,
    sideOffset,
    phase,
    swayScale,
    pitch: basePitch,
    pitchVel: 0,
    roll: baseRoll,
    rollVel: 0,
    yaw: baseYaw,
    yawVel: 0,
    lowerPitch: 0.08,
    lowerPitchVel: 0,
    lowerRoll: 0,
    lowerRollVel: 0,
  });

  if (!isRival) {
    // 6 soft wispy curved forehead bangs framing her expressive anime face
    const bangXs = [-0.078, -0.048, -0.016, 0.016, 0.048, 0.078];
    bangXs.forEach((bx, idx) => {
      const geo = makeTaperedHairTube(
        [
          new THREE.Vector3(bx * 0.84, 0.296, -0.042),
          new THREE.Vector3(bx * 1.02, 0.244, -0.106 + Math.abs(bx) * 0.28),
          new THREE.Vector3(bx * 1.14, 0.180 + (idx % 2) * 0.014, -0.108 + Math.abs(bx) * 0.34),
        ],
        0.022, 0.019, 0.004, 1.25, 0.55, 10, 12
      );
      geosToDispose.push(geo);
      const b = new THREE.Mesh(geo, hairMat);
      b.castShadow = true;
      head.add(b);
    });

    // 2 sculpted cheek-framing sidelocks (spring driven)
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group();
      setOrderYXZ(pivot);
      pivot.position.set(s * 0.102, 0.242, -0.035);
      const geo = makeTaperedHairTube(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(s * 0.016, -0.105, -0.008),
          new THREE.Vector3(s * 0.006, -0.228, 0.020),
        ],
        0.028, 0.025, 0.005, 0.92, 1.08, 12, 12
      );
      geosToDispose.push(geo);
      const m = new THREE.Mesh(geo, hairMat);
      m.castShadow = true;
      pivot.add(m);
      head.add(pivot);
      hairStrands.push(makeSpringStrand(pivot, undefined, 0.10, 0, 0, s, s * 0.9, 0.58));
    }

    // 10 flowing layered espresso-brown back locks built as 2-SEGMENT DAMPED SPRING CHAINS!
    const backSpecs = [
      { x: -0.106, y: 0.230, z: 0.062, yaw: -0.28, len: 0.36, r: 0.034, phase: 0.1 },
      { x: -0.084, y: 0.238, z: 0.084, yaw: -0.22, len: 0.41, r: 0.039, phase: 0.5 },
      { x: -0.060, y: 0.244, z: 0.100, yaw: -0.15, len: 0.45, r: 0.042, phase: 1.0 },
      { x: -0.036, y: 0.248, z: 0.112, yaw: -0.09, len: 0.48, r: 0.044, phase: 1.4 },
      { x: -0.012, y: 0.250, z: 0.119, yaw: -0.03, len: 0.50, r: 0.045, phase: 1.8 },
      { x: 0.012,  y: 0.250, z: 0.119, yaw: 0.03,  len: 0.50, r: 0.045, phase: 2.3 },
      { x: 0.036,  y: 0.248, z: 0.112, yaw: 0.09,  len: 0.48, r: 0.044, phase: 2.7 },
      { x: 0.060,  y: 0.244, z: 0.100, yaw: 0.15,  len: 0.45, r: 0.042, phase: 3.1 },
      { x: 0.084,  y: 0.238, z: 0.084, yaw: 0.22,  len: 0.41, r: 0.039, phase: 3.6 },
      { x: 0.106,  y: 0.230, z: 0.062, yaw: 0.28,  len: 0.36, r: 0.034, phase: 4.1 },
    ];
    for (const sp of backSpecs) {
      const upperLen = sp.len * 0.48;
      const lowerLen = sp.len * 0.54;
      const pivot = new THREE.Group();
      setOrderYXZ(pivot);
      pivot.position.set(sp.x, sp.y, sp.z);

      const uGeo = makeTaperedHairTube(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(sp.x * 0.12, -upperLen * 0.52, 0.036),
          new THREE.Vector3(sp.x * 0.20, -upperLen, 0.072),
        ],
        sp.r, sp.r * 1.04, sp.r * 0.72, 1.38, 0.58, 10, 12
      );
      geosToDispose.push(uGeo);
      const uMesh = new THREE.Mesh(uGeo, hairMat);
      uMesh.castShadow = true;
      pivot.add(uMesh);

      const lowerPivot = new THREE.Group();
      setOrderYXZ(lowerPivot);
      lowerPivot.position.set(sp.x * 0.20, -upperLen + 0.012, 0.072);
      const lGeo = makeTaperedHairTube(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(sp.x * 0.12, -lowerLen * 0.48, 0.056),
          new THREE.Vector3(sp.x * 0.22, -lowerLen, 0.108),
        ],
        sp.r * 0.78, sp.r * 0.62, 0.006, 1.36, 0.54, 10, 12
      );
      geosToDispose.push(lGeo);
      const lMesh = new THREE.Mesh(lGeo, hairMat);
      lMesh.castShadow = true;
      lowerPivot.add(lMesh);
      pivot.add(lowerPivot);

      head.add(pivot);
      hairStrands.push(makeSpringStrand(pivot, lowerPivot, 0.18, 0, sp.yaw, sp.x / 0.10, sp.phase, 1.0));
    }
  } else {
    // Ren's layered wind-swept short dark anime hair locks (5 front + 7 dynamic back!)
    const renFront = [-0.074, -0.038, 0.0, 0.038, 0.074];
    for (const bx of renFront) {
      const geo = makeTaperedHairTube(
        [
          new THREE.Vector3(bx * 0.75, 0.296, -0.038),
          new THREE.Vector3(bx * 0.96, 0.256, -0.104),
          new THREE.Vector3(bx * 1.18, 0.212, -0.076),
        ],
        0.025, 0.022, 0.005, 1.25, 0.65, 8, 12
      );
      geosToDispose.push(geo);
      head.add(new THREE.Mesh(geo, hairMat));
    }

    for (let i = -3; i <= 3; i++) {
      const pivot = new THREE.Group();
      setOrderYXZ(pivot);
      pivot.position.set(i * 0.031, 0.244, 0.098 - Math.abs(i) * 0.014);
      const geo = makeTaperedHairTube(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(i * 0.012, -0.058, 0.058),
          new THREE.Vector3(i * 0.020, -0.125, 0.116),
        ],
        0.028, 0.023, 0.005, 1.22, 0.68, 10, 12
      );
      geosToDispose.push(geo);
      const m = new THREE.Mesh(geo, hairMat);
      m.castShadow = true;
      pivot.add(m);
      head.add(pivot);
      hairStrands.push(makeSpringStrand(pivot, undefined, 0.24, 0, i * 0.13, i * 0.35, i * 1.05, 0.58));
    }
  }

  // Contact shadow disc grounded under board
  const shadowGeo = new THREE.PlaneGeometry(1.18, 1.52);
  geosToDispose.push(shadowGeo);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: options.shadowTex ?? createContactShadowTexture(),
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  matsToDispose.push(shadowMat);
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.022;
  shadow.renderOrder = 1;
  root.add(shadow);

  const updatePalette = (pal: TrackPalette) => {
    const sd = new THREE.Vector3(...pal.sunDir).normalize();
    for (const m of animMaterials) {
      if (m.uniforms.uSunDir) m.uniforms.uSunDir.value.copy(sd);
      if (m.uniforms.uSunColor) m.uniforms.uSunColor.value.set(pal.sunColor);
    }
  };

  const dispose = () => {
    for (const g of geosToDispose) g.dispose();
    for (const m of matsToDispose) m.dispose();
    for (const t of texturesToDispose) t.dispose();
  };

  return {
    root,
    bodyPivot: leanPivot,
    leanPivot,
    boardPivot,
    boardMesh,
    characterGroup,
    wheels,
    hips,
    torso,
    head,
    hairStrands,
    leftUpperArm: leftArm.upper,
    leftForearm: leftArm.forearm,
    rightUpperArm: rightArm.upper,
    rightForearm: rightArm.forearm,
    leftThigh: leftLeg.thigh,
    leftShin: leftLeg.shin,
    leftFoot: leftLeg.foot,
    rightThigh: rightLeg.thigh,
    rightShin: rightLeg.shin,
    rightFoot: rightLeg.foot,
    shadow,
    animMaterials,
    windUniforms,
    wasAirborne: false,
    landingSquash: 0,
    turnVelSmooth: 0,
    jumpVelSmooth: 0,
    updatePalette,
    dispose,
  };
}

// Frame-rate independent damped second-order spring step (clamped safeDt = zero explosion!)
function stepSpring(
  val: number,
  vel: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number
): [number, number] {
  const acc = (target - val) * stiffness - vel * damping;
  const nextVel = vel + acc * dt;
  const nextVal = val + nextVel * dt;
  return [
    THREE.MathUtils.clamp(nextVal, -1.5, 1.8),
    THREE.MathUtils.clamp(nextVel, -14, 14),
  ];
}

export function updateSkaterPose(rig: SkaterRig, pose: SkaterPoseInput, dt: number): void {
  const safeDt = Math.min(Math.max(dt, 0.0001), 0.05);

  // Smooth wind physics inputs (shared O(1) uniform object drives hoodie hem, sleeves, shorts, hair & outlines!)
  const targetTurnVel = THREE.MathUtils.clamp(
    pose.turnVel !== undefined ? pose.turnVel : pose.steer + (pose.sliding ? pose.slideDir * 0.5 : 0),
    -1.2,
    1.2
  );
  const targetJumpVel = THREE.MathUtils.clamp(pose.jumpVel ?? 0, -1.2, 1.2);
  rig.turnVelSmooth = expDamp(rig.turnVelSmooth, targetTurnVel, 8.5, safeDt);
  rig.jumpVelSmooth = expDamp(rig.jumpVelSmooth, targetJumpVel, 9.0, safeDt);

  rig.windUniforms.uTime.value = pose.time;
  rig.windUniforms.uSpeedNorm.value = pose.victory ? 0.22 : THREE.MathUtils.clamp(pose.speedNorm, 0, 1.25);
  rig.windUniforms.uTurnVel.value = pose.victory ? Math.sin(pose.time * 1.4) * 0.14 : rig.turnVelSmooth;
  rig.windUniforms.uJumpVel.value = pose.victory ? 0 : rig.jumpVelSmooth;

  // Smooth landing squash detection & exponential decay
  if (rig.wasAirborne && !pose.airborne) {
    rig.landingSquash = 1.0;
  }
  rig.wasAirborne = pose.airborne;
  rig.landingSquash = expDamp(rig.landingSquash, 0, 9.5, safeDt);

  // Spin wheels matched cleanly to speed
  if (!pose.airborne) {
    const spin = (pose.speedNorm * 26 * safeDt) / WHEEL_RADIUS;
    for (const w of rig.wheels) {
      w.rotation.x -= spin;
    }
  }

  // Ground contact shadow fades smoothly during jump
  const shScale = THREE.MathUtils.clamp(1.0 - pose.heightAboveRoad * 0.18, 0.42, 1.0);
  rig.shadow.scale.set(shScale, shScale, 1);
  (rig.shadow.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(
    0.52 - pose.heightAboveRoad * 0.11,
    0.1,
    0.52
  );

  // Default exact locked attachment: boardGroup y = 0, characterGroup y = DECK_TOP_Y!
  rig.boardPivot.position.y = 0;

  let boardYaw = 0;
  let leanRoll = 0;
  let hipY = 0.71;
  let hipX = 0;
  let hipZ = 0;
  let bodyFacingYaw = -0.56;
  let torsoX = -0.06;
  let torsoY = 0;
  let torsoZ = 0;
  let flipGap = 0;

  if (pose.victory) {
    // Seamless Victory Finish: stand tall, joyful bounce, both arms raised waving, turn smiling back to camera!
    const bounce = Math.abs(Math.sin(pose.time * 5.2)) * 0.022;
    const waveL = Math.sin(pose.time * 7.2) * 0.18;
    const waveR = Math.sin(pose.time * 7.2 + 0.55) * 0.22;
    const breeze = Math.sin(pose.time * 2.1) * 0.04;

    boardYaw = expDamp(rig.boardPivot.rotation.y, 0.08, 7, safeDt);
    leanRoll = expDamp(rig.leanPivot.rotation.z, breeze * 0.4, 7, safeDt);

    rig.boardMesh.position.y = expDamp(rig.boardMesh.position.y, 0, 14, safeDt);
    rig.boardMesh.rotation.x = expDamp(rig.boardMesh.rotation.x, 0, 14, safeDt);
    rig.boardMesh.rotation.y = expDamp(rig.boardMesh.rotation.y, 0, 14, safeDt);
    rig.boardMesh.rotation.z = expDamp(rig.boardMesh.rotation.z, 0, 14, safeDt);

    // Turn gently toward trailing camera so her happy anime smile is visible!
    bodyFacingYaw = expDamp(rig.hips.rotation.y, -0.18, 6, safeDt);
    hipY = expDamp(rig.hips.position.y, 0.742 + bounce, 9, safeDt);
    hipX = expDamp(rig.hips.position.x, 0, 10, safeDt);
    hipZ = expDamp(rig.hips.position.z, 0, 10, safeDt);
    torsoX = expDamp(rig.torso.rotation.x, 0.03 + Math.sin(pose.time * 2.6) * 0.02, 7, safeDt);
    torsoY = expDamp(rig.torso.rotation.y, 0.18 + Math.sin(pose.time * 1.8) * 0.06, 6, safeDt);
    torsoZ = expDamp(rig.torso.rotation.z, breeze * 0.6, 7, safeDt);

    // Joyful raised cheering wave with both arms!
    rig.leftUpperArm.rotation.x = expDamp(rig.leftUpperArm.rotation.x, 0.28, 9, safeDt);
    rig.leftUpperArm.rotation.z = expDamp(rig.leftUpperArm.rotation.z, -2.35 + waveL, 9, safeDt);
    rig.leftForearm.rotation.x = expDamp(rig.leftForearm.rotation.x, 0.26, 9, safeDt);
    rig.leftForearm.rotation.z = expDamp(rig.leftForearm.rotation.z, 0.18 - waveL * 0.4, 9, safeDt);

    rig.rightUpperArm.rotation.x = expDamp(rig.rightUpperArm.rotation.x, 0.24, 9, safeDt);
    rig.rightUpperArm.rotation.z = expDamp(rig.rightUpperArm.rotation.z, 2.38 + waveR, 9, safeDt);
    rig.rightForearm.rotation.x = expDamp(rig.rightForearm.rotation.x, 0.28, 9, safeDt);
    rig.rightForearm.rotation.z = expDamp(rig.rightForearm.rotation.z, -0.18 - waveR * 0.4, 9, safeDt);

    rig.head.rotation.x = expDamp(rig.head.rotation.x, -0.04, 7, safeDt);
    rig.head.rotation.y = expDamp(rig.head.rotation.y, 0.28 + Math.sin(pose.time * 2.2) * 0.10, 7, safeDt);
  } else {
    const steer = pose.steer;
    const isSlide = pose.sliding && !pose.airborne;
    const slideSign = isSlide ? (Math.abs(pose.slideDir) > 0.1 ? Math.sign(pose.slideDir) : Math.sign(steer || 1)) : 0;

    // ~42 deg (0.73 rad) strong stylish board yaw on corner slides!
    const targetBoardYaw = isSlide ? slideSign * 0.73 : steer * 0.13;
    const targetLeanRoll = isSlide ? -slideSign * 0.27 : -steer * (0.17 + pose.speedNorm * 0.09);

    boardYaw = expDamp(rig.boardPivot.rotation.y, targetBoardYaw, 10, safeDt);
    leanRoll = expDamp(rig.leanPivot.rotation.z, targetLeanRoll, 10, safeDt);

    // Airborne jump flip separation strictly while airborne!
    if (pose.airborne && pose.trickType !== 'none') {
      const p = THREE.MathUtils.clamp(pose.airProgress, 0, 1);
      const ease = 1 - Math.pow(1 - p, 2.1);
      flipGap = Math.sin(p * Math.PI) * 0.20;
      rig.boardMesh.position.y = 0;
      if (pose.trickType === 'kickflip') {
        rig.boardMesh.rotation.set(Math.sin(p * Math.PI) * 0.22, 0, ease * Math.PI * 2);
      } else {
        rig.boardMesh.rotation.set(Math.sin(p * Math.PI) * 0.26, ease * Math.PI * 2, ease * Math.PI * 2);
      }
    } else {
      flipGap = expDamp(Math.max(0, rig.characterGroup.position.y - DECK_TOP_Y), 0, 18, safeDt);
      rig.boardMesh.position.y = expDamp(rig.boardMesh.position.y, 0, 18, safeDt);
      rig.boardMesh.rotation.x = expDamp(rig.boardMesh.rotation.x, 0, 16, safeDt);
      rig.boardMesh.rotation.y = expDamp(rig.boardMesh.rotation.y, 0, 16, safeDt);
      rig.boardMesh.rotation.z = expDamp(rig.boardMesh.rotation.z, 0, 16, safeDt);
    }

    // Alive fluid anime breathing + road vibration micro-bob + knee-pump carving!
    const squash = rig.landingSquash;
    const sp = THREE.MathUtils.clamp(pose.speedNorm, 0, 1.25);
    const breath = Math.sin(pose.time * 2.5) * 0.012;
    const roadVib = pose.airborne ? 0 : Math.sin(pose.time * (13.0 + sp * 11.0)) * 0.006 * sp;
    const carvePump = pose.airborne ? 0 : -Math.abs(steer) * 0.022;
    const airTuck = pose.airborne ? -0.055 * Math.sin(THREE.MathUtils.clamp(pose.airProgress, 0, 1) * Math.PI) : 0;

    const targetHipY =
      (pose.airborne ? 0.67 + airTuck : isSlide ? 0.595 : pose.tucking ? 0.645 : 0.708) +
      breath * 0.45 +
      roadVib +
      carvePump -
      squash * 0.085;

    const targetFacingYaw = isSlide ? -0.58 + slideSign * 0.24 : -0.56 + steer * 0.14;

    hipY = expDamp(rig.hips.position.y, THREE.MathUtils.clamp(targetHipY, 0.54, 0.76), 13, safeDt);
    hipX = expDamp(rig.hips.position.x, -steer * 0.020 - (isSlide ? slideSign * 0.022 : 0), 10, safeDt);
    hipZ = expDamp(rig.hips.position.z, 0.012, 10, safeDt);
    bodyFacingYaw = expDamp(rig.hips.rotation.y, targetFacingYaw, 10, safeDt);

    // S-curve spine twist: hips lean into curve while torso counter-rotates & head looks ahead!
    const targetTorsoX = (pose.airborne ? -0.10 : isSlide ? -0.18 : pose.tucking ? -0.20 : -0.07) + breath * 1.1;
    const targetTorsoY = isSlide ? -slideSign * 0.34 : -steer * 0.15;
    torsoX = expDamp(rig.torso.rotation.x, targetTorsoX - squash * 0.12, 12, safeDt);
    torsoY = expDamp(rig.torso.rotation.y, targetTorsoY, 10, safeDt);
    torsoZ = expDamp(rig.torso.rotation.z, -steer * 0.055 - (isSlide ? slideSign * 0.08 : 0), 10, safeDt);

    // Fluid natural downhill arms (relaxed downward balance — never horizontal T-pose!)
    if (isSlide) {
      // Deep slide counter-balance: outer arm lifts higher, inner hand drops skimming near wet asphalt!
      const flutter = Math.sin(pose.time * 9.5) * 0.032;
      const rightOuter = slideSign < 0; // sliding left -> right is outer high arm, left drops low
      const leftTargetZ = rightOuter ? -0.28 + flutter : -1.18 + flutter;
      const leftTargetX = rightOuter ? 0.42 : 0.24;
      const rightTargetZ = rightOuter ? 1.18 - flutter : 0.28 - flutter;
      const rightTargetX = rightOuter ? 0.22 : 0.42;

      rig.leftUpperArm.rotation.x = expDamp(rig.leftUpperArm.rotation.x, leftTargetX, 11, safeDt);
      rig.leftUpperArm.rotation.z = expDamp(rig.leftUpperArm.rotation.z, leftTargetZ, 11, safeDt);
      rig.leftForearm.rotation.x = expDamp(rig.leftForearm.rotation.x, rightOuter ? 0.22 : 0.42, 11, safeDt);
      rig.leftForearm.rotation.z = expDamp(rig.leftForearm.rotation.z, 0.05, 11, safeDt);

      rig.rightUpperArm.rotation.x = expDamp(rig.rightUpperArm.rotation.x, rightTargetX, 11, safeDt);
      rig.rightUpperArm.rotation.z = expDamp(rig.rightUpperArm.rotation.z, rightTargetZ, 11, safeDt);
      rig.rightForearm.rotation.x = expDamp(rig.rightForearm.rotation.x, rightOuter ? 0.42 : 0.22, 11, safeDt);
      rig.rightForearm.rotation.z = expDamp(rig.rightForearm.rotation.z, -0.05, 11, safeDt);
    } else if (pose.airborne) {
      const lift = Math.sin(THREE.MathUtils.clamp(pose.airProgress, 0, 1) * Math.PI) * 0.28;
      rig.leftUpperArm.rotation.x = expDamp(rig.leftUpperArm.rotation.x, 0.18 + lift * 0.3, 12, safeDt);
      rig.leftUpperArm.rotation.z = expDamp(rig.leftUpperArm.rotation.z, -0.62 - lift, 12, safeDt);
      rig.leftForearm.rotation.x = expDamp(rig.leftForearm.rotation.x, 0.46, 12, safeDt);
      rig.leftForearm.rotation.z = expDamp(rig.leftForearm.rotation.z, 0.08, 12, safeDt);

      rig.rightUpperArm.rotation.x = expDamp(rig.rightUpperArm.rotation.x, 0.10 + lift * 0.3, 12, safeDt);
      rig.rightUpperArm.rotation.z = expDamp(rig.rightUpperArm.rotation.z, 0.62 + lift, 12, safeDt);
      rig.rightForearm.rotation.x = expDamp(rig.rightForearm.rotation.x, 0.44, 12, safeDt);
      rig.rightForearm.rotation.z = expDamp(rig.rightForearm.rotation.z, -0.08, 12, safeDt);
    } else {
      // Tiny asymmetric organic micro-corrections like a real downhill skater!
      const asymL = Math.sin(pose.time * 4.3 + 0.4) * 0.038 * (0.4 + sp * 0.6);
      const asymR = Math.cos(pose.time * 3.7 + 1.9) * 0.042 * (0.4 + sp * 0.6);
      const armSway = steer * 0.14;
      const landBounce = squash * 0.22;
      const fwd = pose.tucking ? 0.22 : 0.10;

      rig.leftUpperArm.rotation.x = expDamp(rig.leftUpperArm.rotation.x, fwd + asymL, 10, safeDt);
      rig.leftUpperArm.rotation.z = expDamp(rig.leftUpperArm.rotation.z, -0.36 + armSway - landBounce - Math.abs(asymL) * 0.4, 10, safeDt);
      rig.leftForearm.rotation.x = expDamp(rig.leftForearm.rotation.x, pose.tucking ? 0.54 : 0.34 + asymL * 0.8, 10, safeDt);
      rig.leftForearm.rotation.z = expDamp(rig.leftForearm.rotation.z, 0.04, 10, safeDt);

      rig.rightUpperArm.rotation.x = expDamp(rig.rightUpperArm.rotation.x, (pose.tucking ? 0.16 : -0.03) + asymR, 10, safeDt);
      rig.rightUpperArm.rotation.z = expDamp(rig.rightUpperArm.rotation.z, 0.36 + armSway + landBounce + Math.abs(asymR) * 0.4, 10, safeDt);
      rig.rightForearm.rotation.x = expDamp(rig.rightForearm.rotation.x, pose.tucking ? 0.48 : 0.28 + asymR * 0.8, 10, safeDt);
      rig.rightForearm.rotation.z = expDamp(rig.rightForearm.rotation.z, -0.04, 10, safeDt);
    }

    // Head stabilizes looking smoothly ahead into the curve!
    rig.head.rotation.x = expDamp(rig.head.rotation.x, -targetTorsoX * 0.85, 10, safeDt);
    rig.head.rotation.y = expDamp(rig.head.rotation.y, -(bodyFacingYaw + targetTorsoY) * 0.88 + steer * 0.20, 10, safeDt);
  }

  // Apply unified transforms in exact 'YXZ' order
  rig.boardPivot.rotation.set(0, boardYaw, 0);
  rig.leanPivot.rotation.set(0, 0, leanRoll);
  rig.characterGroup.position.set(0, DECK_TOP_Y + flipGap, 0);
  rig.hips.position.set(hipX, hipY, hipZ);
  rig.hips.rotation.set(0, bodyFacingYaw, 0);
  rig.torso.rotation.set(torsoX, torsoY, torsoZ);

  // EXACT 2-Bone Analytic IK: lock BOTH sneaker soles directly onto the front & rear truck bolts!
  const sinB = Math.sin(boardYaw);
  const cosB = Math.cos(boardYaw);
  _ankleL.set(-FOOT_BOLT_Z * sinB, ANKLE_HEIGHT, -FOOT_BOLT_Z * cosB); // front truck bolts!
  _ankleR.set(FOOT_BOLT_Z * sinB, ANKLE_HEIGHT, FOOT_BOLT_Z * cosB);   // rear truck bolts!

  const hipHalfW = 0.090;
  const sinH = Math.sin(bodyFacingYaw);
  const cosH = Math.cos(bodyFacingYaw);
  _hipL.set(hipX - hipHalfW * cosH, hipY - 0.04, hipZ + hipHalfW * sinH);
  _hipR.set(hipX + hipHalfW * cosH, hipY - 0.04, hipZ - hipHalfW * sinH);

  const frontFootYaw = pose.victory ? boardYaw - 0.16 : boardYaw - 1.16;
  const rearFootYaw = pose.victory ? boardYaw + 0.12 : boardYaw - 1.32;
  solveLegIK(rig.leftThigh, rig.leftShin, rig.leftFoot, _hipL, _ankleL, bodyFacingYaw, frontFootYaw, -1);
  solveLegIK(rig.rightThigh, rig.rightShin, rig.rightFoot, _hipR, _ankleR, bodyFacingYaw, rearFootYaw, 1);

  // Multi-segment Damped Spring Hair Physics (whips back with speed, trails sideways on turns, reacts to jumpVel!)
  if (rig.hairStrands.length > 0) {
    const sp = pose.victory ? 0.15 : THREE.MathUtils.clamp(pose.speedNorm, 0.08, 1.25);
    const jumpPitch = pose.victory ? 0 : -rig.jumpVelSmooth * 0.28; // flare down rising, float up descending!
    const windPitch = pose.victory ? 0.14 : 0.28 + sp * 0.44 + jumpPitch;
    const sideWhip = pose.victory
      ? Math.sin(pose.time * 1.8) * 0.08
      : -rig.turnVelSmooth * 0.36 - pose.steer * 0.18 + (pose.sliding ? -pose.slideDir * 0.28 : 0);

    for (const s of rig.hairStrands) {
      const wave = Math.sin(pose.time * (9.2 + sp * 8.0) + s.phase) * (0.042 + sp * 0.080) * s.swayScale;
      const targetP = s.basePitch + windPitch + wave * 0.42;
      const targetR = s.baseRoll + sideWhip * s.swayScale + wave * 0.56;
      const targetY = s.baseYaw + sideWhip * 0.16 * s.sideOffset;

      [s.pitch, s.pitchVel] = stepSpring(s.pitch, s.pitchVel, targetP, 62, 7.6, safeDt);
      [s.roll, s.rollVel] = stepSpring(s.roll, s.rollVel, targetR, 56, 7.2, safeDt);
      [s.yaw, s.yawVel] = stepSpring(s.yaw, s.yawVel, targetY, 50, 7.0, safeDt);

      s.pivot.rotation.set(s.pitch, s.yaw, s.roll);

      if (s.lowerPivot) {
        // Delayed trailing tip whip for lush anime two-stage silk hair momentum!
        const lWave = Math.sin(pose.time * (11.5 + sp * 9.5) + s.phase - 1.15) * (0.065 + sp * 0.105);
        const lTargetP = 0.08 + windPitch * 0.48 + lWave * 0.55 - rig.jumpVelSmooth * 0.22;
        const lTargetR = sideWhip * 0.65 + lWave * 0.65;
        [s.lowerPitch, s.lowerPitchVel] = stepSpring(s.lowerPitch, s.lowerPitchVel, lTargetP, 42, 5.8, safeDt);
        [s.lowerRoll, s.lowerRollVel] = stepSpring(s.lowerRoll, s.lowerRollVel, lTargetR, 38, 5.4, safeDt);
        s.lowerPivot.rotation.set(s.lowerPitch, 0, s.lowerRoll);
      }
    }
  }
}

export type VehicleKind = 'camperVan' | 'sedan' | 'coupe' | 'suv' | 'keiTruck';

interface VehicleAssetPool {
  maxAnisotropy: number;
  glassMat: THREE.MeshPhysicalMaterial;
  chromeMat: THREE.MeshStandardMaterial;
  darkTrimMat: THREE.MeshStandardMaterial;
  rubberTrimMat: THREE.MeshStandardMaterial;
  wheelWellMat: THREE.MeshStandardMaterial;
  tireTreadMat: THREE.MeshStandardMaterial;
  tireSidewallMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  headlightMat: THREE.MeshStandardMaterial;
  headlightHaloMat: THREE.MeshBasicMaterial;
  amberMat: THREE.MeshStandardMaterial;
  taillightMat: THREE.MeshStandardMaterial;
  grilleSlatMat: THREE.MeshStandardMaterial;
  grilleMeshMat: THREE.MeshStandardMaterial;
  woodMat: THREE.MeshStandardMaterial;
  tarpMat: THREE.MeshStandardMaterial;
  surfMat: THREE.MeshStandardMaterial;
  bedLinerMat: THREE.MeshStandardMaterial;
  bodyMats: Record<VehicleKind, THREE.MeshPhysicalMaterial>;
  creamMat: THREE.MeshPhysicalMaterial;
  plateMats: Record<'van' | 'sedan' | 'coupe' | 'suv' | 'kei', THREE.MeshStandardMaterial>;
  haloGeo: THREE.PlaneGeometry;
  plateGeo: THREE.PlaneGeometry;
  handleGeo: THREE.BoxGeometry;
  wiperGeo: THREE.BoxGeometry;
  spokeGeo: THREE.BoxGeometry;
  lugGeo: THREE.CylinderGeometry;
  mirrorHousingGeo: THREE.BoxGeometry;
  mirrorGlassGeo: THREE.PlaneGeometry;
}

const _vehiclePools = new Map<number, VehicleAssetPool>();

function makeHaloTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rg = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  rg.addColorStop(0.0, 'rgba(255, 250, 224, 0.92)');
  rg.addColorStop(0.28, 'rgba(255, 238, 178, 0.44)');
  rg.addColorStop(0.65, 'rgba(255, 220, 140, 0.10)');
  rg.addColorStop(1.0, 'rgba(255, 210, 120, 0.0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function getVehicleAssetPool(maxAnisotropy: number): VehicleAssetPool {
  const key = Math.max(1, Math.min(16, Math.round(maxAnisotropy)));
  const cached = _vehiclePools.get(key);
  if (cached) return cached;

  const glassTex = createCarGlassTexture(key);
  const treadTex = createTireTreadTexture(key);
  const sidewallTex = createTireSidewallTexture(key);
  const hlTex = createHeadlightLensTexture(key);
  const tlTex = createTaillightLensTexture(key);
  const grilleSlatTex = createCarGrilleTexture(key, false);
  const grilleMeshTex = createCarGrilleTexture(key, true);
  const surfTex = createSurfboardTexture(key);
  const haloTex = makeHaloTexture();

  const makePaintMat = (kind: VehicleKind, metalness: number, roughness: number) =>
    new THREE.MeshPhysicalMaterial({
      map: createCarBodyTexture(kind, key),
      metalness,
      roughness,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
      reflectivity: 0.95,
      side: THREE.FrontSide,
    });

  const makePlateMat = (variant: 'van' | 'sedan' | 'coupe' | 'suv' | 'kei') =>
    new THREE.MeshStandardMaterial({
      map: createJapanesePlateTexture(variant, key),
      roughness: 0.36,
      metalness: 0.12,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

  const pool: VehicleAssetPool = {
    maxAnisotropy: key,
    glassMat: new THREE.MeshPhysicalMaterial({
      map: glassTex,
      color: 0xffffff,
      roughness: 0.04,
      metalness: 0.85,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      envMapIntensity: 1.35,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    chromeMat: new THREE.MeshStandardMaterial({
      color: 0xeaf0f6,
      metalness: 0.92,
      roughness: 0.16,
      envMapIntensity: 1.25,
    }),
    darkTrimMat: new THREE.MeshStandardMaterial({
      color: 0x1e242c,
      metalness: 0.18,
      roughness: 0.62,
    }),
    rubberTrimMat: new THREE.MeshStandardMaterial({
      color: 0x15181e,
      metalness: 0.05,
      roughness: 0.84,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    wheelWellMat: new THREE.MeshStandardMaterial({
      color: 0x090b0f,
      metalness: 0.0,
      roughness: 0.95,
    }),
    tireTreadMat: new THREE.MeshStandardMaterial({
      map: treadTex,
      roughness: 0.86,
      metalness: 0.04,
    }),
    tireSidewallMat: new THREE.MeshStandardMaterial({
      map: sidewallTex,
      roughness: 0.82,
      metalness: 0.06,
    }),
    rimMat: new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      metalness: 0.88,
      roughness: 0.22,
      envMapIntensity: 1.18,
    }),
    headlightMat: new THREE.MeshStandardMaterial({
      map: hlTex,
      emissive: 0xfff0b8,
      emissiveMap: hlTex,
      emissiveIntensity: 0.95,
      roughness: 0.08,
      metalness: 0.22,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    headlightHaloMat: new THREE.MeshBasicMaterial({
      map: haloTex,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    amberMat: new THREE.MeshStandardMaterial({
      color: 0xf49d1a,
      emissive: 0xe87b08,
      emissiveIntensity: 0.35,
      roughness: 0.16,
      metalness: 0.15,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    taillightMat: new THREE.MeshStandardMaterial({
      map: tlTex,
      emissive: 0xbf1414,
      emissiveMap: tlTex,
      emissiveIntensity: 0.55,
      roughness: 0.1,
      metalness: 0.2,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    grilleSlatMat: new THREE.MeshStandardMaterial({
      map: grilleSlatTex,
      roughness: 0.52,
      metalness: 0.32,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    grilleMeshMat: new THREE.MeshStandardMaterial({
      map: grilleMeshTex,
      roughness: 0.56,
      metalness: 0.35,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    woodMat: new THREE.MeshStandardMaterial({
      color: 0xb9854c,
      roughness: 0.78,
      metalness: 0.02,
    }),
    tarpMat: new THREE.MeshStandardMaterial({
      color: 0x2c6eb8,
      roughness: 0.68,
      metalness: 0.04,
    }),
    surfMat: new THREE.MeshPhysicalMaterial({
      map: surfTex,
      roughness: 0.18,
      metalness: 0.04,
      clearcoat: 0.85,
      clearcoatRoughness: 0.1,
    }),
    bedLinerMat: new THREE.MeshStandardMaterial({
      color: 0x20252c,
      roughness: 0.88,
      metalness: 0.1,
    }),
    bodyMats: {
      camperVan: makePaintMat('camperVan', 0.18, 0.26),
      sedan: makePaintMat('sedan', 0.22, 0.24),
      coupe: makePaintMat('coupe', 0.26, 0.22),
      suv: makePaintMat('suv', 0.34, 0.28),
      keiTruck: makePaintMat('keiTruck', 0.15, 0.30),
    },
    creamMat: new THREE.MeshPhysicalMaterial({
      color: 0xf4efe2,
      metalness: 0.12,
      roughness: 0.26,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
      side: THREE.FrontSide,
    }),
    plateMats: {
      van: makePlateMat('van'),
      sedan: makePlateMat('sedan'),
      coupe: makePlateMat('coupe'),
      suv: makePlateMat('suv'),
      kei: makePlateMat('kei'),
    },
    haloGeo: new THREE.PlaneGeometry(0.56, 0.56),
    plateGeo: new THREE.PlaneGeometry(0.36, 0.18),
    handleGeo: new THREE.BoxGeometry(0.032, 0.032, 0.14),
    wiperGeo: new THREE.BoxGeometry(0.46, 0.02, 0.022),
    spokeGeo: new THREE.BoxGeometry(0.035, 0.035, 0.28),
    lugGeo: new THREE.CylinderGeometry(0.012, 0.012, 0.032, 6).rotateZ(Math.PI / 2),
    mirrorHousingGeo: new THREE.BoxGeometry(0.18, 0.11, 0.11),
    mirrorGlassGeo: new THREE.PlaneGeometry(0.14, 0.082),
  };

  _vehiclePools.set(key, pool);
  return pool;
}

export function preloadVehicleAssets(maxAnisotropy: number): void {
  getVehicleAssetPool(maxAnisotropy);
}

// Helper: Extrude a side-profile 2D shape (+X = front -> -Z in world, +Y = up) into a smooth beveled car body!
function makeBeveledProfile(
  pts: Array<[number, number]>,
  width: number,
  bevelThickness = 0.06,
  bevelSize = 0.045,
  bevelSegments = 3
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  const innerW = Math.max(0.1, width - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerW,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments: 8,
  });
  geo.translate(0, 0, -innerW * 0.5);
  geo.rotateY(Math.PI / 2); // +X -> -Z (FRONT), -X -> +Z (REAR)
  geo.computeVertexNormals();

  // Normalize UVs cleanly onto [0..1] for crisp 1024x1024 body panel mapping
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  let minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const y = pos.getY(i);
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const spanZ = Math.max(0.01, maxZ - minZ);
  const spanY = Math.max(0.01, maxY - minY);
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getZ(i) - minZ) / spanZ, (pos.getY(i) - minY) / spanY);
  }
  uv.needsUpdate = true;
  return geo;
}

// Recessed dark wheel-well arch + optional flared fender lip so tires never clip body panels awkwardly
function addWheelWellArch(
  parent: THREE.Group,
  x: number,
  radius: number,
  z: number,
  width: number,
  pool: VehicleAssetPool,
  flareMat?: THREE.Material
): void {
  const side = Math.sign(x);
  // Dark interior well backing arch curving cleanly over the top (+Y) of the tire
  const wellGeo = new THREE.CylinderGeometry(radius + 0.065, radius + 0.065, width + 0.06, 18, 1, false, 0, Math.PI);
  wellGeo.rotateZ(Math.PI / 2);
  const well = new THREE.Mesh(wellGeo, pool.wheelWellMat);
  well.position.set(x - side * 0.025, radius + 0.02, z);
  parent.add(well);

  if (flareMat) {
    const lipGeo = new THREE.TorusGeometry(radius + 0.072, 0.036, 8, 18, Math.PI);
    lipGeo.rotateY(Math.PI / 2);
    const lip = new THREE.Mesh(lipGeo, flareMat);
    lip.position.set(x + side * (width * 0.5 - 0.012), radius + 0.02, z);
    parent.add(lip);
  }
}

// Multi-part sculpted wheel assembly: treaded tire + sidewall lettering + metallic multi-spoke rim + lug-nut hubcap!
function createWheelAssembly(
  radius: number,
  width: number,
  pool: VehicleAssetPool,
  vintageHubcap = false
): THREE.Group {
  const w = new THREE.Group();
  const treadGeo = new THREE.CylinderGeometry(radius, radius, width, 24, 1, true);
  treadGeo.rotateZ(Math.PI / 2);
  const tread = new THREE.Mesh(treadGeo, pool.tireTreadMat);
  tread.castShadow = true;
  w.add(tread);

  const sideGeo = new THREE.CircleGeometry(radius, 24);
  for (const s of [-1, 1]) {
    const sw = new THREE.Mesh(sideGeo, pool.tireSidewallMat);
    sw.rotation.y = s * (Math.PI / 2);
    sw.position.x = s * (width * 0.5 + 0.001);
    w.add(sw);
  }

  // Rim barrel outer dish + recessed spoke face
  const rimR = radius * 0.62;
  const barrelGeo = new THREE.CylinderGeometry(rimR, rimR, width + 0.012, 20);
  barrelGeo.rotateZ(Math.PI / 2);
  const barrel = new THREE.Mesh(barrelGeo, pool.darkTrimMat);
  w.add(barrel);

  const lipGeo = new THREE.TorusGeometry(rimR * 0.96, radius * 0.055, 8, 22);
  lipGeo.rotateY(Math.PI / 2);

  for (const s of [-1, 1]) {
    const lip = new THREE.Mesh(lipGeo, pool.rimMat);
    lip.position.x = s * (width * 0.5 + 0.006);
    w.add(lip);

    if (vintageHubcap) {
      const capGeo = new THREE.SphereGeometry(rimR * 0.54, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
      capGeo.rotateZ(-s * Math.PI / 2);
      const cap = new THREE.Mesh(capGeo, pool.chromeMat);
      cap.position.x = s * (width * 0.5 - 0.004);
      cap.scale.set(0.45, 1, 1);
      w.add(cap);
    } else {
      // 6-spoke sporty/alloy rim
      for (let i = 0; i < 3; i++) {
        const sp = new THREE.Mesh(pool.spokeGeo, pool.rimMat);
        sp.position.x = s * (width * 0.5 + 0.004);
        sp.scale.set(1, 1, rimR / 0.145);
        sp.rotation.x = (i * Math.PI) / 3;
        w.add(sp);
      }
      const centerCap = new THREE.Mesh(pool.lugGeo, pool.chromeMat);
      centerCap.position.x = s * (width * 0.5 + 0.014);
      centerCap.scale.set(1, 2.2, 2.2);
      w.add(centerCap);
    }
  }
  return w;
}

// Helper: Multi-part side wing mirror mounted cleanly on door pillar
function addSideMirrors(parent: THREE.Group, xHalf: number, y: number, z: number, pool: VehicleAssetPool, mat?: THREE.Material): void {
  const mMat = mat ?? pool.darkTrimMat;
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.036, 0.045), pool.darkTrimMat);
    arm.position.set(s * (xHalf + 0.05), y - 0.02, z);
    parent.add(arm);

    const housing = new THREE.Mesh(pool.mirrorHousingGeo, mMat);
    housing.position.set(s * (xHalf + 0.14), y, z);
    housing.rotation.y = s * -0.14;
    housing.castShadow = true;
    parent.add(housing);

    const glass = new THREE.Mesh(pool.mirrorGlassGeo, pool.glassMat);
    glass.position.set(s * (xHalf + 0.14), y, z + 0.058);
    glass.rotation.y = s * -0.14;
    parent.add(glass);
  }
}

// Helper: Chrome door handles on left & right sides
function addDoorHandles(parent: THREE.Group, xHalf: number, y: number, zList: number[], pool: VehicleAssetPool): void {
  for (const s of [-1, 1]) {
    for (const z of zList) {
      const h = new THREE.Mesh(pool.handleGeo, pool.chromeMat);
      h.position.set(s * (xHalf + 0.012), y, z);
      parent.add(h);
    }
  }
}

// Helper: Front headlight housing + fluted glowing lens + subtle additive daytime halo
function addHeadlight(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  round: boolean,
  w: number,
  h: number,
  pool: VehicleAssetPool
): void {
  if (round) {
    const bezel = new THREE.Mesh(
      new THREE.TorusGeometry(w * 0.5, 0.024, 8, 20),
      pool.chromeMat
    );
    bezel.position.set(x, y, z + 0.01);
    parent.add(bezel);
    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(w * 0.48, 20),
      pool.headlightMat
    );
    lens.rotation.y = Math.PI; // face -Z forward toward oncoming player!
    lens.position.set(x, y, z);
    parent.add(lens);
  } else {
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, h + 0.04, 0.04), pool.chromeMat);
    bezel.position.set(x, y, z + 0.016);
    parent.add(bezel);
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(w, h), pool.headlightMat);
    lens.rotation.y = Math.PI;
    lens.position.set(x, y, z - 0.008);
    parent.add(lens);
  }

  const halo = new THREE.Mesh(pool.haloGeo, pool.headlightHaloMat);
  halo.rotation.y = Math.PI;
  halo.position.set(x, y, z - 0.032);
  halo.scale.setScalar(round ? w * 3.1 : w * 2.4);
  parent.add(halo);
}

// Helper: License plates front (-Z) & rear (+Z) with polygonOffset to eliminate Z-fighting
function addLicensePlates(
  parent: THREE.Group,
  variant: 'van' | 'sedan' | 'coupe' | 'suv' | 'kei',
  yF: number,
  zF: number,
  yR: number,
  zR: number,
  pool: VehicleAssetPool
): void {
  const pf = new THREE.Mesh(pool.plateGeo, pool.plateMats[variant]);
  pf.rotation.y = Math.PI;
  pf.position.set(0, yF, zF);
  parent.add(pf);

  const pr = new THREE.Mesh(pool.plateGeo, pool.plateMats[variant]);
  pr.position.set(0, yR, zR);
  parent.add(pr);
}

// Composite multi-part retro Japanese coastal vehicles (zero blocky placeholders!)
export function createRetroVehicle(
  kind: VehicleKind,
  maxAnisotropy = 8
): { group: THREE.Group; wheels: THREE.Group[]; wheelRadius: number; width: number; length: number; height: number } {
  const pool = getVehicleAssetPool(maxAnisotropy);
  const group = new THREE.Group();
  const wheels: THREE.Group[] = [];

  const mountWheels = (
    halfTrack: number,
    frontZ: number,
    rearZ: number,
    radius: number,
    wheelW: number,
    vintageHub = false,
    flareMat?: THREE.Material
  ) => {
    for (const z of [frontZ, rearZ]) {
      for (const s of [-1, 1]) {
        addWheelWellArch(group, s * halfTrack, radius, z, wheelW, pool, flareMat);
        const w = createWheelAssembly(radius, wheelW, pool, vintageHub);
        // Wheel bottom locked mathematically to exact y = 0.000!
        w.position.set(s * halfTrack, radius, z);
        group.add(w);
        wheels.push(w);
      }
    }
  };

  let width = 1.94;
  let length = 4.44;
  let height = 1.56;
  let wheelRadius = 0.34;

  if (kind === 'camperVan') {
    // 1. Mint-Green Vintage Camper Van (rounded nose, split windshield, cream roof, roof rack + surfboard!)
    width = 2.02;
    length = 4.72;
    height = 2.38;
    wheelRadius = 0.35;

    // Mint-green sculpted lower hull
    const lowerGeo = makeBeveledProfile(
      [
        [-2.24, 0.30],
        [2.16, 0.30],
        [2.26, 0.56],
        [2.22, 1.18],
        [-2.22, 1.18],
      ],
      1.92, 0.08, 0.06, 3
    );
    const lower = new THREE.Mesh(lowerGeo, pool.bodyMats.camperVan);
    lower.castShadow = true;
    lower.receiveShadow = true;
    group.add(lower);

    // Warm cream upper cabin + gently domed retro roof
    const upperGeo = makeBeveledProfile(
      [
        [-2.14, 1.14],
        [2.14, 1.14],
        [1.92, 2.00],
        [1.60, 2.14],
        [-1.82, 2.14],
        [-2.10, 1.96],
      ],
      1.84, 0.08, 0.06, 3
    );
    const upper = new THREE.Mesh(upperGeo, pool.creamMat);
    upper.castShadow = true;
    group.add(upper);

    // Chrome beltline divider strip wrapping van
    const beltF = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.045, 4.54), pool.chromeMat);
    beltF.position.set(0, 1.17, 0);
    group.add(beltF);

    // Vintage VW-inspired V-accent cream chrome emblem on nose
    const noseV = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.05, 18).rotateX(Math.PI / 2), pool.chromeMat);
    noseV.position.set(0, 0.96, -2.29);
    group.add(noseV);

    // Split front windshield with crisp center mullion & wipers!
    for (const s of [-1, 1]) {
      const ws = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.56), pool.glassMat);
      ws.rotation.y = Math.PI;
      ws.rotation.x = 0.25;
      ws.position.set(s * 0.42, 1.59, -2.11);
      group.add(ws);

      const wiper = new THREE.Mesh(pool.wiperGeo, pool.darkTrimMat);
      wiper.position.set(s * 0.42, 1.35, -2.20);
      wiper.rotation.z = -0.18 * s;
      group.add(wiper);
    }
    const splitBar = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.58, 0.07), pool.creamMat);
    splitBar.rotation.x = -0.25;
    splitBar.position.set(0, 1.59, -2.10);
    group.add(splitBar);

    // Rear hatch glass + wiper
    const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.52), pool.glassMat);
    rearGlass.position.set(0, 1.62, 2.18);
    rearGlass.rotation.x = -0.1;
    group.add(rearGlass);

    // Side passenger panoramic windows with crisp pillars
    for (const s of [-1, 1]) {
      for (const [wz, ww] of [[-1.18, 0.92], [-0.08, 1.06], [1.12, 1.06]]) {
        const sw = new THREE.Mesh(new THREE.PlaneGeometry(ww, 0.50), pool.glassMat);
        sw.rotation.y = s * Math.PI / 2;
        sw.position.set(s * 0.928, 1.61, wz);
        group.add(sw);
      }
      // Sliding door rail groove
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 1.25), pool.darkTrimMat);
      rail.position.set(s * 0.968, 1.04, 0.95);
      group.add(rail);
    }

    // Black/silver tubular roof rack + wooden slats + strapped striped surfboard + vintage crate!
    const rackBaseY = 2.24;
    for (const rx of [-0.74, 0.74]) {
      const sideBar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 2.65, 8).rotateX(Math.PI / 2), pool.darkTrimMat);
      sideBar.position.set(rx, rackBaseY + 0.10, 0.25);
      group.add(sideBar);
      for (const fz of [-0.88, 0.25, 1.38]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.14, 6), pool.darkTrimMat);
        post.position.set(rx, rackBaseY + 0.02, fz);
        group.add(post);
      }
    }
    for (const fz of [-1.06, 1.56]) {
      const endBar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 1.50, 8).rotateZ(Math.PI / 2), pool.darkTrimMat);
      endBar.position.set(0, rackBaseY + 0.10, fz);
      group.add(endBar);
    }
    for (let i = -3; i <= 3; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.024, 2.55), pool.woodMat);
      slat.position.set(i * 0.19, rackBaseY + 0.01, 0.25);
      group.add(slat);
    }
    // Retro surfboard strapped cleanly to rack
    const surfShape = new THREE.Shape();
    surfShape.moveTo(0, -1.35);
    surfShape.quadraticCurveTo(0.28, -0.75, 0.29, 0.05);
    surfShape.quadraticCurveTo(0.26, 0.92, 0, 1.48);
    surfShape.quadraticCurveTo(-0.26, 0.92, -0.29, 0.05);
    surfShape.quadraticCurveTo(-0.28, -0.75, 0, -1.35);
    const surfGeo = new THREE.ExtrudeGeometry(surfShape, {
      depth: 0.05,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.016,
      bevelSegments: 2,
    });
    surfGeo.rotateX(-Math.PI / 2);
    const surf = new THREE.Mesh(surfGeo, pool.surfMat);
    surf.position.set(-0.34, rackBaseY + 0.03, 0.12);
    surf.castShadow = true;
    group.add(surf);
    // Strapped vintage travel duffel / crate
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.30, 0.88), pool.woodMat);
    crate.position.set(0.32, rackBaseY + 0.16, 0.65);
    crate.castShadow = true;
    group.add(crate);
    const duffel = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.44, 6, 12).rotateX(Math.PI / 2), pool.tarpMat);
    duffel.position.set(0.32, rackBaseY + 0.18, -0.30);
    duffel.castShadow = true;
    group.add(duffel);
    for (const sz of [-0.30, 0.65]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.025, 0.05), pool.darkTrimMat);
      strap.position.set(0, rackBaseY + 0.32, sz);
      group.add(strap);
    }

    // Chrome wrap-around bumpers + rubber overriders
    for (const bz of [-2.33, 2.31]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.17, 0.17), pool.chromeMat);
      b.position.set(0, 0.39, bz);
      b.castShadow = true;
      group.add(b);
      for (const s of [-1, 1]) {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.20, 0.20), pool.rubberTrimMat);
        cap.position.set(s * 0.96, 0.39, bz);
        group.add(cap);
      }
    }

    // Round chrome headlights, amber turn blinkers & rear taillights
    for (const s of [-1, 1]) {
      addHeadlight(group, s * 0.68, 0.80, -2.31, true, 0.28, 0.28, pool);
      const blinker = new THREE.Mesh(new THREE.CircleGeometry(0.058, 12), pool.amberMat);
      blinker.rotation.y = Math.PI;
      blinker.position.set(s * 0.68, 1.06, -2.30);
      group.add(blinker);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.36, 0.05), pool.taillightMat);
      tl.position.set(s * 0.78, 0.84, 2.29);
      group.add(tl);
    }
    const ventGrille = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.20), pool.grilleSlatMat);
    ventGrille.rotation.y = Math.PI;
    ventGrille.position.set(0, 0.64, -2.31);
    group.add(ventGrille);

    addSideMirrors(group, 0.92, 1.44, -1.62, pool, pool.chromeMat);
    addDoorHandles(group, 0.96, 1.02, [-1.32, 0.12], pool);
    addLicensePlates(group, 'van', 0.42, -2.425, 0.64, 2.315, pool);
    mountWheels(0.91, -1.36, 1.38, wheelRadius, 0.24, true, pool.creamMat);

  } else if (kind === 'keiTruck') {
    // 2. White Japanese Kei Mini-Truck (flat-cab forward cabin + open cargo bed + drop-sides + crate/tarp!)
    width = 1.66;
    length = 3.82;
    height = 1.88;
    wheelRadius = 0.29;

    // Beveled flat-cab forward cabin
    const cabGeo = makeBeveledProfile(
      [
        [0.44, 0.36],
        [1.76, 0.36],
        [1.82, 0.88],
        [1.60, 1.76],
        [1.36, 1.85],
        [0.54, 1.85],
        [0.44, 1.74],
      ],
      1.56, 0.055, 0.045, 3
    );
    const cab = new THREE.Mesh(cabGeo, pool.bodyMats.keiTruck);
    cab.castShadow = true;
    group.add(cab);

    // Windshield + wipers + side door glass
    const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.40, 0.56), pool.glassMat);
    ws.rotation.y = Math.PI;
    ws.rotation.x = 0.22;
    ws.position.set(0, 1.44, -1.735);
    group.add(ws);
    for (const s of [-1, 1]) {
      const sw = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.50), pool.glassMat);
      sw.rotation.y = s * Math.PI / 2;
      sw.position.set(s * 0.788, 1.44, -1.04);
      group.add(sw);
      const wiper = new THREE.Mesh(pool.wiperGeo, pool.darkTrimMat);
      wiper.scale.x = 0.82;
      wiper.position.set(s * 0.34, 1.19, -1.80);
      group.add(wiper);
    }

    // Rear open cargo bed chassis + dark ribbed bed liner + drop-sides & tailgate
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.18, 2.28), pool.darkTrimMat);
    chassis.position.set(0, 0.46, 0.62);
    group.add(chassis);

    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.14, 2.28), pool.bedLinerMat);
    bedFloor.position.set(0, 0.62, 0.66);
    bedFloor.castShadow = true;
    group.add(bedFloor);

    // Drop-side walls + latch hinges + tailgate
    for (const s of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.38, 2.24), pool.bodyMats.keiTruck);
      wall.position.set(s * 0.78, 0.88, 0.66);
      wall.castShadow = true;
      group.add(wall);
      for (const lz of [-0.15, 0.66, 1.45]) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.32, 0.04), pool.darkTrimMat);
        rib.position.set(s * 0.79, 0.88, lz);
        group.add(rib);
      }
    }
    const tailgate = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.38, 0.065), pool.bodyMats.keiTruck);
    tailgate.position.set(0, 0.88, 1.77);
    tailgate.castShadow = true;
    group.add(tailgate);

    // Headache cab-protector steel rack
    for (const s of [-1, 1]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.72, 0.045), pool.bodyMats.keiTruck);
      bar.position.set(s * 0.74, 1.42, -0.44);
      group.add(bar);
    }
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.045, 0.045), pool.bodyMats.keiTruck);
    topBar.position.set(0, 1.78, -0.44);
    group.add(topBar);

    // Cargo: slatted wooden market crates + folded blue coastal tarp + tie-down rope
    const crate1 = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.52, 0.96), pool.woodMat);
    crate1.position.set(-0.34, 0.95, 0.32);
    crate1.castShadow = true;
    group.add(crate1);
    const crate2 = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.36, 0.72), pool.woodMat);
    crate2.position.set(0.36, 0.87, 0.28);
    crate2.castShadow = true;
    group.add(crate2);
    const tarp = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.26, 0.78), pool.tarpMat);
    tarp.position.set(0, 0.82, 1.24);
    tarp.castShadow = true;
    group.add(tarp);

    // Front bumper, grille, square headlamps, rear taillights & yellow Kei license plates
    const bumpF = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.16, 0.14), pool.darkTrimMat);
    bumpF.position.set(0, 0.42, -1.84);
    group.add(bumpF);
    const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.18), pool.grilleSlatMat);
    grille.rotation.y = Math.PI;
    grille.position.set(0, 0.72, -1.855);
    group.add(grille);

    for (const s of [-1, 1]) {
      addHeadlight(group, s * 0.58, 0.76, -1.85, false, 0.24, 0.16, pool);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 0.05), pool.taillightMat);
      tl.position.set(s * 0.58, 0.56, 1.81);
      group.add(tl);
    }

    addSideMirrors(group, 0.78, 1.38, -1.46, pool);
    addDoorHandles(group, 0.78, 1.02, [-0.82], pool);
    addLicensePlates(group, 'kei', 0.42, -1.915, 0.56, 1.818, pool);
    mountWheels(0.75, -1.10, 1.12, wheelRadius, 0.20, true);

  } else if (kind === 'coupe') {
    // 3. Yellow/Cream Retro Compact Coupe (low-slung hood, flared fenders, slanted fastback glass, black bumpers)
    width = 1.88;
    length = 4.30;
    height = 1.35;
    wheelRadius = 0.32;

    const lowerGeo = makeBeveledProfile(
      [
        [-2.08, 0.24],
        [2.04, 0.24],
        [2.10, 0.52],
        [1.92, 0.74],
        [0.98, 0.86],
        [-1.96, 0.86],
        [-2.08, 0.62],
      ],
      1.80, 0.07, 0.05, 3
    );
    const lower = new THREE.Mesh(lowerGeo, pool.bodyMats.coupe);
    lower.castShadow = true;
    lower.receiveShadow = true;
    group.add(lower);

    // Sleek slanted fastback greenhouse
    const cabinGeo = makeBeveledProfile(
      [
        [-1.58, 0.80],
        [0.98, 0.80],
        [0.24, 1.31],
        [-0.58, 1.31],
        [-1.58, 0.84],
      ],
      1.52, 0.06, 0.045, 3
    );
    const cabin = new THREE.Mesh(cabinGeo, pool.bodyMats.coupe);
    cabin.castShadow = true;
    group.add(cabin);

    // Slanted windshield & fastback rear glass
    const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.40, 0.66), pool.glassMat);
    ws.rotation.y = Math.PI;
    ws.rotation.x = 0.82;
    ws.position.set(0, 1.09, -0.62);
    group.add(ws);
    const rGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.82), pool.glassMat);
    rGlass.rotation.x = -0.98;
    rGlass.position.set(0, 1.11, 1.06);
    group.add(rGlass);
    for (const s of [-1, 1]) {
      const sw = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.34), pool.glassMat);
      sw.rotation.y = s * Math.PI / 2;
      sw.position.set(s * 0.768, 1.05, 0.08);
      group.add(sw);
    }

    // Subtle retro ducktail spoiler
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.075, 0.22), pool.darkTrimMat);
    wing.position.set(0, 0.94, 1.94);
    wing.rotation.x = 0.22;
    group.add(wing);

    // Black trim sport bumpers & front recessed grille
    for (const bz of [-2.12, 2.08]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.90, 0.16, 0.17), pool.darkTrimMat);
      b.position.set(0, 0.34, bz);
      group.add(b);
    }
    const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.17), pool.grilleMeshMat);
    grille.rotation.y = Math.PI;
    grille.position.set(0, 0.59, -2.125);
    group.add(grille);

    for (const s of [-1, 1]) {
      addHeadlight(group, s * 0.64, 0.61, -2.12, true, 0.20, 0.20, pool);
      const marker = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.07, 0.04), pool.amberMat);
      marker.position.set(s * 0.78, 0.44, -2.14);
      group.add(marker);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.05), pool.taillightMat);
      tl.position.set(s * 0.56, 0.64, 2.09);
      group.add(tl);
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.22, 10).rotateX(Math.PI / 2), pool.chromeMat);
      pipe.position.set(s * 0.52, 0.22, 2.12);
      group.add(pipe);
    }

    addSideMirrors(group, 0.88, 0.96, -0.52, pool, pool.darkTrimMat);
    addDoorHandles(group, 0.90, 0.78, [0.16], pool);
    addLicensePlates(group, 'coupe', 0.35, -2.215, 0.46, 2.15, pool);
    mountWheels(0.84, -1.26, 1.24, wheelRadius, 0.24, false, pool.darkTrimMat);

  } else if (kind === 'suv') {
    // 4. Dark Retro Coastal SUV / Wagon (rugged roof rails, spare tire, wide wheel fenders, front brush guard)
    width = 2.04;
    length = 4.62;
    height = 2.02;
    wheelRadius = 0.39;

    const lowerGeo = makeBeveledProfile(
      [
        [-2.14, 0.38],
        [2.08, 0.38],
        [2.16, 0.72],
        [2.04, 1.06],
        [1.06, 1.12],
        [-2.08, 1.12],
      ],
      1.92, 0.075, 0.05, 3
    );
    const lower = new THREE.Mesh(lowerGeo, pool.bodyMats.suv);
    lower.castShadow = true;
    lower.receiveShadow = true;
    group.add(lower);

    const cabinGeo = makeBeveledProfile(
      [
        [-2.02, 1.08],
        [1.04, 1.08],
        [0.58, 1.84],
        [-1.82, 1.86],
        [-2.02, 1.72],
      ],
      1.78, 0.07, 0.05, 3
    );
    const cabin = new THREE.Mesh(cabinGeo, pool.bodyMats.suv);
    cabin.castShadow = true;
    group.add(cabin);

    // Tall upright coastal SUV windshield, rear hatch glass & side windows
    const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 0.68), pool.glassMat);
    ws.rotation.y = Math.PI;
    ws.rotation.x = 0.42;
    ws.position.set(0, 1.48, -0.84);
    group.add(ws);
    const rg = new THREE.Mesh(new THREE.PlaneGeometry(1.56, 0.62), pool.glassMat);
    rg.rotation.x = -0.18;
    rg.position.set(0, 1.49, 2.02);
    group.add(rg);
    for (const s of [-1, 1]) {
      for (const [wz, ww] of [[-0.24, 0.90], [0.78, 0.92], [1.62, 0.62]]) {
        const sw = new THREE.Mesh(new THREE.PlaneGeometry(ww, 0.56), pool.glassMat);
        sw.rotation.y = s * Math.PI / 2;
        sw.position.set(s * 0.898, 1.48, wz);
        group.add(sw);
      }
      // Roof rails + crossbars
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 2.42, 8).rotateX(Math.PI / 2), pool.darkTrimMat);
      rail.position.set(s * 0.72, 1.98, 0.64);
      group.add(rail);
      for (const pz of [-0.42, 0.64, 1.70]) {
        const foot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.08), pool.darkTrimMat);
        foot.position.set(s * 0.72, 1.92, pz);
        group.add(foot);
      }
    }
    for (const cz of [-0.15, 1.38]) {
      const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.46, 8).rotateZ(Math.PI / 2), pool.chromeMat);
      cross.position.set(0, 1.99, cz);
      group.add(cross);
    }

    // Rugged rear-mounted spare tire silhouette on tailgate
    const spare = createWheelAssembly(0.36, 0.24, pool, false);
    spare.rotation.y = Math.PI / 2;
    spare.position.set(0.08, 1.06, 2.18);
    group.add(spare);

    // Front brush/bumper guard + twin yellow fog lamps
    const bumpF = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.20, 0.20), pool.darkTrimMat);
    bumpF.position.set(0, 0.48, -2.18);
    group.add(bumpF);
    const bumpB = bumpF.clone();
    bumpB.position.z = 2.14;
    group.add(bumpB);
    const bullTop = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.06, 8).rotateZ(Math.PI / 2), pool.darkTrimMat);
    bullTop.position.set(0, 1.04, -2.28);
    group.add(bullTop);
    for (const s of [-1, 1]) {
      const upright = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.56, 8), pool.darkTrimMat);
      upright.position.set(s * 0.48, 0.76, -2.28);
      group.add(upright);
      const fog = new THREE.Mesh(new THREE.CircleGeometry(0.095, 14), pool.amberMat);
      fog.rotation.y = Math.PI;
      fog.position.set(s * 0.24, 0.78, -2.31);
      group.add(fog);
    }

    const grille = new THREE.Mesh(new THREE.PlaneGeometry(1.04, 0.30), pool.grilleSlatMat);
    grille.rotation.y = Math.PI;
    grille.position.set(0, 0.84, -2.195);
    group.add(grille);

    for (const s of [-1, 1]) {
      addHeadlight(group, s * 0.72, 0.86, -2.19, false, 0.28, 0.20, pool);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.38, 0.05), pool.taillightMat);
      tl.position.set(s * 0.86, 0.88, 2.11);
      group.add(tl);
    }

    addSideMirrors(group, 0.94, 1.24, -0.78, pool);
    addDoorHandles(group, 0.96, 1.02, [-0.14, 0.92], pool);
    addLicensePlates(group, 'suv', 0.48, -2.29, 0.64, 2.25, pool);
    mountWheels(0.92, -1.36, 1.38, wheelRadius, 0.28, false, pool.darkTrimMat);

  } else {
    // 5. White Boxy 90s Japanese Sedan (sloped hood, recessed grille, stepped trunk, chrome window trim)
    width = 1.90;
    length = 4.52;
    height = 1.48;
    wheelRadius = 0.33;

    const lowerGeo = makeBeveledProfile(
      [
        [-2.14, 0.26],
        [2.12, 0.26],
        [2.20, 0.56],
        [2.12, 0.84],
        [1.04, 0.94],
        [-1.34, 0.94],
        [-2.08, 0.90],
        [-2.18, 0.64],
      ],
      1.80, 0.07, 0.05, 3
    );
    const lower = new THREE.Mesh(lowerGeo, pool.bodyMats.sedan);
    lower.castShadow = true;
    lower.receiveShadow = true;
    group.add(lower);

    const cabinGeo = makeBeveledProfile(
      [
        [-1.30, 0.88],
        [1.00, 0.88],
        [0.44, 1.43],
        [-0.74, 1.43],
        [-1.30, 0.92],
      ],
      1.60, 0.06, 0.045, 3
    );
    const cabin = new THREE.Mesh(cabinGeo, pool.bodyMats.sedan);
    cabin.castShadow = true;
    group.add(cabin);

    // Wraparound tinted glass with chrome upper trim & dark B-pillars
    const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.48, 0.60), pool.glassMat);
    ws.rotation.y = Math.PI;
    ws.rotation.x = 0.68;
    ws.position.set(0, 1.18, -0.76);
    group.add(ws);
    const rg = new THREE.Mesh(new THREE.PlaneGeometry(1.44, 0.58), pool.glassMat);
    rg.rotation.x = -0.72;
    rg.position.set(0, 1.18, 1.02);
    group.add(rg);
    for (const s of [-1, 1]) {
      const sw = new THREE.Mesh(new THREE.PlaneGeometry(1.88, 0.42), pool.glassMat);
      sw.rotation.y = s * Math.PI / 2;
      sw.position.set(s * 0.808, 1.16, 0.12);
      group.add(sw);
      // Chrome upper window rain-gutter trim
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.026, 1.94), pool.chromeMat);
      trim.position.set(s * 0.812, 1.38, 0.12);
      group.add(trim);
      // Crisp B-pillar divider
      const bPil = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.43, 0.075), pool.darkTrimMat);
      bPil.position.set(s * 0.812, 1.16, 0.14);
      group.add(bPil);
    }

    // Recessed dark slatted grille with chrome surround + chrome/black bumpers
    const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.90, 0.22), pool.grilleSlatMat);
    grille.rotation.y = Math.PI;
    grille.position.set(0, 0.70, -2.215);
    group.add(grille);
    const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.26, 0.04), pool.chromeMat);
    grilleFrame.position.set(0, 0.70, -2.195);
    group.add(grilleFrame);

    for (const bz of [-2.22, 2.18]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.17, 0.18), pool.darkTrimMat);
      b.position.set(0, 0.37, bz);
      group.add(b);
      const c = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.045, 0.19), pool.chromeMat);
      c.position.set(0, 0.43, bz);
      group.add(c);
    }

    // Rectangular fluted headlamps, corner amber lights & wide ruby rear taillight bar
    for (const s of [-1, 1]) {
      addHeadlight(group, s * 0.64, 0.70, -2.21, false, 0.32, 0.16, pool);
      const corner = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.15, 0.06), pool.amberMat);
      corner.position.set(s * 0.86, 0.70, -2.19);
      group.add(corner);
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.22, 10).rotateX(Math.PI / 2), pool.chromeMat);
      pipe.position.set(s * 0.56, 0.23, 2.22);
      group.add(pipe);
    }
    const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.18, 0.055), pool.taillightMat);
    tailBar.position.set(0, 0.72, 2.17);
    group.add(tailBar);

    addSideMirrors(group, 0.88, 1.00, -0.58, pool, pool.bodyMats.sedan);
    addDoorHandles(group, 0.90, 0.80, [-0.14, 0.84], pool);
    addLicensePlates(group, 'sedan', 0.38, -2.315, 0.50, 2.215, pool);
    mountWheels(0.86, -1.32, 1.32, wheelRadius, 0.23, false);
  }

  return { group, wheels, wheelRadius, width, length, height };
}

// Grand vermilion-red Japanese Torii Gate spanning the entire coastal road finish line
export function createToriiGate(roadWidth: number, palette: TrackPalette): THREE.Group {
  const group = new THREE.Group();
  const vermilion = new THREE.MeshStandardMaterial({
    color: palette.toriiColor,
    roughness: 0.38,
    metalness: 0.06,
  });
  const blackCap = new THREE.MeshStandardMaterial({
    color: 0x1d2028,
    roughness: 0.32,
    metalness: 0.25,
  });
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x5c646e,
    roughness: 0.88,
    metalness: 0.0,
  });
  const plaqueMat = new THREE.MeshStandardMaterial({
    map: createToriiPlaqueTexture(),
    roughness: 0.35,
    metalness: 0.2,
  });

  const halfSpan = roadWidth * 0.5 + 1.05;
  const pillarH = 9.4;

  // Pillars + black stone pedestals
  for (const s of [-1, 1]) {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.72, 1.35, 12), stoneMat);
    base.position.set(s * halfSpan, 0.65, 0);
    base.castShadow = true;
    group.add(base);

    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.46, pillarH, 14), vermilion);
    pillar.position.set(s * (halfSpan - 0.14), pillarH * 0.5 + 0.55, 0);
    pillar.rotation.z = s * 0.032; // subtle authentic inward batter lean
    pillar.castShadow = true;
    group.add(pillar);
  }

  // Lower crossbeam (nuki)
  const nuki = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 2.8, 0.58, 0.44), vermilion);
  nuki.position.set(0, 7.65, 0);
  nuki.castShadow = true;
  group.add(nuki);

  // Upper lintel (kasagi) with graceful upward curving eaves
  const kasagiCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-(halfSpan + 2.65), 10.25, 0),
    new THREE.Vector3(-(halfSpan * 0.55), 9.65, 0),
    new THREE.Vector3(0, 9.52, 0),
    new THREE.Vector3(halfSpan * 0.55, 9.65, 0),
    new THREE.Vector3(halfSpan + 2.65, 10.25, 0),
  ]);
  const kasagi = new THREE.Mesh(
    new THREE.TubeGeometry(kasagiCurve, 24, 0.44, 10, false),
    vermilion
  );
  kasagi.scale.set(1, 0.72, 1.28);
  kasagi.castShadow = true;
  group.add(kasagi);

  // Glossy black roof cap along top of kasagi
  const cap = new THREE.Mesh(
    new THREE.TubeGeometry(kasagiCurve, 24, 0.46, 10, false),
    blackCap
  );
  cap.scale.set(1.01, 0.34, 1.44);
  cap.position.y = 0.34;
  group.add(cap);

  // Central tablet plaque (海風)
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.65, 0.2), plaqueMat);
  plaque.position.set(0, 8.58, 0);
  group.add(plaque);

  return group;
}

// Create traffic cone & barrier reusable factories
export function createConeMesh(): THREE.Group {
  const g = new THREE.Group();
  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xff5e1a, roughness: 0.42, metalness: 0.05 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8f9fc, roughness: 0.35, metalness: 0.05 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.46), orangeMat);
  base.position.y = 0.03;
  g.add(base);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.68, 12), orangeMat);
  cone.position.y = 0.38;
  cone.castShadow = true;
  g.add(cone);
  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.125, 0.16, 12), whiteMat);
  stripe.position.y = 0.44;
  g.add(stripe);
  return g;
}

export function createBarrierMesh(barrierTex: THREE.CanvasTexture): THREE.Group {
  const g = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0xd9dce2, roughness: 0.5, metalness: 0.4 });
  const boardMat = new THREE.MeshStandardMaterial({ map: barrierTex, roughness: 0.45, metalness: 0.05 });

  for (const s of [-0.92, 0.92]) {
    const legF = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.02, 0.08), frameMat);
    legF.position.set(s, 0.48, -0.18);
    legF.rotation.x = 0.24;
    legF.castShadow = true;
    g.add(legF);
    const legB = legF.clone();
    legB.position.z = 0.18;
    legB.rotation.x = -0.24;
    g.add(legB);
  }
  const board = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.46, 0.11), boardMat);
  board.position.y = 0.72;
  board.castShadow = true;
  g.add(board);
  return g;
}

// Zero-dependency BufferGeometry merger for crisp InstancedMesh prototypes
function mergeGeometriesSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;
  const prepared = geos.map((raw) => {
    const g = raw.index ? raw : raw;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const norm = g.getAttribute('normal') as THREE.BufferAttribute;
    const uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    const idx = g.getIndex();
    totalVerts += pos.count;
    totalIdx += idx ? idx.count : pos.count;
    return { pos, norm, uv, idx };
  });

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIdx);

  let vOffset = 0;
  let iOffset = 0;
  for (const p of prepared) {
    const count = p.pos.count;
    for (let i = 0; i < count; i++) {
      const vi = (vOffset + i) * 3;
      positions[vi] = p.pos.getX(i);
      positions[vi + 1] = p.pos.getY(i);
      positions[vi + 2] = p.pos.getZ(i);

      normals[vi] = p.norm.getX(i);
      normals[vi + 1] = p.norm.getY(i);
      normals[vi + 2] = p.norm.getZ(i);

      const ui = (vOffset + i) * 2;
      if (p.uv) {
        uvs[ui] = p.uv.getX(i);
        uvs[ui + 1] = p.uv.getY(i);
      } else {
        uvs[ui] = 0.5;
        uvs[ui + 1] = 0.5;
      }
    }

    if (p.idx) {
      for (let i = 0; i < p.idx.count; i++) {
        indices[iOffset + i] = p.idx.getX(i) + vOffset;
      }
      iOffset += p.idx.count;
    } else {
      for (let i = 0; i < count; i++) {
        indices[iOffset + i] = vOffset + i;
      }
      iOffset += count;
    }
    vOffset += count;
  }

  for (const g of geos) g.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

// Build a gracefully tapered curved tube (trunk / bough) with smooth bark UVs
function buildTaperedBranch(
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  tubularSegs: number,
  radialSegs: number
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, tubularSegs, 1, radialSegs, false);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const center = new THREE.Vector3();
  const v = new THREE.Vector3();

  for (let t = 0; t <= tubularSegs; t++) {
    const frac = t / tubularSegs;
    curve.getPointAt(frac, center);
    const radius = rStart * Math.pow(Math.max(0.05, rEnd / Math.max(rStart, 0.01)), frac);
    for (let r = 0; r <= radialSegs; r++) {
      const idx = t * (radialSegs + 1) + r;
      v.fromBufferAttribute(pos, idx).sub(center).multiplyScalar(radius).add(center);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

// Build an arched, gently domed organic leaf-frond cluster pad (zero flat square billboards or bare spheres!)
function buildArchedFrondPad(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  domeHeight: number,
  yaw: number,
  tiltX: number,
  tiltZ: number
): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const makeCap = (sx: number, sz: number, rotY: number, pitch: number, yOff: number, curveAmt: number) => {
    const p = new THREE.PlaneGeometry(radius * sx, radius * sz, 3, 3);
    const pos = p.getAttribute('position') as THREE.BufferAttribute;
    const norm = p.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const distSq = (px * px + py * py) / Math.max(0.01, radius * radius * 0.52);
      pos.setZ(i, domeHeight * (1 - distSq * curveAmt));
    }
    p.rotateX(-Math.PI / 2 + pitch);
    p.rotateY(rotY);
    p.rotateX(tiltX);
    p.rotateZ(tiltZ);
    p.translate(cx, cy + yOff, cz);
    p.computeVertexNormals();
    // Softly blend vertex normals upward away from tree core for lush painterly anime canopy shading
    const dir = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      dir.set(pos.getX(i) - cx, Math.max(0.4, pos.getY(i) - (cy - domeHeight * 1.15)), pos.getZ(i) - cz);
      if (dir.lengthSq() > 1e-6) dir.normalize();
      norm.setXYZ(
        i,
        norm.getX(i) * 0.35 + dir.x * 0.65,
        norm.getY(i) * 0.35 + dir.y * 0.65,
        norm.getZ(i) * 0.35 + dir.z * 0.65
      );
    }
    norm.needsUpdate = true;
    return p;
  };

  // Horizontal overlapping saucer dome + angled skirt cap + two crossed pitched frond sheets
  parts.push(makeCap(2.25, 2.08, yaw, 0.06, 0.14, 0.58));
  parts.push(makeCap(1.92, 1.88, yaw + 1.05, -0.14, -0.18, 0.42));
  parts.push(makeCap(2.1, 1.38, yaw + 0.42, 0.92, -0.05, 0.25));
  parts.push(makeCap(1.95, 1.32, yaw + 2.02, -0.88, -0.08, 0.25));
  return parts;
}

export interface TreePrototype {
  woodGeo: THREE.BufferGeometry;
  canopyGeo: THREE.BufferGeometry;
}

// Generate 4 distinct organic Japanese coastal black-pine & mountain cedar prototypes
// Each tree has curved tapered trunk, forked boughs, and 10–14 layered scalloped leaf-pad clusters!
export function buildCoastalPinePrototypes(): TreePrototype[] {
  const specs = [
    { h: 8.6, leanX: 0.95, leanZ: 0.28, rBase: 0.34, tiers: 4, spread: 3.1, seed: 1.1 },
    { h: 10.2, leanX: -0.62, leanZ: 0.55, rBase: 0.38, tiers: 5, spread: 2.65, seed: 3.4 }, // tall cedar
    { h: 7.4, leanX: 1.25, leanZ: -0.45, rBase: 0.32, tiers: 4, spread: 3.45, seed: 6.2 }, // windswept coastal pine
    { h: 9.2, leanX: -0.85, leanZ: -0.32, rBase: 0.35, tiers: 4, spread: 2.95, seed: 9.7 },
  ];

  return specs.map((sp) => {
    const woodParts: THREE.BufferGeometry[] = [];
    const leafParts: THREE.BufferGeometry[] = [];

    let s = Math.floor(sp.seed * 997);
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    // Main curved tapering trunk
    const trunkPts = [
      new THREE.Vector3(0, -0.25, 0),
      new THREE.Vector3(sp.leanX * 0.22, sp.h * 0.28, sp.leanZ * 0.18),
      new THREE.Vector3(sp.leanX * 0.62, sp.h * 0.58, sp.leanZ * 0.54),
      new THREE.Vector3(sp.leanX * 0.92, sp.h * 0.86, sp.leanZ * 0.84),
    ];
    woodParts.push(buildTaperedBranch(trunkPts, sp.rBase, 0.08, 9, 7));
    const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);

    // Tiered forked horizontal/ascending coastal pine boughs + asymmetric canopy pads
    let padCount = 0;
    for (let t = 0; t < sp.tiers; t++) {
      const frac = 0.42 + (t / Math.max(1, sp.tiers - 1)) * 0.44;
      const origin = trunkCurve.getPointAt(Math.min(0.96, frac));
      const boughsInTier = t === sp.tiers - 1 ? 2 : 3;
      const tierScale = 1.0 - (t / sp.tiers) * 0.46;

      for (let b = 0; b < boughsInTier; b++) {
        const ang = sp.seed + t * 1.48 + (b / boughsInTier) * Math.PI * 2 + (rand() - 0.5) * 0.55;
        const reach = sp.spread * tierScale * (0.78 + rand() * 0.36);
        const lift = 0.22 + (t / sp.tiers) * 0.55 + (rand() - 0.35) * 0.35;
        const mid = new THREE.Vector3(
          origin.x + Math.cos(ang) * reach * 0.54,
          origin.y + lift * 0.32,
          origin.z + Math.sin(ang) * reach * 0.54
        );
        const tip = new THREE.Vector3(
          origin.x + Math.cos(ang) * reach,
          origin.y + lift,
          origin.z + Math.sin(ang) * reach
        );
        woodParts.push(
          buildTaperedBranch([origin.clone(), mid, tip], sp.rBase * 0.34 * tierScale + 0.04, 0.03, 5, 5)
        );

        // Cluster organic arched frond pad right at tip of forked bough
        const padRad = (1.18 + rand() * 0.38) * (0.76 + tierScale * 0.52);
        const padH = 0.42 + rand() * 0.22;
        leafParts.push(
          ...buildArchedFrondPad(
            tip.x,
            tip.y + 0.14,
            tip.z,
            padRad,
            padH,
            ang,
            (rand() - 0.5) * 0.18,
            (rand() - 0.5) * 0.18
          )
        );
        padCount++;
      }
    }

    // Lush crown cap at very top of trunk
    const apex = trunkCurve.getPointAt(0.98);
    leafParts.push(
      ...buildArchedFrondPad(apex.x, apex.y + 0.35, apex.z, 1.38, 0.56, sp.seed, 0, 0)
    );
    if (padCount < 10) {
      const upper = trunkCurve.getPointAt(0.84);
      leafParts.push(
        ...buildArchedFrondPad(upper.x + 0.35, upper.y + 0.25, upper.z - 0.25, 1.22, 0.45, sp.seed + 1.2, 0.08, -0.06)
      );
    }

    return {
      woodGeo: mergeGeometriesSimple(woodParts),
      canopyGeo: mergeGeometriesSimple(leafParts),
    };
  });
}

// Organic low broadleaf shrub / embankment bush built from crossed curved frond sprays
export function buildHillsideShrubGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(...buildArchedFrondPad(0, 0.48, 0, 0.88, 0.38, 0.2, 0.06, -0.05));
  parts.push(...buildArchedFrondPad(0.55, 0.36, 0.22, 0.66, 0.28, 1.4, -0.08, 0.12));
  parts.push(...buildArchedFrondPad(-0.48, 0.34, -0.26, 0.72, 0.32, 2.7, 0.1, 0.08));
  return mergeGeometriesSimple(parts);
}

// Multi-ridge sweeping coastal mountain silhouette ribbon (sharp jagged crests + rolling forested shoulders)
export function buildMountainRangeGeometry(opts: {
  radius: number;
  arcStart: number;
  arcEnd: number;
  centerX: number;
  centerZ: number;
  baseY: number;
  maxHeight: number;
  depth: number;
  seed: number;
  segs?: number;
}): THREE.BufferGeometry {
  const segs = opts.segs ?? 96;
  const rows = 8; // slope profile from ocean foot -> jagged crest -> back shoulder
  const pos = new Float32Array((segs + 1) * rows * 3);
  const idx: number[] = [];

  const ridgeNoise = (x: number, seed: number) => {
    const n1 = 1 - Math.abs(Math.sin(x * 1.15 + seed));
    const n2 = 1 - Math.abs(Math.sin(x * 2.72 + seed * 1.7 + 0.8));
    const n3 = Math.sin(x * 5.8 + seed * 2.9) * 0.5 + 0.5;
    const n4 = 1 - Math.abs(Math.sin(x * 11.3 - seed * 0.9));
    return n1 * n1 * 0.46 + n2 * 0.28 + n3 * 0.16 + n4 * 0.10;
  };

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const ang = opts.arcStart + (opts.arcEnd - opts.arcStart) * u;
    const endFade = Math.sin(u * Math.PI); // taper smoothly at ends into ocean mist
    const hPeak =
      opts.maxHeight *
      (0.32 + 0.68 * ridgeNoise(u * 5.8, opts.seed)) *
      Math.pow(Math.max(0.01, endFade), 0.55);

    const dirX = Math.cos(ang);
    const dirZ = Math.sin(ang);

    for (let r = 0; r < rows; r++) {
      const v = r / (rows - 1); // 0 = near water foot, 0.52 = crest, 1 = back foot
      const rad = opts.radius + (v - 0.5) * opts.depth;
      const distFromCrest = Math.abs(v - 0.46) / 0.54;
      // Slightly concave alpine slope + forested lower shoulders
      let y = opts.baseY + hPeak * Math.pow(Math.max(0, 1 - distFromCrest), 1.48);
      if (r === 0 || r === rows - 1) y = opts.baseY - 6;
      else y += Math.sin(u * 23 + r * 1.9 + opts.seed) * 4.5 * endFade;

      const k = (i * rows + r) * 3;
      pos[k] = opts.centerX + dirX * rad;
      pos[k + 1] = y;
      pos[k + 2] = opts.centerZ + dirZ * rad;
    }

    if (i < segs) {
      for (let r = 0; r < rows - 1; r++) {
        const a0 = i * rows + r;
        const a1 = a0 + 1;
        const b0 = a0 + rows;
        const b1 = b0 + 1;
        idx.push(a0, b0, a1, a1, b0, b1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Authentic corrugated W-beam Japanese coastal guardrail extruded along the road spline curve
export function buildCorrugatedGuardrailGeometry(railPoints: THREE.Vector3[], tubularSegs = 240): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(railPoints);
  // W-beam cross-section profile (height ~0.34m, crisp corrugated waves catching sunlight)
  const profile: Array<[number, number]> = [
    [-0.04, 0.17],
    [0.055, 0.11],
    [-0.025, 0.0],
    [0.055, -0.11],
    [-0.04, -0.17],
  ];
  const cols = profile.length;
  const pos = new Float32Array((tubularSegs + 1) * cols * 3);
  const idx: number[] = [];

  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const out = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    curve.getTangentAt(t, tan).normalize();
    out.crossVectors(tan, up).normalize(); // faces inward/outward cleanly

    for (let c = 0; c < cols; c++) {
      const [ox, oy] = profile[c];
      const k = (i * cols + c) * 3;
      pos[k] = pt.x - out.x * ox; // outward wave faces the road for crisp specular highlight!
      pos[k + 1] = pt.y + oy;
      pos[k + 2] = pt.z - out.z * ox;
    }

    if (i < tubularSegs) {
      for (let c = 0; c < cols - 1; c++) {
        const a0 = i * cols + c;
        const a1 = a0 + 1;
        const b0 = a0 + cols;
        const b1 = b0 + 1;
        idx.push(a0, a1, b0, a1, b1, b0);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export { createBarrierTexture };
