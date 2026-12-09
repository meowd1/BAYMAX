"""Combined cloud entrypoint: runs FastAPI backend and LiveKit Gemini agent worker together."""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request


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
    print(f"Warning: {url} not ready within {timeout_s}s; starting worker anyway.", flush=True)


def main() -> int:
    port = os.getenv("PORT", "8000").strip() or "8000"
    env = os.environ.copy()
    env["BACKEND_URL"] = f"http://127.0.0.1:{port}"
    env.setdefault("PYTHONUNBUFFERED", "1")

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

    print(f"Starting FastAPI backend on 0.0.0.0:{port}...", flush=True)
    api_proc = subprocess.Popen(api_cmd, env=env)
    _wait_for_health(port, api_proc)

    print("Starting LiveKit Gemini agent worker (start mode)...", flush=True)
    worker_proc = subprocess.Popen(worker_cmd, env=env)

    procs = [api_proc, worker_proc]

    def _shutdown(*_args: object) -> None:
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
                    print(f"Child process PID {p.pid} exited with code {code}; shutting down.", flush=True)
                    _shutdown()
                    return code if code != 0 else 1
            time.sleep(1.0)
    finally:
        _shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
