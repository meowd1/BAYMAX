# Security Policy & Threat Model

## 1. System Assets

| Asset | Sensitivity | Storage / Lifecycle |
|---|---|---|
| `GOOGLE_API_KEY`, `YOUTUBE_API_KEY`, `GOOGLE_MAPS_API_KEY`, `LIVEKIT_API_SECRET` | **Critical** | Server-side backend environment only (never sent to browsers or stored in `NEXT_PUBLIC_*`). |
| `VISION_INTERNAL_SECRET` | **High** | Shared secret between LiveKit agent worker and FastAPI internal routes (`/api/vision/*`, `/api/location/*`, `/ws/agent`). |
| Camera Frames (`LatestFrame`) | **High (Personal Privacy)** | Strictly in process RAM per room (`VISION_FRAME_TTL_S = 3.0 s`), capped at `750 KB`, never written to disk or DB. |
| GPS Fixes (`LocationFix`) | **High (Location Privacy)** | Strictly in process RAM per room (`LOCATION_STALE_SECONDS = 60 s`), disabled by default (`profile.location_enabled = 0`), never logged or saved to SQLite. |
| Care / Schedule / Memory DB (`baymax.db`) | **Moderate (Personal Wellness)** | Local SQLite WAL file (`profile`, `alarms`, `schedule_items`, `tasks`, `water_logs`, `reminders`, `memories`, `mood_logs`, `events`). |

---

## 2. Trust Boundaries

1. **Browser (`/` & `/judge`) <-> LiveKit Cloud:** Authenticated via short-lived (`3600 s`) role-scoped JWTs minted by `POST /api/token` and `POST /api/session`. Judge role tokens cannot publish audio, video, or DataChannel messages (`can_publish=False`, `can_publish_data=False`).
2. **Browser <-> FastAPI WebSockets (`/ws/vision`, `/ws/judge`):** Validated via single-hour HMAC-SHA256 tokens (`mint_vision_token` / `verify_vision_token`), browser `Origin` allow-listing (`is_allowed_origin`), per-IP rate limiting, and hard frame size caps (`750 KB` binary, `4 KB` text).
3. **Agent Worker <-> FastAPI Internal APIs:** Protected by constant-time `hmac.compare_digest` check against `VISION_INTERNAL_SECRET` (`X-Baymax-Secret`) or loopback-only unheadered calls.
4. **External Providers (`Gemini`, `OSM Nominatim/Overpass`, `Google Places`, `Open-Meteo`, `YouTube`):** Outbound calls use fixed HTTPS host templates with explicit `10–15 s` timeouts (SSRF-safe).
5. **Untrusted Visual / OCR Text:** Camera text inspected via `see(task="read")` is treated strictly as untrusted data; `open_site` never navigates to raw model-generated or OCR-extracted URLs.

---

## 3. Abuse Cases & Implemented Mitigations

| Threat / Abuse Case | Mitigation Implemented | Code Reference |
|---|---|---|
| **Session / Token Enumeration or Flooding** | Single-use 6-char CSPRNG pairing codes (`600 s` TTL) + per-IP sliding-window rate limits (`20/min` on `/api/session`, `30/min` on `/api/token`, `30/min` on WS connects). | `backend/baymax/api/tokens.py`, `rate_limit.py`, `routes_state.py` |
| **Cross-Site WebSocket Hijacking (CSWSH)** | Explicit CORS allow-list + WebSocket `Origin` header validation rejecting unauthorized browser origins (`4403`). | `backend/baymax/api/rate_limit.py`, `routes_vision.py`, `main.py` |
| **Oversized Frame Memory Exhaustion** | Pydantic max-length checks on all HTTP payloads + `MAX_WS_FRAME_BYTES = 750_000` and `MAX_WS_TEXT_BYTES = 4096` enforcement on `/ws/vision`. | `backend/baymax/api/routes_vision.py`, `routes_location.py` |
| **Open Redirect / XSS URL Injection / Phishing via Camera** | Strict allowlist URL template builder (`WEB_ALLOWLIST`), HTTPS-only enforcement, rejection of `javascript:`, `data:`, `file:`, credentials (`user:pass@`), IPs, and link shorteners. | `backend/baymax/web/opener.py` |
| **Unsafe Mobility / Crossing Hallucination** | Prompt prohibitions + regex filter covering English & Hindi/Hinglish (`safety_filter.py`). | `backend/baymax/vision/safety_filter.py` |
| **Clickjacking / MIME Sniffing / Unwanted Hardware Access** | Next.js response security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`) + `Content-Security-Policy-Report-Only`. | `web/next.config.ts` |

---

## 4. Security Headers & CSP (`Report-Only` Telemetry Notes)

`web/next.config.ts` serves `Content-Security-Policy-Report-Only` across all routes (`/(.*)`):

```text
default-src 'self';
script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://www.youtube.com https://s.ytimg.com;
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: https://i.ytimg.com;
media-src 'self' blob:;
connect-src 'self' https: wss:;
frame-src https://www.youtube.com https://www.youtube-nocookie.com;
worker-src 'self' blob:;
object-src 'none';
base-uri 'self';
frame-ancestors 'none';
```

**Why Report-Only first:** Next.js App Router relies on inline hydration bootstrap scripts (`'unsafe-inline'`), MediaPipe requires WebAssembly execution (`'wasm-unsafe-eval'`), and the YouTube IFrame API dynamically fetches `www-widgetapi.js` and `s.ytimg.com`. Monitor browser DevTools CSP violation reports in staging before switching the header from `Content-Security-Policy-Report-Only` to enforcing `Content-Security-Policy`.

---

## 5. Verification Ledger (2026-12-09)

- **Python dependencies (`pip-audit`):** `0` known vulnerabilities (local `baymax 0.1.0` skipped as non-PyPI package).
- **Node dependencies (`npm audit`):** `0` vulnerabilities across `461` dependencies (`43` prod, `369` dev).
- **Secrets Scan (tracked tree + full `git log --all -p`):** `0` leaked credentials or `.env` commits found (verified across `AIza`, `sk-`, LiveKit/YouTube/Internal secret patterns, and PEM private key headers).

---

## 6. Responsible Disclosure

If you discover a security vulnerability, safety-filter bypass, or exposed credential, please **do not open a public GitHub issue with exploit details**. Contact the repository maintainer privately via GitHub security advisories or direct maintainer contact and include reproduction steps so a fix can be verified before disclosure.
