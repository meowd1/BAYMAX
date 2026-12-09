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
import type { AlarmItem, PanelShowPayload, ScheduleItem, TaskItem } from "@/lib/protocol";
import { useBaymax } from "@/lib/useBaymax";
import { useTheme } from "@/lib/useTheme";

const PANEL_TITLES: Record<Exclude<PanelShowPayload["panel"], "none">, string> = {
  alarms: "Alarms",
  schedule: "Today's Schedule",
  tasks: "Tasks",
  water: "Hydration",
};

function PanelWaterBody({ items }: { items: unknown }) {
  const water = items as { total_ml?: number; goal_ml?: number; remaining_ml?: number } | null;
  const total = water?.total_ml ?? 0;
  const goal = water?.goal_ml ?? 2000;
  const remaining = water?.remaining_ml ?? 0;
  return (
    <div className="text-sm">
      <div className="font-mono text-lg font-semibold">
        {total} / {goal} ml
      </div>
      <p className="mt-1 text-xs text-[var(--muted-color)]">Remaining: {remaining} ml</p>
    </div>
  );
}

function PanelSheetBody({ panel, items }: { panel: PanelShowPayload["panel"]; items: unknown }) {
  if (panel === "alarms")
    return <AlarmsPanel alarms={(items as AlarmItem[]) ?? []} variant="sheet" />;
  if (panel === "schedule")
    return <SchedulePanel items={(items as ScheduleItem[]) ?? []} variant="sheet" />;
  if (panel === "tasks") return <TasksPanel tasks={(items as TaskItem[]) ?? []} variant="sheet" />;
  return <PanelWaterBody items={items} />;
}

function PowerSaveToggleButton({
  blackScreen,
  onToggle,
}: {
  blackScreen: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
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
  );
}

function buildSurfaceAriaLabel(
  orbState: string,
  guiding: boolean,
  locationEnabled: boolean,
  blackScreen: boolean,
  connected: boolean
): string {
  const flags = [
    orbState,
    guiding ? "guiding active" : "",
    locationEnabled ? "location enabled" : "",
    blackScreen ? "black power-save screen active" : "",
  ]
    .filter(Boolean)
    .join(", ");
  const hint = connected
    ? "Tap anywhere to interrupt speech, double-tap for black power-save screen, hold to rest."
    : "Tap anywhere on screen to connect and start talking.";
  return `BAYMAX, ${flags}. ${hint}`;
}

type BaymaxHookState = ReturnType<typeof useBaymax>;

function dismissTransientDrawers(baymax: BaymaxHookState): void {
  if (baymax.dockOpen) baymax.setDockOpen(false);
  if (baymax.activePanel && baymax.activePanel.panel !== "none") baymax.closePanel();
}

const RECONNECTABLE_STATES = new Set(["disconnected", "resting", "error"]);

function handleOrbActivation(baymax: BaymaxHookState, lastTapRef: { current: number }): void {
  if (baymax.ringingAlarm) {
    void baymax.snoozeActiveAlarm(5);
    return;
  }
  if (baymax.webPending) {
    baymax.openPendingSite();
    return;
  }
  dismissTransientDrawers(baymax);

  const now = Date.now();
  if (baymax.connection === "connected" && now - lastTapRef.current < 300) {
    baymax.toggleBlackScreen();
    lastTapRef.current = 0;
    return;
  }
  lastTapRef.current = now;

  if (RECONNECTABLE_STATES.has(baymax.connection)) {
    void baymax.connect();
  } else if (baymax.orbState === "speaking") {
    void baymax.interrupt();
  }
}

function OrbCenterStage({
  baymax,
  theme,
  auroraEnabled,
  cssAuroraFallback,
}: {
  baymax: BaymaxHookState;
  theme: "night" | "light";
  auroraEnabled: boolean;
  cssAuroraFallback: boolean;
}) {
  if (baymax.blackScreen) {
    return (
      <span className="relative z-10 flex flex-col items-center justify-center px-6 text-center">
        <span className="text-xs tracking-wide text-neutral-500">
          Power-save mode{baymax.guiding ? " · Guiding active" : ""} · Double-tap to show orb
        </span>
      </span>
    );
  }
  return (
    <span className="relative z-10 flex -translate-y-4 flex-col items-center justify-center">
      <Orb
        state={baymax.orbState}
        overlays={baymax.overlays}
        audioLevel={baymax.audioLevel}
        seeing={baymax.visionStreaming}
        guiding={baymax.guiding}
        blackScreen={baymax.blackScreen}
        alarmRinging={Boolean(baymax.ringingAlarm)}
        theme={theme}
        auroraEnabled={auroraEnabled && cssAuroraFallback}
      />
      <span
        role="status"
        aria-live="polite"
        className="mt-7 block min-h-7 max-w-[85vw] px-4 text-center text-[17px] leading-snug text-[var(--caption-color)] transition-opacity duration-300"
      >
        {baymax.caption}
      </span>
    </span>
  );
}

function MediaPlayerSlot({
  baymax,
  forcePauseMedia,
  duckLevel,
}: {
  baymax: BaymaxHookState;
  forcePauseMedia: boolean;
  duckLevel: number;
}) {
  const media = baymax.mediaState;
  const visible =
    Boolean(media) &&
    media?.status !== "closed" &&
    !baymax.blackScreen &&
    !baymax.webPending &&
    !baymax.activePanel;
  if (!visible || !media) return null;
  return (
    <YouTubePlayerCard
      media={media}
      ducked={baymax.orbState === "speaking" || baymax.orbState === "listening"}
      forcePaused={forcePauseMedia}
      duckLevel={duckLevel}
      onMediaAction={baymax.sendMediaAction}
      onNonEmbeddableFallback={baymax.fallbackOpenVideoOnYouTube}
    />
  );
}

