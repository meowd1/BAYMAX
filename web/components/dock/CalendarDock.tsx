"use client";

import { useMemo, useRef, useState } from "react";
import type { ScheduleItem, TodayStateResponse } from "@/lib/protocol";
import type { BaymaxTheme } from "@/lib/useTheme";
import { DesktopDockSection, PhoneDrawerSection, TabletRailSection } from "./DockContainers";
import {
  DockAlarmsSection,
  DockTasksSection,
  DockUpNextSection,
  DockWaterBar,
} from "./DockSections";
import { MonthGrid } from "./MonthGrid";
import {
  collectDotDates,
  findOverlappingEventIds,
  formatShortHeaderDate,
  itemYmd,
  localYmd,
  parseMinutes,
} from "./dockUtils";

export interface CalendarDockProps {
  state: TodayStateResponse | null;
  theme: BaymaxTheme;
  onToggleTheme?: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hidden: boolean;
  onCompleteTask?: (taskId: number) => void;
  onItemHint?: (message: string) => void;
  variant?: "phone" | "judge";
}

function DockHeader({
  selectedDate,
  todayStr,
  headerDateLabel,
  theme,
  muted,
  onToggleTheme,
  showMinimize,
  onMinimize,
  showClose,
  onClose,
}: {
  selectedDate: string;
  todayStr: string;
  headerDateLabel: string;
  theme: BaymaxTheme;
  muted: string;
  onToggleTheme?: () => void;
  showMinimize: boolean;
  onMinimize: () => void;
  showClose: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-1.5">
      <div>
        <div className={`text-[9px] font-semibold uppercase tracking-wider ${muted}`}>
          {selectedDate === todayStr ? "Today" : "Selected Day"}
        </div>
        <div suppressHydrationWarning className="text-xs font-semibold tracking-tight">
          {headerDateLabel}
        </div>
      </div>
      <div className="flex items-center gap-0.5">
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            suppressHydrationWarning
            aria-label={`Switch to ${theme === "night" ? "light" : "night"} theme`}
            className="flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-[11px] hover:bg-white/10"
          >
            <span suppressHydrationWarning>{theme === "night" ? "☀" : "☾"}</span>
          </button>
        )}
        {showMinimize && (
          <button
            type="button"
            onClick={onMinimize}
            aria-label="Minimize calendar dock"
            className="flex h-8 w-8 items-center justify-center rounded-full text-xs hover:bg-white/10"
          >
            −
          </button>
        )}
        {showClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close calendar dock"
            className="flex h-8 w-8 items-center justify-center rounded-full text-xs hover:bg-white/10"
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}

function selectNextDayEventId(
  selectedDate: string,
  todayStr: string,
  daySchedule: ScheduleItem[],
  nowMinutes: number
): number | undefined {
  if (selectedDate !== todayStr) return daySchedule[0]?.id;
  return daySchedule.find((ev) => {
    const m = parseMinutes(ev.start_hhmm);
    return m !== null && m >= nowMinutes;
  })?.id;
}

function useDockDerived(state: TodayStateResponse | null, selectedDate: string, todayStr: string) {
  const monthPool = state?.schedule_month ?? [];
  const todayPool = state?.schedule ?? [];
  const schedulePool = monthPool.length >= todayPool.length ? monthPool : todayPool;
  const alarms = useMemo(() => state?.alarms ?? [], [state]);
  const tasks = useMemo(() => state?.tasks ?? [], [state]);

  const dotDates = useMemo(
    () => collectDotDates(schedulePool, tasks, alarms),
    [alarms, schedulePool, tasks]
  );
  const daySchedule = useMemo(
    () =>
      schedulePool.filter(
        (ev) => (itemYmd(ev.starts_at_local) || itemYmd(ev.starts_at)) === selectedDate
      ),
    [schedulePool, selectedDate]
  );
  const overlapIds = useMemo(() => findOverlappingEventIds(daySchedule), [daySchedule]);

  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const nowLabel = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const nextEventId = selectNextDayEventId(selectedDate, todayStr, daySchedule, nowMinutes);
  return { alarms, tasks, dotDates, daySchedule, overlapIds, nowLabel, nextEventId };
}

