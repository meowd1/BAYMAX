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

/** Synthesizes gentle Web Audio earcons and triggers matching Android haptics. */
export function useEarcons() {
  const ctxRef = useRef<AudioContext | null>(null);

  const ensureContext = useCallback(() => {
    if (typeof window === "undefined") return null;
    if (!ctxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        ctxRef.current = new AudioCtx();
      }
    }
    if (ctxRef.current && ctxRef.current.state === "suspended") {
      void ctxRef.current.resume().catch(() => {});
    }
    return ctxRef.current;
  }, []);

  const playTone = useCallback(
    (
      ctx: AudioContext,
      freq: number,
      startOffset: number,
      duration: number,
      gainPeak = 0.08,
      type: OscillatorType = "sine"
    ) => {
      const t0 = ctx.currentTime + startOffset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(gainPeak, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    },
    []
  );

  const trigger = useCallback(
    (kind: EarconKind) => {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        try {
          navigator.vibrate(HAPTICS[kind]);
        } catch {
          // ignore if blocked before gesture
        }
      }
      const ctx = ensureContext();
      if (!ctx) return;

      switch (kind) {
        case "connected":
          playTone(ctx, 440, 0, 0.14, 0.07);
          playTone(ctx, 587.33, 0.11, 0.18, 0.07);
          break;
        case "listening":
          playTone(ctx, 523.25, 0, 0.09, 0.05);
          break;
        case "guiding_on":
          playTone(ctx, 392, 0, 0.1, 0.07);
          playTone(ctx, 523.25, 0.09, 0.1, 0.07);
          playTone(ctx, 659.25, 0.18, 0.18, 0.07);
          break;
        case "guiding_off":
          playTone(ctx, 523.25, 0, 0.1, 0.06);
          playTone(ctx, 392, 0.1, 0.16, 0.06);
          break;
        case "alert_caution":
          playTone(ctx, 660, 0, 0.14, 0.09, "triangle");
          playTone(ctx, 660, 0.17, 0.14, 0.09, "triangle");
          break;
        case "alert_stop":
          playTone(ctx, 880, 0, 0.14, 0.13, "triangle");
          playTone(ctx, 880, 0.17, 0.14, 0.13, "triangle");
          playTone(ctx, 880, 0.34, 0.2, 0.13, "triangle");
          break;
        case "error":
          playTone(ctx, 330, 0, 0.15, 0.07);
          playTone(ctx, 261.63, 0.14, 0.22, 0.07);
          break;
      }
    },
    [ensureContext, playTone]
  );

  return { unlockAudio: ensureContext, trigger };
}