function GlassPanelSlot({ baymax }: { baymax: BaymaxHookState }) {
  const panel = baymax.activePanel;
  if (!panel || panel.panel === "none" || baymax.blackScreen || baymax.webPending) return null;
  const defaultTtl = Number(process.env.NEXT_PUBLIC_PANEL_DEFAULT_TTL_SECONDS || 8);
  return (
    <GlassPanel
      panel={panel.panel}
      title={PANEL_TITLES[panel.panel]}
      ttlSeconds={panel.ttl_s || defaultTtl}
      onClose={baymax.closePanel}
    >
      <PanelSheetBody panel={panel.panel} items={panel.items} />
    </GlassPanel>
  );
}

function computeSurfaceFlags(baymax: BaymaxHookState) {
  const dockHidden = baymax.guiding || baymax.blackScreen || Boolean(baymax.ringingAlarm);
  const hasSafetyOverlay = baymax.overlays.some((o) => o.kind === "safety" || o.kind === "alert");
  const forcePauseMedia =
    baymax.guiding || Boolean(baymax.ringingAlarm) || baymax.tabHidden || hasSafetyOverlay;
  const duckLevel = Number(process.env.NEXT_PUBLIC_MEDIA_DUCK_LEVEL || 20);
  const isConnected = baymax.connection === "connected";
  const pendingVisible = Boolean(baymax.webPending) && !baymax.blackScreen && !baymax.guiding;
  return { dockHidden, forcePauseMedia, duckLevel, isConnected, pendingVisible };
}

function PhoneOrbSurface() {
  const params = useSearchParams();
  const room = params.get("room") ?? undefined;
  const pairCode = params.get("pair") ?? undefined;
  const { theme, setTheme, toggleTheme } = useTheme();
  const [cssAuroraFallback, setCssAuroraFallback] = useState(false);
  const auroraEnabled =
    (process.env.NEXT_PUBLIC_AURORA_ENABLED || "true").toLowerCase() !== "false";

  const baymax = useBaymax({ room, pairCode, onThemeChange: setTheme });
  const pressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  const lastTapRef = useRef(0);

  const handlePointerDown = () => {
    longPressedRef.current = false;
    if (baymax.connection !== "connected") return;
    pressTimerRef.current = window.setTimeout(() => {
      longPressedRef.current = true;
      if (baymax.ringingAlarm) void baymax.dismissActiveAlarm();
      else void baymax.disconnect(true);
    }, 600);
  };

  const clearPress = () => {
    if (pressTimerRef.current === null) return;
    window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = null;
  };

  const handleActivate = () => {
    if (!longPressedRef.current) handleOrbActivation(baymax, lastTapRef);
  };

  const ui = computeSurfaceFlags(baymax);

  return (
    <main
      style={{ background: baymax.blackScreen ? "#000000" : "var(--background)" }}
      className={`relative min-h-dvh w-full overflow-hidden select-none transition-colors duration-300 ${
        baymax.blackScreen ? "text-neutral-500" : "text-[var(--foreground)]"
      }`}
    >
      <AuroraGL
        state={baymax.orbState}
        audioLevel={baymax.agentLevel}
        micLevel={baymax.micLevel}
        seeing={baymax.visionStreaming}
        guiding={baymax.guiding}
        blackScreen={baymax.blackScreen}
        alarmRinging={Boolean(baymax.ringingAlarm)}
        theme={theme}
        onFallbackToCss={setCssAuroraFallback}
      />

      <button
        type="button"
        aria-label={buildSurfaceAriaLabel(
          baymax.orbState,
          baymax.guiding,
          baymax.locationEnabled,
          baymax.blackScreen,
          ui.isConnected
        )}
        onPointerDown={handlePointerDown}
        onPointerUp={clearPress}
        onPointerCancel={clearPress}
        onClick={handleActivate}
        className={`fixed inset-0 z-10 flex cursor-pointer flex-col items-center justify-center bg-transparent text-inherit focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--aurora-teal)] ${
          ui.dockHidden ? "" : "lg:pl-[268px]"
        }`}
      >
        <OrbCenterStage
          baymax={baymax}
          theme={theme}
          auroraEnabled={auroraEnabled}
          cssAuroraFallback={cssAuroraFallback}
        />
      </button>

      {ui.isConnected && (
        <PowerSaveToggleButton
          blackScreen={baymax.blackScreen}
          onToggle={() => baymax.toggleBlackScreen()}
        />
      )}

      <KeyboardFallback disabled={!ui.isConnected} onSend={baymax.sendText} />

      <CameraTile
        stream={baymax.cameraStream}
        streaming={baymax.visionStreaming}
        facing={baymax.facing}
        blackScreen={baymax.blackScreen}
        guiding={baymax.guiding}
        isSendingFrame={baymax.isSendingFrame}
        hazards={baymax.latestHazards}
      />

      <CalendarDock
        state={baymax.dockData}
        theme={theme}
        onToggleTheme={toggleTheme}
        open={baymax.dockOpen}
        onOpenChange={baymax.setDockOpen}
        hidden={ui.dockHidden}
        onCompleteTask={baymax.completeTaskFromDock}
        onItemHint={(msg) => baymax.showCaption(msg, 4500)}
      />

      {ui.pendingVisible && baymax.webPending && (
        <WebOpenerCard
          pending={baymax.webPending}
          onOpen={baymax.openPendingSite}
          onCancel={baymax.cancelPendingSite}
        />
      )}
      <MediaPlayerSlot
        baymax={baymax}
        forcePauseMedia={ui.forcePauseMedia}
        duckLevel={ui.duckLevel}
      />
      <GlassPanelSlot baymax={baymax} />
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
