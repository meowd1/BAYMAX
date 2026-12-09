"use client";

import { useMemo, useRef, useState } from "react";
import type { AlarmItem, ScheduleItem, TaskItem, TodayStateResponse } from "@/lib/protocol";
import type { BaymaxTheme } from "@/lib/useTheme";
import { MonthGrid } from "./MonthGrid";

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

function localYmd(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseMinutes(hhmm?: string): number | null {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":");
  const hi = Number(h);
  const mi = Number(m);
  if (Number.isNaN(hi) || Number.isNaN(mi)) return null;
  return hi * 60 + mi;
}

function itemYmd(isoOrLocal?: string | null): string | null {
  if (!isoOrLocal) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(isoOrLocal)) return isoOrLocal.slice(0, 10);
  return null;
}

const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function formatShortHeaderDate(ymd: string): string {
  const parts = ymd.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return ymd;
  const [y, m, d] = parts;
  const utc = new Date(Date.UTC(y, m - 1, d));
  const wd = WEEKDAYS_SHORT[utc.getUTCDay()] ?? "";
  const mo = MONTHS_SHORT[m - 1] ?? "";
  return `${wd}, ${mo} ${d}`;
}

/**
 * Compact glass Calendar Dock:
 * >=1024px compact 252px card (collapsible), 700-1023px 60px collapsible rail,
 * <700px 14px left edge-handle swipe drawer, and persistent card on /judge.
 */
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

  const schedulePool: ScheduleItem[] = useMemo(() => {
    const month = state?.schedule_month ?? [];
    const today = state?.schedule ?? [];
    if (month.length >= today.length) return month;
    return today;
  }, [state]);

  const alarms: AlarmItem[] = useMemo(() => state?.alarms ?? [], [state]);
  const tasks: TaskItem[] = useMemo(() => state?.tasks ?? [], [state]);

  const dotDates = useMemo(() => {
    const dots = new Set<string>();
    for (const ev of schedulePool) {
      const y = itemYmd(ev.starts_at_local) || itemYmd(ev.starts_at);
      if (y) dots.add(y);
    }
    for (const t of tasks) {
      if (t.status === "open") {
        const y = itemYmd(t.due_at_local) || itemYmd(t.due_at);
        if (y) dots.add(y);
      }
    }
    for (const a of alarms) {
      if (a.status === "active" || a.status === "snoozed" || a.status === "ringing") {
        const y = itemYmd(a.next_ring_local) || itemYmd(a.next_ring_at);
        if (y) dots.add(y);
      }
    }
    return dots;
  }, [alarms, schedulePool, tasks]);

  const daySchedule = useMemo(() => {
    return schedulePool.filter((ev) => {
      const y = itemYmd(ev.starts_at_local) || itemYmd(ev.starts_at);
      return y === selectedDate;
    });
  }, [schedulePool, selectedDate]);

  const overlapIds = useMemo(() => {
    const ids = new Set<number>();
    for (let i = 0; i < daySchedule.length; i += 1) {
      const a = daySchedule[i];
      const aStart = parseMinutes(a.start_hhmm);
      const aEnd = parseMinutes(a.end_hhmm ?? undefined) ?? (aStart !== null ? aStart + 60 : null);
      if (aStart === null || aEnd === null) continue;
      for (let j = i + 1; j < daySchedule.length; j += 1) {
        const b = daySchedule[j];
        const bStart = parseMinutes(b.start_hhmm);
        const bEnd =
          parseMinutes(b.end_hhmm ?? undefined) ?? (bStart !== null ? bStart + 60 : null);
        if (bStart !== null && bEnd !== null && bStart < aEnd && bEnd > aStart) {
          ids.add(a.id);
          ids.add(b.id);
        }
      }
    }
    return ids;
  }, [daySchedule]);

  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const nowLabel = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(
    2,
    "0"
  )}`;
  const nextEventId =
    selectedDate === todayStr
      ? daySchedule.find((ev) => {
          const m = parseMinutes(ev.start_hhmm);
          return m !== null && m >= nowMinutes;
        })?.id
      : daySchedule[0]?.id;

  const isJudge = variant === "judge";
  const muted = isJudge ? "text-neutral-500" : "text-[var(--muted-color)]";
  const hairline = isJudge ? "border-neutral-200" : "border-[var(--glass-border)]";

  const waterTotal = state?.water?.total_ml ?? 0;
  const waterGoal = state?.water?.goal_ml ?? 2000;
  const waterPct = Math.max(
    0,
    Math.min(100, Math.round((waterTotal / Math.max(1, waterGoal)) * 100))
  );

  const headerDateLabel = formatShortHeaderDate(selectedDate);

  const renderDockContent = (showClose: boolean, showMinimize = false) => (
    <div className="flex flex-col gap-2 text-[11px] tabular-nums" aria-live="polite">
      {/* Header: date + weekday + theme toggle */}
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
              onClick={() => setDesktopMinimized(true)}
              aria-label="Minimize calendar dock"
              className="flex h-8 w-8 items-center justify-center rounded-full text-xs hover:bg-white/10"
            >
              −
            </button>
          )}
          {showClose && (
            <button
              type="button"
              onClick={() => {
                setRailExpanded(false);
                onOpenChange(false);
              }}
              aria-label="Close calendar dock"
              className="flex h-8 w-8 items-center justify-center rounded-full text-xs hover:bg-white/10"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Refined Month Calendar */}
      <div className={`border-t pt-2 ${hairline}`}>
        <MonthGrid
          selectedDate={selectedDate}
          todayDate={todayStr}
          dotDates={dotDates}
          onSelectDate={setSelectedDate}
          variant={isJudge ? "judge" : "dock"}
        />
      </div>

      {/* Up Next Timeline */}
      <div className={`border-t pt-2 ${hairline}`}>
        <div className="mb-1 flex items-center justify-between">
          <span className={`text-[9px] font-semibold uppercase tracking-wider ${muted}`}>
            Up next ({daySchedule.length})
          </span>
          {selectedDate === todayStr && (
            <span suppressHydrationWarning className="text-[9px] font-medium text-[#2EE6C5]">
              Now · {nowLabel}
            </span>
          )}
        </div>
        {daySchedule.length === 0 ? (
          <p className={`text-[10px] ${muted}`}>No events for {headerDateLabel}.</p>
        ) : (
          <ul className="space-y-1">
            {daySchedule.slice(0, 3).map((ev) => {
              const isNext = ev.id === nextEventId;
              const hasOverlap = overlapIds.has(ev.id);
              return (
                <li key={ev.id}>
                  <button
                    type="button"
                    onClick={() =>
                      onItemHint?.(
                        `Event ${ev.title} at ${ev.start_hhmm || "scheduled time"}. Say cancel event ${ev.id} to remove it.`
                      )
                    }
                    className={`flex w-full items-center justify-between gap-1.5 rounded-lg px-1.5 py-1 text-left transition ${
                      isNext ? "bg-[#35C8FF]/12" : "hover:bg-white/5"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-[10px] font-semibold">
                          {ev.start_hhmm || "—"}
                        </span>
                        <span className="truncate text-[11px] font-medium">{ev.title}</span>
                      </div>
                      {ev.location && (
                        <div className={`truncate text-[9px] ${muted}`}>{ev.location}</div>
                      )}
                    </div>
                    {hasOverlap && (
                      <span className="shrink-0 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[8px] font-semibold uppercase text-amber-300">
                        Overlap
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Tasks */}
      <div className={`border-t pt-2 ${hairline}`}>
        <div className={`mb-1 text-[9px] font-semibold uppercase tracking-wider ${muted}`}>
          Tasks ({tasks.filter((t) => t.status === "open").length} open)
        </div>
        {tasks.length === 0 ? (
          <p className={`text-[10px] ${muted}`}>No tasks yet.</p>
        ) : (
          <ul className="space-y-0.5">
            {tasks.slice(0, 3).map((t) => {
              const done = t.status === "done";
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    disabled={done || !onCompleteTask}
                    onClick={() => onCompleteTask?.(t.id)}
                    aria-label={`${t.title}${done ? ", completed" : ", mark complete"}`}
                    className="flex min-h-7 w-full items-center justify-between gap-1.5 rounded-lg px-1 py-0.5 text-left transition hover:bg-white/5 disabled:cursor-default"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border text-[8px] ${
                          done
                            ? "border-[#2EE6C5] bg-[#2EE6C5] text-[#0A1020]"
                            : "border-current/40"
                        }`}
                      >
                        {done ? "✓" : ""}
                      </span>
                      <span
                        className={`truncate text-[11px] ${done ? "line-through opacity-55" : "font-medium"}`}
                      >
                        {t.title}
                      </span>
                    </span>
                    {t.due_label && t.due_label !== "No due date" && (
                      <span
                        className={`shrink-0 text-[9px] ${
                          t.is_overdue && !done ? "font-semibold text-rose-400" : muted
                        }`}
                      >
                        {t.due_label}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Alarms */}
      <div className={`border-t pt-2 ${hairline}`}>
        <div className={`mb-1 text-[9px] font-semibold uppercase tracking-wider ${muted}`}>
          Alarms ({alarms.length})
        </div>
        {alarms.length === 0 ? (
          <p className={`text-[10px] ${muted}`}>No active alarms.</p>
        ) : (
          <ul className="space-y-0.5">
            {alarms.slice(0, 2).map((a) => (
              <li
                key={a.id}
                className="flex items-center justify-between gap-1.5 px-1 py-0.5 text-[11px]"
              >
                <span className="truncate font-medium">
                  <span className="mr-1 font-mono font-semibold">{a.time_of_day}</span>
                  {a.label}
                </span>
                <span className={`shrink-0 text-[9px] ${muted}`}>
                  {a.repeat === "none" ? "once" : a.repeat}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Slim Water Progress */}
      <div className={`border-t pt-2 ${hairline}`}>
        <div className="mb-1 flex items-center justify-between text-[10px]">
          <span className={`font-semibold uppercase tracking-wider ${muted}`}>Water</span>
          <span className="font-mono">
            {waterTotal} / {waterGoal} ml
          </span>
        </div>
        <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-[#2EE6C5] transition-all duration-300"
            style={{ width: `${waterPct}%` }}
          />
        </div>
      </div>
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
      {/* Desktop (>=1024px): compact floating 252px card (collapsible to tiny pill) */}
      {desktopMinimized ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setDesktopMinimized(false);
          }}
          onPointerDown={(e) => e.stopPropagation()}
          suppressHydrationWarning
          aria-label="Expand calendar dock"
          className="baymax-glass fixed top-4 left-4 z-20 hidden items-center gap-2 px-3 py-2 text-xs font-medium lg:flex"
        >
          <span className="h-2 w-2 rounded-full bg-[#2EE6C5]" />
          <span suppressHydrationWarning>{headerDateLabel}</span>
          {daySchedule.length > 0 && (
            <span className={`text-[10px] ${muted}`}>· {daySchedule.length}</span>
          )}
        </button>
      ) : (
        <aside
          aria-label="Calendar Dock"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="baymax-glass fixed top-4 left-4 z-20 hidden max-h-[calc(100dvh-5.5rem)] w-[252px] overflow-y-auto p-3 lg:block"
        >
          {renderDockContent(false, true)}
        </aside>
      )}

      {/* Tablet / Landscape (700-1023px): 60px rail expanding to 256px on tap/hover */}
      <aside
        aria-label="Calendar Rail"
        onMouseEnter={() => setRailExpanded(true)}
        onMouseLeave={() => setRailExpanded(false)}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        className={`baymax-glass fixed top-4 left-3 z-30 hidden overflow-y-auto transition-all duration-300 md:block lg:hidden ${
          railExpanded || open
            ? "max-h-[calc(100dvh-5.5rem)] w-[256px] p-3"
            : "bottom-20 w-[60px] p-2"
        }`}
      >
        {railExpanded || open ? (
          renderDockContent(true)
        ) : (
          <button
            type="button"
            onClick={() => setRailExpanded(true)}
            aria-label="Expand Calendar Dock"
            className="flex h-full w-full flex-col items-center justify-between py-3 text-center"
          >
            <span suppressHydrationWarning className="font-mono text-xs font-semibold">
              {todayStr.slice(8)}
            </span>
            <span className="text-[10px] uppercase tracking-widest [writing-mode:vertical-rl]">
              Calendar · {daySchedule.length}
            </span>
            <span className="h-2 w-2 rounded-full bg-[#2EE6C5]" />
          </button>
        )}
      </aside>

      {/* Phone Portrait (<700px): 14px left glass edge handle or swipe/voice overlay drawer */}
      {!open ? (
        <button
          type="button"
          aria-label="Open calendar dock"
          onClick={(e) => {
            e.stopPropagation();
            onOpenChange(true);
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            edgeSwipeRef.current = e.clientX;
          }}
          onPointerMove={(e) => {
            if (edgeSwipeRef.current !== null && e.clientX - edgeSwipeRef.current > 24) {
              edgeSwipeRef.current = null;
              onOpenChange(true);
            }
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            edgeSwipeRef.current = null;
          }}
          className="baymax-glass fixed top-1/2 left-0 z-30 h-28 w-4 -translate-y-1/2 rounded-l-none rounded-r-2xl md:hidden"
        />
      ) : (
        <aside
          aria-label="Calendar Dock drawer"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            e.stopPropagation();
            drawerSwipeRef.current = e.clientX;
          }}
          onPointerMove={(e) => {
            if (drawerSwipeRef.current !== null && drawerSwipeRef.current - e.clientX > 44) {
              drawerSwipeRef.current = null;
              onOpenChange(false);
            }
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            drawerSwipeRef.current = null;
          }}
          className="baymax-glass fixed top-4 left-3 z-40 max-h-[75dvh] w-[74vw] max-w-[260px] overflow-y-auto p-3 transition-transform duration-250 md:hidden"
        >
          {renderDockContent(true)}
        </aside>
      )}
    </>
  );
}
