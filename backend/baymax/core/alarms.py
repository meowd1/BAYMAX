"""Pure SQLite foreground alarms service (rings audibly only while BAYMAX stays open)."""

from __future__ import annotations

import re
from datetime import UTC, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from baymax.core.db import session_scope

_WEEKDAYS = ("MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN")
_HHMM_RE = re.compile(r"^(\d{1,2}):(\d{2})(?:\s*(am|pm))?$", re.IGNORECASE)


def _normalize_repeat(repeat: str) -> str:
    clean = (repeat or "none").strip()
    low = clean.lower()
    if low in {"none", "once", ""}:
        return "none"
    if low in {"daily", "everyday"}:
        return "daily"
    if low in {"weekdays", "weekday"}:
        return "weekdays"
    if low in {"weekends", "weekend"}:
        return "weekends"
    if low.startswith("days:"):
        raw_days = [d.strip().upper()[:3] for d in clean[5:].split(",") if d.strip()]
        valid = [d for d in raw_days if d in _WEEKDAYS]
        if not valid:
            raise ValueError("days: repeat must include valid weekdays like days:MON,WED,FRI.")
        deduped = sorted(set(valid), key=_WEEKDAYS.index)
        return "days:" + ",".join(deduped)
    raise ValueError("repeat must be 'none', 'daily', 'weekdays', 'weekends', or 'days:MON,TUE'.")


def _allowed_weekdays(repeat: str) -> set[int]:
    if repeat == "daily":
        return set(range(7))
    if repeat == "weekdays":
        return {0, 1, 2, 3, 4}
    if repeat == "weekends":
        return {5, 6}
    if repeat.startswith("days:"):
        days = repeat[5:].split(",")
        return {_WEEKDAYS.index(d) for d in days if d in _WEEKDAYS}
    return set(range(7))


def parse_alarm_time(
    time_iso_or_hhmm: str,
    *,
    tz_name: str = "Asia/Kolkata",
    now_utc: datetime | None = None,
) -> tuple[str, datetime | None]:
    """Parse HH:MM (optional AM/PM) or ISO timestamp into (HH:MM 24h local, optional explicit UTC)."""
    raw = (time_iso_or_hhmm or "").strip()
    if not raw:
        raise ValueError("Alarm time cannot be empty.")

    m = _HHMM_RE.match(raw)
    if m:
        hour = int(m.group(1))
        minute = int(m.group(2))
        ampm = (m.group(3) or "").lower()
        if ampm:
            if not (1 <= hour <= 12):
                raise ValueError("Invalid 12-hour time.")
            is_midnight_or_noon = hour == 12
            hour = (
                (0 if is_midnight_or_noon else hour)
                if ampm == "am"
                else (12 if is_midnight_or_noon else hour + 12)
            )
        if not (0 <= hour <= 23 and 0 <= minute <= 59):
            raise ValueError("Hour must be 0-23 and minute 0-59.")
        return f"{hour:02d}:{minute:02d}", None

    tz = ZoneInfo(tz_name)
    parsed = datetime.fromisoformat(raw)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=tz)
    local_dt = parsed.astimezone(tz)
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    if parsed.astimezone(UTC) <= current - timedelta(seconds=5):
        raise ValueError("Cannot set a one-time alarm in the past.")
    return local_dt.strftime("%H:%M"), parsed.astimezone(UTC)


def compute_next_occurrence(
    time_of_day: str,
    repeat: str,
    *,
    after_utc: datetime,
    tz_name: str = "Asia/Kolkata",
) -> datetime:
    """Compute the next UTC occurrence matching time_of_day (HH:MM in tz_name) and repeat rule."""
    tz = ZoneInfo(tz_name)
    parts = time_of_day.split(":")
    hour, minute = int(parts[0]), int(parts[1])
    local_after = after_utc.astimezone(tz)
    allowed = _allowed_weekdays(repeat)

    for offset in range(8):
        cand_date = local_after.date() + timedelta(days=offset)
        if cand_date.weekday() not in allowed:
            continue
        cand_local = datetime.combine(cand_date, time(hour=hour, minute=minute), tzinfo=tz)
        cand_utc = cand_local.astimezone(UTC)
        if cand_utc > after_utc:
            return cand_utc
    return (local_after + timedelta(days=1)).astimezone(UTC)


