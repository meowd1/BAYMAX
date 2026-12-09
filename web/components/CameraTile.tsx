"use client";

import { useEffect, useRef, useState } from "react";
import type { HazardItem } from "@/lib/protocol";

export interface CameraTileProps {
  stream: MediaStream | null;
  streaming: boolean;
  facing: "rear" | "front";
  blackScreen: boolean;
  guiding: boolean;
  isSendingFrame: boolean;
  hazards?: HazardItem[];
}

const URGENCY_BADGE: Record<HazardItem["urgency"], string> = {
  stop: "bg-rose-600/85",
  caution: "bg-amber-500/85",
  info: "bg-sky-500/80",
};

function HazardMarkersOverlay({ hazards }: { hazards: HazardItem[] }) {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {hazards.slice(0, 4).map((h, idx) => {
        const normalized = h.clock_position >= 9 ? h.clock_position - 12 : h.clock_position;
        const leftPct = Math.max(12, Math.min(88, 50 + normalized * 12));
        return (
          <span
            key={`${h.label}-${idx}`}
            style={{ left: `${leftPct}%` }}
            className={`absolute bottom-8 -translate-x-1/2 rounded-full px-1.5 py-0.5 text-[9px] font-semibold text-white shadow ${URGENCY_BADGE[h.urgency]}`}
          >
            {h.clock_position}h
          </span>
        );
      })}
    </div>
  );
}

function useTilePress(onTap: () => void, onHold: () => void) {
  const pressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);

  const clearPress = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  return {
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!longPressedRef.current) onTap();
    },
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      longPressedRef.current = false;
      pressTimerRef.current = window.setTimeout(() => {
        longPressedRef.current = true;
        onHold();
      }, 550);
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.stopPropagation();
      clearPress();
    },
    onPointerCancel: clearPress,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      onTap();
    },
  };
}

function CameraTileBody({
  videoRef,
  facing,
  expanded,
  guiding,
  hazards,
  isSendingFrame,
}: {
  videoRef: { current: HTMLVideoElement | null };
  facing: "rear" | "front";
  expanded: boolean;
  guiding: boolean;
  hazards: HazardItem[];
  isSendingFrame: boolean;
}) {
  const mirrorClass = facing === "front" ? "-scale-x-100" : "";
  const dotClass = isSendingFrame
    ? "animate-pulse bg-[#35C8FF] opacity-100"
    : "bg-white/40 opacity-60";
  const showHazards = expanded && guiding && hazards.length > 0;
  const label = expanded ? "AI sees this (local preview)" : "AI sees this";

  return (
    <>
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        className={`h-full w-full object-cover ${mirrorClass}`}
      />
      <div className="pointer-events-none absolute inset-x-1.5 top-1.5 flex items-center justify-between text-[9px] font-semibold uppercase tracking-wider text-white drop-shadow">
        <span className="flex items-center gap-1 rounded-full bg-black/50 px-1.5 py-0.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[#2EE6C5]" />
          LIVE
        </span>
        <span className="rounded-full bg-black/50 px-1.5 py-0.5">{facing}</span>
      </div>
      {showHazards && <HazardMarkersOverlay hazards={hazards} />}
      <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center justify-center">
        <span className="flex items-center gap-1 rounded-full bg-black/55 px-1.5 py-0.5 text-[9px] font-medium text-white">
          <span className={`h-1.5 w-1.5 rounded-full transition-opacity ${dotClass}`} />
          {label}
        </span>
      </div>
    </>
  );
}

/** Compact top-right translucent preview of the live local camera stream. */
export function CameraTile({
  stream,
  streaming,
  facing,
  blackScreen,
  guiding,
  isSendingFrame,
  hazards = [],
}: CameraTileProps) {
  const [expandedStream, setExpandedStream] = useState<MediaStream | null>(null);
  const [hiddenStream, setHiddenStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const hasActiveStream = Boolean(streaming && stream);
  const expanded = stream !== null && expandedStream === stream;
  const visible = hasActiveStream && !blackScreen && hiddenStream !== stream;

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !stream || !visible) return;
    el.srcObject = stream;
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [stream, visible]);

  const tileHandlers = useTilePress(
    () => setExpandedStream((prev) => (prev === stream ? null : stream)),
    () => setHiddenStream(stream)
  );

  if (!visible) return null;

  const sizeClass = expanded ? "aspect-[3/4] w-[60vw] max-w-[340px]" : "h-[120px] w-[88px]";
  const stateLabel = expanded ? ", expanded" : "";
  const actionLabel = expanded ? "collapse" : "expand";

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Live ${facing} camera preview${stateLabel}. Tap to ${actionLabel}, hold to hide preview.`}
      {...tileHandlers}
      style={{ borderRadius: "20px" }}
      className={`baymax-glass fixed top-4 right-4 z-30 overflow-hidden transition-all duration-300 ease-out ${sizeClass}`}
    >
      <CameraTileBody
        videoRef={videoRef}
        facing={facing}
        expanded={expanded}
        guiding={guiding}
        hazards={hazards}
        isSendingFrame={isSendingFrame}
      />
    </div>
  );
}
