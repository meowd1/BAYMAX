"use client";

import type { TaskItem } from "@/lib/protocol";

interface TasksPanelProps {
  tasks: TaskItem[];
  variant?: "sheet" | "judge";
}

function taskCircleClass(done: boolean, isSheet: boolean): string {
  if (done) return "border-[#2EE6C5] bg-[#2EE6C5] text-[#0A1020]";
  return isSheet ? "border-white/40" : "border-neutral-400";
}

function taskDueClass(isOverdue: boolean | undefined, done: boolean, chip: string): string {
  if (isOverdue && !done) {
    return "rounded-full bg-rose-500/25 px-2 py-0.5 text-[11px] font-medium text-rose-200";
  }
  return chip;
}

function TaskRow({ task, isSheet, chip }: { task: TaskItem; isSheet: boolean; chip: string }) {
  const done = task.status === "done";
  const rowCls = isSheet ? "bg-white/5" : "border border-neutral-100 bg-neutral-50";
  const circleCls = taskCircleClass(done, isSheet);
  const showDue = Boolean(task.due_label) && task.due_label !== "No due date";
  const dueCls = taskDueClass(task.is_overdue, done, chip);

  return (
    <li
      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 transition-all duration-300 ${rowCls}`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden="true"
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] transition-colors ${circleCls}`}
        >
          {done ? "✓" : ""}
        </span>
        <span
          className={`truncate font-medium transition-all duration-300 ${done ? "line-through opacity-55" : ""}`}
        >
          {task.title}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {task.priority === "high" && !done && (
          <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
            High
          </span>
        )}
        {showDue && <span className={dueCls}>{task.due_label}</span>}
      </div>
    </li>
  );
}

/** Tasks checklist with due/priority chips and animated strike-through on completion. */
export function TasksPanel({ tasks, variant = "sheet" }: TasksPanelProps) {
  const isSheet = variant === "sheet";
  const muted = isSheet ? "text-[var(--muted-color)]" : "text-neutral-500";
  const chip = isSheet
    ? "rounded-full bg-[var(--glass-chip-bg)] px-2 py-0.5 text-[11px] text-[var(--glass-chip-text)]"
    : "rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-700";

  if (tasks.length === 0) {
    return <p className={`text-xs ${muted}`}>No tasks right now.</p>;
  }

  return (
    <ul className="space-y-2 text-sm">
      {tasks.map((t) => (
        <TaskRow key={t.id} task={t} isSheet={isSheet} chip={chip} />
      ))}
    </ul>
  );
}
