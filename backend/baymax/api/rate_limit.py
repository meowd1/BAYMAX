"""In-memory sliding-window rate limiter and origin allow-list helpers."""

from __future__ import annotations

import re
import time
from collections import deque
from threading import Lock
from urllib.parse import urlparse

from baymax.config import Settings

_VERCEL_OR_TUNNEL_RE = re.compile(
    r"^https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vercel\.app|trycloudflare\.com)$",
    re.IGNORECASE,
)


def client_key_from_headers(client_host: str | None, x_forwarded_for: str | None) -> str:
    """Derive a stable per-client IP key without logging sensitive user identity."""
    if x_forwarded_for:
        first_hop = x_forwarded_for.split(",", 1)[0].strip()
        if first_hop:
            return first_hop
    return (client_host or "unknown").strip() or "unknown"


class SlidingWindowRateLimiter:
    """Thread-safe in-memory per-key sliding-window rate limiter with bounded buckets."""

    def __init__(self, *, max_keys: int = 2048) -> None:
        self._max_keys = max_keys
        self._hits: dict[tuple[str, str], deque[float]] = {}
        self._lock = Lock()

    def allow(
        self,
        bucket: str,
        key: str,
        *,
        limit: int,
        window_s: float = 60.0,
        now: float | None = None,
    ) -> bool:
        """Return True if under quota for (bucket, key) and record the hit; False otherwise."""
        ts = now if now is not None else time.monotonic()
        cutoff = ts - window_s
        composite = (bucket, key)
        with self._lock:
            q = self._hits.get(composite)
            if q is None:
                if len(self._hits) >= self._max_keys:
                    oldest_key = next(iter(self._hits))
                    self._hits.pop(oldest_key, None)
                q = deque()
                self._hits[composite] = q
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                return False
            q.append(ts)
            return True


def is_allowed_origin(origin: str | None, settings: Settings) -> bool:
    """Validate an HTTP/WebSocket Origin header against configured frontend origins."""
    if not origin:
        # Non-browser clients (CLI, tests without Origin header, server worker) omit Origin.
        return True
    cleaned = origin.strip().rstrip("/")
    allowed = {o.strip().rstrip("/") for o in settings.frontend_origin.split(",") if o.strip()}
    if cleaned in allowed:
        return True
    if _VERCEL_OR_TUNNEL_RE.match(cleaned):
        return True
    parsed = urlparse(cleaned)
    return parsed.scheme in {"http", "https"} and parsed.hostname in {
        "localhost",
        "127.0.0.1",
        "::1",
    }
