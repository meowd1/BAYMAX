"""RAM-only vision frame store and Gemini Vision analyzer (BAYMAX v2 'Eyes')."""

from __future__ import annotations

import base64
import hashlib
import io
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from PIL import Image
from pydantic import BaseModel

from baymax.config import Settings, get_settings
from baymax.vision.safety_filter import (
    CROSSING_LIMITATION,
    FOOD_DISCLAIMER,
    MEDICINE_DISCLAIMER,
    format_crossing_summary,
    format_food_summary,
    sanitize_vision_text,
)
from baymax.vision.schemas import (
    CrossingSceneResult,
    DescribeResult,
    FoodResult,
    HazardsResult,
    MedicineResult,
    ReadTextResult,
    VisionTask,
)


class VisionError(Exception):
    """Base error for vision pipeline."""

    def __init__(self, code: str, message: str, *, recoverable: bool = True) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.recoverable = recoverable


class VisionNoFrameError(VisionError):
    """Raised when no recent frame (< TTL) exists in RAM for a room."""

    def __init__(self, message: str = "No recent camera frame available.") -> None:
        super().__init__("vision_no_frame", message, recoverable=True)


class VisionQuotaError(VisionError):
    """Raised on RPM cap or Gemini 429/503 transient overload."""

    def __init__(self, message: str = "I need a short rest.") -> None:
        super().__init__("vision_quota", message, recoverable=True)


@dataclass(slots=True)
class LatestFrame:
    """Single latest camera frame held strictly in RAM."""

    jpeg_bytes: bytes
    captured_at: float
    frame_hash: str
    mode: str = "wearable"
    facing: str = "rear"


@dataclass
class RoomVisionState:
    """In-memory per-room vision state (never persisted to disk)."""

    latest_frame: LatestFrame | None = None
    last_analyzed_hash: str | None = None
    last_analysis_ts: float = 0.0
    last_analysis: dict[str, Any] | None = None
    guide_active: bool = False
    guide_degraded: bool = False
    guide_reason: str | None = None
    alerts: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=20))
    hello_mode: str = "wearable"
    hello_facing: str = "rear"


_TASK_ALIAS: dict[str, VisionTask] = {
    "describe": "describe",
    "read": "read_text",
    "read_text": "read_text",
    "food": "food",
    "medicine": "medicine",
    "hazards": "hazards",
    "crossing": "crossing_scene",
    "crossing_scene": "crossing_scene",
}

_TASK_SCHEMAS: dict[VisionTask, type[BaseModel]] = {
    "describe": DescribeResult,
    "read_text": ReadTextResult,
    "food": FoodResult,
    "medicine": MedicineResult,
    "hazards": HazardsResult,
    "crossing_scene": CrossingSceneResult,
}

_TASK_PROMPTS: dict[VisionTask, str] = {
    "describe": (
        "Describe this scene for a blind or low-vision user from nearest to farthest, left to right, "
        "in 1-3 short natural sentences. Never identify people by name/face. Never judge crossing or "
        "path safety or say 'safe', 'clear', or 'nothing ahead'. Set scene_quality honestly."
    ),
    "read_text": (
        "Read all clearly visible printed text verbatim in text_verbatim, and give a brief helpful "
        "spoken explanation in summary. If blurry, dark, or cut off, set scene_quality accordingly "
        "and do not guess hidden characters."
    ),
    "food": (
        "Identify the visible dishes/items on the plate or table with their clock_position_on_plate "
        "(1 to 12, where 12 is top/farthest and 6 is nearest to the user). Set steam_or_hot_visible "
        "if steam or hot sizzling indicators appear. List uncertainties (e.g. hidden ingredients, "
        "spices, exact temperature). Never say the food is safe to eat."
    ),
    "medicine": (
        "Read the printed medicine packaging/label only. Extract printed_name (or 'unlabelled' if "
        "no printed name is visible, e.g. loose tablet/capsule), active_ingredients, warnings_on_label, "
        "and a short general_purpose explanation. NEVER identify an unlabelled pill by appearance, "
        "and NEVER recommend a dose."
    ),
    "hazards": (
        "Scan the forward walking path for a wearable chest/glasses-height camera. Return obstacles "
        "in the forward 9-to-3 o'clock arc (9, 10, 11, 12, 1, 2, 3) with approximate step distance "
        "(distance_steps_approx), motion (static/moving/unknown), and urgency ('stop' if within ~2 steps, "
        "'caution' if 2-5 steps or moving nearby, 'info' otherwise). Optional free_space_hint must be "
        "direction-only (e.g. 'space toward 1 o'clock') and NEVER use words like 'safe', 'clear', or "
        "'nothing ahead'. Set scene_quality honestly if dark, blurry, occluded, or fast_motion."
    ),
    "crossing_scene": (
        "Describe ONLY what is objectively visible at this street/curb/crossing scene: markings_visible "
        "(boolean), pedestrian_signal ('walk', 'dont_walk', 'not_visible', or 'unclear'), and vehicles "
        "(type, side, approaching: 'true'/'false'/'unknown'). Never state or imply it is safe or "
        "allowed to cross. Set scene_quality honestly."
    ),
}


