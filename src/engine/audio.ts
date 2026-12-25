import type { Biome, RewardTier } from './types';

/**
 * 14-step seamless arch contour over an 8-note biome scale (indices 0..7):
 * climbs cleanly 0..7 on short/medium puzzles, then breathes smoothly back
 * down 6..1 on longer solves instead of jumping down an octave cliff.
 */
export const ARCH_CONTOUR: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1];

/**
 * One-octave base pitch classes for each biome. `scaleNote(biome, step)` wraps
 * any positive or negative integer degree by exact powers of two so every
 * melodic note and diatonic harmony interval stays 100% in key.
 */
export const BIOME_OCTAVE_SCALES: Record<Biome, readonly number[]> = {
  // A natural minor (7 notes/oct)
  caves: [440.0, 493.88, 523.25, 587.33, 659.25, 698.46, 783.99],
  // C major pentatonic (5 notes/oct)
  ice: [523.25, 587.33, 659.25, 783.99, 880.0],
  // G major pentatonic (5 notes/oct)
  forest: [392.0, 440.0, 493.88, 587.33, 659.25],
  // E Phrygian / E minor (7 notes/oct, matches E-minor cathedral choir)
  temple: [164.81, 174.61, 196.0, 220.0, 246.94, 261.63, 293.66],
  // D Dorian (7 notes/oct)
  desert: [293.66, 329.63, 349.23, 392.0, 440.0, 493.88, 523.25],
  // E Dorian hexatonic (6 notes/oct, rooted on B3..A4)
  swamp: [246.94, 293.66, 329.63, 369.99, 392.0, 440.0],
  // F major pentatonic (5 notes/oct)
  tidepool: [349.23, 392.0, 440.0, 523.25, 587.33],
  // G minor pentatonic (5 notes/oct)
  mines: [196.0, 233.08, 261.63, 293.66, 349.23],
  // C Lydian (7 notes/oct — dreamy raised #4 low-gravity feel)
  lunar: [523.25, 587.33, 659.25, 739.99, 783.99, 880.0, 987.77],
  // Bb major pentatonic (5 notes/oct — warm woody honeycomb kalimba)
  hive: [466.16, 523.25, 587.33, 698.46, 783.99],
  // D major pentatonic (5 notes/oct — warm resonant amber cello/marimba)
  amber: [293.66, 329.63, 369.99, 440.0, 493.88],
  // E major pentatonic (5 notes/oct — bright glass harmonica / celesta)
  crystal: [659.25, 739.99, 830.61, 987.77, 1108.73],
  // G major pentatonic upper (5 notes/oct — bright plucked folk harp)
  meadow: [392.0, 440.0, 493.88, 587.33, 659.25],
};

/** Resolve any integer scale degree (negative, zero, or >= scale length) in key. */
export function scaleNote(biome: Biome, step: number): number {
  const base = BIOME_OCTAVE_SCALES[biome];
  const n = base.length;
  const octShift = Math.floor(step / n);
  const idx = ((step % n) + n) % n;
  return base[idx] * Math.pow(2, octShift);
}

/** Map a 0-based move index to its arch-contour scale degree (0..7). */
export function moveDegree(moveIndex: number): number {
  const n = ARCH_CONTOUR.length;
  return ARCH_CONTOUR[((moveIndex % n) + n) % n];
}

/**
 * Pick the primary musical biome key for a biome list (used for key-aware
 * drift chimes and resolution pickups).
 */
export function resolvePrimaryAudioBiome(biomes: Biome | Biome[]): Biome {
  const list = Array.isArray(biomes) ? (biomes.length > 0 ? biomes : ['caves']) : [biomes];
  if (list.includes('forest') && list.includes('temple')) return 'forest';
  if (list.includes('mines') && list.includes('tidepool')) return 'mines';
  if (list.includes('desert') && list.includes('temple')) return 'desert';
  if (list.includes('ice') && list.includes('mines')) return 'mines';
  if (list.includes('ice') && list.includes('swamp')) return 'swamp';
  if (list.includes('ice') && list.includes('tidepool')) return 'tidepool';
  if (list.includes('ice') && list.includes('forest')) return 'ice';
  if (list.includes('ice') && list.includes('temple')) return 'ice';
  if (list.includes('ice') && list.includes('desert')) return 'desert';
  if (list.includes('hive') && list.includes('forest')) return 'forest';
  if (list.includes('hive') && list.includes('ice')) return 'hive';
  if (list.includes('hive') && list.includes('lunar')) return 'hive';
  if (list.includes('lunar') && list.includes('tidepool')) return 'tidepool';
  if (list.includes('lunar') && list.includes('temple')) return 'lunar';
  if (list.includes('lunar') && list.includes('desert')) return 'desert';
  if (list.includes('lunar') && list.includes('mines')) return 'mines';
  if (list.includes('lunar') && list.includes('forest')) return 'forest';
  if (list.includes('lunar') && list.includes('swamp')) return 'swamp';
  if (list.includes('amber') && list.includes('crystal')) return 'crystal';
  if (list.includes('amber') && list.includes('ice')) return 'amber';
  if (list.includes('amber') && list.includes('temple')) return 'amber';
  if (list.includes('amber') && list.includes('lunar')) return 'amber';
  if (list.includes('amber') && list.includes('mines')) return 'amber';
  if (list.includes('amber') && list.includes('hive')) return 'amber';
  if (list.includes('amber') && list.includes('crystal')) return 'crystal';
  if (list.includes('crystal') && list.includes('ice')) return 'crystal';
  if (list.includes('crystal') && list.includes('lunar')) return 'crystal';
  if (list.includes('crystal') && list.includes('desert')) return 'desert';
  if (list.includes('meadow') && list.includes('ice')) return 'meadow';
  if (list.includes('meadow') && list.includes('swamp')) return 'meadow';
  if (list.includes('meadow') && list.includes('desert')) return 'desert';
  if (list.includes('meadow') && list.includes('lunar')) return 'meadow';
  if (list.includes('swamp') && list.includes('temple')) return 'swamp';
  if (list.includes('amber')) return 'amber';
  if (list.includes('crystal')) return 'crystal';
  if (list.includes('meadow')) return 'meadow';
  if (list.includes('ice')) return 'ice';
  if (list.includes('lunar')) return 'lunar';
  if (list.includes('hive')) return 'hive';
  if (list.includes('forest')) return 'forest';
  if (list.includes('temple')) return 'temple';
  if (list.includes('desert')) return 'desert';
  if (list.includes('swamp')) return 'swamp';
  if (list.includes('tidepool')) return 'tidepool';
  if (list.includes('mines')) return 'mines';
  return 'caves';
}

