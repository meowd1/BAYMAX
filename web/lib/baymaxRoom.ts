import { useCallback, useEffect, type Dispatch } from "react";
import {
  ConnectionState,
  Participant,
  RemoteParticipant,
  RemoteTrack,
  Room,
  RoomEvent,
  Track,
} from "livekit-client";
import { createPhoneToken } from "./api";
import { dispatchProtocolEnvelope, registerBaymaxRpcMethods } from "./baymaxEvents";
import type { BaymaxAction } from "./baymaxReducer";
import {
  AGENT_WAKE_NOTICE_MS,
  FALLBACK_FRAME_CHUNK_SIZE,
  HEADING_SEND_DELTA_DEG,
  HEADING_SEND_INTERVAL_MS,
  OVERLAY_PRUNE_INTERVAL_MS,
} from "./constants";
import type { AgentState, LocationFixPayload, ProtocolEnvelope } from "./protocol";
import type { EarconKind } from "./useEarcons";
import { useLocation } from "./useLocation";

const VALID_AGENT_STATES = new Set<string>([
  "listening",
  "thinking",
  "speaking",
  "initializing",
  "idle",
]);

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

/** Publish a compressed JPEG frame over the LiveKit data channel when WS is down. */
export async function publishFallbackVisionFrame(
  room: Room | null,
  blob: Blob,
  meta: { mode: "wearable" | "handheld"; facing: "rear" | "front" }
): Promise<void> {
  if (!room || room.state !== ConnectionState.Connected) return;
  try {
    const b64 = encodeBase64(new Uint8Array(await blob.arrayBuffer()));
    const total = Math.max(1, Math.ceil(b64.length / FALLBACK_FRAME_CHUNK_SIZE));
    const frameId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const enc = new TextEncoder();
    for (let idx = 0; idx < total; idx += 1) {
      const part = b64.slice(
        idx * FALLBACK_FRAME_CHUNK_SIZE,
        (idx + 1) * FALLBACK_FRAME_CHUNK_SIZE
      );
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
      await room.localParticipant.publishData(payload, { reliable: true, topic: "baymax.vision" });
    }
  } catch {
    // ignore transient data channel fallback failure
  }
}

export interface RoomListenerDeps {
  activeRoomName: string;
  dispatch: Dispatch<BaymaxAction>;
  triggerEarcon: (kind: EarconKind) => void;
  showCaption: (text: string, autoFadeMs?: number) => void;
  refreshDock: (room?: string | null) => Promise<void>;
  acquireWakeLock: () => Promise<void>;
  releaseWakeLock: () => Promise<void>;
  disconnect: (resting?: boolean) => Promise<void>;
  onThemeChange: (theme: "night" | "light") => void;
  setMicTrack: (track: MediaStreamTrack | null) => void;
  setAgentTrack: (track: MediaStreamTrack | null) => void;
  agentAudioElRef: { current: HTMLAudioElement | null };
  lastActivityRef: { current: number };
}

