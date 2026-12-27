import * as THREE from 'three';
import type { MinimapPoint, TrackId } from './types';

export interface RoadSample {
  s: number;
  t: number;
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number; // signed: >0 bends right, <0 bends left
  slope: number;     // vertical drop ratio (positive = downhill)
  bankAngle: number; // visual roll target in radians
}

export interface HazardDef {
  id: number;
  s: number;
  lateral: number; // meters from road center
  type: 'coneRow' | 'barrier';
  count: number;
  width: number;
  length: number;
  cleared: boolean;
  hit: boolean;
}

export interface HintZone {
  s: number;
  triggered: boolean;
  text: string;
}

export interface TrackData {
  id: TrackId;
  roadWidth: number;
  totalLength: number;
  finishS: number;
  curve: THREE.CatmullRomCurve3;
  samples: RoadSample[];
  sampleCount: number;
  puddleMaskData: Uint8Array;
  puddleMaskTex: THREE.DataTexture;
  puddleTexWidth: number;
  puddleTexHeight: number;
  hazards: HazardDef[];
  hintZones: HintZone[];
  minimapPoints: MinimapPoint[];
  getFrameAtS: (s: number, outPos?: THREE.Vector3, outTan?: THREE.Vector3, outRight?: THREE.Vector3) => RoadSample;
  getCurvatureAtS: (s: number) => number;
  getSlopeAtS: (s: number) => number;
  getPuddleWetness: (s: number, lateral: number) => number;
  projectToMinimap: (s: number) => MinimapPoint;
}

// Deterministic pseudo-random helper
function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x: number, y: number): number {
  let v = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += amp * smoothNoise(x * freq, y * freq);
    freq *= 2.04;
    amp *= 0.48;
  }
  return v;
}

