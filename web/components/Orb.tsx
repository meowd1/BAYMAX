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
  const waterOverlay = overlays.find((o) => o.kind === "water");
  const reminderOverlay = overlays.find((o) => o.kind === "reminder");
  const safetyOverlay = overlays.find((o) => o.kind === "safety");
  const alertOverlay = overlays.find((o) => o.kind === "alert");
  const memoryPending = overlays.some((o) => o.kind === "memory_pending");

  const reactiveScale =
    state === "listening"
      ? 1 + audioLevel * 0.06
      : state === "speaking"
        ? 1 + audioLevel * 0.07
        : 1;

  const breathClass =
    state === "disconnected" || state === "resting"
      ? "animate-baymax-slow-breath"
      : state === "idle"
        ? "animate-baymax-breath"
        : state === "thinking"
          ? "animate-baymax-think-breath"
          : "";

  const orbBg = safetyOverlay
    ? "radial-gradient(circle at 35% 30%, #FFFFFF 0%, #F6D5C8 100%)"
    : "radial-gradient(circle at 32% 28%, #FFFFFF 0%, #F7F7F4 58%, #EFEFEA 100%)";

  const sizeStyle = sizePx
    ? { width: `${sizePx}px`, height: `${sizePx}px` }
    : { width: "min(72vw, 52vh, 360px)", height: "min(72vw, 52vh, 360px)" };

  return (
    <div className="relative flex items-center justify-center select-none" style={sizeStyle}>
      <Aurora
        state={state}
        audioLevel={audioLevel}
        seeing={seeing}
        guiding={guiding}
        blackScreen={blackScreen}
        alarmRinging={alarmRinging}
        safety={Boolean(safetyOverlay)}
        theme={theme}
        enabled={auroraEnabled}
      />

      {/* Listening outer audio halo */}
      {state === "listening" && (
        <div
          className="pointer-events-none absolute -inset-4 rounded-full border border-neutral-300/70 transition-transform duration-150"
          style={{ transform: `scale(${1 + audioLevel * 0.14})`, opacity: 0.35 + audioLevel * 0.5 }}
          aria-hidden="true"
        />
      )}

      {/* Seeing / guiding rotating thin ring + camera dot */}
      {(seeing || guiding) && (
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
      )}

      {/* Reminder / alert rim pulse */}
      {(reminderOverlay || alertOverlay) && (
        <div
          className={`pointer-events-none absolute -inset-2 rounded-full border-2 animate-ping ${
            alertOverlay?.urgency === "stop" ? "border-[#E38B6D]" : "border-[#F2B66B]"
          }`}
          style={{ animationDuration: "1.6s" }}
          aria-hidden="true"
        />
      )}

      {/* Error rim */}
      {state === "error" && (
        <div
          className="pointer-events-none absolute -inset-1.5 rounded-full border-2 border-[#F2B66B]"
          aria-hidden="true"
        />
      )}

      {/* Water arc overlay */}
      {waterOverlay && waterOverlay.kind === "water" && (
        <WaterRing totalMl={waterOverlay.totalMl} goalMl={waterOverlay.goalMl} />
      )}

      {/* The Orb itself */}
      <div
        className={`relative flex h-full w-full items-center justify-center rounded-full transition-all duration-300 ease-in-out ${breathClass}`}
        style={{
          background: orbBg,
          boxShadow: "var(--orb-shadow, 0 30px 60px rgba(0,0,0,0.08), 0 6px 14px rgba(0,0,0,0.05))",
          opacity: state === "disconnected" ? 0.65 : memoryPending ? 0.94 : 1,
          filter: state === "thinking" ? "brightness(0.98)" : undefined,
          transform: `scale(${reactiveScale.toFixed(3)})`,
        }}
      >
        <OrbEyes state={state} seeing={seeing || guiding} />
      </div>
    </div>
  );
}
