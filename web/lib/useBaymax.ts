"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  ConnectionState,
  Participant,
  RemoteParticipant,
  RemoteTrack,
  Room,
  RoomEvent,
  Track,
  type RpcInvocationData,
} from "livekit-client";
import { createPhoneToken, getTodayState } from "./api";
import type {
  AgentState,
  GuideAlert,
  HazardItem,
  LocationFixPayload,
  LocationSetRpcPayload,
  MediaStatePayload,
  OrbOverlay,
  OrbVisualState,
  PanelShowPayload,
  ProtocolEnvelope,
  TodayStateResponse,
  UiPulseRpcPayload,
  VisionStreamRpcPayload,
  WebPendingPayload,
} from "./protocol";
import { useAlarmAudio } from "./useAlarmAudio";
import { useAudioLevel } from "./useAudioLevel";
import { useDeviceHeading } from "./useDeviceHeading";
import { useEarcons } from "./useEarcons";
import { useFrameStream } from "./useFrameStream";
import { type DetectedGesture, useGestures } from "./useGestures";
import { useLocation } from "./useLocation";
import type { BaymaxTheme } from "./useTheme";

export interface RingingAlarmState {
  id: number;
  label: string;
  time_of_day: string;
}

interface BaymaxReducerState {
  connection: "disconnected" | "connecting" | "connected" | "resting" | "error";
  agentState: AgentState;
  caption: string;
  overlays: OrbOverlay[];
  guiding: boolean;
  visionStreaming: boolean;
  locationEnabled: boolean;
  facing: "rear" | "front";
  fps: number;
  blackScreen: boolean;
  errorMessage: string | null;
  activePanel: PanelShowPayload | null;
  ringingAlarm: RingingAlarmState | null;
  latestHazards: HazardItem[];
  dockOpen: boolean;
  dockData: TodayStateResponse | null;
  webPending: WebPendingPayload | null;
  mediaState: MediaStatePayload | null;
  tabHidden: boolean;
}

type Action =
  | { type: "CONNECT_START" }
  | { type: "CONNECTED" }
  | { type: "DISCONNECTED"; caption: string; resting?: boolean }
  | { type: "ERROR"; caption: string }
  | { type: "AGENT_STATE"; state: AgentState }
  | { type: "CAPTION"; caption: string }
  | { type: "VISION_STREAM"; on: boolean; facing: "rear" | "front"; fps: number }
  | { type: "GUIDE_STATE"; active: boolean }
  | { type: "LOCATION_STATE"; enabled: boolean }
  | { type: "ADD_OVERLAY"; overlay: OrbOverlay }
  | { type: "CLEAR_MEMORY_PENDING" }
  | { type: "PRUNE_OVERLAYS"; now: number }
  | { type: "TOGGLE_BLACK_SCREEN"; value?: boolean }
  | { type: "SHOW_PANEL"; panel: PanelShowPayload | null }
  | { type: "ALARM_RINGING"; alarm: RingingAlarmState | null }
  | { type: "HAZARDS"; hazards: HazardItem[] }
  | { type: "DOCK_OPEN"; open: boolean | "toggle" }
  | { type: "DOCK_DATA"; data: TodayStateResponse | null }
  | { type: "WEB_PENDING"; pending: WebPendingPayload | null }
  | { type: "MEDIA_STATE"; media: MediaStatePayload | null }
  | { type: "TAB_HIDDEN"; hidden: boolean };

export const INITIAL_STATE: BaymaxReducerState = {
  connection: "disconnected",
  agentState: "disconnected",
  caption: "Tap anywhere to start",
  overlays: [],
  guiding: false,
  visionStreaming: false,
  locationEnabled: false,
  facing: "rear",
  fps: 1,
  blackScreen: false,
  errorMessage: null,
  activePanel: null,
  ringingAlarm: null,
  latestHazards: [],
  dockOpen: false,
  dockData: null,
  webPending: null,
  mediaState: null,
  tabHidden: false,
};