export function buildTrack(id: TrackId): TrackData {
  const roadWidth = 10.8;
  const controlPoints: THREE.Vector3[] = [];
  const segments = 38;
  const extraSegments = 11; // ~440m of scenic highway extending beyond the Torii finish line
  const stepZ = 40;

  let curX = 0;
  let curY = id === 'coastal' ? 96 : 112;
  let curZ = 0;
  let heading = 0; // radians, 0 = -Z, positive = turn right (+X)

  // Craft exhilarating sweeping coastal curves that always keep the ocean generally on the right
  for (let i = 0; i <= segments; i++) {
    controlPoints.push(new THREE.Vector3(curX, curY, curZ));
    const u = i / segments;

    let turnRate = 0;
    if (id === 'coastal') {
      // Sweeping S-curves inspired by Enoshima / Shonan coastal roads
      if (i < 3) turnRate = 0.04;
      else if (u < 0.20) turnRate = 0.14;
      else if (u < 0.34) turnRate = -0.22;
      else if (u < 0.47) turnRate = 0.21;
      else if (u < 0.60) turnRate = -0.18;
      else if (u < 0.72) turnRate = 0.15;
      else if (u < 0.86) turnRate = -0.14;
      else turnRate = 0.05; // straight oceanfront approach to the Torii gate
    } else {
      // Sunset Cliff Pass: slightly punchier cliffside switchbacks
      if (i < 2) turnRate = 0.02;
      else if (u < 0.16) turnRate = -0.20;
      else if (u < 0.31) turnRate = 0.27;
      else if (u < 0.44) turnRate = -0.26;
      else if (u < 0.58) turnRate = 0.24;
      else if (u < 0.74) turnRate = -0.22;
      else if (u < 0.88) turnRate = 0.18;
      else turnRate = 0.02;
    }

    heading += turnRate;
    // Clamp heading gently so ocean stays on the right side vista
    heading = THREE.MathUtils.clamp(heading, -0.58, 0.58);

    const drop = id === 'coastal'
      ? 2.1 + Math.sin(u * Math.PI * 3.0) * 0.65 + (u > 0.85 ? -0.9 : 0)
      : 2.5 + Math.cos(u * Math.PI * 4.0) * 0.85 + (u > 0.86 ? -1.1 : 0);

    curX += Math.sin(heading) * stepZ;
    curZ -= Math.cos(heading) * stepZ;
    curY = Math.max(8.5, curY - Math.max(0.75, drop));
  }

  // Record exact original finish control point before appending post-finish road continuation
  const raceEndPt = controlPoints[segments].clone();

  // Scenic coastal highway continuing far beyond the Torii finish line (game still ends at finishS)
  for (let j = 1; j <= extraSegments; j++) {
    const extU = j / extraSegments;
    const extTurn =
      id === 'coastal'
        ? Math.sin(extU * Math.PI * 1.35) * 0.055
        : -Math.sin(extU * Math.PI * 1.25) * 0.065;
    heading = THREE.MathUtils.clamp(heading + extTurn, -0.45, 0.45);
    curX += Math.sin(heading) * stepZ;
    curZ -= Math.cos(heading) * stepZ;
    curY = Math.max(8.0, curY - 0.15);
    controlPoints.push(new THREE.Vector3(curX, curY, curZ));
  }

  const curve = new THREE.CatmullRomCurve3(controlPoints, false, 'centripetal', 0.5);
  const totalLength = curve.getLength();
  const sampleCount = 928;
  const samples: RoadSample[] = [];
  const worldUp = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i <= sampleCount; i++) {
    const t = i / sampleCount;
    const pos = curve.getPointAt(t);
    const rawTan = curve.getTangentAt(t);
    const tangent = rawTan.lengthSq() > 1e-6 ? rawTan.normalize() : new THREE.Vector3(0, 0, -1);
    const rawRight = new THREE.Vector3().crossVectors(tangent, worldUp);
    const right = rawRight.lengthSq() > 1e-6 ? rawRight.normalize() : new THREE.Vector3(1, 0, 0);
    const rawUp = new THREE.Vector3().crossVectors(right, tangent);
    const up = rawUp.lengthSq() > 1e-6 ? rawUp.normalize() : new THREE.Vector3(0, 1, 0);
    samples.push({
      s: t * totalLength,
      t,
      pos,
      tangent,
      right,
      up,
      curvature: 0,
      slope: Math.max(0, -tangent.y),
      bankAngle: 0,
    });
  }

  // Locate exact arc-length finishS corresponding to the original Torii finish line (6m before original end)
  let bestIdx = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i <= sampleCount; i++) {
    const dSq = samples[i].pos.distanceToSquared(raceEndPt);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  const finishS = Math.max(100, samples[bestIdx].s - 6);

  // Compute signed curvature across a wider window for smooth camera roll & chevron signs
  const win = 5;
  for (let i = 0; i <= sampleCount; i++) {
    const a = samples[Math.max(0, i - win)];
    const b = samples[Math.min(sampleCount, i + win)];
    const ds = Math.max(0.001, b.s - a.s);
    const dTan = new THREE.Vector3().subVectors(b.tangent, a.tangent);
    const signed = dTan.dot(samples[i].right) / ds;
    samples[i].curvature = signed;
    samples[i].bankAngle = THREE.MathUtils.clamp(signed * 5.2, -0.26, 0.26);
  }

  // Bake non-circular domain-warped longitudinal rain-sheet puddle mask (128x1024)
  // Stretched ~5.5x longer along road V than across road U; synced identically with gameplay splash physics!
  const puddleTexWidth = 128;   // lateral U
  const puddleTexHeight = 1280; // longitudinal V (scaled for extended post-finish road)
  const puddleMaskData = new Uint8Array(puddleTexWidth * puddleTexHeight * 4);

  const seed = id === 'coastal' ? 1.3 : 19.7;
  const longCycles = totalLength / 22.0; // ~22m lengthwise feature vs ~3.8m width (~5.7x elongation!)
  const floodCycles = totalLength / 138.0; // periodic wide glass-mirror sheets spanning the yellow line

  for (let iy = 0; iy < puddleTexHeight; iy++) {
    const v = iy / (puddleTexHeight - 1);
    const s = v * totalLength;
    const curv = samples[Math.min(sampleCount - 1, Math.floor(v * sampleCount))].curvature;

    for (let ix = 0; ix < puddleTexWidth; ix++) {
      const u = ix / (puddleTexWidth - 1);
      const lat = (u - 0.5) * roadWidth;

      // Smooth worn tire-track lanes (two sleek tracks per lane)
      const trackLeft = Math.exp(-Math.pow((lat + 2.65) / 0.78, 2)) + Math.exp(-Math.pow((lat + 1.15) / 0.74, 2));
      const trackRight = Math.exp(-Math.pow((lat - 1.15) / 0.74, 2)) + Math.exp(-Math.pow((lat - 2.65) / 0.78, 2));
      const tireWear = Math.min(1, (trackLeft + trackRight) * 0.85);

      // Inside-bend natural rainwater pooling (curves > 0 bend right -> pool on +lat side)
      const insideSide = curv > 0 ? lat : curv < 0 ? -lat : 0;
      const bendPool = THREE.MathUtils.clamp(
        Math.abs(curv) * 145.0 * THREE.MathUtils.smoothstep(insideSide, -0.8, 3.6),
        0,
        1
      );

      // Domain-warped elongated multi-octave fBM (NO circular/oval puddle stamps!)
      const sx = u * 2.85 + seed;
      const sy = v * longCycles + seed;
      const warpX = fbm2(sx * 0.9 + 5.2, sy * 0.65 + 1.7) - 0.5;
      const warpY = fbm2(sx * 1.15 + 9.4, sy * 0.55 + 4.3) - 0.5;

      const river1 = fbm2(sx + warpX * 1.45, sy + warpY * 0.9);
      const river2 = fbm2(sx * 2.1 - warpY * 0.8, sy * 1.65 + warpX * 0.6 + 6.1);
      const flood = fbm2(u * 0.42 + seed * 0.27, v * floodCycles + 2.8);

      // Meandering rivers hugging tire tracks & inside bends, swelling across the yellow center line
      let wetness = river1 * 0.66 + river2 * 0.24 + flood * 0.34 + tireWear * 0.22 + bendPool * 0.26 - 0.54;

      // Ensure a dramatic glassy rain-sheet near the start line & finish approach (still 100% organic!)
      const startBoost = (1.0 - THREE.MathUtils.smoothstep(s, 45, 95)) * 0.22;
      const endBoost = THREE.MathUtils.smoothstep(s, finishS - 134, finishS - 74) * 0.20;
      wetness += startBoost + endBoost;

      // Keep puddle sheets neatly inside the white shoulder curbs
      const edgeKeep = THREE.MathUtils.smoothstep(roadWidth * 0.5 - Math.abs(lat), 0.14, 0.86);
      wetness = THREE.MathUtils.clamp(wetness * edgeKeep, 0, 1);

      const idx = (iy * puddleTexWidth + ix) * 4;
      puddleMaskData[idx] = Math.floor(wetness * 255);
      puddleMaskData[idx + 1] = Math.floor(tireWear * 255);
      puddleMaskData[idx + 2] = Math.floor(bendPool * 255);
      puddleMaskData[idx + 3] = 255;
    }
  }

  const puddleMaskTex = new THREE.DataTexture(
    puddleMaskData,
    puddleTexWidth,
    puddleTexHeight,
    THREE.RGBAFormat
  );
  puddleMaskTex.wrapS = THREE.ClampToEdgeWrapping;
  puddleMaskTex.wrapT = THREE.ClampToEdgeWrapping;
  puddleMaskTex.magFilter = THREE.LinearFilter;
  puddleMaskTex.minFilter = THREE.LinearFilter;
  puddleMaskTex.needsUpdate = true;

  // Build roadside hazards (orange traffic cones in rows & red/white striped barriers)
  const hazards: HazardDef[] = [];
  let hId = 1;
  const coneSpots: Array<[number, number, number]> =
    id === 'coastal'
      ? [
          [225, -2.1, 4],
          [380, 1.9, 4],
          [535, -1.2, 5],
          [690, 2.3, 4],
          [855, -2.4, 5],
          [1020, 1.7, 4],
          [1160, -1.4, 4],
          [1315, 2.2, 5],
        ]
      : [
          [200, 1.8, 4],
          [340, -2.3, 5],
          [490, 2.1, 4],
          [645, -1.9, 5],
          [815, 1.5, 4],
          [975, -2.2, 5],
          [1140, 2.0, 4],
          [1295, -1.3, 5],
        ];

  for (const [s, lat, count] of coneSpots) {
    if (s < finishS - 104) {
      hazards.push({
        id: hId++,
        s,
        lateral: lat,
        type: 'coneRow',
        count,
        width: 0.9,
        length: count * 1.65,
        cleared: false,
        hit: false,
      });
    }
  }

  const barrierSpots: Array<[number, number]> =
    id === 'coastal'
      ? [
          [455, 2.2],
          [625, -2.4],
          [785, 1.4],
          [945, -2.0],
          [1095, -2.3],
          [1260, 1.6],
        ]
      : [
          [275, -2.1],
          [430, 1.9],
          [595, -2.3],
          [745, 2.2],
          [910, -1.8],
          [1070, 2.0],
          [1220, -2.2],
        ];

  for (const [s, lat] of barrierSpots) {
    if (s < finishS - 109) {
      hazards.push({
        id: hId++,
        s,
        lateral: lat,
        type: 'barrier',
        count: 1,
        width: 2.3,
        length: 0.85,
        cleared: false,
        hit: false,
      });
    }
  }

  // Contextual onboarding/corner hint zones
  const hintZones: HintZone[] = [
    { s: 120, triggered: false, text: 'Hold space' },
  ];

  // Build crisp 2D minimap points normalized to 0..1 inside a 72x140 box
  const rawPts: Array<{ x: number; z: number }> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i <= 120; i++) {
    const s = (i / 120) * finishS;
    const fIdx = (s / totalLength) * sampleCount;
    const sp = samples[Math.min(sampleCount, Math.floor(fIdx))];
    rawPts.push({ x: sp.pos.x, z: sp.pos.z });
    minX = Math.min(minX, sp.pos.x);
    maxX = Math.max(maxX, sp.pos.x);
    minZ = Math.min(minZ, sp.pos.z);
    maxZ = Math.max(maxZ, sp.pos.z);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const pad = 0.08;
  const minimapPoints: MinimapPoint[] = rawPts.map((p) => ({
    x: pad + ((p.x - minX) / spanX) * (1 - pad * 2),
    // Start at bottom, Torii finish at top (matching anime racing minimaps)
    y: pad + ((p.z - minZ) / spanZ) * (1 - pad * 2),
  }));

  const getFrameAtS = (
    s: number,
    outPos?: THREE.Vector3,
    outTan?: THREE.Vector3,
    outRight?: THREE.Vector3
  ): RoadSample => {
    const clampedS = THREE.MathUtils.clamp(s, 0, totalLength);
    const fIdx = (clampedS / totalLength) * sampleCount;
    const i0 = Math.min(sampleCount - 1, Math.floor(fIdx));
    const i1 = i0 + 1;
    const a = fIdx - i0;
    const s0 = samples[i0];
    const s1 = samples[i1];
    if (outPos) outPos.lerpVectors(s0.pos, s1.pos, a);
    if (outTan) {
      outTan.lerpVectors(s0.tangent, s1.tangent, a);
      if (outTan.lengthSq() > 1e-6) outTan.normalize();
      else outTan.set(0, 0, -1);
    }
    if (outRight) {
      outRight.lerpVectors(s0.right, s1.right, a);
      if (outRight.lengthSq() > 1e-6) outRight.normalize();
      else outRight.set(1, 0, 0);
    }
    return a < 0.5 ? s0 : s1;
  };

  const getCurvatureAtS = (s: number): number => {
    const clampedS = THREE.MathUtils.clamp(s, 0, totalLength);
    const fIdx = (clampedS / totalLength) * sampleCount;
    const i0 = Math.min(sampleCount - 1, Math.floor(fIdx));
    return THREE.MathUtils.lerp(samples[i0].curvature, samples[i0 + 1].curvature, fIdx - i0);
  };

  const getSlopeAtS = (s: number): number => {
    const clampedS = THREE.MathUtils.clamp(s, 0, totalLength);
    const fIdx = (clampedS / totalLength) * sampleCount;
    const i0 = Math.min(sampleCount - 1, Math.floor(fIdx));
    return THREE.MathUtils.lerp(samples[i0].slope, samples[i0 + 1].slope, fIdx - i0);
  };

  const getPuddleWetness = (s: number, lateral: number): number => {
    const v = THREE.MathUtils.clamp(s / totalLength, 0, 1);
    const u = THREE.MathUtils.clamp(lateral / roadWidth + 0.5, 0, 1);
    const ix = Math.round(u * (puddleTexWidth - 1));
    const iy = Math.round(v * (puddleTexHeight - 1));
    return puddleMaskData[(iy * puddleTexWidth + ix) * 4] / 255;
  };

  const projectToMinimap = (s: number): MinimapPoint => {
    const sp = getFrameAtS(s);
    return {
      x: pad + ((sp.pos.x - minX) / spanX) * (1 - pad * 2),
      y: pad + ((sp.pos.z - minZ) / spanZ) * (1 - pad * 2),
    };
  };

  return {
    id,
    roadWidth,
    totalLength,
    finishS,
    curve,
    samples,
    sampleCount,
    puddleMaskData,
    puddleMaskTex,
    puddleTexWidth,
    puddleTexHeight,
    hazards,
    hintZones,
    minimapPoints,
    getFrameAtS,
    getCurvatureAtS,
    getSlopeAtS,
    getPuddleWetness,
    projectToMinimap,
  };
}
