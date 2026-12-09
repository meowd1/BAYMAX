"""Unit tests for GuardianLoop cadence, stop priority, dedupe, and degraded handling."""

from __future__ import annotations

import asyncio
import io
import json
from types import SimpleNamespace

from PIL import Image

from baymax.config import Settings
from baymax.core.db import migrate
from baymax.core.events_log import list_events
from baymax.vision.guardian import GuardianManager, VisionHub
from baymax.vision.safety_filter import DEGRADED_STOP_LINE
from baymax.vision.service import VisionService


def _jpeg(color: tuple[int, int, int]) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (120, 90), color).save(buf, format="JPEG")
    return buf.getvalue()


class _SequenceFakeModels:
    def __init__(self, responses: list[dict[str, object]]) -> None:
        self._responses = responses
        self.calls = 0

    async def generate_content(self, **_kwargs):
        idx = min(self.calls, len(self._responses) - 1)
        self.calls += 1
        return SimpleNamespace(text=json.dumps(self._responses[idx]))


class _SequenceFakeClient:
    def __init__(self, responses: list[dict[str, object]]) -> None:
        self.aio = SimpleNamespace(models=_SequenceFakeModels(responses))


def test_guardian_stop_alert_and_degraded_repeat(tmp_path) -> None:
    db_path = str(tmp_path / "guardian.db")
    migrate(db_path)
    cfg = Settings(
        baymax_db_path=db_path,
        vision_analysis_min_interval_ms=1000,
        guide_alert_cooldown_ms=4000,
        vision_frame_ttl_s=3.0,
    )
    responses = [
        {
            "items": [
                {
                    "label": "chair",
                    "clock_position": 12,
                    "distance_steps_approx": 1.5,
                    "motion": "static",
                    "urgency": "caution",
                }
            ],
            "free_space_hint": "space toward 2 o'clock",
            "scene_quality": "ok",
            "captured_at": 0.0,
        },
        {
            "items": [],
            "free_space_hint": None,
            "scene_quality": "blurry",
            "captured_at": 0.0,
        },
    ]
    svc = VisionService(cfg, client=_SequenceFakeClient(responses))
    hub = VisionHub(svc, cfg)
    gm = GuardianManager(svc, hub, cfg)

    async def _run() -> None:
        svc.get_room("bx-G").guide_active = True
        svc.ingest_frame("bx-G", _jpeg((10, 20, 30)), now=100.0)
        alert = await gm.step_once("bx-G", now=100.5)
        assert alert is not None
        # Distance <= 2.0 steps upgrades to "stop"
        assert alert["urgency"] == "stop"
        assert "chair at 12 o'clock" in alert["text"].lower()

        # Unchanged frame is skipped
        assert await gm.step_once("bx-G", now=102.0) is None

        # Changed frame with blurry scene_quality triggers degraded stop-and-wait
        svc.ingest_frame("bx-G", _jpeg((250, 250, 250)), now=102.5)
        deg1 = await gm.step_once("bx-G", now=103.0)
        assert deg1 is not None
        assert deg1["text"] == DEGRADED_STOP_LINE

        # Within 10s repeat interval -> suppressed
        svc.ingest_frame("bx-G", _jpeg((240, 240, 240)), now=106.0)
        assert await gm.step_once("bx-G", now=106.5) is None

        # After 10s -> repeats degraded stop-and-wait
        svc.ingest_frame("bx-G", _jpeg((230, 230, 230)), now=113.5)
        deg2 = await gm.step_once("bx-G", now=114.0)
        assert deg2 is not None
        assert deg2["text"] == DEGRADED_STOP_LINE

    asyncio.run(_run())
    ev = list_events(db_path, session_id="bx-G")
    assert any(e["type"] == "guide.alert" and e["data"]["urgency"] == "stop" for e in ev)
