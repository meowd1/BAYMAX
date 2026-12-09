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

function computeAuroraMetrics(
  state: OrbVisualState,
  audioLevel: number,
  seeing: boolean,
  alarmRinging: boolean,
  isErrorOrSafety: boolean
) {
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

  return { clampedAudio, spread, baseOpacity };
}

function resolveCurtainBackgrounds(isErrorOrSafety: boolean, alarmRinging: boolean) {
  if (isErrorOrSafety) {
    return {
      c1: "linear-gradient(125deg, rgba(227,139,109,0.65) 10%, rgba(242,182,107,0.3) 50%, transparent 80%)",
      c2: "linear-gradient(235deg, rgba(242,182,107,0.5) 12%, rgba(227,139,109,0.22) 55%, transparent 82%)",
      c3: "linear-gradient(15deg, rgba(227,139,109,0.4) 10%, transparent 72%)",
      c4: "linear-gradient(310deg, rgba(138,124,255,0.38) 10%, rgba(46,230,197,0.22) 50%, transparent 78%)",
    };
  }
  return {
    c1: alarmRinging
      ? "linear-gradient(125deg, rgba(242,182,107,0.7) 10%, rgba(46,230,197,0.35) 55%, transparent 82%)"
      : "linear-gradient(125deg, rgba(46,230,197,0.62) 8%, rgba(124,255,212,0.34) 48%, transparent 80%)",
    c2: "linear-gradient(235deg, rgba(53,200,255,0.56) 10%, rgba(124,255,212,0.32) 52%, transparent 82%)",
    c3: "linear-gradient(15deg, rgba(77,124,255,0.58) 12%, rgba(53,200,255,0.28) 54%, transparent 80%)",
    c4: alarmRinging
      ? "linear-gradient(310deg, rgba(242,182,107,0.55) 14%, rgba(138,124,255,0.2) 52%, transparent 78%)"
      : "linear-gradient(310deg, rgba(138,124,255,0.38) 10%, rgba(46,230,197,0.22) 50%, transparent 78%)",
  };
}

function SimpleAuroraGlow({
  isErrorOrSafety,
  alarmRinging,
  baseOpacity,
  blendMode,
}: {
  isErrorOrSafety: boolean;
  alarmRinging: boolean;
  baseOpacity: number;
  blendMode: "soft-light" | "screen";
}) {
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

const ANIMATED_AURORA_STATES = new Set<OrbVisualState>(["speaking", "thinking", "listening"]);

function startAuroraPerfMonitor(onDegrade: () => void): () => void {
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
      slowStreakMs = avg > 24 ? slowStreakMs + (now - windowStart) : 0;
      if (slowStreakMs >= 2000) {
        onDegrade();
        return;
      }
      windowStart = now;
      frameCount = 0;
      totalMs = 0;
    }
    rafId = window.requestAnimationFrame(tick);
  };

  rafId = window.requestAnimationFrame(tick);
  return () => window.cancelAnimationFrame(rafId);
}

const INACTIVE_AURORA_STATES = new Set<OrbVisualState>(["disconnected", "resting"]);

function useAuroraMotionFlags() {
  const [reducedMotion, setReducedMotion] = useState(false);
  const [docHidden, setDocHidden] = useState(false);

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

  return { reducedMotion, docHidden };
}

function resolveCurtainProps(
  state: OrbVisualState,
  seeing: boolean,
  alarmRinging: boolean,
  isErrorOrSafety: boolean
) {
  return {
    bg: resolveCurtainBackgrounds(isErrorOrSafety, alarmRinging),
    c2Opacity: state === "listening" || seeing ? 0.92 : 0.72,
    c3Opacity: state === "thinking" || state === "speaking" ? 0.85 : 0.45,
    c4Opacity: state === "speaking" || alarmRinging ? 0.72 : 0.25,
    ringBorder: seeing ? "rgba(53,200,255,0.55)" : "rgba(46,230,197,0.48)",
    showRing: (state === "listening" || seeing) && !isErrorOrSafety,
  };
}

