import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBaymax } from "@/lib/useBaymax";

type RoomHandler = (...args: unknown[]) => void;

const { capturedGestureOpts, FakeRoom, roomRegistry } = vi.hoisted(() => {
  const gestureOpts: { latest: { onGesture?: (g: string, c: number) => void } | null } = {
    latest: null,
  };
  const registry: { latest: InstanceType<typeof HoistedFakeRoom> | null } = { latest: null };

  class HoistedFakeRoom {
    state = "connected";
    handlers = new Map<string, RoomHandler[]>();
    rpcs = new Map<string, (data: { payload: string }) => Promise<string>>();
    remoteParticipants = new Map<
      string,
      { identity: string; attributes: Record<string, string> }
    >();
    published: Array<{ topic?: string; text: string }> = [];
    sentTexts: string[] = [];

    localParticipant = {
      registerRpcMethod: (name: string, fn: (data: { payload: string }) => Promise<string>) => {
        this.rpcs.set(name, fn);
      },
      publishData: async (buf: Uint8Array, opts?: { topic?: string }) => {
        this.published.push({ topic: opts?.topic, text: new TextDecoder().decode(buf) });
      },
      sendText: async (text: string) => {
        this.sentTexts.push(text);
      },
      setMicrophoneEnabled: async () => ({
        track: { mediaStreamTrack: {} as MediaStreamTrack },
      }),
    };

    constructor() {
      registry.latest = this;
    }

    on(ev: string, fn: RoomHandler) {
      const arr = this.handlers.get(ev) ?? [];
      arr.push(fn);
      this.handlers.set(ev, arr);
    }

    emit(ev: string, ...args: unknown[]) {
      for (const fn of this.handlers.get(ev) ?? []) fn(...args);
    }

    async connect() {
      this.state = "connected";
    }

    async disconnect() {
      this.state = "disconnected";
    }
  }

  return { capturedGestureOpts: gestureOpts, FakeRoom: HoistedFakeRoom, roomRegistry: registry };
});

vi.mock("livekit-client", () => ({
  ConnectionState: { Connected: "connected", Disconnected: "disconnected" },
  RoomEvent: {
    ConnectionStateChanged: "ConnectionStateChanged",
    ParticipantAttributesChanged: "ParticipantAttributesChanged",
    TrackSubscribed: "TrackSubscribed",
    TrackUnsubscribed: "TrackUnsubscribed",
    DataReceived: "DataReceived",
  },
  Track: { Kind: { Audio: "audio" } },
  Participant: class {},
  RemoteParticipant: class {},
  RemoteTrack: class {},
  Room: FakeRoom,
}));

vi.mock("@/lib/api", () => ({
  createPhoneToken: vi.fn(async () => ({
    room: "bx-TEST",
    visionToken: "vtok",
    livekitUrl: "wss://lk.test",
    token: "lk.jwt",
  })),
  getTodayState: vi.fn(async () => ({
    water: { total_ml: 250, goal_ml: 2000, remaining_ml: 1750, last_logged_at: null, logs: [] },
    reminders: [],
    alarms: [],
    schedule: [],
    schedule_month: [],
    tasks: [],
    memories: [],
    moods: [],
    summary_hint: {},
    guide_state: { active: false, degraded: false, reason: null },
    alerts: [],
  })),
}));

vi.mock("@/lib/useGestures", () => ({
  useGestures: vi.fn((opts: { onGesture?: (g: string, c: number) => void }) => {
    capturedGestureOpts.latest = opts;
  }),
}));

const { capturedFrameOpts } = vi.hoisted(() => ({
  capturedFrameOpts: {
    latest: null as null | {
      onFallbackFrame?: (b: Blob, m: { mode: string; facing: string }) => void;
    },
  },
}));

vi.mock("@/lib/useFrameStream", () => ({
  useFrameStream: vi.fn(
    (opts: { onFallbackFrame?: (b: Blob, m: { mode: string; facing: string }) => void }) => {
      capturedFrameOpts.latest = opts;
      return {
        streaming: false,
        permissionDenied: false,
        previewStream: null,
        isSendingFrame: false,
      };
    }
  ),
}));

function pushEvent(
  room: InstanceType<typeof FakeRoom>,
  type: string,
  data: Record<string, unknown>
) {
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, seq: 1, ts: 1, type, data }));
  room.emit("DataReceived", bytes, null, null, "baymax.events");
}