/** Attach LiveKit room audio, agent state, and baymax.events listeners. */
export function bindBaymaxRoomListeners(room: Room, deps: RoomListenerDeps): void {
  room.on(RoomEvent.ConnectionStateChanged, (connState: ConnectionState) => {
    if (connState !== ConnectionState.Disconnected) return;
    deps.setMicTrack(null);
    deps.setAgentTrack(null);
    void deps.releaseWakeLock();
    deps.dispatch({
      type: "DISCONNECTED",
      caption: "I lost the connection. Tap me and I'll be right back.",
    });
  });

  room.on(RoomEvent.ParticipantAttributesChanged, (changed, participant: Participant) => {
    if (!(participant instanceof RemoteParticipant) || !participant.identity.startsWith("agent-"))
      return;
    const rawState = changed["lk.agent.state"] || participant.attributes["lk.agent.state"];
    if (!rawState) return;
    const mapped: AgentState = VALID_AGENT_STATES.has(rawState) ? (rawState as AgentState) : "idle";
    deps.dispatch({ type: "AGENT_STATE", state: mapped });
    deps.lastActivityRef.current = Date.now();
    if (mapped === "listening") deps.triggerEarcon("listening");
  });

  room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
    if (track.kind !== Track.Kind.Audio) return;
    const el = track.attach();
    el.style.display = "none";
    document.body.appendChild(el);
    deps.agentAudioElRef.current = el;
    deps.setAgentTrack(track.mediaStreamTrack);
  });

  room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
    if (track.kind !== Track.Kind.Audio) return;
    track.detach();
    deps.setAgentTrack(null);
  });

  room.on(RoomEvent.DataReceived, (payload: Uint8Array, _p, _kind, topic?: string) => {
    if (topic !== "baymax.events") return;
    try {
      const env = JSON.parse(new TextDecoder().decode(payload)) as ProtocolEnvelope;
      deps.lastActivityRef.current = Date.now();
      dispatchProtocolEnvelope(env, {
        room: deps.activeRoomName,
        dispatch: deps.dispatch,
        triggerEarcon: deps.triggerEarcon,
        showCaption: deps.showCaption,
        refreshDock: deps.refreshDock,
        acquireWakeLock: deps.acquireWakeLock,
        disconnect: deps.disconnect,
        onThemeChange: deps.onThemeChange,
      });
    } catch {
      // ignore malformed event
    }
  });
}

async function enableMicOrFail(
  room: Room,
  deps: Pick<RoomListenerDeps, "dispatch" | "triggerEarcon" | "setMicTrack">
): Promise<boolean> {
  try {
    const pub = await room.localParticipant.setMicrophoneEnabled(true);
    deps.setMicTrack(pub?.track?.mediaStreamTrack ?? null);
    return true;
  } catch {
    deps.triggerEarcon("error");
    deps.dispatch({ type: "ERROR", caption: "I can't hear you yet. Please allow the microphone." });
    await room.disconnect();
    return false;
  }
}

function scheduleAgentWakeNotice(
  roomRef: { current: Room | null },
  showCaption: (text: string, autoFadeMs?: number) => void
): void {
  window.setTimeout(() => {
    const curRoom = roomRef.current;
    if (!curRoom) return;
    const hasAgent = Array.from(curRoom.remoteParticipants.values()).some((p) =>
      p.identity.startsWith("agent-")
    );
    if (!hasAgent) showCaption("I'm waking up… one moment.", 4000);
  }, AGENT_WAKE_NOTICE_MS);
}

/** Connect to the LiveKit room, enable microphone, register RPC handlers, and hydrate dock. */
export async function connectBaymaxRoomSession(args: {
  requestedRoom?: string;
  pairCode?: string;
  roomRef: { current: Room | null };
  setRoomName: (room: string) => void;
  setVisionToken: (token: string) => void;
  setGestureArmed: (armed: boolean) => void;
  listenerDeps: Omit<RoomListenerDeps, "activeRoomName">;
}): Promise<void> {
  const tokenRes = await createPhoneToken({
    room: args.requestedRoom,
    pairCode: args.pairCode,
  });
  args.setRoomName(tokenRes.room);
  args.setVisionToken(tokenRes.visionToken);
  try {
    window.localStorage.setItem(
      "baymax.last_room",
      JSON.stringify({ room: tokenRes.room, ts: Date.now() })
    );
  } catch {
    // localStorage optional
  }

  const room = new Room({ adaptiveStream: false, dynacast: false });
  args.roomRef.current = room;
  bindBaymaxRoomListeners(room, { ...args.listenerDeps, activeRoomName: tokenRes.room });
  await room.connect(tokenRes.livekitUrl, tokenRes.token);
  registerBaymaxRpcMethods(room, args.listenerDeps.dispatch, args.listenerDeps.triggerEarcon);

  const micOk = await enableMicOrFail(room, args.listenerDeps);
  if (!micOk) return;

  await args.listenerDeps.acquireWakeLock();
  args.setGestureArmed(true);
  args.listenerDeps.dispatch({ type: "CONNECTED" });
  args.listenerDeps.triggerEarcon("connected");
  void args.listenerDeps.refreshDock(tokenRes.room);
  scheduleAgentWakeNotice(args.roomRef, args.listenerDeps.showCaption);
}

