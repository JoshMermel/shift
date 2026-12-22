/**
 * Minimalist Web Audio synthesizer inspired by Move's signature minor-scale chimes.
 * Generates warm marimba-like tones with zero external audio assets.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  // A natural minor scale across an octave (A4..A5)
  private readonly minorScaleHz = [440.0, 493.88, 523.25, 587.33, 659.25, 698.46, 783.99, 880.0];

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(freq: number, startOffset: number, duration: number, gainPeak: number, type: OscillatorType = 'sine'): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  // Bright crystalline pentatonic chime scale for Ice mode
  private readonly iceScaleHz = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

  playMove(moveIndex: number, newlySeated: boolean, isIce = false): void {
    const scale = isIce ? this.iceScaleHz : this.minorScaleHz;
    const hz = scale[moveIndex % scale.length];
    this.tone(hz, 0, isIce ? 0.2 : 0.16, isIce ? 0.075 : 0.09, 'sine');
    this.tone(hz * (isIce ? 3 : 2), 0, isIce ? 0.12 : 0.09, isIce ? 0.02 : 0.025, 'triangle');
    if (newlySeated) {
      this.tone(hz * 1.5, 0.03, 0.14, 0.045, 'sine');
    }
  }

  playBlocked(): void {
    this.tone(145, 0, 0.09, 0.07, 'triangle');
  }

  playUndo(): void {
    this.tone(329.63, 0, 0.1, 0.055, 'sine');
  }

  playWin(isPerfect: boolean): void {
    const notes = isPerfect ? [440, 523.25, 659.25, 880, 1046.5] : [440, 523.25, 659.25, 880];
    notes.forEach((hz, i) => {
      this.tone(hz, i * 0.065, 0.36, isPerfect ? 0.1 : 0.08, 'sine');
      this.tone(hz * 2, i * 0.065, 0.18, 0.02, 'triangle');
    });
  }
}

export const sound = new SoundEngine();
