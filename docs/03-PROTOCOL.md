# 03 — Protocol, tools and data (binding contracts)

Mirror these types in `web/lib/protocol.ts` (TypeScript) and `baymax/agent/events.py` / `baymax/vision/schemas.py` (Python). Change here first.

## 1. Participants and tokens
| Role | Identity | LiveKit Grants (AUDIO + DATA ONLY) |
|---|---|---|
| phone / primary | `phone-<rand>` | join room, publish mic + data, subscribe (audio + data; **no video**) |
| judge | `judge-<rand>` | join room, subscribe only (no publish, no data publish; **no video**) |
| agent | `agent-…` (dispatched by name `BAYMAX_AGENT_NAME`) | server-side (audio + data only) |

Tokens are minted only by `POST /api/token` (or `POST /api/session` for judge). TTL ≤ 1 h. Room names: `bx-` + 4 chars (A–Z, 2–9).

## 2. REST (FastAPI, all under `/api`)
| Method & path | Body → Response | Notes |
|---|---|---|
| `GET /health` | → `{ok, livekit:bool, gemini_key:bool, db:bool}` | booleans only, never values |
| `POST /session` | `{}` → `{room, pairCode, phoneUrl, judgeToken, livekitUrl, visionToken}` | called by `/judge`; creates a pairing code (10 min, single-use) + judge WS `visionToken` |
| `POST /token` | `{room, pairCode?, role:"phone"}` → `{token, livekitUrl, visionToken}` | `pairCode` required when room came from `/judge`; standalone `/` may omit and gets its own room; returns `visionToken` for `/ws/vision` |
| `GET /state/today?room=` | → `{water:{total_ml,goal_ml,logs[]}, reminders[], memories[], moods[], summary_hint, guide_state?, alerts?}` | hydrates `/judge` on load/reconnect |
| `POST /vision/analyze` | `{room, task, question?}` → `{task, result, filtered_summary, captured_at}` | internal only: requires `X-Baymax-Secret` matching `VISION_INTERNAL_SECRET` or localhost origin |
| `POST /vision/guide` | `{room, active:boolean}` → `{active:boolean}` | internal only (`X-Baymax-Secret` or localhost): starts/stops `GuardianLoop` |
| `DELETE /memories/{id}` | → `{deleted:true}` | P2 (voice `forget_memory` is P1) |
| `GET /export` | → JSON dump | P2 |

## 3. WebSockets (FastAPI vision pipeline — zero video through LiveKit)
| Endpoint | Auth | Direction & Payload |
|---|---|---|
| `WS /ws/vision?room=&token=` | Signed `visionToken` (phone role) | Phone → backend: JSON `{type:"hello", mode:"wearable"\|"handheld", facing:"rear"\|"front"}` and binary JPEG frames (`<=768 px` longest side, quality `~0.7`, `<=1 fps`, near-identical frames skipped client-side). Backend stores **only latest frame per room in RAM** (discarded if `>3 s` old, never persisted to disk). |
| `WS /ws/agent?room=&secret=` | `VISION_INTERNAL_SECRET` | Backend → agent: JSON `{type:"guide.alert", urgency:"info"\|"caution"\|"stop", text, clock, steps, scene_quality, captured_at}` or `{type:"vision.quota", message}`. Agent discards alerts with `captured_at` older than `3 s`. |
| `WS /ws/judge?room=&token=` | Signed `visionToken` (judge role) | Backend → judge (read-only): JSON `{type:"judge.snapshot", thumbnail_b64?:string, captured_at?:number, analysis?:object, guide_state:{active:boolean, degraded:boolean, reason?:string}, alerts:[]}`. Thumbnails are `<=320 px` JPEG at `<=1 fps` from RAM only. |

## 4. Data channel (LiveKit)
- Agent → everyone: topic `baymax.events` (reliable).
- Client → agent: topic `baymax.client` (reliable).
- Text fallback: LiveKit's built-in chat text stream topic (`lk.chat`).

### Envelope
```json
{ "v": 1, "id": "uuid4", "seq": 42, "ts": 1765300000123, "session": "bx-7K2F", "type": "tool.call", "data": { } }
```
`seq` increases per session so `/judge` can order events and detect gaps (on gap → refetch `/state/today`).

