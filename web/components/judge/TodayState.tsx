"use client";

import type { TodayStateResponse } from "@/lib/protocol";

interface TodayStateProps {
  state: TodayStateResponse | null;
}

/** Shows water, reminders, consented memories, and mood check-ins from SQLite. */
export function TodayState({ state }: TodayStateProps) {
  if (!state) {
    return (
      <section className="rounded-xl border border-neutral-200 bg-white p-4 text-xs text-neutral-400">
        Loading today&apos;s state…
      </section>
    );
  }

  return (
    <section className="grid grid-cols-1 gap-3 rounded-xl border border-neutral-200 bg-white p-4 text-xs sm:grid-cols-2">
      <div>
        <h3 className="mb-1 font-semibold uppercase tracking-wider text-neutral-500">Water</h3>
        <div className="font-mono text-sm text-neutral-900">
          {state.water.total_ml} / {state.water.goal_ml} ml
        </div>
        <div className="text-[11px] text-neutral-500">
          Remaining: {state.water.remaining_ml} ml ({state.water.logs.length} logs)
        </div>

        <h3 className="mb-1 mt-3 font-semibold uppercase tracking-wider text-neutral-500">
          Reminders ({state.reminders.length})
        </h3>
        {state.reminders.length === 0 ? (
          <div className="text-neutral-400">None</div>
        ) : (
          <ul className="space-y-1">
            {state.reminders.map((r) => (
              <li key={r.id} className="flex justify-between gap-2">
                <span>{r.title}</span>
                <span className="font-mono text-[11px] text-neutral-500">{r.status}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="mb-1 font-semibold uppercase tracking-wider text-neutral-500">
          Consented memories ({state.memories.length})
        </h3>
        {state.memories.length === 0 ? (
          <div className="text-neutral-400">None saved</div>
        ) : (
          <ul className="space-y-1">
            {state.memories.map((m) => (
              <li key={m.id}>
                {m.text}{" "}
                <span className="rounded bg-neutral-100 px-1 py-0.5 text-[10px] text-neutral-600">
                  consented via {m.confirmed_via || "voice"}
                </span>
              </li>
            ))}
          </ul>
        )}

        <h3 className="mb-1 mt-3 font-semibold uppercase tracking-wider text-neutral-500">
          Mood check-ins ({state.moods.length})
        </h3>
        {state.moods.length === 0 ? (
          <div className="text-neutral-400">None today</div>
        ) : (
          <ul className="space-y-1">
            {state.moods.map((m) => (
              <li key={m.id}>
                {m.label} ({m.score}/5)
              </li>
            ))}
          </ul>
        )}

        <h3 className="mb-1 mt-3 font-semibold uppercase tracking-wider text-neutral-500">
          Location consent
        </h3>
        <div className="font-mono text-[11px] text-neutral-700">
          {state.location_enabled ? "ON (RAM-only, never stored)" : "OFF"}
        </div>
      </div>
    </section>
  );
}
