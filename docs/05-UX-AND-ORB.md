# 05 — UX and orb specification (Android-first accessibility)

## Design intent
Calm, premium, minimal, **Android Chrome accessibility-first**. Original design only: **no line between the eyes, no chest port, no character silhouette.**
- **Themes (`night` default, `light` switchable):**
  - `night` (default): soft vertical gradient `#0A1020 → #0E1C2E`, text `#EAF2FF`, glass `rgba(255,255,255,0.08)` with `1px rgba(255,255,255,0.18)` border, inner top highlight, and shadow `0 10px 40px rgba(0,0,0,0.35)`.
  - `light`: `#FAFAF8` canvas, text `#171717`, glass `rgba(255,255,255,0.55)` with soft border.
  - Both use `backdrop-filter: blur(18px) saturate(140%)` (with `-webkit-` prefix), `20–24px` radius, WCAG AA text contrast, and `@supports not (backdrop-filter: blur(1px))` opaque fallback. Switchable by voice (`"dark mode"` / `"light mode"`), persisted in `localStorage`.
  - Plus an optional **black OLED power-save screen** (`#000000`) where touch anywhere stays active and the screen remains ON.

## Aurora Around the Orb (`components/AuroraGL.tsx` + `Aurora.tsx` fallback)
- **`AuroraGL.tsx` (WebGL single fragment shader):** Fixed full-viewport canvas (`pointer-events: none`), domain-warped fbm aurora curtains across upper ~60% with high-frequency vertical ray striations, drifting folds, bright lower fringe, faint violet upper rim, subtle twinkling stars in `night` mode, and soft orb floor reflection. Rendered at `~50%` resolution (`DPR` capped `1.5`), `30 fps` cap when idle, pauses when `document.hidden`, handles `webglcontextlost`/`restored`. Auto-degrades (`lower res` → `fewer octaves` → CSS `Aurora.tsx`) if avg frame time `>24 ms` for `2 s`, and falls back silently when WebGL is unavailable. Disabled in power-save/guide mode and `prefers-reduced-motion` (static glow). Light theme uses lower-saturation soft curtains.

## Calendar Dock (`components/dock/*`)
- Glass container showing header (date/weekday + theme toggle), minimal month calendar (aurora today ring, day dots, arrow/swipe month nav), Up Next timeline (now-marker, emphasized next event, overlap badges), checkable Tasks, Alarms, and slim Water bar. Tabular numerals, 1px hairline dividers.
- Responsive breakpoints: `>=1024 px` = `340 px` permanent left dock; `700–1023 px` = `72 px` rail expanding on tap/hover; phone portrait = `14 px` left glass edge-handle sliding in drawer (`max 85vw`, voice `"open calendar"` / `"close"`). Auto-hides in guide mode, power-save, or active ringing alarm. Orb stays centered with full tap target; `/judge` mirrors Dock cleanly.

## Pending-Open Web Cards & YouTube IFrame Player
- Browsers block popups without a fresh tap: `web.pending` renders a glass `"Open <site>"` card (`20 s` expiry, pauses mic note) — next screen tap opens via `window.open(..., rel="noopener")`.
- Official YouTube IFrame Player (`"Now playing"` glass card, playback starts on user tap, ducks volume cleanly while BAYMAX/user speaks, pauses on alarm/emergency/guide alert/tab hidden; headphones recommended). Both disabled in guide mode.

## Foreground Alarms, Glass Sheets & Camera Tile
- **Foreground Alarms:** On `alarm.ringing`, plays WebAudio synthesized rising chime ramp (`~20 s`), distinct vibration, Wake Lock, amber/aurora pulse. Snooze (`5 min`) by single tap, voice `"snooze"`, or palm gesture; dismiss by long-press (`600 ms`), thumbs-up, or voice `"stop"`. Auto-snoozes after `2 min` (`max 3`). Honest copy: alarms ring **only while BAYMAX stays open in the foreground**.
- **Glass Bottom Sheets (`GlassPanel.tsx`, `<=45vh`):** Auto-hiding (`ttl_s = 8s`, pause on touch, close via swipe-down/tap-outside/voice `"close"`) for `alarms`, `schedule`, `tasks`, and `water`. `aria-live="polite"`, never covers orb tap target or camera tile. Persistently mirrored on `/judge`.
- **Glass Camera Tile (`CameraTile.tsx`):** `88×120 px` top-right translucent preview from the same `useFrameStream` `MediaStream` (visible ONLY while camera streams, hides in power-save). Tap to expand (`60%` width, overlays hazard clock markers); long-press to hide while streaming continues. Front camera preview mirrored only.

## Layout & Android Accessibility
- **Primary device:** Android phone in Chrome over HTTPS (`cloudflared` or single-origin deployment).
- **Whole-screen tap target:** tapping anywhere on `/` wakes/connects (unlocking `AudioContext` and requesting mic inside that first tap!), interrupts speaking, or long-press (600 ms) rests/disconnects. Double-tap toggles the black power-save screen.
- **TalkBack-friendly:** `role="application"` / button semantics with dynamic `aria-label` reflecting state (`orbState`, `guiding`, `locationEnabled`, `blackScreen`), `aria-live="polite"` captions, and **no feature requiring a tiny control** (bottom-right keyboard fallback and bottom-left black-screen toggle are optional `>= 44×44 px` helpers only).
- **Foreground limits (`visibilitychange`):** Android Chrome pauses camera/mic/GPS if the tab is hidden or the screen locks. When `document.hidden` becomes `true`:
  - Re-acquires Screen Wake Lock when visible again.
  - If **guide mode** is active when hidden, immediately notifies the agent (`device.visibility {hidden:true}`), vibrates/plays alert earcon, and stops guiding cleanly with one spoken notice: *"I can't see while the screen is off. Please bring me back to the front."*

## Android Sensors & Hardware Behaviour
1. **Camera (`useFrameStream.ts`):** Uses `facingMode: { exact: "environment" }` first on Android Chrome, gracefully falling back to `{ ideal: "environment" }` on single-camera laptops/devices. Permission denied or unavailable states trigger spoken copy + caption + `error` earcon.
2. **Heading (`useDeviceHeading.ts`):** Listens to `deviceorientationabsolute` (Android Chrome true-north heading: `(360 - alpha) % 360` adjusted by screen orientation), falling back to `deviceorientation` (`webkitCompassHeading` on iOS, with `DeviceOrientationEvent.requestPermission()` only if that iOS API exists — zero prompt on Android!). Smoothed via circular EMA; treated as approximate indoors/near metal.
3. **Haptics (`useEarcons.ts`):** Distinct `navigator.vibrate` patterns:
   - `connected`: `[35]`
   - `listening`: `[18]`
   - `guiding_on`: `[45, 45, 45]`
   - `guiding_off`: `[35]`
   - `alert_caution`: `[100, 40, 100]`
   - `alert_stop`: `[220, 70, 220, 70, 220]` (strongest!)
   - `error`: `[70, 40, 70]`
4. **Screen Wake Lock:** Requested via `navigator.wakeLock.request("screen")` on connect and re-acquired automatically on `visibilitychange` when visible.
5. **Location (`useLocation.ts`):** Never starts on tap/connect; calls `navigator.geolocation.watchPosition({ enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 })` **only** after explicit consent (`location.set {enabled:true}` RPC). Stops immediately and clears on `location_off`.
