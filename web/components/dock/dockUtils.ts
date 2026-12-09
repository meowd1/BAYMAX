import type { AlarmItem, ScheduleItem, TaskItem } from "@/lib/protocol";

const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function localYmd(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseMinutes(hhmm?: string): number | null {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":");
  const hi = Number(h);
  const mi = Number(m);
  if (Number.isNaN(hi) || Number.isNaN(mi)) return null;
  return hi * 60 + mi;
}

export function itemYmd(isoOrLocal?: string | null): string | null {
  if (!isoOrLocal) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(isoOrLocal) ? isoOrLocal.slice(0, 10) : null;
}

export function formatShortHeaderDate(ymd: string): string {
  const parts = ymd.split("-").map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (
    parts.length !== 3 ||
    y === undefined ||
    m === undefined ||
    d === undefined ||
    [y, m, d].some((n) => Number.isNaN(n))
  ) {
    return ymd;
  }
  const utc = new Date(Date.UTC(y, m - 1, d));
  const wd = WEEKDAYS_SHORT[utc.getUTCDay()] ?? "";
  const mo = MONTHS_SHORT[m - 1] ?? "";
  return `${wd}, ${mo} ${d}`;
}

const ACTIVE_ALARM_STATUSES = new Set<string>(["active", "snoozed", "ringing"]);

function addYmd(dots: Set<string>, primary?: string | null, fallback?: string | null): void {
  const y = itemYmd(primary) || itemYmd(fallback);
  if (y) dots.add(y);
}

export function collectDotDates(
  schedulePool: ScheduleItem[],
  tasks: TaskItem[],
  alarms: AlarmItem[]
): Set<string> {
  const dots = new Set<string>();
  schedulePool.forEach((ev) => addYmd(dots, ev.starts_at_local, ev.starts_at));
  tasks.filter((t) => t.status === "open").forEach((t) => addYmd(dots, t.due_at_local, t.due_at));
  alarms
    .filter((a) => ACTIVE_ALARM_STATUSES.has(a.status))
    .forEach((a) => addYmd(dots, a.next_ring_local, a.next_ring_at));
  return dots;
}

function eventRangeMinutes(ev: ScheduleItem): [number, number] | null {
  const start = parseMinutes(ev.start_hhmm);
  if (start === null) return null;
  const end = parseMinutes(ev.end_hhmm ?? undefined) ?? start + 60;
  return [start, end];
}

function rangesOverlap(a: [number, number], b: [number, number]): boolean {
  return b[0] < a[1] && b[1] > a[0];
}

export function findOverlappingEventIds(daySchedule: ScheduleItem[]): Set<number> {
  const ids = new Set<number>();
  const timed = daySchedule
    .map((ev) => ({ id: ev.id, range: eventRangeMinutes(ev) }))
    .filter((entry): entry is { id: number; range: [number, number] } => entry.range !== null);

  for (let i = 0; i < timed.length; i += 1) {
    const a = timed[i]!;
    for (let j = i + 1; j < timed.length; j += 1) {
      const b = timed[j]!;
      if (rangesOverlap(a.range, b.range)) {
        ids.add(a.id);
        ids.add(b.id);
      }
    }
  }
  return ids;
}
