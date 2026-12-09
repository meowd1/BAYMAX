"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { buildWsUrl } from "./api";

export interface FrameStreamOptions {
  room: string | null;
  visionToken: string | null;
  active: boolean;
  facing: "rear" | "front";
  fps: number;
  mode?: "wearable" | "handheld";
  onFallbackFrame?: (
    blob: Blob,
    meta: { mode: "wearable" | "handheld"; facing: "rear" | "front" }
  ) => void;
  onError?: (message: string) => void;
}

const MAX_LONGEST_SIDE = 768;
const JPEG_QUALITY = 0.7;
const DIFF_SIZE = 32;
const DIFF_THRESHOLD = 4.5;
const HEARTBEAT_MS = 2400;
const CAMERA_RETRY_DELAYS_MS = [250, 450, 750, 1000] as const;

type ConstraintMode = "exact_rear" | "ideal" | "bare";

/** Compute adaptive frame capture delay (ms) based on target FPS and WS backpressure. */
export function computeFrameDelayMs(
  fps: number,
  hasSentAny: boolean,
  bufferedAmount: number
): number {
  const targetFps = Math.max(0.25, Math.min(2, fps || 1));
  const base = hasSentAny ? Math.round(1000 / targetFps) : 120;
  return bufferedAmount > 120_000 ? Math.max(base * 2, 2000) : base;
}

/** Return mean absolute luminance delta (0..255) across equal-length luma arrays. */
export function computeMeanLumaDiff(prev: Uint8Array, next: Uint8Array): number {
  if (prev.length === 0 || prev.length !== next.length) return 255;
  let delta = 0;
  for (let i = 0; i < next.length; i += 1) {
    delta += Math.abs((next[i] ?? 0) - (prev[i] ?? 0));
  }
  return delta / next.length;
}

function sampleLuma(video: HTMLVideoElement, diffCtx: CanvasRenderingContext2D): Uint8Array {
  diffCtx.drawImage(video, 0, 0, DIFF_SIZE, DIFF_SIZE);
  const imgData = diffCtx.getImageData(0, 0, DIFF_SIZE, DIFF_SIZE).data;
  const luma = new Uint8Array(DIFF_SIZE * DIFF_SIZE);
  for (let i = 0, p = 0; i < imgData.length; i += 4, p += 1) {
    const r = imgData[i] ?? 0;
    const g = imgData[i + 1] ?? 0;
    const b = imgData[i + 2] ?? 0;
    luma[p] = (r * 77 + g * 150 + b * 29) >> 8;
  }
  return luma;
}

async function requestCameraStream(
  facing: "rear" | "front",
  mode: ConstraintMode
): Promise<MediaStream> {
  if (mode === "bare") {
    return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
  }
  const facingMode: ConstrainDOMString =
    facing === "front"
      ? { ideal: "user" }
      : mode === "exact_rear"
        ? { exact: "environment" }
        : { ideal: "environment" };
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
}

function isPermissionError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  return name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError";
}

function isReleaseBusyError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  return name === "NotReadableError" || name === "AbortError";
}

