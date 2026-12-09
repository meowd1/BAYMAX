"""WebSocket vision ingest/broadcast and internal vision analysis routes."""

from __future__ import annotations

import base64
import json
import logging

from fastapi import APIRouter, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from baymax.api.tokens import verify_vision_token
from baymax.config import get_settings
from baymax.vision.guardian import GuardianManager, VisionHub, is_valid_internal_secret
from baymax.vision.service import VisionError, VisionNoFrameError, VisionQuotaError, VisionService

logger = logging.getLogger("baymax.routes_vision")
router = APIRouter()


class FrameUploadRequest(BaseModel):
    room: str
    image_b64: str
    mode: str = "wearable"
    facing: str = "rear"


class AnalyzeRequest(BaseModel):
    room: str
    task: str
    question: str | None = None


class GuideRequest(BaseModel):
    room: str
    active: bool


def _require_internal_auth(request: Request) -> None:
    cfg = get_settings()
    secret = request.headers.get("X-Baymax-Secret")
    if is_valid_internal_secret(cfg, secret):
        return
    client_host = request.client.host if request.client else ""
    if client_host in {"127.0.0.1", "::1", "localhost", "testclient"} and secret is None:
        return
    raise HTTPException(status_code=403, detail="Unauthorized internal vision request.")


@router.post("/api/vision/frame")
async def ingest_vision_frame_http(
    body: FrameUploadRequest, request: Request
) -> dict[str, bool]:
    """Internal RAM-only fallback frame upload when /ws/vision is unreachable (e.g. cloud proxy)."""
    _require_internal_auth(request)
    try:
        raw = base64.b64decode(body.image_b64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 image payload.") from exc
    if not raw or len(raw) > 750_000:
        raise HTTPException(status_code=400, detail="Frame size out of allowed range.")

    vision: VisionService = request.app.state.vision
    hub: VisionHub = request.app.state.vision_hub
    vision.set_client_hello(body.room, mode=body.mode, facing=body.facing)
    vision.ingest_frame(body.room, raw)
    await hub.broadcast_judge(body.room)
    return {"ok": True}


@router.post("/api/vision/analyze")
async def analyze_vision(body: AnalyzeRequest, request: Request) -> dict[str, object]:
    """Internal endpoint called by the agent's see() / assess_crossing() tools."""
    _require_internal_auth(request)
    vision: VisionService = request.app.state.vision
    hub: VisionHub = request.app.state.vision_hub
    try:
        out = await vision.analyze(
            body.room,
            body.task,
            body.question,
            bypass_min_interval=True,
        )
    except VisionNoFrameError as exc:
        raise HTTPException(status_code=404, detail=exc.message) from exc
    except VisionQuotaError as exc:
        raise HTTPException(status_code=429, detail=exc.message) from exc
    except VisionError as exc:
        raise HTTPException(status_code=400, detail=exc.message) from exc

    await hub.broadcast_judge(body.room, force_thumb=True)
    return out


@router.post("/api/vision/guide")
async def set_guide_mode(body: GuideRequest, request: Request) -> dict[str, bool]:
    """Internal endpoint called by start_guiding() / stop_guiding()."""
    _require_internal_auth(request)
    guardian: GuardianManager = request.app.state.guardian
    if body.active:
        active = await guardian.start(body.room)
    else:
        active = await guardian.stop(body.room)
    return {"active": active}


@router.websocket("/ws/vision")
async def ws_vision_ingest(
    websocket: WebSocket,
    room: str = Query(...),
    token: str = Query(...),
) -> None:
    """Phone -> backend JPEG frame stream + hello control messages (RAM only)."""
    cfg = get_settings()
    if not verify_vision_token(cfg, token, expected_room=room, expected_role="phone"):
        await websocket.close(code=4401, reason="Invalid vision token")
        return

    vision: VisionService = websocket.app.state.vision
    hub: VisionHub = websocket.app.state.vision_hub
    await websocket.accept()
    try:
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            if msg.get("bytes") is not None:
                data = msg["bytes"]
                if data:
                    vision.ingest_frame(room, data)
                    await hub.broadcast_judge(room)
            elif msg.get("text") is not None:
                try:
                    payload = json.loads(msg["text"])
                except json.JSONDecodeError:
                    continue
                if payload.get("type") == "hello":
                    vision.set_client_hello(
                        room,
                        mode=str(payload.get("mode", "wearable")),
                        facing=str(payload.get("facing", "rear")),
                    )
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("ws/vision error room=%s", room)


@router.websocket("/ws/agent")
async def ws_agent_alerts(
    websocket: WebSocket,
    room: str = Query(...),
    secret: str = Query(...),
) -> None:
    """Backend -> agent WebSocket for real-time GuardianLoop alerts and quota notices."""
    cfg = get_settings()
    if not is_valid_internal_secret(cfg, secret):
        await websocket.close(code=4403, reason="Forbidden")
        return

    hub: VisionHub = websocket.app.state.vision_hub
    await websocket.accept()
    hub.register_agent(room, websocket)
    try:
        while True:
            # Keep connection open and respond to ping/keepalives
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break
    except WebSocketDisconnect:
        pass
    finally:
        hub.unregister_agent(room, websocket)


@router.websocket("/ws/judge")
async def ws_judge_stream(
    websocket: WebSocket,
    room: str = Query(...),
    token: str = Query(...),
) -> None:
    """Backend -> judge read-only stream of <=320 px thumbnails + latest analysis + alerts."""
    cfg = get_settings()
    if not verify_vision_token(cfg, token, expected_room=room, expected_role="judge"):
        await websocket.close(code=4401, reason="Invalid judge token")
        return

    hub: VisionHub = websocket.app.state.vision_hub
    await websocket.accept()
    hub.register_judge(room, websocket)
    try:
        await websocket.send_json(hub.build_judge_snapshot(room, force_thumb=True))
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break
    except WebSocketDisconnect:
        pass
    finally:
        hub.unregister_judge(room, websocket)