function AuroraCurtainLayers({
  state,
  seeing,
  alarmRinging,
  isErrorOrSafety,
  clampedAudio,
  baseOpacity,
  spread,
  blendMode,
}: {
  state: OrbVisualState;
  seeing: boolean;
  alarmRinging: boolean;
  isErrorOrSafety: boolean;
  clampedAudio: number;
  baseOpacity: number;
  spread: number;
  blendMode: "soft-light" | "screen";
}) {
  const { bg, c2Opacity, c3Opacity, c4Opacity, ringBorder, showRing } = resolveCurtainProps(
    state,
    seeing,
    alarmRinging,
    isErrorOrSafety
  );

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
      <div
        className="aurora-curtain-1 absolute inset-0 rounded-full"
        style={{
          willChange: "transform, opacity",
          background: bg.c1,
          WebkitMaskImage:
            "radial-gradient(ellipse 76% 68% at 50% 48%, #000 32%, rgba(0,0,0,0.45) 58%, transparent 78%)",
          maskImage:
            "radial-gradient(ellipse 76% 68% at 50% 48%, #000 32%, rgba(0,0,0,0.45) 58%, transparent 78%)",
        }}
      />
      <div
        className="aurora-curtain-2 absolute inset-3 rounded-full"
        style={{
          willChange: "transform, opacity",
          opacity: c2Opacity,
          background: bg.c2,
          WebkitMaskImage:
            "radial-gradient(ellipse 72% 80% at 52% 46%, #000 28%, rgba(0,0,0,0.4) 56%, transparent 76%)",
          maskImage:
            "radial-gradient(ellipse 72% 80% at 52% 46%, #000 28%, rgba(0,0,0,0.4) 56%, transparent 76%)",
        }}
      />
      <div
        className="aurora-curtain-3 absolute inset-5 rounded-full"
        style={{
          willChange: "transform, opacity",
          opacity: c3Opacity,
          background: bg.c3,
          WebkitMaskImage:
            "radial-gradient(ellipse 82% 66% at 48% 54%, #000 26%, rgba(0,0,0,0.35) 54%, transparent 76%)",
          maskImage:
            "radial-gradient(ellipse 82% 66% at 48% 54%, #000 26%, rgba(0,0,0,0.35) 54%, transparent 76%)",
        }}
      />
      <div
        className="aurora-curtain-4 absolute inset-6 rounded-full"
        style={{
          willChange: "transform, opacity",
          opacity: c4Opacity,
          background: bg.c4,
          WebkitMaskImage:
            "radial-gradient(ellipse 68% 76% at 50% 50%, #000 24%, rgba(0,0,0,0.35) 50%, transparent 74%)",
          maskImage:
            "radial-gradient(ellipse 68% 76% at 50% 50%, #000 24%, rgba(0,0,0,0.35) 50%, transparent 74%)",
        }}
      />
      {showRing && (
        <div
          className="absolute inset-20 rounded-full border transition-all duration-300"
          style={{
            borderColor: ringBorder,
            transform: `scale(${(1 + clampedAudio * 0.1).toFixed(3)})`,
          }}
        />
      )}
    </div>
  );
}

function buildAuroraRenderSpec(props: AuroraProps) {
  const alarmRinging = Boolean(props.alarmRinging);
  const isErrorOrSafety = Boolean(props.safety) || props.state === "error";
  const blendMode: "soft-light" | "screen" = props.theme === "light" ? "soft-light" : "screen";
  const metrics = computeAuroraMetrics(
    props.state,
    props.audioLevel,
    props.seeing,
    alarmRinging,
    isErrorOrSafety
  );
  return { alarmRinging, isErrorOrSafety, blendMode, ...metrics };
}

/** Layered CSS gradient curtains orbiting the BAYMAX orb (with auto-degrade monitor). */
export function Aurora(props: AuroraProps) {
  const [degraded, setDegraded] = useState(false);
  const { reducedMotion, docHidden } = useAuroraMotionFlags();

  const activeFeature =
    props.enabled !== false &&
    !props.blackScreen &&
    !props.guiding &&
    !INACTIVE_AURORA_STATES.has(props.state);
  const animated = ANIMATED_AURORA_STATES.has(props.state) || Boolean(props.alarmRinging);
  const staticMode = reducedMotion || degraded || docHidden;

  useEffect(() => {
    if (!activeFeature || staticMode || !animated) return;
    return startAuroraPerfMonitor(() => setDegraded(true));
  }, [activeFeature, animated, staticMode]);

  if (!activeFeature) return null;

  const spec = buildAuroraRenderSpec(props);

  if (staticMode) {
    return (
      <SimpleAuroraGlow
        isErrorOrSafety={spec.isErrorOrSafety}
        alarmRinging={spec.alarmRinging}
        baseOpacity={spec.baseOpacity}
        blendMode={spec.blendMode}
      />
    );
  }

  return (
    <AuroraCurtainLayers
      state={props.state}
      seeing={props.seeing}
      alarmRinging={spec.alarmRinging}
      isErrorOrSafety={spec.isErrorOrSafety}
      clampedAudio={spec.clampedAudio}
      baseOpacity={spec.baseOpacity}
      spread={spec.spread}
      blendMode={spec.blendMode}
    />
  );
}
