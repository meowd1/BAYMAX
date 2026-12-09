"""Pure SQLite profile flags (location consent and proactive suggestion opt-in)."""

from __future__ import annotations

from baymax.core.db import session_scope


def get_profile_flags(db_path: str, *, user_id: str = "demo") -> dict[str, bool]:
    """Return consent flags for location and proactive suggestions."""
    with session_scope(db_path) as conn:
        row = conn.execute(
            "SELECT location_enabled, proactive_suggestions FROM profile WHERE user_id = ?",
            (user_id,),
        ).fetchone()
    if row is None:
        return {"location_enabled": False, "proactive_suggestions": False}
    return {
        "location_enabled": bool(row["location_enabled"]),
        "proactive_suggestions": bool(row["proactive_suggestions"]),
    }


def set_location_enabled(db_path: str, enabled: bool, *, user_id: str = "demo") -> bool:
    """Persist consent-gated location_enabled boolean (never stores coordinates)."""
    with session_scope(db_path) as conn:
        conn.execute(
            "UPDATE profile SET location_enabled = ? WHERE user_id = ?",
            (1 if enabled else 0, user_id),
        )
    return enabled


def set_proactive_suggestions(db_path: str, enabled: bool, *, user_id: str = "demo") -> bool:
    """Persist opt-in for proactive location-based suggestions."""
    with session_scope(db_path) as conn:
        conn.execute(
            "UPDATE profile SET proactive_suggestions = ? WHERE user_id = ?",
            (1 if enabled else 0, user_id),
        )
    return enabled
