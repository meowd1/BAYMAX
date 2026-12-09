"use client";

import { useEffect, useRef } from "react";

/**
 * Synthesizes a calm, rising WebAudio chime loop while a foreground alarm is ringing.
 * Ramps volume smoothly over ~20 seconds, pairs with vibration, and uses zero external audio files.
 */
export function useAlarmAudio(ringing: boolean, mutedCue = false) {
  const ctxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!ringing || typeof window === "undefined") return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    ctxRef.current = ctx;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    const startedAt = Date.now();
    const notesHz = [523.25, 659.25, 783.99, 1046.5]; // C5 - E5 - G5 - C6 gentle harmonic rise

    const playChimeCycle = () => {
      if (ctx.state === "closed") return;
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      const elapsedS = (Date.now() - startedAt) / 1000;
      const rampFactor = Math.min(1, elapsedS / 20);
      const peakGain = mutedCue ? 0.08 : 0.04 + rampFactor * 0.44;

      const t0 = ctx.currentTime + 0.02;
      notesHz.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx % 2 === 0 ? "sine" : "triangle";
        osc.frequency.setValueAtTime(freq, t0 + idx * 0.16);
        gain.gain.setValueAtTime(0.0001, t0 + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(peakGain, t0 + idx * 0.16 + 0.06);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + idx * 0.16 + 0.55);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0 + idx * 0.16);
        osc.stop(t0 + idx * 0.16 + 0.6);
      });

      if (!mutedCue && typeof navigator !== "undefined" && "vibrate" in navigator) {
        try {
          navigator.vibrate([180, 90, 180]);
        } catch {
          // ignore vibrate restrictions
        }
      }
    };

    playChimeCycle();
    const id = window.setInterval(playChimeCycle, 2200);

    return () => {
      window.clearInterval(id);
      const active = ctxRef.current;
      ctxRef.current = null;
      if (active && active.state !== "closed") {
        void active.close().catch(() => {});
      }
    };
  }, [ringing, mutedCue]);
}
