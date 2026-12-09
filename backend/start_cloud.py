"""Combined cloud entrypoint: runs FastAPI backend and LiveKit Gemini agent worker together."""

from __future__ import annotations

import contextlib
import logging
import os
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("baymax.cloud")


def resolve_cloud_db_path(
    environ: dict[str, str] | None = None, *, data_dir: Path = Path("/data")
) -> Path:
    """Choose BAYMAX_DB_PATH (defaulting to /data/baymax.db when /data exists) and ensure parent dir."""
    src = environ if environ is not None else os.environ
    raw = src.get("BAYMAX_DB_PATH", "").strip()
    if not raw:
        raw = str(data_dir / "baymax.db") if data_dir.is_dir() else "./baymax.db"
    db_path = Path(raw)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    return db_path


def _wait_for_health(port: str, api_proc: subprocess.Popen[bytes], timeout_s: float = 20.0) -> None:
    url = f"http://127.0.0.1:{port}/api/health"
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if api_proc.poll() is not None:
            raise RuntimeError(f"FastAPI exited early with code {api_proc.returncode}")
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status < 500:
                    return
        except (urllib.error.URLError, TimeoutError, OSError):
            time.sleep(0.3)
    logger.warning("%s not ready within %ss; starting worker anyway.", url, timeout_s)


def _touch_heartbeat(hb_path: Path) -> None:
    with contextlib.suppress(OSError):
        hb_path.write_text(f"{time.time():.3f}", encoding="utf-8")


def _clear_heartbeat(hb_path: Path) -> None:
    with contextlib.suppress(OSError):
        hb_path.unlink(missing_ok=True)


def main() -> int:
    port = os.getenv("PORT", "8000").strip() or "8000"
    env = os.environ.copy()
    db_path = resolve_cloud_db_path(env)
    env["BAYMAX_DB_PATH"] = str(db_path)
    env["BACKEND_URL"] = f"http://127.0.0.1:{port}"
    env.setdefault("PYTHONUNBUFFERED", "1")

    hb_raw = env.get("BAYMAX_WORKER_HEARTBEAT", "").strip()
    hb_path = Path(hb_raw) if hb_raw else Path(tempfile.gettempdir()) / "baymax-worker.hb"
    env["BAYMAX_WORKER_HEARTBEAT"] = str(hb_path)
    _clear_heartbeat(hb_path)

    api_cmd = [
        sys.executable,
        "-m",
        "uvicorn",
        "baymax.api.main:app",
        "--host",
        "0.0.0.0",
        "--port",
        port,
    ]
    worker_cmd = [sys.executable, "-m", "baymax.agent.worker", "start"]

    logger.info("Starting FastAPI backend on 0.0.0.0:%s (db=%s)...", port, db_path)
    api_proc = subprocess.Popen(api_cmd, env=env)
    _wait_for_health(port, api_proc)

    logger.info("Starting LiveKit Gemini agent worker (start mode)...")
    worker_proc = subprocess.Popen(worker_cmd, env=env)
    _touch_heartbeat(hb_path)

    procs = [api_proc, worker_proc]

    def _shutdown(*_args: object) -> None:
        _clear_heartbeat(hb_path)
        for p in procs:
            if p.poll() is None:
                p.terminate()
        for p in procs:
            try:
                p.wait(timeout=8)
            except subprocess.TimeoutExpired:
                p.kill()

    signal.signal(signal.SIGINT, _shutdown)
    signal.signal(signal.SIGTERM, _shutdown)

    try:
        while True:
            for p in procs:
                code = p.poll()
                if code is not None:
                    logger.error(
                        "Child process PID %s exited with code %s; exiting non-zero for restart.",
                        p.pid,
                        code,
                    )
                    _shutdown()
                    return code if code != 0 else 1
            _touch_heartbeat(hb_path)
            time.sleep(2.0)
    finally:
        _shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
