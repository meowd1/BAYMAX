"""Pure SQLite event-log helpers (metadata only; never stores images or raw audio)."""

from __future__ import annotations

import json
import time
from typing import Any

from baymax.core.db import session_scope


def append_event(
    db_path: str,
    *,
    session_id: str,
    seq: int,
    event_type: str,
    data: dict[str, Any],
    ts: int | None = None,
) -> int:
    """Append a protocol event to the SQLite events table and return its timestamp ms."""
    timestamp_ms = ts if ts is not None else int(time.time() * 1000)
    payload = json.dumps(data, ensure_ascii=False)
    with session_scope(db_path) as conn:
        conn.execute(
            """
            INSERT INTO events (session_id, seq, ts, type, data)
            VALUES (?, ?, ?, ?, ?)
            """,
            (session_id, seq, timestamp_ms, event_type, payload),
        )
    return timestamp_ms


def list_events(
    db_path: str,
    *,
    session_id: str | None = None,
    limit: int = 50,
) -> list[dict[str, Any]]:
    """Return recent events ordered newest-last."""
    with session_scope(db_path) as conn:
        if session_id:
            rows = conn.execute(
                """
                SELECT id, session_id, seq, ts, type, data
                FROM events
                WHERE session_id = ?
                ORDER BY id DESC
                LIMIT ?
                """,
                (session_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT id, session_id, seq, ts, type, data
                FROM events
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
    result: list[dict[str, Any]] = []
    for row in reversed(rows):
        result.append(
            {
                "id": row["id"],
                "session_id": row["session_id"],
                "seq": row["seq"],
                "ts": row["ts"],
                "type": row["type"],
                "data": json.loads(row["data"] or "{}"),
            }
        )
    return result
