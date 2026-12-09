# 08 — Vision, Location & Weather Policies, Quotas & Caching

## 1. Gemini Vision (`google-genai`)
- **SDK:** `google-genai==3.8.0` (`client.aio.models.generate_content`, `types.GenerateContentConfig(response_mime_type="application/json", response_schema=...)`).
- **Default vision model (`GEMINI_VISION_MODEL`):** `gemini-3.8-flash` with fallback chain `GEMINI_VISION_FALLBACK_MODEL=gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.5-flash`.
- **Fail-fast HTTP & cooldown:** `HttpOptions(timeout=15_000, retry_options=HttpRetryOptions(attempts=1))`. Any model hitting `429`/`503`/`504` enters a `120 s` cooldown and falls back automatically (`gemini-3.5-flash-lite` benchmarked at ~`1.5 s`). Only if all models fail does `VisionService` emit `"I need a short rest."`

## 2. OpenStreetMap (Nominatim & Overpass) Usage Policies
- **Nominatim (`https://nominatim.openstreetmap.org/reverse?format=jsonv2`):**
  - Requires identifying HTTP `User-Agent` from env `NOMINATIM_USER_AGENT` (generic client UAs are blocked).
  - Hard limit: **max 1 request/second** enforced in `providers.py` via an async rate-limiter lock.
  - **Caching:** Round coordinates to ~100 m (`3` decimal places ≈ `110 m`) and cache reverse-geocode responses in RAM for **5 minutes**. Never perform bulk geocoding.
- **Overpass API (`https://overpass-api.de/api/interpreter`):**
  - Concurrency limit: max **2 concurrent requests** per IP; `providers.py` enforces an `asyncio.Semaphore(2)` + **5 minute** spatial cache (`(category, lat_3dp, lon_3dp, radius_m)`).
  - Query uses `out center tags;` so both nodes and building ways return coordinates and explicit `opening_hours` tags when mapped.
- **Optional Google Places API (New) (`LOCATION_PROVIDER=google`):**
  - Requires server-side `GOOGLE_MAPS_API_KEY` (never `NEXT_PUBLIC_*`, restrict key in Google Cloud Console).
  - Calls `POST https://places.googleapis.com/v1/places:searchNearby` with `X-Goog-FieldMask: places.displayName,places.location,places.formattedAddress` (note: requesting `regularOpeningHours` / `currentOpeningHours` triggers Google's **Enterprise SKU** billing rate; leave off by default or opt in explicitly).

## 3. Weather (Open-Meteo)
- Endpoint: `OPEN_METEO_BASE_URL` (default `https://api.open-meteo.com/v1/forecast`), **free, no API key required** for non-commercial dev use.
- Parameters: `current=temperature_2m,apparent_temperature,uv_index&hourly=precipitation_probability&forecast_hours=3&timezone=auto`.
- **Caching:** Cache per rounded coordinate (`2` decimal places ≈ `1.1 km`) for **15 minutes** in RAM.

## 4. Frame & Location Privacy Budgeting
- Frames live strictly in RAM (`3 s` TTL), never on disk.
- Location fixes live strictly in RAM (`60 s` TTL, `<= 50 m` accuracy), **never** written to disk, logs, or SQLite `events`.
- Proactive suggestions (`suggest_for_here`) respect a **30-minute** cooldown (`SUGGESTION_COOLDOWN_MIN`) and are suppressed whenever guide mode or a caution/stop alert is active.

## 5. Cloud Hosting Quotas & Costs (Primary: Railway)
- **Railway Plans ([docs.railway.com](https://docs.railway.com)):**
  - **Trial:** `$5` one-time credit for `30 days` (no credit card; deployments stop when trial ends or credit is spent).
  - **Free:** `$0/month` with `$1/month` usage credit, **services sleep when idle** (unsuitable for 24/7 always-on LiveKit agent dispatch unless awakened).
  - **Hobby:** `$5/month` including `$5/month` usage credit; **always-on** container + `/data` volume, metered only beyond `$5`.
- **Region tip:** Deploy Railway in the region closest to your LiveKit Cloud room (e.g., Singapore `asia-southeast1` for India South) to minimize Gemini Live + DataChannel round-trip latency.
- **Secondary (`render.yaml`):** Render Docker service (note: Render Free web services spin down after idle and lack persistent disks; Starter plan avoids sleep).

## 6. YouTube Data API v3 Quotas & Safe Search Policy
- **Quota cost (verified against YouTube Data API v3 docs):** Each `search.list` request costs **100 quota units** (default daily project quota is 10,000 units = ~100 searches/day); `videos.list` (for `contentDetails` duration) costs **1 unit**. Cache identical recent queries (~10 min in RAM) and cap results to `3`.
- **Mandatory filters:** Always set `type=video`, `videoEmbeddable=true`, and `safeSearch=moderate`; keep `YOUTUBE_API_KEY` server-side only (Railway backend, never Vercel frontend).
- **Audio & Echo:** Video audio can feed back into the device mic; default ducking lowers player volume (`MEDIA_DUCK_LEVEL=20`) while speech is active and recommends headphones in UI copy.
