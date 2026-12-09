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
const DIFF_THRESHOLD = 4.5; // mean absolute luminance delta (0..255)
const HEARTBEAT_MS = 2400; // keep backend < 3s TTL alive when standing still

/** Compute adaptive frame capture delay (ms) based on target FPS and WS backpressure. */
export function computeFrameDelayMs(
  fps: number,
  hasSentAny: boolean,
  bufferedAmount: number
): number {
  const targetFps = Math.max(0.25, Math.min(2, fps || 1));
  const base = hasSentAny ? Math.round(1000 / targetFps) : 120;
  if (bufferedAmount > 120_000) {
    return Math.max(base * 2, 2000);
  }
  return base;
}

/** Return mean absolute luminance delta (0..255) across equal-length luma arrays. */
export function computeMeanLumaDiff(prev: Uint8Array, next: Uint8Array): number {
  if (prev.length === 0 || prev.length !== next.length) return 255;
  let delta = 0;
  for (let i = 0; i < next.length; i += 1) {
    delta += Math.abs(next[i] - prev[i]);
  }
  return delta / next.length;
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
  const sendingTimerRef = useRef<number | null>(null);

  const onFallbackFrameRef = useRef(onFallbackFrame);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onFallbackFrameRef.current = onFallbackFrame;
    onErrorRef.current = onError;
  }, [onFallbackFrame, onError]);

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const prevDiffRef = useRef<Uint8Array | null>(null);
  const lastSentAtRef = useRef(0);
  const mountedRef = useRef(true);

  const stopEverything = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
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
      const url = buildWsUrl(
        `/ws/vision?room=${encodeURIComponent(room)}&token=${encodeURIComponent(visionToken)}`
      );
      const ws = new WebSocket(url);
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "hello", mode, facing }));
      };
      ws.onclose = () => {
        if (!cancelled) {
          timerRef.current = window.setTimeout(openSocket, 1200);
        }
      };
      wsRef.current = ws;
    };

    const getCam = async (constraintMode: "exact_rear" | "ideal" | "bare") => {
      if (constraintMode === "bare") {
        return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      const facingConstraint: ConstrainDOMString =
        facing === "rear"
          ? constraintMode === "exact_rear"
            ? { exact: "environment" }
            : { ideal: "environment" }
          : { ideal: "user" };
      return navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: facingConstraint,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
    };

    const acquireCamera = async () => {
      const modes: Array<"exact_rear" | "ideal" | "bare"> =
        facing === "rear" ? ["exact_rear", "ideal", "bare"] : ["ideal", "bare"];
      const retryDelaysMs = [250, 450, 750, 1000];
      let lastErr: unknown = null;

      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
        if (cancelled) throw new Error("Cancelled");
        for (const m of modes) {
          try {
            return await getCam(m);
          } catch (err) {
            lastErr = err;
            const name = err instanceof Error ? err.name : "";
            if (
              name === "NotAllowedError" ||
              name === "PermissionDeniedError" ||
              name === "SecurityError"
            ) {
              throw err;
            }
            if (name === "NotReadableError" || name === "AbortError") {
              break; // webcam still releasing from useGestures; wait before retrying
            }
          }
        }
        if (attempt < retryDelaysMs.length) {
          await new Promise((r) => window.setTimeout(r, retryDelaysMs[attempt]));
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error("Camera unavailable");
    };

    const start = async () => {
      try {
        setPermissionDenied(false);
        const media = await acquireCamera();
        if (cancelled) {
          for (const t of media.getTracks()) t.stop();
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

        const loop = () => {
          if (cancelled) return;
          const ws = wsRef.current;
          const wsOpen = Boolean(ws && ws.readyState === WebSocket.OPEN);
          const allowFallback = !wsOpen && performance.now() - wsStartedAt >= 500;
          const nextDelayMs = computeFrameDelayMs(
            fps,
            lastSentAtRef.current > 0,
            wsOpen && ws ? ws.bufferedAmount : 0
          );

          if ((wsOpen || allowFallback) && video.videoWidth > 0 && video.videoHeight > 0) {
            if (wsOpen && ws && ws.bufferedAmount > 120_000) {
              // Adaptive backoff under slow upload already reflected in nextDelayMs
            } else if (diffCtx && captureCtx) {
              diffCtx.drawImage(video, 0, 0, DIFF_SIZE, DIFF_SIZE);
              const imgData = diffCtx.getImageData(0, 0, DIFF_SIZE, DIFF_SIZE).data;
              const luma = new Uint8Array(DIFF_SIZE * DIFF_SIZE);
              for (let i = 0, p = 0; i < imgData.length; i += 4, p += 1) {
                luma[p] = (imgData[i] * 77 + imgData[i + 1] * 150 + imgData[i + 2] * 29) >> 8;
              }

              let changed = true;
              const prev = prevDiffRef.current;
              const now = performance.now();
              if (prev && now - lastSentAtRef.current < HEARTBEAT_MS) {
                const mad = computeMeanLumaDiff(prev, luma);
                changed = mad >= DIFF_THRESHOLD;
              }

              if (changed) {
                prevDiffRef.current = luma;
                const scale = Math.min(
                  1,
                  MAX_LONGEST_SIDE / Math.max(video.videoWidth, video.videoHeight)
                );
                const w = Math.max(1, Math.round(video.videoWidth * scale));
                const h = Math.max(1, Math.round(video.videoHeight * scale));
                captureCanvas.width = w;
                captureCanvas.height = h;
                captureCtx.drawImage(video, 0, 0, w, h);
                captureCanvas.toBlob(
                  (blob) => {
                    if (!blob || cancelled) return;
                    const pulseSending = () => {
                      if (!mountedRef.current) return;
                      setIsSendingFrame(true);
                      if (sendingTimerRef.current !== null) {
                        window.clearTimeout(sendingTimerRef.current);
                      }
                      sendingTimerRef.current = window.setTimeout(() => {
                        if (mountedRef.current) setIsSendingFrame(false);
                      }, 900);
                    };
                    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                      wsRef.current.send(blob);
                      lastSentAtRef.current = performance.now();
                      pulseSending();
                    } else if (onFallbackFrameRef.current) {
                      onFallbackFrameRef.current(blob, { mode, facing });
                      lastSentAtRef.current = performance.now();
                      pulseSending();
                    }
                  },
                  "image/jpeg",
                  JPEG_QUALITY
                );
              }
            }
          }

          timerRef.current = window.setTimeout(loop, nextDelayMs);
        };

        timerRef.current = window.setTimeout(loop, 120);
      } catch (err) {
        if (cancelled) return;
        setPermissionDenied(true);
        setStreaming(false);
        const msg = err instanceof Error ? err.message : "Camera permission denied";
        onErrorRef.current?.(msg);
      }
    };

    void start();

    return () => {
      cancelled = true;
      stopEverything();
    };
  }, [active, room, visionToken, facing, fps, mode, stopEverything]);

  return { streaming, permissionDenied, previewStream, isSendingFrame };
}
