"use client";

import { useEffect, useState } from "react";
import type { OrbVisualState } from "@/lib/protocol";

interface OrbEyesProps {
  state: OrbVisualState;
  seeing: boolean;
}

const EYE_SCALE_BY_STATE: Partial<Record<OrbVisualState, number>> = {
  disconnected: 0.08,
  resting: 0.35,
  error: 0.72,
  listening: 1.1,
};

function computeEyeScaleY(state: OrbVisualState, canBlink: boolean, blinking: boolean): number {
  if (canBlink && blinking) return 0.08;
  return EYE_SCALE_BY_STATE[state] ?? 1;
}

/** Two black oval eyes (original design only — no connecting line). */
export function OrbEyes({ state, seeing }: OrbEyesProps) {
  const [blinking, setBlinking] = useState(false);
  const canBlink = state === "idle" || state === "speaking" || state === "listening";

  useEffect(() => {
    if (!canBlink) return;
    let timeoutId = 0;
    let blinkEndId = 0;
    const schedule = () => {
      const delay = 3000 + Math.random() * 3000;
      timeoutId = window.setTimeout(() => {
        setBlinking(true);
        blinkEndId = window.setTimeout(() => {
          setBlinking(false);
          schedule();
        }, 120);
      }, delay);
    };
    schedule();
    return () => {
      window.clearTimeout(timeoutId);
      window.clearTimeout(blinkEndId);
    };
  }, [canBlink]);

  const scaleY = computeEyeScaleY(state, canBlink, blinking);
  const eyeGroupClass =
    state === "thinking" ? "animate-baymax-think" : seeing ? "animate-baymax-scan" : "";

  return (
    <div
      className={`relative flex items-center justify-center transition-transform duration-300 ease-in-out ${eyeGroupClass}`}
      style={{ width: "44%", height: "24%", transform: "translateY(-8%)" }}
      aria-hidden="true"
    >
      <div className="flex w-full items-center justify-between px-[8%]">
        {[0, 1].map((idx) => (
          <span
            key={idx}
            className="block rounded-full bg-[#111111] transition-transform duration-150 ease-in-out"
            style={{ width: "19%", aspectRatio: "7 / 12", transform: `scaleY(${scaleY})` }}
          />
        ))}
      </div>
    </div>
  );
}
