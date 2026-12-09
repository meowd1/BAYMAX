"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Computes an exponentially smoothed audio RMS level (0..1, alpha=0.2)
 * from a MediaStreamTrack (mic or remote agent audio) without mutating LiveKit state.
 */
export function useAudioLevel(track: MediaStreamTrack | null | undefined, active: boolean): number {
  const [level, setLevel] = useState(0);
  const emaRef = useRef(0);
  const lastEmittedRef = useRef(0);
  const lastEmitTsRef = useRef(0);

  useEffect(() => {
    if (!active || !track || typeof window === "undefined") {
      emaRef.current = 0;
      lastEmittedRef.current = 0;
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const stream = new MediaStream([track]);
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    let rafId = 0;

    const tick = (now: number) => {
      if (document.hidden) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        const centered = ((data[i] ?? 128) - 128) / 128;
        sum += centered * centered;
      }
      const rms = Math.min(1, Math.sqrt(sum / data.length) * 3.0);
      const next = emaRef.current * 0.8 + rms * 0.2;
      emaRef.current = next;

      // Throttle state commits (~30 Hz max) and skip micro-jitter (< 0.015) during silence
      const delta = Math.abs(next - lastEmittedRef.current);
      if (
        now - lastEmitTsRef.current >= 33 &&
        (delta >= 0.015 || (next < 0.01 && lastEmittedRef.current > 0))
      ) {
        const snapped = next < 0.01 ? 0 : Number(next.toFixed(3));
        lastEmittedRef.current = snapped;
        lastEmitTsRef.current = now;
        setLevel(snapped);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      src.disconnect();
      analyser.disconnect();
      void ctx.close().catch(() => {});
    };
  }, [track, active]);

  return active && track ? level : 0;
}
