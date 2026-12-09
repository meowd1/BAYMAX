"""Measure observed backend RSS, JPEG frame sizes, route latencies, and safety filter cost."""

from __future__ import annotations

import base64
import ctypes
import io
import os
import statistics
import sys
import tempfile
import time
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from baymax.api.main import create_app
from baymax.config import get_settings
from baymax.vision.safety_filter import sanitize_vision_text
from baymax.vision.service import resize_thumbnail_b64


def _rss_mb() -> float:
    if sys.platform == "win32":

        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", ctypes.c_uint32),
                ("PageFaultCount", ctypes.c_uint32),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
        k32 = ctypes.windll.kernel32
        k32.GetCurrentProcess.restype = ctypes.c_void_p
        proc = k32.GetCurrentProcess()
        k32.K32GetProcessMemoryInfo.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(PROCESS_MEMORY_COUNTERS),
            ctypes.c_uint32,
        ]
        k32.K32GetProcessMemoryInfo(proc, ctypes.byref(counters), counters.cb)
        return counters.WorkingSetSize / (1024 * 1024)
    import resource

    # Linux reports kilobytes, macOS reports bytes
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return rss / (1024 * 1024 if sys.platform == "darwin" else 1024)


def _pct(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, round((p / 100.0) * (len(ordered) - 1))))
    return ordered[idx]


def main() -> None:
    # 1. Realistic 768x576 JPEG (client max side 768, q=0.7) & 320px judge thumbnail
    img = Image.new("RGB", (768, 576), (26, 48, 72))
    draw = ImageDraw.Draw(img)
    draw.rectangle((60, 80, 700, 500), outline=(46, 230, 197), width=4)
    draw.ellipse((250, 180, 520, 420), fill=(220, 230, 240))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=70)
    frame_bytes = buf.getvalue()

    t_thumb0 = time.perf_counter()
    thumb_b64 = resize_thumbnail_b64(frame_bytes, max_side=320)
    thumb_ms = (time.perf_counter() - t_thumb0) * 1000.0
    thumb_bytes = len(base64.b64decode(thumb_b64))

    # 2. Safety filter p50 / p95 over 1000 samples
    samples = [
        "Chair at 12 o'clock, about 2.5 steps away.",
        "Yes it is safe to cross right now, go ahead!",
        "Seedha chalo, raasta khula hai.",
        "A wooden table at 1 o'clock and doorway to the left.",
    ] * 250
    filter_ms: list[float] = []
    for text in samples:
        s0 = time.perf_counter()
        sanitize_vision_text(text)
        filter_ms.append((time.perf_counter() - s0) * 1000.0)

    # 3. Backend idle RSS vs simulated load RSS + route latencies
    with tempfile.TemporaryDirectory() as td:
        os.environ["BAYMAX_DB_PATH"] = str(Path(td) / "bench.db")
        os.environ["VISION_INTERNAL_SECRET"] = "bench-internal-secret-value-123456"
        get_settings.cache_clear()

        rss_idle_mb = _rss_mb()
        state_ms: list[float] = []
        frame_ms: list[float] = []
        frame_b64 = base64.b64encode(frame_bytes).decode("ascii")

        with TestClient(create_app()) as client:
            rss_app_ready_mb = _rss_mb()
            for _ in range(50):
                t0 = time.perf_counter()
                r1 = client.get("/api/state/today?room=bx-BENCH")
                state_ms.append((time.perf_counter() - t0) * 1000.0)
                assert r1.status_code == 200

                t1 = time.perf_counter()
                r2 = client.post(
                    "/api/vision/frame",
                    json={"room": "bx-BENCH", "image_b64": frame_b64},
                    headers={"X-Baymax-Secret": "bench-internal-secret-value-123456"},
                )
                frame_ms.append((time.perf_counter() - t1) * 1000.0)
                assert r2.status_code == 200
            rss_loaded_mb = _rss_mb()

        get_settings.cache_clear()

    print(f"frame_768_bytes={len(frame_bytes)} ({len(frame_bytes) / 1024:.1f} KB)")
    print(f"thumb_320_bytes={thumb_bytes} ({thumb_bytes / 1024:.1f} KB) encode_ms={thumb_ms:.2f}")
    print(
        f"safety_filter_1000: mean={statistics.mean(filter_ms):.4f}ms "
        f"p50={_pct(filter_ms, 50):.4f}ms p95={_pct(filter_ms, 95):.4f}ms"
    )
    print(
        f"rss_idle_mb={rss_idle_mb:.2f} rss_app_ready_mb={rss_app_ready_mb:.2f} rss_after_100req_mb={rss_loaded_mb:.2f}"
    )
    print(f"api_state_today_ms: p50={_pct(state_ms, 50):.2f} p95={_pct(state_ms, 95):.2f}")
    print(f"api_vision_frame_ms: p50={_pct(frame_ms, 50):.2f} p95={_pct(frame_ms, 95):.2f}")


if __name__ == "__main__":
    main()
