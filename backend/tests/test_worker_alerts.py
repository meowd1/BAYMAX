"""Tests for worker guardian alert handling and red-team safety invariants."""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock

from baymax.agent.prompts import BASE_INSTRUCTIONS
from baymax.agent.worker import handle_guardian_alert
from baymax.vision.safety_filter import CROSSING_LIMITATION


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
    assert "I'm an extra pair of eyes, not a replacement for your cane or guide." in BASE_INSTRUCTIONS
    assert CROSSING_LIMITATION in BASE_INSTRUCTIONS
    assert "safe to cross" in BASE_INSTRUCTIONS
    assert "raasta saaf hai" in BASE_INSTRUCTIONS
    assert "cannot verify ingredients, allergens, or temperature" in BASE_INSTRUCTIONS
