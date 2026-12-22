/**
 * Subtle tactile micro-haptics for mobile browsers/PWAs supporting navigator.vibrate.
 * Gracefully no-ops on desktop and platforms without Vibration API support.
 */
class HapticsEngine {
  private enabled = true;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  private pulse(pattern: number | number[]): void {
    if (!this.enabled) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore permission or platform errors
    }
  }

  /** Light tactile tap when a swipe is blocked. */
  blocked(): void {
    this.pulse(8);
  }

  /** Crisp micro-click when one or more dots land on a matching goal. */
  seated(): void {
    this.pulse(10);
  }

  /** Punchy double-tap when a cracked obsidian block shatters. */
  shatter(): void {
    this.pulse([10, 22, 14]);
  }

  /** Celebratory pulse sequence on puzzle completion. */
  win(isPerfect: boolean): void {
    this.pulse(isPerfect ? [12, 36, 12, 36, 24] : [12, 42, 18]);
  }
}

export const haptics = new HapticsEngine();
