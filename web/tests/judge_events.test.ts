import { describe, expect, it, vi } from "vitest";
import {
  applyJudgeEvent,
  readFreshLocalRoom,
  readInitialJudgeRoom,
  type JudgeEventSink,
} from "@/lib/judgeEvents";
import type { ProtocolEnvelope } from "@/lib/protocol";

function makeSink(): JudgeEventSink & {
  calls: Record<string, unknown[]>;
} {
  const calls: Record<string, unknown[]> = {};
  const record = (name: string) => (val: unknown) => {
    calls[name] = calls[name] ?? [];
    calls[name]!.push(val);
  };
  return {
    calls,
    room: "bx-test",
    refreshState: vi.fn(async () => {}),
    setOrbState: record("orb") as JudgeEventSink["setOrbState"],
    setTranscripts: record("transcripts") as JudgeEventSink["setTranscripts"],
    setToolCalls: record("toolCalls") as JudgeEventSink["setToolCalls"],
    setLatencyMs: record("latency") as JudgeEventSink["setLatencyMs"],
    setLastGesture: record("gesture") as JudgeEventSink["setLastGesture"],
    setPhoneTheme: record("theme") as JudgeEventSink["setPhoneTheme"],
    setMediaStatusLine: record("media") as JudgeEventSink["setMediaStatusLine"],
    setAnalysis: record("analysis") as JudgeEventSink["setAnalysis"],
    setGuideState: record("guide") as JudgeEventSink["setGuideState"],
  };
}

function env(type: ProtocolEnvelope["type"], data: Record<string, unknown>): ProtocolEnvelope {
  return { v: 1, id: "e1", seq: 1, ts: 1000, session: "bx-test", type, data };
}

describe("applyJudgeEvent", () => {
  it("routes state, transcripts, latency, gesture, theme, media, vision, and guide events", () => {
    const sink = makeSink();

    applyJudgeEvent(env("state.changed", { state: "speaking" }), sink);
    expect(sink.calls.orb).toEqual(["speaking"]);

    applyJudgeEvent(env("transcript.user", { text: "hello", final: true }), sink);
    applyJudgeEvent(env("transcript.agent", { text: "partial", final: false }), sink);
    expect(sink.calls.transcripts).toHaveLength(1);

    applyJudgeEvent(env("latency.metric", { ttfa_ms: 420 }), sink);
    expect(sink.calls.latency).toHaveLength(1);

    applyJudgeEvent(env("gesture.ack", { gesture: "palm_stop", effect: "stop" }), sink);
    expect(sink.calls.gesture).toEqual(["palm_stop → stop"]);

    applyJudgeEvent(env("ui.theme", { theme: "light" }), sink);
    expect(sink.calls.theme).toEqual(["light"]);

    applyJudgeEvent(env("media.state", { status: "playing", title: "Rain" }), sink);
    applyJudgeEvent(env("web.opened", { site: "wikipedia" }), sink);
    expect(sink.calls.media).toEqual(["Now playing (playing): Rain", "Opened: wikipedia"]);

    applyJudgeEvent(
      env("guide.state", { active: true, degraded: true, reason: "dark" }),
      sink
    );
    expect(sink.calls.guide).toHaveLength(1);

    applyJudgeEvent(env("task.updated", {}), sink);
    applyJudgeEvent(env("guide.alert", {}), sink);
    expect(sink.refreshState).toHaveBeenCalledWith("bx-test");
  });

  it("reads recent local dev room when stored within 15 minutes", () => {
    window.localStorage.setItem(
      "baymax.last_room",
      JSON.stringify({ room: "bx-LOCAL1", ts: Date.now() })
    );
    expect(readFreshLocalRoom()).toBe("bx-LOCAL1");
    expect(readInitialJudgeRoom()).toBe("bx-LOCAL1");
    window.localStorage.setItem(
      "baymax.last_room",
      JSON.stringify({ room: "bx-STALE", ts: Date.now() - 20 * 60 * 1000 })
    );
    expect(readFreshLocalRoom()).toBeUndefined();
    window.localStorage.removeItem("baymax.last_room");
  });
});