describe("useBaymax orchestration hook", () => {
  beforeEach(() => {
    roomRegistry.latest = null;
    vi.stubGlobal("open", vi.fn());
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vi.fn() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("connects, processes baymax.events + RPCs, handles alarm/dock/web/media controls, and disconnects", async () => {
    const onThemeChange = vi.fn();
    const { result } = renderHook(() => useBaymax({ room: "bx-TEST", onThemeChange }));

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.connection).toBe("connected");
    const room = roomRegistry.latest!;
    expect(room).not.toBeNull();

    await act(async () => {
      pushEvent(room, "state.changed", { state: "speaking" });
      pushEvent(room, "transcript.agent", { text: "Hello there" });
      pushEvent(room, "water.updated", { total_ml: 500, goal_ml: 2000 });
      pushEvent(room, "reminder.due", { title: "Stretch" });
      pushEvent(room, "memory.proposed", { fact: "Allergic" });
      pushEvent(room, "memory.saved", { id: 1 });
      pushEvent(room, "safety.flag", { kind: "degraded" });
      pushEvent(room, "guide.state", { active: true });
      pushEvent(room, "guide.alert", { urgency: "stop", text: "Step ahead", clock: 12, steps: 2 });
      pushEvent(room, "location.state", { enabled: true });
      pushEvent(room, "vision.analysis", {
        summary: "Mug ahead",
        result: {
          items: [
            {
              label: "Mug",
              clock_position: 12,
              distance_steps_approx: 2,
              motion: "static",
              urgency: "info",
            },
          ],
        },
      });
      pushEvent(room, "panel.show", { panel: "tasks", ttl_s: 8 });
      pushEvent(room, "ui.theme", { theme: "light" });
      pushEvent(room, "ui.dock", { state: "open" });
      pushEvent(room, "schedule.updated", {});
      pushEvent(room, "web.pending", {
        site: "wikipedia",
        label: "Wikipedia: Water",
        url: "https://en.wikipedia.org/wiki/Water",
        expires_at: Math.floor(Date.now() / 1000) + 20,
      });
      pushEvent(room, "media.state", {
        status: "idle",
        id: "v1",
        title: "Rain",
        channel: "CH",
        duration: "1:00",
      });
      pushEvent(room, "alarm.created", { id: 7 });
      pushEvent(room, "alarm.ringing", { id: 7, label: "Wake", time_of_day: "07:00" });
      await Promise.resolve();
    });

    expect(onThemeChange).toHaveBeenCalledWith("light");
    expect(result.current.guiding).toBe(true);
    expect(result.current.ringingAlarm?.id).toBe(7);
    expect(result.current.latestHazards).toHaveLength(1);
    expect(result.current.mediaState?.id).toBe("v1");

    // RPC calls
    await act(async () => {
      const r1 = JSON.parse(
        await room.rpcs.get("vision.stream")!({
          payload: JSON.stringify({ on: true, facing: "front", fps: 2 }),
        })
      );
      const r2 = JSON.parse(
        await room.rpcs.get("location.set")!({ payload: JSON.stringify({ enabled: false }) })
      );
      const r3 = JSON.parse(
        await room.rpcs.get("ui.pulse")!({ payload: JSON.stringify({ kind: "stop" }) })
      );
      expect(r1.ok && r2.ok && r3.ok).toBe(true);
    });
    expect(result.current.facing).toBe("front");
    expect(result.current.locationEnabled).toBe(false);

    // Actions: text, interrupt, black screen, snooze, dismiss, dock, media, fallback youtube, pending web
    await act(async () => {
      await result.current.sendText("hi baymax");
      await result.current.interrupt();
      result.current.toggleBlackScreen();
      await result.current.snoozeActiveAlarm(5);
      pushEvent(room, "alarm.ringing", { id: 7, label: "Wake", time_of_day: "07:00" });
      await result.current.dismissActiveAlarm();
      result.current.completeTaskFromDock(9);
      result.current.sendMediaAction({ action: "pause" });
      result.current.openPendingSite();
    });
    expect(window.open).toHaveBeenCalledWith(
      "https://en.wikipedia.org/wiki/Water",
      "_blank",
      "noopener,noreferrer"
    );

    await act(async () => {
      result.current.fallbackOpenVideoOnYouTube("yt99", "Doc");
    });
    await act(async () => {
      result.current.openPendingSite();
      result.current.closePanel();
      result.current.setDockOpen(false);
    });

    expect(room.sentTexts).toContain("hi baymax");
    expect(window.open).toHaveBeenCalledWith(
      "https://www.youtube.com/watch?v=yt99",
      "_blank",
      "noopener,noreferrer"
    );

    // Tab visibility hidden while guiding stops guiding safely
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(result.current.guiding).toBe(false);

    // Offline connect, ParticipantAttributesChanged, TrackSubscribed, gestures, fallback frame, error/session.ended
    await act(async () => {
      pushEvent(room, "alarm.ringing", { id: 8, label: "Morning", time_of_day: "08:00" });
      await Promise.resolve();
    });
    await act(async () => {
      capturedGestureOpts.latest?.onGesture?.("palm_stop", 0.95);
      pushEvent(room, "alarm.ringing", { id: 9, label: "Evening", time_of_day: "18:00" });
    });
    await act(async () => {
      capturedGestureOpts.latest?.onGesture?.("thumbs_up", 0.95);
    });
    await act(async () => {
      capturedGestureOpts.latest?.onGesture?.("palm_stop", 0.95);
      capturedGestureOpts.latest?.onGesture?.("thumbs_up", 0.95);
      await capturedFrameOpts.latest?.onFallbackFrame?.(new Blob([new Uint8Array([1, 2, 3, 4])]), {
        mode: "wearable",
        facing: "rear",
      });
      pushEvent(room, "error", { message: "Temporary hiccup" });
      pushEvent(room, "alarm.dismissed", { id: 7 });
      room.emit("TrackSubscribed", {
        kind: "audio",
        mediaStreamTrack: {} as MediaStreamTrack,
        attach: () => document.createElement("audio"),
      });
      pushEvent(room, "session.ended", {});
      room.emit("ConnectionStateChanged", "disconnected");
      await Promise.resolve();
    });
    expect(["resting", "disconnected"]).toContain(result.current.connection);

    // Wave while resting triggers connect()
    await act(async () => {
      capturedGestureOpts.latest?.onGesture?.("wave", 0.95);
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.disconnect(true);
    });
    expect(result.current.connection).toBe("resting");

    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.orbState).toBe("error");
  });
});