export function baymaxReducer(state: BaymaxReducerState, action: Action): BaymaxReducerState {
  switch (action.type) {
    case "CONNECT_START":
      return {
        ...state,
        connection: "connecting",
        agentState: "connecting",
        caption: "Waking up…",
        errorMessage: null,
      };
    case "CONNECTED":
      return {
        ...state,
        connection: "connected",
        agentState: "initializing",
        caption: "",
        errorMessage: null,
      };
    case "DISCONNECTED":
      return {
        ...state,
        connection: action.resting ? "resting" : "disconnected",
        agentState: action.resting ? "resting" : "disconnected",
        caption: action.caption,
        guiding: false,
        visionStreaming: false,
        locationEnabled: false,
        blackScreen: false,
      };
    case "ERROR":
      return {
        ...state,
        connection: "error",
        agentState: "error",
        caption: action.caption,
        errorMessage: action.caption,
        visionStreaming: false,
        guiding: false,
        locationEnabled: false,
      };
    case "AGENT_STATE":
      return { ...state, agentState: action.state };
    case "CAPTION":
      return { ...state, caption: action.caption.slice(0, 110) };
    case "VISION_STREAM":
      return {
        ...state,
        visionStreaming: action.on,
        facing: action.facing,
        fps: action.fps,
      };
    case "GUIDE_STATE":
      return {
        ...state,
        guiding: action.active,
        visionStreaming: action.active ? true : state.visionStreaming,
      };
    case "LOCATION_STATE":
      return {
        ...state,
        locationEnabled: action.enabled,
      };
    case "ADD_OVERLAY":
      return {
        ...state,
        overlays: [...state.overlays.filter((o) => o.kind !== action.overlay.kind), action.overlay],
      };
    case "CLEAR_MEMORY_PENDING":
      return {
        ...state,
        overlays: state.overlays.filter((o) => o.kind !== "memory_pending"),
      };
    case "PRUNE_OVERLAYS":
      return {
        ...state,
        overlays: state.overlays.filter((o) => !("until" in o) || o.until > action.now),
        webPending:
          state.webPending && state.webPending.expires_at * 1000 <= action.now
            ? null
            : state.webPending,
      };
    case "TOGGLE_BLACK_SCREEN":
      return {
        ...state,
        blackScreen: action.value !== undefined ? action.value : !state.blackScreen,
      };
    case "SHOW_PANEL":
      return {
        ...state,
        activePanel: action.panel && action.panel.panel !== "none" ? action.panel : null,
      };
    case "ALARM_RINGING":
      return {
        ...state,
        ringingAlarm: action.alarm,
      };
    case "HAZARDS":
      return {
        ...state,
        latestHazards: action.hazards,
      };
    case "DOCK_OPEN":
      return {
        ...state,
        dockOpen: action.open === "toggle" ? !state.dockOpen : action.open,
      };
    case "DOCK_DATA":
      return {
        ...state,
        dockData: action.data,
      };
    case "WEB_PENDING":
      return {
        ...state,
        webPending: action.pending,
      };
    case "MEDIA_STATE":
      return {
        ...state,
        mediaState: action.media && action.media.status !== "closed" ? action.media : null,
      };
    case "TAB_HIDDEN":
      return {
        ...state,
        tabHidden: action.hidden,
      };
  }
}

export function deriveOrbVisualState(st: BaymaxReducerState): OrbVisualState {
  if (st.connection === "error") return "error";
  if (st.connection === "resting") return "resting";
  if (st.connection === "disconnected") return "disconnected";
  if (st.connection === "connecting") return "connecting";
  if (st.agentState === "initializing" || st.agentState === "disconnected") return "connecting";
  if (st.agentState === "resting") return "resting";
  return st.agentState;
}

