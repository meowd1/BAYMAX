"use client";

import type { AlarmItem, ScheduleItem, TaskItem } from "@/lib/protocol";

export function DockUpNextSection({
  daySchedule,
  nextEventId,
  overlapIds,
  selectedDate,
  todayStr,
  nowLabel,
  headerDateLabel,
  hairline,
  muted,
  onItemHint,
}: {
  daySchedule: ScheduleItem[];
  nextEventId?: number;
  overlapIds: Set<number>;
  selectedDate: string;
  todayStr: string;
  nowLabel: string;
  headerDateLabel: string;
  hairline: string;
  muted: string;
  onItemHint?: (msg: string) => void;
}) {
  return (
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
          {daySchedule.slice(0, 3).map((ev) => (
            <li key={ev.id}>
              <button
                type="button"
                onClick={() =>
                  onItemHint?.(
                    `Event ${ev.title} at ${ev.start_hhmm || "scheduled time"}. Say cancel event ${ev.id} to remove it.`
                  )
                }
                className={`flex w-full items-center justify-between gap-1.5 rounded-lg px-1.5 py-1 text-left transition ${
                  ev.id === nextEventId ? "bg-[#35C8FF]/12" : "hover:bg-white/5"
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
                {overlapIds.has(ev.id) && (
                  <span className="shrink-0 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[8px] font-semibold uppercase text-amber-300">
                    Overlap
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DockTasksSection({
  tasks,
  hairline,
  muted,
  onCompleteTask,
}: {
  tasks: TaskItem[];
  hairline: string;
  muted: string;
  onCompleteTask?: (taskId: number) => void;
}) {
  const openCount = tasks.filter((t) => t.status === "open").length;
  return (
    <div className={`border-t pt-2 ${hairline}`}>
      <div className={`mb-1 text-[9px] font-semibold uppercase tracking-wider ${muted}`}>
        Tasks ({openCount} open)
      </div>
      {tasks.length === 0 ? (
        <p className={`text-[10px] ${muted}`}>No tasks yet.</p>
      ) : (
        <ul className="space-y-0.5">
          {tasks.slice(0, 3).map((t) => {
            const done = t.status === "done";
            const showDue = Boolean(t.due_label && t.due_label !== "No due date");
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
                        done ? "border-[#2EE6C5] bg-[#2EE6C5] text-[#0A1020]" : "border-current/40"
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
                  {showDue && (
                    <span
                      className={`shrink-0 text-[9px] ${t.is_overdue && !done ? "font-semibold text-rose-400" : muted}`}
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
  );
}

export function DockAlarmsSection({
  alarms,
  hairline,
  muted,
}: {
  alarms: AlarmItem[];
  hairline: string;
  muted: string;
}) {
  return (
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
  );
}

export function DockWaterBar({
  waterTotal,
  waterGoal,
  hairline,
  muted,
}: {
  waterTotal: number;
  waterGoal: number;
  hairline: string;
  muted: string;
}) {
  const waterPct = Math.max(
    0,
    Math.min(100, Math.round((waterTotal / Math.max(1, waterGoal)) * 100))
  );
  return (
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
  );
}
