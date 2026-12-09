"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ConnectionState, Room } from "livekit-client";
import { getTodayState } from "./api";
import {
  INITIAL_STATE,
  baymaxReducer,
  deriveOrbVisualState,
  type RingingAlarmState,
} from "./baymaxReducer";
import {
  connectBaymaxRoomSession,
  publishFallbackVisionFrame,
  useBaymaxLocationAndTimers,
  useVisibilityAndHeadingSync,
} from "./baymaxRoom";
import { ALARM_AUTO_SNOOZE_MIN } from "./constants";
import { useAlarmAudio } from "./useAlarmAudio";
import { useAudioLevel } from "./useAudioLevel";
import { useDeviceHeading } from "./useDeviceHeading";
import { useEarcons } from "./useEarcons";
import { useFrameStream } from "./useFrameStream";
import { type DetectedGesture, useGestures } from "./useGestures";
import type { BaymaxTheme } from "./useTheme";

export { baymaxReducer, deriveOrbVisualState, INITIAL_STATE, type RingingAlarmState };

export interface UseBaymaxOptions {
  room?: string;
  pairCode?: string;
  onThemeChange?: (theme: BaymaxTheme) => void;
}

/** Primary BAYMAX orchestration hook bridging LiveKit audio/RPC, sensors, vision WS, and UI state. */
export function useBaymax({ room: initialRoom, pairCode, onThemeChange }: UseBaymaxOptions) {
  const [state, dispatch] = useReducer(baymaxReducer, INITIAL_STATE);
  const onThemeChangeRef = useRef(onThemeChange);
  useEffect(() => {
    onThemeChangeRef.current = onThemeChange;
  }, [onThemeChange]);

  const [roomName, setRoomName] = useState<string | null>(initialRoom ?? null);
  const [visionToken, setVisionToken] = useState<string | null>(null);
  const [gestureArmed, setGestureArmed] = useState(false);
  const [micTrack, setMicTrack] = useState<MediaStreamTrack | null>(null);
  const [agentTrack, setAgentTrack] = useState<MediaStreamTrack | null>(null);

  const roomRef = useRef<Room | null>(null);
  const agentAudioElRef = useRef<HTMLAudioElement | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const captionTimerRef = useRef<number | null>(null);
  const lastActivityRef = useRef<number>(0);
  const lastSentHeadingRef = useRef<{ deg: number | null; ts: number }>({ deg: null, ts: 0 });
  const usedPairRef = useRef(false);

  const { unlockAudio, trigger: triggerEarcon } = useEarcons();
  const {
    headingDeg,
    source: headingSource,
    requestPermission: requestHeadingPermission,
  } = useDeviceHeading(state.connection === "connected");

  const micLevel = useAudioLevel(micTrack, state.agentState === "listening");
  const agentLevel = useAudioLevel(agentTrack, state.agentState === "speaking");
  const audioLevel = state.agentState === "speaking" ? agentLevel : micLevel;

  const publishClientMessage = useCallback(async (type: string, data: Record<string, unknown>) => {
    const r = roomRef.current;
    if (!r || r.state !== ConnectionState.Connected) return;
    try {
      const payload = new TextEncoder().encode(JSON.stringify({ type, data }));
      await r.localParticipant.publishData(payload, { reliable: true, topic: "baymax.client" });
    } catch {
      // ignore transient data send error
    }
  }, []);

  const showCaption = useCallback((text: string, autoFadeMs = 3500) => {
    dispatch({ type: "CAPTION", caption: text });
    if (captionTimerRef.current !== null) window.clearTimeout(captionTimerRef.current);
    if (autoFadeMs > 0) {
      captionTimerRef.current = window.setTimeout(() => {
        dispatch({ type: "CAPTION", caption: "" });
      }, autoFadeMs);
    }
  }, []);

  const acquireWakeLock = useCallback(async () => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    try {
      wakeLockRef.current = await navigator.wakeLock.request("screen");
    } catch {
      // Wake lock optional on unsupported browsers
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    if (!wakeLockRef.current) return;
    try {
      await wakeLockRef.current.release();
    } catch {
      // ignore release failure
    }
    wakeLockRef.current = null;
  }, []);

  const refreshDock = useCallback(async (room?: string | null) => {
    try {
      const st = await getTodayState(room ?? undefined);
      dispatch({ type: "DOCK_DATA", data: st });
    } catch {
      // retry on next domain event
    }
  }, []);

  useVisibilityAndHeadingSync({
    connected: state.connection === "connected",
    guiding: state.guiding,
    headingDeg,
    headingSource,
    lastSentHeadingRef,
    dispatch,
    triggerEarcon,
    showCaption,
    acquireWakeLock,
    publishClientMessage,
  });

  useBaymaxLocationAndTimers({
    connected: state.connection === "connected",
    locationEnabled: state.locationEnabled,
    headingDeg,
    dispatch,
    triggerEarcon,
    showCaption,
    publishClientMessage,
  });

  const handleFrameError = useCallback(
    (msg: string) => {
      triggerEarcon("error");
      showCaption(
        msg.toLowerCase().includes("denied")
          ? "I can't see yet. Please allow the camera."
          : "Camera unavailable right now.",
        4500
      );
      dispatch({ type: "VISION_STREAM", on: false, facing: "rear", fps: 1 });
    },
    [showCaption, triggerEarcon]
  );

  const handleFallbackFrame = useCallback(
    (blob: Blob, meta: { mode: "wearable" | "handheld"; facing: "rear" | "front" }) =>
      publishFallbackVisionFrame(roomRef.current, blob, meta),
    []
  );

  const {
    streaming: frameStreaming,
    previewStream,
    isSendingFrame,
  } = useFrameStream({
    room: roomName,
    visionToken,
    active: state.connection === "connected" && state.visionStreaming,
    facing: state.facing,
    fps: state.fps,
    mode: "wearable",
    onFallbackFrame: handleFallbackFrame,
    onError: handleFrameError,
  });

  useAlarmAudio(Boolean(state.ringingAlarm), state.guiding);

  const disconnect = useCallback(
    async (resting = true) => {
      const r = roomRef.current;
      roomRef.current = null;
      if (r) {
        if (resting) {
          await r.localParticipant
            .publishData(
              new TextEncoder().encode(JSON.stringify({ type: "client.rest", data: {} })),
              {
                reliable: true,
                topic: "baymax.client",
              }
            )
            .catch(() => {});
        }
        await r.disconnect();
      }
      agentAudioElRef.current?.remove();
      agentAudioElRef.current = null;
      setMicTrack(null);
      setAgentTrack(null);
      await releaseWakeLock();
      dispatch({
        type: "DISCONNECTED",
        resting,
        caption: resting ? "Tap or wave to wake" : "Tap anywhere to start",
      });
    },
    [releaseWakeLock]
  );

  const connect = useCallback(async () => {
    if (state.connection === "connecting" || state.connection === "connected") return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      triggerEarcon("error");
      dispatch({ type: "ERROR", caption: "I need an internet connection." });
      return;
    }

    unlockAudio();
    void requestHeadingPermission();
    dispatch({ type: "CONNECT_START" });

    const requestedRoom =
      initialRoom && !usedPairRef.current ? initialRoom : (roomName ?? undefined);
    const activePairCode = !usedPairRef.current ? pairCode : undefined;
    usedPairRef.current = true;

    try {
      await connectBaymaxRoomSession({
        requestedRoom,
        pairCode: activePairCode,
        roomRef,
        setRoomName,
        setVisionToken,
        setGestureArmed,
        listenerDeps: {
          dispatch,
          triggerEarcon,
          showCaption,
          refreshDock,
          acquireWakeLock,
          releaseWakeLock,
          disconnect,
          onThemeChange: (t) => onThemeChangeRef.current?.(t),
          setMicTrack,
          setAgentTrack,
          agentAudioElRef,
          lastActivityRef,
        },
      });
    } catch {
      triggerEarcon("error");
      dispatch({ type: "ERROR", caption: "Something went wrong on my side. Please try again." });
    }
  }, [
    acquireWakeLock,
    disconnect,
    initialRoom,
    pairCode,
    refreshDock,
    releaseWakeLock,
    requestHeadingPermission,
    roomName,
    showCaption,
    state.connection,
    triggerEarcon,
    unlockAudio,
  ]);

  const interrupt = useCallback(async () => {
    if (!roomRef.current) return;
    if (agentAudioElRef.current) {
      agentAudioElRef.current.muted = true;
      window.setTimeout(() => {
        if (agentAudioElRef.current) agentAudioElRef.current.muted = false;
      }, 400);
    }
    await publishClientMessage("gesture.detected", { gesture: "palm_stop", confidence: 1.0 });
  }, [publishClientMessage]);

  const sendText = useCallback(async (text: string) => {
    const clean = text.trim();
    if (!clean || !roomRef.current) return;
    lastActivityRef.current = Date.now();
    await roomRef.current.localParticipant.sendText(clean, { topic: "lk.chat" });
  }, []);

  const snoozeActiveAlarm = useCallback(
    async (minutes = ALARM_AUTO_SNOOZE_MIN) => {
      const ringing = state.ringingAlarm;
      if (!ringing) return;
      dispatch({ type: "ALARM_RINGING", alarm: null });
      showCaption(`Snoozed ${minutes} minutes`, 3000);
      await publishClientMessage("alarm.action", { id: ringing.id, action: "snooze", minutes });
    },
    [publishClientMessage, showCaption, state.ringingAlarm]
  );

  const dismissActiveAlarm = useCallback(async () => {
    const ringing = state.ringingAlarm;
    if (!ringing) return;
    dispatch({ type: "ALARM_RINGING", alarm: null });
    showCaption("Alarm dismissed", 2500);
    await publishClientMessage("alarm.action", { id: ringing.id, action: "dismiss" });
  }, [publishClientMessage, showCaption, state.ringingAlarm]);

  const closePanel = useCallback(() => dispatch({ type: "SHOW_PANEL", panel: null }), []);
  const setDockOpen = useCallback((open: boolean) => dispatch({ type: "DOCK_OPEN", open }), []);

  const completeTaskFromDock = useCallback(
    (taskId: number) => {
      void publishClientMessage("task.action", { id: taskId, action: "complete" });
      showCaption("Completing task…", 2000);
    },
    [publishClientMessage, showCaption]
  );

  const openPendingSite = useCallback(() => {
    const pending = state.webPending;
    if (!pending) return;
    dispatch({ type: "WEB_PENDING", pending: null });
    window.open(pending.url, "_blank", "noopener,noreferrer");
    showCaption(`Opened ${pending.label}`, 3500);
    void publishClientMessage("web.opened", { site: pending.site });
  }, [publishClientMessage, showCaption, state.webPending]);

  const cancelPendingSite = useCallback(() => dispatch({ type: "WEB_PENDING", pending: null }), []);

  const sendMediaAction = useCallback(
    (action: {
      action: "pause" | "resume" | "next" | "volume_up" | "volume_down" | "close";
      id?: string;
      title?: string;
    }) => {
      if (action.action === "close") dispatch({ type: "MEDIA_STATE", media: null });
      void publishClientMessage("media.action", action);
    },
    [publishClientMessage]
  );

  const fallbackOpenVideoOnYouTube = useCallback(
    (videoId: string, title: string) => {
      dispatch({ type: "MEDIA_STATE", media: null });
      dispatch({
        type: "WEB_PENDING",
        pending: {
          site: "youtube",
          label: `${title} on YouTube`,
          url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
          expires_at: Math.floor(Date.now() / 1000) + 20,
        },
      });
      showCaption("This video can't be embedded — tap anywhere to open on YouTube.", 5000);
    },
    [showCaption]
  );

  const onGesture = useCallback(
    (gesture: DetectedGesture, confidence: number) => {
      if (gesture === "wave" && state.connection === "resting") {
        void connect();
        return;
      }
      if (state.connection !== "connected") return;
      if (state.ringingAlarm) {
        if (gesture === "palm_stop") void snoozeActiveAlarm(ALARM_AUTO_SNOOZE_MIN);
        else if (gesture === "thumbs_up") void dismissActiveAlarm();
        return;
      }
      if (gesture === "palm_stop") void interrupt();
      else if (gesture === "thumbs_up")
        void publishClientMessage("gesture.detected", { gesture, confidence });
    },
    [
      connect,
      dismissActiveAlarm,
      interrupt,
      publishClientMessage,
      snoozeActiveAlarm,
      state.connection,
      state.ringingAlarm,
    ]
  );

  useGestures({
    armed: gestureArmed && (state.connection === "connected" || state.connection === "resting"),
    suspended: state.visionStreaming || frameStreaming,
    resting: state.connection === "resting",
    onGesture,
  });

  const orbState = useMemo(() => deriveOrbVisualState(state), [state]);

  return {
    orbState,
    connection: state.connection,
    overlays: state.overlays,
    caption: state.caption,
    audioLevel,
    micLevel,
    agentLevel,
    guiding: state.guiding,
    visionStreaming: state.visionStreaming || frameStreaming,
    facing: state.facing,
    cameraStream: previewStream,
    isSendingFrame,
    latestHazards: state.latestHazards,
    locationEnabled: state.locationEnabled,
    blackScreen: state.blackScreen,
    activePanel: state.activePanel,
    ringingAlarm: state.ringingAlarm,
    dockOpen: state.dockOpen,
    dockData: state.dockData,
    webPending: state.webPending,
    mediaState: state.mediaState,
    tabHidden: state.tabHidden,
    roomName,
    connect,
    disconnect,
    interrupt,
    sendText,
    snoozeActiveAlarm,
    dismissActiveAlarm,
    closePanel,
    setDockOpen,
    completeTaskFromDock,
    openPendingSite,
    cancelPendingSite,
    sendMediaAction,
    fallbackOpenVideoOnYouTube,
    showCaption,
    toggleBlackScreen: (value?: boolean) => dispatch({ type: "TOGGLE_BLACK_SCREEN", value }),
  };
}
