# 03 — Protocol, tools and data (binding contracts)

Mirror these types in `web/lib/protocol.ts` (TypeScript) and `baymax/agent/events.py` / `baymax/vision/schemas.py` / `baymax/location/` (Python). Change here first.

## 1. Participants and tokens
| Role | Identity | LiveKit Grants (AUDIO + DATA ONLY) |
|---|---|---|
| phone / primary | `phone-<rand>` | join room, publish mic + data, subscribe (audio + data; **no video**) |
| judge | `judge-<rand>` | join room, subscribe only (no publish, no data publish; **no video**) |
| agent | `agent-…` (dispatched by name `BAYMAX_AGENT_NAME`) | server-side (audio + data only) |

## 2. REST (FastAPI, all under `/api`)
| Method & path | Body → Response | Notes |
|---|---|---|
| `GET /health` | → `{ok, livekit:bool, gemini_key:bool, google_maps_key:bool, internal_secret_set:bool, db:bool, worker:"running"\|"stopped"}` | booleans + worker status only, no secrets |
| `POST /session` | `{}` → `{room, pairCode, phoneUrl, judgeToken, livekitUrl, visionToken}` | `/judge` pairing |
| `POST /token` | `{room, pairCode?, role:"phone"}` → `{room, token, livekitUrl, visionToken}` | phone token |
| `GET /state/today?room=` | → `{water, reminders, alarms, schedule, schedule_month, tasks, memories, moods, summary_hint, guide_state?, alerts?, location_enabled?}` | hydrates Dock & `/judge` |
| `POST /vision/analyze` | `{room, task, question?}` → `{task, result, filtered_summary, captured_at}` | internal secret |
| `POST /vision/guide` | `{room, active:boolean}` → `{active:boolean}` | internal secret |
| `POST /location/fix` | `{room, lat, lon, accuracy_m, speed?, heading?, ts}` → `{ok}` | internal secret (from agent receiving `location.fix`); RAM only, never logged |
| `POST /location/where` | `{room}` → `{summary, emergency_readout, approximate, stale}` | internal secret; no raw coords |
| `POST /location/nearby` | `{room, category, radius_m}` → `{places[], summary, approximate}` | internal secret; no raw coords |
| `POST /location/suggest` | `{room, weather_only?}` → `{suggestions[], weather?, suppressed_reason?}` | internal secret |
| `POST /location/clear` | `{room}` → `{cleared:true}` | internal secret; clears RAM fix |

## 3. WebSockets (FastAPI vision pipeline — zero video through LiveKit)
- `WS /ws/vision?room=&token=` — Phone → backend JPEG frames (`<=768 px`, quality `~0.7`, `<=1 fps`) + `{type:"hello", mode, facing}`. RAM only (`3 s` TTL).
- `WS /ws/agent?room=&secret=` — Backend → agent real-time `guide.alert` / `vision.quota`.
- `WS /ws/judge?room=&token=` — Backend → judge read-only `<=320 px` thumbnails + analysis + guide state + alerts.

## 4. Data channel (LiveKit)
- Agent → everyone: topic `baymax.events` (reliable).
- Client → agent: topic `baymax.client` (reliable).
- Text fallback: LiveKit's built-in `lk.chat` text stream.