def _format_row(row: Any, tz_name: str) -> dict[str, Any]:
    tz = ZoneInfo(tz_name)
    next_ring_at = row["next_ring_at"]
    next_ring_local = None
    if next_ring_at:
        next_ring_local = (
            datetime.fromisoformat(next_ring_at).astimezone(tz).strftime("%Y-%m-%d %H:%M %Z")
        )
    snooze_until = row["snooze_until"]
    snooze_local = None
    if snooze_until:
        snooze_local = (
            datetime.fromisoformat(snooze_until).astimezone(tz).strftime("%Y-%m-%d %H:%M %Z")
        )
    return {
        "id": int(row["id"]),
        "label": row["label"],
        "time_of_day": row["time_of_day"],
        "repeat": row["repeat"],
        "next_ring_at": next_ring_at,
        "next_ring_local": next_ring_local,
        "status": row["status"],
        "snooze_until": snooze_until,
        "snooze_until_local": snooze_local,
        "auto_snoozed_count": int(row["auto_snoozed_count"] or 0),
    }


def set_alarm(
    db_path: str,
    *,
    time_iso_or_hhmm: str,
    label: str | None = None,
    repeat: str = "none",
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Create an active foreground alarm."""
    norm_repeat = _normalize_repeat(repeat)
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    time_of_day, explicit_utc = parse_alarm_time(time_iso_or_hhmm, tz_name=tz_name, now_utc=current)
    clean_label = (label or "Alarm").strip() or "Alarm"

    if explicit_utc is not None and norm_repeat == "none":
        ring_utc = explicit_utc
    else:
        ring_utc = compute_next_occurrence(
            time_of_day, norm_repeat, after_utc=current, tz_name=tz_name
        )

    created_iso = current.isoformat()
    ring_iso = ring_utc.isoformat()
    with session_scope(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO alarms (user_id, label, time_of_day, repeat, next_ring_at, status, created_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?)
            """,
            (user_id, clean_label, time_of_day, norm_repeat, ring_iso, created_iso),
        )
        alarm_id = int(cur.lastrowid or 0)
        row = conn.execute("SELECT * FROM alarms WHERE id = ?", (alarm_id,)).fetchone()
    return _format_row(row, tz_name)


def list_alarms(
    db_path: str,
    *,
    include_inactive: bool = False,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
) -> list[dict[str, Any]]:
    """Return scheduled alarms ordered by next ring time."""
    query = "SELECT * FROM alarms WHERE user_id = ?"
    if not include_inactive:
        query += " AND status IN ('active', 'ringing', 'snoozed')"
    query += " ORDER BY COALESCE(snooze_until, next_ring_at) ASC, id ASC"
    with session_scope(db_path) as conn:
        rows = conn.execute(query, (user_id,)).fetchall()
    return [_format_row(r, tz_name) for r in rows]


def cancel_alarm(
    db_path: str,
    *,
    alarm_id: int,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
) -> dict[str, Any]:
    """Cancel an alarm by id."""
    with session_scope(db_path) as conn:
        cur = conn.execute(
            "UPDATE alarms SET status = 'cancelled', snooze_until = NULL WHERE id = ? AND user_id = ?",
            (alarm_id, user_id),
        )
        if cur.rowcount == 0:
            raise ValueError(f"Alarm {alarm_id} not found.")
        row = conn.execute("SELECT * FROM alarms WHERE id = ?", (alarm_id,)).fetchone()
    return _format_row(row, tz_name)


def pop_due_alarms(
    db_path: str,
    *,
    tz_name: str = "Asia/Kolkata",
    now_utc: datetime | None = None,
) -> list[dict[str, Any]]:
    """Transition due active/snoozed alarms to 'ringing' and return them."""
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    now_iso = current.isoformat()
    due: list[dict[str, Any]] = []
    with session_scope(db_path) as conn:
        rows = conn.execute(
            """
            SELECT * FROM alarms
            WHERE (status = 'active' AND next_ring_at <= ?)
               OR (status = 'snoozed' AND snooze_until <= ?)
            ORDER BY COALESCE(snooze_until, next_ring_at) ASC
            """,
            (now_iso, now_iso),
        ).fetchall()
        for r in rows:
            conn.execute(
                """
                UPDATE alarms
                SET status = 'ringing', next_ring_at = ?, snooze_until = NULL
                WHERE id = ?
                """,
                (now_iso, int(r["id"])),
            )
            updated = conn.execute("SELECT * FROM alarms WHERE id = ?", (int(r["id"]),)).fetchone()
            due.append(_format_row(updated, tz_name))
    return due


