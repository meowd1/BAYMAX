"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Room } from "livekit-client";
import { Orb } from "@/components/Orb";
import { CalendarDock } from "@/components/dock/CalendarDock";
import { Feed, type TranscriptLine } from "@/components/judge/Feed";
import { Latency } from "@/components/judge/Latency";
import { PairingQR } from "@/components/judge/PairingQR";
import { SeenFrame } from "@/components/judge/SeenFrame";
import { TodayState } from "@/components/judge/TodayState";
import { AlarmsPanel } from "@/components/panels/AlarmsPanel";
import { SchedulePanel } from "@/components/panels/SchedulePanel";
import { TasksPanel } from "@/components/panels/TasksPanel";
import { buildWsUrl, getTodayState } from "@/lib/api";
import {
  attachJudgeRoomListeners,
  createOrAttachSession,
  readFreshLocalRoom,
  readInitialJudgeRoom,
  syncJudgeRoomParticipants,
} from "@/lib/judgeEvents";
import type {
  GuideAlert,
  GuideState,
  JudgeSnapshot,
  OrbVisualState,
  TodayStateResponse,
  ToolCallEventData,
  VisionAnalysisSnapshot,
} from "@/lib/protocol";

function JudgeHeader({
  roomCode,
  connStatus,
  detectedRoom,
  onAttachRoom,
  onNewSession,
}: {
  roomCode: string | null;
  connStatus: string;
  detectedRoom: string | null;
  onAttachRoom: (room: string) => void;
  onNewSession: () => void;
}) {
  const showAttach = Boolean(detectedRoom && detectedRoom !== roomCode);
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-white px-5 py-3 text-xs">
      <div className="flex items-center gap-3">
        <span className="font-semibold tracking-tight text-neutral-900">
          BAYMAX — behind the glass
        </span>
        <span className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-neutral-700">
          {roomCode ?? "—"}
        </span>
        <span className="text-neutral-500">{connStatus}</span>
      </div>
      <div className="flex items-center gap-2">
        {showAttach && detectedRoom && (
          <button
            type="button"
            onClick={() => onAttachRoom(detectedRoom)}
            className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-medium text-emerald-800 hover:bg-emerald-100"
          >
            Watch active room ({detectedRoom})
          </button>
        )}
        <button
          type="button"
          onClick={onNewSession}
          className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-medium text-neutral-700 hover:bg-neutral-50"
        >
          New session
        </button>
      </div>
    </header>
  );
}

function JudgeBottomPanels({ todayState }: { todayState: TodayStateResponse | null }) {
  const alarms = todayState?.alarms ?? [];
  const schedule = todayState?.schedule ?? [];
  const tasks = todayState?.tasks ?? [];
  const sections = [
    { title: `Alarms (${alarms.length})`, body: <AlarmsPanel alarms={alarms} variant="judge" /> },
    {
      title: `Today's Schedule (${schedule.length})`,
      body: <SchedulePanel items={schedule} variant="judge" />,
    },
    { title: `Tasks (${tasks.length})`, body: <TasksPanel tasks={tasks} variant="judge" /> },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {sections.map((sec) => (
        <section key={sec.title} className="rounded-xl border border-neutral-200 bg-white p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {sec.title}
          </h3>
          {sec.body}
        </section>
      ))}
    </div>
  );
}

interface JudgeWsTargets {
  sessionGenRef: { current: number };
  wsRef: { current: WebSocket | null };
  wsTimerRef: { current: number | null };
  setThumbnailB64: (val: string | null) => void;
  setCapturedAt: (val: number | null) => void;
  setAnalysis: (val: VisionAnalysisSnapshot | null) => void;
  setGuideState: (val: GuideState) => void;
  setAlerts: (val: GuideAlert[]) => void;
}

function applyJudgeSnapshot(snap: JudgeSnapshot, t: JudgeWsTargets): void {
  if (snap.type !== "judge.snapshot") return;
  if (snap.thumbnail_b64) t.setThumbnailB64(snap.thumbnail_b64);
  if (snap.captured_at) t.setCapturedAt(snap.captured_at);
  if (snap.analysis) t.setAnalysis(snap.analysis);
  if (snap.guide_state) t.setGuideState(snap.guide_state);
  if (snap.alerts) t.setAlerts(snap.alerts);
}