### Agent → clients events (`baymax.events`)
| type | data | Used by |
|---|---|---|
| `session.started` / `session.ended` | `{agent_model, voice, language_hint}` / `{reason}` | both |
| `state.changed` | `{state: "initializing"\|"idle"\|"listening"\|"thinking"\|"speaking"}` | both |
| `transcript.user` / `transcript.agent` | `{text, final:boolean, lang?}` | both |
| `tool.call` | `{call_id, name, args, status, result?, error?, ms?}` | judge |
| `water.updated` | `{total_ml, goal_ml, added_ml}` | both (ring) |
| `reminder.created` / `reminder.due` / `reminder.updated` | `{id, title, due_at?, status?}` | both |
| `memory.proposed` / `memory.saved` / `memory.deleted` | `{id, text?, category?}` | both |
| `mood.logged` | `{score, label}` | judge |
| `vision.analysis` | `{task, summary, result, captured_at, ms}` | both |
| `guide.state` | `{active:boolean, degraded?:boolean, reason?:string}` | both |
| `guide.alert` | `{urgency:"info"\|"caution"\|"stop", text, clock?, steps?, captured_at}` | both |
| `location.state` | `{enabled:boolean, accuracy_m?:number, stale?:boolean, reason?:string}` | both (**no coordinates**) |
| `location.used` | `{tool:string, category?:string, approximate:boolean}` | judge (**no coordinates**) |
| `alarm.created` / `alarm.snoozed` / `alarm.dismissed` / `alarm.cancelled` | `{id, label, time_of_day?, repeat?, next_ring_at?, status}` | both |
| `alarm.ringing` | `{id, label, time_of_day, auto_snoozed_count}` | both (triggers WebAudio chime + Wake Lock) |
| `schedule.updated` | `{action, item?, overlaps?:array}` | both |
| `task.updated` | `{action, item?}` | both |
| `panel.show` | `{panel:"alarms"\|"schedule"\|"tasks"\|"water"\|"none", items?:array, ttl_s:number}` | both |
| `ui.theme` | `{theme:"night"\|"light"}` | phone + judge |
| `ui.dock` | `{state:"open"\|"closed"\|"toggle"}` | phone + judge |
| `web.pending` | `{site, label, url, expires_at}` | phone + judge (`site` only) |
| `web.opened` | `{site}` | both |
| `media.state` | `{status:"idle"\|"playing"\|"paused"\|"closed", title?, channel?, id?, volume?}` | both |
| `gesture.ack` | `{gesture, effect}` | judge |
| `summary.generated` | `{text}` | judge |
| `safety.flag` | `{kind, summary}` | judge |
| `latency.metric` | `{ttfa_ms?, ttft_ms?, source}` | judge |
| `error` | `{code, message, recoverable:boolean}` | both |

### Client → agent (`baymax.client`)
| type | data | Effect |
|---|---|---|
| `gesture.detected` | `{gesture:"palm_stop"\|"thumbs_up"\|"wave", confidence}` | palm → interrupt; thumbs_up → confirms pending memory or location consent; wave → wake when resting |
| `client.hello` | `{ua, camera_facings, gesture_armed, mode}` | capability info |
| `client.rest` | `{}` | user/idle rest requested |
| `device.visibility` | `{hidden:boolean}` | if `hidden` while guiding → stop guiding safely + speak/vibrate notice once |
| `device.heading` | `{heading_deg:number\|null, source:"absolute"\|"relative"\|"none"}` | updates heading for relative clock directions |
| `location.fix` | `{lat:number, lon:number, accuracy_m:number, speed:number\|null, heading:number\|null, ts:number}` | forwarded to backend RAM store ONLY while `location_enabled`; never written to DB or `events` |
| `location.consent` | `{enabled:boolean, via:"voice"\|"gesture"\|"ui"}` | enables/disables location; audited in `events` without coords |
| `alarm.action` | `{id:number, action:"snooze"\|"dismiss", minutes?:number}` | snoozes or dismisses an active ringing alarm |
| `media.action` | `{action:"pause"\|"resume"\|"next"\|"volume_up"\|"volume_down"\|"close", id?:string, title?:string}` | syncs playback/ducking state |
| `task.action` | `{id:number, action:"complete"\|"delete"}` | completes or deletes task from Dock tap |
| `web.opened` | `{site:string}` | logs site open without storing personal query URLs |

## 5. RPC (agent → phone), via LiveKit RPC
| Method | Payload → Response | Behaviour |
|---|---|---|
| `vision.stream` | `{on:boolean, facing:"rear"\|"front", fps:number}` → `{ok, error?}` | start/stop `/ws/vision` frame streaming |
| `location.set` | `{enabled:boolean}` → `{ok, error?}` | start/stop `navigator.geolocation.watchPosition` (only after explicit consent) |
| `ui.pulse` | `{kind:"water"\|"reminder"\|"care"\|"guide"\|"caution"\|"stop"\|"alert"}` → `{ok}` | distinct haptic + earcon + orb effect |

## 6. Agent tools (`@function_tool`)
Vision & Guiding:
- `see(task:"describe"|"read"|"food"|"medicine", question?:str)`
- `start_guiding()` / `stop_guiding()`
- `assess_crossing()`