### Agent → clients events (`baymax.events`)
| type | data | Used by |
|---|---|---|
| `session.started` | `{agent_model, voice, language_hint}` | judge |
| `session.ended` | `{reason}` | both |
| `state.changed` | `{state: "initializing"\|"idle"\|"listening"\|"thinking"\|"speaking"}` | both |
| `transcript.user` | `{text, final:boolean, lang?}` | judge, phone caption |
| `transcript.agent` | `{text, final:boolean}` | judge, phone caption |
| `tool.call` | `{call_id, name, args, status:"started"\|"succeeded"\|"failed", result?, error?, ms?}` | judge |
| `water.updated` | `{total_ml, goal_ml, added_ml}` | both (ring) |
| `reminder.created` | `{id, title, due_at}` | judge |
| `reminder.due` | `{id, title}` | both (pulse) |
| `reminder.updated` | `{id, status}` | judge |
| `memory.proposed` | `{id, text, category}` | judge |
| `memory.saved` / `memory.deleted` | `{id, text?}` | judge |
| `mood.logged` | `{score, label}` | judge |
| `vision.analysis` | `{task, summary, result, captured_at, ms}` | judge, phone caption |
| `guide.state` | `{active:boolean, degraded?:boolean, reason?:string}` | both (earcon/haptic/ring) |
| `guide.alert` | `{urgency:"info"\|"caution"\|"stop", text, clock?, steps?, captured_at}` | both (earcon/haptic/judge feed) |
| `gesture.ack` | `{gesture, effect}` | judge |
| `summary.generated` | `{text}` | judge |
| `safety.flag` | `{kind, summary}` | judge |
| `latency.metric` | `{ttfa_ms?, ttft_ms?, source}` | judge |
| `error` | `{code, message, recoverable:boolean}` | both |

*(Removed in v2 "Eyes": `vision.state`, `vision.description`.)*

### Client → agent (`baymax.client`)
| type | data | Effect |
|---|---|---|
| `gesture.detected` | `{gesture:"palm_stop"\|"thumbs_up"\|"wave", confidence}` | palm → `session.interrupt()`; thumbs_up → confirms pending consent; wave → wake when resting |
| `client.hello` | `{ua, camera_facings:["front","rear"], gesture_armed:boolean, mode:"wearable"\|"handheld"}` | capability info |
| `client.rest` | `{}` | user/idle rest requested |

## 5. RPC (agent → phone), via LiveKit RPC
| Method | Payload → Response | Behaviour |
|---|---|---|
| `vision.stream` | `{on:boolean, facing:"rear"\|"front", fps:number}` → `{ok, error?}` | `on:true`: pause local MediaPipe gestures, start `useFrameStream` sending JPEGs to `/ws/vision`, show seeing cue; `on:false`: stop `useFrameStream`, resume local gestures if armed |
| `ui.pulse` | `{kind:"water"\|"reminder"\|"care"\|"guide"\|"alert"}` → `{ok}` | optional haptic + earcon + orb effect |

*(Removed in v2 "Eyes": `camera.set`, `camera.off`.)*

## 6. Agent tools (`@function_tool`, thin wrappers over `core/` and `vision/`)
Every tool: (1) publishes `tool.call started`, (2) runs, (3) publishes `succeeded/failed` with `ms`, (4) returns a **short structured result** the model can narrate.

