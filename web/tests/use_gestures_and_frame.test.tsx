import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFrameStream } from "@/lib/useFrameStream";
import { useGestures } from "@/lib/useGestures";

const { createFromOptionsMock, recognizeMock } = vi.hoisted(() => {
  const recognize = vi.fn();
  const create = vi.fn(async () => ({
    recognizeForVideo: recognize,
    close: vi.fn(),
  }));
  return { createFromOptionsMock: create, recognizeMock: recognize };
});

vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: { forVisionTasks: vi.fn(async () => ({})) },
  GestureRecognizer: { createFromOptions: createFromOptionsMock },
}));

describe("useGestures MediaPipe loop & useFrameStream capture loop", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    recognizeMock.mockReset();
  });

  it("detects held Open_Palm, Thumb_Up, and resting wave gestures via MediaPipe", async () => {
    vi.useFakeTimers();
    const onGesture = vi.fn();
    const fakeTrack = { stop: vi.fn() };
    const fakeStream = { getTracks: () => [fakeTrack] };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => fakeStream) },
    });

    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", {
      configurable: true,
      get: () => 4,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
      configurable: true,
      get: () => 320,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", {
      configurable: true,
      get: () => 240,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "paused", {
      configurable: true,
      get: () => false,
    });

    let phase = 0;
    const waveXs = [0.2, 0.8, 0.2, 0.8, 0.2, 0.8, 0.2];
    recognizeMock.mockImplementation(() => {
      phase += 1;
      if (phase <= 6) {
        return {
          gestures: [[{ categoryName: "Open_Palm", score: 0.9 }]],
          landmarks: [[{ x: 0.5, y: 0.5 }]],
        };
      }
      if (phase <= 22) {
        return {
          gestures: [[{ categoryName: "Thumb_Up", score: 0.95 }]],
          landmarks: [[{ x: 0.5, y: 0.5 }]],
        };
      }
      const wx = waveXs[phase % waveXs.length]!;
      return {
        gestures: [[{ categoryName: "Open_Palm", score: 0.92 }]],
        landmarks: [[{ x: wx, y: 0.5 }]],
      };
    });

    const { rerender, unmount } = renderHook(
      ({ resting }) => useGestures({ armed: true, suspended: false, resting, onGesture }),
      { initialProps: { resting: false } }
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2300);
    });
    expect(onGesture).toHaveBeenCalledWith("palm_stop", 0.9);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2400);
    });
    expect(onGesture).toHaveBeenCalledWith("thumbs_up", 0.95);

    rerender({ resting: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(onGesture).toHaveBeenCalledWith("wave", expect.any(Number));
    unmount();
  });

  it("captures resized JPEG frames and sends binary data over WebSocket or DataChannel fallback", async () => {
    vi.useFakeTimers();
    const sent: unknown[] = [];
    let socketReadyState = 1;
    class FakeWS {
      static OPEN = 1;
      binaryType = "arraybuffer";
      bufferedAmount = 0;
      onopen: (() => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      get readyState() {
        return socketReadyState;
      }
      send = vi.fn((d: unknown) => sent.push(d));
      close = vi.fn();
      constructor() {
        queueMicrotask(() => this.onopen?.());
      }
    }
    vi.stubGlobal("WebSocket", FakeWS as unknown as typeof WebSocket);

    const fakeTrack = { stop: vi.fn(), getSettings: () => ({ width: 1280, height: 720 }) };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [fakeTrack],
          getVideoTracks: () => [fakeTrack],
        })),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
      configurable: true,
      get: () => 1280,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", {
      configurable: true,
      get: () => 720,
    });

    let frameTick = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      return {
        drawImage: vi.fn(),
        getImageData: vi.fn(() => {
          frameTick += 1;
          const arr = new Uint8ClampedArray(64 * 64 * 4);
          arr.fill(frameTick % 2 === 0 ? 20 : 200);
          return { data: arr };
        }),
      } as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }));
    });

    const onFallbackFrame = vi.fn();
    const { result, unmount } = renderHook(() =>
      useFrameStream({
        room: "bx-cap",
        visionToken: "tok",
        active: true,
        facing: "rear",
        fps: 2,
        onFallbackFrame,
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(result.current.streaming).toBe(true);
    expect(sent.some((s) => s instanceof Blob)).toBe(true);

    // Trigger DataChannel fallback when WS closes
    socketReadyState = 3;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(onFallbackFrame).toHaveBeenCalled();
    unmount();
  });
});
