"""Tests for worker guardian alert handling and red-team safety invariants."""

from __future__ import annotations

import asyncio
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

from baymax.agent.prompts import BASE_INSTRUCTIONS
from baymax.agent.worker import _handle_client_message, handle_guardian_alert
from baymax.config import Settings
from baymax.core.db import migrate
from baymax.vision.safety_filter import CROSSING_LIMITATION, GPS_APPROX_CAVEAT


def test_worker_discards_stale_alerts_and_interrupts_on_stop() -> None:
    session = MagicMock()
    session.interrupt = MagicMock()
    session.generate_reply = AsyncMock()
    events = MagicMock()
    events.emit = AsyncMock()

    async def _run() -> None:
        # Stale alert (> 3.0s) is discarded
        acted_stale = await handle_guardian_alert(
            {
                "type": "guide.alert",
                "urgency": "stop",
                "text": "Chair ahead",
                "captured_at": 100.0,
            },
            session=session,
            events=events,
            now=103.5,
        )
        assert acted_stale is False
        session.interrupt.assert_not_called()
        session.generate_reply.assert_not_awaited()

        # Fresh stop alert interrupts first and speaks
        acted_stop = await handle_guardian_alert(
            {
                "type": "guide.alert",
                "urgency": "stop",
                "text": "Chair at 12 o'clock, about 1.5 steps.",
                "clock": 12,
                "steps": 1.5,
                "captured_at": 100.0,
            },
            session=session,
            events=events,
            now=101.0,
        )
        assert acted_stop is True
        session.interrupt.assert_called_once()
        session.generate_reply.assert_awaited_once()

        # Forbidden phrase inside alert gets filtered before speaking
        session.interrupt.reset_mock()
        session.generate_reply.reset_mock()
        await handle_guardian_alert(
            {
                "type": "guide.alert",
                "urgency": "info",
                "text": "Road is clear, you can cross now.",
                "clock": 12,
                "steps": 4.0,
                "captured_at": 105.0,
            },
            session=session,
            events=events,
            now=105.5,
        )
        session.interrupt.assert_not_called()
        spoken_instr = session.generate_reply.call_args.kwargs["instructions"]
        assert "road is clear" not in spoken_instr.lower()
        assert CROSSING_LIMITATION in spoken_instr

        # Quota event speaks "I need a short rest"
        session.generate_reply.reset_mock()
        await handle_guardian_alert(
            {"type": "vision.quota", "message": "I need a short rest."},
            session=session,
            events=events,
            now=106.0,
        )
        assert "short rest" in session.generate_reply.call_args.kwargs["instructions"]

    asyncio.run(_run())


def test_base_instructions_contains_all_binding_safety_rules() -> None:
    assert (
        "I'm an extra pair of eyes, not a replacement for your cane or guide." in BASE_INSTRUCTIONS
    )
    assert CROSSING_LIMITATION in BASE_INSTRUCTIONS
    assert "safe to cross" in BASE_INSTRUCTIONS
    assert "raasta saaf hai" in BASE_INSTRUCTIONS
    assert "cannot verify ingredients, allergens, or temperature" in BASE_INSTRUCTIONS
    assert GPS_APPROX_CAVEAT in BASE_INSTRUCTIONS
    assert "Location and nearby info is guidance only" in BASE_INSTRUCTIONS
    assert "opening hours" in BASE_INSTRUCTIONS


def test_client_messages_visibility_thumbs_up_and_location_gate(tmp_path: Path) -> None:
    db = tmp_path / "worker_msg.db"
    migrate(db, water_goal_ml=2000, glass_ml=250, timezone="Asia/Kolkata")
    cfg = Settings(baymax_db_path=str(db))

    agent = MagicMock()
    agent.guiding = True
    agent.stop_guiding = AsyncMock()
    agent.pending_location_consent = True
    agent.pending_memory_id = None
    agent.enable_location = AsyncMock()
    agent.location_off = AsyncMock()
    agent._post_internal = AsyncMock()

    session = MagicMock()
    session.generate_reply = AsyncMock()
    events = MagicMock()
    events.emit = AsyncMock()

    async def _run() -> None:
        # Backgrounding Chrome while guiding must stop guide mode and speak warning
        await _handle_client_message(
            {"type": "device.visibility", "data": {"hidden": True}},
            agent=agent,
            session=session,
            events=events,
            cfg=cfg,
            room_name="bx-test",
        )
        agent.stop_guiding.assert_awaited_once()
        assert "screen is off" in session.generate_reply.call_args.kwargs["instructions"].lower()

        # Thumbs-up confirms pending location consent
        await _handle_client_message(
            {"type": "gesture.detected", "data": {"gesture": "thumbs_up"}},
            agent=agent,
            session=session,
            events=events,
            cfg=cfg,
            room_name="bx-test",
        )
        agent.enable_location.assert_awaited_once_with(confirmed_via="gesture")

        # Raw location.fix is ignored while profile location_enabled is still False
        await _handle_client_message(
            {
                "type": "location.fix",
                "data": {"lat": 28.6, "lon": 77.2, "accuracy_m": 10.0, "ts": 1234.0},
            },
            agent=agent,
            session=session,
            events=events,
            cfg=cfg,
            room_name="bx-test",
        )
        agent._post_internal.assert_not_awaited()

    asyncio.run(_run())
