import type { Dispatch, SetStateAction } from "react";
import type { TranscriptLine } from "@/components/judge/Feed";
import type {
  GuideState,
  OrbVisualState,
  ProtocolEnvelope,
  ToolCallEventData,
  VisionAnalysisSnapshot,
} from "./protocol";

export interface JudgeEventSink {
  room: string;
  refreshState: (room: string) => Promise<void>;
  setOrbState: Dispatch<SetStateAction<OrbVisualState>>;
  setTranscripts: Dispatch<SetStateAction<TranscriptLine[]>>;
  setToolCalls: Dispatch<SetStateAction<ToolCallEventData[]>>;
  setLatencyMs: Dispatch<SetStateAction<number[]>>;
  setLastGesture: Dispatch<SetStateAction<string | null>>;
  setPhoneTheme: Dispatch<SetStateAction<"night" | "light">>;
  setMediaStatusLine: Dispatch<SetStateAction<string | null>>;
  setAnalysis: Dispatch<SetStateAction<VisionAnalysisSnapshot | null>>;
  setGuideState: Dispatch<SetStateAction<GuideState>>;
}

const STATE_REFRESH_EVENTS = new Set<string>([
  "water.updated",
  "reminder.created",
  "reminder.due",
  "reminder.updated",
  "memory.saved",
  "mood.logged",
  "location.state",
  "alarm.created",
  "alarm.ringing",
  "alarm.snoozed",
  "alarm.dismissed",
  "alarm.cancelled",
  "schedule.updated",
  "task.updated",
]);

function upsertToolCall(prev: ToolCallEventData[], tc: ToolCallEventData): ToolCallEventData[] {
  const idx = prev.findIndex((item) => item.call_id === tc.call_id);
  if (idx < 0) return [...prev.slice(-20), tc];
  const copy = [...prev];
  copy[idx] = tc;
  return copy;
}

type JudgeEventHandler = (env: ProtocolEnvelope, sink: JudgeEventSink) => void;

function handleTranscriptEvent(env: ProtocolEnvelope, sink: JudgeEventSink): void {
  const text = String(env.data.text || "").trim();
  if (!text || env.data.final === false) return;
  const speaker = env.type === "transcript.user" ? "user" : "agent";
  sink.setTranscripts((prev) => [...prev.slice(-30), { id: env.id, speaker, text, ts: env.ts }]);
}

function handleMediaStateEvent(env: ProtocolEnvelope, sink: JudgeEventSink): void {
  const st = String(env.data.status || "idle");
  const title = String(env.data.title || "");
  sink.setMediaStatusLine(st === "closed" || !title ? null : `Now playing (${st}): ${title}`);
}

const JUDGE_EVENT_HANDLERS: Record<string, JudgeEventHandler> = {
  "state.changed": (env, sink) =>
    sink.setOrbState(String(env.data.state || "idle") as OrbVisualState),
  "transcript.user": handleTranscriptEvent,
  "transcript.agent": handleTranscriptEvent,
  "tool.call": (env, sink) => {
    const tc = env.data as unknown as ToolCallEventData;
    sink.setToolCalls((prev) => upsertToolCall(prev, tc));
    if (tc.status === "succeeded") void sink.refreshState(sink.room);
  },
  "latency.metric": (env, sink) => {
    const ms = Number(env.data.ttfa_ms ?? env.data.ttft_ms ?? 0);
    if (ms > 0) sink.setLatencyMs((prev) => [...prev.slice(-20), ms]);
  },
  "gesture.ack": (env, sink) =>
    sink.setLastGesture(`${String(env.data.gesture)} → ${String(env.data.effect)}`),
  "ui.theme": (env, sink) => sink.setPhoneTheme(env.data.theme === "light" ? "light" : "night"),
  "media.state": handleMediaStateEvent,
  "web.opened": (env, sink) =>
    sink.setMediaStatusLine(`Opened: ${String(env.data.site || "external")}`),
  "vision.analysis": (env, sink) => sink.setAnalysis(env.data as unknown as VisionAnalysisSnapshot),
  "guide.state": (env, sink) =>
    sink.setGuideState((prev) => ({ ...prev, active: Boolean(env.data.active) })),
};

/** Route an inbound `baymax.events` message onto /judge dashboard state setters. */
export function applyJudgeEvent(env: ProtocolEnvelope, sink: JudgeEventSink): void {
  if (STATE_REFRESH_EVENTS.has(env.type)) {
    void sink.refreshState(sink.room);
    return;
  }
  JUDGE_EVENT_HANDLERS[env.type]?.(env, sink);
}
