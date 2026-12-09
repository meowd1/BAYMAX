"use client";

import { useEffect, useState } from "react";
import type { GuideAlert, GuideState, HazardsResult, VisionAnalysisSnapshot } from "@/lib/protocol";

interface SeenFrameProps {
  thumbnailB64: string | null;
  capturedAt: number | null;
  guideState: GuideState;
  analysis: VisionAnalysisSnapshot | null;
  alerts: GuideAlert[];
}

function isHazardsResult(val: unknown): val is HazardsResult {
  return Boolean(
    val && typeof val === "object" && "items" in val && Array.isArray((val as HazardsResult).items)
  );
}

/** Observer vision panel: <=320px thumbnail, guide state, hazard clock list, and last 10 alerts. */
export function SeenFrame({
  thumbnailB64,
  capturedAt,
  guideState,
  analysis,
  alerts,
}: SeenFrameProps) {
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000);

  useEffect(() => {
    const id = window.setInterval(() => setNowSec(Date.now() / 1000), 1000);
    return () => window.clearInterval(id);
  }, []);

  const hazards = analysis && isHazardsResult(analysis.result) ? analysis.result.items : [];
  const lastAlerts = alerts.slice(-10).reverse();

  return (
    <section className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          What BAYMAX sees (/ws/judge)
        </h2>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
            guideState.degraded
              ? "bg-amber-100 text-amber-900"
              : guideState.active
                ? "bg-emerald-100 text-emerald-900"
                : "bg-neutral-100 text-neutral-600"
          }`}
        >
          Guide: {guideState.degraded ? "DEGRADED" : guideState.active ? "ON" : "OFF"}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex min-h-36 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50">
          {thumbnailB64 ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`data:image/jpeg;base64,${thumbnailB64}`}
              alt="Latest wearable camera frame thumbnail"
              className="max-h-48 w-auto object-contain"
            />
          ) : (
            <span className="text-xs text-neutral-400">Camera off / waiting for frames</span>
          )}
        </div>

        <div className="space-y-2 text-xs">
          <div className="text-neutral-500">
            Frame age:{" "}
            <span className="font-mono text-neutral-800">
              {capturedAt ? `${Math.max(0, nowSec - capturedAt).toFixed(1)}s` : "—"}
            </span>
          </div>
          <div className="font-medium text-neutral-800">
            {analysis
              ? `${analysis.task}: ${analysis.filtered_summary}`
              : "No vision analysis yet."}
          </div>
          {hazards.length > 0 && (
            <ul className="space-y-1">
              {hazards.map((h, i) => (
                <li
                  key={`${h.label}-${i}`}
                  className="flex items-center justify-between rounded bg-neutral-50 px-2 py-1 text-[11px]"
                >
                  <span>
                    <strong>{h.clock_position} o&apos;clock</strong> · {h.label} (~
                    {h.distance_steps_approx.toFixed(1)} steps, {h.motion})
                  </span>
                  <span className="font-mono uppercase text-neutral-700">{h.urgency}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {analysis && (
        <details className="text-[11px] text-neutral-600">
          <summary className="cursor-pointer font-medium text-neutral-500">
            Latest structured JSON ({analysis.ms ?? 0} ms)
          </summary>
          <pre className="mt-1 max-h-32 overflow-auto rounded bg-neutral-50 p-2 font-mono text-[10px]">
            {JSON.stringify(analysis.result, null, 2)}
          </pre>
        </details>
      )}

      <div className="border-t border-neutral-100 pt-2">
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
          Last 10 guide alerts
        </div>
        {lastAlerts.length === 0 ? (
          <div className="text-xs text-neutral-400">No alerts emitted.</div>
        ) : (
          <ul className="space-y-1 text-xs">
            {lastAlerts.map((a, idx) => {
              const age = Math.max(0, nowSec - (a.captured_at || nowSec));
              return (
                <li
                  key={`${a.captured_at}-${idx}`}
                  className="flex items-start justify-between gap-2"
                >
                  <span>
                    <span
                      className={`mr-1.5 inline-block rounded px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                        a.urgency === "stop"
                          ? "bg-red-100 text-red-900"
                          : a.urgency === "caution"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-neutral-100 text-neutral-700"
                      }`}
                    >
                      {a.urgency}
                    </span>
                    {a.text}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-neutral-400">
                    {age.toFixed(1)}s ago
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
