"use client";

import { useCallback, useRef } from "react";

export type EarconKind =
  | "connected"
  | "listening"
  | "guiding_on"
  | "guiding_off"
  | "alert_caution"
  | "alert_stop"
  | "error";

/** Distinct Android vibration patterns (stop = strongest). */
const HAPTICS: Record<EarconKind, number[]> = {
  connected: [35],
  listening: [18],
  guiding_on: [45, 45, 45],
  guiding_off: [35],
  alert_caution: [100, 40, 100],
  alert_stop: [220, 70, 220, 70, 220],
  error: [70, 40, 70],
};

interface ToneStep {
  freq: number;
  offset: number;
  duration: number;
  gain: number;
  type?: OscillatorType;
}

const EARCON_TONES: Record<EarconKind, readonly ToneStep[]> = {
  connected: [
    { freq: 440, offset: 0, duration: 0.14, gain: 0.07 },
    { freq: 587.33, offset: 0.11, duration: 0.18, gain: 0.07 },
  ],
  listening: [{ freq: 523.25, offset: 0, duration: 0.09, gain: 0.05 }],
  guiding_on: [
    { freq: 392, offset: 0, duration: 0.1, gain: 0.07 },
    { freq: 523.25, offset: 0.09, duration: 0.1, gain: 0.07 },
    { freq: 659.25, offset: 0.18, duration: 0.18, gain: 0.07 },
  ],
  guiding_off: [
    { freq: 523.25, offset: 0, duration: 0.1, gain: 0.06 },
    { freq: 392, offset: 0.1, duration: 0.16, gain: 0.06 },
  ],
  alert_caution: [
    { freq: 660, offset: 0, duration: 0.14, gain: 0.09, type: "triangle" },
    { freq: 660, offset: 0.17, duration: 0.14, gain: 0.09, type: "triangle" },
  ],
  alert_stop: [
    { freq: 880, offset: 0, duration: 0.14, gain: 0.13, type: "triangle" },
    { freq: 880, offset: 0.17, duration: 0.14, gain: 0.13, type: "triangle" },
    { freq: 880, offset: 0.34, duration: 0.2, gain: 0.13, type: "triangle" },
  ],
  error: [
    { freq: 330, offset: 0, duration: 0.15, gain: 0.07 },
    { freq: 261.63, offset: 0.14, duration: 0.22, gain: 0.07 },
  ],
};

/** Synthesizes gentle Web Audio earcons and triggers matching Android haptics. */
export function useEarcons() {
  const ctxRef = useRef<AudioContext | null>(null);

  const ensureContext = useCallback(() => {
    if (typeof window === "undefined") return null;
    if (!ctxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) ctxRef.current = new AudioCtx();
    }
    if (ctxRef.current?.state === "suspended") {
      void ctxRef.current.resume().catch(() => {});
    }
    return ctxRef.current;
  }, []);

  const playTone = useCallback((ctx: AudioContext, step: ToneStep) => {
    const t0 = ctx.currentTime + step.offset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = step.type ?? "sine";
    osc.frequency.setValueAtTime(step.freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(step.gain, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + step.duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + step.duration + 0.02);
  }, []);

  const trigger = useCallback(
    (kind: EarconKind) => {
      try {
        navigator?.vibrate?.(HAPTICS[kind]);
      } catch {
        // ignore if blocked before gesture
      }
      const ctx = ensureContext();
      if (!ctx) return;
      for (const step of EARCON_TONES[kind]) {
        playTone(ctx, step);
      }
    },
    [ensureContext, playTone]
  );

  return { unlockAudio: ensureContext, trigger };
}
