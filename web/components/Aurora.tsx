"use client";

import { useEffect, useState } from "react";
import type { OrbVisualState } from "@/lib/protocol";
import type { BaymaxTheme } from "@/lib/useTheme";

export interface AuroraProps {
  state: OrbVisualState;
  audioLevel: number;
  seeing: boolean;
  guiding: boolean;
  blackScreen: boolean;
  alarmRinging?: boolean;
  safety?: boolean;
  theme?: BaymaxTheme;
  enabled?: boolean;
}

/**
 * Layered CSS gradient curtains orbiting the BAYMAX orb.
 * Zero large blur filters; transform/opacity only, pauses when hidden,
 * auto-degrades if avg frame time >24ms for 2s, and disables in power-save/guide mode.
 */
export function Aurora({
  state,
  audioLevel,
  seeing,
  guiding,
  blackScreen,
  alarmRinging = false,
  safety = false,
  theme = "night",
  enabled = true,
}: AuroraProps) {
  const [reducedMotion, setReducedMotion] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const [docHidden, setDocHidden] = useState(false);

  const activeFeature =
    enabled && !blackScreen && !guiding && state !== "disconnected" && state !== "resting";

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      mq.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  // Measure frame time when actively animating; auto-degrade if >24ms for 2s
  useEffect(() => {
    if (!activeFeature || reducedMotion || degraded || docHidden || typeof window === "undefined") {
      return;
    }
    if (state !== "speaking" && state !== "thinking" && state !== "listening" && !alarmRinging) {
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let windowStart = lastTs;
    let frameCount = 0;
    let totalMs = 0;
    let slowStreakMs = 0;

    const tick = (now: number) => {
      const dt = now - lastTs;
      lastTs = now;
      if (dt > 0 && dt < 500) {
        frameCount += 1;
        totalMs += dt;
      }
      if (now - windowStart >= 500) {
        const avg = frameCount > 0 ? totalMs / frameCount : 16;
        if (avg > 24) {
          slowStreakMs += now - windowStart;
          if (slowStreakMs >= 2000) {
            setDegraded(true);
            return;
          }
        } else {
          slowStreakMs = 0;
        }
        windowStart = now;
        frameCount = 0;
        totalMs = 0;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeFeature, alarmRinging, degraded, docHidden, reducedMotion, state]);

  if (!activeFeature) return null;

  const isErrorOrSafety = safety || state === "error";
  const blendMode = theme === "light" ? "soft-light" : "screen";

  const clampedAudio = Math.max(0, Math.min(1, audioLevel));
  const spread =
    state === "speaking"
      ? 1 + clampedAudio * 0.16
      : state === "listening"
        ? 1 + clampedAudio * 0.08
        : 1;

  let baseOpacity = 0.08;
  if (alarmRinging || isErrorOrSafety) baseOpacity = 0.68;
  else if (state === "speaking") baseOpacity = 0.42 + clampedAudio * 0.52;
  else if (state === "listening") baseOpacity = 0.24 + clampedAudio * 0.36;
  else if (state === "thinking") baseOpacity = 0.34;
  else if (seeing) baseOpacity = 0.3;

  const simpleMode = reducedMotion || degraded || docHidden;

  if (simpleMode) {
    const simpleBg = isErrorOrSafety
      ? "radial-gradient(circle, rgba(227,139,109,0.48) 0%, rgba(242,182,107,0.16) 52%, transparent 74%)"
      : alarmRinging
        ? "radial-gradient(circle, rgba(242,182,107,0.52) 0%, rgba(46,230,197,0.18) 54%, transparent 74%)"
        : "radial-gradient(circle, rgba(46,230,197,0.34) 0%, rgba(77,124,255,0.16) 54%, transparent 74%)";

    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-24 transition-opacity duration-500"
        style={{
          contain: "paint",
          opacity: baseOpacity,
          mixBlendMode: blendMode,
          background: simpleBg,
        }}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute -inset-28 overflow-visible transition-all duration-500 ease-out"
      style={{
        contain: "paint",
        opacity: baseOpacity,
        transform: `scale(${spread.toFixed(3)})`,
        mixBlendMode: blendMode,
      }}
    >
      {/* Curtain 1: Teal vertical wave */}
      <div
        className="aurora-curtain-1 absolute inset-0 rounded-full"
        style={{
          willChange: "transform, opacity",
          background: isErrorOrSafety
            ? "linear-gradient(125deg, rgba(227,139,109,0.65) 10%, rgba(242,182,107,0.3) 50%, transparent 80%)"
            : alarmRinging
              ? "linear-gradient(125deg, rgba(242,182,107,0.7) 10%, rgba(46,230,197,0.35) 55%, transparent 82%)"
              : "linear-gradient(125deg, rgba(46,230,197,0.62) 8%, rgba(124,255,212,0.34) 48%, transparent 80%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 76% 68% at 50% 48%, #000 32%, rgba(0,0,0,0.45) 58%, transparent 78%)",
          maskImage:
            "radial-gradient(ellipse 76% 68% at 50% 48%, #000 32%, rgba(0,0,0,0.45) 58%, transparent 78%)",
        }}
      />

      {/* Curtain 2: Cyan-Mint shimmer */}
      <div
        className="aurora-curtain-2 absolute inset-3 rounded-full"
        style={{
          willChange: "transform, opacity",
          opacity: state === "listening" || seeing ? 0.92 : 0.72,
          background: isErrorOrSafety
            ? "linear-gradient(235deg, rgba(242,182,107,0.5) 12%, rgba(227,139,109,0.22) 55%, transparent 82%)"
            : "linear-gradient(235deg, rgba(53,200,255,0.56) 10%, rgba(124,255,212,0.32) 52%, transparent 82%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 72% 80% at 52% 46%, #000 28%, rgba(0,0,0,0.4) 56%, transparent 76%)",
          maskImage:
            "radial-gradient(ellipse 72% 80% at 52% 46%, #000 28%, rgba(0,0,0,0.4) 56%, transparent 76%)",
        }}
      />

      {/* Curtain 3: Cool Blue depth band */}
      <div
        className="aurora-curtain-3 absolute inset-5 rounded-full"
        style={{
          willChange: "transform, opacity",
          opacity: state === "thinking" || state === "speaking" ? 0.85 : 0.45,
          background: isErrorOrSafety
            ? "linear-gradient(15deg, rgba(227,139,109,0.4) 10%, transparent 72%)"
            : "linear-gradient(15deg, rgba(77,124,255,0.58) 12%, rgba(53,200,255,0.28) 54%, transparent 80%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 82% 66% at 48% 54%, #000 26%, rgba(0,0,0,0.35) 54%, transparent 76%)",
          maskImage:
            "radial-gradient(ellipse 82% 66% at 48% 54%, #000 26%, rgba(0,0,0,0.35) 54%, transparent 76%)",
        }}
      />

      {/* Curtain 4: Faint Violet / Amber harmonic ribbon */}
      <div
        className="aurora-curtain-4 absolute inset-6 rounded-full"
        style={{
          willChange: "transform, opacity",
          opacity: state === "speaking" || alarmRinging ? 0.72 : 0.25,
          background: alarmRinging
            ? "linear-gradient(310deg, rgba(242,182,107,0.55) 14%, rgba(138,124,255,0.2) 52%, transparent 78%)"
            : "linear-gradient(310deg, rgba(138,124,255,0.38) 10%, rgba(46,230,197,0.22) 50%, transparent 78%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 68% 76% at 50% 50%, #000 24%, rgba(0,0,0,0.35) 50%, transparent 74%)",
          maskImage:
            "radial-gradient(ellipse 68% 76% at 50% 50%, #000 24%, rgba(0,0,0,0.35) 50%, transparent 74%)",
        }}
      />

      {/* Slim reactive ring for listening / seeing */}
      {(state === "listening" || seeing) && !isErrorOrSafety && (
        <div
          className="absolute inset-20 rounded-full border transition-all duration-300"
          style={{
            borderColor: seeing ? "rgba(53,200,255,0.55)" : "rgba(46,230,197,0.48)",
            transform: `scale(${(1 + clampedAudio * 0.1).toFixed(3)})`,
          }}
        />
      )}
    </div>
  );
}
