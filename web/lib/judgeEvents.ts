import type { Dispatch, SetStateAction } from "react";
import { Participant, Room, RoomEvent } from "livekit-client";
import type { TranscriptLine } from "@/components/judge/Feed";
import { createSession, type SessionResponse } from "./api";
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

const VALID_JUDGE_ORB_STATES = new Set<string>([
  "idle",
  "listening",
  "thinking",
  "speaking",
  "initializing",
  "error",
  "resting",
]);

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
  "guide.alert",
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

function handleGuideStateEvent(env: ProtocolEnvelope, sink: JudgeEventSink): void {
  sink.setGuideState((prev) => ({
    active: Boolean(env.data.active),
    degraded: env.data.degraded === undefined ? prev.degraded : Boolean(env.data.degraded),
    reason: env.data.reason === undefined ? prev.reason : (env.data.reason as string | null),
  }));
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
  "guide.state": handleGuideStateEvent,
};

/** Route an inbound `baymax.events` message onto /judge dashboard state setters. */
export function applyJudgeEvent(env: ProtocolEnvelope, sink: JudgeEventSink): void {
  if (STATE_REFRESH_EVENTS.has(env.type)) {
    void sink.refreshState(sink.room);
    return;
  }
  JUDGE_EVENT_HANDLERS[env.type]?.(env, sink);
}

/** Sync connected phone & agent orb attributes from an active LiveKit room onto /judge. */
export function syncJudgeRoomParticipants(
  room: Room,
  setPhoneConnected: Dispatch<SetStateAction<boolean>>,
  setOrbState: Dispatch<SetStateAction<OrbVisualState>>
): void {
  const remotes = Array.from(room.remoteParticipants.values());
  setPhoneConnected(remotes.some((p) => p.identity.startsWith("phone-")));
  const agent = remotes.find((p) => p.identity.startsWith("agent-"));
  const rawState = agent?.attributes["lk.agent.state"];
  if (rawState && VALID_JUDGE_ORB_STATES.has(rawState)) {
    setOrbState(rawState as OrbVisualState);
  }
}

/** Attach LiveKit participant, attribute, and baymax.events listeners for /judge. */
export function attachJudgeRoomListeners(
  room: Room,
  sink: JudgeEventSink,
  lastSeqRef: { current: number },
  setPhoneConnected: Dispatch<SetStateAction<boolean>>
): void {
  const sync = () => syncJudgeRoomParticipants(room, setPhoneConnected, sink.setOrbState);

  room.on(RoomEvent.ParticipantConnected, (p: Participant) => {
    if (p.identity.startsWith("phone-")) setPhoneConnected(true);
    sync();
  });
  room.on(RoomEvent.ParticipantDisconnected, sync);
  room.on(RoomEvent.ParticipantAttributesChanged, (changed, participant: Participant) => {
    if (!participant.identity.startsWith("agent-")) return;
    const raw = changed["lk.agent.state"] || participant.attributes["lk.agent.state"];
    if (raw && VALID_JUDGE_ORB_STATES.has(raw)) {
      sink.setOrbState(raw as OrbVisualState);
    }
  });
  room.on(RoomEvent.DataReceived, (payload: Uint8Array, _p, _k, topic?: string) => {
    if (topic !== "baymax.events") return;
    try {
      const env = JSON.parse(new TextDecoder().decode(payload)) as ProtocolEnvelope;
      if (lastSeqRef.current > 0 && env.seq > lastSeqRef.current + 1) {
        void sink.refreshState(sink.room);
      }
      lastSeqRef.current = env.seq;
      applyJudgeEvent(env, sink);
    } catch {
      // ignore malformed event
    }
  });
}

/** Create a new judge session, falling back from optional attach room on error. */
export async function createOrAttachSession(targetRoom?: string): Promise<SessionResponse> {
  if (!targetRoom) return createSession();
  try {
    return await createSession(targetRoom);
  } catch {
    return createSession();
  }
}

/** Resolve explicit ?room= param or recent local dev phone room on localhost. */
export function readInitialJudgeRoom(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const fromQuery = new URLSearchParams(window.location.search).get("room")?.trim();
  if (fromQuery) return fromQuery;
  const host = window.location.hostname;
  if (host !== "localhost" && host !== "127.0.0.1") return undefined;
  return readFreshLocalRoom();
}

/** Return the latest phone room stored on this origin within 15 minutes, if any. */
export function readFreshLocalRoom(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem("baymax.last_room");
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { room?: string; ts?: number };
    if (!parsed.room || typeof parsed.ts !== "number") return undefined;
    if (Date.now() - parsed.ts > 15 * 60 * 1000) return undefined;
    return parsed.room;
  } catch {
    return undefined;
  }
}
