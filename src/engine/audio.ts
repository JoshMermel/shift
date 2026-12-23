import type { Biome } from './types';

/**
 * Pure Web Audio synthesizer with four distinct biome instrument ensembles
 * (zero external audio files):
 * - classic: Warm marimba (A natural minor)
 * - ice:     Piano + xylophone (C major pentatonic)
 * - forest:  Breathy flute + warm bowed violin (G major pentatonic)
 * - volcano: Taiko drums + formant-filtered cathedral choir (E minor / Phrygian)
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;

  // Biome scales
  private readonly classicHz = [440.0, 493.88, 523.25, 587.33, 659.25, 698.46, 783.99, 880.0]; // A minor
  private readonly iceHz = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51]; // C maj pent
  private readonly forestHz = [392.0, 440.0, 493.88, 587.33, 659.25, 783.99, 880.0, 987.77]; // G maj pent
  private readonly volcanoDrumHz = [130.81, 146.83, 164.81, 174.61, 196.0, 164.81, 146.83, 123.47]; // Deep taiko pitches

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

  /** Ice: Bright xylophone wooden attack + singing piano chord body */
  private playIceNote(hz: number, startOffset: number, duration = 0.28, vol = 1): void {
    // Xylophone mallet ping (short bright 3rd + 4th harmonic)
    this.tone(hz * 3, startOffset, 0.055, 0.024 * vol, 'sine', 0.003);
    this.tone(hz * 4.02, startOffset, 0.032, 0.014 * vol, 'triangle', 0.003);
    // Warm piano fundamental + gentle 2nd harmonic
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

    // Gentle airy 2nd harmonic + breath puff
    this.tone(hz * 2, startOffset, duration * 0.7, 0.014 * vol, 'sine', 0.035);
    this.noiseBurst(startOffset, 0.04, Math.min(3200, hz * 2.5), 3.0, 0.014 * vol);
  }

  /** Forest: Warm bowed violin swell (detuned sawtooth pair through lowpass) */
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

  /** Volcano: Punchy resonant taiko / tom drum hit */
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

    // Crisp stick transient
    this.noiseBurst(startOffset, 0.026, 900, 1.4, 0.032 * vol);
  }

  /** Volcano: Resonant formant-filtered cathedral choir voice ("Ahh") */
  private playChoirNote(hz: number, startOffset: number, duration = 0.72, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.exponentialRampToValueAtTime(0.055 * vol, now + 0.11);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    masterGain.connect(ctx.destination);

    // Parallel "Ahh" vowel formants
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

  private normalizeBiomes(biomes: Biome | Biome[]): Biome[] {
    return Array.isArray(biomes) ? (biomes.length > 0 ? biomes : ['classic']) : [biomes];
  }

  playMove(moveIndex: number, newlySeated: boolean, biomes: Biome | Biome[] = 'classic'): void {
    const list = this.normalizeBiomes(biomes);
    const hasIce = list.includes('ice');
    const hasForest = list.includes('forest');
    const hasVolcano = list.includes('volcano');

    // Cross-biome hybrid: Ice + Forest duet (xylophone sparkle + airy flute in consonant C maj pentatonic!)
    if (hasIce && hasForest) {
      const hz = this.iceHz[moveIndex % this.iceHz.length];
      // Bright xylophone mallet transient + warm breathy flute body
      this.tone(hz * 3, 0, 0.05, 0.02, 'sine', 0.003);
      this.tone(hz * 4.02, 0, 0.03, 0.012, 'triangle', 0.003);
      this.playFluteNote(hz, 0, 0.23, 0.9);
      if (newlySeated) {
        this.playIceNote(hz * 1.5, 0.025, 0.28, 0.55);
        this.playViolinNote(hz * 0.75, 0.03, 0.38, 0.8);
      }
      return;
    }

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

    if (hasVolcano) {
      const hz = this.volcanoDrumHz[moveIndex % this.volcanoDrumHz.length];
      this.playDrumHit(hz, 0, 0.16, 0.95);
      if (newlySeated) {
        // Dramatic choir fifth swell when locking onto a volcanic goal
        this.playChoirNote(329.63, 0.02, 0.45, 0.85);
        this.playChoirNote(493.88, 0.03, 0.45, 0.6);
      }
      return;
    }

    // Classic: warm A-minor marimba
    const hz = this.classicHz[moveIndex % this.classicHz.length];
    this.tone(hz, 0, 0.16, 0.09, 'sine');
    this.tone(hz * 2, 0, 0.09, 0.025, 'triangle');
    if (newlySeated) {
      this.tone(hz * 1.5, 0.03, 0.14, 0.045, 'sine');
    }
  }

  /** Volcano: Crisp volcanic rock crack + sub-taiko boom when shattering cracked obsidian */
  playShatter(): void {
    this.playDrumHit(105, 0, 0.24, 1.2);
    this.noiseBurst(0, 0.09, 1800, 1.2, 0.075, 'bandpass');
    this.noiseBurst(0.025, 0.11, 3200, 1.8, 0.045, 'highpass');
  }

  playBlocked(biomes: Biome | Biome[] = 'classic'): void {
    const list = this.normalizeBiomes(biomes);
    if (list.includes('volcano')) {
      this.playDrumHit(82, 0, 0.11, 0.65);
    } else if (list.includes('forest')) {
      this.tone(196, 0, 0.09, 0.055, 'triangle');
    } else {
      this.tone(145, 0, 0.09, 0.07, 'triangle');
    }
  }

  playUndo(biomes: Biome | Biome[] = 'classic'): void {
    const list = this.normalizeBiomes(biomes);
    if (list.includes('volcano')) {
      this.playDrumHit(110, 0, 0.1, 0.55);
    } else if (list.includes('forest')) {
      this.playFluteNote(392, 0, 0.13, 0.6);
    } else {
      this.tone(329.63, 0, 0.1, 0.055, 'sine');
    }
  }

  playWin(isPerfect: boolean, biomes: Biome | Biome[] = 'classic'): void {
    const list = this.normalizeBiomes(biomes);
    const hasIce = list.includes('ice');
    const hasForest = list.includes('forest');
    const hasVolcano = list.includes('volcano');

    if (hasIce && hasForest) {
      // Ice + Forest hybrid duet: warm bowed violin chord + cascading piano/xylophone + flute sparkle (C major)
      this.playViolinNote(523.25, 0.02, 0.9, 0.85);
      this.playViolinNote(783.99, 0.06, 0.9, 0.75);
      const notes = isPerfect ? [523.25, 659.25, 783.99, 1046.5, 1318.51] : [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((hz, i) => {
        this.playIceNote(hz, i * 0.07, 0.42, 0.82);
        if (i >= 1) this.playFluteNote(hz, i * 0.07 + 0.02, 0.32, 0.65);
      });
      return;
    }

    if (hasIce) {
      const notes = isPerfect ? [523.25, 659.25, 783.99, 1046.5, 1318.51] : [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((hz, i) => this.playIceNote(hz, i * 0.065, 0.44, isPerfect ? 1.05 : 0.9));
      return;
    }

    if (hasForest) {
      // Bowed violin chord + ascending flute motif (G major)
      this.playViolinNote(392.0, 0.02, 0.85, 0.95);
      this.playViolinNote(587.33, 0.06, 0.85, 0.85);
      if (isPerfect) this.playViolinNote(783.99, 0.1, 0.9, 0.75);
      const fluteNotes = isPerfect ? [493.88, 587.33, 783.99, 987.77] : [493.88, 587.33, 783.99];
      fluteNotes.forEach((hz, i) => this.playFluteNote(hz, i * 0.08, 0.36, 0.95));
      return;
    }

    if (hasVolcano) {
      // Taiko drum flourish + soaring cathedral choir chord!
      this.playDrumHit(110, 0, 0.2, 1.0);
      this.playDrumHit(146.83, 0.08, 0.22, 1.05);
      this.playDrumHit(98.0, 0.16, 0.32, 1.25);

      const chord = isPerfect ? [164.81, 246.94, 329.63, 415.3, 659.25] : [164.81, 246.94, 329.63, 392.0];
      chord.forEach((hz, i) => this.playChoirNote(hz, 0.08 + i * 0.04, isPerfect ? 1.15 : 0.95, 0.95));
      return;
    }

    // Classic marimba win arpeggio
    const notes = isPerfect ? [440, 523.25, 659.25, 880, 1046.5] : [440, 523.25, 659.25, 880];
    notes.forEach((hz, i) => {
      this.tone(hz, i * 0.065, 0.36, isPerfect ? 0.1 : 0.08, 'sine');
      this.tone(hz * 2, i * 0.065, 0.18, 0.02, 'triangle');
    });
  }
}

export const sound = new SoundEngine();
