import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Map as MapIcon, Maximize2, Minimize2, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { SkateGameEngine } from './game/engine';
import {
  TRACK_PALETTES,
  formatRaceTime,
  type HudSnapshot,
  type MinimapPoint,
  type TrackId,
} from './game/types';

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  trackId: 'coastal',
  timeSec: 0,
  speedKmh: 0,
  score: 0,
  combo: 1,
  comboTimer: 0,
  rivalGapMeters: 6,
  progress: 0,
  playerMapPos: { x: 0.5, y: 0.9 },
  rivalMapPos: { x: 0.5, y: 0.86 },
  speedLineIntensity: 0,
  inPuddle: false,
  sliding: false,
  airborne: false,
  popups: [],
  finish: null,
  muted: false,
};

function formatGapText(meters: number): string {
  if (meters > 0) return `Ren ${meters} m ahead`;
  if (meters < 0) return `Ren ${Math.abs(meters)} m behind`;
  return 'Side by side with Ren';
}

function KeyCap({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-[4px] bg-white/95 text-[#142038] text-[10px] font-extrabold leading-none shadow-sm">
      {children}
    </span>
  );
}

function SpeedLinesOverlay({ intensity }: { intensity: number }) {
  if (intensity <= 0.02) return null;
  const rays = 24;
  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ opacity: intensity * 0.72 }}
    >
      <svg
        viewBox="0 0 1200 700"
        preserveAspectRatio="none"
        className="w-full h-full speed-lines-layer"
      >
        {Array.from({ length: rays }).map((_, i) => {
          const angle = (i / rays) * Math.PI * 2;
          const rIn = 460 + (i % 3) * 42;
          const rOut = 920;
          const x1 = 600 + Math.cos(angle) * rIn;
          const y1 = 350 + Math.sin(angle) * rIn * 0.65;
          const x2 = 600 + Math.cos(angle) * rOut;
          const y2 = 350 + Math.sin(angle) * rOut * 0.65;
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="rgba(255,255,255,0.88)"
              strokeWidth={i % 2 === 0 ? 2.4 : 1.3}
              strokeLinecap="round"
            />
          );
        })}
      </svg>
    </div>
  );
}

