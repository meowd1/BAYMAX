"""Tests for persona/safety prompts."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

from baymax.agent.prompts import BASE_INSTRUCTIONS, build_instructions
from baymax.config import Settings


def test_base_instructions_matches_docs_verbatim() -> None:
    doc_path = Path(__file__).resolve().parents[2] / "docs" / "04-PERSONA-AND-SAFETY.md"
    doc_text = doc_path.read_text(encoding="utf-8")
    start = doc_text.index("```text\n") + len("```text\n")
    end = doc_text.index("\n```", start)
    expected = doc_text[start:end]
    assert BASE_INSTRUCTIONS == expected


def test_build_instructions_includes_runtime_context() -> None:
    cfg = Settings(
        baymax_tz="Asia/Kolkata",
        emergency_number="112",
        ambulance_number="108",
        mental_health_helpline_name="Tele-MANAS",
        mental_health_helpline_number="14416",
        water_goal_ml=2000,
        glass_ml=250,
    )
    fixed_utc = datetime(2026, 12, 9, 6, 30, tzinfo=UTC)  # 12:00 IST
    text = build_instructions(
        cfg,
        now_utc=fixed_utc,
        water_total_ml=500,
        pending_reminders_count=2,
        memories=["Prefers warm water"],
    )
    assert "2026-12-09 12:00 IST" in text
    assert "112" in text
    assert "108" in text
    assert "Tele-MANAS 14416" in text
    assert "500 ml" in text
    assert "Pending reminders count: 2" in text
    assert "Prefers warm water" in text