/** Compact glass Calendar Dock responsive across desktop card, tablet rail, and phone drawer. */
export function CalendarDock({
  state,
  theme,
  onToggleTheme,
  open,
  onOpenChange,
  hidden,
  onCompleteTask,
  onItemHint,
  variant = "phone",
}: CalendarDockProps) {
  const todayStr = useMemo(() => localYmd(), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [railExpanded, setRailExpanded] = useState(false);
  const [desktopMinimized, setDesktopMinimized] = useState(false);
  const edgeSwipeRef = useRef<number | null>(null);
  const drawerSwipeRef = useRef<number | null>(null);

  const { alarms, tasks, dotDates, daySchedule, overlapIds, nowLabel, nextEventId } =
    useDockDerived(state, selectedDate, todayStr);

  const isJudge = variant === "judge";
  const muted = isJudge ? "text-neutral-500" : "text-[var(--muted-color)]";
  const hairline = isJudge ? "border-neutral-200" : "border-[var(--glass-border)]";
  const headerDateLabel = formatShortHeaderDate(selectedDate);

  const renderDockContent = (showClose: boolean, showMinimize = false) => (
    <div className="flex flex-col gap-2 text-[11px] tabular-nums" aria-live="polite">
      <DockHeader
        selectedDate={selectedDate}
        todayStr={todayStr}
        headerDateLabel={headerDateLabel}
        theme={theme}
        muted={muted}
        onToggleTheme={onToggleTheme}
        showMinimize={showMinimize}
        onMinimize={() => setDesktopMinimized(true)}
        showClose={showClose}
        onClose={() => {
          setRailExpanded(false);
          onOpenChange(false);
        }}
      />
      <div className={`border-t pt-2 ${hairline}`}>
        <MonthGrid
          selectedDate={selectedDate}
          todayDate={todayStr}
          dotDates={dotDates}
          onSelectDate={setSelectedDate}
          variant={isJudge ? "judge" : "dock"}
        />
      </div>
      <DockUpNextSection
        daySchedule={daySchedule}
        nextEventId={nextEventId}
        overlapIds={overlapIds}
        selectedDate={selectedDate}
        todayStr={todayStr}
        nowLabel={nowLabel}
        headerDateLabel={headerDateLabel}
        hairline={hairline}
        muted={muted}
        onItemHint={onItemHint}
      />
      <DockTasksSection
        tasks={tasks}
        hairline={hairline}
        muted={muted}
        onCompleteTask={onCompleteTask}
      />
      <DockAlarmsSection alarms={alarms} hairline={hairline} muted={muted} />
      <DockWaterBar
        waterTotal={state?.water?.total_ml ?? 0}
        waterGoal={state?.water?.goal_ml ?? 2000}
        hairline={hairline}
        muted={muted}
      />
    </div>
  );

  if (isJudge) {
    return (
      <aside
        aria-label="Calendar Dock mirror"
        className="rounded-xl border border-neutral-200 bg-white p-4"
      >
        {renderDockContent(false)}
      </aside>
    );
  }
  if (hidden) return null;

  return (
    <>
      <DesktopDockSection
        minimized={desktopMinimized}
        headerDateLabel={headerDateLabel}
        dayCount={daySchedule.length}
        muted={muted}
        onExpand={() => setDesktopMinimized(false)}
      >
        {renderDockContent(false, true)}
      </DesktopDockSection>

      <TabletRailSection
        expanded={railExpanded || open}
        todayStr={todayStr}
        dayCount={daySchedule.length}
        onExpand={() => setRailExpanded(true)}
      >
        {renderDockContent(true)}
      </TabletRailSection>

      <PhoneDrawerSection
        open={open}
        onOpenChange={onOpenChange}
        edgeSwipeRef={edgeSwipeRef}
        drawerSwipeRef={drawerSwipeRef}
      >
        {renderDockContent(true)}
      </PhoneDrawerSection>
    </>
  );
}
