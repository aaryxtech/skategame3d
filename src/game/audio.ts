// Procedural Web Audio API synthesizer for wind rush, wet wheel hiss, puddle splash,
// slide scrub, jump pop, trick chimes, collision impact, victory fanfare, and optional anime groove.

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private unlocked = false;

  // Continuous nodes
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private wheelGain: GainNode | null = null;
  private wheelFilter: BiquadFilterNode | null = null;
  private splashGain: GainNode | null = null;
  private splashFilter: BiquadFilterNode | null = null;
  private slideGain: GainNode | null = null;
  private slideFilter: BiquadFilterNode | null = null;
  private musicGain: GainNode | null = null;

  // Groove scheduler
  private grooveTimer: number | null = null;
  private grooveStep = 0;
  private musicActive = false;

  private noiseBuffer: AudioBuffer | null = null;

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.7;
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createWhiteNoiseBuffer(this.ctx, 2.0);
      this.setupContinuousLayers();
      this.setupMusicLayer();
      this.unlocked = true;
    } catch {
      // Ignore Web Audio errors on restricted devices
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const t = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.7, t, 0.04);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createLoopingNoise(filterType: BiquadFilterType, freq: number, q: number): { gain: GainNode; filter: BiquadFilterNode } {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain!);
    src.start();
    return { gain, filter };
  }

  private setupContinuousLayers(): void {
    const wind = this.createLoopingNoise('bandpass', 420, 1.1);
    this.windGain = wind.gain;
    this.windFilter = wind.filter;

    const wheel = this.createLoopingNoise('bandpass', 950, 0.85);
    this.wheelGain = wheel.gain;
    this.wheelFilter = wheel.filter;

    const splash = this.createLoopingNoise('highpass', 1800, 0.7);
    this.splashGain = splash.gain;
    this.splashFilter = splash.filter;

    const slide = this.createLoopingNoise('bandpass', 1450, 1.6);
    this.slideGain = slide.gain;
    this.slideFilter = slide.filter;
  }

  private setupMusicLayer(): void {
    if (!this.ctx || !this.masterGain) return;
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.2;
    this.musicGain.connect(this.masterGain);
  }

  setMusicActive(active: boolean): void {
    if (this.musicActive === active) return;
    this.musicActive = active;
    if (active && this.unlocked) {
      this.startGroove();
    } else {
      this.stopGroove();
    }
  }

  private startGroove(): void {
    if (this.grooveTimer !== null) return;
    const stepMs = 136; // ~110 BPM sixteenth feel (bright upbeat coastal anime tempo)
    const chords: number[][] = [
      [261.63, 329.63, 392.0, 493.88], // Cmaj7
      [220.0, 261.63, 329.63, 392.0],  // Am7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [196.0, 246.94, 293.66, 392.0],  // G6
    ];
    const bassNotes = [130.81, 110.0, 87.31, 98.0];
    const arpPattern = [0, 2, 1, 3, 2, 3, 1, 2];

    this.grooveTimer = window.setInterval(() => {
      if (!this.ctx || !this.musicGain || !this.musicActive || this.muted || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const bar = Math.floor(this.grooveStep / 16) % chords.length;
      const stepInBar = this.grooveStep % 16;
      const chord = chords[bar];

      // Warm electric-piano style chord stab on beat 1 & 3 (0, 8)
      if (stepInBar === 0 || stepInBar === 6) {
        chord.forEach((freq) => {
          this.playTone(freq, 'triangle', 0.34, 0.055, now, this.musicGain!);
        });
      }

      // Soft pulsing bass on beats
      if (stepInBar % 4 === 0) {
        this.playTone(bassNotes[bar], 'sine', 0.24, 0.14, now, this.musicGain!);
      }

      // Sparkling coastal pluck arpeggio
      if (stepInBar % 2 === 0) {
        const note = chord[arpPattern[(stepInBar / 2) % arpPattern.length]] * 2;
        this.playTone(note, 'sine', 0.14, 0.045, now, this.musicGain!);
      }

      // Crisp gentle shaker hi-hat
      if (stepInBar % 2 === 1 && this.noiseBuffer) {
        const n = this.ctx.createBufferSource();
        n.buffer = this.noiseBuffer;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 6800;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.025, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
        n.connect(hp);
        hp.connect(g);
        g.connect(this.musicGain);
        n.start(now);
        n.stop(now + 0.05);
      }

      // Soft kick on 0, 8
      if (stepInBar === 0 || stepInBar === 8 || stepInBar === 12) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(118, now);
        osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
        g.gain.setValueAtTime(0.16, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.connect(g);
        g.connect(this.musicGain);
        osc.start(now);
        osc.stop(now + 0.12);
      }

      this.grooveStep = (this.grooveStep + 1) % 64;
    }, stepMs);
  }

  private stopGroove(): void {
    if (this.grooveTimer !== null) {
      window.clearInterval(this.grooveTimer);
      this.grooveTimer = null;
    }
  }

  private playTone(
    freq: number,
    type: OscillatorType,
    duration: number,
    volume: number,
    startTime: number,
    dest: AudioNode,
    endFreq?: number
  ): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(volume, startTime + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(g);
    g.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  updateContinuous(params: {
    active: boolean;
    speedKmh: number;
    inPuddle: boolean;
    sliding: boolean;
    airborne: boolean;
  }): void {
    if (!this.ctx || !this.windGain || !this.windFilter || !this.wheelGain || !this.wheelFilter || !this.splashGain || !this.splashFilter || !this.slideGain || !this.slideFilter) {
      return;
    }
    const t = this.ctx.currentTime;
    if (!params.active) {
      this.windGain.gain.setTargetAtTime(0.01, t, 0.08);
      this.wheelGain.gain.setTargetAtTime(0, t, 0.08);
      this.splashGain.gain.setTargetAtTime(0, t, 0.08);
      this.slideGain.gain.setTargetAtTime(0, t, 0.08);
      return;
    }

    const s = Math.min(1.2, Math.max(0, params.speedKmh / 95));
    const grounded = params.airborne ? 0 : 1;

    // Wind rush scales strongly with speed
    this.windFilter.frequency.setTargetAtTime(280 + s * 1450, t, 0.05);
    this.windGain.gain.setTargetAtTime(0.025 + Math.pow(s, 1.4) * 0.2, t, 0.05);

    // Wet urethane wheel roll hiss
    this.wheelFilter.frequency.setTargetAtTime(700 + s * 1100, t, 0.05);
    this.wheelGain.gain.setTargetAtTime(grounded * (0.015 + s * 0.095), t, 0.04);

    // Bright splashing spray inside puddles
    this.splashFilter.frequency.setTargetAtTime(1400 + s * 1300, t, 0.04);
    this.splashGain.gain.setTargetAtTime(grounded * (params.inPuddle ? 0.09 + s * 0.16 : 0), t, 0.04);

    // Lateral board slide scrub
    this.slideFilter.frequency.setTargetAtTime(1000 + s * 1100, t, 0.04);
    this.slideGain.gain.setTargetAtTime(grounded * (params.sliding ? 0.08 + s * 0.15 : 0), t, 0.04);
  }

  playJump(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Crisp skateboard tail wood pop
    this.playTone(195, 'triangle', 0.09, 0.28, now, this.masterGain, 72);
    this.playTone(460, 'sine', 0.11, 0.1, now, this.masterGain, 1100);
    // Air swoosh
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(520, now);
      bp.frequency.exponentialRampToValueAtTime(2200, now + 0.18);
      bp.Q.value = 1.8;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.14, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      n.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      n.start(now);
      n.stop(now + 0.24);
    }
  }

  playLand(inPuddle: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    this.playTone(115, 'sine', 0.08, 0.24, now, this.masterGain, 48);
    if (inPuddle && this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1200;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      n.connect(hp);
      hp.connect(g);
      g.connect(this.masterGain);
      n.start(now);
      n.stop(now + 0.28);
    }
  }

  playChime(combo = 1, overtake = false): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const pitchBoost = Math.min(1.5, 1 + (combo - 1) * 0.12);
    const notes = overtake ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880.0];
    notes.forEach((n, idx) => {
      this.playTone(n * pitchBoost, 'sine', 0.28, 0.12, now + idx * 0.055, this.masterGain!);
      this.playTone(n * pitchBoost * 2, 'triangle', 0.18, 0.04, now + idx * 0.055, this.masterGain!);
    });
  }

  playCrash(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    this.playTone(140, 'sawtooth', 0.18, 0.26, now, this.masterGain, 38);
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, now);
      lp.frequency.exponentialRampToValueAtTime(140, now + 0.22);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      n.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      n.start(now);
      n.stop(now + 0.26);
    }
  }

  playVictory(won: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const chord = won ? [523.25, 659.25, 783.99, 1046.5, 1318.5] : [440, 523.25, 659.25];
    chord.forEach((freq, i) => {
      this.playTone(freq, 'triangle', 0.7, 0.12, now + i * 0.08, this.masterGain!);
      this.playTone(freq * 1.003, 'sine', 0.85, 0.08, now + i * 0.08, this.masterGain!);
    });
  }

  dispose(): void {
    this.stopGroove();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
