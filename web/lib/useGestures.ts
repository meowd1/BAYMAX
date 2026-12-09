"use client";

import { useEffect, useRef } from "react";

export type DetectedGesture = "palm_stop" | "thumbs_up" | "wave";

export interface UseGesturesOptions {
  armed: boolean;
  suspended: boolean; // true whenever useFrameStream is active (camera arbitration)
  resting: boolean;
  onGesture: (gesture: DetectedGesture, confidence: number) => void;
}

const HOLD_PALM_MS = 400;
const HOLD_THUMBS_MS = 600;
const COOLDOWN_MS = 1500;
const LOOP_INTERVAL_MS = 100; // ~10 fps

/** Count horizontal direction reversals across wrist samples for wave detection. */
export function countWaveReversals(history: ReadonlyArray<{ t: number; x: number }>): number {
  let reversals = 0;
  let prevDir = 0;
  for (let i = 1; i < history.length; i += 1) {
    const dx = history[i].x - history[i - 1].x;
    if (Math.abs(dx) < 0.025) continue;
    const dir = dx > 0 ? 1 : -1;
    if (prevDir !== 0 && dir !== prevDir) reversals += 1;
    prevDir = dir;
  }
  return reversals;
}

/** Return detected hold gesture once MediaPipe hold duration threshold is met. */
export function shouldTriggerHoldGesture(
  categoryName: string,
  resting: boolean,
  elapsedMs: number
): DetectedGesture | null {
  if (resting) return null;
  if (categoryName === "Open_Palm" && elapsedMs >= HOLD_PALM_MS) return "palm_stop";
  if (categoryName === "Thumb_Up" && elapsedMs >= HOLD_THUMBS_MS) return "thumbs_up";
  return null;
}

function isBenignTfliteLog(firstArg: unknown): boolean {
  if (typeof firstArg !== "string") return false;
  return (
    firstArg.startsWith("INFO: Created TensorFlow Lite") ||
    firstArg.includes("OpenGL error checking is disabled") ||
    /^[IW]\d{4}\s/.test(firstArg)
  );
}

/**
 * Emscripten captures `var err = console.error.bind(console)` when MediaPipe WASM loads.
 * Install a reference-counted filter before WASM initialization so benign TFLite INFO/W logs
 * route to `console.info` instead of triggering Next.js DevTools' error overlay.
 */
let filterRefCount = 0;
let restoreConsoleError: (() => void) | null = null;

function acquireTfliteConsoleFilter(): () => void {
  if (typeof window === "undefined") return () => {};
  filterRefCount += 1;
  if (filterRefCount === 1) {
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      if (isBenignTfliteLog(args[0])) {
        console.info(...args);
        return;
      }
      origError.apply(console, args);
    };
    restoreConsoleError = () => {
      console.error = origError;
      restoreConsoleError = null;
    };
  }
  return () => {
    filterRefCount = Math.max(0, filterRefCount - 1);
    if (filterRefCount === 0 && restoreConsoleError) {
      restoreConsoleError();
    }
  };
}

/**
 * Lazy-loads MediaPipe GestureRecognizer only when gesture mode is armed and vision stream is off.
 * Uses self-hosted WASM + model under /mediapipe/ and /models/gesture_recognizer.task when present.
 */
export function useGestures({ armed, suspended, resting, onGesture }: UseGesturesOptions) {
  const onGestureRef = useRef(onGesture);

  useEffect(() => {
    onGestureRef.current = onGesture;
  }, [onGesture]);

  useEffect(() => {
    if (!armed || suspended || typeof window === "undefined") {
      return;
    }

    const releaseFilter = acquireTfliteConsoleFilter();
    let cancelled = false;
    let stream: MediaStream | null = null;
    let video: HTMLVideoElement | null = null;
    let timer: number | null = null;
    let recognizer: {
      recognizeForVideo: (
        video: HTMLVideoElement,
        timestampMs: number
      ) => {
        gestures?: Array<Array<{ categoryName: string; score: number }>>;
        landmarks?: Array<Array<{ x: number; y: number }>>;
      };
      close?: () => void;
    } | null = null;

    let holdName: string | null = null;
    let holdStart = 0;
    let lastFired = 0;
    let lastTimestampMs = 0;
    const wristHistory: Array<{ t: number; x: number }> = [];

    const start = async () => {
      try {
        const visionMod = await import("@mediapipe/tasks-vision");
        if (cancelled) return;
        const { FilesetResolver, GestureRecognizer } = visionMod;
        const fileset = await FilesetResolver.forVisionTasks("/mediapipe");
        recognizer = await GestureRecognizer.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: "/models/gesture_recognizer.task",
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numHands: 1,
        }).catch(async () =>
          GestureRecognizer.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath: "/models/gesture_recognizer.task",
              delegate: "CPU",
            },
            runningMode: "VIDEO",
            numHands: 1,
          })
        );
        if (cancelled) {
          recognizer.close?.();
          return;
        }

        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user", width: { ideal: 320 }, height: { ideal: 240 } },
        });
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          recognizer.close?.();
          return;
        }

        video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        await video.play();

        const tick = () => {
          if (cancelled || !video || !recognizer) return;
          const now = performance.now();
          if (
            video.readyState >= 2 &&
            video.videoWidth > 0 &&
            video.videoHeight > 0 &&
            !video.paused &&
            now - lastFired >= COOLDOWN_MS
          ) {
            const tsMs = Math.max(lastTimestampMs + 1, Math.floor(now));
            lastTimestampMs = tsMs;
            let res: ReturnType<NonNullable<typeof recognizer>["recognizeForVideo"]> | null = null;
            try {
              res = recognizer.recognizeForVideo(video, tsMs);
            } catch {
              res = null;
            }
            const top = res?.gestures?.[0]?.[0];
            const wrist = res?.landmarks?.[0]?.[0];

            if (top && top.categoryName === "Open_Palm" && wrist) {
              wristHistory.push({ t: now, x: wrist.x });
              while (wristHistory.length > 0 && now - wristHistory[0].t > 1500) {
                wristHistory.shift();
              }
              if (resting && wristHistory.length >= 6) {
                const reversals = countWaveReversals(wristHistory);
                if (reversals >= 3) {
                  lastFired = now;
                  holdName = null;
                  wristHistory.length = 0;
                  onGestureRef.current("wave", top.score);
                }
              }
            } else {
              wristHistory.length = 0;
            }

            if (top && (top.categoryName === "Open_Palm" || top.categoryName === "Thumb_Up")) {
              if (holdName !== top.categoryName) {
                holdName = top.categoryName;
                holdStart = now;
              } else {
                const triggered = shouldTriggerHoldGesture(
                  top.categoryName,
                  resting,
                  now - holdStart
                );
                if (triggered) {
                  lastFired = now;
                  holdName = null;
                  onGestureRef.current(triggered, top.score);
                }
              }
            } else {
              holdName = null;
            }
          }
          timer = window.setTimeout(tick, LOOP_INTERVAL_MS);
        };
        timer = window.setTimeout(tick, LOOP_INTERVAL_MS);
      } catch {
        // Optional gesture assets or front camera unavailable; keep voice + tap working cleanly
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
      }
      if (video) video.srcObject = null;
      recognizer?.close?.();
      releaseFilter();
    };
  }, [armed, suspended, resting]);
}