function openJudgeWebSocket(room: string, token: string, gen: number, t: JudgeWsTargets): void {
  const ws = new WebSocket(
    buildWsUrl(`/ws/judge?room=${encodeURIComponent(room)}&token=${encodeURIComponent(token)}`)
  );
  ws.onmessage = (ev) => {
    try {
      applyJudgeSnapshot(JSON.parse(String(ev.data)) as JudgeSnapshot, t);
    } catch {
      // ignore invalid snapshot
    }
  };
  ws.onclose = () => {
    if (t.sessionGenRef.current !== gen) return;
    t.wsTimerRef.current = window.setTimeout(() => {
      if (t.sessionGenRef.current === gen) openJudgeWebSocket(room, token, gen, t);
    }, 1500);
  };
  t.wsRef.current = ws;
}

function cleanupJudgeResources(refs: {
  sessionGenRef: { current: number };
  wsTimerRef: { current: number | null };
  wsRef: { current: WebSocket | null };
  lkRoomRef: { current: Room | null };
}): void {
  refs.sessionGenRef.current += 1;
  if (refs.wsTimerRef.current !== null) window.clearTimeout(refs.wsTimerRef.current);
  refs.wsRef.current?.close();
  void refs.lkRoomRef.current?.disconnect();
}

export default function JudgePage() {
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [phoneUrl, setPhoneUrl] = useState<string | null>(null);
  const [phoneConnected, setPhoneConnected] = useState(false);
  const [connStatus, setConnStatus] = useState("connecting");
  const [orbState, setOrbState] = useState<OrbVisualState>("disconnected");
  const [todayState, setTodayState] = useState<TodayStateResponse | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptLine[]>([]);
  const [toolCalls, setToolCalls] = useState<ToolCallEventData[]>([]);
  const [latencyMs, setLatencyMs] = useState<number[]>([]);
  const [lastGesture, setLastGesture] = useState<string | null>(null);
  const [thumbnailB64, setThumbnailB64] = useState<string | null>(null);
  const [capturedAt, setCapturedAt] = useState<number | null>(null);
  const [guideState, setGuideState] = useState<GuideState>({ active: false, degraded: false });
  const [analysis, setAnalysis] = useState<VisionAnalysisSnapshot | null>(null);
  const [alerts, setAlerts] = useState<GuideAlert[]>([]);
  const [phoneTheme, setPhoneTheme] = useState<"night" | "light">("night");
  const [mediaStatusLine, setMediaStatusLine] = useState<string | null>(null);
  const [detectedRoom, setDetectedRoom] = useState<string | null>(null);

  const lkRoomRef = useRef<Room | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const wsTimerRef = useRef<number | null>(null);
  const lastSeqRef = useRef<number>(0);
  const sessionGenRef = useRef<number>(0);

  const refreshState = useCallback(async (room: string) => {
    try {
      const st = await getTodayState(room);
      setTodayState(st);
      if (st.guide_state) setGuideState(st.guide_state);
      if (st.alerts) setAlerts(st.alerts);
      if (st.analysis) setAnalysis(st.analysis);
    } catch {
      // retry on next event
    }
  }, []);

  const connectJudgeWs = useCallback(
    (room: string, token: string, gen: number) =>
      openJudgeWebSocket(room, token, gen, {
        sessionGenRef,
        wsRef,
        wsTimerRef,
        setThumbnailB64,
        setCapturedAt,
        setAnalysis,
        setGuideState,
        setAlerts,
      }),
    []
  );

  const startSession = useCallback(
    async (targetRoom?: string) => {
      const gen = ++sessionGenRef.current;
      if (wsTimerRef.current !== null) window.clearTimeout(wsTimerRef.current);
      wsRef.current?.close();
      wsRef.current = null;
      if (lkRoomRef.current) {
        await lkRoomRef.current.disconnect();
        lkRoomRef.current = null;
      }
      if (sessionGenRef.current !== gen) return;

      setConnStatus("creating");
      setPhoneConnected(false);
      setOrbState("disconnected");
      setTranscripts([]);
      setToolCalls([]);
      setThumbnailB64(null);
      setAnalysis(null);
      setAlerts([]);
      lastSeqRef.current = 0;

      try {
        const sess = await createOrAttachSession(targetRoom);
        if (sessionGenRef.current !== gen) return;

        setRoomCode(sess.room);
        setPairCode(sess.pairCode);
        setPhoneUrl(sess.phoneUrl);
        void refreshState(sess.room);
        connectJudgeWs(sess.room, sess.visionToken, gen);

        const room = new Room();
        lkRoomRef.current = room;
        attachJudgeRoomListeners(
          room,
          {
            room: sess.room,
            refreshState,
            setOrbState,
            setTranscripts,
            setToolCalls,
            setLatencyMs,
            setLastGesture,
            setPhoneTheme,
            setMediaStatusLine,
            setAnalysis,
            setGuideState,
          },
          lastSeqRef,
          setPhoneConnected
        );

        await room.connect(sess.livekitUrl, sess.judgeToken);
        if (sessionGenRef.current !== gen) {
          await room.disconnect();
          return;
        }
        syncJudgeRoomParticipants(room, setPhoneConnected, setOrbState);
        setConnStatus("connected");
      } catch {
        if (sessionGenRef.current === gen) setConnStatus("error");
      }
    },
    [connectJudgeWs, refreshState]
  );

  useEffect(() => {
    const id = window.setTimeout(() => void startSession(readInitialJudgeRoom()), 0);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === "baymax.last_room") setDetectedRoom(readFreshLocalRoom() ?? null);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("storage", onStorage);
      cleanupJudgeResources({ sessionGenRef, wsTimerRef, wsRef, lkRoomRef });
    };
  }, [startSession]);

  const auroraCalm = orbState !== "speaking" && orbState !== "listening" && orbState !== "thinking";

  return (
    <div className="min-h-dvh bg-[#FAFAF8] text-neutral-900">
      <JudgeHeader
        roomCode={roomCode}
        connStatus={connStatus}
        detectedRoom={detectedRoom}
        onAttachRoom={(room) => void startSession(room)}
        onNewSession={() => void startSession()}
      />

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-4">
          <div className="flex flex-col items-center justify-center rounded-xl border border-neutral-200 bg-white p-6">
            <Orb
              state={orbState}
              overlays={[]}
              audioLevel={0}
              seeing={guideState.active}
              guiding={guideState.active}
              sizePx={210}
            />
            <div className="mt-4 text-xs font-medium uppercase tracking-wider text-neutral-500">
              Orb state: <span className="text-neutral-900">{orbState}</span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[11px] text-neutral-500">
              <span>Theme: {phoneTheme}</span>
              <span>·</span>
              <span>Aurora: {auroraCalm ? "calm" : "active"}</span>
            </div>
          </div>
          <Latency samplesMs={latencyMs} lastGesture={lastGesture} />
          <PairingQR
            phoneUrl={phoneUrl}
            room={roomCode}
            pairCode={pairCode}
            phoneConnected={phoneConnected}
          />
        </div>

        <div className="space-y-4 lg:col-span-8">
          <SeenFrame
            thumbnailB64={thumbnailB64}
            capturedAt={capturedAt}
            guideState={guideState}
            analysis={analysis}
            alerts={alerts}
          />
          <Feed transcripts={transcripts} toolCalls={toolCalls} />
          {mediaStatusLine && (
            <div className="rounded-xl border border-neutral-200 bg-white px-4 py-2.5 text-xs font-medium text-neutral-700">
              {mediaStatusLine}
            </div>
          )}
          <CalendarDock
            state={todayState}
            theme={phoneTheme}
            open={true}
            onOpenChange={() => {}}
            hidden={false}
            variant="judge"
          />
          <TodayState state={todayState} />
          <JudgeBottomPanels todayState={todayState} />
        </div>
      </main>

      <footer className="border-t border-neutral-200 bg-white px-5 py-3 text-center text-[11px] text-neutral-500">
        BAYMAX is a wellness companion &amp; extra pair of eyes — not a medical device, not a
        replacement for your cane or guide, and never certifies crossing or path safety.
      </footer>
    </div>
  );
}
