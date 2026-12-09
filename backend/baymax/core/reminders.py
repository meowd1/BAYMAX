"""Pure SQLite reminders service."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from baymax.core.db import session_scope


def set_reminder(
    db_path: str,
    *,
    title: str,
    remind_at_iso: str | None = None,
    in_minutes: int | None = None,
    repeat: str = "none",
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Create a pending reminder using either remind_at_iso (with tz) or in_minutes."""
    clean_title = title.strip()
    if not clean_title:
        raise ValueError("Reminder title cannot be empty.")
    if (remind_at_iso is None) == (in_minutes is None):
        raise ValueError("Specify exactly one of remind_at_iso or in_minutes.")
    if repeat not in {"none", "daily"}:
        raise ValueError("repeat must be 'none' or 'daily'.")

    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    if in_minutes is not None:
        if in_minutes <= 0:
            raise ValueError("Reminder time must be in the future.")
        due_utc = current + timedelta(minutes=in_minutes)
    else:
        assert remind_at_iso is not None
        parsed = datetime.fromisoformat(remind_at_iso)
        if parsed.tzinfo is None:
            raise ValueError("remind_at_iso must include a timezone offset.")
        due_utc = parsed.astimezone(UTC)
        if due_utc <= current:
            raise ValueError("Cannot set a reminder in the past.")

    due_iso = due_utc.isoformat()
    created_iso = current.isoformat()
    with session_scope(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO reminders (user_id, title, due_at, repeat, status, created_at)
            VALUES (?, ?, ?, ?, 'pending', ?)
            """,
            (user_id, clean_title, due_iso, repeat, created_iso),
        )
        rem_id = int(cur.lastrowid or 0)

    local_due = due_utc.astimezone(ZoneInfo(tz_name)).strftime("%Y-%m-%d %H:%M %Z")
    return {
        "id": rem_id,
        "title": clean_title,
        "due_at": due_iso,
        "due_at_local": local_due,
        "repeat": repeat,
        "status": "pending",
    }


def list_reminders(
    db_path: str,
    *,
    statuses: tuple[str, ...] = ("pending",),
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
) -> list[dict[str, Any]]:
    """Return reminders matching statuses ordered by due_at."""
    placeholders = ",".join("?" for _ in statuses)
    tz = ZoneInfo(tz_name)
    with session_scope(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT id, title, due_at, repeat, status, created_at, fired_at
            FROM reminders
            WHERE user_id = ? AND status IN ({placeholders})
            ORDER BY due_at ASC
            """,
            (user_id, *statuses),
        ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        due_dt = datetime.fromisoformat(r["due_at"]).astimezone(tz)
        out.append(
            {
                "id": int(r["id"]),
                "title": r["title"],
                "due_at": r["due_at"],
                "due_at_local": due_dt.strftime("%Y-%m-%d %H:%M %Z"),
                "repeat": r["repeat"],
                "status": r["status"],
                "created_at": r["created_at"],
                "fired_at": r["fired_at"],
            }
        )
    return out


def update_reminder_status(
    db_path: str,
    *,
    reminder_id: int,
    new_status: str,
    user_id: str = "demo",
) -> dict[str, Any]:
    """Transition reminder status to 'done' or 'cancelled'."""
    if new_status not in {"done", "cancelled"}:
        raise ValueError("new_status must be 'done' or 'cancelled'")
    with session_scope(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE reminders
            SET status = ?
            WHERE id = ? AND user_id = ?
            """,
            (new_status, reminder_id, user_id),
        )
        if cur.rowcount == 0:
            raise ValueError(f"Reminder {reminder_id} not found.")
    return {"id": reminder_id, "status": new_status}


def pop_due_reminders(
    db_path: str,
    *,
    now_utc: datetime | None = None,
    user_id: str = "demo",
) -> list[dict[str, Any]]:
    """Atomically select pending reminders with due_at <= now and mark them 'fired'."""
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    now_iso = current.isoformat()
    fired: list[dict[str, Any]] = []
    with session_scope(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, title, due_at, repeat
            FROM reminders
            WHERE user_id = ? AND status = 'pending' AND due_at <= ?
            ORDER BY due_at ASC
            """,
            (user_id, now_iso),
        ).fetchall()
        for r in rows:
            rem_id = int(r["id"])
            conn.execute(
                """
                UPDATE reminders
                SET status = 'fired', fired_at = ?
                WHERE id = ? AND status = 'pending'
                """,
                (now_iso, rem_id),
            )
            fired.append(
                {
                    "id": rem_id,
                    "title": r["title"],
                    "due_at": r["due_at"],
                    "repeat": r["repeat"],
                }
            )
            if r["repeat"] == "daily":
                next_due = (datetime.fromisoformat(r["due_at"]) + timedelta(days=1)).isoformat()
                conn.execute(
                    """
                    INSERT INTO reminders (user_id, title, due_at, repeat, status, created_at)
                    VALUES (?, ?, ?, 'daily', 'pending', ?)
                    """,
                    (user_id, r["title"], next_due, now_iso),
                )
    return fired
