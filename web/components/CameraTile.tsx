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

/**
 * Compact top-right translucent preview of the live local camera stream.
 * Renders ONLY while streaming and outside black power-save mode.
 * Tap toggles expanded (~60% width) view; long-press hides tile without stopping stream.
 */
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

  const expanded = Boolean(stream && expandedStream === stream);
  const hiddenByUser = Boolean(stream && hiddenStream === stream);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !stream || !streaming || blackScreen || hiddenByUser) return;
    el.srcObject = stream;
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [blackScreen, hiddenByUser, stream, streaming]);

  if (!streaming || !stream || blackScreen || hiddenByUser) return null;

  const clearPress = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Live ${facing} camera preview${expanded ? ", expanded" : ""}. Tap to ${
        expanded ? "collapse" : "expand"
      }, hold to hide preview.`}
      onClick={(e) => {
        e.stopPropagation();
        if (longPressedRef.current) return;
        setExpandedStream((prev) => (prev === stream ? null : stream));
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        longPressedRef.current = false;
        pressTimerRef.current = window.setTimeout(() => {
          longPressedRef.current = true;
          setHiddenStream(stream);
        }, 550);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        clearPress();
      }}
      onPointerCancel={clearPress}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          setExpandedStream((prev) => (prev === stream ? null : stream));
        }
      }}
      style={{ borderRadius: "20px" }}
      className={`baymax-glass fixed top-4 right-4 z-30 overflow-hidden transition-all duration-300 ease-out ${
        expanded ? "aspect-[3/4] w-[60vw] max-w-[340px]" : "h-[120px] w-[88px]"
      }`}
    >
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        className={`h-full w-full object-cover ${facing === "front" ? "-scale-x-100" : ""}`}
      />

      {/* Top badges */}
      <div className="pointer-events-none absolute inset-x-1.5 top-1.5 flex items-center justify-between text-[9px] font-semibold uppercase tracking-wider text-white drop-shadow">
        <span className="flex items-center gap-1 rounded-full bg-black/50 px-1.5 py-0.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[#2EE6C5]" />
          LIVE
        </span>
        <span className="rounded-full bg-black/50 px-1.5 py-0.5">{facing}</span>
      </div>

      {/* Expanded hazard clock-position markers (9..3) during guide mode */}
      {expanded && guiding && hazards.length > 0 && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          {hazards.slice(0, 4).map((h, idx) => {
            const normalized = h.clock_position >= 9 ? h.clock_position - 12 : h.clock_position;
            const leftPct = Math.max(12, Math.min(88, 50 + normalized * 12));
            return (
              <span
                key={`${h.label}-${idx}`}
                style={{ left: `${leftPct}%` }}
                className={`absolute bottom-8 -translate-x-1/2 rounded-full px-1.5 py-0.5 text-[9px] font-semibold text-white shadow ${
                  h.urgency === "stop"
                    ? "bg-rose-600/85"
                    : h.urgency === "caution"
                      ? "bg-amber-500/85"
                      : "bg-sky-500/80"
                }`}
              >
                {h.clock_position}h
              </span>
            );
          })}
        </div>
      )}

      {/* Bottom AI-sending indicator (pulses only when frames are actively sent) */}
      <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center justify-center">
        <span className="flex items-center gap-1 rounded-full bg-black/55 px-1.5 py-0.5 text-[9px] font-medium text-white">
          <span
            className={`h-1.5 w-1.5 rounded-full transition-opacity ${
              isSendingFrame ? "animate-pulse bg-[#35C8FF] opacity-100" : "bg-white/40 opacity-60"
            }`}
          />
          {expanded ? "AI sees this (local preview)" : "AI sees this"}
        </span>
      </div>
    </div>
  );
}
