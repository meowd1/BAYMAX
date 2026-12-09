import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPhoneToken, createSession, getHealth, getTodayState } from "@/lib/api";
import { useAlarmAudio } from "@/lib/useAlarmAudio";
import { useAudioLevel } from "@/lib/useAudioLevel";
import { useDeviceHeading } from "@/lib/useDeviceHeading";
import { useEarcons } from "@/lib/useEarcons";
import { useFrameStream } from "@/lib/useFrameStream";
import { useGestures } from "@/lib/useGestures";
import { useLocation } from "@/lib/useLocation";
import { useTheme } from "@/lib/useTheme";

vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: { forVisionTasks: vi.fn().mockRejectedValue(new Error("no wasm in jsdom")) },
  GestureRecognizer: { createFromOptions: vi.fn() },
}));

function installMockAudioContext() {
  const closeFn = vi.fn().mockResolvedValue(undefined);
  const resumeFn = vi.fn().mockResolvedValue(undefined);
  const startFn = vi.fn();
  const stopFn = vi.fn();
  class MockAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    resume = resumeFn;
    close = closeFn;
    createOscillator = () => ({
      type: "sine",
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: startFn,
      stop: stopFn,
    });
    createGain = () => ({
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    });
    createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
    createAnalyser = () => ({
      fftSize: 256,
      frequencyBinCount: 8,
      connect: vi.fn(),
      disconnect: vi.fn(),
      getByteTimeDomainData: (arr: Uint8Array) => {
        arr.fill(200);
      },
    });
  }
  (window as unknown as { AudioContext: unknown }).AudioContext = MockAudioContext;
  return { closeFn, startFn };
}

describe("API REST client helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetches health, session, phone token, and today state cleanly and surfaces HTTP errors", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, livekit: true, gemini_key: true, db: true }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ room: "bx-1", pairCode: "ABC" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ room: "bx-1", token: "jwt" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ water: { total_ml: 250 } }) })
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => "Unavailable" });
    vi.stubGlobal("fetch", fetchMock);

    expect((await getHealth()).ok).toBe(true);
    expect((await createSession()).room).toBe("bx-1");
    expect((await createPhoneToken({ room: "bx-1", pairCode: "ABC" })).token).toBe("jwt");
    expect((await getTodayState("bx-1")).water.total_ml).toBe(250);
    await expect(createPhoneToken({ room: "bx-1" })).rejects.toThrow("Unavailable");
  });
});

describe("Theme, Earcons, AlarmAudio, and AudioLevel hooks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("toggles and persists theme cleanly and supports auto color scheme", () => {
    vi.stubEnv("NEXT_PUBLIC_DEFAULT_THEME", "auto");
    const addListener = vi.fn();
    const removeListener = vi.fn();
    vi.spyOn(window, "matchMedia").mockImplementation(() => ({
      matches: true,
      media: "(prefers-color-scheme: light)",
      onchange: null,
      addEventListener: addListener,
      removeEventListener: removeListener,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const { result, unmount } = renderHook(() => useTheme());
    expect(result.current.theme).toBe("light");
    act(() => result.current.setTheme("night"));
    expect(result.current.theme).toBe("night");
    act(() => result.current.toggleTheme());
    expect(result.current.theme).toBe("light");
    expect(localStorage.getItem("baymax.theme")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    unmount();
    vi.unstubAllEnvs();
  });

  it("synthesizes earcons and triggers navigator.vibrate patterns", () => {
    const { startFn } = installMockAudioContext();
    const vibrateMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, "vibrate", { value: vibrateMock, configurable: true });

    const { result } = renderHook(() => useEarcons());
    act(() => {
      result.current.trigger("connected");
      result.current.trigger("listening");
      result.current.trigger("guiding_on");
      result.current.trigger("guiding_off");
      result.current.trigger("alert_caution");
      result.current.trigger("alert_stop");
      result.current.trigger("error");
    });
    expect(vibrateMock).toHaveBeenCalledWith([220, 70, 220, 70, 220]);
    expect(startFn).toHaveBeenCalled();
  });

  it("plays rising alarm chimes and closes AudioContext cleanly when stopped", () => {
    const { closeFn, startFn } = installMockAudioContext();
    const { rerender } = renderHook(({ ringing }) => useAlarmAudio(ringing, false), {
      initialProps: { ringing: true },
    });
    expect(startFn).toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2200));
    rerender({ ringing: false });
    expect(closeFn).toHaveBeenCalled();
  });

  it("computes smoothed audio level and stops on unmount", () => {
    installMockAudioContext();
    (window as unknown as { MediaStream: unknown }).MediaStream = class {
      constructor(public tracks: unknown[]) {}
    };
    let rafCb: FrameRequestCallback | null = null;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCb = cb;
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const fakeTrack = {} as MediaStreamTrack;
    const { result, unmount } = renderHook(() => useAudioLevel(fakeTrack, true));
    act(() => {
      rafCb?.(50);
    });
    expect(result.current).toBeGreaterThan(0);
    unmount();
  });
});

