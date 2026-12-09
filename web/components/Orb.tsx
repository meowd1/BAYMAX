"use client";

import type { OrbOverlay, OrbVisualState } from "@/lib/protocol";
import type { BaymaxTheme } from "@/lib/useTheme";
import { Aurora } from "./Aurora";
import { OrbEyes } from "./OrbEyes";
import { WaterRing } from "./WaterRing";

interface OrbProps {
  state: OrbVisualState;
  overlays: OrbOverlay[];
  audioLevel: number;
  seeing: boolean;
  guiding: boolean;
  blackScreen?: boolean;
  alarmRinging?: boolean;
  theme?: BaymaxTheme;
  auroraEnabled?: boolean;
  sizePx?: number;
}

const BREATH_CLASS: Partial<Record<OrbVisualState, string>> = {
  disconnected: "animate-baymax-slow-breath",
  resting: "animate-baymax-slow-breath",
  idle: "animate-baymax-breath",
  thinking: "animate-baymax-think-breath",
};

function computeReactiveScale(state: OrbVisualState, audioLevel: number): number {
  if (state === "listening") return 1 + audioLevel * 0.06;
  if (state === "speaking") return 1 + audioLevel * 0.07;
  return 1;
}

function SeeingRing({ guiding }: { guiding: boolean }) {
  return (
    <div
      className="pointer-events-none absolute -inset-3 rounded-full border border-dashed border-[#BFC7CC] animate-baymax-spin"
      aria-hidden="true"
    >
      <span
        className={`absolute -top-1 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full ${
          guiding ? "bg-emerald-500" : "bg-neutral-500"
        }`}
      />
    </div>
  );
}

function OrbAlertRing({ urgent }: { urgent: boolean }) {
  return (
    <div
      className={`pointer-events-none absolute -inset-2 rounded-full border-2 animate-ping ${
        urgent ? "border-[#E38B6D]" : "border-[#F2B66B]"
      }`}
      style={{ animationDuration: "1.6s" }}
      aria-hidden="true"
    />
  );
}

function OrbOverlayDecor({
  state,
  audioLevel,
  seeing,
  guiding,
  overlays,
}: {
  state: OrbVisualState;
  audioLevel: number;
  seeing: boolean;
  guiding: boolean;
  overlays: OrbOverlay[];
}) {
  const waterOverlay = overlays.find((o) => o.kind === "water");
  const reminderOverlay = overlays.find((o) => o.kind === "reminder");
  const alertOverlay = overlays.find((o) => o.kind === "alert");

  return (
    <>
      {state === "listening" && (
        <div
          className="pointer-events-none absolute -inset-4 rounded-full border border-neutral-300/70 transition-transform duration-150"
          style={{ transform: `scale(${1 + audioLevel * 0.14})`, opacity: 0.35 + audioLevel * 0.5 }}
          aria-hidden="true"
        />
      )}
      {(seeing || guiding) && <SeeingRing guiding={guiding} />}
      {(reminderOverlay || alertOverlay) && (
        <OrbAlertRing urgent={alertOverlay?.urgency === "stop"} />
      )}
      {state === "error" && (
        <div
          className="pointer-events-none absolute -inset-1.5 rounded-full border-2 border-[#F2B66B]"
          aria-hidden="true"
        />
      )}
      {waterOverlay?.kind === "water" && (
        <WaterRing totalMl={waterOverlay.totalMl} goalMl={waterOverlay.goalMl} />
      )}
    </>
  );
}

function resolveOrbVisuals(
  state: OrbVisualState,
  overlays: OrbOverlay[],
  audioLevel: number,
  sizePx?: number
) {
  const safetyOverlay = overlays.some((o) => o.kind === "safety");
  const memoryPending = overlays.some((o) => o.kind === "memory_pending");
  const reactiveScale = computeReactiveScale(state, audioLevel);
  const breathClass = BREATH_CLASS[state] ?? "";
  const orbBg = safetyOverlay
    ? "radial-gradient(circle at 35% 30%, #FFFFFF 0%, #F6D5C8 100%)"
    : "radial-gradient(circle at 32% 28%, #FFFFFF 0%, #F7F7F4 58%, #EFEFEA 100%)";
  const sizeStyle = sizePx
    ? { width: `${sizePx}px`, height: `${sizePx}px` }
    : { width: "min(72vw, 52vh, 360px)", height: "min(72vw, 52vh, 360px)" };
  let orbOpacity = 1;
  if (state === "disconnected") orbOpacity = 0.65;
  else if (memoryPending) orbOpacity = 0.94;
  return { safetyOverlay, reactiveScale, breathClass, orbBg, sizeStyle, orbOpacity };
}

/** Presentational animated white orb with two black oval eyes and ambient aurora curtains. */
export function Orb({
  state,
  overlays,
  audioLevel,
  seeing,
  guiding,
  blackScreen = false,
  alarmRinging = false,
  theme = "night",
  auroraEnabled = true,
  sizePx,
}: OrbProps) {
  const visuals = resolveOrbVisuals(state, overlays, audioLevel, sizePx);

  return (
    <div
      className="relative flex items-center justify-center select-none"
      style={visuals.sizeStyle}
    >
      <Aurora
        state={state}
        audioLevel={audioLevel}
        seeing={seeing}
        guiding={guiding}
        blackScreen={blackScreen}
        alarmRinging={alarmRinging}
        safety={visuals.safetyOverlay}
        theme={theme}
        enabled={auroraEnabled}
      />

      <OrbOverlayDecor
        state={state}
        audioLevel={audioLevel}
        seeing={seeing}
        guiding={guiding}
        overlays={overlays}
      />

      <div
        className={`relative flex h-full w-full items-center justify-center rounded-full transition-all duration-300 ease-in-out ${visuals.breathClass}`}
        style={{
          background: visuals.orbBg,
          boxShadow: "var(--orb-shadow, 0 30px 60px rgba(0,0,0,0.08), 0 6px 14px rgba(0,0,0,0.05))",
          opacity: visuals.orbOpacity,
          filter: state === "thinking" ? "brightness(0.98)" : undefined,
          transform: `scale(${visuals.reactiveScale.toFixed(3)})`,
        }}
      >
        <OrbEyes state={state} seeing={seeing || guiding} />
      </div>
    </div>
  );
}
