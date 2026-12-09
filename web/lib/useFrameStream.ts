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
  onError?: (message: string) => void;
}

const MAX_LONGEST_SIDE = 768;
const JPEG_QUALITY = 0.7;
const DIFF_SIZE = 32;
const DIFF_THRESHOLD = 4.5; // mean absolute luminance delta (0..255)
const HEARTBEAT_MS = 2400; // keep backend < 3s TTL alive when standing still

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
  onError,
}: FrameStreamOptions) {
  const [streaming, setStreaming] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);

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
    prevDiffRef.current = null;
    if (mountedRef.current) setStreaming(false);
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

    const getCam = async (exactRear: boolean) => {
      const facingConstraint: ConstrainDOMString =
        facing === "rear"
          ? exactRear
            ? { exact: "environment" }
            : { ideal: "environment" }
          : "user";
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
      try {
        return await getCam(facing === "rear");
      } catch (err) {
        if (
          facing === "rear" &&
          err instanceof Error &&
          (err.name === "OverconstrainedError" || err.name === "NotFoundError")
        ) {
          return getCam(false);
        }
        // Retry once after 300ms in case useGestures is still releasing a single shared webcam
        if (err instanceof Error && (err.name === "NotReadableError" || err.name === "AbortError")) {
          await new Promise((r) => window.setTimeout(r, 300));
          try {
            return await getCam(facing === "rear");
          } catch {
            return getCam(false);
          }
        }
        throw err;
      }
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
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = media;
        await video.play();
        videoRef.current = video;
        setStreaming(true);

        openSocket();

        const loop = () => {
          if (cancelled) return;
          const ws = wsRef.current;
          const targetFps = Math.max(0.25, Math.min(2, fps || 1));
          let nextDelayMs = Math.round(1000 / targetFps);

          if (
            ws &&
            ws.readyState === WebSocket.OPEN &&
            video.videoWidth > 0 &&
            video.videoHeight > 0
          ) {
            if (ws.bufferedAmount > 120_000) {
              // Adaptive backoff under slow upload
              nextDelayMs = Math.max(nextDelayMs * 2, 2000);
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
                let delta = 0;
                for (let i = 0; i < luma.length; i += 1) {
                  delta += Math.abs(luma[i] - prev[i]);
                }
                const mad = delta / luma.length;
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
                    if (blob && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                      wsRef.current.send(blob);
                      lastSentAtRef.current = performance.now();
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

        timerRef.current = window.setTimeout(loop, 150);
      } catch (err) {
        setPermissionDenied(true);
        setStreaming(false);
        const msg = err instanceof Error ? err.message : "Camera permission denied";
        onError?.(msg);
      }
    };

    void start();

    return () => {
      cancelled = true;
      stopEverything();
    };
  }, [active, room, visionToken, facing, fps, mode, onError, stopEverything]);

  return { streaming, permissionDenied };
}
