# 08 — Vision architecture, SDK verification & quotas

## 1. Verified SDK & Model Setup (`google-genai`)
Verified against installed `google-genai==3.8.0` and live Google AI Studio API (`2026-12-09`):
- **SDK package:** `google-genai` (imported as `from google import genai` and `from google.genai import types`).
- **API method:** `await client.aio.models.generate_content(...)` (async) with `types.Part.from_bytes(data=jpeg_bytes, mime_type="image/jpeg")` and `types.GenerateContentConfig(response_mime_type="application/json", response_schema=<PydanticModel>, temperature=0.0)`.
  - *Why `generate_content` over `interactions`:* `models.generate_content` provides stateless, single-shot multimodal vision + deterministic Pydantic structured JSON (`response_schema`) with minimal overhead and zero server-side state retention (important since frames must never persist).
- **Default vision model (`GEMINI_VISION_MODEL`):** `gemini-3.8-flash` (verified live on `2026-12-09` returning valid JSON matching a Pydantic `response_schema`).
- **Fail-fast HTTP & quota/transient fallback chain:** `VisionService` configures `types.HttpOptions(timeout=15_000, retry_options=types.HttpRetryOptions(attempts=1))` (>= Google AI Studio's 10 s minimum server deadline). If a model returns `429`, `503`, or `504` (for example, `gemini-3.8-flash` hitting free-tier quota limits), `VisionService` puts that model on a `120 s` cooldown and falls back automatically along `GEMINI_VISION_FALLBACK_MODEL` (default `gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.5-flash`; `gemini-3.5-flash-lite` benchmarked at ~1.5 s). Only if **every** configured model fails with `429`/`503`/`504` does `VisionService` emit `VisionQuotaError("I need a short rest.")`.
- **Swappability:** Both `GEMINI_VISION_MODEL` and `GEMINI_VISION_FALLBACK_MODEL` are read from env (`baymax/config.py`) without code changes.

## 2. AI Studio Free-Tier & Rate-Limit Notes
- According to Google AI Studio documentation (`ai.google.dev/pricing` / rate-limits): `gemini-3.8-flash` is available on the AI Studio **Free Tier**, with project-scoped RPM/TPM/RPD caps (typically ~5–15 RPM on free tier depending on current platform limits; exceeding returns HTTP `429 Too Many Requests`).
- Because free-tier RPM is tight for continuous guiding, BAYMAX v2 implements multi-layer frame & quota budgeting.

## 3. Frame Budgeting & Quota Protection
| Mechanism | Config / Behaviour | Purpose |
|---|---|---|
| Client resolution & quality | Longest side `<= 768 px`, JPEG quality `~0.7` | Small payload (~35–70 KB) over mobile/tunnel |
| Client FPS & adaptive throttle | `VISION_MAX_FPS=1`, backs off if WS `bufferedAmount` grows | Caps raw upload bandwidth |
| Client luminance diff skip | `32×32` grayscale MAD threshold skips near-identical frames (heartbeat every ~2.5 s while guiding) | Avoids redundant backend processing |
| Min analysis interval | `VISION_ANALYSIS_MIN_INTERVAL_MS=1500` | Never calls Gemini vision faster than once per 1.5 s per room |
| In-RAM frame store | Only 1 latest frame per room in RAM; discarded if `age > 3 s` | Zero disk I/O, never analyzes stale frames |
| GuardianLoop dedupe & cooldown | Dedupe vs last alert; `GUIDE_ALERT_COOLDOWN_MS=4000` unless `urgency == "stop"` | Prevents chatty/repetitive speech |
| Per-minute RPM cap | Token-bucket / sliding-window RPM cap (default `12 RPM` configurable) + `429` catch | Prevents bursting through AI Studio free-tier quota |
| Graceful `429` / quota UX | Emits `error {code:"vision_quota", recoverable:true}` + sends `/ws/agent` quota message → agent speaks *"I need a short rest"* and pauses guiding cleanly | No silent hangs or crashes |

## 4. Single-Origin `cloudflared` Proxy
Next.js `rewrites` only proxy HTTP (`/api/*`), not WebSockets (`/ws/*`). `web/server.mjs` wraps Next.js on `:3000` and proxies both `/api/*` HTTP requests and `/ws/*` WebSocket upgrades (`ws://127.0.0.1:8000`) so a single `cloudflared tunnel --url http://localhost:3000` provides HTTPS + WSS on phones with zero CORS issues.
