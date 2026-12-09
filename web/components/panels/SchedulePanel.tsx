"use client";

import { useEffect, useState } from "react";
import type { ScheduleItem } from "@/lib/protocol";

interface SchedulePanelProps {
  items: ScheduleItem[];
  variant?: "sheet" | "judge";
}

function parseMinutes(hhmm?: string): number | null {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":");
  const hi = Number(h);
  const mi = Number(m);
  if (Number.isNaN(hi) || Number.isNaN(mi)) return null;
  return hi * 60 + mi;
}

/** Today's schedule timeline with live now-marker and next-event highlight. */
export function SchedulePanel({ items, variant = "sheet" }: SchedulePanelProps) {
  const isSheet = variant === "sheet";
  const muted = isSheet ? "text-[var(--muted-color)]" : "text-neutral-500";
  const [nowMinutes, setNowMinutes] = useState<number>(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });

  useEffect(() => {
    const id = window.setInterval(() => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    }, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const nowHours = String(Math.floor(nowMinutes / 60)).padStart(2, "0");
  const nowMins = String(nowMinutes % 60).padStart(2, "0");

  const nextId = items.find((ev) => {
    const m = parseMinutes(ev.start_hhmm);
    return m !== null && m >= nowMinutes;
  })?.id;

  return (
    <div className="space-y-2.5 text-sm">
      <div className="flex items-center gap-2 text-[11px] font-medium text-[#2EE6C5]">
        <span className="h-2 w-2 rounded-full bg-[#2EE6C5]" aria-hidden="true" />
        <span>
          Now · {nowHours}:{nowMins}
        </span>
      </div>

      {items.length === 0 ? (
        <p className={`text-xs ${muted}`}>No scheduled events for today.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((ev) => {
            const isNext = ev.id === nextId;
            return (
              <li
                key={ev.id}
                className={`flex items-start justify-between gap-3 rounded-xl px-3 py-2 ${
                  isNext
                    ? "border border-[#35C8FF]/50 bg-[#35C8FF]/12"
                    : isSheet
                      ? "bg-white/5"
                      : "border border-neutral-100 bg-neutral-50"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold">
                      {ev.start_hhmm || ev.starts_at_local}
                      {ev.end_hhmm ? `–${ev.end_hhmm}` : ""}
                    </span>
                    <span className="truncate font-medium">{ev.title}</span>
                  </div>
                  {ev.location && <div className={`text-[11px] ${muted}`}>{ev.location}</div>}
                </div>
                {isNext && (
                  <span className="shrink-0 rounded-full bg-[#35C8FF]/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#35C8FF]">
                    Next
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
