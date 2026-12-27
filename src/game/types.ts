export type TrackId = 'coastal' | 'sunset';

export type GamePhase = 'title' | 'playing' | 'paused' | 'finished';

export interface TrackPalette {
  name: string;
  subtitle: string;
  skyZenith: string;
  skyMid: string;
  skyHorizon: string;
  sunColor: string;
  sunDir: [number, number, number];
  cloudBright: string;
  cloudShadow: string;
  cloudRim: string;
  oceanDeep: string;
  oceanShallow: string;
  oceanFoam: string;
  fogColor: string;
  fogDensity: number;
  grassSun: string;
  grassShadow: string;
  foliageSun: string;
  foliageMid: string;
  foliageShadow: string;
  mountainNear: string;
  mountainFar: string;
  keyLightColor: string;
  keyLightIntensity: number;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  roadBase: string;
  roadStripe: string;
  guardrailColor: string;
  puddleTint: string;
  toriiColor: string;
  exposure: number;
}

export interface MinimapPoint {
  x: number;
  y: number;
}

export interface HudPopup {
  id: number;
  text: string;
  subtext?: string;
  tone: 'white' | 'gold' | 'cyan';
  createdAt: number;
  duration: number;
}

export interface FinishSummary {
  won: boolean;
  timeSec: number;
  bestTimeSec: number;
  isNewBest: boolean;
  trickScore: number;
  fastTimeBonus: number;
  totalScore: number;
  tricksLanded: number;
  rivalTimeSec: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  trackId: TrackId;
  timeSec: number;
  speedKmh: number;
  score: number;
  combo: number;
  comboTimer: number;
  rivalGapMeters: number; // positive = Ren ahead, negative = Ren behind
  progress: number; // 0..1
  playerMapPos: MinimapPoint;
  rivalMapPos: MinimapPoint;
  speedLineIntensity: number; // 0..1
  inPuddle: boolean;
  sliding: boolean;
  airborne: boolean;
  popups: HudPopup[];
  finish: FinishSummary | null;
  muted: boolean;
}

export const TRACK_PALETTES: Record<TrackId, TrackPalette> = {
  coastal: {
    name: 'Coastal Rain Curve',
    subtitle: 'Sunlit post-rain azure bay · 1.5 km',
    skyZenith: '#0c3fc2',
    skyMid: '#2a8bf7',
    skyHorizon: '#c4f1ff',
    sunColor: '#fff9e8',
    sunDir: [0.42, 0.56, -0.71],
    cloudBright: '#ffffff',
    cloudShadow: '#7f9ad6',
    cloudRim: '#fff2cf',
    oceanDeep: '#095fa6',
    oceanShallow: '#1ec4d9',
    oceanFoam: '#ebfcff',
    fogColor: '#b3e4ff',
    fogDensity: 0.00125,
    grassSun: '#8cd94a',
    grassShadow: '#2e7e46',
    foliageSun: '#83d846',
    foliageMid: '#2f8446',
    foliageShadow: '#164642',
    mountainNear: '#276878',
    mountainFar: '#6fa9d4',
    keyLightColor: '#fff6de',
    keyLightIntensity: 2.45,
    hemiSkyColor: '#9fd6ff',
    hemiGroundColor: '#2d684c',
    hemiIntensity: 1.08,
    roadBase: '#4c5664',
    roadStripe: '#ffca28',
    guardrailColor: '#3f7ad8',
    puddleTint: '#8cbef0',
    toriiColor: '#e63a24',
    exposure: 1.08,
  },
  sunset: {
    name: 'Sunset Cliff Pass',
    subtitle: 'Golden hour coastal hairpins · 1.5 km',
    skyZenith: '#21316e',
    skyMid: '#a85c8f',
    skyHorizon: '#ffd29a',
    sunColor: '#ffe0a8',
    sunDir: [0.64, 0.24, -0.73],
    cloudBright: '#fff1d9',
    cloudShadow: '#735f9c',
    cloudRim: '#ffc08a',
    oceanDeep: '#1a4278',
    oceanShallow: '#487fa8',
    oceanFoam: '#ffe9d1',
    fogColor: '#e8b397',
    fogDensity: 0.00155,
    grassSun: '#a8b848',
    grassShadow: '#496e40',
    foliageSun: '#98a944',
    foliageMid: '#4e7540',
    foliageShadow: '#233b3e',
    mountainNear: '#5c5e8a',
    mountainFar: '#9982a8',
    keyLightColor: '#ffd4a0',
    keyLightIntensity: 2.55,
    hemiSkyColor: '#e8b2c0',
    hemiGroundColor: '#3c4a48',
    hemiIntensity: 0.95,
    roadBase: '#4e505e',
    roadStripe: '#ffd040',
    guardrailColor: '#6985b8',
    puddleTint: '#e3b8a0',
    toriiColor: '#d93222',
    exposure: 1.06,
  },
};

export function formatRaceTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${mins}:${String(whole).padStart(2, '0')}.${tenths}`;
}
