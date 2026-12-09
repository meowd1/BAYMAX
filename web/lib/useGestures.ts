"use client";

import { useEffect, useRef } from "react";

export type DetectedGesture = "palm_stop" | "thumbs_up" | "wave";

export interface UseGesturesOptions {
  armed: boolean;
  suspended: boolean;
  resting: boolean;
  onGesture: (gesture: DetectedGesture, confidence: number) => void;
}

const HOLD_PALM_MS = 400;
const HOLD_THUMBS_MS = 600;
const COOLDOWN_MS = 1500;
const LOOP_INTERVAL_MS = 100;

interface GestureResultLike {
  gestures?: Array<Array<{ categoryName: string; score: number }>>;
  landmarks?: Array<Array<{ x: number; y: number }>>;
}

interface RecognizerLike {
  recognizeForVideo: (video: HTMLVideoElement, timestampMs: number) => GestureResultLike;
  close?: () => void;
}

/** Count horizontal direction reversals across wrist samples for wave detection. */
export function countWaveReversals(history: ReadonlyArray<{ t: number; x: number }>): number {
  let reversals = 0;
  let prevDir = 0;
  for (let i = 1; i < history.length; i += 1) {
    const cur = history[i];
    const prev = history[i - 1];
    if (!cur || !prev) continue;
    const dx = cur.x - prev.x;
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

let filterRefCount = 0;
let restoreConsoleError: (() => void) | null = null;

/* eslint-disable no-console */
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
    if (filterRefCount === 0 && restoreConsoleError) restoreConsoleError();
  };
}
/* eslint-enable no-console */

async function createGestureRecognizer(): Promise<RecognizerLike> {
  const { FilesetResolver, GestureRecognizer } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks("/mediapipe");
  return GestureRecognizer.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: "/models/gesture_recognizer.task", delegate: "GPU" },
    runningMode: "VIDEO",
    numHands: 1,
  }).catch(() =>
    GestureRecognizer.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: "/models/gesture_recognizer.task", delegate: "CPU" },
      runningMode: "VIDEO",
      numHands: 1,
    })
  );
}

interface GestureTrackerState {
  holdName: string | null;
  holdStart: number;
  lastFired: number;
  wristHistory: Array<{ t: number; x: number }>;
}

function pruneWristHistory(history: Array<{ t: number; x: number }>, now: number): void {
  while (history.length > 0 && now - (history[0]?.t ?? now) > 1500) {
    history.shift();
  }
}

function trackWaveGesture(
  state: GestureTrackerState,
  now: number,
  top: { categoryName: string; score: number } | undefined,
  wrist: { x: number; y: number } | undefined,
  resting: boolean
): boolean {
  if (top?.categoryName !== "Open_Palm" || !wrist) {
    state.wristHistory.length = 0;
    return false;
  }
  state.wristHistory.push({ t: now, x: wrist.x });
  pruneWristHistory(state.wristHistory, now);
  const ready = resting && state.wristHistory.length >= 6;
  if (!ready || countWaveReversals(state.wristHistory) < 3) {
    return false;
  }
  state.lastFired = now;
  state.holdName = null;
  state.wristHistory.length = 0;
  return true;
}

function isHoldCandidate(name: string | undefined): name is "Open_Palm" | "Thumb_Up" {
  return name === "Open_Palm" || name === "Thumb_Up";
}

function updateHoldGesture(
  state: GestureTrackerState,
  now: number,
  top: { categoryName: string; score: number } | undefined,
  resting: boolean,
  emit: (gesture: DetectedGesture, confidence: number) => void
): void {
  if (!top || !isHoldCandidate(top.categoryName)) {
    state.holdName = null;
    return;
  }
  if (state.holdName !== top.categoryName) {
    state.holdName = top.categoryName;
    state.holdStart = now;
    return;
  }
  const triggered = shouldTriggerHoldGesture(top.categoryName, resting, now - state.holdStart);
  if (triggered) {
    state.lastFired = now;
    state.holdName = null;
    emit(triggered, top.score);
  }
}

function evaluateGestureResult(
  state: GestureTrackerState,
  now: number,
  res: GestureResultLike | null,
  resting: boolean,
  emit: (gesture: DetectedGesture, confidence: number) => void
): void {
  const top = res?.gestures?.[0]?.[0];
  const wrist = res?.landmarks?.[0]?.[0];
  if (top && trackWaveGesture(state, now, top, wrist, resting)) {
    emit("wave", top.score);
    return;
  }
  updateHoldGesture(state, now, top, resting, emit);
}

/** Lazy-loads MediaPipe GestureRecognizer when armed and vision stream is off. */
export function useGestures({ armed, suspended, resting, onGesture }: UseGesturesOptions) {
  const onGestureRef = useRef(onGesture);
  useEffect(() => {
    onGestureRef.current = onGesture;
  }, [onGesture]);

  useEffect(() => {
    if (!armed || suspended || typeof window === "undefined") return;

    const releaseFilter = acquireTfliteConsoleFilter();
    let cancelled = false;
    let stream: MediaStream | null = null;
    let video: HTMLVideoElement | null = null;
    let timer: number | null = null;
    let recognizer: RecognizerLike | null = null;
    let lastTimestampMs = 0;
    const tracker: GestureTrackerState = {
      holdName: null,
      holdStart: 0,
      lastFired: 0,
      wristHistory: [],
    };

    const tick = () => {
      if (cancelled || !video || !recognizer) return;
      const now = performance.now();
      const videoReady =
        video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && !video.paused;
      if (videoReady && now - tracker.lastFired >= COOLDOWN_MS) {
        const tsMs = Math.max(lastTimestampMs + 1, Math.floor(now));
        lastTimestampMs = tsMs;
        try {
          evaluateGestureResult(
            tracker,
            now,
            recognizer.recognizeForVideo(video, tsMs),
            resting,
            onGestureRef.current
          );
        } catch {
          evaluateGestureResult(tracker, now, null, resting, onGestureRef.current);
        }
      }
      timer = window.setTimeout(tick, LOOP_INTERVAL_MS);
    };

    const start = async () => {
      try {
        recognizer = await createGestureRecognizer();
        if (cancelled) {
          recognizer.close?.();
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user", width: { ideal: 320 }, height: { ideal: 240 } },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          recognizer.close?.();
          return;
        }
        video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        await video.play();
        timer = window.setTimeout(tick, LOOP_INTERVAL_MS);
      } catch {
        // Optional gesture assets or front camera unavailable; keep voice + tap working
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      if (video) video.srcObject = null;
      try {
        recognizer?.close?.();
      } catch {
        // ignore close error
      }
      releaseFilter();
    };
  }, [armed, resting, suspended]);
}