describe("Sensors, Location, FrameStream, and Gestures hooks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("smooths deviceorientationabsolute and relative iOS headings", async () => {
    const reqPerm = vi.fn().mockResolvedValue("granted");
    (window as unknown as { DeviceOrientationEvent?: unknown }).DeviceOrientationEvent = {
      requestPermission: reqPerm,
    };
    const { result } = renderHook(() => useDeviceHeading(true));
    await act(async () => {
      await result.current.requestPermission();
      const evAbs = new Event("deviceorientationabsolute") as DeviceOrientationEvent;
      Object.defineProperty(evAbs, "alpha", { value: 90 });
      window.dispatchEvent(evAbs);
      const evRel = new Event("deviceorientation") as DeviceOrientationEvent;
      Object.defineProperty(evRel, "webkitCompassHeading", { value: 180 });
      window.dispatchEvent(evRel);
    });
    expect(reqPerm).toHaveBeenCalled();
    expect(result.current.source).toBe("absolute");
    expect(result.current.headingDeg).toBe(270);
  });

  it("gates navigator.geolocation strictly on enabled=true", () => {
    const onFix = vi.fn();
    const onError = vi.fn();
    const watchMock = vi.fn().mockReturnValue(7);
    const clearMock = vi.fn();
    let triggerDenied = false;
    const getCurMock = vi.fn((ok: PositionCallback, err?: PositionErrorCallback) => {
      if (triggerDenied) {
        err?.({
          code: 1,
          message: "denied",
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        } as GeolocationPositionError);
        return;
      }
      ok({
        coords: { latitude: 12.97, longitude: 77.59, accuracy: 18, speed: 0, heading: 90 },
        timestamp: 1_700_000_000_000,
      } as GeolocationPosition);
    });
    Object.defineProperty(navigator, "geolocation", {
      value: { getCurrentPosition: getCurMock, watchPosition: watchMock, clearWatch: clearMock },
      configurable: true,
    });

    const { result, rerender } = renderHook(
      ({ enabled }) => useLocation({ enabled, onFix, onError }),
      {
        initialProps: { enabled: false },
      }
    );
    expect(result.current.locationStatus).toBe("off");
    expect(getCurMock).not.toHaveBeenCalled();

    rerender({ enabled: true });
    expect(onFix).toHaveBeenCalledWith(expect.objectContaining({ lat: 12.97, lon: 77.59 }));
    triggerDenied = true;
    rerender({ enabled: false });
    rerender({ enabled: true });
    expect(onError).toHaveBeenCalledWith("denied", expect.any(String));
    // Trigger timeout -> network fallback unavailable path
    getCurMock.mockImplementation((_ok: PositionCallback, err?: PositionErrorCallback) => {
      err?.({
        code: 3,
        message: "timeout",
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
      } as GeolocationPositionError);
    });
    rerender({ enabled: false });
    rerender({ enabled: true });
    expect(onError).toHaveBeenCalledWith("unavailable", expect.any(String));
    rerender({ enabled: false });
    expect(clearMock).toHaveBeenCalled();
  });

  it("handles permission denial cleanly in useFrameStream", async () => {
    const onError = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" })),
      },
      configurable: true,
    });
    const { result } = renderHook(() =>
      useFrameStream({
        room: "bx-1",
        visionToken: "tok",
        active: true,
        facing: "rear",
        fps: 1,
        onError,
      })
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(result.current.permissionDenied).toBe(true);
    expect(onError).toHaveBeenCalled();
  });

  it("handles MediaPipe load errors gracefully when useGestures starts", async () => {
    const onGesture = vi.fn();
    const { unmount } = renderHook(() =>
      useGestures({ armed: true, suspended: false, resting: false, onGesture })
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(onGesture).not.toHaveBeenCalled();
    unmount();
  });

  it("connects WebSocket and streams JPEG frames on active video stream", async () => {
    const sentPayloads: unknown[] = [];
    class FakeWebSocket {
      static OPEN = 1;
      readyState = 1;
      binaryType = "arraybuffer";
      onopen: (() => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send = vi.fn((d: unknown) => {
        sentPayloads.push(d);
      });
      close = vi.fn();
      constructor() {
        queueMicrotask(() => this.onopen?.());
      }
    }
    vi.stubGlobal("WebSocket", FakeWebSocket as unknown as typeof WebSocket);

    const fakeTrack = { stop: vi.fn(), getSettings: () => ({ width: 640, height: 480 }) };
    const fakeStream = { getTracks: () => [fakeTrack], getVideoTracks: () => [fakeTrack] };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    });

    const { result, unmount } = renderHook(() =>
      useFrameStream({
        room: "bx-1",
        visionToken: "tok",
        active: true,
        facing: "rear",
        fps: 2,
        mode: "wearable",
      })
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(result.current.streaming).toBe(true);
    expect(sentPayloads.some((p) => typeof p === "string" && p.includes("hello"))).toBe(true);
    unmount();
    vi.unstubAllGlobals();
  });
});