export interface UseBaymaxOptions {
  room?: string;
  pairCode?: string;
  onThemeChange?: (theme: BaymaxTheme) => void;
}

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

  // Screen Wake Lock while connected / guiding
  const acquireWakeLock = useCallback(async () => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    try {
      wakeLockRef.current = await navigator.wakeLock.request("screen");
    } catch {
      // Wake lock optional (battery saver / unsupported browser)
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // ignore
      }
      wakeLockRef.current = null;
    }
  }, []);

  const refreshDock = useCallback(async (room?: string | null) => {
    try {
      const st = await getTodayState(room ?? undefined);
      dispatch({ type: "DOCK_DATA", data: st });
    } catch {
      // retry on next domain event
    }
  }, []);

  // Foreground limit & Wake Lock recovery on Android Chrome visibilitychange
  useEffect(() => {
    const onVis = () => {
      dispatch({ type: "TAB_HIDDEN", hidden: document.visibilityState !== "visible" });
      if (document.visibilityState === "visible") {
        if (state.connection === "connected") {
          void acquireWakeLock();
        }
        return;
      }
      // Tab hidden / screen turned off while guiding
      if (state.connection === "connected" && state.guiding) {
        triggerEarcon("alert_stop");
        dispatch({ type: "GUIDE_STATE", active: false });
        dispatch({ type: "VISION_STREAM", on: false, facing: "rear", fps: 1 });
        showCaption(
          "I can't see while the screen is off. Please bring me back to the front.",
          6000
        );
        void publishClientMessage("device.visibility", { hidden: true });
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [
    acquireWakeLock,
    publishClientMessage,
    showCaption,
    state.connection,
    state.guiding,
    triggerEarcon,
  ]);

  // Forward smoothed device heading to agent when changed >= 5 deg (or every 3s)
  useEffect(() => {
    if (state.connection !== "connected" || headingDeg === null) return;
    const now = Date.now();
    const prev = lastSentHeadingRef.current;
    const delta = prev.deg === null ? 999 : Math.abs(((headingDeg - prev.deg + 540) % 360) - 180);
    if (delta >= 5 || now - prev.ts >= 3000) {
      lastSentHeadingRef.current = { deg: headingDeg, ts: now };
      void publishClientMessage("device.heading", {
        heading_deg: headingDeg,
        source: headingSource,
      });
    }
  }, [headingDeg, headingSource, publishClientMessage, state.connection]);

  // Consent-gated GPS watcher
  const handleLocationFix = useCallback(
    (fix: LocationFixPayload) => {
      void publishClientMessage("location.fix", {
        lat: fix.lat,
        lon: fix.lon,
        accuracy_m: fix.accuracy_m,
        speed: fix.speed,
        heading: fix.heading ?? headingDeg,
        ts: fix.ts,
      });
    },
    [headingDeg, publishClientMessage]
  );

  const handleLocationError = useCallback(
    (code: "denied" | "unavailable", message: string) => {
      triggerEarcon("error");
      if (code === "denied") {
        showCaption("Location permission was denied. Keeping location off.", 4500);
        dispatch({ type: "LOCATION_STATE", enabled: false });
        void publishClientMessage("location.consent", { enabled: false, via: "ui" });
      } else {
        showCaption(message, 4000);
      }
    },
    [publishClientMessage, showCaption, triggerEarcon]
  );

  useLocation({
    enabled: state.connection === "connected" && state.locationEnabled,
    onFix: handleLocationFix,
    onError: handleLocationError,
  });

  // Prune expired transient overlays
  useEffect(() => {
    const id = window.setInterval(() => {
      dispatch({ type: "PRUNE_OVERLAYS", now: Date.now() });
    }, 500);
    return () => window.clearInterval(id);
  }, []);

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
    async (blob: Blob, meta: { mode: "wearable" | "handheld"; facing: "rear" | "front" }) => {
      const r = roomRef.current;
      if (!r || r.state !== ConnectionState.Connected) return;
      try {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 1) {
          binary += String.fromCharCode(bytes[i]);
        }
        const b64 = btoa(binary);
        const chunkSize = 10_000;
        const total = Math.max(1, Math.ceil(b64.length / chunkSize));
        const frameId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const enc = new TextEncoder();
        for (let idx = 0; idx < total; idx += 1) {
          const part = b64.slice(idx * chunkSize, (idx + 1) * chunkSize);
          const payload = enc.encode(
            JSON.stringify({
              id: frameId,
              idx,
              total,
              mode: meta.mode,
              facing: meta.facing,
              data: part,
            })
          );
          await r.localParticipant.publishData(payload, { reliable: true, topic: "baymax.vision" });
        }
      } catch {
        // ignore transient data channel fallback failure
      }
    },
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
          try {
            const payload = new TextEncoder().encode(
              JSON.stringify({ type: "client.rest", data: {} })
            );
            await r.localParticipant.publishData(payload, {
              reliable: true,
              topic: "baymax.client",
            });
          } catch {
            // ignore
          }
        }
        await r.disconnect();
      }
      if (agentAudioElRef.current) {
        agentAudioElRef.current.remove();
        agentAudioElRef.current = null;
      }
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

    // AudioContext & optional iOS heading permission must trigger inside the first tap gesture
    unlockAudio();
    void requestHeadingPermission();
    dispatch({ type: "CONNECT_START" });

    try {
      const tokenRes = await createPhoneToken({
        room: initialRoom && !usedPairRef.current ? initialRoom : (roomName ?? undefined),
        pairCode: !usedPairRef.current ? pairCode : undefined,
      });
      usedPairRef.current = true;
      setRoomName(tokenRes.room);
      setVisionToken(tokenRes.visionToken);

      const room = new Room({
        adaptiveStream: false,
        dynacast: false,
      });
      roomRef.current = room;

      room.on(RoomEvent.ConnectionStateChanged, (connState: ConnectionState) => {
        if (connState === ConnectionState.Disconnected) {
          setMicTrack(null);
          setAgentTrack(null);
          void releaseWakeLock();
          dispatch({
            type: "DISCONNECTED",
            caption: "I lost the connection. Tap me and I'll be right back.",
          });
        }
      });

      room.on(RoomEvent.ParticipantAttributesChanged, (changed, participant: Participant) => {
        if (participant instanceof RemoteParticipant && participant.identity.startsWith("agent-")) {
          const rawState = changed["lk.agent.state"] || participant.attributes["lk.agent.state"];
          if (rawState) {
            const mapped: AgentState =
              rawState === "listening" ||
              rawState === "thinking" ||
              rawState === "speaking" ||
              rawState === "initializing" ||
              rawState === "idle"
                ? rawState
                : "idle";
            dispatch({ type: "AGENT_STATE", state: mapped });
            lastActivityRef.current = Date.now();
            if (mapped === "listening") triggerEarcon("listening");
          }
        }
      });

      room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
        if (track.kind === Track.Kind.Audio) {
          const el = track.attach();
          el.style.display = "none";
          document.body.appendChild(el);
          agentAudioElRef.current = el;
          setAgentTrack(track.mediaStreamTrack);
        }
      });

      room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
        if (track.kind === Track.Kind.Audio) {
          track.detach();
          setAgentTrack(null);
        }
      });

      room.on(RoomEvent.DataReceived, (payload: Uint8Array, _p, _kind, topic?: string) => {
        if (topic !== "baymax.events") return;
        try {
          const env = JSON.parse(new TextDecoder().decode(payload)) as ProtocolEnvelope;
          lastActivityRef.current = Date.now();
          if (env.type === "state.changed") {
            const st = String(env.data.state || "idle") as AgentState;
            dispatch({ type: "AGENT_STATE", state: st });
          } else if (env.type === "transcript.agent") {
            showCaption(String(env.data.text || ""), 4500);
          } else if (env.type === "water.updated") {
            dispatch({
              type: "ADD_OVERLAY",
              overlay: {
                kind: "water",
                totalMl: Number(env.data.total_ml || 0),
                goalMl: Number(env.data.goal_ml || 2000),
                until: Date.now() + 3300,
              },
            });
            void refreshDock(tokenRes.room);
          } else if (env.type === "reminder.due") {
            triggerEarcon("alert_caution");
            dispatch({
              type: "ADD_OVERLAY",
              overlay: {
                kind: "reminder",
                title: String(env.data.title || "Reminder"),
                until: Date.now() + 4000,
              },
            });
            void refreshDock(tokenRes.room);
          } else if (env.type === "reminder.created" || env.type === "reminder.updated") {
            void refreshDock(tokenRes.room);
          } else if (env.type === "memory.proposed") {
            dispatch({ type: "ADD_OVERLAY", overlay: { kind: "memory_pending" } });
          } else if (env.type === "memory.saved" || env.type === "memory.deleted") {
            dispatch({ type: "CLEAR_MEMORY_PENDING" });
          } else if (env.type === "safety.flag") {
            dispatch({
              type: "ADD_OVERLAY",
              overlay: { kind: "safety", until: Date.now() + 15_000 },
            });
          } else if (env.type === "guide.state") {
            const active = Boolean(env.data.active);
            dispatch({ type: "GUIDE_STATE", active });
            if (active) {
              dispatch({ type: "WEB_PENDING", pending: null });
            }
            triggerEarcon(active ? "guiding_on" : "guiding_off");
          } else if (env.type === "guide.alert") {
            const alert = env.data as unknown as GuideAlert;
            triggerEarcon(alert.urgency === "stop" ? "alert_stop" : "alert_caution");
            dispatch({
              type: "ADD_OVERLAY",
              overlay: { kind: "alert", urgency: alert.urgency, until: Date.now() + 2600 },
            });
            showCaption(alert.text, 3000);
          } else if (env.type === "location.state") {
            dispatch({ type: "LOCATION_STATE", enabled: Boolean(env.data.enabled) });
          } else if (env.type === "vision.analysis") {
            showCaption(String(env.data.summary || ""), 5000);
            const rawRes = env.data.result as { items?: HazardItem[] } | undefined;
            if (rawRes && Array.isArray(rawRes.items)) {
              dispatch({ type: "HAZARDS", hazards: rawRes.items });
            }
          } else if (env.type === "panel.show") {
            const p = env.data as unknown as PanelShowPayload;
            dispatch({ type: "SHOW_PANEL", panel: p });
          } else if (env.type === "ui.theme") {
            const t = env.data.theme === "light" ? "light" : "night";
            onThemeChangeRef.current?.(t);
          } else if (env.type === "ui.dock") {
            const st = String(env.data.state || "open");
            dispatch({
              type: "DOCK_OPEN",
              open: st === "closed" ? false : st === "toggle" ? "toggle" : true,
            });
          } else if (env.type === "schedule.updated" || env.type === "task.updated") {
            void refreshDock(tokenRes.room);
          } else if (env.type === "web.pending") {
            const pending = env.data as unknown as WebPendingPayload;
            dispatch({ type: "WEB_PENDING", pending });
          } else if (env.type === "media.state") {
            const media = env.data as unknown as MediaStatePayload;
            dispatch({ type: "MEDIA_STATE", media });
          } else if (env.type === "alarm.created") {
            showCaption("Alarm set · Keep BAYMAX open & plugged in to ring.", 4500);
            void refreshDock(tokenRes.room);
          } else if (env.type === "alarm.ringing") {
            void acquireWakeLock();
            const label = String(env.data.label || "Alarm");
            const tod = String(env.data.time_of_day || "");
            dispatch({
              type: "ALARM_RINGING",
              alarm: { id: Number(env.data.id || 0), label, time_of_day: tod },
            });
            showCaption(`Alarm: ${label} · Tap to snooze 5m, hold to stop`, 8000);
            void refreshDock(tokenRes.room);
          } else if (
            env.type === "alarm.snoozed" ||
            env.type === "alarm.dismissed" ||
            env.type === "alarm.cancelled"
          ) {
            dispatch({ type: "ALARM_RINGING", alarm: null });
            void refreshDock(tokenRes.room);
          } else if (env.type === "error") {
            triggerEarcon("error");
            showCaption(String(env.data.message || "Something went wrong."), 4500);
          } else if (env.type === "session.ended") {
            void disconnect(true);
            showCaption("Let's start fresh. Tap me.", 4000);
          }
        } catch {
          // ignore malformed event
        }
      });

      await room.connect(tokenRes.livekitUrl, tokenRes.token);

      // Register RPC methods for vision stream, consent-gated location, & haptics
      room.localParticipant.registerRpcMethod("vision.stream", async (data: RpcInvocationData) => {
        try {
          const req = JSON.parse(data.payload) as VisionStreamRpcPayload;
          dispatch({
            type: "VISION_STREAM",
            on: Boolean(req.on),
            facing: req.facing === "front" ? "front" : "rear",
            fps: req.fps ?? 1,
          });
          return JSON.stringify({ ok: true });
        } catch (err) {
          return JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : "vision.stream failed",
          });
        }
      });

      room.localParticipant.registerRpcMethod("location.set", async (data: RpcInvocationData) => {
        try {
          const req = JSON.parse(data.payload) as LocationSetRpcPayload;
          dispatch({ type: "LOCATION_STATE", enabled: Boolean(req.enabled) });
          return JSON.stringify({ ok: true });
        } catch (err) {
          return JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : "location.set failed",
          });
        }
      });

      room.localParticipant.registerRpcMethod("ui.pulse", async (data: RpcInvocationData) => {
        try {
          const req = JSON.parse(data.payload) as UiPulseRpcPayload;
          if (req.kind === "guide") triggerEarcon("guiding_on");
          else if (req.kind === "stop" || req.kind === "alert") triggerEarcon("alert_stop");
          else if (req.kind === "caution" || req.kind === "reminder")
            triggerEarcon("alert_caution");
          else triggerEarcon("connected");
        } catch {
          // ignore
        }
        return JSON.stringify({ ok: true });
      });

      try {
        const pub = await room.localParticipant.setMicrophoneEnabled(true);
        setMicTrack(pub?.track?.mediaStreamTrack ?? null);
      } catch {
        triggerEarcon("error");
        dispatch({
          type: "ERROR",
          caption: "I can't hear you yet. Please allow the microphone.",
        });
        await room.disconnect();
        return;
      }

      await acquireWakeLock();
      setGestureArmed(true);
      dispatch({ type: "CONNECTED" });
      triggerEarcon("connected");
      void refreshDock(tokenRes.room);

      window.setTimeout(() => {
        if (!roomRef.current) return;
        const hasAgent = Array.from(roomRef.current.remoteParticipants.values()).some((p) =>
          p.identity.startsWith("agent-")
        );
        if (!hasAgent) {
          showCaption("I'm waking up… one moment.", 4000);
        }
      }, 8000);
    } catch {
      triggerEarcon("error");
      dispatch({
        type: "ERROR",
        caption: "Something went wrong on my side. Please try again.",
      });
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
    const r = roomRef.current;
    if (!r) return;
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
    async (minutes = 5) => {
      const ringing = state.ringingAlarm;
      if (!ringing) return;
      dispatch({ type: "ALARM_RINGING", alarm: null });
      showCaption(`Snoozed ${minutes} minutes`, 3000);
      await publishClientMessage("alarm.action", {
        id: ringing.id,
        action: "snooze",
        minutes,
      });
    },
    [publishClientMessage, showCaption, state.ringingAlarm]
  );

  const dismissActiveAlarm = useCallback(async () => {
    const ringing = state.ringingAlarm;
    if (!ringing) return;
    dispatch({ type: "ALARM_RINGING", alarm: null });
    showCaption("Alarm dismissed", 2500);
    await publishClientMessage("alarm.action", {
      id: ringing.id,
      action: "dismiss",
    });
  }, [publishClientMessage, showCaption, state.ringingAlarm]);

  const closePanel = useCallback(() => {
    dispatch({ type: "SHOW_PANEL", panel: null });
  }, []);

  const setDockOpen = useCallback((open: boolean) => {
    dispatch({ type: "DOCK_OPEN", open });
  }, []);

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

  const cancelPendingSite = useCallback(() => {
    dispatch({ type: "WEB_PENDING", pending: null });
  }, []);

  const sendMediaAction = useCallback(
    (action: {
      action: "pause" | "resume" | "next" | "volume_up" | "volume_down" | "close";
      id?: string;
      title?: string;
    }) => {
      if (action.action === "close") {
        dispatch({ type: "MEDIA_STATE", media: null });
      }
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
      if (state.ringingAlarm && state.connection === "connected") {
        if (gesture === "palm_stop") {
          void snoozeActiveAlarm(5);
          return;
        }
        if (gesture === "thumbs_up") {
          void dismissActiveAlarm();
          return;
        }
      }
      if (gesture === "palm_stop" && state.connection === "connected") {
        void interrupt();
        return;
      }
      if (gesture === "thumbs_up" && state.connection === "connected") {
        void publishClientMessage("gesture.detected", { gesture, confidence });
      }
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
