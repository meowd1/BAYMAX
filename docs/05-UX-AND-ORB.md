# 05 — UX and orb specification (Android-first accessibility)

## Design intent
Calm, premium, minimal, **Android Chrome accessibility-first**. A white orb with two black oval eyes on `#FAFAF8` — plus an optional **black OLED power-save screen** (`#000000`) where touch anywhere stays active and the screen remains ON. Original design only: **no line between the eyes, no chest port, no character silhouette.**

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
