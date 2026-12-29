/**
 * Offline synthesized walkie-talkie audio cues using Web Audio API.
 * Zero external audio files required.
 */

class RadioTones {
  private ctx: AudioContext | null = null;
  public enabled = true;

  public unlock(): void {
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    } catch {
      // AudioContext unavailable in restricted environment
    }
  }

  private playTone(
    freq: number,
    durationMs: number,
    delayMs = 0,
    type: OscillatorType = 'sine',
    gainLevel = 0.08
  ): void {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;
    try {
      const now = this.ctx.currentTime + delayMs / 1000;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainLevel, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + durationMs / 1000 + 0.02);
    } catch {
      // Ignore synthesis errors
    }
  }

  /** Crisp two-tone transmit open chirp */
  public playTransmitStart(): void {
    this.playTone(980, 48, 0, 'triangle', 0.09);
    this.playTone(1320, 58, 52, 'triangle', 0.08);
  }

  /** Classic walkie-talkie "roger" end beep */
  public playRogerBeep(): void {
    this.playTone(1180, 62, 0, 'sine', 0.08);
    this.playTone(880, 90, 68, 'sine', 0.07);
  }

  /** Incoming transmission notification chirp */
  public playReceiveStart(): void {
    this.playTone(760, 44, 0, 'sine', 0.055);
  }

  /** Busy / denied double low buzz */
  public playBusyTone(): void {
    this.playTone(300, 75, 0, 'square', 0.045);
    this.playTone(240, 95, 95, 'square', 0.045);
  }

  /** Connected confirmation chime */
  public playConnected(): void {
    this.playTone(660, 60, 0, 'sine', 0.06);
    this.playTone(990, 85, 65, 'sine', 0.06);
  }

  /** Disconnected tone */
  public playDisconnected(): void {
    this.playTone(520, 70, 0, 'sine', 0.05);
    this.playTone(340, 100, 75, 'sine', 0.05);
  }
}

export const radioTones = new RadioTones();

export function triggerHaptic(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported vibration API
  }
}
