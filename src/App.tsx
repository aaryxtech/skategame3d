import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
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

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SkateGameEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [mapPoints, setMapPoints] = useState<MinimapPoint[]>([]);
  const [showRoadPicker, setShowRoadPicker] = useState(false);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new SkateGameEngine(el, (snap) => {
      setHud(snap);
    });
    engineRef.current = engine;
    setMapPoints(engine.getMinimapPoints());

    return () => {
      engine.dispose();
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

  const gapText =
    hud.rivalGapMeters > 0
      ? `Ren ${hud.rivalGapMeters} m ahead`
      : hud.rivalGapMeters < 0
      ? `Ren ${Math.abs(hud.rivalGapMeters)} m behind`
      : 'Side by side with Ren';

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#144ec9]">
      {/* Isolated WebGL Canvas Mount */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Crisp White Radial Anime Speed Lines above ~72 km/h */}
      {hud.phase === 'playing' && (
        <SpeedLinesOverlay intensity={hud.speedLineIntensity} />
      )}

      {/* TITLE SCREEN OVERLAY (Atmospheric live coastal view unobstructed) */}
      {hud.phase === 'title' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-7 sm:p-11">
          {/* Subtle top-left title lockup over sky negative space */}
          <div className="pointer-events-auto max-w-md flex flex-col gap-5">
            <div>
              <svg viewBox="0 0 380 108" className="w-[310px] sm:w-[360px] h-auto drop-shadow-[0_4px_16px_rgba(12,26,64,0.58)]">
                <defs>
                  <linearGradient id="titleGold" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ffffff" />
                    <stop offset="100%" stopColor="#d9f0ff" />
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
                  fill="url(#titleGold)"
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
            </div>

            {/* Track Selector */}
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
                        ? 'bg-[rgba(16,32,64,0.82)] border-[#ffd447] text-white shadow-lg'
                        : 'bg-[rgba(16,32,64,0.48)] border-white/25 text-white/85 hover:bg-[rgba(16,32,64,0.68)]'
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

            {/* Start CTA */}
            <div className="flex items-center gap-3">
              <button
                onClick={() => engineRef.current?.startRace()}
                className="cursor-pointer inline-flex items-center gap-2.5 px-7 py-3 rounded-lg bg-[#ffd43b] hover:bg-[#ffe066] active:scale-[0.98] text-[#142038] font-black text-lg italic tracking-wide shadow-[0_6px_20px_rgba(12,24,52,0.45)] transition-transform"
              >
                <Play className="w-5 h-5 fill-[#142038]" />
                Ride
              </button>
              <button
                onClick={() => engineRef.current?.toggleMute()}
                aria-label="Toggle sound"
                className="cursor-pointer inline-flex items-center justify-center w-11 h-11 rounded-lg bg-[rgba(14,28,58,0.58)] hover:bg-[rgba(14,28,58,0.78)] text-white border border-white/25 transition-colors"
              >
                {hud.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {/* Flat control hint line bottom-left */}
          <div className="text-white/95 text-xs font-semibold tracking-wide hud-shadow flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1"><KeyCap>←</KeyCap><KeyCap>→</KeyCap> steer</span>
            <span className="inline-flex items-center gap-1"><KeyCap>W</KeyCap> speed up</span>
            <span className="inline-flex items-center gap-1"><KeyCap>Space</KeyCap> slide in corners</span>
            <span className="inline-flex items-center gap-1"><KeyCap>J</KeyCap> jump</span>
            <span className="inline-flex items-center gap-1 opacity-80">Enter / Space to start</span>
          </div>
        </div>
      )}

      {/* ACTIVE ARCADE HUD */}
      {(hud.phase === 'playing' || hud.phase === 'paused') && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4 sm:p-5">
          {/* TOP ROW */}
          <div className="flex items-start justify-between gap-2">
            {/* Top-left: Bold run timer & rival gap */}
            <div className="flex flex-col">
              <div className="text-white font-black italic text-3xl sm:text-[34px] leading-none tabular-nums hud-shadow">
                {formatRaceTime(hud.timeSec)}
              </div>
              <div className="text-white/95 font-bold text-xs sm:text-[13px] mt-1 tracking-tight tabular-nums hud-shadow">
                {gapText}
              </div>
            </div>

            {/* Top-center: Compact translucent control hint pill bar */}
            <div className="hidden md:flex items-center gap-3 px-3.5 py-1.5 rounded-full bg-[rgba(12,24,48,0.46)] border border-white/20 text-white text-[12px] font-semibold">
              <span className="inline-flex items-center gap-1"><KeyCap>←</KeyCap><KeyCap>→</KeyCap> steer</span>
              <span className="inline-flex items-center gap-1"><KeyCap>W</KeyCap> speed up</span>
              <span className="inline-flex items-center gap-1"><KeyCap>Space</KeyCap> slide in corners</span>
              <span className="inline-flex items-center gap-1"><KeyCap>J</KeyCap> jump</span>
            </div>

            {/* Top-right: Audio, Pause button & crisp white spline minimap */}
            <div className="flex items-start gap-2.5">
              <div className="pointer-events-auto flex items-center gap-1.5 mt-0.5">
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

          {/* CENTER-TOP POPUPS (Past Ren +250, Slide +240, Big kickflip +150, Over the cones +480 x2, Close pass +120...) */}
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
            {/* Bottom-left: Large italic bold speedometer */}
            <div className="flex items-baseline gap-1.5">
              <span className="text-white font-black italic text-5xl sm:text-[62px] leading-none tabular-nums hud-shadow-heavy">
                {hud.speedKmh}
              </span>
              <span className="text-white/95 font-bold text-sm sm:text-base tracking-tight hud-shadow">
                km/h
              </span>
            </div>

            {/* Bottom-right: Score total & golden combo badge */}
            <div className="flex items-baseline gap-2.5">
              {hud.combo > 1 && (
                <span className="font-black italic text-2xl sm:text-3xl text-[#ffd840] hud-shadow-heavy tabular-nums">
                  x{hud.combo}
                </span>
              )}
              <span className="text-white font-black italic text-4xl sm:text-[48px] leading-none tabular-nums hud-shadow-heavy">
                {hud.score.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Touch Controls (shown only on coarse-pointer / mobile screens) */}
          <div className="pointer-events-auto sm:hidden absolute bottom-20 left-3 right-3 flex justify-between items-end opacity-80">
            <div className="flex gap-2">
              <button
                onPointerDown={() => engineRef.current?.setTouchInput('left', true)}
                onPointerUp={() => engineRef.current?.setTouchInput('left', false)}
                onPointerCancel={() => engineRef.current?.setTouchInput('left', false)}
                onPointerLeave={() => engineRef.current?.setTouchInput('left', false)}
                className="w-12 h-12 rounded-full bg-[rgba(12,24,48,0.6)] border border-white/30 text-white font-bold text-lg"
              >
                ←
              </button>
              <button
                onPointerDown={() => engineRef.current?.setTouchInput('right', true)}
                onPointerUp={() => engineRef.current?.setTouchInput('right', false)}
                onPointerCancel={() => engineRef.current?.setTouchInput('right', false)}
                onPointerLeave={() => engineRef.current?.setTouchInput('right', false)}
                className="w-12 h-12 rounded-full bg-[rgba(12,24,48,0.6)] border border-white/30 text-white font-bold text-lg"
              >
                →
              </button>
            </div>
            <div className="flex gap-2">
              <button
                onPointerDown={() => engineRef.current?.setTouchInput('slide', true)}
                onPointerUp={() => engineRef.current?.setTouchInput('slide', false)}
                onPointerCancel={() => engineRef.current?.setTouchInput('slide', false)}
                onPointerLeave={() => engineRef.current?.setTouchInput('slide', false)}
                className="px-3.5 h-12 rounded-full bg-[rgba(12,24,48,0.6)] border border-white/30 text-white font-bold text-xs"
              >
                SLIDE
              </button>
              <button
                onPointerDown={() => engineRef.current?.triggerJump()}
                className="px-3.5 h-12 rounded-full bg-[#ffd43b] text-[#142038] font-black text-xs"
              >
                JUMP
              </button>
            </div>
          </div>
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

      {/* FINISH SCREEN OVERLAY (Left-aligned translucent UI over live Torii victory animation!) */}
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
    </div>
  );
}