async function acquireCameraWithRetries(
  facing: "rear" | "front",
  isCancelled: () => boolean
): Promise<MediaStream> {
  const modes: ConstraintMode[] =
    facing === "rear" ? ["exact_rear", "ideal", "bare"] : ["ideal", "bare"];
  let lastErr: unknown = null;

  for (let attempt = 0; attempt <= CAMERA_RETRY_DELAYS_MS.length; attempt += 1) {
    if (isCancelled()) throw new Error("Cancelled");
    for (const m of modes) {
      try {
        return await requestCameraStream(facing, m);
      } catch (err) {
        lastErr = err;
        if (isPermissionError(err)) throw err;
        if (isReleaseBusyError(err)) break;
      }
    }
    const waitMs = CAMERA_RETRY_DELAYS_MS[attempt];
    if (waitMs !== undefined) {
      await new Promise((r) => window.setTimeout(r, waitMs));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Camera unavailable");
}

function drawAndCaptureScaledJpeg(
  video: HTMLVideoElement,
  captureCanvas: HTMLCanvasElement,
  captureCtx: CanvasRenderingContext2D,
  onBlob: (blob: Blob) => void
): void {
  const scale = Math.min(1, MAX_LONGEST_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.max(1, Math.round(video.videoWidth * scale));
  const h = Math.max(1, Math.round(video.videoHeight * scale));
  captureCanvas.width = w;
  captureCanvas.height = h;
  captureCtx.drawImage(video, 0, 0, w, h);
  captureCanvas.toBlob(
    (blob) => {
      if (blob) onBlob(blob);
    },
    "image/jpeg",
    JPEG_QUALITY
  );
}

/**
 * Streams JPEG frames over WS /ws/vision (never through LiveKit).
 * Uses client-side 32x32 diff skipping and adaptive FPS throttling.
 */
export function useFrameStream({
  room,
  visionToken,
  active,
  facing,
  fps,
  mode = "wearable",
  onFallbackFrame,
  onError,
}: FrameStreamOptions) {
  const [streaming, setStreaming] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [isSendingFrame, setIsSendingFrame] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const sendingTimerRef = useRef<number | null>(null);
  const prevDiffRef = useRef<Uint8Array | null>(null);
  const lastSentAtRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const onErrorRef = useRef(onError);
  const onFallbackFrameRef = useRef(onFallbackFrame);

  useEffect(() => {
    onErrorRef.current = onError;
    onFallbackFrameRef.current = onFallbackFrame;
  }, [onError, onFallbackFrame]);

  const stopEverything = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    wsRef.current?.close();
    wsRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current = null;
    }
    if (sendingTimerRef.current !== null) {
      window.clearTimeout(sendingTimerRef.current);
      sendingTimerRef.current = null;
    }
    prevDiffRef.current = null;
    if (mountedRef.current) {
      setStreaming(false);
      setPreviewStream(null);
      setIsSendingFrame(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopEverything();
    };
  }, [stopEverything]);

  useEffect(() => {
    if (!active || !room || !visionToken) {
      stopEverything();
      return;
    }

    let cancelled = false;
    const captureCanvas = document.createElement("canvas");
    const diffCanvas = document.createElement("canvas");
    diffCanvas.width = DIFF_SIZE;
    diffCanvas.height = DIFF_SIZE;
    const diffCtx = diffCanvas.getContext("2d", { willReadFrequently: true });
    const captureCtx = captureCanvas.getContext("2d");

    const openSocket = () => {
      if (cancelled) return;
      const ws = new WebSocket(
        buildWsUrl(
          `/ws/vision?room=${encodeURIComponent(room)}&token=${encodeURIComponent(visionToken)}`
        )
      );
      ws.binaryType = "arraybuffer";
      ws.onopen = () => ws.send(JSON.stringify({ type: "hello", mode, facing }));
      ws.onclose = () => {
        if (!cancelled) timerRef.current = window.setTimeout(openSocket, 1200);
      };
      wsRef.current = ws;
    };

    const pulseSending = () => {
      if (!mountedRef.current) return;
      setIsSendingFrame(true);
      if (sendingTimerRef.current !== null) window.clearTimeout(sendingTimerRef.current);
      sendingTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setIsSendingFrame(false);
      }, 900);
    };

    const dispatchCapturedBlob = (blob: Blob) => {
      if (cancelled) return;
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) {
        sock.send(blob);
      } else if (onFallbackFrameRef.current) {
        onFallbackFrameRef.current(blob, { mode, facing });
      } else {
        return;
      }
      lastSentAtRef.current = performance.now();
      pulseSending();
    };

    const start = async () => {
      try {
        setPermissionDenied(false);
        const media = await acquireCameraWithRetries(facing, () => cancelled);
        if (cancelled) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = media;
        setPreviewStream(media);
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = media;
        await video.play();
        videoRef.current = video;
        setStreaming(true);

        const wsStartedAt = performance.now();
        openSocket();

        function isFrameCaptureReady(
          ws: WebSocket | null,
          wsStartedAt: number,
          video: HTMLVideoElement
        ): boolean {
          const wsOpen = ws?.readyState === WebSocket.OPEN;
          const transportReady = wsOpen || performance.now() - wsStartedAt >= 500;
          const bufferedOk = !wsOpen || !ws || ws.bufferedAmount <= 120_000;
          return transportReady && video.videoWidth > 0 && video.videoHeight > 0 && bufferedOk;
        }

        const loop = () => {
          if (cancelled) return;
          const ws = wsRef.current;
          const buffered = ws?.readyState === WebSocket.OPEN ? ws.bufferedAmount : 0;
          const nextDelayMs = computeFrameDelayMs(fps, lastSentAtRef.current > 0, buffered);

          if (diffCtx && captureCtx && isFrameCaptureReady(ws, wsStartedAt, video)) {
            const luma = sampleLuma(video, diffCtx);
            const prev = prevDiffRef.current;
            const elapsed = performance.now() - lastSentAtRef.current;
            const changed =
              !prev || elapsed >= HEARTBEAT_MS || computeMeanLumaDiff(prev, luma) >= DIFF_THRESHOLD;
            if (changed) {
              prevDiffRef.current = luma;
              drawAndCaptureScaledJpeg(video, captureCanvas, captureCtx, dispatchCapturedBlob);
            }
          }
          timerRef.current = window.setTimeout(loop, nextDelayMs);
        };

        timerRef.current = window.setTimeout(loop, 120);
      } catch (err) {
        if (cancelled) return;
        setPermissionDenied(true);
        setStreaming(false);
        onErrorRef.current?.(err instanceof Error ? err.message : "Camera permission denied");
      }
    };

    void start();
    return () => {
      cancelled = true;
      stopEverything();
    };
  }, [active, facing, fps, mode, room, stopEverything, visionToken]);

  return { streaming, permissionDenied, previewStream, isSendingFrame };
}
