"use client";

import { Suspense, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AuroraGL } from "@/components/AuroraGL";
import { CameraTile } from "@/components/CameraTile";
import { GlassPanel } from "@/components/GlassPanel";
import { KeyboardFallback } from "@/components/KeyboardFallback";
import { Orb } from "@/components/Orb";
import { WebOpenerCard } from "@/components/WebOpenerCard";
import { YouTubePlayerCard } from "@/components/YouTubePlayerCard";
import { CalendarDock } from "@/components/dock/CalendarDock";
import { AlarmsPanel } from "@/components/panels/AlarmsPanel";
import { SchedulePanel } from "@/components/panels/SchedulePanel";
import { TasksPanel } from "@/components/panels/TasksPanel";
import type { AlarmItem, ScheduleItem, TaskItem } from "@/lib/protocol";
import { useBaymax } from "@/lib/useBaymax";
import { useTheme } from "@/lib/useTheme";

function PhoneOrbSurface() {
  const params = useSearchParams();
  const room = params.get("room") ?? undefined;
  const pairCode = params.get("pair") ?? undefined;
  const { theme, setTheme, toggleTheme } = useTheme();
  const [cssAuroraFallback, setCssAuroraFallback] = useState(false);
  const auroraEnabled =
    (process.env.NEXT_PUBLIC_AURORA_ENABLED || "true").toLowerCase() !== "false";

  const {
    orbState,
    connection,
    overlays,
    caption,
    audioLevel,
    micLevel,
    agentLevel,
    guiding,
    visionStreaming,
    facing,
    cameraStream,
    isSendingFrame,
    latestHazards,
    locationEnabled,
    blackScreen,
    activePanel,
    ringingAlarm,
    dockOpen,
    dockData,
    webPending,
    mediaState,
    tabHidden,
    connect,
    disconnect,
    interrupt,
    sendText,
    snoozeActiveAlarm,
    dismissActiveAlarm,
    closePanel,
    setDockOpen,
    completeTaskFromDock,
    openPendingSite,
    cancelPendingSite,
    sendMediaAction,
    fallbackOpenVideoOnYouTube,
    showCaption,
    toggleBlackScreen,
  } = useBaymax({ room, pairCode, onThemeChange: setTheme });

  const pressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  const lastTapRef = useRef(0);

  const handlePointerDown = () => {
    longPressedRef.current = false;
    if (connection === "connected") {
      pressTimerRef.current = window.setTimeout(() => {
        longPressedRef.current = true;
        if (ringingAlarm) {
          void dismissActiveAlarm();
        } else {
          void disconnect(true);
        }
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
    if (ringingAlarm) {
      void snoozeActiveAlarm(5);
      return;
    }
    if (webPending) {
      openPendingSite();
      return;
    }
    if (dockOpen) {
      setDockOpen(false);
    }
    if (activePanel && activePanel.panel !== "none") {
      closePanel();
    }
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

  const dockHidden = guiding || blackScreen || Boolean(ringingAlarm);
  const forcePauseMedia =
    guiding ||
    Boolean(ringingAlarm) ||
    tabHidden ||
    overlays.some((o) => o.kind === "safety" || o.kind === "alert");
  const duckLevel = Number(process.env.NEXT_PUBLIC_MEDIA_DUCK_LEVEL || 20);

  return (
    <main
      style={{ background: blackScreen ? "#000000" : "var(--background)" }}
      className={`relative min-h-dvh w-full overflow-hidden select-none transition-colors duration-300 ${
        blackScreen ? "text-neutral-500" : "text-[var(--foreground)]"
      }`}
    >
      <AuroraGL
        state={orbState}
        audioLevel={agentLevel}
        micLevel={micLevel}
        seeing={visionStreaming}
        guiding={guiding}
        blackScreen={blackScreen}
        alarmRinging={Boolean(ringingAlarm)}
        theme={theme}
        onFallbackToCss={setCssAuroraFallback}
      />

      <button
        type="button"
        aria-label={ariaLabel}
        onPointerDown={handlePointerDown}
        onPointerUp={clearPress}
        onPointerCancel={clearPress}
        onClick={handleActivate}
        className={`fixed inset-0 z-10 flex cursor-pointer flex-col items-center justify-center bg-transparent text-inherit focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--aurora-teal)] ${
          dockHidden ? "" : "lg:pl-[268px]"
        }`}
      >
        {blackScreen ? (
          <span className="relative z-10 flex flex-col items-center justify-center px-6 text-center">
            <span className="text-xs tracking-wide text-neutral-500">
              Power-save mode{guiding ? " · Guiding active" : ""} · Double-tap to show orb
            </span>
          </span>
        ) : (
          <span className="relative z-10 flex -translate-y-4 flex-col items-center justify-center">
            <Orb
              state={orbState}
              overlays={overlays}
              audioLevel={audioLevel}
              seeing={visionStreaming}
              guiding={guiding}
              blackScreen={blackScreen}
              alarmRinging={Boolean(ringingAlarm)}
              theme={theme}
              auroraEnabled={auroraEnabled && cssAuroraFallback}
            />
            <span
              role="status"
              aria-live="polite"
              className="mt-7 block min-h-7 max-w-[85vw] px-4 text-center text-[17px] leading-snug text-[var(--caption-color)] transition-opacity duration-300"
            >
              {caption}
            </span>
          </span>
        )}
      </button>

      {/* Power-save OLED toggle (accessible >=48x48px touch target) */}
      {connection === "connected" && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleBlackScreen();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={blackScreen ? "Show orb screen" : "Switch to black power-save screen"}
          className={`fixed bottom-4 left-4 z-30 flex h-12 w-12 items-center justify-center rounded-full transition ${
            blackScreen
              ? "border border-neutral-800 bg-neutral-950 text-neutral-400"
              : "baymax-glass text-[var(--foreground)]"
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
          </svg>
        </button>
      )}

      <KeyboardFallback disabled={connection !== "connected"} onSend={sendText} />

      <CameraTile
        stream={cameraStream}
        streaming={visionStreaming}
        facing={facing}
        blackScreen={blackScreen}
        guiding={guiding}
        isSendingFrame={isSendingFrame}
        hazards={latestHazards}
      />

      <CalendarDock
        state={dockData}
        theme={theme}
        onToggleTheme={toggleTheme}
        open={dockOpen}
        onOpenChange={setDockOpen}
        hidden={dockHidden}
        onCompleteTask={completeTaskFromDock}
        onItemHint={(msg) => showCaption(msg, 4500)}
      />

      {webPending && !blackScreen && !guiding && (
        <WebOpenerCard pending={webPending} onOpen={openPendingSite} onCancel={cancelPendingSite} />
      )}

      {mediaState &&
        mediaState.status !== "closed" &&
        !blackScreen &&
        !webPending &&
        !activePanel && (
          <YouTubePlayerCard
            media={mediaState}
            ducked={orbState === "speaking" || orbState === "listening"}
            forcePaused={forcePauseMedia}
            duckLevel={duckLevel}
            onMediaAction={sendMediaAction}
            onNonEmbeddableFallback={fallbackOpenVideoOnYouTube}
          />
        )}

      {activePanel && activePanel.panel !== "none" && !blackScreen && !webPending && (
        <GlassPanel
          panel={activePanel.panel}
          title={
            activePanel.panel === "alarms"
              ? "Alarms"
              : activePanel.panel === "schedule"
                ? "Today's Schedule"
                : activePanel.panel === "tasks"
                  ? "Tasks"
                  : "Hydration"
          }
          ttlSeconds={
            activePanel.ttl_s || Number(process.env.NEXT_PUBLIC_PANEL_DEFAULT_TTL_SECONDS || 8)
          }
          onClose={closePanel}
        >
          {activePanel.panel === "alarms" && (
            <AlarmsPanel alarms={(activePanel.items as AlarmItem[]) ?? []} variant="sheet" />
          )}
          {activePanel.panel === "schedule" && (
            <SchedulePanel items={(activePanel.items as ScheduleItem[]) ?? []} variant="sheet" />
          )}
          {activePanel.panel === "tasks" && (
            <TasksPanel tasks={(activePanel.items as TaskItem[]) ?? []} variant="sheet" />
          )}
          {activePanel.panel === "water" && (
            <div className="text-sm">
              <div className="font-mono text-lg font-semibold">
                {String((activePanel.items as { total_ml?: number })?.total_ml ?? 0)} /{" "}
                {String((activePanel.items as { goal_ml?: number })?.goal_ml ?? 2000)} ml
              </div>
              <p className="mt-1 text-xs text-[var(--muted-color)]">
                Remaining:{" "}
                {String((activePanel.items as { remaining_ml?: number })?.remaining_ml ?? 0)} ml
              </p>
            </div>
          )}
        </GlassPanel>
      )}
    </main>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<main className="min-h-dvh w-full bg-[var(--bg-solid)]" />}>
      <PhoneOrbSurface />
    </Suspense>
  );
}
