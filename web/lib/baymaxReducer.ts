import type {
  AgentState,
  HazardItem,
  MediaStatePayload,
  OrbOverlay,
  OrbVisualState,
  PanelShowPayload,
  TodayStateResponse,
  WebPendingPayload,
} from "./protocol";
import { CAPTION_MAX_LEN } from "./constants";

export interface RingingAlarmState {
  id: number;
  label: string;
  time_of_day: string;
}

export interface BaymaxReducerState {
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

export type BaymaxAction =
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

function reduceConnection(
  state: BaymaxReducerState,
  action: BaymaxAction
): BaymaxReducerState | null {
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
      return { ...state, caption: action.caption.slice(0, CAPTION_MAX_LEN) };
    default:
      return null;
  }
}

type ActionHandler = (state: BaymaxReducerState, action: never) => BaymaxReducerState;

const SENSOR_OVERLAY_HANDLERS: Partial<Record<BaymaxAction["type"], ActionHandler>> = {
  VISION_STREAM: (state, action: Extract<BaymaxAction, { type: "VISION_STREAM" }>) => ({
    ...state,
    visionStreaming: action.on,
    facing: action.facing,
    fps: action.fps,
  }),
  GUIDE_STATE: (state, action: Extract<BaymaxAction, { type: "GUIDE_STATE" }>) => ({
    ...state,
    guiding: action.active,
    visionStreaming: action.active ? true : state.visionStreaming,
  }),
  LOCATION_STATE: (state, action: Extract<BaymaxAction, { type: "LOCATION_STATE" }>) => ({
    ...state,
    locationEnabled: action.enabled,
  }),
  ADD_OVERLAY: (state, action: Extract<BaymaxAction, { type: "ADD_OVERLAY" }>) => ({
    ...state,
    overlays: [...state.overlays.filter((o) => o.kind !== action.overlay.kind), action.overlay],
  }),
  CLEAR_MEMORY_PENDING: (state) => ({
    ...state,
    overlays: state.overlays.filter((o) => o.kind !== "memory_pending"),
  }),
  PRUNE_OVERLAYS: (state, action: Extract<BaymaxAction, { type: "PRUNE_OVERLAYS" }>) => ({
    ...state,
    overlays: state.overlays.filter((o) => !("until" in o) || o.until > action.now),
    webPending:
      state.webPending && state.webPending.expires_at * 1000 <= action.now
        ? null
        : state.webPending,
  }),
  HAZARDS: (state, action: Extract<BaymaxAction, { type: "HAZARDS" }>) => ({
    ...state,
    latestHazards: action.hazards,
  }),
};

const UI_MEDIA_HANDLERS: Partial<Record<BaymaxAction["type"], ActionHandler>> = {
  TOGGLE_BLACK_SCREEN: (state, action: Extract<BaymaxAction, { type: "TOGGLE_BLACK_SCREEN" }>) => ({
    ...state,
    blackScreen: action.value ?? !state.blackScreen,
  }),
  SHOW_PANEL: (state, action: Extract<BaymaxAction, { type: "SHOW_PANEL" }>) => ({
    ...state,
    activePanel: action.panel && action.panel.panel !== "none" ? action.panel : null,
  }),
  ALARM_RINGING: (state, action: Extract<BaymaxAction, { type: "ALARM_RINGING" }>) => ({
    ...state,
    ringingAlarm: action.alarm,
  }),
  DOCK_OPEN: (state, action: Extract<BaymaxAction, { type: "DOCK_OPEN" }>) => ({
    ...state,
    dockOpen: action.open === "toggle" ? !state.dockOpen : action.open,
  }),
  DOCK_DATA: (state, action: Extract<BaymaxAction, { type: "DOCK_DATA" }>) => ({
    ...state,
    dockData: action.data,
  }),
  WEB_PENDING: (state, action: Extract<BaymaxAction, { type: "WEB_PENDING" }>) => ({
    ...state,
    webPending: action.pending,
  }),
  MEDIA_STATE: (state, action: Extract<BaymaxAction, { type: "MEDIA_STATE" }>) => ({
    ...state,
    mediaState: action.media && action.media.status !== "closed" ? action.media : null,
  }),
  TAB_HIDDEN: (state, action: Extract<BaymaxAction, { type: "TAB_HIDDEN" }>) => ({
    ...state,
    tabHidden: action.hidden,
  }),
};

function reduceSensorsAndOverlays(
  state: BaymaxReducerState,
  action: BaymaxAction
): BaymaxReducerState | null {
  const fn = SENSOR_OVERLAY_HANDLERS[action.type];
  return fn ? fn(state, action as never) : null;
}

function reduceUiAndMedia(state: BaymaxReducerState, action: BaymaxAction): BaymaxReducerState {
  const fn = UI_MEDIA_HANDLERS[action.type];
  return fn ? fn(state, action as never) : state;
}

/** Pure state transition reducer for BAYMAX's connection, vision, alarm, and UI surfaces. */
export function baymaxReducer(state: BaymaxReducerState, action: BaymaxAction): BaymaxReducerState {
  return (
    reduceConnection(state, action) ??
    reduceSensorsAndOverlays(state, action) ??
    reduceUiAndMedia(state, action)
  );
}

/** Map current reducer flags to the top-level Orb visual state. */
export function deriveOrbVisualState(st: BaymaxReducerState): OrbVisualState {
  if (st.connection === "error" || st.connection === "resting" || st.connection !== "connected") {
    return st.connection;
  }
  if (st.agentState === "initializing" || st.agentState === "disconnected") return "connecting";
  return st.agentState;
}