def snooze_alarm(
    db_path: str,
    *,
    alarm_id: int | None = None,
    minutes: int = 5,
    max_auto_snoozes: int = 3,
    is_auto: bool = False,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Snooze an active/ringing alarm for N minutes (or dismiss if auto-snooze cap hit)."""
    mins = max(1, min(60, int(minutes)))
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    with session_scope(db_path) as conn:
        if alarm_id is not None:
            row = conn.execute(
                "SELECT * FROM alarms WHERE id = ? AND user_id = ?", (alarm_id, user_id)
            ).fetchone()
        else:
            row = conn.execute(
                """
                SELECT * FROM alarms
                WHERE user_id = ? AND status IN ('ringing', 'snoozed', 'active')
                ORDER BY CASE status WHEN 'ringing' THEN 0 WHEN 'snoozed' THEN 1 ELSE 2 END, id DESC
                LIMIT 1
                """,
                (user_id,),
            ).fetchone()
        if row is None:
            raise ValueError("No ringing or active alarm found to snooze.")

        aid = int(row["id"])
        auto_count = int(row["auto_snoozed_count"] or 0)
        should_dismiss = is_auto and auto_count >= max_auto_snoozes
        if not should_dismiss:
            next_auto = auto_count + 1 if is_auto else auto_count
            snooze_iso = (current + timedelta(minutes=mins)).isoformat()
            conn.execute(
                """
                UPDATE alarms
                SET status = 'snoozed', snooze_until = ?, auto_snoozed_count = ?
                WHERE id = ?
                """,
                (snooze_iso, next_auto, aid),
            )
            updated = conn.execute("SELECT * FROM alarms WHERE id = ?", (aid,)).fetchone()
            return _format_row(updated, tz_name)

    return dismiss_alarm(db_path, alarm_id=aid, tz_name=tz_name, user_id=user_id, now_utc=current)


def dismiss_alarm(
    db_path: str,
    *,
    alarm_id: int | None = None,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Dismiss an alarm (reschedules to next occurrence automatically if repeating)."""
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    with session_scope(db_path) as conn:
        if alarm_id is not None:
            row = conn.execute(
                "SELECT * FROM alarms WHERE id = ? AND user_id = ?", (alarm_id, user_id)
            ).fetchone()
        else:
            row = conn.execute(
                """
                SELECT * FROM alarms
                WHERE user_id = ? AND status IN ('ringing', 'snoozed', 'active')
                ORDER BY CASE status WHEN 'ringing' THEN 0 WHEN 'snoozed' THEN 1 ELSE 2 END, id DESC
                LIMIT 1
                """,
                (user_id,),
            ).fetchone()
        if row is None:
            raise ValueError("No alarm found to dismiss.")

        aid = int(row["id"])
        repeat = str(row["repeat"])
        if repeat != "none":
            next_dt = compute_next_occurrence(
                str(row["time_of_day"]), repeat, after_utc=current, tz_name=tz_name
            )
            conn.execute(
                """
                UPDATE alarms
                SET status = 'active', next_ring_at = ?, snooze_until = NULL, auto_snoozed_count = 0
                WHERE id = ?
                """,
                (next_dt.isoformat(), aid),
            )
        else:
            conn.execute(
                """
                UPDATE alarms
                SET status = 'dismissed', snooze_until = NULL, auto_snoozed_count = 0
                WHERE id = ?
                """,
                (aid,),
            )
        updated = conn.execute("SELECT * FROM alarms WHERE id = ?", (aid,)).fetchone()
    return _format_row(updated, tz_name)


def auto_snooze_expired_ringing(
    db_path: str,
    *,
    max_ring_seconds: int = 120,
    max_auto_snoozes: int = 3,
    tz_name: str = "Asia/Kolkata",
    now_utc: datetime | None = None,
) -> list[dict[str, Any]]:
    """Auto-snooze alarms ringing >= max_ring_seconds (or dismiss after max_auto_snoozes)."""
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    cutoff_iso = (current - timedelta(seconds=max_ring_seconds)).isoformat()
    with session_scope(db_path) as conn:
        rows = conn.execute(
            "SELECT id, user_id FROM alarms WHERE status = 'ringing' AND next_ring_at <= ?",
            (cutoff_iso,),
        ).fetchall()

    results: list[dict[str, Any]] = []
    for r in rows:
        res = snooze_alarm(
            db_path,
            alarm_id=int(r["id"]),
            minutes=5,
            max_auto_snoozes=max_auto_snoozes,
            is_auto=True,
            tz_name=tz_name,
            user_id=str(r["user_id"]),
            now_utc=current,
        )
        results.append(res)
    return results
