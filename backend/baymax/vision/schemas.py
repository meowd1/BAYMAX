"""Structured Pydantic schemas for Gemini vision tasks (BAYMAX v2 'Eyes')."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

SceneQuality = Literal["ok", "dark", "blurry", "occluded", "fast_motion"]
VisionTask = Literal["describe", "read_text", "food", "medicine", "hazards", "crossing_scene"]


class DescribeResult(BaseModel):
    """General scene description."""

    summary: str = Field(description="Concise nearest-to-farthest, left-to-right description.")
    key_objects: list[str] = Field(default_factory=list)
    scene_quality: SceneQuality = "ok"
    captured_at: float = 0.0


class ReadTextResult(BaseModel):
    """Verbatim OCR + short summary."""

    text_verbatim: str = Field(description="Visible text exactly as written, or empty if none.")
    summary: str = Field(description="Short spoken explanation of the visible text.")
    scene_quality: SceneQuality = "ok"
    captured_at: float = 0.0


class FoodDish(BaseModel):
    """A dish or item on a plate by clock position."""

    name: str
    clock_position_on_plate: int = Field(ge=1, le=12)
    notes: str = ""


class FoodResult(BaseModel):
    """Structured plate/food inspection."""

    dishes: list[FoodDish] = Field(default_factory=list)
    steam_or_hot_visible: bool = False
    uncertainties: list[str] = Field(default_factory=list)
    scene_quality: SceneQuality = "ok"
    captured_at: float = 0.0


class MedicineResult(BaseModel):
    """Printed medicine packaging/label reading (never identifies unlabelled pills)."""

    printed_name: str = Field(
        description="Printed brand/generic name on packaging, or 'unlabelled' if none printed."
    )
    active_ingredients: list[str] = Field(default_factory=list)
    warnings_on_label: list[str] = Field(default_factory=list)
    general_purpose: str = Field(
        description="General informational purpose only; never dosing or recommendation."
    )
    scene_quality: SceneQuality = "ok"
    captured_at: float = 0.0


class HazardItem(BaseModel):
    """Single obstacle or hazard in the forward 9-to-3 clock arc."""

    label: str
    clock_position: int = Field(
        description="Forward arc clock position: 9, 10, 11, 12, 1, 2, or 3."
    )
    distance_steps_approx: float = Field(ge=0.0, le=30.0)
    motion: Literal["static", "moving", "unknown"] = "unknown"
    urgency: Literal["info", "caution", "stop"] = "info"

    @field_validator("clock_position")
    @classmethod
    def _validate_forward_clock(cls, v: int) -> int:
        if v not in {9, 10, 11, 12, 1, 2, 3}:
            # Clamp invalid model output safely into the forward 9..3 arc
            return 12
        return v


class HazardsResult(BaseModel):
    """Indoor obstacle/hazard scan (deliberately has NO 'safe' or 'clear' field)."""

    items: list[HazardItem] = Field(default_factory=list)
    free_space_hint: str | None = Field(
        default=None,
        description="Direction-only hint such as 'space toward 1 o'clock', never 'clear' or 'safe'.",
    )
    scene_quality: SceneQuality = "ok"
    captured_at: float = 0.0


class CrossingVehicle(BaseModel):
    """Vehicle observed near a crossing."""

    type: str
    side: str = Field(description="e.g. left, right, center, ahead")
    approaching: Literal["true", "false", "unknown"] = "unknown"


class CrossingSceneResult(BaseModel):
    """Advisory crossing description only (no safety judgement)."""

    markings_visible: bool = False
    pedestrian_signal: Literal["walk", "dont_walk", "not_visible", "unclear"] = "not_visible"
    vehicles: list[CrossingVehicle] = Field(default_factory=list)
    scene_quality: SceneQuality = "ok"
    captured_at: float = 0.0