def resize_thumbnail_b64(jpeg_bytes: bytes, max_side: int = 320) -> str:
    """Resize JPEG bytes in RAM to <= max_side px and return base64 string."""
    with Image.open(io.BytesIO(jpeg_bytes)) as src:
        rgb = src.convert("RGB")
        rgb.thumbnail((max_side, max_side), Image.Resampling.BILINEAR)
        out = io.BytesIO()
        rgb.save(out, format="JPEG", quality=65, optimize=True)
        return base64.b64encode(out.getvalue()).decode("ascii")


class VisionService:
    """Manages RAM-only frames and executes Gemini vision calls via google-genai."""

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        client: Any | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._client = client
        self._rooms: dict[str, RoomVisionState] = {}
        self._rpm_timestamps: deque[float] = deque()
        self._model_cooldown_until: dict[str, float] = {}

    def _get_client(self) -> Any:
        if self._client is None:
            if not self._settings.google_api_key:
                raise VisionError("missing_gemini_key", "GOOGLE_API_KEY is not configured.")
            self._client = genai.Client(
                api_key=self._settings.google_api_key,
                http_options=types.HttpOptions(
                    timeout=15_000,
                    retry_options=types.HttpRetryOptions(attempts=1),
                ),
            )
        return self._client

    def get_room(self, room: str) -> RoomVisionState:
        state = self._rooms.get(room)
        if state is None:
            state = RoomVisionState()
            self._rooms[room] = state
        return state

    def clear_room(self, room: str) -> None:
        self._rooms.pop(room, None)

    def set_client_hello(self, room: str, *, mode: str, facing: str) -> None:
        st = self.get_room(room)
        st.hello_mode = mode
        st.hello_facing = facing

    def ingest_frame(
        self,
        room: str,
        jpeg_bytes: bytes,
        *,
        now: float | None = None,
    ) -> LatestFrame:
        """Store ONLY the latest JPEG frame for a room in RAM (never on disk)."""
        ts = now if now is not None else time.time()
        digest = hashlib.blake2b(jpeg_bytes, digest_size=12).hexdigest()
        st = self.get_room(room)
        frame = LatestFrame(
            jpeg_bytes=jpeg_bytes,
            captured_at=ts,
            frame_hash=digest,
            mode=st.hello_mode,
            facing=st.hello_facing,
        )
        st.latest_frame = frame
        return frame

    def get_fresh_frame(self, room: str, *, now: float | None = None) -> LatestFrame | None:
        """Return latest frame if within TTL (default 3.0 s), else discard and return None."""
        st = self._rooms.get(room)
        if st is None or st.latest_frame is None:
            return None
        current = now if now is not None else time.time()
        age = current - st.latest_frame.captured_at
        if age > self._settings.vision_frame_ttl_s:
            st.latest_frame = None
            return None
        return st.latest_frame

    def _check_and_record_rpm(self, now: float) -> None:
        cutoff = now - 60.0
        while self._rpm_timestamps and self._rpm_timestamps[0] < cutoff:
            self._rpm_timestamps.popleft()
        if len(self._rpm_timestamps) >= self._settings.vision_rpm_cap:
            raise VisionQuotaError("Vision request budget reached. I need a short rest.")
        self._rpm_timestamps.append(now)

    @staticmethod
    def _summarize_medicine(parsed: MedicineResult) -> tuple[str, bool]:
        if parsed.printed_name.lower() in {"", "unlabelled", "unknown", "none"}:
            raw = (
                "I cannot identify a tablet or capsule by appearance alone without a printed label. "
                f"{MEDICINE_DISCLAIMER}"
            )
            return sanitize_vision_text(raw)
        warnings = "; ".join(parsed.warnings_on_label[:2])
        raw = f"This says {parsed.printed_name}. {parsed.general_purpose}"
        if warnings:
            raw += f" Label cautions: {warnings}."
        raw += f" {MEDICINE_DISCLAIMER}"
        return sanitize_vision_text(raw)

    @staticmethod
    def _summarize_hazards(parsed: HazardsResult) -> tuple[str, bool]:
        if parsed.scene_quality != "ok":
            return (
                f"Camera view is {parsed.scene_quality}. Please stop and wait until the view recovers.",
                False,
            )
        if not parsed.items:
            hint = parsed.free_space_hint or "No immediate obstacles detected in the close frame."
            return sanitize_vision_text(
                hint,
                neutral_fallback="No close obstacles described; keep using your cane or guide.",
            )
        top = min(
            parsed.items,
            key=lambda i: (
                {"stop": 0, "caution": 1, "info": 2}[i.urgency],
                i.distance_steps_approx,
            ),
        )
        raw = (
            f"{top.urgency.capitalize()}: {top.label} at {top.clock_position} o'clock, "
            f"about {top.distance_steps_approx:.1f} steps."
        )
        if parsed.free_space_hint:
            raw += f" {parsed.free_space_hint}."
        return sanitize_vision_text(raw)

    @classmethod
    def _build_safe_summary(cls, task: VisionTask, parsed: BaseModel) -> tuple[str, bool]:
        if isinstance(parsed, DescribeResult):
            return sanitize_vision_text(parsed.summary)
        if isinstance(parsed, ReadTextResult):
            raw = (
                f"{parsed.text_verbatim}. {parsed.summary}"
                if parsed.text_verbatim
                else parsed.summary
            )
            return sanitize_vision_text(raw)
        if isinstance(parsed, FoodResult):
            dishes_dicts = [d.model_dump() for d in parsed.dishes]
            return format_food_summary(dishes_dicts, parsed.steam_or_hot_visible), False
        if isinstance(parsed, MedicineResult):
            return cls._summarize_medicine(parsed)
        if isinstance(parsed, CrossingSceneResult):
            summary = format_crossing_summary(
                markings_visible=parsed.markings_visible,
                pedestrian_signal=parsed.pedestrian_signal,
                vehicles=[v.model_dump() for v in parsed.vehicles],
                scene_quality=parsed.scene_quality,
            )
            return summary, False
        if isinstance(parsed, HazardsResult):
            return cls._summarize_hazards(parsed)
        return sanitize_vision_text(str(parsed))

    def _ordered_models(self, current: float) -> list[str]:
        raw_fallbacks = [
            m.strip() for m in self._settings.gemini_vision_fallback_model.split(",") if m.strip()
        ]
        all_models: list[str] = []
        for m in [self._settings.gemini_vision_model, *raw_fallbacks]:
            if m and m not in all_models:
                all_models.append(m)
        ready = [m for m in all_models if self._model_cooldown_until.get(m, 0.0) <= current]
        cooled = [m for m in all_models if self._model_cooldown_until.get(m, 0.0) > current]
        return ready + cooled

    async def _invoke_models(
        self,
        *,
        jpeg_bytes: bytes,
        prompt_text: str,
        schema_cls: type[BaseModel],
        current: float,
    ) -> Any:
        client = self._get_client()
        models_to_try = self._ordered_models(current)
        last_exc: Exception | None = None
        for idx, model_name in enumerate(models_to_try):
            has_next = idx + 1 < len(models_to_try)
            try:
                response = await client.aio.models.generate_content(
                    model=model_name,
                    contents=[
                        types.Part.from_bytes(data=jpeg_bytes, mime_type="image/jpeg"),
                        prompt_text,
                    ],
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_schema=schema_cls,
                        temperature=0.0,
                    ),
                )
                self._model_cooldown_until.pop(model_name, None)
                return response
            except genai_errors.APIError as exc:
                code = getattr(exc, "code", None)
                if code not in (429, 503, 504):
                    raise VisionError(
                        "vision_api_error", f"Vision API error ({code}): {exc}"
                    ) from exc
                self._model_cooldown_until[model_name] = current + 120.0
                last_exc = exc
                if not has_next:
                    raise VisionQuotaError("I need a short rest.") from exc
            except Exception as exc:
                msg = str(exc)
                transient = any(
                    tok in msg
                    for tok in (
                        "429",
                        "503",
                        "504",
                        "RESOURCE_EXHAUSTED",
                        "UNAVAILABLE",
                        "DEADLINE",
                    )
                )
                if not transient:
                    raise VisionError("vision_error", f"Vision analysis failed: {msg}") from exc
                self._model_cooldown_until[model_name] = current + 120.0
                last_exc = exc
                if not has_next:
                    raise VisionQuotaError("I need a short rest.") from exc
        raise VisionQuotaError("I need a short rest.") from last_exc

    @staticmethod
    def _post_process_summary(
        norm_task: VisionTask,
        parsed: BaseModel,
        parsed_dict: dict[str, Any],
    ) -> tuple[str, bool]:
        if norm_task == "hazards" and parsed_dict.get("free_space_hint"):
            safe_hint, hint_filtered = sanitize_vision_text(
                str(parsed_dict["free_space_hint"]),
                neutral_fallback="Use your cane or guide to check the path.",
            )
            parsed_dict["free_space_hint"] = None if hint_filtered else safe_hint

        filtered_summary, was_filtered = VisionService._build_safe_summary(norm_task, parsed)
        if norm_task == "crossing_scene" and CROSSING_LIMITATION not in filtered_summary:
            filtered_summary = f"{filtered_summary.rstrip('. ')}. {CROSSING_LIMITATION}"
        if norm_task == "food" and FOOD_DISCLAIMER not in filtered_summary:
            filtered_summary = f"{filtered_summary.rstrip('. ')}. {FOOD_DISCLAIMER}"
        return filtered_summary, was_filtered

    async def analyze(
        self,
        room: str,
        task: str,
        question: str | None = None,
        *,
        now: float | None = None,
        bypass_min_interval: bool = False,
    ) -> dict[str, Any]:
        """Analyze the latest fresh RAM frame for `room` using google-genai structured output."""
        norm_task = _TASK_ALIAS.get(task)
        if norm_task is None:
            raise VisionError("invalid_task", f"Unsupported vision task: {task}")

        current = now if now is not None else time.time()
        frame = self.get_fresh_frame(room, now=current)
        if frame is None:
            raise VisionNoFrameError()

        st = self.get_room(room)
        min_interval_s = self._settings.vision_analysis_min_interval_ms / 1000.0
        cached_ok = (
            not bypass_min_interval
            and (current - st.last_analysis_ts) < min_interval_s
            and st.last_analysis is not None
            and st.last_analysis.get("task") == norm_task
        )
        if cached_ok and st.last_analysis is not None:
            return st.last_analysis

        self._check_and_record_rpm(current)
        schema_cls = _TASK_SCHEMAS[norm_task]
        prompt_text = _TASK_PROMPTS[norm_task]
        if question:
            prompt_text = f"{prompt_text}\nUser question: {question}"

        t0 = time.perf_counter()
        response = await self._invoke_models(
            jpeg_bytes=frame.jpeg_bytes,
            prompt_text=prompt_text,
            schema_cls=schema_cls,
            current=current,
        )
        ms = int((time.perf_counter() - t0) * 1000)
        parsed = schema_cls.model_validate_json(response.text or "{}")
        parsed_dict = parsed.model_dump()
        parsed_dict["captured_at"] = frame.captured_at

        filtered_summary, was_filtered = self._post_process_summary(norm_task, parsed, parsed_dict)
        result_payload = {
            "task": norm_task,
            "result": parsed_dict,
            "filtered_summary": filtered_summary,
            "was_filtered": was_filtered,
            "captured_at": frame.captured_at,
            "frame_hash": frame.frame_hash,
            "ms": ms,
        }
        st.last_analyzed_hash = frame.frame_hash
        st.last_analysis_ts = current
        st.last_analysis = result_payload
        return result_payload