| Tool | Args | Behaviour / result |
|---|---|---|
| `see` | `task:"describe"\|"read"\|"food"\|"medicine"`, `question?:str` | ensures `vision.stream` is on, calls `/api/vision/analyze`, stops stream if guide mode is off, filters output through `safety_filter`, emits `vision.analysis`; returns structured JSON + safe summary |
| `start_guiding` | – | enables `vision.stream` (`fps=1`), starts `GuardianLoop` for the room, emits `guide.state {active:true}` (logged to `events`), returns `{active:true, reminder:"I'm an extra pair of eyes, not a replacement for your cane or guide."}` |
| `stop_guiding` | – | stops `GuardianLoop`, calls RPC `vision.stream {on:false}` , emits `guide.state {active:false}` (logged to `events`) |
| `assess_crossing` | – | advisory only: captures fresh frame, runs `crossing_scene` schema, filters with `safety_filter`, appends mandatory limitation sentence |
| `log_water` | `amount_ml:int` (1–2000), `label?:str` | insert row; `{added_ml,total_ml,goal_ml,remaining_ml}`; emits `water.updated` |
| `get_water_status` | – | `{total_ml,goal_ml,remaining_ml,last_logged_at}` |
| `set_reminder` | `title:str`, `remind_at_iso?:str`, `in_minutes?:int`, `repeat?:"none"\|"daily"` | exact one of `remind_at_iso`/`in_minutes`; reject past times |
| `list_reminders` | – | pending reminders |
| `cancel_reminder` | `id:int` | status → cancelled |
| `complete_reminder` | `id:int` | status → done |
| `get_daily_summary` | `date?:str` | `{water, reminders:{done,pending,missed}, moods[], notes}` |
| `propose_memory` | `text:str` (≤ 200), `category:"preference"\|"routine"\|"health_note"\|"other"` | creates `pending`; asks consent aloud |
| `save_memory` | `pending_id:int`, `confirmed_via:"voice"\|"gesture"` | allowed only if `pending`; sets `saved` |
| `forget_memory` | `query?:str`, `id?:int` | marks `deleted` |
| `list_memories` | – | saved only |
| `log_mood` | `score:int` (1–5), `label:str`, `note?:str` | `note` only if user agreed |
| `flag_emergency` | `kind:str`, `summary:str` | logs `safety.flag`; steady warm tint |

*(Removed in v2 "Eyes": `look`, `stop_looking`, `report_seen`.)*

## 7. Vision structured-JSON schemas (`baymax/vision/schemas.py`)
1. **`hazards`** (NO `"safe"` / `"clear"` field):
   - `items`: `[{label: str, clock_position: int (9..12 or 1..3, i.e. 9-to-3 forward arc), distance_steps_approx: float, motion: "static"|"moving"|"unknown", urgency: "info"|"caution"|"stop"}]`
   - `free_space_hint`: `str | null` (direction only, e.g. `"space slightly to your 1 o'clock"`, never `"clear"`/`"safe"`)
   - `scene_quality`: `"ok" | "dark" | "blurry" | "occluded" | "fast_motion"`
   - `captured_at`: `float` (epoch seconds)
2. **`crossing_scene`**:
   - `markings_visible`: `bool`
   - `pedestrian_signal`: `"walk" | "dont_walk" | "not_visible" | "unclear"`
   - `vehicles`: `[{type: str, side: str, approaching: bool | "unknown"}]`
   - `scene_quality`: `"ok" | "dark" | "blurry" | "occluded" | "fast_motion"`
   - `captured_at`: `float`
3. **`food`**:
   - `dishes`: `[{name: str, clock_position_on_plate: int (1..12), notes: str}]`
   - `steam_or_hot_visible`: `bool`
   - `uncertainties`: `list[str]`
   - `scene_quality`: `"ok" | "dark" | "blurry" | "occluded" | "fast_motion"`
   - `captured_at`: `float`
4. **`describe`**: `{summary: str, key_objects: list[str], scene_quality, captured_at}`
5. **`read_text`**: `{text_verbatim: str, summary: str, scene_quality, captured_at}`
6. **`medicine`**: `{printed_name: str, active_ingredients: list[str], warnings_on_label: list[str], general_purpose: str, scene_quality, captured_at}`

## 8. SQLite schema (`core/db.py`)
Unchanged (`profile`, `sessions`, `water_logs`, `reminders`, `memories`, `mood_logs`, `events`). Frames are **never** stored in SQLite or on disk. Guide start/stop (`guide.state`) and every `urgency == "stop"` alert (`guide.alert`) are appended to `events` (text metadata only).

## 9. Orb state derivation (client)
```
connection != connected              → disconnected | connecting | resting
connected & (guiding || visionActive) → seeing (overlay on top of the agent state)
connected & agent state:
  initializing                       → connecting-ish (eyes opening)
  idle / listening-and-silent        → idle
  listening (user speaking)          → listening
  thinking                           → thinking
  speaking                           → speaking
overlays (transient): water ring, reminder pulse, guide alert pulse, safety tint, error
```
Single reducer in `lib/useBaymax.ts` produces `{orbState, overlays[], caption, audioLevel, guiding, visionStreaming, blackScreen}`.
