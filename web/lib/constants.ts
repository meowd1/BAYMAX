/** Shared client-side timing, frame-streaming, and media limits. */

export const AGENT_WAKE_NOTICE_MS = 8000;
export const OVERLAY_PRUNE_INTERVAL_MS = 500;
export const WATER_OVERLAY_TTL_MS = 3300;
export const REMINDER_OVERLAY_TTL_MS = 4000;
export const SAFETY_OVERLAY_TTL_MS = 15_000;
export const ALERT_OVERLAY_TTL_MS = 2600;
export const HEADING_SEND_DELTA_DEG = 5;
export const HEADING_SEND_INTERVAL_MS = 3000;
export const FALLBACK_FRAME_CHUNK_SIZE = 10_000;
export const CAPTION_MAX_LEN = 110;
export const ALARM_AUTO_SNOOZE_MIN = 5;
