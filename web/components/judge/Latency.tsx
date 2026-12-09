"use client";

interface LatencyProps {
  samplesMs: number[];
  lastGesture: string | null;
}

/** Displays last & rolling median latency plus last gesture acknowledgement. */
export function Latency({ samplesMs, lastGesture }: LatencyProps) {
  const last = samplesMs.length > 0 ? samplesMs[samplesMs.length - 1] : null;
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const median = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : null;

  return (
    <div className="grid grid-cols-2 gap-3 rounded-xl border border-neutral-200 bg-white p-3 text-xs">
      <div>
        <div className="text-[11px] uppercase tracking-wider text-neutral-400">Latency</div>
        <div className="font-mono text-neutral-800">
          last: {last !== null ? `${last} ms` : "—"} · med: {median !== null ? `${median} ms` : "—"}
        </div>
      </div>
      <div>
        <div className="text-[11px] uppercase tracking-wider text-neutral-400">Last gesture</div>
        <div className="font-mono text-neutral-800">{lastGesture ?? "—"}</div>
      </div>
    </div>
  );
}