Location & Weather (consent-gated; NEVER return raw coordinates to the voice model):
- `propose_location_consent()` — records pending location consent request; model asks aloud `"May I use your location to help with nearby places and suggestions? You can say stop any time."`
- `enable_location(confirmed_via:"voice"|"gesture")` — allowed ONLY when location consent is pending; sets `profile.location_enabled = 1`, audits `location.state`, calls RPC `location.set {enabled:true}`.
- `where_am_i()` — requires `location_enabled`; returns reverse-geocoded area/road/landmarks + emergency readout + GPS accuracy caveat.
- `nearby(category:"pharmacy"|"hospital"|"clinic"|"food"|"water"|"atm"|"restroom"|"transit"|"store", radius_m:int=500)` (`radius_m <= 1000`) — up to 3 places with name, approx distance, clock/compass direction, opening hours ONLY if explicitly returned by provider (else unknown), + GPS approximation caveat.
- `suggest_for_here()` — combines time of day, Open-Meteo weather, consented memories, and water/reminder state for 1–2 short offers; respects 30 min cooldown for proactive suggestions and NEVER speaks suggestions during guide mode or active caution/stop alerts.
- `location_off()` — sets `profile.location_enabled = 0`, calls RPC `location.set {enabled:false}`, clears backend RAM fix, emits `location.state {enabled:false}`.

Care & Productivity tools:
- `log_water`, `get_water_status`, `set_reminder`, `list_reminders`, `cancel_reminder`, `complete_reminder`, `get_daily_summary`, `propose_memory`, `save_memory`, `forget_memory`, `list_memories`, `log_mood`, `flag_emergency`.
- Alarms (**ring audibly until stopped** while BAYMAX stays open in foreground): `set_alarm(time_iso_or_hhmm, label?, repeat?)`, `list_alarms()`, `cancel_alarm(id)`, `snooze_alarm(id?, minutes=5)`, `dismiss_alarm(id?)`.
- Schedule: `add_event(title, starts_at, ends_at?, location?, remind_before_min?)`, `list_schedule(range:"today"|"tomorrow"|"week"|"date")`, `cancel_event(id)`.
- Tasks: `add_task(title, due_at?, priority?)`, `list_tasks(filter:"open"|"today"|"overdue"|"done")`, `complete_task(id_or_title)`, `delete_task(id)`.
- UI Control & Safe Media/Web:
  - `show_panel(panel:"alarms"|"schedule"|"tasks"|"water"|"none", ttl_s=8)`, `set_theme(theme:"night"|"light")`, `control_dock(state:"open"|"closed"|"toggle")`.
  - `open_site(site:"youtube"|"google"|"maps"|"wikipedia"|"gmail"|"calendar"|"custom_allowlisted", query?:str)` — disabled in guide mode; builds strictly allowlisted HTTPS URL templates; emits `web.pending` so next user tap opens tab (`rel=noopener`).
  - `play_video(query:str)` — disabled in guide mode; searches YouTube Data API v3 (`videoEmbeddable=true`, `safeSearch=moderate`), reads top pick, emits `media.state` (IFrame plays only after user tap; if non-embeddable falls back to `web.pending`).
  - `media_control(action:"pause"|"resume"|"next"|"volume_up"|"volume_down"|"close")` — voice playback control & audio ducking sync.

## 7. SQLite schema additions (`core/db.py`)
`profile` adds:
- `location_enabled INTEGER DEFAULT 0`
- `proactive_suggestions INTEGER DEFAULT 0`
(Idempotently migrated via `ALTER TABLE` if upgrading an existing `baymax.db`.)
Raw coordinates are **never** stored in SQLite or `events`.

New tables (UTC ISO timestamps stored; displayed in `BAYMAX_TZ`):
- `alarms(id, user_id, label, time_of_day, repeat, next_ring_at, status, snooze_until, auto_snoozed_count, created_at)` (`repeat` in `none|daily|weekdays|weekends|days:...`; `status` in `active|ringing|snoozed|dismissed|cancelled`)
- `schedule_items(id, user_id, title, starts_at, ends_at, location, notes, remind_before_min, notified_at, status, created_at)` (`status` in `active|cancelled`; never named `events`)
- `tasks(id, user_id, title, notes, due_at, priority, status, created_at, completed_at)` (`priority` in `low|normal|high`; `status` in `open|done|deleted`)