function TrackMinimap({
  points,
  player,
  rival,
}: {
  points: MinimapPoint[];
  player: MinimapPoint;
  rival: MinimapPoint;
}) {
  const pathD = useMemo(() => {
    if (points.length === 0) return '';
    return points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${(p.x * 74).toFixed(1)} ${(p.y * 128).toFixed(1)}`)
      .join(' ');
  }, [points]);

  return (
    <svg width="74" height="128" viewBox="0 0 74 128" className="overflow-visible drop-shadow-[0_2px_6px_rgba(8,18,40,0.65)]">
      {/* Subtle dark outline for high contrast over clouds & blue sky */}
      <path d={pathD} fill="none" stroke="rgba(10,22,48,0.52)" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d={pathD} fill="none" stroke="rgba(255,255,255,0.94)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      {/* Finish Torii marker */}
      {points.length > 0 && (
        <circle
          cx={points[points.length - 1].x * 74}
          cy={points[points.length - 1].y * 128}
          r="3.2"
          fill="#ff4229"
          stroke="#ffffff"
          strokeWidth="1.2"
        />
      )}
      {/* Rival dot */}
      <circle
        cx={rival.x * 74}
        cy={rival.y * 128}
        r="3.6"
        fill="#40c4ff"
        stroke="#0f1e38"
        strokeWidth="1.2"
      />
      {/* Player dot */}
      <circle
        cx={player.x * 74}
        cy={player.y * 128}
        r="4.6"
        fill="#ff3b2f"
        stroke="#ffffff"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function AoiTitleLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 380 108"
      className={className}
      aria-label="AOI SLOPE"
    >
      <defs>
        <linearGradient id="titleWhiteIce" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#dff4ff" />
        </linearGradient>
      </defs>
      <text
        x="2"
        y="30"
        fill="#ffdf55"
        fontSize="16"
        fontWeight="800"
        letterSpacing="5"
      >
        蒼い坂 · DOWNHILL COAST
      </text>
      <text
        x="0"
        y="90"
        fill="url(#titleWhiteIce)"
        fontSize="74"
        fontWeight="900"
        fontStyle="italic"
        letterSpacing="-2"
      >
        AOI SLOPE
      </text>
      <path
        d="M4 101 L292 101"
        stroke="#ffcb2b"
        strokeWidth="5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function LoadingOverlay({
  percent,
  label,
  fadingOut,
}: {
  percent: number;
  label: string;
  fadingOut: boolean;
}) {
  const clampedPct = Math.max(1, Math.min(100, Math.round(percent)));
  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden transition-opacity duration-500 ease-out ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
      style={{
        background:
          'linear-gradient(180deg, #0b3c9d 0%, #1d75d8 38%, #59bdf2 72%, #d8f4ff 100%)',
      }}
    >
      {/* Sunlit anime cumulus glow silhouettes along lower horizon */}
      <svg
        viewBox="0 0 1440 420"
        preserveAspectRatio="xMidYMax slice"
        className="pointer-events-none absolute inset-x-0 bottom-0 w-full h-[52%] opacity-90"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="cloudHighlight" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fffef8" stopOpacity="0.96" />
            <stop offset="55%" stopColor="#e8f6ff" stopOpacity="0.88" />
            <stop offset="100%" stopColor="#9ed5f8" stopOpacity="0.65" />
          </linearGradient>
          <linearGradient id="cloudBack" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f5fbff" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#7bc2f0" stopOpacity="0.4" />
          </linearGradient>
        </defs>
        <path
          d="M-60 420 L-60 280 Q80 220 190 255 Q270 150 420 195 Q520 90 690 150 Q800 110 920 175 Q1070 80 1230 165 Q1340 145 1480 225 L1480 420 Z"
          fill="url(#cloudBack)"
        />
        <path
          d="M-40 420 L-40 325 Q95 275 230 305 Q335 205 495 255 Q605 185 755 245 Q895 190 1040 250 Q1175 170 1320 250 Q1400 260 1480 295 L1480 420 Z"
          fill="url(#cloudHighlight)"
        />
      </svg>

      {/* Subtle warm sun bloom top-right */}
      <div
        className="pointer-events-none absolute -top-24 -right-24 w-[420px] h-[420px] rounded-full opacity-50"
        style={{
          background:
            'radial-gradient(circle, rgba(255,252,224,0.85) 0%, rgba(168,230,255,0.28) 48%, rgba(255,255,255,0) 75%)',
        }}
      />

      {/* Center lockup */}
      <div className="relative z-10 flex flex-col items-center px-6 w-full max-w-[440px]">
        <AoiTitleLogo className="w-[290px] sm:w-[350px] h-auto drop-shadow-[0_6px_22px_rgba(8,28,74,0.42)]" />

        <div className="w-full mt-8 flex items-end justify-between gap-4">
          <span className="text-white/95 text-xs sm:text-[13px] font-semibold tracking-wide hud-shadow truncate">
            {label}
          </span>
          <span className="text-white font-black italic text-3xl sm:text-4xl leading-none tabular-nums hud-shadow-heavy shrink-0">
            {clampedPct}%
          </span>
        </div>

        {/* Sleek thin white/gold progress bar */}
        <div className="w-full h-[3px] mt-3 rounded-full bg-white/30 overflow-hidden shadow-[0_1px_10px_rgba(8,24,64,0.35)]">
          <div
            className="h-full rounded-full transition-[width] duration-150 ease-out"
            style={{
              width: `${clampedPct}%`,
              background:
                'linear-gradient(90deg, #ffffff 0%, #fff2b2 65%, #ffd43b 100%)',
              boxShadow: '0 0 12px rgba(255, 224, 102, 0.85)',
            }}
          />
        </div>
      </div>
    </div>
  );
}

interface WebkitDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}
interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

function getFullscreenElement(): Element | null {
  const d = document as WebkitDocument;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
}

function canToggleFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement as WebkitElement;
  return Boolean(el.requestFullscreen || el.webkitRequestFullscreen);
}

function TouchGestureLayer({
  engineRef,
}: {
  engineRef: React.MutableRefObject<SkateGameEngine | null>;
}) {
  const ringRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({
    pointerId: -1,
    anchorX: 0,
    anchorY: 0,
    downTime: 0,
    maxUp: 0,
    jumpFired: false,
    sliding: false,
  });

  useEffect(() => {
    const engineRefCurrent = engineRef;
    return () => {
      engineRefCurrent.current?.setTouchSteer(0);
      engineRefCurrent.current?.setTouchInput('slide', false);
    };
  }, [engineRef]);

  const hidePuck = () => {
    if (ringRef.current) ringRef.current.style.opacity = '0';
    if (knobRef.current) {
      knobRef.current.style.opacity = '0';
      knobRef.current.style.backgroundColor = 'rgba(255,255,255,0.92)';
    }
  };

  const resetTouch = () => {
    const s = stateRef.current;
    s.pointerId = -1;
    s.jumpFired = false;
    s.sliding = false;
    s.maxUp = 0;
    engineRef.current?.setTouchSteer(0);
    engineRef.current?.setTouchInput('slide', false);
    hidePuck();
  };

  const updatePuck = (cx: number, cy: number, ax: number, ay: number, sliding: boolean, jumped: boolean) => {
    const maxR = 46;
    const rawDx = cx - ax;
    const rawDy = cy - ay;
    const dist = Math.hypot(rawDx, rawDy);
    const scale = dist > maxR ? maxR / dist : 1;
    const kx = ax + rawDx * scale;
    const ky = ay + rawDy * scale;

    if (ringRef.current) {
      ringRef.current.style.opacity = '1';
      ringRef.current.style.transform = `translate3d(${ax - 44}px, ${ay - 44}px, 0)`;
    }
    if (knobRef.current) {
      knobRef.current.style.opacity = '1';
      knobRef.current.style.transform = `translate3d(${kx - 18}px, ${ky - 18}px, 0)`;
      knobRef.current.style.backgroundColor = jumped
        ? '#ffe047'
        : sliding
        ? '#7ce0ff'
        : 'rgba(255,255,255,0.92)';
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    const s = stateRef.current;
    if (s.pointerId !== -1) return;
    s.pointerId = e.pointerId;
    s.anchorX = e.clientX;
    s.anchorY = e.clientY;
    s.downTime = performance.now();
    s.maxUp = 0;
    s.jumpFired = false;
    s.sliding = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture restrictions
    }
    updatePuck(e.clientX, e.clientY, s.anchorX, s.anchorY, false, false);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = stateRef.current;
    if (e.pointerId !== s.pointerId) return;
    const engine = engineRef.current;
    if (!engine) return;

    const maxDragX = 54;
    const deadX = 6;
    let dx = e.clientX - s.anchorX;
    const dy = e.clientY - s.anchorY;

    // Gentle adaptive anchor follow so reversing left <-> right on long curves feels instant
    if (Math.abs(dx) > maxDragX + 18) {
      s.anchorX = e.clientX - Math.sign(dx) * (maxDragX + 18);
      dx = e.clientX - s.anchorX;
    }

    // Smooth proportional analog carving (-1..+1)
    const absDx = Math.abs(dx);
    const norm = absDx <= deadX ? 0 : Math.min(1, (absDx - deadX) / (maxDragX - deadX));
    const steer = Math.sign(dx) * Math.pow(norm, 1.12);
    engine.setTouchSteer(steer);

    // Swipe/drag UP -> Jump (upar uthayega toh skateboard upar!)
    if (dy < s.maxUp) s.maxUp = dy;
    let jumpedNow = false;
    if (dy < -30 && !s.jumpFired) {
      engine.triggerJump();
      s.jumpFired = true;
      jumpedNow = true;
    } else if (dy > -10 && s.jumpFired) {
      s.jumpFired = false;
    }

    // Drag/hold DOWN -> Slide (niche krega toh ghisayega!)
    if (dy > 26 && !s.sliding) {
      s.sliding = true;
      engine.setTouchInput('slide', true);
    } else if (dy < 14 && s.sliding) {
      s.sliding = false;
      engine.setTouchInput('slide', false);
    }

    updatePuck(e.clientX, e.clientY, s.anchorX, s.anchorY, s.sliding, jumpedNow || (s.jumpFired && dy < -24));
  };

  const onPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = stateRef.current;
    if (e.pointerId !== s.pointerId) return;
    // Snappy flick-up jump support for quick thumb swipes
    if (!s.jumpFired && s.maxUp < -22 && performance.now() - s.downTime < 220) {
      engineRef.current?.triggerJump();
    }
    resetTouch();
  };

  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={resetTouch}
      className="pointer-events-auto absolute inset-0 z-10 select-none"
      style={{ touchAction: 'none' }}
      aria-label="Touch steering area"
    >
      {/* Zero-rerender translucent floating thumb anchor ring */}
      <div
        ref={ringRef}
        className="pointer-events-none fixed left-0 top-0 w-[88px] h-[88px] rounded-full border border-white/40 bg-[rgba(12,26,56,0.22)] transition-opacity duration-100"
        style={{ opacity: 0, willChange: 'transform, opacity' }}
      />
      {/* Zero-rerender floating inner thumb puck */}
      <div
        ref={knobRef}
        className="pointer-events-none fixed left-0 top-0 w-[36px] h-[36px] rounded-full shadow-[0_2px_10px_rgba(8,18,40,0.45)] transition-[opacity,background-color] duration-100"
        style={{
          opacity: 0,
          backgroundColor: 'rgba(255,255,255,0.92)',
          willChange: 'transform, opacity',
        }}
      />
    </div>
  );
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SkateGameEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [mapPoints, setMapPoints] = useState<MinimapPoint[]>([]);
  const [showRoadPicker, setShowRoadPicker] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const fullscreenSupported = useMemo(() => canToggleFullscreen(), []);

  useEffect(() => {
    const syncFs = () => setIsFullscreen(Boolean(getFullscreenElement()));
    syncFs();
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
    };
  }, []);

  const toggleFullscreen = async () => {
    try {
      const d = document as WebkitDocument;
      const el = document.documentElement as WebkitElement;
      if (getFullscreenElement()) {
        if (d.exitFullscreen) await d.exitFullscreen();
        else if (d.webkitExitFullscreen) await d.webkitExitFullscreen();
      } else {
        if (el.requestFullscreen) await el.requestFullscreen();
        else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      }
    } catch {
      // Gracefully ignore fullscreen blocks inside restricted iframes/browsers
    }
  };

  // Real 1% -> 100% async loading screen state
  const [loadPct, setLoadPct] = useState(1);
  const [loadLabel, setLoadLabel] = useState('Preparing coastal road...');
  const [loadFading, setLoadFading] = useState(false);
  const [loadRemoved, setLoadRemoved] = useState(false);

  // Cached DOM refs for zero-thrash ticking HUD updates (only mutated when string changes)
  const timerElRef = useRef<HTMLDivElement | null>(null);
  const gapElRef = useRef<HTMLDivElement | null>(null);
  const speedElRef = useRef<HTMLSpanElement | null>(null);
  const scoreElRef = useRef<HTMLSpanElement | null>(null);
  const comboElRef = useRef<HTMLSpanElement | null>(null);

  const lastHudRef = useRef<HudSnapshot>(INITIAL_HUD);
  const lastTextRef = useRef({
    timer: '',
    gap: '',
    speed: '',
    score: '',
    combo: '',
  });

  const syncCachedHudDom = (snap: HudSnapshot, force = false) => {
    const cache = lastTextRef.current;

    const timerStr = formatRaceTime(snap.timeSec);
    if (timerElRef.current && (force || timerStr !== cache.timer)) {
      timerElRef.current.textContent = timerStr;
      cache.timer = timerStr;
    }

    const gapStr = formatGapText(snap.rivalGapMeters);
    if (gapElRef.current && (force || gapStr !== cache.gap)) {
      gapElRef.current.textContent = gapStr;
      cache.gap = gapStr;
    }

    const speedStr = String(snap.speedKmh);
    if (speedElRef.current && (force || speedStr !== cache.speed)) {
      speedElRef.current.textContent = speedStr;
      cache.speed = speedStr;
    }

    const scoreStr = snap.score.toLocaleString();
    if (scoreElRef.current && (force || scoreStr !== cache.score)) {
      scoreElRef.current.textContent = scoreStr;
      cache.score = scoreStr;
    }

    const comboStr = snap.combo > 1 ? `x${snap.combo}` : '';
    if (comboElRef.current && (force || comboStr !== cache.combo)) {
      comboElRef.current.textContent = comboStr;
      cache.combo = comboStr;
    }
  };

  useEffect(() => {
    if (hud.phase === 'playing' || hud.phase === 'paused') {
      syncCachedHudDom(lastHudRef.current, true);
    }
  }, [hud.phase]);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    let cancelled = false;
    let holdTimer: number | null = null;
    let removeTimer: number | null = null;

    const handleHud = (snap: HudSnapshot) => {
      if (cancelled) return;
      const prev = lastHudRef.current;
      lastHudRef.current = snap;

      // Update ticking HUD numbers directly in DOM only when formatted text changes
      if (snap.phase === 'playing' || snap.phase === 'paused') {
        syncCachedHudDom(snap, false);
      }

      // Only trigger React re-render when structural UI state, popups, minimap, or speed lines meaningfully change
      const prevPopupId = prev.popups.length > 0 ? prev.popups[prev.popups.length - 1].id : -1;
      const nextPopupId = snap.popups.length > 0 ? snap.popups[snap.popups.length - 1].id : -1;
      const prevSpeedBucket = snap.phase === 'playing' ? Math.round(prev.speedLineIntensity * 12) : 0;
      const nextSpeedBucket = snap.phase === 'playing' ? Math.round(snap.speedLineIntensity * 12) : 0;
      const mapMoved =
        Math.abs(prev.playerMapPos.x - snap.playerMapPos.x) >= 0.0025 ||
        Math.abs(prev.playerMapPos.y - snap.playerMapPos.y) >= 0.0025 ||
        Math.abs(prev.rivalMapPos.x - snap.rivalMapPos.x) >= 0.0025 ||
        Math.abs(prev.rivalMapPos.y - snap.rivalMapPos.y) >= 0.0025;

      const needsReactUpdate =
        prev.phase !== snap.phase ||
        prev.trackId !== snap.trackId ||
        prev.muted !== snap.muted ||
        (prev.combo > 1) !== (snap.combo > 1) ||
        prev.popups.length !== snap.popups.length ||
        prevPopupId !== nextPopupId ||
        prev.finish !== snap.finish ||
        prevSpeedBucket !== nextSpeedBucket ||
        ((snap.phase === 'playing' || snap.phase === 'paused') && mapMoved);

      if (needsReactUpdate) {
        setHud(snap);
      }
    };

    SkateGameEngine.createAsync(el, handleHud, (percent, label) => {
      if (cancelled) return;
      setLoadPct(Math.max(1, Math.min(100, percent)));
      setLoadLabel(label);
    }).then((engine) => {
      if (cancelled) {
        engine.dispose();
        return;
      }
      engineRef.current = engine;
      setMapPoints(engine.getMinimapPoints());
      setLoadPct(100);
      setLoadLabel('Ready to ride');

      // Hold briefly at 100%, then cross-fade cleanly to reveal the live anime Home Page
      holdTimer = window.setTimeout(() => {
        if (cancelled) return;
        setLoadFading(true);
        removeTimer = window.setTimeout(() => {
          if (cancelled) return;
          setLoadRemoved(true);
        }, 520);
      }, 250);
    });

    return () => {
      cancelled = true;
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      if (removeTimer !== null) window.clearTimeout(removeTimer);
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleSelectTrack = (id: TrackId, startNow = false) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.chooseTrack(id, startNow);
    setMapPoints(engine.getMinimapPoints());
    setShowRoadPicker(false);
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#144ec9]">
      {/* Isolated WebGL Canvas Mount */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Crisp White Radial Anime Speed Lines above ~72 km/h */}
      {hud.phase === 'playing' && (
        <SpeedLinesOverlay intensity={hud.speedLineIntensity} />
      )}

      {/* ANIME HOME PAGE OVERLAY (Live coastal view, drifting clouds & poised skater unobstructed) */}
      {hud.phase === 'title' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-7 sm:p-11">
          {/* Left/center translucent title lockup over sky negative space */}
          <div className="pointer-events-auto max-w-md flex flex-col gap-5 mt-4 sm:mt-8">
            <AoiTitleLogo className="w-[300px] sm:w-[370px] h-auto drop-shadow-[0_4px_18px_rgba(12,26,64,0.58)]" />

            {/* Primary CTA + Secondary road picker toggle + Mute */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => engineRef.current?.startRace()}
                className="cursor-pointer inline-flex items-center gap-2.5 px-7 py-3 rounded-lg bg-[#ffd43b] hover:bg-[#ffe066] active:scale-[0.98] text-[#142038] font-black text-lg italic tracking-wide shadow-[0_6px_22px_rgba(12,24,52,0.48)] transition-transform"
              >
                <Play className="w-5 h-5 fill-[#142038]" />
                Ride now
              </button>
              <button
                onClick={() => setShowRoadPicker((v) => !v)}
                className={`cursor-pointer inline-flex items-center gap-2 px-4 py-3 rounded-lg border font-bold text-sm transition-colors ${
                  showRoadPicker
                    ? 'bg-[rgba(16,32,64,0.82)] border-[#ffd447] text-white'
                    : 'bg-[rgba(14,28,58,0.52)] hover:bg-[rgba(14,28,58,0.74)] border-white/25 text-white/95'
                }`}
              >
                <MapIcon className="w-4 h-4" />
                Choose a road
              </button>
              <button
                onClick={() => engineRef.current?.toggleMute()}
                aria-label={hud.muted ? 'Unmute sound' : 'Mute sound'}
                className="cursor-pointer inline-flex items-center justify-center w-11 h-11 rounded-lg bg-[rgba(14,28,58,0.52)] hover:bg-[rgba(14,28,58,0.74)] text-white border border-white/25 transition-colors"
              >
                {hud.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>
              {fullscreenSupported && (
                <button
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  className="cursor-pointer inline-flex items-center justify-center w-11 h-11 rounded-lg bg-[rgba(14,28,58,0.52)] hover:bg-[rgba(14,28,58,0.74)] text-white border border-white/25 transition-colors"
                >
                  {isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
                </button>
              )}
            </div>

            {/* Expandable Track Selector */}
            {showRoadPicker && (
              <div className="flex flex-col sm:flex-row gap-2.5">
                {(['coastal', 'sunset'] as TrackId[]).map((id) => {
                  const pal = TRACK_PALETTES[id];
                  const active = hud.trackId === id;
                  return (
                    <button
                      key={id}
                      onClick={() => handleSelectTrack(id, false)}
                      className={`cursor-pointer text-left px-3.5 py-2.5 rounded-lg border transition-colors ${
                        active
                          ? 'bg-[rgba(16,32,64,0.86)] border-[#ffd447] text-white shadow-lg'
                          : 'bg-[rgba(16,32,64,0.54)] border-white/25 text-white/85 hover:bg-[rgba(16,32,64,0.72)]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: id === 'coastal' ? '#3ac5ff' : '#ffae66' }}
                        />
                        <span className="font-bold text-sm leading-tight">{pal.name}</span>
                      </div>
                      <div className="text-[11px] text-white/75 mt-0.5 pl-[18px]">
                        {pal.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Flat control hint line bottom-left (keyboard on desktop, swipe on touch phones) */}
          <div className="text-white/95 text-xs font-semibold tracking-wide hud-shadow flex flex-wrap items-center gap-3">
            <span className="hidden [@media(hover:hover)]:inline-flex items-center gap-1"><KeyCap>←</KeyCap><KeyCap>→</KeyCap> steer</span>
            <span className="hidden [@media(hover:hover)]:inline-flex items-center gap-1"><KeyCap>W</KeyCap> speed up</span>
            <span className="hidden [@media(hover:hover)]:inline-flex items-center gap-1"><KeyCap>Space</KeyCap> slide in corners</span>
            <span className="hidden [@media(hover:hover)]:inline-flex items-center gap-1"><KeyCap>J</KeyCap> jump</span>
            <span className="inline-flex [@media(hover:hover)]:hidden items-center gap-2">
              <span>← → smooth steer</span>
              <span>·</span>
              <span>↑ jump</span>
              <span>·</span>
              <span>↓ slide</span>
            </span>
            <span className="hidden [@media(hover:hover)]:inline-flex items-center gap-1 opacity-80">Enter / Space to start</span>
          </div>
        </div>
      )}

      {/* ACTIVE ARCADE HUD */}
      {(hud.phase === 'playing' || hud.phase === 'paused') && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4 sm:p-5">
          {/* TOP ROW */}
          <div className="flex items-start justify-between gap-2">
            {/* Top-left: Bold run timer & rival gap (cached DOM refs) */}
            <div className="flex flex-col">
              <div
                ref={timerElRef}
                className="text-white font-black italic text-3xl sm:text-[34px] leading-none tabular-nums hud-shadow"
              >
                {formatRaceTime(lastHudRef.current.timeSec)}
              </div>
              <div
                ref={gapElRef}
                className="text-white/95 font-bold text-xs sm:text-[13px] mt-1 tracking-tight tabular-nums hud-shadow"
              >
                {formatGapText(lastHudRef.current.rivalGapMeters)}
              </div>
            </div>

            {/* Top-center: Compact translucent control hint bar */}
            <div className="hidden md:flex items-center gap-3 px-3.5 py-1.5 rounded-full bg-[rgba(12,24,48,0.46)] border border-white/20 text-white text-[12px] font-semibold">
              <span className="inline-flex items-center gap-1"><KeyCap>←</KeyCap><KeyCap>→</KeyCap> steer</span>
              <span className="inline-flex items-center gap-1"><KeyCap>W</KeyCap> speed up</span>
              <span className="inline-flex items-center gap-1"><KeyCap>Space</KeyCap> slide in corners</span>
              <span className="inline-flex items-center gap-1"><KeyCap>J</KeyCap> jump</span>
            </div>

            {/* Top-right: Audio, Fullscreen, Pause button & crisp white spline minimap */}
            <div className="relative z-20 flex items-start gap-2.5">
              <div className="pointer-events-auto flex items-center gap-1.5 mt-0.5">
                {fullscreenSupported && (
                  <button
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                    title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                    className="cursor-pointer w-8 h-8 rounded-md bg-[rgba(12,26,52,0.46)] hover:bg-[rgba(12,26,52,0.72)] border border-white/20 text-white flex items-center justify-center transition-colors"
                  >
                    {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                )}
                <button
                  onClick={() => engineRef.current?.toggleMute()}
                  aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                  className="cursor-pointer w-8 h-8 rounded-md bg-[rgba(12,26,52,0.46)] hover:bg-[rgba(12,26,52,0.72)] border border-white/20 text-white flex items-center justify-center transition-colors"
                >
                  {hud.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <button
                  onClick={() => engineRef.current?.togglePause()}
                  aria-label="Pause"
                  className="cursor-pointer w-8 h-8 rounded-md bg-[rgba(12,26,52,0.46)] hover:bg-[rgba(12,26,52,0.72)] border border-white/20 text-white flex items-center justify-center transition-colors"
                >
                  <Pause className="w-4 h-4 fill-white" />
                </button>
              </div>
              <TrackMinimap
                points={mapPoints}
                player={hud.playerMapPos}
                rival={hud.rivalMapPos}
              />
            </div>
          </div>

          {/* CENTER-TOP POPUPS */}
          <div className="absolute top-[16%] left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 pointer-events-none">
            {hud.popups.slice(-1).map((p) => (
              <div key={p.id} className="animate-popup flex flex-col items-center text-center">
                <div
                  className={`font-black italic text-3xl sm:text-5xl tracking-tight leading-none hud-shadow-heavy ${
                    p.tone === 'gold'
                      ? 'text-[#ffe047]'
                      : p.tone === 'cyan'
                      ? 'text-[#8ae2ff]'
                      : 'text-white'
                  }`}
                >
                  {p.text}
                </div>
                {p.subtext && (
                  <div className="text-white font-extrabold text-sm sm:text-lg mt-0.5 tabular-nums hud-shadow">
                    {p.subtext}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* BOTTOM ROW */}
          <div className="flex items-end justify-between">
            {/* Bottom-left: Large italic bold speedometer (cached DOM ref) */}
            <div className="flex items-baseline gap-1.5">
              <span
                ref={speedElRef}
                className="text-white font-black italic text-5xl sm:text-[62px] leading-none tabular-nums hud-shadow-heavy"
              >
                {lastHudRef.current.speedKmh}
              </span>
              <span className="text-white/95 font-bold text-sm sm:text-base tracking-tight hud-shadow">
                km/h
              </span>
            </div>

            {/* Bottom-right: Score total & golden combo badge (cached DOM refs) */}
            <div className="flex items-baseline gap-2.5">
              <span
                ref={comboElRef}
                className={`font-black italic text-2xl sm:text-3xl text-[#ffd840] hud-shadow-heavy tabular-nums ${
                  hud.combo > 1 ? '' : 'hidden'
                }`}
              >
                {lastHudRef.current.combo > 1 ? `x${lastHudRef.current.combo}` : ''}
              </span>
              <span
                ref={scoreElRef}
                className="text-white font-black italic text-4xl sm:text-[48px] leading-none tabular-nums hud-shadow-heavy"
              >
                {lastHudRef.current.score.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Full-screen smooth touch gesture navigation (touch up = jump, down = slide, left/right = smooth steer) */}
          {hud.phase === 'playing' && (
            <>
              <TouchGestureLayer engineRef={engineRef} />
              <div className="pointer-events-none hidden [@media(hover:none)_and_(pointer:coarse)]:flex items-center gap-2.5 absolute bottom-4 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[rgba(12,24,48,0.42)] border border-white/20 text-white/95 text-[11px] font-semibold whitespace-nowrap hud-shadow">
                <span>← → Steer</span>
                <span className="opacity-50">·</span>
                <span>↑ Jump</span>
                <span className="opacity-50">·</span>
                <span>↓ Slide</span>
              </div>
            </>
          )}
        </div>
      )}

      {/* PAUSE MODAL */}
      {hud.phase === 'paused' && (
        <div className="absolute inset-0 bg-[rgba(8,18,40,0.48)] flex items-center justify-center p-4">
          <div className="w-full max-w-xs rounded-xl bg-[rgba(14,26,52,0.92)] border border-white/20 p-6 text-white shadow-2xl flex flex-col gap-3">
            <div className="font-black italic text-3xl tracking-tight text-center mb-1">
              Paused
            </div>
            <button
              onClick={() => engineRef.current?.togglePause()}
              className="cursor-pointer w-full py-2.5 rounded-lg bg-[#ffd43b] hover:bg-[#ffe066] text-[#142038] font-black italic text-base"
            >
              Resume
            </button>
            <button
              onClick={() => engineRef.current?.restartRace()}
              className="cursor-pointer w-full py-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold text-sm border border-white/20"
            >
              Restart run
            </button>
            <button
              onClick={() => engineRef.current?.returnToTitle()}
              className="cursor-pointer w-full py-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white/90 font-semibold text-sm border border-white/15"
            >
              Choose a road
            </button>
          </div>
        </div>
      )}

      {/* FINISH SCREEN OVERLAY */}
      {hud.phase === 'finished' && hud.finish && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-end p-6 sm:p-11">
          <div className="pointer-events-auto max-w-xl flex flex-col gap-4">
            <div className="text-white font-black italic text-5xl sm:text-6xl leading-none tracking-tight hud-shadow-heavy">
              {hud.finish.won ? 'You beat Ren!' : 'Ren finished first!'}
            </div>

            <div className="flex flex-wrap items-start gap-x-7 gap-y-3 text-white hud-shadow">
              <div>
                <div className="font-black italic text-3xl sm:text-4xl leading-none tabular-nums">
                  {formatRaceTime(hud.finish.timeSec)}
                </div>
                <div className="text-xs font-bold text-white/90 mt-1">
                  {hud.finish.isNewBest
                    ? 'new best time'
                    : `best ${formatRaceTime(hud.finish.bestTimeSec)}`}
                </div>
              </div>

              <div>
                <div className="font-black italic text-3xl sm:text-4xl leading-none tabular-nums">
                  {hud.finish.totalScore.toLocaleString()}
                </div>
                <div className="text-xs font-bold text-white/90 mt-1 tabular-nums">
                  points, {hud.finish.fastTimeBonus.toLocaleString()} for a fast time
                </div>
              </div>

              <div>
                <div className="font-black italic text-3xl sm:text-4xl leading-none tabular-nums">
                  {hud.finish.tricksLanded}
                </div>
                <div className="text-xs font-bold text-white/90 mt-1">
                  tricks landed
                </div>
              </div>
            </div>

            {showRoadPicker && (
              <div className="flex flex-wrap gap-2 pt-1">
                {(['coastal', 'sunset'] as TrackId[]).map((id) => {
                  const pal = TRACK_PALETTES[id];
                  return (
                    <button
                      key={id}
                      onClick={() => handleSelectTrack(id, true)}
                      className="cursor-pointer px-4 py-2 rounded-lg bg-[rgba(14,28,58,0.85)] hover:bg-[rgba(22,42,84,0.95)] border border-white/30 text-white font-bold text-sm"
                    >
                      {pal.name}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-3 pt-1">
              <button
                onClick={() => engineRef.current?.restartRace()}
                className="cursor-pointer px-6 py-2.5 rounded-lg bg-[#ffd43b] hover:bg-[#ffe066] active:scale-[0.98] text-[#142038] font-black italic text-base shadow-[0_4px_14px_rgba(10,20,44,0.45)] transition-transform"
              >
                Ride again
              </button>
              <button
                onClick={() => setShowRoadPicker((v) => !v)}
                className="cursor-pointer px-5 py-2.5 rounded-lg bg-[rgba(24,42,74,0.68)] hover:bg-[rgba(24,42,74,0.88)] border border-white/30 text-white font-bold text-sm transition-colors"
              >
                Choose a road
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FULL-SCREEN 1% -> 100% ASYNC LOADING SCREEN */}
      {!loadRemoved && (
        <LoadingOverlay
          percent={loadPct}
          label={loadLabel}
          fadingOut={loadFading}
        />
      )}
    </div>
  );
}