/** Sync tab-visibility guide protection and throttled compass heading messages. */
export function useVisibilityAndHeadingSync(params: {
  connected: boolean;
  guiding: boolean;
  headingDeg: number | null;
  headingSource: string | null;
  lastSentHeadingRef: { current: { deg: number | null; ts: number } };
  dispatch: Dispatch<BaymaxAction>;
  triggerEarcon: (kind: EarconKind) => void;
  showCaption: (text: string, autoFadeMs?: number) => void;
  acquireWakeLock: () => Promise<void>;
  publishClientMessage: (type: string, data: Record<string, unknown>) => Promise<void>;
}): void {
  const {
    connected,
    guiding,
    headingDeg,
    headingSource,
    lastSentHeadingRef,
    dispatch,
    triggerEarcon,
    showCaption,
    acquireWakeLock,
    publishClientMessage,
  } = params;

  useEffect(() => {
    const onVis = () => {
      const hidden = document.visibilityState !== "visible";
      dispatch({ type: "TAB_HIDDEN", hidden });
      if (!hidden) {
        if (connected) void acquireWakeLock();
        return;
      }
      if (connected && guiding) {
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
    connected,
    dispatch,
    guiding,
    publishClientMessage,
    showCaption,
    triggerEarcon,
  ]);

  useEffect(() => {
    if (!connected || headingDeg === null) return;
    const now = Date.now();
    const prev = lastSentHeadingRef.current;
    const delta = prev.deg === null ? 999 : Math.abs(((headingDeg - prev.deg + 540) % 360) - 180);
    if (delta >= HEADING_SEND_DELTA_DEG || now - prev.ts >= HEADING_SEND_INTERVAL_MS) {
      lastSentHeadingRef.current = { deg: headingDeg, ts: now };
      void publishClientMessage("device.heading", {
        heading_deg: headingDeg,
        source: headingSource,
      });
    }
  }, [connected, headingDeg, headingSource, lastSentHeadingRef, publishClientMessage]);
}

/** Sync live geolocation fixes/errors and periodic overlay expiration timers. */
export function useBaymaxLocationAndTimers(params: {
  connected: boolean;
  locationEnabled: boolean;
  headingDeg: number | null;
  dispatch: Dispatch<BaymaxAction>;
  triggerEarcon: (kind: EarconKind) => void;
  showCaption: (text: string, autoFadeMs?: number) => void;
  publishClientMessage: (type: string, data: Record<string, unknown>) => Promise<void>;
}): void {
  const {
    connected,
    locationEnabled,
    headingDeg,
    dispatch,
    triggerEarcon,
    showCaption,
    publishClientMessage,
  } = params;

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
      if (code !== "denied") {
        showCaption(message, 4000);
        return;
      }
      showCaption("Location permission was denied. Keeping location off.", 4500);
      dispatch({ type: "LOCATION_STATE", enabled: false });
      void publishClientMessage("location.consent", { enabled: false, via: "ui" });
    },
    [dispatch, publishClientMessage, showCaption, triggerEarcon]
  );

  useLocation({
    enabled: connected && locationEnabled,
    onFix: handleLocationFix,
    onError: handleLocationError,
  });

  useEffect(() => {
    const id = window.setInterval(
      () => dispatch({ type: "PRUNE_OVERLAYS", now: Date.now() }),
      OVERLAY_PRUNE_INTERVAL_MS
    );
    return () => window.clearInterval(id);
  }, [dispatch]);
}
