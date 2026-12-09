import { afterEach, describe, expect, it } from "vitest";
import { buildApiUrl, buildWsUrl } from "@/lib/api";
import { isProtocolEnvelope } from "@/lib/protocol";
import { INITIAL_STATE, baymaxReducer } from "@/lib/useBaymax";
import { computeFrameDelayMs, computeMeanLumaDiff } from "@/lib/useFrameStream";
import { countWaveReversals, shouldTriggerHoldGesture } from "@/lib/useGestures";

describe("API URL and WS URL normalizers", () => {
  const origBackend = process.env.NEXT_PUBLIC_BACKEND_URL;

  afterEach(() => {
    if (origBackend === undefined) delete process.env.NEXT_PUBLIC_BACKEND_URL;
    else process.env.NEXT_PUBLIC_BACKEND_URL = origBackend;
  });

  it("normalizes trailing slashes when NEXT_PUBLIC_BACKEND_URL is set", () => {
    process.env.NEXT_PUBLIC_BACKEND_URL = "https://baymax-api.up.railway.app///";
    expect(buildApiUrl("/api/health")).toBe("https://baymax-api.up.railway.app/api/health");
    expect(buildWsUrl("/ws/vision?room=bx-1")).toBe(
      "wss://baymax-api.up.railway.app/ws/vision?room=bx-1"
    );
  });

  it("falls back to relative paths / same-origin WS when env override is unset", () => {
    delete process.env.NEXT_PUBLIC_BACKEND_URL;
    expect(buildApiUrl("/api/state/today")).toBe("/api/state/today");
    expect(buildWsUrl("/ws/judge?room=bx-1")).toMatch(/^wss?:\/\/.*\/ws\/judge\?room=bx-1$/);
  });
});

describe("Protocol envelope type guard", () => {
  it("accepts valid v1 envelopes and rejects malformed inputs", () => {
    expect(
      isProtocolEnvelope({
        v: 1,
        id: "uuid",
        seq: 4,
        ts: 1700000000000,
        session: "bx-TEST",
        type: "guide.alert",
        data: { urgency: "stop" },
      })
    ).toBe(true);
    expect(isProtocolEnvelope(null)).toBe(false);
    expect(isProtocolEnvelope({ v: 2, seq: 1, ts: 1, type: "x", data: {} })).toBe(false);
    expect(isProtocolEnvelope({ v: 1, seq: "1", ts: 1, type: "x", data: {} })).toBe(false);
  });
});

describe("baymaxReducer orb and session transitions", () => {
  it("transitions cleanly through connect, speech, guide mode, black screen, and disconnect", () => {
    let st = baymaxReducer(INITIAL_STATE, { type: "CONNECT_START" });
    expect(st.connection).toBe("connecting");

    st = baymaxReducer(st, { type: "CONNECTED" });
    expect(st.connection).toBe("connected");
    expect(st.agentState).toBe("initializing");

    st = baymaxReducer(st, { type: "GUIDE_STATE", active: true });
    expect(st.guiding).toBe(true);
    expect(st.visionStreaming).toBe(true);

    st = baymaxReducer(st, { type: "TOGGLE_BLACK_SCREEN" });
    expect(st.blackScreen).toBe(true);

    st = baymaxReducer(st, { type: "DISCONNECTED", caption: "Resting", resting: true });
    expect(st.connection).toBe("resting");
    expect(st.guiding).toBe(false);
    expect(st.blackScreen).toBe(false);
  });

  it("prunes expired overlays and expired pending websites", () => {
    let st = baymaxReducer(INITIAL_STATE, {
      type: "ADD_OVERLAY",
      overlay: { kind: "water", totalMl: 500, goalMl: 2000, until: 1000 },
    });
    st = baymaxReducer(st, {
      type: "WEB_PENDING",
      pending: {
        site: "wikipedia",
        label: "Wikipedia",
        url: "https://en.wikipedia.org",
        expires_at: 1,
      },
    });
    st = baymaxReducer(st, { type: "PRUNE_OVERLAYS", now: 2000 });
    expect(st.overlays).toHaveLength(0);
    expect(st.webPending).toBeNull();
  });
});

describe("Frame-stream adaptive backoff and diff skipping", () => {
  it("backs off delay when WebSocket bufferedAmount exceeds 120 KB", () => {
    expect(computeFrameDelayMs(1, false, 0)).toBe(120);
    expect(computeFrameDelayMs(1, true, 0)).toBe(1000);
    expect(computeFrameDelayMs(2, true, 150_000)).toBe(2000);
  });

  it("skips near-identical frames and triggers on meaningful luminance delta", () => {
    const a = new Uint8Array([100, 100, 100, 100]);
    const same = new Uint8Array([101, 100, 100, 99]);
    const moved = new Uint8Array([120, 120, 120, 120]);
    expect(computeMeanLumaDiff(a, same)).toBeLessThan(4.5);
    expect(computeMeanLumaDiff(a, moved)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("Gesture hold durations and wave reversals", () => {
  it("enforces hold thresholds for palm_stop and thumbs_up when active", () => {
    expect(shouldTriggerHoldGesture("Open_Palm", false, 350)).toBeNull();
    expect(shouldTriggerHoldGesture("Open_Palm", false, 450)).toBe("palm_stop");
    expect(shouldTriggerHoldGesture("Thumb_Up", false, 500)).toBeNull();
    expect(shouldTriggerHoldGesture("Thumb_Up", false, 650)).toBe("thumbs_up");
    expect(shouldTriggerHoldGesture("Open_Palm", true, 500)).toBeNull();
  });

  it("detects wave reversals from wrist X motion", () => {
    const samples = [
      { t: 0, x: 0.2 },
      { t: 100, x: 0.3 },
      { t: 200, x: 0.2 },
      { t: 300, x: 0.32 },
      { t: 400, x: 0.18 },
    ];
    expect(countWaveReversals(samples)).toBe(3);
  });
});
