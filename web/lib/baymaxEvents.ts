import type { Dispatch } from "react";
import type { Room, RpcInvocationData } from "livekit-client";
import type { BaymaxAction } from "./baymaxReducer";
import {
  ALERT_OVERLAY_TTL_MS,
  REMINDER_OVERLAY_TTL_MS,
  SAFETY_OVERLAY_TTL_MS,
  WATER_OVERLAY_TTL_MS,
} from "./constants";
import type {
  AgentState,
  GuideAlert,
  HazardItem,
  LocationSetRpcPayload,
  MediaStatePayload,
  PanelShowPayload,
  ProtocolEnvelope,
  UiPulseRpcPayload,
  VisionStreamRpcPayload,
  WebPendingPayload,
} from "./protocol";
import type { EarconKind } from "./useEarcons";
import type { BaymaxTheme } from "./useTheme";

export interface EventDispatchContext {
  room: string;
  dispatch: Dispatch<BaymaxAction>;
  triggerEarcon: (kind: EarconKind) => void;
  showCaption: (text: string, autoFadeMs?: number) => void;
  refreshDock: (room?: string | null) => Promise<void>;
  acquireWakeLock: () => Promise<void>;
  disconnect: (resting?: boolean) => Promise<void>;
  onThemeChange: (theme: BaymaxTheme) => void;
}

type EventHandler = (data: Record<string, unknown>, ctx: EventDispatchContext) => void;

