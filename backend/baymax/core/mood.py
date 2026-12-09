"""Pure SQLite mood logging service."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from baymax.core.db import session_scope
from baymax.core.water import local_day_utc_bounds


def log_mood(
    db_path: str,
    *,
    score: int,
    label: str,
    note: str | None = None,
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Log an emotional check-in (note only when user agreed)."""
    if not (1 <= score <= 5):
        raise ValueError("score must be between 1 and 5")
    clean_label = label.strip() or "neutral"
    ts = (now_utc or datetime.now(UTC)).astimezone(UTC).isoformat()
    with session_scope(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO mood_logs (user_id, score, label, note, logged_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (user_id, score, clean_label, note.strip() if note else None, ts),
        )
        mood_id = int(cur.lastrowid or 0)
    return {"id": mood_id, "score": score, "label": clean_label, "logged_at": ts}


def list_moods_today(
    db_path: str,
    *,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> list[dict[str, Any]]:
    """Return mood entries for today's local calendar day."""
    start_iso, end_iso = local_day_utc_bounds(tz_name, now_utc=now_utc)
    with session_scope(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, score, label, note, logged_at
            FROM mood_logs
            WHERE user_id = ? AND logged_at >= ? AND logged_at < ?
            ORDER BY logged_at ASC
            """,
            (user_id, start_iso, end_iso),
        ).fetchall()
    return [
        {
            "id": int(r["id"]),
            "score": int(r["score"]),
            "label": r["label"],
            "note": r["note"],
            "logged_at": r["logged_at"],
        }
        for r in rows
    ]
