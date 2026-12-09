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

const HAPTICS: Record<EarconKind, number[]> = {
  connected: [30],
  listening: [15],
  guiding_on: [40, 40, 40],
  guiding_off: [30],
  alert_caution: [80],
  alert_stop: [140, 60, 140],
  error: [60, 40, 60],
};

/** Synthesizes gentle Web Audio earcons and triggers matching haptics (no external audio assets). */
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
        navigator.vibrate(HAPTICS[kind]);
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
          playTone(ctx, 660, 0, 0.16, 0.09, "triangle");
          break;
        case "alert_stop":
          playTone(ctx, 880, 0, 0.14, 0.12, "triangle");
          playTone(ctx, 880, 0.16, 0.18, 0.12, "triangle");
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