const EVENT_HANDLERS: Record<string, EventHandler> = {
  "state.changed": (data, ctx) => {
    ctx.dispatch({ type: "AGENT_STATE", state: String(data.state || "idle") as AgentState });
  },
  "transcript.agent": (data, ctx) => {
    ctx.showCaption(String(data.text || ""), 4500);
  },
  "water.updated": (data, ctx) => {
    ctx.dispatch({
      type: "ADD_OVERLAY",
      overlay: {
        kind: "water",
        totalMl: Number(data.total_ml || 0),
        goalMl: Number(data.goal_ml || 2000),
        until: Date.now() + WATER_OVERLAY_TTL_MS,
      },
    });
    void ctx.refreshDock(ctx.room);
  },
  "reminder.due": (data, ctx) => {
    ctx.triggerEarcon("alert_caution");
    ctx.dispatch({
      type: "ADD_OVERLAY",
      overlay: {
        kind: "reminder",
        title: String(data.title || "Reminder"),
        until: Date.now() + REMINDER_OVERLAY_TTL_MS,
      },
    });
    void ctx.refreshDock(ctx.room);
  },
  "reminder.created": (_data, ctx) => void ctx.refreshDock(ctx.room),
  "reminder.updated": (_data, ctx) => void ctx.refreshDock(ctx.room),
  "memory.proposed": (_data, ctx) =>
    ctx.dispatch({ type: "ADD_OVERLAY", overlay: { kind: "memory_pending" } }),
  "memory.saved": (_data, ctx) => ctx.dispatch({ type: "CLEAR_MEMORY_PENDING" }),
  "memory.deleted": (_data, ctx) => ctx.dispatch({ type: "CLEAR_MEMORY_PENDING" }),
  "safety.flag": (_data, ctx) =>
    ctx.dispatch({
      type: "ADD_OVERLAY",
      overlay: { kind: "safety", until: Date.now() + SAFETY_OVERLAY_TTL_MS },
    }),
  "guide.state": (data, ctx) => {
    const active = Boolean(data.active);
    ctx.dispatch({ type: "GUIDE_STATE", active });
    if (active) ctx.dispatch({ type: "WEB_PENDING", pending: null });
    ctx.triggerEarcon(active ? "guiding_on" : "guiding_off");
  },
  "guide.alert": (data, ctx) => {
    const alert = data as unknown as GuideAlert;
    ctx.triggerEarcon(alert.urgency === "stop" ? "alert_stop" : "alert_caution");
    ctx.dispatch({
      type: "ADD_OVERLAY",
      overlay: { kind: "alert", urgency: alert.urgency, until: Date.now() + ALERT_OVERLAY_TTL_MS },
    });
    ctx.showCaption(alert.text, 3000);
  },
  "location.state": (data, ctx) =>
    ctx.dispatch({ type: "LOCATION_STATE", enabled: Boolean(data.enabled) }),
  "vision.analysis": (data, ctx) => {
    ctx.showCaption(String(data.summary || ""), 5000);
    const rawRes = data.result as { items?: HazardItem[] } | undefined;
    if (rawRes && Array.isArray(rawRes.items)) {
      ctx.dispatch({ type: "HAZARDS", hazards: rawRes.items });
    }
  },
  "panel.show": (data, ctx) =>
    ctx.dispatch({ type: "SHOW_PANEL", panel: data as unknown as PanelShowPayload }),
  "ui.theme": (data, ctx) => ctx.onThemeChange(data.theme === "light" ? "light" : "night"),
  "ui.dock": (data, ctx) => {
    const st = String(data.state || "open");
    ctx.dispatch({
      type: "DOCK_OPEN",
      open: st === "closed" ? false : st === "toggle" ? "toggle" : true,
    });
  },
  "schedule.updated": (_data, ctx) => void ctx.refreshDock(ctx.room),
  "task.updated": (_data, ctx) => void ctx.refreshDock(ctx.room),
  "web.pending": (data, ctx) =>
    ctx.dispatch({ type: "WEB_PENDING", pending: data as unknown as WebPendingPayload }),
  "media.state": (data, ctx) =>
    ctx.dispatch({ type: "MEDIA_STATE", media: data as unknown as MediaStatePayload }),
  "alarm.created": (_data, ctx) => {
    ctx.showCaption("Alarm set · Keep BAYMAX open & plugged in to ring.", 4500);
    void ctx.refreshDock(ctx.room);
  },
  "alarm.ringing": (data, ctx) => {
    void ctx.acquireWakeLock();
    const label = String(data.label || "Alarm");
    const tod = String(data.time_of_day || "");
    ctx.dispatch({
      type: "ALARM_RINGING",
      alarm: { id: Number(data.id || 0), label, time_of_day: tod },
    });
    ctx.showCaption(`Alarm: ${label} · Tap to snooze 5m, hold to stop`, 8000);
    void ctx.refreshDock(ctx.room);
  },
  "alarm.snoozed": (_data, ctx) => clearAlarm(ctx),
  "alarm.dismissed": (_data, ctx) => clearAlarm(ctx),
  "alarm.cancelled": (_data, ctx) => clearAlarm(ctx),
  error: (data, ctx) => {
    ctx.triggerEarcon("error");
    ctx.showCaption(String(data.message || "Something went wrong."), 4500);
  },
  "session.ended": (_data, ctx) => {
    void ctx.disconnect(true);
    ctx.showCaption("Let's start fresh. Tap me.", 4000);
  },
};

function clearAlarm(ctx: EventDispatchContext): void {
  ctx.dispatch({ type: "ALARM_RINGING", alarm: null });
  void ctx.refreshDock(ctx.room);
}

/** Route an inbound `baymax.events` DataChannel envelope via lookup table. */
export function dispatchProtocolEnvelope(env: ProtocolEnvelope, ctx: EventDispatchContext): void {
  const handler = EVENT_HANDLERS[env.type];
  if (handler) {
    handler(env.data, ctx);
  }
}

const PULSE_TO_EARCON: Record<string, EarconKind> = {
  guide: "guiding_on",
  stop: "alert_stop",
  alert: "alert_stop",
  caution: "alert_caution",
  reminder: "alert_caution",
};

/** Register phone-side LiveKit RPC handlers (`vision.stream`, `location.set`, `ui.pulse`). */
export function registerBaymaxRpcMethods(
  room: Room,
  dispatch: Dispatch<BaymaxAction>,
  triggerEarcon: (kind: EarconKind) => void
): void {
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
      triggerEarcon(PULSE_TO_EARCON[req.kind] ?? "connected");
    } catch {
      // ignore invalid pulse payload
    }
    return JSON.stringify({ ok: true });
  });
}
