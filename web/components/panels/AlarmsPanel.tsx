"use client";

import type { AlarmItem } from "@/lib/protocol";

interface AlarmsPanelProps {
  alarms: AlarmItem[];
  variant?: "sheet" | "judge";
}

/** Displays active/ringing/snoozed foreground alarms with repeat chips and honesty note. */
export function AlarmsPanel({ alarms, variant = "sheet" }: AlarmsPanelProps) {
  const isSheet = variant === "sheet";
  const muted = isSheet ? "text-[var(--muted-color)]" : "text-neutral-500";
  const chip = isSheet
    ? "rounded-full bg-[var(--glass-chip-bg)] px-2 py-0.5 text-[11px] text-[var(--glass-chip-text)]"
    : "rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-700";

  return (
    <div className="space-y-2.5 text-sm">
      {alarms.length === 0 ? (
        <p className={`text-xs ${muted}`}>No active alarms set.</p>
      ) : (
        <ul className="space-y-2">
          {alarms.map((a) => (
            <li
              key={a.id}
              className={`flex items-center justify-between gap-3 rounded-xl px-3 py-2 ${
                a.status === "ringing"
                  ? "border border-amber-400/60 bg-amber-400/15"
                  : isSheet
                    ? "bg-white/5"
                    : "border border-neutral-100 bg-neutral-50"
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-base font-semibold tracking-tight">
                    {a.time_of_day}
                  </span>
                  <span className="truncate font-medium">{a.label}</span>
                </div>
                {a.next_ring_local && (
                  <div className={`text-[11px] ${muted}`}>
                    {a.status === "snoozed" && a.snooze_until_local
                      ? `Snoozed until ${a.snooze_until_local}`
                      : `Next ring: ${a.next_ring_local}`}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className={chip}>{a.repeat === "none" ? "once" : a.repeat}</span>
                {a.status !== "active" && <span className={chip}>{a.status}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className={`text-[11px] ${muted}`}>
        Keep BAYMAX open and plugged in for alarms to ring.
      </p>
    </div>
  );
}