/**
 * Pure Web Audio synthesizer with eight distinct biome instrument ensembles
 * plus consonant cross-biome duets (zero external audio files):
 * - caves:    Warm acoustic marimba (A natural minor)
 * - ice:      Piano + xylophone (C major pentatonic)
 * - forest:   Breathy flute + warm bowed violin (G major pentatonic)
 * - temple:   Temple drums + formant-filtered cathedral choir (E minor / Phrygian)
 * - desert:   Plucked oud/harp + warm hand drum (D Dorian)
 * - swamp:    Hollow wooden percussion + warm raindrop pluck (E Dorian)
 * - tidepool: Tropical steel pan / kalimba + airy ocean shimmer (F major pentatonic)
 * - mines:    Deep bass pizzicato + stone clack (G minor pentatonic)
 *
 * Every voice routes through a shared master gain -> soft limiter bus.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;
  private lifecycleBound = false;

  constructor() {
    this.bindLifecycleHandlers();
  }

  /**
   * iOS Safari requires discrete activation gestures (touchend / pointerup /
   * click / keydown) to unlock Web Audio (swipe pointermove does not count),
   * and enters the `'interrupted'` state on phone calls / app switches.
   */
  private bindLifecycleHandlers(): void {
    if (this.lifecycleBound || typeof window === 'undefined') return;
    this.lifecycleBound = true;

    const events: (keyof WindowEventMap)[] = ['touchend', 'pointerup', 'click', 'keydown'];
    const unlock = () => {
      if (this.muted) return;
      const ctx = this.ensureContext();
      if (!ctx) return;
      if ((ctx.state as string) !== 'running') {
        void ctx.resume().catch(() => {});
      }
    };
    for (const ev of events) {
      window.addEventListener(ev, unlock, { capture: true, passive: true });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.visibilityState === 'hidden') {
          if (this.ctx.state === 'running') {
            void this.ctx.suspend().catch(() => {});
          }
        } else if (!this.muted && (this.ctx.state as string) !== 'running') {
          void this.ctx.resume().catch(() => {});
        }
      });
    }
  }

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
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.92;
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -10;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 8;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.12;
      this.masterGain.connect(this.limiter);
      this.limiter.connect(this.ctx.destination);
    }
    if ((this.ctx.state as string) !== 'running') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private outputNode(ctx: AudioContext): AudioNode {
    return this.masterGain ?? ctx.destination;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) {
      return this.noiseBuf;
    }
    const len = Math.floor(ctx.sampleRate * 0.4);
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
    gain.connect(this.outputNode(ctx));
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
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.outputNode(ctx));
    // Random start offset within the buffer gives organic micro-variation per hit
    src.start(now, Math.random() * 0.12);
    src.stop(now + duration + 0.02);
  }

  /** Caves: Warm acoustic marimba (sine fundamental + short 4x wood-bar partial + soft mallet tick) */
  private playMarimbaNote(hz: number, startOffset: number, duration = 0.18, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.105 * vol, 'sine', 0.004);
    this.tone(hz * 4, startOffset, Math.min(0.055, duration * 0.35), 0.022 * vol, 'sine', 0.003);
    this.noiseBurst(startOffset, 0.012, Math.min(2600, hz * 3.5), 2.8, 0.016 * vol);
  }

  /** Ice: Bright xylophone wooden attack + singing piano body */
  private playIceNote(hz: number, startOffset: number, duration = 0.28, vol = 1): void {
    this.tone(hz * 3, startOffset, 0.055, 0.025 * vol, 'sine', 0.003);
    this.tone(hz * 4.02, startOffset, 0.032, 0.015 * vol, 'triangle', 0.003);
    this.tone(hz, startOffset, duration, 0.094 * vol, 'sine', 0.005);
    this.tone(hz * 2, startOffset, duration * 0.55, 0.025 * vol, 'triangle', 0.005);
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
    gain.gain.exponentialRampToValueAtTime(0.11 * vol, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.outputNode(ctx));
    osc.start(now);
    lfo.start(now);
    osc.stop(now + duration + 0.02);
    lfo.stop(now + duration + 0.02);

    this.tone(hz * 2, startOffset, duration * 0.7, 0.019 * vol, 'sine', 0.032);
    this.noiseBurst(startOffset, 0.04, Math.min(3200, hz * 2.5), 3.0, 0.018 * vol);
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
    gain.gain.exponentialRampToValueAtTime(0.048 * vol, now + 0.068);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    filter.connect(gain);
    gain.connect(this.outputNode(ctx));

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

  /**
   * Temple: Punchy resonant temple drum hit with a 2x mid-range body harmonic
   * and 950 Hz skin knock so it remains audible on phone speakers.
   */
  private playDrumHit(baseHz: number, startOffset: number, duration = 0.17, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const out = this.outputNode(ctx);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseHz * 1.6, now);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.62, now + 0.065);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.115 * vol, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + duration + 0.02);

    // Mid-range drum shell overtone (2x..1.25x) for small phone/laptop speakers
    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(baseHz * 2.1, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(baseHz * 1.25, now + 0.055);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.044 * vol, now + 0.004);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + Math.min(0.095, duration * 0.65));

    bodyOsc.connect(bodyGain);
    bodyGain.connect(out);
    bodyOsc.start(now);
    bodyOsc.stop(now + Math.min(0.11, duration * 0.7) + 0.02);

    this.noiseBurst(startOffset, 0.026, 950, 1.4, 0.036 * vol);
  }

  /** Temple: Resonant formant-filtered cathedral choir voice ("Ahh") */
  private playChoirNote(hz: number, startOffset: number, duration = 0.72, vol = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;

    const choirGain = ctx.createGain();
    choirGain.gain.setValueAtTime(0.0001, now);
    choirGain.gain.exponentialRampToValueAtTime(0.062 * vol, now + 0.1);
    choirGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    choirGain.connect(this.outputNode(ctx));

    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(720, now);
    f1.Q.setValueAtTime(4.0, now);
    f1.connect(choirGain);

    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(1180, now);
    f2.Q.setValueAtTime(4.8, now);
    f2.connect(choirGain);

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

  /** Desert: Warm plucked oud / harp string (equalized RMS to match sustained biomes) */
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
    filter.frequency.exponentialRampToValueAtTime(Math.max(340, hz * 1.6), now + Math.min(0.22, duration * 0.78));
    filter.Q.setValueAtTime(1.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.145 * vol, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.outputNode(ctx));
    osc.start(now);
    osc.stop(now + duration + 0.02);

    this.tone(hz, startOffset, duration * 0.92, 0.078 * vol, 'triangle', 0.004);
  }

  /** Swamp: Hollow wooden kalimba / frog knock + warm reedy body (equalized RMS) */
  private playSwampWood(hz: number, startOffset: number, duration = 0.24, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.165 * vol, 'triangle', 0.005);
    this.tone(hz * 2, startOffset, 0.07, 0.048 * vol, 'sine', 0.003);
    this.noiseBurst(startOffset, 0.02, Math.min(1800, hz * 3.2), 3.0, 0.036 * vol);
  }

  /** Tide Pool: Bright tropical steel pan / kalimba chime (trimmed slightly to match biome median) */
  private playSteelPan(hz: number, startOffset: number, duration = 0.3, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.08 * vol, 'sine', 0.004);
    this.tone(hz * 2, startOffset, duration * 0.72, 0.03 * vol, 'sine', 0.005);
    this.tone(hz * 3.01, startOffset, duration * 0.25, 0.014 * vol, 'triangle', 0.003);
  }

  /** Mines: Warm earthy bass pizzicato + crisp mid overtone & pickaxe stone clack (equalized RMS) */
  private playMinesPluck(hz: number, startOffset: number, duration = 0.24, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.135 * vol, 'triangle', 0.004);
    this.tone(hz * 2, startOffset, 0.1, 0.044 * vol, 'triangle', 0.003);
    this.tone(hz * 3, startOffset, 0.05, 0.02 * vol, 'sine', 0.003);
    this.noiseBurst(startOffset, 0.022, 1300, 2.0, 0.035 * vol);
  }

  /** Lunar: Airy cosmic Rhodes bell (soft sine bloom + gentle 3x harmonic shimmer) */
  private playLunarBell(hz: number, startOffset: number, duration = 0.34, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.092 * vol, 'sine', 0.014);
    this.tone(hz * 2, startOffset, duration * 0.65, 0.02 * vol, 'sine', 0.018);
    this.tone(hz * 3, startOffset, 0.09, 0.014 * vol, 'sine', 0.008);
  }

  /** Hive: Warm woody honeycomb kalimba pluck (equalized RMS) */
  private playHiveKalimba(hz: number, startOffset: number, duration = 0.24, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.115 * vol, 'triangle', 0.004);
    this.tone(hz * 2, startOffset, 0.085, 0.034 * vol, 'sine', 0.003);
    this.noiseBurst(startOffset, 0.016, Math.min(2200, hz * 3.0), 2.8, 0.024 * vol);
  }

  /** Amber: Warm low resonant wood-cello tone */
  private playAmberTone(hz: number, startOffset: number, duration = 0.28, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.112 * vol, 'triangle', 0.008);
    this.tone(hz * 0.5, startOffset, duration * 0.9, 0.042 * vol, 'sine', 0.01);
    this.tone(hz * 2, startOffset, 0.09, 0.022 * vol, 'sine', 0.004);
  }

  /** Crystal: Shimmering glass harmonica / celesta ping */
  private playCrystalCelesta(hz: number, startOffset: number, duration = 0.3, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.088 * vol, 'sine', 0.003);
    this.tone(hz * 2, startOffset, duration * 0.55, 0.026 * vol, 'sine', 0.002);
    this.tone(hz * 3, startOffset, 0.075, 0.014 * vol, 'sine', 0.002);
  }

  /** Meadow: Crisp acoustic folk pluck */
  private playMeadowPluck(hz: number, startOffset: number, duration = 0.24, vol = 1): void {
    this.tone(hz, startOffset, duration, 0.108 * vol, 'triangle', 0.003);
    this.tone(hz * 2, startOffset, 0.09, 0.032 * vol, 'triangle', 0.002);
    this.noiseBurst(startOffset, 0.014, 1900, 2.6, 0.02 * vol);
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
    const hasSwamp = list.includes('swamp');
    const hasTide = list.includes('tidepool');
    const hasMines = list.includes('mines');
    const hasLunar = list.includes('lunar');
    const hasHive = list.includes('hive');
    const hasAmber = list.includes('amber');
    const hasCrystal = list.includes('crystal');
    const hasMeadow = list.includes('meadow');
    const deg = moveDegree(moveIndex);

    if (hasAmber && hasCrystal && hasIce) {
      const hz = scaleNote('crystal', deg);
      this.playCrystalCelesta(hz, 0, 0.28, 0.78);
      this.playAmberTone(hz * 0.5, 0.008, 0.26, 0.58);
      this.tone(hz * 2, 0.012, 0.06, 0.018, 'sine', 0.003);
      if (newlySeated) this.playCrystalCelesta(scaleNote('crystal', deg + 2), 0.03, 0.34, 0.72);
      return;
    }

    if (hasAmber && hasCrystal) {
      const hz = scaleNote('crystal', deg);
      this.playCrystalCelesta(hz, 0, 0.28, 0.82);
      this.playAmberTone(hz * 0.5, 0.008, 0.26, 0.62);
      if (newlySeated) this.playCrystalCelesta(scaleNote('crystal', deg + 2), 0.03, 0.34, 0.72);
      return;
    }

    if (hasAmber && hasIce) {
      const hz = scaleNote('amber', deg);
      this.playAmberTone(hz, 0, 0.28, 0.88);
      this.playIceNote(hz * 2, 0.01, 0.18, 0.52);
      if (newlySeated) this.playAmberTone(scaleNote('amber', deg + 2), 0.03, 0.34, 0.72);
      return;
    }

    if (hasAmber && hasTemple) {
      const hz = scaleNote('amber', deg);
      this.playAmberTone(hz, 0, 0.26, 0.88);
      this.playDrumHit(scaleNote('temple', deg), 0, 0.13, 0.52);
      if (newlySeated) this.playChoirNote(440.0, 0.02, 0.44, 0.68); // A4 (in D major & E minor)
      return;
    }

    if (hasAmber && hasLunar) {
      const hz = scaleNote('amber', deg);
      this.playAmberTone(hz, 0, 0.26, 0.86);
      this.playLunarBell(hz * 2, 0.012, 0.25, 0.48);
      if (newlySeated) this.playLunarBell(scaleNote('amber', deg + 2) * 2, 0.03, 0.32, 0.7);
      return;
    }

    if (hasAmber && hasMines) {
      const hz = scaleNote('amber', deg);
      this.playAmberTone(hz, 0, 0.25, 0.84);
      this.playMinesPluck(hz * 0.5, 0.008, 0.22, 0.58);
      if (newlySeated) this.playAmberTone(scaleNote('amber', deg + 2), 0.03, 0.32, 0.72);
      return;
    }

    if (hasAmber && hasHive) {
      const hz = scaleNote('amber', deg);
      this.playAmberTone(hz, 0, 0.26, 0.82);
      this.playHiveKalimba(hz * 2, 0.01, 0.22, 0.52);
      if (newlySeated) this.playAmberTone(scaleNote('amber', deg + 2), 0.03, 0.32, 0.72);
      return;
    }

    if (hasCrystal && hasIce) {
      const hz = scaleNote('crystal', deg);
      this.playCrystalCelesta(hz, 0, 0.3, 0.9);
      this.playIceNote(hz * 0.5, 0.01, 0.2, 0.52);
      if (newlySeated) this.playCrystalCelesta(scaleNote('crystal', deg + 2), 0.03, 0.34, 0.72);
      return;
    }

    if (hasCrystal && hasLunar) {
      const hz = scaleNote('crystal', deg);
      this.playCrystalCelesta(hz, 0, 0.28, 0.84);
      this.playLunarBell(hz * 0.5, 0.012, 0.26, 0.52);
      if (newlySeated) this.playCrystalCelesta(scaleNote('crystal', deg + 2), 0.03, 0.34, 0.72);
      return;
    }

    if (hasCrystal && hasDesert) {
      const hz = scaleNote('desert', deg);
      this.playOudPluck(hz, 0, 0.25, 0.86);
      this.playCrystalCelesta(hz * 2, 0.01, 0.26, 0.48);
      if (newlySeated) this.playCrystalCelesta(scaleNote('desert', deg + 2) * 2, 0.03, 0.32, 0.68);
      return;
    }

    if (hasMeadow && hasIce) {
      const hz = scaleNote('meadow', deg);
      this.playMeadowPluck(hz, 0, 0.24, 0.88);
      this.playIceNote(hz * 2, 0.01, 0.18, 0.5);
      if (newlySeated) this.playMeadowPluck(scaleNote('meadow', deg + 2), 0.03, 0.3, 0.72);
      return;
    }

    if (hasMeadow && hasSwamp) {
      const hz = scaleNote('meadow', deg);
      this.playMeadowPluck(hz, 0, 0.24, 0.84);
      this.playSwampWood(hz * 0.5, 0.008, 0.22, 0.56);
      if (newlySeated) this.playMeadowPluck(scaleNote('meadow', deg + 2), 0.03, 0.3, 0.72);
      return;
    }

    if (hasMeadow && hasDesert) {
      const hz = scaleNote('desert', deg);
      this.playOudPluck(hz, 0, 0.24, 0.84);
      this.playMeadowPluck(hz * 2, 0.01, 0.22, 0.52);
      if (newlySeated) this.playMeadowPluck(scaleNote('desert', deg + 2) * 2, 0.03, 0.28, 0.68);
      return;
    }

    if (hasMeadow && hasLunar) {
      const hz = scaleNote('meadow', deg);
      this.playMeadowPluck(hz, 0, 0.24, 0.84);
      this.playLunarBell(hz * 2, 0.012, 0.24, 0.48);
      if (newlySeated) this.playLunarBell(scaleNote('meadow', deg + 2) * 2, 0.03, 0.3, 0.68);
      return;
    }

    if (hasSwamp && hasTemple) {
      const hz = scaleNote('swamp', deg);
      this.playSwampWood(hz, 0, 0.23, 0.88);
      this.playDrumHit(scaleNote('temple', deg), 0, 0.13, 0.54);
      if (newlySeated) this.playChoirNote(392.0, 0.02, 0.44, 0.66); // G4 (in E Dorian & E minor)
      return;
    }

    // Cross-biome duets (every campaign hybrid has an explicit branch)
    if (hasForest && hasTemple) {
      const hz = scaleNote('forest', deg);
      this.playFluteNote(hz, 0, 0.22, 0.88);
      this.playDrumHit(scaleNote('temple', deg), 0, 0.13, 0.52);
      if (newlySeated) {
        this.playViolinNote(scaleNote('forest', deg - 2), 0.02, 0.38, 0.8);
        this.playChoirNote(392.0, 0.025, 0.44, 0.62); // G4 (in G major & E minor)
      }
      return;
    }

    if (hasMines && hasTide) {
      const hz = scaleNote('mines', deg);
      this.playMinesPluck(hz, 0, 0.22, 0.84);
      this.playSteelPan(hz * 2, 0.01, 0.24, 0.58);
      if (newlySeated) this.playSteelPan(scaleNote('mines', deg + 2) * 2, 0.03, 0.3, 0.68);
      return;
    }

    if (hasDesert && hasTemple) {
      const hz = scaleNote('desert', deg);
      this.playOudPluck(hz, 0, 0.24, 0.9);
      this.playDrumHit(scaleNote('temple', deg), 0, 0.14, 0.55);
      if (newlySeated) this.playChoirNote(440.0, 0.02, 0.46, 0.72); // A4 (in D Dorian & E minor)
      return;
    }

    if (hasIce && hasMines) {
      const hz = scaleNote('mines', deg);
      this.playMinesPluck(hz, 0, 0.22, 0.86);
      this.tone(hz * 4, 0, 0.05, 0.02, 'sine', 0.003);
      if (newlySeated) this.playIceNote(scaleNote('mines', deg + 2) * 2, 0.025, 0.28, 0.68);
      return;
    }

    if (hasIce && hasSwamp) {
      const hz = scaleNote('swamp', deg);
      this.playSwampWood(hz, 0, 0.23, 0.9);
      this.tone(hz * 4, 0, 0.05, 0.02, 'sine', 0.003);
      if (newlySeated) this.playIceNote(scaleNote('swamp', deg + 2) * 2, 0.025, 0.28, 0.68);
      return;
    }

    if (hasIce && hasTide) {
      const hz = scaleNote('tidepool', deg);
      this.playSteelPan(hz, 0, 0.28, 0.86);
      this.playIceNote(hz * 2, 0.01, 0.2, 0.46);
      if (newlySeated) this.playSteelPan(scaleNote('tidepool', deg + 2), 0.03, 0.34, 0.78);
      return;
    }

    if (hasIce && hasForest) {
      const hz = scaleNote('ice', deg);
      this.tone(hz * 3, 0, 0.05, 0.02, 'sine', 0.003);
      this.playFluteNote(hz, 0, 0.23, 0.9);
      if (newlySeated) {
        this.playIceNote(scaleNote('ice', deg + 2), 0.025, 0.28, 0.58);
        this.playViolinNote(scaleNote('ice', deg - 2), 0.03, 0.38, 0.8);
      }
      return;
    }

    if (hasIce && hasTemple) {
      const hz = scaleNote('ice', deg);
      this.playIceNote(hz, 0, 0.22, 0.84);
      this.playDrumHit(scaleNote('temple', deg), 0, 0.13, 0.55);
      if (newlySeated) {
        this.playChoirNote(523.25, 0.02, 0.42, 0.72); // C5 (in C major & E Phrygian)
      }
      return;
    }

    if (hasIce && hasDesert) {
      const hz = scaleNote('desert', deg);
      this.playOudPluck(hz, 0, 0.24, 0.88);
      this.tone(hz * 4, 0, 0.05, 0.02, 'sine', 0.003);
      if (newlySeated) {
        this.playIceNote(scaleNote('desert', deg + 2) * 2, 0.025, 0.28, 0.65);
      }
      return;
    }

    if (hasHive && hasForest) {
      const hz = scaleNote('forest', deg);
      this.playHiveKalimba(hz, 0, 0.24, 0.82);
      this.playFluteNote(hz, 0.01, 0.24, 0.72);
      if (newlySeated) this.playViolinNote(scaleNote('forest', deg - 2), 0.025, 0.38, 0.8);
      return;
    }

    if (hasHive && hasIce) {
      const hz = scaleNote('hive', deg);
      this.playHiveKalimba(hz, 0, 0.24, 0.88);
      this.playIceNote(hz * 2, 0.01, 0.2, 0.45);
      if (newlySeated) this.playHiveKalimba(scaleNote('hive', deg + 2), 0.03, 0.28, 0.72);
      return;
    }

    if (hasHive && hasLunar) {
      const hz = scaleNote('hive', deg);
      this.playHiveKalimba(hz, 0, 0.24, 0.85);
      this.playLunarBell(hz * 2, 0.012, 0.26, 0.48);
      if (newlySeated) this.playLunarBell(scaleNote('hive', deg + 2), 0.03, 0.32, 0.72);
      return;
    }

    if (hasLunar && hasTide) {
      const hz = scaleNote('tidepool', deg);
      this.playSteelPan(hz, 0, 0.28, 0.84);
      this.playLunarBell(hz * 2, 0.012, 0.24, 0.48);
      if (newlySeated) this.playLunarBell(scaleNote('tidepool', deg + 2), 0.03, 0.34, 0.75);
      return;
    }

    if (hasLunar && hasTemple) {
      const hz = scaleNote('lunar', deg);
      this.playLunarBell(hz, 0, 0.28, 0.86);
      this.playDrumHit(scaleNote('temple', deg), 0, 0.13, 0.54);
      if (newlySeated) this.playChoirNote(523.25, 0.02, 0.44, 0.7);
      return;
    }

    if (hasLunar && hasDesert) {
      const hz = scaleNote('desert', deg);
      this.playOudPluck(hz, 0, 0.25, 0.88);
      this.playLunarBell(hz * 2, 0.012, 0.24, 0.46);
      if (newlySeated) this.playLunarBell(scaleNote('desert', deg + 2) * 2, 0.03, 0.3, 0.65);
      return;
    }

    if (hasLunar && hasMines) {
      const hz = scaleNote('mines', deg);
      this.playMinesPluck(hz, 0, 0.23, 0.86);
      this.playLunarBell(hz * 2, 0.012, 0.25, 0.48);
      if (newlySeated) this.playLunarBell(scaleNote('mines', deg + 2) * 2, 0.03, 0.3, 0.68);
      return;
    }

    if (hasLunar && hasForest) {
      const hz = scaleNote('forest', deg);
      this.playFluteNote(hz, 0, 0.24, 0.88);
      this.playLunarBell(hz * 2, 0.012, 0.24, 0.45);
      if (newlySeated) this.playViolinNote(scaleNote('forest', deg - 2), 0.025, 0.38, 0.8);
      return;
    }

    if (hasLunar && hasSwamp) {
      const hz = scaleNote('swamp', deg);
      this.playSwampWood(hz, 0, 0.23, 0.88);
      this.playLunarBell(hz * 2, 0.012, 0.24, 0.46);
      if (newlySeated) this.playLunarBell(scaleNote('swamp', deg + 2) * 2, 0.03, 0.3, 0.68);
      return;
    }

    // Single biomes (all newly-seated harmonies stay strictly diatonic via scaleNote)
    if (hasIce) {
      const hz = scaleNote('ice', deg);
      this.playIceNote(hz, 0, 0.24, 0.95);
      if (newlySeated) {
        this.playIceNote(scaleNote('ice', deg + 2), 0.035, 0.28, 0.68);
      }
      return;
    }

    if (hasForest) {
      const hz = scaleNote('forest', deg);
      this.playFluteNote(hz, 0, 0.22, 1.0);
      if (newlySeated) {
        this.playViolinNote(scaleNote('forest', deg - 2), 0.02, 0.36, 0.9);
      }
      return;
    }

    if (hasTemple) {
      const hz = scaleNote('temple', deg);
      this.playDrumHit(hz, 0, 0.16, 0.95);
      if (newlySeated) {
        this.playChoirNote(329.63, 0.02, 0.45, 0.85); // E4
        this.playChoirNote(493.88, 0.03, 0.45, 0.62); // B4
      }
      return;
    }

    if (hasDesert) {
      const hz = scaleNote('desert', deg);
      this.playOudPluck(hz, 0, 0.26, 1.0);
      this.noiseBurst(0, 0.022, 1400, 1.5, 0.016);
      if (newlySeated) {
        this.playOudPluck(scaleNote('desert', deg + 2), 0.03, 0.3, 0.78);
      }
      return;
    }

    if (hasSwamp) {
      const hz = scaleNote('swamp', deg);
      this.playSwampWood(hz, 0, 0.23, 1.0);
      if (newlySeated) {
        this.playSwampWood(scaleNote('swamp', deg + 2), 0.03, 0.27, 0.8);
      }
      return;
    }

    if (hasTide) {
      const hz = scaleNote('tidepool', deg);
      this.playSteelPan(hz, 0, 0.3, 1.0);
      if (newlySeated) {
        this.playSteelPan(scaleNote('tidepool', deg + 2), 0.03, 0.35, 0.78);
      }
      return;
    }

    if (hasMines) {
      const hz = scaleNote('mines', deg);
      this.playMinesPluck(hz, 0, 0.24, 1.0);
      if (newlySeated) this.playMinesPluck(scaleNote('mines', deg + 2), 0.03, 0.28, 0.8);
      return;
    }

    if (hasLunar) {
      const hz = scaleNote('lunar', deg);
      this.playLunarBell(hz, 0, 0.32, 1.0);
      if (newlySeated) this.playLunarBell(scaleNote('lunar', deg + 2), 0.035, 0.36, 0.76);
      return;
    }

    if (hasHive) {
      const hz = scaleNote('hive', deg);
      this.playHiveKalimba(hz, 0, 0.24, 1.0);
      if (newlySeated) this.playHiveKalimba(scaleNote('hive', deg + 2), 0.03, 0.28, 0.78);
      return;
    }

    if (hasAmber) {
      const hz = scaleNote('amber', deg);
      this.playAmberTone(hz, 0, 0.26, 1.0);
      if (newlySeated) this.playAmberTone(scaleNote('amber', deg + 2), 0.03, 0.32, 0.75);
      return;
    }

    if (hasCrystal) {
      const hz = scaleNote('crystal', deg);
      this.playCrystalCelesta(hz, 0, 0.3, 1.0);
      if (newlySeated) this.playCrystalCelesta(scaleNote('crystal', deg + 2), 0.03, 0.34, 0.75);
      return;
    }

    if (hasMeadow) {
      const hz = scaleNote('meadow', deg);
      this.playMeadowPluck(hz, 0, 0.24, 1.0);
      if (newlySeated) this.playMeadowPluck(scaleNote('meadow', deg + 2), 0.03, 0.28, 0.78);
      return;
    }

    // Caves: warm A-minor acoustic marimba
    const hz = scaleNote('caves', deg);
    this.playMarimbaNote(hz, 0, 0.18, 1.0);
    if (newlySeated) {
      this.playMarimbaNote(scaleNote('caves', deg + 2), 0.03, 0.16, 0.65);
    }
  }

  /** Temple: Crisp crumbling brick crack + mid-range crunch + temple drum boom */
  playShatter(): void {
    this.playDrumHit(123.47, 0, 0.22, 1.15); // B2 -> phone-audible 2x body
    this.tone(420, 0, 0.055, 0.055, 'triangle', 0.003);
    this.noiseBurst(0, 0.09, 1650, 1.2, 0.085, 'bandpass');
    this.noiseBurst(0.022, 0.11, 3100, 1.8, 0.05, 'highpass');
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
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.15);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.105, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    osc.connect(gain);
    gain.connect(this.outputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.19);
    this.noiseBurst(0.01, 0.06, 1100, 2.5, 0.03, 'bandpass');
  }

  /** Tide Pool: Key-aware soft rippling water drift shimmer */
  playDrift(biomes: Biome | Biome[] = 'tidepool'): void {
    const primary = resolvePrimaryAudioBiome(biomes);
    const period = BIOME_OCTAVE_SCALES[primary].length;
    let chimeHz = scaleNote(primary, period);
    // Keep the water shimmer in a bright upper-mid register (~550-950 Hz)
    while (chimeHz < 520) chimeHz *= 2;
    while (chimeHz > 1050) chimeHz *= 0.5;
    this.noiseBurst(0, 0.12, 1600, 2.2, 0.028, 'bandpass');
    this.playSteelPan(chimeHz, 0.015, 0.18, 0.58);
  }

  /** Mines: Heavy stone shove with phone-audible mid scrape & rock knock */
  playBoulderPush(): void {
    this.playDrumHit(110, 0, 0.16, 0.88);
    this.tone(280, 0, 0.075, 0.048, 'triangle', 0.004);
    this.noiseBurst(0, 0.095, 780, 1.3, 0.06, 'bandpass');
  }

  /** Amber: Soft mechanical latch click + held low resonant fifth when a dot freezes in amber */
  playAmberLock(): void {
    this.noiseBurst(0, 0.022, 1350, 2.4, 0.055, 'bandpass');
    this.tone(146.83, 0.01, 0.36, 0.095, 'triangle', 0.006); // D3 held low note
    this.tone(220.0, 0.015, 0.32, 0.062, 'sine', 0.008); // A3 warm fifth
  }

  /** Crystal: Glass harmonica / celesta ping stepping up in pitch with each bounce */
  playMirrorBounce(bounceStep = 0): void {
    const hz = scaleNote('crystal', 2 + bounceStep);
    this.playCrystalCelesta(hz, 0, 0.22, 0.82);
  }

  /** Meadow: Short bouncy pluck with upward pitch bend when vaulting off a spring */
  playSpring(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(590, now + 0.12);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.115, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.outputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.2);
  }

  playBlocked(biomes: Biome | Biome[] = 'caves'): void {
    const list = this.normalizeBiomes(biomes);
    if (list.includes('temple') || list.includes('mines')) {
      this.playDrumHit(98, 0, 0.11, 0.72);
    } else if (list.includes('desert')) {
      this.playDrumHit(146.83, 0, 0.09, 0.6);
    } else if (list.includes('forest')) {
      this.tone(196, 0, 0.09, 0.065, 'triangle', 0.004);
      this.tone(392, 0, 0.04, 0.022, 'sine', 0.003);
    } else if (list.includes('swamp')) {
      this.playSwampWood(164.81, 0, 0.1, 0.72);
    } else if (list.includes('tidepool')) {
      this.tone(220, 0, 0.09, 0.065, 'sine', 0.004);
      this.tone(440, 0, 0.04, 0.02, 'triangle', 0.003);
    } else {
      // Caves / Ice: warm thump + subtle mid knock so it reads on phone speakers
      this.tone(146.83, 0, 0.09, 0.075, 'triangle', 0.004);
      this.tone(293.66, 0, 0.045, 0.028, 'triangle', 0.003);
      this.noiseBurst(0, 0.018, 560, 1.8, 0.022);
    }
  }

  playUndo(biomes: Biome | Biome[] = 'caves'): void {
    const list = this.normalizeBiomes(biomes);
    if (list.includes('temple')) {
      this.playDrumHit(164.81, 0, 0.1, 0.6);
    } else if (list.includes('forest')) {
      this.playFluteNote(392, 0, 0.13, 0.65);
    } else if (list.includes('desert')) {
      this.playOudPluck(293.66, 0, 0.15, 0.65);
    } else if (list.includes('swamp')) {
      this.playSwampWood(293.66, 0, 0.13, 0.68);
    } else if (list.includes('tidepool')) {
      this.playSteelPan(392, 0, 0.15, 0.6);
    } else if (list.includes('mines')) {
      this.playMinesPluck(196, 0, 0.13, 0.65);
    } else if (list.includes('lunar')) {
      this.playLunarBell(392.0, 0, 0.18, 0.65);
    } else if (list.includes('hive')) {
      this.playHiveKalimba(349.23, 0, 0.14, 0.65);
    } else if (list.includes('amber')) {
      this.playAmberTone(220.0, 0, 0.15, 0.65);
    } else if (list.includes('crystal')) {
      this.playCrystalCelesta(554.37, 0, 0.16, 0.65);
    } else if (list.includes('meadow')) {
      this.playMeadowPluck(329.63, 0, 0.14, 0.65);
    } else {
      this.playMarimbaNote(329.63, 0, 0.11, 0.65);
    }
  }

  /**
   * Audible 3-level win ladder with optional resolution pickup from the final move:
   * - stars1 / stars2: warm 3-note triad resolution
   * - stars3: fuller 4-note octave arpeggio
   * - trophies: 5-note celebratory climax with Picardy major lift on minor/modal biomes
   */
  playWin(tier: RewardTier, biomes: Biome | Biome[] = 'caves', lastMoveIndex?: number): void {
    const list = this.normalizeBiomes(biomes);
    const hasIce = list.includes('ice');
    const hasForest = list.includes('forest');
    const hasTemple = list.includes('temple');
    const hasDesert = list.includes('desert');
    const hasSwamp = list.includes('swamp');
    const hasTide = list.includes('tidepool');
    const hasMines = list.includes('mines');
    const hasLunar = list.includes('lunar');
    const hasHive = list.includes('hive');
    const hasAmber = list.includes('amber');
    const hasCrystal = list.includes('crystal');
    const hasMeadow = list.includes('meadow');

    const isPerfect = tier === 'trophies';
    const isNear = tier === 'stars3';
    // Lift win jingles cleanly above move loudness (~4-5 dB), guarded by master limiter
    const winBoost = isPerfect ? 1.32 : isNear ? 1.2 : 1.1;

    // Gentle pickup note from the last move's scale degree so the win resolves the phrase
    let baseDelay = 0;
    if (lastMoveIndex !== undefined && lastMoveIndex >= 0) {
      const primary = resolvePrimaryAudioBiome(list);
      const deg = moveDegree(lastMoveIndex);
      if (deg !== 0) {
        const pickupHz = scaleNote(primary, deg);
        if (primary === 'temple') {
          this.playDrumHit(pickupHz, 0, 0.11, 0.62);
        } else if (primary === 'forest') {
          this.playFluteNote(pickupHz, 0, 0.14, 0.62);
        } else if (primary === 'desert') {
          this.playOudPluck(pickupHz, 0, 0.16, 0.65);
        } else if (primary === 'swamp') {
          this.playSwampWood(pickupHz, 0, 0.14, 0.65);
        } else if (primary === 'tidepool') {
          this.playSteelPan(pickupHz, 0, 0.16, 0.62);
        } else if (primary === 'mines') {
          this.playMinesPluck(pickupHz, 0, 0.15, 0.65);
        } else if (primary === 'ice') {
          this.playIceNote(pickupHz, 0, 0.15, 0.62);
        } else if (primary === 'lunar') {
          this.playLunarBell(pickupHz, 0, 0.18, 0.65);
        } else if (primary === 'hive') {
          this.playHiveKalimba(pickupHz, 0, 0.15, 0.65);
        } else if (primary === 'amber') {
          this.playAmberTone(pickupHz, 0, 0.16, 0.65);
        } else if (primary === 'crystal') {
          this.playCrystalCelesta(pickupHz, 0, 0.17, 0.65);
        } else if (primary === 'meadow') {
          this.playMeadowPluck(pickupHz, 0, 0.15, 0.65);
        } else {
          this.playMarimbaNote(pickupHz, 0, 0.13, 0.65);
        }
        baseDelay = 0.055;
      }
    }

    const pickTier = <T>(basic: T[], near: T[], perfect: T[]): T[] =>
      isPerfect ? perfect : isNear ? near : basic;

    if (hasForest && hasTemple) {
      this.playDrumHit(164.81, baseDelay, 0.2, 0.92 * winBoost); // E3
      this.playDrumHit(246.94, baseDelay + 0.09, 0.22, 0.96 * winBoost); // B3
      this.playViolinNote(392.0, baseDelay + 0.04, 0.9, 0.85 * winBoost);
      [293.66, 392.0, 493.88].forEach((hz, i) =>
        this.playChoirNote(hz, baseDelay + 0.08 + i * 0.04, 0.95, 0.78 * winBoost)
      );
      const flute = pickTier([392.0, 493.88, 587.33], [392.0, 493.88, 587.33, 783.99], [392.0, 493.88, 587.33, 783.99, 987.77]);
      flute.forEach((hz, i) => this.playFluteNote(hz, baseDelay + i * 0.075, 0.36, 0.95 * winBoost));
      return;
    }

    if (hasMines && hasTide) {
      const notes = pickTier(
        [196.0, 233.08, 293.66],
        [196.0, 233.08, 293.66, 392.0],
        [196.0, 246.94, 293.66, 392.0, 493.88] // Picardy G major lift on trophies
      );
      notes.forEach((hz, i) => {
        this.playMinesPluck(hz, baseDelay + i * 0.07, 0.38, 0.88 * winBoost);
        this.playSteelPan(hz * 2, baseDelay + i * 0.07 + 0.02, 0.42, 0.7 * winBoost);
      });
      return;
    }

    if (hasDesert && hasTemple) {
      this.playDrumHit(146.83, baseDelay, 0.2, 0.92 * winBoost); // D3
      this.playDrumHit(220.0, baseDelay + 0.09, 0.22, 0.96 * winBoost); // A3
      const choir = isPerfect ? [293.66, 369.99, 440.0, 587.33] : [293.66, 349.23, 440.0];
      choir.forEach((hz, i) => this.playChoirNote(hz, baseDelay + 0.08 + i * 0.04, 0.95, 0.82 * winBoost));
      const oud = pickTier(
        [293.66, 349.23, 440.0],
        [293.66, 349.23, 440.0, 587.33],
        [293.66, 369.99, 440.0, 587.33, 739.99] // Picardy D major lift
      );
      oud.forEach((hz, i) => this.playOudPluck(hz, baseDelay + i * 0.07, 0.44, 0.95 * winBoost));
      return;
    }

    if (hasIce && hasMines) {
      const notes = pickTier(
        [196.0, 233.08, 293.66],
        [196.0, 233.08, 293.66, 392.0],
        [196.0, 246.94, 293.66, 392.0, 493.88]
      );
      notes.forEach((hz, i) => {
        this.playMinesPluck(hz, baseDelay + i * 0.07, 0.38, 0.88 * winBoost);
        this.playIceNote(hz * 2, baseDelay + i * 0.07 + 0.02, 0.34, 0.62 * winBoost);
      });
      return;
    }

    if (hasIce && hasSwamp) {
      const notes = pickTier(
        [329.63, 392.0, 493.88],
        [329.63, 392.0, 493.88, 659.25],
        [329.63, 415.3, 493.88, 659.25, 830.61] // Picardy E major lift
      );
      notes.forEach((hz, i) => {
        this.playSwampWood(hz, baseDelay + i * 0.07, 0.38, 0.92 * winBoost);
        this.playIceNote(hz * 2, baseDelay + i * 0.07 + 0.02, 0.34, 0.6 * winBoost);
      });
      return;
    }

    if (hasIce && hasTide) {
      const notes = pickTier(
        [349.23, 440.0, 523.25],
        [349.23, 440.0, 523.25, 698.46],
        [349.23, 440.0, 523.25, 698.46, 880.0]
      );
      notes.forEach((hz, i) => {
        this.playSteelPan(hz, baseDelay + i * 0.068, 0.44, 0.9 * winBoost);
        this.playIceNote(hz * 2, baseDelay + i * 0.068 + 0.02, 0.34, 0.56 * winBoost);
      });
      return;
    }

    if (hasIce && hasForest) {
      this.playViolinNote(523.25, baseDelay + 0.02, 0.9, 0.88 * winBoost);
      if (isNear || isPerfect) this.playViolinNote(783.99, baseDelay + 0.06, 0.9, 0.78 * winBoost);
      const notes = pickTier(
        [523.25, 659.25, 783.99],
        [523.25, 659.25, 783.99, 1046.5],
        [523.25, 659.25, 783.99, 1046.5, 1318.51]
      );
      notes.forEach((hz, i) => {
        this.playIceNote(hz, baseDelay + i * 0.07, 0.44, 0.88 * winBoost);
        if (i >= 1) this.playFluteNote(hz, baseDelay + i * 0.07 + 0.02, 0.34, 0.7 * winBoost);
      });
      return;
    }

    if (hasIce && hasTemple) {
      this.playDrumHit(164.81, baseDelay, 0.2, 0.92 * winBoost);
      this.playDrumHit(246.94, baseDelay + 0.09, 0.24, 0.98 * winBoost);
      const notes = pickTier(
        [523.25, 659.25, 783.99],
        [523.25, 659.25, 783.99, 1046.5],
        [523.25, 659.25, 783.99, 1046.5, 1318.51]
      );
      notes.forEach((hz, i) => this.playIceNote(hz, baseDelay + i * 0.07, 0.44, 0.9 * winBoost));
      [261.63, 392.0, 523.25].forEach((hz, i) =>
        this.playChoirNote(hz, baseDelay + 0.08 + i * 0.04, 0.95, 0.84 * winBoost)
      );
      return;
    }

    if (hasIce && hasDesert) {
      const notes = pickTier(
        [293.66, 349.23, 440.0],
        [293.66, 349.23, 440.0, 587.33],
        [293.66, 369.99, 440.0, 587.33, 739.99]
      );
      notes.forEach((hz, i) => {
        this.playOudPluck(hz, baseDelay + i * 0.07, 0.44, 0.92 * winBoost);
        this.playIceNote(hz * 2, baseDelay + i * 0.07 + 0.02, 0.36, 0.6 * winBoost);
      });
      return;
    }

    if (hasHive && hasForest) {
      this.playViolinNote(392.0, baseDelay + 0.02, 0.9, 0.86 * winBoost);
      const notes = pickTier(
        [392.0, 493.88, 587.33],
        [392.0, 493.88, 587.33, 783.99],
        [392.0, 493.88, 587.33, 783.99, 987.77]
      );
      notes.forEach((hz, i) => {
        this.playHiveKalimba(hz, baseDelay + i * 0.07, 0.4, 0.82 * winBoost);
        this.playFluteNote(hz, baseDelay + i * 0.07 + 0.02, 0.36, 0.76 * winBoost);
      });
      return;
    }

    if (hasHive && hasIce) {
      const notes = pickTier(
        [466.16, 587.33, 698.46],
        [466.16, 587.33, 698.46, 932.33],
        [466.16, 587.33, 698.46, 932.33, 1174.66]
      );
      notes.forEach((hz, i) => {
        this.playHiveKalimba(hz, baseDelay + i * 0.068, 0.42, 0.9 * winBoost);
        this.playIceNote(hz * 2, baseDelay + i * 0.068 + 0.02, 0.34, 0.54 * winBoost);
      });
      return;
    }

    if (hasHive && hasLunar) {
      const notes = pickTier(
        [466.16, 587.33, 698.46],
        [466.16, 587.33, 698.46, 932.33],
        [466.16, 587.33, 698.46, 932.33, 1174.66]
      );
      notes.forEach((hz, i) => {
        this.playHiveKalimba(hz, baseDelay + i * 0.068, 0.42, 0.88 * winBoost);
        this.playLunarBell(hz * 2, baseDelay + i * 0.068 + 0.02, 0.4, 0.56 * winBoost);
      });
      return;
    }

    if (hasLunar && hasTide) {
      const notes = pickTier(
        [349.23, 440.0, 523.25],
        [349.23, 440.0, 523.25, 698.46],
        [349.23, 440.0, 493.88, 523.25, 698.46] // F Lydian shimmer
      );
      notes.forEach((hz, i) => {
        this.playSteelPan(hz, baseDelay + i * 0.068, 0.46, 0.88 * winBoost);
        this.playLunarBell(hz * 2, baseDelay + i * 0.068 + 0.02, 0.42, 0.56 * winBoost);
      });
      return;
    }

    if (hasLunar && hasTemple) {
      this.playDrumHit(164.81, baseDelay, 0.2, 0.92 * winBoost);
      this.playDrumHit(246.94, baseDelay + 0.09, 0.24, 0.98 * winBoost);
      const notes = pickTier(
        [523.25, 659.25, 783.99],
        [523.25, 659.25, 783.99, 1046.5],
        [523.25, 659.25, 739.99, 783.99, 1046.5]
      );
      notes.forEach((hz, i) => this.playLunarBell(hz, baseDelay + i * 0.07, 0.48, 0.9 * winBoost));
      [261.63, 392.0, 523.25].forEach((hz, i) =>
        this.playChoirNote(hz, baseDelay + 0.08 + i * 0.04, 0.95, 0.82 * winBoost)
      );
      return;
    }

    if (hasLunar && hasDesert) {
      const notes = pickTier(
        [293.66, 349.23, 440.0],
        [293.66, 349.23, 440.0, 587.33],
        [293.66, 369.99, 440.0, 587.33, 739.99]
      );
      notes.forEach((hz, i) => {
        this.playOudPluck(hz, baseDelay + i * 0.07, 0.44, 0.92 * winBoost);
        this.playLunarBell(hz * 2, baseDelay + i * 0.07 + 0.02, 0.42, 0.56 * winBoost);
      });
      return;
    }

    if (hasLunar && hasMines) {
      const notes = pickTier(
        [196.0, 233.08, 293.66],
        [196.0, 233.08, 293.66, 392.0],
        [196.0, 246.94, 293.66, 392.0, 493.88]
      );
      notes.forEach((hz, i) => {
        this.playMinesPluck(hz, baseDelay + i * 0.07, 0.4, 0.88 * winBoost);
        this.playLunarBell(hz * 2, baseDelay + i * 0.07 + 0.02, 0.42, 0.58 * winBoost);
      });
      return;
    }

    if (hasLunar && hasForest) {
      this.playViolinNote(392.0, baseDelay + 0.02, 0.9, 0.86 * winBoost);
      const notes = pickTier(
        [392.0, 493.88, 587.33],
        [392.0, 493.88, 587.33, 783.99],
        [392.0, 493.88, 587.33, 783.99, 987.77]
      );
      notes.forEach((hz, i) => {
        this.playFluteNote(hz, baseDelay + i * 0.072, 0.38, 0.88 * winBoost);
        this.playLunarBell(hz * 2, baseDelay + i * 0.072 + 0.02, 0.38, 0.5 * winBoost);
      });
      return;
    }

    if (hasLunar && hasSwamp) {
      const notes = pickTier(
        [329.63, 392.0, 493.88],
        [329.63, 392.0, 493.88, 659.25],
        [329.63, 415.3, 493.88, 659.25, 830.61]
      );
      notes.forEach((hz, i) => {
        this.playSwampWood(hz, baseDelay + i * 0.07, 0.4, 0.9 * winBoost);
        this.playLunarBell(hz * 2, baseDelay + i * 0.07 + 0.02, 0.4, 0.56 * winBoost);
      });
      return;
    }

    // Single-biome win cadences
    if (hasIce) {
      const notes = pickTier(
        [523.25, 659.25, 783.99],
        [523.25, 659.25, 783.99, 1046.5],
        [523.25, 659.25, 783.99, 1046.5, 1318.51]
      );
      notes.forEach((hz, i) => this.playIceNote(hz, baseDelay + i * 0.065, 0.46, winBoost));
      return;
    }

    if (hasForest) {
      this.playViolinNote(392.0, baseDelay + 0.02, 0.88, 0.95 * winBoost);
      if (isNear || isPerfect) this.playViolinNote(587.33, baseDelay + 0.06, 0.88, 0.85 * winBoost);
      if (isPerfect) this.playViolinNote(783.99, baseDelay + 0.1, 0.95, 0.78 * winBoost);
      const fluteNotes = pickTier(
        [392.0, 493.88, 587.33],
        [392.0, 493.88, 587.33, 783.99],
        [392.0, 493.88, 587.33, 783.99, 987.77]
      );
      fluteNotes.forEach((hz, i) => this.playFluteNote(hz, baseDelay + i * 0.075, 0.38, winBoost));
      return;
    }

    if (hasTemple) {
      // Drums tuned to E minor (E3 - B3 - E3) to match the cathedral choir
      this.playDrumHit(164.81, baseDelay, 0.2, 0.98 * winBoost);
      this.playDrumHit(246.94, baseDelay + 0.08, 0.22, 1.02 * winBoost);
      this.playDrumHit(164.81, baseDelay + 0.16, 0.3, 1.15 * winBoost);

      const chord = pickTier(
        [164.81, 246.94, 329.63], // E minor power/open
        [164.81, 246.94, 329.63, 392.0], // E minor full
        [164.81, 246.94, 329.63, 415.3, 659.25] // Picardy E major resolution
      );
      chord.forEach((hz, i) =>
        this.playChoirNote(hz, baseDelay + 0.08 + i * 0.04, isPerfect ? 1.15 : 0.95, winBoost)
      );
      return;
    }

    if (hasDesert) {
      const notes = pickTier(
        [293.66, 349.23, 440.0],
        [293.66, 349.23, 440.0, 587.33],
        [293.66, 369.99, 440.0, 587.33, 739.99] // Picardy D major lift
      );
      notes.forEach((hz, i) => this.playOudPluck(hz, baseDelay + i * 0.07, 0.48, winBoost));
      this.playDrumHit(146.83, baseDelay, 0.15, 0.72 * winBoost); // D3
      this.playDrumHit(220.0, baseDelay + 0.14, 0.18, 0.78 * winBoost); // A3
      return;
    }

    if (hasSwamp) {
      const notes = pickTier(
        [329.63, 392.0, 493.88],
        [329.63, 392.0, 493.88, 659.25],
        [329.63, 415.3, 493.88, 659.25, 830.61] // Picardy E major lift
      );
      notes.forEach((hz, i) => this.playSwampWood(hz, baseDelay + i * 0.072, 0.42, winBoost));
      return;
    }

    if (hasTide) {
      const notes = pickTier(
        [349.23, 440.0, 523.25],
        [349.23, 440.0, 523.25, 698.46],
        [349.23, 440.0, 523.25, 698.46, 880.0]
      );
      notes.forEach((hz, i) => this.playSteelPan(hz, baseDelay + i * 0.07, 0.5, winBoost));
      this.noiseBurst(baseDelay + 0.02, 0.18, 1500, 2.0, 0.022 * winBoost, 'bandpass');
      return;
    }

    if (hasMines) {
      const notes = pickTier(
        [196.0, 233.08, 293.66],
        [196.0, 233.08, 293.66, 392.0],
        [196.0, 246.94, 293.66, 392.0, 493.88] // Picardy G major lift
      );
      notes.forEach((hz, i) => this.playMinesPluck(hz, baseDelay + i * 0.072, 0.44, winBoost));
      return;
    }

    if (hasLunar) {
      const notes = pickTier(
        [523.25, 659.25, 783.99],
        [523.25, 659.25, 783.99, 1046.5],
        [523.25, 659.25, 739.99, 783.99, 1046.5] // C Lydian #4 cosmic lift
      );
      notes.forEach((hz, i) => this.playLunarBell(hz, baseDelay + i * 0.07, 0.52, winBoost));
      return;
    }

    if (hasHive) {
      const notes = pickTier(
        [466.16, 587.33, 698.46],
        [466.16, 587.33, 698.46, 932.33],
        [466.16, 587.33, 698.46, 932.33, 1174.66]
      );
      notes.forEach((hz, i) => this.playHiveKalimba(hz, baseDelay + i * 0.068, 0.46, winBoost));
      return;
    }

    if (hasAmber) {
      const notes = pickTier(
        [293.66, 369.99, 440.0],
        [293.66, 369.99, 440.0, 587.33],
        [293.66, 369.99, 440.0, 587.33, 739.99]
      );
      notes.forEach((hz, i) => this.playAmberTone(hz, baseDelay + i * 0.075, 0.5, winBoost));
      return;
    }

    if (hasCrystal) {
      const notes = pickTier(
        [659.25, 830.61, 987.77],
        [659.25, 830.61, 987.77, 1318.51],
        [659.25, 830.61, 987.77, 1318.51, 1661.22]
      );
      notes.forEach((hz, i) => this.playCrystalCelesta(hz, baseDelay + i * 0.068, 0.52, winBoost));
      return;
    }

    if (hasMeadow) {
      const notes = pickTier(
        [392.0, 493.88, 587.33],
        [392.0, 493.88, 587.33, 783.99],
        [392.0, 493.88, 587.33, 783.99, 987.77]
      );
      notes.forEach((hz, i) => this.playMeadowPluck(hz, baseDelay + i * 0.068, 0.46, winBoost));
      return;
    }

    // Caves marimba win arpeggio (A minor -> Picardy A major sparkle on trophies)
    const notes = pickTier(
      [440.0, 523.25, 659.25],
      [440.0, 523.25, 659.25, 880.0],
      [440.0, 554.37, 659.25, 880.0, 1108.73]
    );
    notes.forEach((hz, i) => {
      this.playMarimbaNote(hz, baseDelay + i * 0.065, 0.42, winBoost);
    });
  }
}

export const sound = new SoundEngine();
