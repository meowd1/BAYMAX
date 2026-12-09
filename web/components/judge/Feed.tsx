"use client";

import type { ToolCallEventData } from "@/lib/protocol";

export interface TranscriptLine {
  id: string;
  speaker: "user" | "agent";
  text: string;
  ts: number;
}

interface FeedProps {
  transcripts: TranscriptLine[];
  toolCalls: ToolCallEventData[];
}

/** Live transcript + tool-call feed for /judge. */
export function Feed({ transcripts, toolCalls }: FeedProps) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <section className="rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          Live transcript
        </h2>
        <div className="max-h-52 space-y-2 overflow-auto text-xs">
          {transcripts.length === 0 ? (
            <p className="text-neutral-400">Waiting for speech…</p>
          ) : (
            transcripts.slice(-20).map((t) => (
              <div key={t.id} className="leading-relaxed">
                <span className="font-semibold text-neutral-700">
                  {t.speaker === "user" ? "User" : "BAYMAX"}:
                </span>{" "}
                <span className="text-neutral-800">{t.text}</span>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          Tool calls
        </h2>
        <div className="max-h-52 space-y-2 overflow-auto text-xs">
          {toolCalls.length === 0 ? (
            <p className="text-neutral-400">No tool calls yet.</p>
          ) : (
            toolCalls
              .slice(-15)
              .reverse()
              .map((tc) => (
                <details
                  key={tc.call_id}
                  className="rounded border border-neutral-100 bg-neutral-50 p-2"
                >
                  <summary className="cursor-pointer font-mono text-[11px] text-neutral-800">
                    {tc.name}({JSON.stringify(tc.args)}){" "}
                    {tc.status === "succeeded" ? "✓" : tc.status === "failed" ? "✕" : "…"}{" "}
                    {tc.ms !== undefined ? `${tc.ms} ms` : ""}
                  </summary>
                  {tc.result !== undefined && (
                    <pre className="mt-1 overflow-auto font-mono text-[10px] text-neutral-600">
                      {JSON.stringify(tc.result, null, 2)}
                    </pre>
                  )}
                  {tc.error && <div className="mt-1 text-red-700">{tc.error}</div>}
                </details>
              ))
          )}
        </div>
      </section>
    </div>
  );
}
