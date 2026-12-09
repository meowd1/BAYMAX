"use client";

import { Suspense, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { KeyboardFallback } from "@/components/KeyboardFallback";
import { Orb } from "@/components/Orb";
import { useBaymax } from "@/lib/useBaymax";

function PhoneOrbSurface() {
  const params = useSearchParams();
  const room = params.get("room") ?? undefined;
  const pairCode = params.get("pair") ?? undefined;

  const {
    orbState,
    connection,
    overlays,
    caption,
    audioLevel,
    guiding,
    visionStreaming,
    locationEnabled,
    blackScreen,
    connect,
    disconnect,
    interrupt,
    sendText,
    toggleBlackScreen,
  } = useBaymax({ room, pairCode });

  const pressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  const lastTapRef = useRef(0);

  const handlePointerDown = () => {
    longPressedRef.current = false;
    if (connection === "connected") {
      pressTimerRef.current = window.setTimeout(() => {
        longPressedRef.current = true;
        void disconnect(true);
      }, 600);
    }
  };

  const clearPress = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handleActivate = () => {
    if (longPressedRef.current) return;
    const now = Date.now();
    if (connection === "connected" && now - lastTapRef.current < 300) {
      toggleBlackScreen();
      lastTapRef.current = 0;
      return;
    }
    lastTapRef.current = now;

    if (connection === "disconnected" || connection === "resting" || connection === "error") {
      void connect();
    } else if (orbState === "speaking") {
      void interrupt();
    }
  };

  const ariaLabel = `BAYMAX, ${orbState}${guiding ? ", guiding active" : ""}${
    locationEnabled ? ", location enabled" : ""
  }${blackScreen ? ", black power-save screen active" : ""}. ${
    connection === "connected"
      ? "Tap anywhere to interrupt speech, double-tap for black power-save screen, hold to rest."
      : "Tap anywhere on screen to connect and start talking."
  }`;

  return (
    <main
      role="application"
      aria-label={ariaLabel}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onClick={handleActivate}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleActivate();
        }
      }}
      className={`relative flex min-h-dvh w-full cursor-pointer flex-col items-center justify-center overflow-hidden select-none transition-colors duration-300 ${
        blackScreen ? "bg-black text-neutral-500" : "bg-[#FAFAF8] text-[#171717]"
      }`}
    >
      {blackScreen ? (
        <div className="flex flex-col items-center justify-center px-6 text-center">
          <p className="text-xs tracking-wide text-neutral-600">
            Power-save mode{guiding ? " · Guiding active" : ""} · Double-tap to show orb
          </p>
        </div>
      ) : (
        <div className="flex -translate-y-4 flex-col items-center justify-center">
          <Orb
            state={orbState}
            overlays={overlays}
            audioLevel={audioLevel}
            seeing={visionStreaming}
            guiding={guiding}
          />
          <p
            aria-live="polite"
            className="mt-7 min-h-7 max-w-[85vw] px-4 text-center text-[17px] leading-snug text-[#555555] transition-opacity duration-300"
          >
            {caption}
          </p>
        </div>
      )}

      {/* Power-save OLED toggle (accessible >=44x44px touch target) */}
      {connection === "connected" && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleBlackScreen();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={blackScreen ? "Show orb screen" : "Switch to black power-save screen"}
          className={`fixed bottom-4 left-4 z-30 flex h-11 w-11 items-center justify-center rounded-full border transition ${
            blackScreen
              ? "border-neutral-800 bg-neutral-950 text-neutral-400"
              : "border-neutral-300/80 bg-white/80 text-neutral-600 shadow-sm backdrop-blur"
          }`}
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
          </svg>
        </button>
      )}

      <KeyboardFallback disabled={connection !== "connected"} onSend={sendText} />
    </main>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<main className="min-h-dvh w-full bg-[#FAFAF8]" />}>
      <PhoneOrbSurface />
    </Suspense>
  );
}
