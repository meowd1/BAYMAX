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
import { createPhoneToken } from "./api";
import type {
  AgentState,
  GuideAlert,
  OrbOverlay,
  OrbVisualState,
  ProtocolEnvelope,
  UiPulseRpcPayload,
  VisionStreamRpcPayload,
} from "./protocol";
import { useAudioLevel } from "./useAudioLevel";
import { useEarcons } from "./useEarcons";
import { useFrameStream } from "./useFrameStream";
import { type DetectedGesture, useGestures } from "./useGestures";

interface BaymaxReducerState {
  connection: "disconnected" | "connecting" | "connected" | "resting" | "error";
  agentState: AgentState;
  caption: string;
  overlays: OrbOverlay[];
  guiding: boolean;
  visionStreaming: boolean;
  facing: "rear" | "front";
  fps: number;
  blackScreen: boolean;
  errorMessage: string | null;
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
  | { type: "ADD_OVERLAY"; overlay: OrbOverlay }
  | { type: "CLEAR_MEMORY_PENDING" }
  | { type: "PRUNE_OVERLAYS"; now: number }
  | { type: "TOGGLE_BLACK_SCREEN"; value?: boolean };

const INITIAL_STATE: BaymaxReducerState = {
  connection: "disconnected",
  agentState: "disconnected",
  caption: "Tap anywhere to start",
  overlays: [],
  guiding: false,
  visionStreaming: false,
  facing: "rear",
  fps: 1,
  blackScreen: false,
  errorMessage: null,
};

function reducer(state: BaymaxReducerState, action: Action): BaymaxReducerState {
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
      };
    case "AGENT_STATE":
      return { ...state, agentState: action.state };
    case "CAPTION":
      return { ...state, caption: action.caption.slice(0, 100) };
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
      };
    case "TOGGLE_BLACK_SCREEN":
      return {
        ...state,
        blackScreen: action.value !== undefined ? action.value : !state.blackScreen,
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
}

export function useBaymax({ room: initialRoom, pairCode }: UseBaymaxOptions) {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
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
  const usedPairRef = useRef(false);

  const { unlockAudio, trigger: triggerEarcon } = useEarcons();

  const micLevel = useAudioLevel(micTrack, state.agentState === "listening");
  const agentLevel = useAudioLevel(agentTrack, state.agentState === "speaking");
  const audioLevel = state.agentState === "speaking" ? agentLevel : micLevel;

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

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && state.connection === "connected") {
        void acquireWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [acquireWakeLock, state.connection]);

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

  const { streaming: frameStreaming } = useFrameStream({
    room: roomName,
    visionToken,
    active: state.connection === "connected" && state.visionStreaming,
    facing: state.facing,
    fps: state.fps,
    mode: "wearable",
    onError: handleFrameError,
  });

  const disconnect = useCallback(
    async (resting = true) => {
      const r = roomRef.current;
      roomRef.current = null;
      if (r) {
        if (resting) {
          try {
            const payload = new TextEncoder().encode(JSON.stringify({ type: "client.rest", data: {} }));
            await r.localParticipant.publishData(payload, { reliable: true, topic: "baymax.client" });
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

    unlockAudio();
    dispatch({ type: "CONNECT_START" });

    try {
      const tokenRes = await createPhoneToken({
        room: initialRoom && !usedPairRef.current ? initialRoom : roomName ?? undefined,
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
            triggerEarcon(active ? "guiding_on" : "guiding_off");
          } else if (env.type === "guide.alert") {
            const alert = env.data as unknown as GuideAlert;
            triggerEarcon(alert.urgency === "stop" ? "alert_stop" : "alert_caution");
            dispatch({
              type: "ADD_OVERLAY",
              overlay: { kind: "alert", urgency: alert.urgency, until: Date.now() + 2600 },
            });
            showCaption(alert.text, 3000);
          } else if (env.type === "vision.analysis") {
            showCaption(String(env.data.summary || ""), 5000);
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

      // Register RPC methods for vision stream & haptic/earcon pulses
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

      room.localParticipant.registerRpcMethod("ui.pulse", async (data: RpcInvocationData) => {
        try {
          const req = JSON.parse(data.payload) as UiPulseRpcPayload;
          if (req.kind === "guide") triggerEarcon("guiding_on");
          else if (req.kind === "alert") triggerEarcon("alert_stop");
          else if (req.kind === "reminder") triggerEarcon("alert_caution");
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

      // Agent join check (8 s)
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
    releaseWakeLock,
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
    const payload = new TextEncoder().encode(
      JSON.stringify({ type: "gesture.detected", data: { gesture: "palm_stop", confidence: 1.0 } })
    );
    await r.localParticipant.publishData(payload, { reliable: true, topic: "baymax.client" });
  }, []);

  const sendText = useCallback(async (text: string) => {
    const clean = text.trim();
    if (!clean || !roomRef.current) return;
    lastActivityRef.current = Date.now();
    await roomRef.current.localParticipant.sendText(clean, { topic: "lk.chat" });
  }, []);

  const onGesture = useCallback(
    (gesture: DetectedGesture, confidence: number) => {
      if (gesture === "wave" && state.connection === "resting") {
        void connect();
        return;
      }
      if (gesture === "palm_stop" && state.connection === "connected") {
        void interrupt();
        return;
      }
      if (gesture === "thumbs_up" && state.connection === "connected" && roomRef.current) {
        const payload = new TextEncoder().encode(
          JSON.stringify({ type: "gesture.detected", data: { gesture, confidence } })
        );
        void roomRef.current.localParticipant.publishData(payload, {
          reliable: true,
          topic: "baymax.client",
        });
      }
    },
    [connect, interrupt, state.connection]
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
    guiding: state.guiding,
    visionStreaming: state.visionStreaming || frameStreaming,
    blackScreen: state.blackScreen,
    roomName,
    connect,
    disconnect,
    interrupt,
    sendText,
    toggleBlackScreen: (value?: boolean) => dispatch({ type: "TOGGLE_BLACK_SCREEN", value }),
  };
}
