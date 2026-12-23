import type { Biome } from './types';

/**
 * Pure Web Audio synthesizer with eight distinct biome instrument ensembles
 * plus consonant cross-biome duets (zero external audio files):
 * - caves:    Warm marimba (A natural minor)
 * - ice:      Piano + xylophone (C major pentatonic)
 * - forest:   Breathy flute + warm bowed violin (G major pentatonic)
 * - temple:   Temple drums + formant-filtered cathedral choir (E minor / Phrygian)
 * - desert:   Plucked oud/harp + warm hand drum (D Dorian)
 * - space:    Glass bell / celesta + ethereal space pad (C Lydian)
 * - swamp:    Hollow wooden percussion + warm bassoon/raindrop pluck (E Dorian)
 * - tidepool: Tropical steel pan / kalimba + airy ocean shimmer (F major pentatonic)
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;

  // Biome scales
  private readonly cavesHz = [440.0, 493.88, 523.25, 587.33, 659.25, 698.46, 783.99, 880.0]; // A minor
  private readonly iceHz = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51]; // C maj pent
  private readonly forestHz = [392.0, 440.0, 493.88, 587.33, 659.25, 783.99, 880.0, 987.77]; // G maj pent
  private readonly templeDrumHz = [130.81, 146.83, 164.81, 174.61, 196.0, 164.81, 146.83, 123.47];
  private readonly desertHz = [293.66, 329.63, 349.23, 392.0, 440.0, 493.88, 523.25, 587.33]; // D Dorian
  private readonly spaceHz = [523.25, 587.33, 659.25, 739.99, 783.99, 880.0, 987.77, 1046.5]; // C Lydian
  private readonly swampHz = [246.94, 293.66, 329.63, 369.99, 392.0, 440.0, 493.88, 587.33]; // E Dorian
  private readonly tideHz = [349.23, 392.0, 440.0, 523.25, 587.33, 698.46, 783.99, 880.0]; // F maj pent
  private readonly minesHz = [196.0, 233.08, 261.63, 293.66, 349.23, 392.0, 466.16, 523.25]; // G min pent
  private readonly factoryHz = [293.66, 349.23, 392.0, 440.0, 523.25, 587.33, 698.46, 783.99]; // D min pent

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) {
      return this.noiseBuf;
    }
    const len = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    return buf;
  }

  private tone(
    freq: number,
    startOffset: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'sine',
    attack = 0.012
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private noiseBurst(
    startOffset: number,
    duration: number,
    centerHz: number,
    q: number,
    gainPeak: number,
    filterType: BiquadFilterType = 'bandpass'
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(centerHz, now);
    filter.Q.setValueAtTime(q, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  /** Ice: Bright xylophone wooden attack + singing piano body */
  private playIceNote(hz: number, startOffset: number, duration = 0.28, vol = 1): void {
    this.tone(hz * 3, startOffset, 0.055, 0.024 * vol, 'sine', 0.003);
    this.tone(hz * 4.02, startOffset, 0.032, 0.014 * vol, 'triangle', 0.003);
    this.tone(hz, startOffset, duration, 0.08 * vol, 'sine', 0.005);
    this.tone(hz * 2, startOffset, duration * 0.55, 0.022 * vol, 'triangle', 0.005);
  }

  /** Forest: Airy flute note with gentle breath transient + subtle vibrato */
  private playFluteNote(hz: number, startOffset: number, duration = 0.24, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz, now);

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.setValueAtTime(5.5, now);
    lfoGain.gain.setValueAtTime(hz * 0.005, now);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.082 * vol, now + 0.032);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    lfo.start(now);
    osc.stop(now + duration + 0.02);
    lfo.stop(now + duration + 0.02);

    this.tone(hz * 2, startOffset, duration * 0.7, 0.014 * vol, 'sine', 0.035);
    this.noiseBurst(startOffset, 0.04, Math.min(3200, hz * 2.5), 3.0, 0.014 * vol);
  }

  /** Forest: Warm bowed violin swell */
  private playViolinNote(hz: number, startOffset: number, duration = 0.42, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1650, now);
    filter.Q.setValueAtTime(0.9, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.042 * vol, now + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    filter.connect(gain);
    gain.connect(ctx.destination);

    for (const detune of [-5, 5]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(hz, now);
      osc.detune.setValueAtTime(detune, now);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + duration + 0.03);
    }
  }

  /** Temple: Punchy resonant temple drum hit */
  private playDrumHit(baseHz: number, startOffset: number, duration = 0.17, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseHz * 1.75, now);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.58, now + 0.065);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.14 * vol, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);

    this.noiseBurst(startOffset, 0.026, 900, 1.4, 0.032 * vol);
  }

  /** Temple: Resonant formant-filtered cathedral choir voice ("Ahh") */
  private playChoirNote(hz: number, startOffset: number, duration = 0.72, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.exponentialRampToValueAtTime(0.055 * vol, now + 0.11);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    masterGain.connect(ctx.destination);

    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(720, now);
    f1.Q.setValueAtTime(4.0, now);
    f1.connect(masterGain);

    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(1180, now);
    f2.Q.setValueAtTime(4.8, now);
    f2.connect(masterGain);

    for (const detune of [-7, 0, 7]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(hz, now);
      osc.detune.setValueAtTime(detune, now);
      osc.connect(f1);
      osc.connect(f2);
      osc.start(now);
      osc.stop(now + duration + 0.04);
    }
  }

  /** Desert: Warm plucked oud / harp string (swept lowpass pluck + gentle wood resonance) */
  private playOudPluck(hz: number, startOffset: number, duration = 0.28, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(hz, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(hz * 6.5, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(320, hz * 1.4), now + Math.min(0.18, duration * 0.7));
    filter.Q.setValueAtTime(1.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.085 * vol, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);

    // Warm fundamental body
    this.tone(hz, startOffset, duration * 0.9, 0.04 * vol, 'triangle', 0.004);
  }

  /** Space: Crystalline glass bell / celesta chime */
  private playSpaceBell(hz: number, startOffset: number, duration = 0.36, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.072 * vol, 'sine', 0.006);
    this.tone(hz * 2, startOffset, duration * 0.65, 0.02 * vol, 'sine', 0.006);
    this.tone(hz * 2.756, startOffset, duration * 0.32, 0.01 * vol, 'sine', 0.004);
  }

  /** Space: Soft ethereal warm synth pad */
  private playSpacePad(hz: number, startOffset: number, duration = 0.85, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.04 * vol, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    filter.connect(gain);
    gain.connect(ctx.destination);

    for (const detune of [-6, 6]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(hz, now);
      osc.detune.setValueAtTime(detune, now);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + duration + 0.04);
    }
  }

  /** Swamp: Hollow wooden kalimba / frog knock + warm reedy bassoon body */
  private playSwampWood(hz: number, startOffset: number, duration = 0.22, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.085 * vol, 'triangle', 0.005);
    this.tone(hz * 2.5, startOffset, 0.045, 0.024 * vol, 'sine', 0.003);
    this.noiseBurst(startOffset, 0.018, Math.min(1800, hz * 3.2), 3.2, 0.02 * vol);
  }

  /** Tide Pool: Bright tropical steel pan / kalimba chime with warm harmonic bloom */
  private playSteelPan(hz: number, startOffset: number, duration = 0.3, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.08 * vol, 'sine', 0.004);
    this.tone(hz * 2, startOffset, duration * 0.72, 0.03 * vol, 'sine', 0.005);
    this.tone(hz * 3.01, startOffset, duration * 0.25, 0.014 * vol, 'triangle', 0.003);
  }

  /** Mines: Warm earthy bass pizzicato + crisp pickaxe stone clack */
  private playMinesPluck(hz: number, startOffset: number, duration = 0.22, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.1 * vol, 'triangle', 0.004);
    this.tone(hz * 2, startOffset, 0.07, 0.024 * vol, 'sine', 0.003);
    this.noiseBurst(startOffset, 0.022, 1300, 2.0, 0.025 * vol);
  }

  /** Factory: Crisp warm retro synth pluck (filtered square/saw pulse) */
  private playFactorySynth(hz: number, startOffset: number, duration = 0.22, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;

    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(hz, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(hz * 5.2, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(380, hz * 1.3), now + Math.min(0.14, duration * 0.7));
    filter.Q.setValueAtTime(1.8, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.055 * vol, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private normalizeBiomes(biomes: Biome | Biome[]): Biome[] {
    return Array.isArray(biomes) ? (biomes.length > 0 ? biomes : ['caves']) : [biomes];
  }

  playMove(moveIndex: number, newlySeated: boolean, biomes: Biome | Biome[] = 'caves'): void {
    const list = this.normalizeBiomes(biomes);
    const hasIce = list.includes('ice');
    const hasForest = list.includes('forest');
    const hasTemple = list.includes('temple');
    const hasDesert = list.includes('desert');
    const hasSpace = list.includes('space');
    const hasSwamp = list.includes('swamp');
    const hasTide = list.includes('tidepool');
    const hasMines = list.includes('mines');
    const hasFactory = list.includes('factory');

    // Cross-biome duets
    if (hasIce && hasMines) {
      const hz = this.minesHz[moveIndex % this.minesHz.length];
      this.playMinesPluck(hz, 0, 0.22, 0.85);
      this.tone(hz * 4, 0, 0.05, 0.018, 'sine', 0.003);
      if (newlySeated) this.playIceNote(hz * 2, 0.025, 0.28, 0.65);
      return;
    }

    if (hasIce && hasFactory) {
      const hz = this.factoryHz[moveIndex % this.factoryHz.length];
      this.playFactorySynth(hz, 0, 0.22, 0.8);
      this.playIceNote(hz * 2, 0.01, 0.2, 0.45);
      if (newlySeated) this.playFactorySynth(hz * 1.5, 0.03, 0.28, 0.7);
      return;
    }
    if (hasIce && hasSwamp) {
      const hz = this.swampHz[moveIndex % this.swampHz.length];
      this.playSwampWood(hz, 0, 0.22, 0.85);
      this.tone(hz * 4, 0, 0.05, 0.018, 'sine', 0.003);
      if (newlySeated) this.playIceNote(hz * 2, 0.025, 0.28, 0.65);
      return;
    }

    if (hasIce && hasTide) {
      const hz = this.tideHz[moveIndex % this.tideHz.length];
      this.playSteelPan(hz, 0, 0.28, 0.85);
      this.playIceNote(hz * 2, 0.01, 0.2, 0.45);
      if (newlySeated) this.playSteelPan(hz * 1.5, 0.03, 0.34, 0.75);
      return;
    }
    if (hasIce && hasForest) {
      const hz = this.iceHz[moveIndex % this.iceHz.length];
      this.tone(hz * 3, 0, 0.05, 0.02, 'sine', 0.003);
      this.playFluteNote(hz, 0, 0.23, 0.9);
      if (newlySeated) {
        this.playIceNote(hz * 1.5, 0.025, 0.28, 0.55);
        this.playViolinNote(hz * 0.75, 0.03, 0.38, 0.8);
      }
      return;
    }

    if (hasIce && hasTemple) {
      const hz = this.iceHz[moveIndex % this.iceHz.length];
      this.playIceNote(hz, 0, 0.22, 0.82);
      this.playDrumHit(this.templeDrumHz[moveIndex % this.templeDrumHz.length], 0, 0.13, 0.55);
      if (newlySeated) {
        this.playChoirNote(523.25, 0.02, 0.42, 0.7);
      }
      return;
    }

    if (hasIce && hasDesert) {
      const hz = this.desertHz[moveIndex % this.desertHz.length];
      this.playOudPluck(hz, 0, 0.24, 0.85);
      this.tone(hz * 4, 0, 0.05, 0.018, 'sine', 0.003); // xylophone sparkle
      if (newlySeated) {
        this.playIceNote(hz * 1.5, 0.025, 0.28, 0.65);
      }
      return;
    }

    if (hasIce && hasSpace) {
      const hz = this.spaceHz[moveIndex % this.spaceHz.length];
      this.playSpaceBell(hz, 0, 0.34, 0.9);
      this.tone(hz * 3, 0, 0.045, 0.016, 'sine', 0.003);
      if (newlySeated) {
        this.playSpacePad(hz * 0.5, 0.02, 0.55, 0.9);
      }
      return;
    }

    if (hasSpace && hasDesert) {
      const hz = this.desertHz[moveIndex % this.desertHz.length];
      this.playOudPluck(hz, 0, 0.25, 0.8);
      this.playSpaceBell(hz * 2, 0.01, 0.3, 0.55);
      if (newlySeated) {
        this.playSpacePad(hz, 0.02, 0.55, 0.95);
      }
      return;
    }

    // Single biomes
    if (hasIce) {
      const hz = this.iceHz[moveIndex % this.iceHz.length];
      this.playIceNote(hz, 0, 0.24, 0.95);
      if (newlySeated) {
        this.playIceNote(hz * 1.5, 0.035, 0.28, 0.65);
      }
      return;
    }

    if (hasForest) {
      const hz = this.forestHz[moveIndex % this.forestHz.length];
      this.playFluteNote(hz, 0, 0.22, 1.0);
      if (newlySeated) {
        this.playViolinNote(hz * 0.75, 0.02, 0.36, 0.9);
      }
      return;
    }

    if (hasTemple) {
      const hz = this.templeDrumHz[moveIndex % this.templeDrumHz.length];
      this.playDrumHit(hz, 0, 0.16, 0.95);
      if (newlySeated) {
        this.playChoirNote(329.63, 0.02, 0.45, 0.85);
        this.playChoirNote(493.88, 0.03, 0.45, 0.6);
      }
      return;
    }

    if (hasDesert) {
      const hz = this.desertHz[moveIndex % this.desertHz.length];
      this.playOudPluck(hz, 0, 0.26, 1.0);
      this.noiseBurst(0, 0.022, 1400, 1.5, 0.015);
      if (newlySeated) {
        this.playOudPluck(hz * 1.5, 0.03, 0.3, 0.75);
      }
      return;
    }

    if (hasSpace) {
      const hz = this.spaceHz[moveIndex % this.spaceHz.length];
      this.playSpaceBell(hz, 0, 0.36, 1.0);
      if (newlySeated) {
        this.playSpacePad(hz * 0.5, 0.02, 0.6, 0.95);
      }
      return;
    }

    if (hasSwamp) {
      const hz = this.swampHz[moveIndex % this.swampHz.length];
      this.playSwampWood(hz, 0, 0.22, 1.0);
      if (newlySeated) {
        this.playSwampWood(hz * 1.5, 0.03, 0.26, 0.75);
      }
      return;
    }

    if (hasTide) {
      const hz = this.tideHz[moveIndex % this.tideHz.length];
      this.playSteelPan(hz, 0, 0.3, 1.0);
      if (newlySeated) {
        this.playSteelPan(hz * 1.5, 0.03, 0.35, 0.75);
      }
      return;
    }

    if (hasMines) {
      const hz = this.minesHz[moveIndex % this.minesHz.length];
      this.playMinesPluck(hz, 0, 0.24, 1.0);
      if (newlySeated) this.playMinesPluck(hz * 1.5, 0.03, 0.28, 0.75);
      return;
    }

    if (hasFactory) {
      const hz = this.factoryHz[moveIndex % this.factoryHz.length];
      this.playFactorySynth(hz, 0, 0.22, 1.0);
      if (newlySeated) this.playFactorySynth(hz * 1.5, 0.03, 0.28, 0.75);
      return;
    }

    // Caves: warm A-minor marimba
    const hz = this.cavesHz[moveIndex % this.cavesHz.length];
    this.tone(hz, 0, 0.16, 0.09, 'sine');
    this.tone(hz * 2, 0, 0.09, 0.025, 'triangle');
    if (newlySeated) {
      this.tone(hz * 1.5, 0.03, 0.14, 0.045, 'sine');
    }
  }

  /** Temple: Crisp crumbling brick crack + deep temple drum boom */
  playShatter(): void {
    this.playDrumHit(105, 0, 0.24, 1.2);
    this.noiseBurst(0, 0.09, 1800, 1.2, 0.075, 'bandpass');
    this.noiseBurst(0.025, 0.11, 3200, 1.8, 0.045, 'highpass');
  }

  /** Swamp: Gentle liquid water-drop plop when a lily pad sinks */
  playSink(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(210, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.15);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
    this.noiseBurst(0.01, 0.06, 1100, 2.5, 0.025, 'bandpass');
  }

  /** Tide Pool: Soft rippling water drift shimmer */
  playDrift(): void {
    this.noiseBurst(0, 0.12, 1600, 2.2, 0.024, 'bandpass');
    this.playSteelPan(698.46, 0.015, 0.18, 0.52);
  }

  /** Mines: Heavy grinding stone shove thud */
  playBoulderPush(): void {
    this.playDrumHit(92, 0, 0.19, 1.05);
    this.noiseBurst(0, 0.11, 650, 1.3, 0.055, 'bandpass');
  }

  /** Factory: Crisp mechanical relay click & chime */
  playGateToggle(opened: boolean): void {
    this.noiseBurst(0, 0.03, 2400, 2.0, 0.04, 'bandpass');
    this.playFactorySynth(opened ? 587.33 : 392.0, 0, 0.16, 0.85);
    this.playFactorySynth(opened ? 880.0 : 293.66, 0.045, 0.18, 0.7);
  }

  playBlocked(biomes: Biome | Biome[] = 'caves'): void {
    const list = this.normalizeBiomes(biomes);
    if (list.includes('temple') || list.includes('mines')) {
      this.playDrumHit(82, 0, 0.11, 0.65);
    } else if (list.includes('factory')) {
      this.playFactorySynth(146.83, 0, 0.09, 0.65);
    } else if (list.includes('desert')) {
      this.playDrumHit(140, 0, 0.08, 0.5);
    } else if (list.includes('forest')) {
      this.tone(196, 0, 0.09, 0.055, 'triangle');
    } else if (list.includes('space')) {
      this.tone(185, 0, 0.1, 0.05, 'sine');
    } else if (list.includes('swamp')) {
      this.playSwampWood(164.81, 0, 0.1, 0.6);
    } else if (list.includes('tidepool')) {
      this.tone(220, 0, 0.09, 0.055, 'sine');
    } else {
      this.tone(145, 0, 0.09, 0.07, 'triangle');
    }
  }

  playUndo(biomes: Biome | Biome[] = 'caves'): void {
    const list = this.normalizeBiomes(biomes);
    if (list.includes('temple')) {
      this.playDrumHit(110, 0, 0.1, 0.55);
    } else if (list.includes('forest')) {
      this.playFluteNote(392, 0, 0.13, 0.6);
    } else if (list.includes('desert')) {
      this.playOudPluck(293.66, 0, 0.15, 0.6);
    } else if (list.includes('space')) {
      this.playSpaceBell(392, 0, 0.16, 0.55);
    } else if (list.includes('swamp')) {
      this.playSwampWood(293.66, 0, 0.13, 0.6);
    } else if (list.includes('tidepool')) {
      this.playSteelPan(392, 0, 0.15, 0.55);
    } else if (list.includes('mines')) {
      this.playMinesPluck(196, 0, 0.13, 0.6);
    } else if (list.includes('factory')) {
      this.playFactorySynth(293.66, 0, 0.12, 0.55);
    } else {
      this.tone(329.63, 0, 0.1, 0.055, 'sine');
    }
  }

  playWin(isPerfect: boolean, biomes: Biome | Biome[] = 'caves'): void {
    const list = this.normalizeBiomes(biomes);
    const hasIce = list.includes('ice');
    const hasForest = list.includes('forest');
    const hasTemple = list.includes('temple');
    const hasDesert = list.includes('desert');
    const hasSpace = list.includes('space');
    const hasSwamp = list.includes('swamp');
    const hasTide = list.includes('tidepool');
    const hasMines = list.includes('mines');
    const hasFactory = list.includes('factory');

    if (hasIce && hasMines) {
      const notes = isPerfect ? [196.0, 261.63, 293.66, 392.0, 523.25] : [196.0, 261.63, 293.66, 392.0];
      notes.forEach((hz, i) => {
        this.playMinesPluck(hz, i * 0.07, 0.36, 0.85);
        this.playIceNote(hz * 2, i * 0.07 + 0.02, 0.32, 0.55);
      });
      return;
    }

    if (hasIce && hasFactory) {
      const notes = isPerfect ? [293.66, 392.0, 440.0, 587.33, 783.99] : [293.66, 392.0, 440.0, 587.33];
      notes.forEach((hz, i) => {
        this.playFactorySynth(hz, i * 0.068, 0.36, 0.8);
        this.playIceNote(hz * 2, i * 0.068 + 0.02, 0.32, 0.5);
      });
      return;
    }

    if (hasIce && hasSwamp) {
      const notes = isPerfect ? [329.63, 392.0, 493.88, 659.25, 783.99] : [329.63, 392.0, 493.88, 659.25];
      notes.forEach((hz, i) => {
        this.playSwampWood(hz, i * 0.07, 0.36, 0.85);
        this.playIceNote(hz * 2, i * 0.07 + 0.02, 0.34, 0.55);
      });
      return;
    }

    if (hasIce && hasTide) {
      const notes = isPerfect ? [349.23, 440.0, 523.25, 698.46, 880.0] : [349.23, 440.0, 523.25, 698.46];
      notes.forEach((hz, i) => {
        this.playSteelPan(hz, i * 0.068, 0.44, 0.85);
        this.playIceNote(hz * 2, i * 0.068 + 0.02, 0.32, 0.5);
      });
      return;
    }

    if (hasIce && hasForest) {
      this.playViolinNote(523.25, 0.02, 0.9, 0.85);
      this.playViolinNote(783.99, 0.06, 0.9, 0.75);
      const notes = isPerfect ? [523.25, 659.25, 783.99, 1046.5, 1318.51] : [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((hz, i) => {
        this.playIceNote(hz, i * 0.07, 0.42, 0.82);
        if (i >= 1) this.playFluteNote(hz, i * 0.07 + 0.02, 0.32, 0.65);
      });
      return;
    }

    if (hasIce && hasTemple) {
      this.playDrumHit(110, 0, 0.2, 0.9);
      this.playDrumHit(146.83, 0.09, 0.24, 1.0);
      const notes = isPerfect ? [523.25, 659.25, 783.99, 1046.5] : [523.25, 659.25, 783.99];
      notes.forEach((hz, i) => this.playIceNote(hz, i * 0.07, 0.42, 0.85));
      [261.63, 392.0, 523.25].forEach((hz, i) => this.playChoirNote(hz, 0.08 + i * 0.04, 0.95, 0.8));
      return;
    }

    if (hasIce && hasDesert) {
      const notes = isPerfect ? [293.66, 349.23, 440.0, 587.33, 659.25] : [293.66, 349.23, 440.0, 587.33];
      notes.forEach((hz, i) => {
        this.playOudPluck(hz, i * 0.07, 0.42, 0.9);
        this.playIceNote(hz * 2, i * 0.07 + 0.02, 0.36, 0.55);
      });
      return;
    }

    if (hasIce && hasSpace) {
      this.playSpacePad(261.63, 0.03, 1.05, 0.95);
      this.playSpacePad(392.0, 0.07, 1.05, 0.85);
      const notes = isPerfect ? [523.25, 659.25, 739.99, 987.77, 1046.5] : [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((hz, i) => {
        this.playSpaceBell(hz, i * 0.075, 0.5, 0.85);
        this.playIceNote(hz, i * 0.075, 0.35, 0.5);
      });
      return;
    }

    if (hasSpace && hasDesert) {
      this.playSpacePad(293.66, 0.03, 1.0, 0.9);
      this.playSpacePad(440.0, 0.08, 1.0, 0.8);
      const notes = isPerfect ? [293.66, 440.0, 587.33, 659.25, 880.0] : [293.66, 440.0, 587.33, 659.25];
      notes.forEach((hz, i) => {
        this.playOudPluck(hz, i * 0.07, 0.4, 0.85);
        if (i >= 1) this.playSpaceBell(hz * 2, i * 0.07 + 0.02, 0.45, 0.65);
      });
      return;
    }

    if (hasIce) {
      const notes = isPerfect ? [523.25, 659.25, 783.99, 1046.5, 1318.51] : [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((hz, i) => this.playIceNote(hz, i * 0.065, 0.44, isPerfect ? 1.05 : 0.9));
      return;
    }

    if (hasForest) {
      this.playViolinNote(392.0, 0.02, 0.85, 0.95);
      this.playViolinNote(587.33, 0.06, 0.85, 0.85);
      if (isPerfect) this.playViolinNote(783.99, 0.1, 0.9, 0.75);
      const fluteNotes = isPerfect ? [493.88, 587.33, 783.99, 987.77] : [493.88, 587.33, 783.99];
      fluteNotes.forEach((hz, i) => this.playFluteNote(hz, i * 0.08, 0.36, 0.95));
      return;
    }

    if (hasTemple) {
      this.playDrumHit(110, 0, 0.2, 1.0);
      this.playDrumHit(146.83, 0.08, 0.22, 1.05);
      this.playDrumHit(98.0, 0.16, 0.32, 1.25);

      const chord = isPerfect ? [164.81, 246.94, 329.63, 415.3, 659.25] : [164.81, 246.94, 329.63, 392.0];
      chord.forEach((hz, i) => this.playChoirNote(hz, 0.08 + i * 0.04, isPerfect ? 1.15 : 0.95, 0.95));
      return;
    }

    if (hasDesert) {
      const notes = isPerfect ? [293.66, 349.23, 440.0, 523.25, 587.33] : [293.66, 349.23, 440.0, 587.33];
      notes.forEach((hz, i) => this.playOudPluck(hz, i * 0.07, 0.46, isPerfect ? 1.05 : 0.92));
      this.playDrumHit(146.83, 0, 0.15, 0.7);
      this.playDrumHit(196.0, 0.14, 0.18, 0.75);
      return;
    }

    if (hasSpace) {
      this.playSpacePad(261.63, 0.02, 1.1, 1.0);
      this.playSpacePad(392.0, 0.06, 1.1, 0.9);
      if (isPerfect) this.playSpacePad(493.88, 0.1, 1.15, 0.85);
      const bells = isPerfect ? [523.25, 659.25, 739.99, 987.77, 1046.5] : [523.25, 659.25, 783.99, 1046.5];
      bells.forEach((hz, i) => this.playSpaceBell(hz, i * 0.08, 0.52, 0.95));
      return;
    }

    if (hasSwamp) {
      const notes = isPerfect ? [246.94, 329.63, 392.0, 493.88, 659.25] : [246.94, 329.63, 392.0, 493.88];
      notes.forEach((hz, i) => this.playSwampWood(hz, i * 0.075, 0.4, isPerfect ? 1.05 : 0.92));
      return;
    }

    if (hasTide) {
      const notes = isPerfect ? [349.23, 440.0, 523.25, 698.46, 880.0] : [349.23, 440.0, 523.25, 698.46];
      notes.forEach((hz, i) => this.playSteelPan(hz, i * 0.07, 0.48, isPerfect ? 1.05 : 0.92));
      this.noiseBurst(0.02, 0.18, 1500, 2.0, 0.018, 'bandpass');
      return;
    }

    if (hasMines) {
      const notes = isPerfect ? [196.0, 261.63, 293.66, 392.0, 523.25] : [196.0, 261.63, 293.66, 392.0];
      notes.forEach((hz, i) => this.playMinesPluck(hz, i * 0.075, 0.42, isPerfect ? 1.05 : 0.92));
      return;
    }

    if (hasFactory) {
      const notes = isPerfect ? [293.66, 392.0, 440.0, 587.33, 783.99] : [293.66, 392.0, 440.0, 587.33];
      notes.forEach((hz, i) => this.playFactorySynth(hz, i * 0.068, 0.42, isPerfect ? 1.0 : 0.9));
      return;
    }

    // Caves marimba win arpeggio
    const notes = isPerfect ? [440, 523.25, 659.25, 880, 1046.5] : [440, 523.25, 659.25, 880];
    notes.forEach((hz, i) => {
      this.tone(hz, i * 0.065, 0.36, isPerfect ? 0.1 : 0.08, 'sine');
      this.tone(hz * 2, i * 0.065, 0.18, 0.02, 'triangle');
    });
  }
}

export const sound = new SoundEngine();
