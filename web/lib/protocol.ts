/** Binding TypeScript protocol mirror of docs/03-PROTOCOL.md (no `any`). */

export type AgentState =
  | "disconnected"
  | "connecting"
  | "resting"
  | "initializing"
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "error";

export type OrbVisualState =
  | "disconnected"
  | "connecting"
  | "resting"
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "error";

export type SceneQuality = "ok" | "dark" | "blurry" | "occluded" | "fast_motion";

export type UrgencyLevel = "info" | "caution" | "stop";

export interface HazardItem {
  label: string;
  clock_position: number;
  distance_steps_approx: number;
  motion: "static" | "moving" | "unknown";
  urgency: UrgencyLevel;
}

export interface HazardsResult {
  items: HazardItem[];
  free_space_hint: string | null;
  scene_quality: SceneQuality;
  captured_at: number;
}

export interface CrossingVehicle {
  type: string;
  side: string;
  approaching: "true" | "false" | "unknown";
}

export interface CrossingSceneResult {
  markings_visible: boolean;
  pedestrian_signal: "walk" | "dont_walk" | "not_visible" | "unclear";
  vehicles: CrossingVehicle[];
  scene_quality: SceneQuality;
  captured_at: number;
}

export interface FoodDish {
  name: string;
  clock_position_on_plate: number;
  notes: string;
}

export interface FoodResult {
  dishes: FoodDish[];
  steam_or_hot_visible: boolean;
  uncertainties: string[];
  scene_quality: SceneQuality;
  captured_at: number;
}

export interface MedicineResult {
  printed_name: string;
  active_ingredients: string[];
  warnings_on_label: string[];
  general_purpose: string;
  scene_quality: SceneQuality;
  captured_at: number;
}

export type VisionAnalysisPayload =
  HazardsResult | CrossingSceneResult | FoodResult | MedicineResult | Record<string, unknown>;

export interface GuideAlert {
  type: "guide.alert";
  urgency: UrgencyLevel;
  text: string;
  clock?: number;
  steps?: number;
  scene_quality?: string;
  captured_at: number;
}

export interface GuideState {
  active: boolean;
  degraded: boolean;
  reason?: string | null;
}

export interface VisionAnalysisSnapshot {
  task: string;
  result: VisionAnalysisPayload;
  filtered_summary: string;
  was_filtered?: boolean;
  captured_at: number;
  ms?: number;
}

export interface JudgeSnapshot {
  type: "judge.snapshot";
  room: string;
  thumbnail_b64: string | null;
  captured_at: number | null;
  analysis: VisionAnalysisSnapshot | null;
  guide_state: GuideState;
  alerts: GuideAlert[];
}

export interface ProtocolEnvelope<T = Record<string, unknown>> {
  v: 1;
  id: string;
  seq: number;
  ts: number;
  session: string;
  type: string;
  data: T;
}

export interface ToolCallEventData {
  call_id: string;
  name: string;
  args: Record<string, unknown>;
  status: "started" | "succeeded" | "failed";
  result?: unknown;
  error?: string;
  ms?: number;
}

export interface WaterLogItem {
  id: number;
  amount_ml: number;
  label: string | null;
  logged_at: string;
}

export interface ReminderItem {
  id: number;
  title: string;
  due_at: string;
  due_at_local?: string;
  repeat: "none" | "daily";
  status: "pending" | "fired" | "done" | "cancelled";
}

export interface MemoryItem {
  id: number;
  text: string;
  category: string;
  confirmed_via?: string | null;
  confirmed_at?: string | null;
}

export interface MoodItem {
  id: number;
  score: number;
  label: string;
  note?: string | null;
  logged_at: string;
}

export type PanelKind = "alarms" | "schedule" | "tasks" | "water" | "none";

export interface AlarmItem {
  id: number;
  label: string;
  time_of_day: string;
  repeat: string;
  next_ring_at?: string | null;
  next_ring_local?: string | null;
  status: "active" | "ringing" | "snoozed" | "dismissed" | "cancelled";
  snooze_until?: string | null;
  snooze_until_local?: string | null;
  auto_snoozed_count?: number;
}

export interface ScheduleItem {
  id: number;
  title: string;
  starts_at: string;
  ends_at?: string | null;
  starts_at_local?: string;
  start_hhmm?: string;
  end_hhmm?: string | null;
  location?: string | null;
  notes?: string | null;
  remind_before_min: number;
  status: "active" | "cancelled";
}

export interface TaskItem {
  id: number;
  title: string;
  notes?: string | null;
  due_at?: string | null;
  due_at_local?: string | null;
  due_label?: string;
  is_overdue?: boolean;
  is_due_today?: boolean;
  priority: "low" | "normal" | "high";
  status: "open" | "done" | "deleted";
  completed_at?: string | null;
}

export interface PanelShowPayload {
  panel: PanelKind;
  items: AlarmItem[] | ScheduleItem[] | TaskItem[] | Record<string, unknown>;
  ttl_s: number;
}

export type DockCommandState = "open" | "closed" | "toggle";

export interface WebPendingPayload {
  site: string;
  label: string;
  url: string;
  expires_at: number;
}

export interface VideoCandidate {
  id: string;
  title: string;
  channel: string;
  duration: string;
  embeddable?: boolean;
}

export interface MediaStatePayload {
  status: "idle" | "playing" | "paused" | "closed";
  id?: string;
  title?: string;
  channel?: string;
  duration?: string;
  volume?: number;
  candidates?: VideoCandidate[];
}

export interface TodayStateResponse {
  water: {
    total_ml: number;
    goal_ml: number;
    remaining_ml: number;
    last_logged_at: string | null;
    logs: WaterLogItem[];
  };
  reminders: ReminderItem[];
  alarms?: AlarmItem[];
  schedule?: ScheduleItem[];
  schedule_month?: ScheduleItem[];
  tasks?: TaskItem[];
  memories: MemoryItem[];
  moods: MoodItem[];
  summary_hint: Record<string, unknown>;
  guide_state: GuideState;
  alerts: GuideAlert[];
  analysis?: VisionAnalysisSnapshot | null;
  location_enabled?: boolean;
}

export interface VisionStreamRpcPayload {
  on: boolean;
  facing: "rear" | "front";
  fps?: number;
}

export interface LocationSetRpcPayload {
  enabled: boolean;
}

export interface UiPulseRpcPayload {
  kind: "water" | "reminder" | "care" | "guide" | "caution" | "stop" | "alert";
}

export interface LocationFixPayload {
  lat: number;
  lon: number;
  accuracy_m: number;
  speed: number | null;
  heading: number | null;
  ts: number;
}

export type OrbOverlay =
  | { kind: "water"; totalMl: number; goalMl: number; until: number }
  | { kind: "reminder"; title: string; until: number }
  | { kind: "safety"; until: number }
  | { kind: "memory_pending" }
  | { kind: "alert"; urgency: UrgencyLevel; until: number };

/** Runtime type guard validating a v1 LiveKit DataChannel protocol envelope. */
export function isProtocolEnvelope(raw: unknown): raw is ProtocolEnvelope {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.v === 1 &&
    typeof obj.seq === "number" &&
    typeof obj.ts === "number" &&
    typeof obj.type === "string" &&
    obj.data !== null &&
    typeof obj.data === "object"
  );
}
