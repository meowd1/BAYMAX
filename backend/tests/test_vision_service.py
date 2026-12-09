"""Unit tests for VisionService RAM-only TTL, schemas, RPM cap, and 429 handling."""

from __future__ import annotations

import asyncio
import io
import json
from types import SimpleNamespace

import pytest
from PIL import Image

from baymax.config import Settings
from baymax.vision.schemas import HazardsResult
from baymax.vision.service import (
    VisionNoFrameError,
    VisionQuotaError,
    VisionService,
    resize_thumbnail_b64,
)


def _make_jpeg(
    color: tuple[int, int, int] = (200, 120, 40), size: tuple[int, int] = (640, 480)
) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="JPEG", quality=75)
    return buf.getvalue()


class _FakeModels:
    def __init__(self, payload: dict[str, object] | Exception) -> None:
        self._payload = payload
        self.calls = 0

    async def generate_content(self, **_kwargs):
        self.calls += 1
        if isinstance(self._payload, Exception):
            raise self._payload
        return SimpleNamespace(text=json.dumps(self._payload))


class _FakeGenAIClient:
    def __init__(self, payload: dict[str, object] | Exception) -> None:
        self.aio = SimpleNamespace(models=_FakeModels(payload))


def test_hazards_schema_has_no_safe_or_clear_fields() -> None:
    props = set(HazardsResult.model_fields.keys())
    assert "safe" not in props
    assert "clear" not in props
    assert {"items", "free_space_hint", "scene_quality", "captured_at"}.issubset(props)


def test_frame_ttl_discards_stale_frames() -> None:
    svc = VisionService(Settings(vision_frame_ttl_s=3.0))
    svc.ingest_frame("bx-TEST", _make_jpeg(), now=100.0)
    assert svc.get_fresh_frame("bx-TEST", now=102.5) is not None
    # Older than 3.0s -> discarded
    assert svc.get_fresh_frame("bx-TEST", now=103.5) is None
    assert svc.get_room("bx-TEST").latest_frame is None


def test_thumbnail_resizes_to_max_320() -> None:
    big = _make_jpeg(size=(800, 600))
    b64 = resize_thumbnail_b64(big, max_side=320)
    import base64

    with Image.open(io.BytesIO(base64.b64decode(b64))) as img:
        assert max(img.size) <= 320


def test_analyze_food_and_rpm_cap() -> None:
    payload = {
        "dishes": [
            {"name": "roti", "clock_position_on_plate": 9, "notes": ""},
            {"name": "sabzi", "clock_position_on_plate": 2, "notes": ""},
        ],
        "steam_or_hot_visible": True,
        "uncertainties": ["spice level"],
        "scene_quality": "ok",
        "captured_at": 0.0,
    }
    svc = VisionService(
        Settings(vision_rpm_cap=2, vision_analysis_min_interval_ms=0),
        client=_FakeGenAIClient(payload),
    )
    svc.ingest_frame("bx-1", _make_jpeg(), now=100.0)

    res1 = asyncio.run(svc.analyze("bx-1", "food", now=100.5))
    assert res1["task"] == "food"
    assert "roti at 9 o'clock" in res1["filtered_summary"]
    assert "cannot verify ingredients" in res1["filtered_summary"]

    # 2nd call ok, 3rd call hits RPM cap=2
    asyncio.run(svc.analyze("bx-1", "food", now=101.0))
    with pytest.raises(VisionQuotaError):
        asyncio.run(svc.analyze("bx-1", "food", now=101.5))


def test_analyze_handles_missing_frame_and_429() -> None:
    svc = VisionService(
        Settings(gemini_vision_fallback_model=""),
        client=_FakeGenAIClient(RuntimeError("429 RESOURCE_EXHAUSTED")),
    )
    with pytest.raises(VisionNoFrameError):
        asyncio.run(svc.analyze("bx-EMPTY", "describe", now=10.0))

    svc.ingest_frame("bx-429", _make_jpeg(), now=10.0)
    with pytest.raises(VisionQuotaError):
        asyncio.run(svc.analyze("bx-429", "describe", now=11.0))


class _ModelSwitchingModels:
    def __init__(self) -> None:
        self.called_models: list[str] = []

    async def generate_content(self, *, model: str, **_kwargs):
        self.called_models.append(model)
        if model == "gemini-3.8-flash":
            raise RuntimeError("429 RESOURCE_EXHAUSTED")
        return SimpleNamespace(
            text=json.dumps(
                {
                    "summary": "A coffee mug on a desk.",
                    "key_objects": ["mug"],
                    "scene_quality": "ok",
                    "captured_at": 0.0,
                }
            )
        )


def test_analyze_falls_back_on_429_and_cools_down_primary() -> None:
    models = _ModelSwitchingModels()
    svc = VisionService(
        Settings(
            gemini_vision_model="gemini-3.8-flash",
            gemini_vision_fallback_model="gemini-3.5-flash-lite",
            vision_analysis_min_interval_ms=0,
        ),
        client=SimpleNamespace(aio=SimpleNamespace(models=models)),
    )
    svc.ingest_frame("bx-FB", _make_jpeg(), now=100.0)
    res1 = asyncio.run(svc.analyze("bx-FB", "describe", now=100.5))
    assert "coffee mug" in res1["filtered_summary"]
    assert models.called_models == ["gemini-3.8-flash", "gemini-3.5-flash-lite"]

    # Second call skips cooled-down primary directly
    svc.ingest_frame("bx-FB", _make_jpeg((10, 20, 30)), now=101.0)
    res2 = asyncio.run(svc.analyze("bx-FB", "describe", now=101.5))
    assert "coffee mug" in res2["filtered_summary"]
    assert models.called_models == [
        "gemini-3.8-flash",
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash-lite",
    ]
