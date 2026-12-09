"""Pure SQLite schedule service (calendar items, overlap checks, range queries, pre-reminders)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from baymax.core.db import session_scope


def _parse_iso(raw: str, tz_name: str) -> datetime:
    tz = ZoneInfo(tz_name)
    dt = datetime.fromisoformat(raw.strip())
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=tz)
    return dt.astimezone(UTC)


def _format_event(row: Any, tz_name: str) -> dict[str, Any]:
    tz = ZoneInfo(tz_name)
    starts = datetime.fromisoformat(row["starts_at"]).astimezone(tz)
    ends_iso = row["ends_at"]
    ends_local = (
        datetime.fromisoformat(ends_iso).astimezone(tz).strftime("%H:%M") if ends_iso else None
    )
    return {
        "id": int(row["id"]),
        "title": row["title"],
        "starts_at": row["starts_at"],
        "ends_at": ends_iso,
        "starts_at_local": starts.strftime("%Y-%m-%d %H:%M %Z"),
        "start_hhmm": starts.strftime("%H:%M"),
        "end_hhmm": ends_local,
        "location": row["location"],
        "notes": row["notes"],
        "remind_before_min": int(row["remind_before_min"] or 0),
        "status": row["status"],
    }


def add_event(
    db_path: str,
    *,
    title: str,
    starts_at: str,
    ends_at: str | None = None,
    location: str | None = None,
    notes: str | None = None,
    remind_before_min: int = 15,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Create a schedule item and detect any overlapping active events."""
    clean_title = (title or "").strip()
    if not clean_title:
        raise ValueError("Event title cannot be empty.")

    start_utc = _parse_iso(starts_at, tz_name)
    end_utc = _parse_iso(ends_at, tz_name) if ends_at else None
    if end_utc is not None and end_utc <= start_utc:
        raise ValueError("Event end time must be after start time.")
    eff_end_utc = end_utc or (start_utc + timedelta(minutes=60))

    start_iso = start_utc.isoformat()
    end_iso = end_utc.isoformat() if end_utc else None
    created_iso = (now_utc or datetime.now(UTC)).astimezone(UTC).isoformat()

    overlaps: list[dict[str, Any]] = []
    with session_scope(db_path) as conn:
        existing = conn.execute(
            """
            SELECT * FROM schedule_items
            WHERE user_id = ? AND status = 'active'
            ORDER BY starts_at ASC
            """,
            (user_id,),
        ).fetchall()
        for ex in existing:
            ex_start = datetime.fromisoformat(ex["starts_at"]).astimezone(UTC)
            ex_end = (
                datetime.fromisoformat(ex["ends_at"]).astimezone(UTC)
                if ex["ends_at"]
                else (ex_start + timedelta(minutes=60))
            )
            if ex_start < eff_end_utc and ex_end > start_utc:
                overlaps.append(_format_event(ex, tz_name))

        cur = conn.execute(
            """
            INSERT INTO schedule_items
              (user_id, title, starts_at, ends_at, location, notes, remind_before_min, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)
            """,
            (
                user_id,
                clean_title,
                start_iso,
                end_iso,
                location.strip() if location else None,
                notes.strip() if notes else None,
                max(0, min(240, int(remind_before_min))),
                created_iso,
            ),
        )
        new_id = int(cur.lastrowid or 0)
        row = conn.execute("SELECT * FROM schedule_items WHERE id = ?", (new_id,)).fetchone()

    item = _format_event(row, tz_name)
    item["overlaps"] = overlaps
    return item


def list_schedule(
    db_path: str,
    *,
    range_kind: str = "today",
    date_str: str | None = None,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> list[dict[str, Any]]:
    """List active schedule items for today, tomorrow, week, or YYYY-MM-DD date."""
    tz = ZoneInfo(tz_name)
    current = (now_utc or datetime.now(UTC)).astimezone(tz)
    base_day = datetime(current.year, current.month, current.day, tzinfo=tz)

    rk = (range_kind or "today").strip().lower()
    if date_str or rk not in {"today", "tomorrow", "week", "month", "date"}:
        # Support YYYY-MM-DD passed directly as range_kind or date_str
        target = (date_str or range_kind).strip()
        parsed_day = datetime.fromisoformat(target[:10]).replace(tzinfo=tz)
        win_start = datetime(parsed_day.year, parsed_day.month, parsed_day.day, tzinfo=tz)
        win_end = win_start + timedelta(days=1)
    elif rk == "tomorrow":
        win_start = base_day + timedelta(days=1)
        win_end = win_start + timedelta(days=1)
    elif rk == "week":
        win_start = base_day
        win_end = base_day + timedelta(days=7)
    elif rk == "month":
        win_start = base_day - timedelta(days=7)
        win_end = base_day + timedelta(days=45)
    else:
        win_start = base_day
        win_end = base_day + timedelta(days=1)

    start_iso = win_start.astimezone(UTC).isoformat()
    end_iso = win_end.astimezone(UTC).isoformat()

    with session_scope(db_path) as conn:
        rows = conn.execute(
            """
            SELECT * FROM schedule_items
            WHERE user_id = ? AND status = 'active' AND starts_at >= ? AND starts_at < ?
            ORDER BY starts_at ASC
            """,
            (user_id, start_iso, end_iso),
        ).fetchall()
    return [_format_event(r, tz_name) for r in rows]


def cancel_event(
    db_path: str,
    *,
    event_id: int,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
) -> dict[str, Any]:
    """Cancel a schedule item by id."""
    with session_scope(db_path) as conn:
        cur = conn.execute(
            "UPDATE schedule_items SET status = 'cancelled' WHERE id = ? AND user_id = ?",
            (event_id, user_id),
        )
        if cur.rowcount == 0:
            raise ValueError(f"Schedule item {event_id} not found.")
        row = conn.execute("SELECT * FROM schedule_items WHERE id = ?", (event_id,)).fetchone()
    return _format_event(row, tz_name)


def pop_due_pre_reminders(
    db_path: str,
    *,
    tz_name: str = "Asia/Kolkata",
    now_utc: datetime | None = None,
) -> list[dict[str, Any]]:
    """Return unnotified active schedule items whose remind_before_min window has started."""
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    now_iso = current.isoformat()
    due: list[dict[str, Any]] = []
    with session_scope(db_path) as conn:
        rows = conn.execute(
            """
            SELECT * FROM schedule_items
            WHERE status = 'active' AND remind_before_min > 0 AND notified_at IS NULL
              AND starts_at > ?
            ORDER BY starts_at ASC
            """,
            (now_iso,),
        ).fetchall()
        for r in rows:
            starts = datetime.fromisoformat(r["starts_at"]).astimezone(UTC)
            notify_at = starts - timedelta(minutes=int(r["remind_before_min"]))
            if current >= notify_at:
                conn.execute(
                    "UPDATE schedule_items SET notified_at = ? WHERE id = ?",
                    (now_iso, int(r["id"])),
                )
                item = _format_event(r, tz_name)
                item["minutes_until"] = max(1, round((starts - current).total_seconds() / 60.0))
                due.append(item)
    return due
