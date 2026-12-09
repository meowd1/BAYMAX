"""LiveKit JWT minting (audio+data only), pairing codes, and vision WS tokens.

Why this exists: Enforces audio-only LiveKit grants (`can_publish_sources=["microphone"]`),
single-use expiring pairing codes, and read-only judge tokens on every session.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import time
from dataclasses import dataclass
from datetime import timedelta

from livekit import api

from baymax.config import Settings

ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
PAIR_TTL_SECONDS = 600
VISION_TOKEN_TTL_SECONDS = 3600


@dataclass(slots=True)
class PairingRecord:
    room: str
    code: str
    created_at: float
    used: bool = False


class PairingStore:
    """In-memory single-use pairing codes with 10-minute expiry."""

    def __init__(self) -> None:
        self._codes: dict[str, PairingRecord] = {}

    def create(self, room: str, *, now: float | None = None) -> str:
        code = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(6))
        ts = now if now is not None else time.time()
        self._codes[room] = PairingRecord(room=room, code=code, created_at=ts, used=False)
        return code

    def consume(self, room: str, code: str, *, now: float | None = None) -> bool:
        rec = self._codes.get(room)
        if rec is None:
            return False
        ts = now if now is not None else time.time()
        if rec.used or (ts - rec.created_at) > PAIR_TTL_SECONDS:
            return False
        if not hmac.compare_digest(rec.code, code.upper().strip()):
            return False
        rec.used = True
        return True

    def exists(self, room: str) -> bool:
        return room in self._codes


def generate_room_name() -> str:
    """Generate a room name like bx-7K2F."""
    suffix = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(4))
    return f"bx-{suffix}"


def _vision_signing_key(settings: Settings) -> bytes:
    secret = settings.livekit_api_secret or settings.vision_internal_secret
    return secret.encode("utf-8")


def mint_vision_token(
    settings: Settings,
    *,
    room: str,
    role: str,
    ttl_s: int = VISION_TOKEN_TTL_SECONDS,
) -> str:
    """Create an HMAC-SHA256 signed token for /ws/vision or /ws/judge."""
    payload = {
        "room": room,
        "role": role,
        "exp": int(time.time()) + ttl_s,
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64 = raw.hex()
    sig = hmac.new(_vision_signing_key(settings), raw, hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_vision_token(
    settings: Settings,
    token: str,
    *,
    expected_room: str,
    expected_role: str,
) -> bool:
    """Verify HMAC signature, expiry, room, and role for a WS vision/judge token."""
    try:
        b64, sig = token.split(".", 1)
        raw = bytes.fromhex(b64)
        expected_sig = hmac.new(_vision_signing_key(settings), raw, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return False
        payload = json.loads(raw.decode("utf-8"))
    except (ValueError, json.JSONDecodeError):
        return False

    if payload.get("room") != expected_room:
        return False
    if payload.get("role") != expected_role:
        return False
    return int(payload.get("exp", 0)) >= int(time.time())


def mint_livekit_token(
    settings: Settings,
    *,
    room: str,
    role: str,
    include_dispatch: bool = True,
) -> tuple[str, str]:
    """Mint an audio+data-only LiveKit JWT for phone or judge.

    Never grants video publishing; judge cannot publish anything.
    Returns (jwt, identity).
    """
    rand = secrets.token_hex(3)
    identity = f"{role}-{rand}"

    if role == "judge":
        grants = api.VideoGrants(
            room_join=True,
            room=room,
            can_subscribe=True,
            can_publish=False,
            can_publish_data=False,
        )
    else:
        # Audio-only LiveKit: mic + data channel only, never camera video
        grants = api.VideoGrants(
            room_join=True,
            room=room,
            can_subscribe=True,
            can_publish=True,
            can_publish_data=True,
            can_publish_sources=["microphone"],
        )

    at = (
        api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
        .with_identity(identity)
        .with_grants(grants)
        .with_ttl(timedelta(seconds=3600))
    )

    if include_dispatch and role == "phone":
        at = at.with_room_config(
            api.RoomConfiguration(
                agents=[
                    api.RoomAgentDispatch(
                        agent_name=settings.baymax_agent_name,
                        metadata=json.dumps({"room": room}),
                    )
                ]
            )
        )

    return at.to_jwt(), identity


async def ensure_agent_dispatched(settings: Settings, room: str) -> None:
    """Explicitly dispatch the agent if the room already exists (e.g. judge joined first)."""
    if not settings.has_livekit:
        return
    lkapi = api.LiveKitAPI(
        url=settings.livekit_url,
        api_key=settings.livekit_api_key,
        api_secret=settings.livekit_api_secret,
    )
    try:
        await lkapi.agent_dispatch.create_dispatch(
            api.CreateAgentDispatchRequest(
                agent_name=settings.baymax_agent_name,
                room=room,
                metadata=json.dumps({"room": room}),
            )
        )
    finally:
        await lkapi.aclose()
