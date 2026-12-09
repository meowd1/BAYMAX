"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Participant, Room, RoomEvent } from "livekit-client";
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
import { buildWsUrl, createSession, getTodayState } from "@/lib/api";
import { applyJudgeEvent } from "@/lib/judgeEvents";
import type {
  GuideAlert,
  GuideState,
  JudgeSnapshot,
  OrbVisualState,
  ProtocolEnvelope,
  TodayStateResponse,
  ToolCallEventData,
  VisionAnalysisSnapshot,
} from "@/lib/protocol";

function JudgeHeader({
  roomCode,
  connStatus,
  onNewSession,
}: {
  roomCode: string | null;
  connStatus: string;
  onNewSession: () => void;
}) {
  return (
    <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-5 py-3 text-xs">
      <div className="flex items-center gap-3">
        <span className="font-semibold tracking-tight text-neutral-900">
          BAYMAX — behind the glass
        </span>
        <span className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-neutral-700">
          {roomCode ?? "—"}
        </span>
        <span className="text-neutral-500">{connStatus}</span>
      </div>
      <button
        type="button"
        onClick={onNewSession}
        className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-medium text-neutral-700 hover:bg-neutral-50"
      >
        New session
      </button>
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

  const lkRoomRef = useRef<Room | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const lastSeqRef = useRef<number>(0);

  const refreshState = useCallback(async (room: string) => {
    try {
      const st = await getTodayState(room);
      setTodayState(st);
      if (st.guide_state) setGuideState(st.guide_state);
      if (st.alerts) setAlerts(st.alerts);
    } catch {
      // retry on next event
    }
  }, []);

  const connectJudgeWs = useCallback((room: string, token: string) => {
    const ws = new WebSocket(
      buildWsUrl(`/ws/judge?room=${encodeURIComponent(room)}&token=${encodeURIComponent(token)}`)
    );
    ws.onmessage = (ev) => {
      try {
        const snap = JSON.parse(String(ev.data)) as JudgeSnapshot;
        if (snap.type !== "judge.snapshot") return;
        if (snap.thumbnail_b64) setThumbnailB64(snap.thumbnail_b64);
        if (snap.captured_at) setCapturedAt(snap.captured_at);
        if (snap.analysis) setAnalysis(snap.analysis);
        if (snap.guide_state) setGuideState(snap.guide_state);
        if (snap.alerts) setAlerts(snap.alerts);
      } catch {
        // ignore invalid snapshot
      }
    };
    wsRef.current = ws;
  }, []);

  const startNewSession = useCallback(async () => {
    wsRef.current?.close();
    wsRef.current = null;
    if (lkRoomRef.current) {
      await lkRoomRef.current.disconnect();
      lkRoomRef.current = null;
    }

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
      const sess = await createSession();
      setRoomCode(sess.room);
      setPairCode(sess.pairCode);
      setPhoneUrl(sess.phoneUrl);
      void refreshState(sess.room);
      connectJudgeWs(sess.room, sess.visionToken);

      const room = new Room();
      lkRoomRef.current = room;
      const syncPhoneConnected = () => {
        setPhoneConnected(
          Array.from(room.remoteParticipants.values()).some((p) => p.identity.startsWith("phone-"))
        );
      };

      room.on(RoomEvent.ParticipantConnected, (p: Participant) => {
        if (p.identity.startsWith("phone-")) setPhoneConnected(true);
      });
      room.on(RoomEvent.ParticipantDisconnected, syncPhoneConnected);
      room.on(RoomEvent.DataReceived, (payload: Uint8Array, _p, _k, topic?: string) => {
        if (topic !== "baymax.events") return;
        try {
          const env = JSON.parse(new TextDecoder().decode(payload)) as ProtocolEnvelope;
          if (lastSeqRef.current > 0 && env.seq > lastSeqRef.current + 1)
            void refreshState(sess.room);
          lastSeqRef.current = env.seq;
          applyJudgeEvent(env, {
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
          });
        } catch {
          // ignore malformed event
        }
      });

      await room.connect(sess.livekitUrl, sess.judgeToken);
      setConnStatus("connected");
    } catch {
      setConnStatus("error");
    }
  }, [connectJudgeWs, refreshState]);

  useEffect(() => {
    const id = window.setTimeout(() => void startNewSession(), 0);
    return () => {
      window.clearTimeout(id);
      wsRef.current?.close();
      void lkRoomRef.current?.disconnect();
    };
  }, [startNewSession]);

  const auroraCalm = orbState !== "speaking" && orbState !== "listening" && orbState !== "thinking";

  return (
    <div className="min-h-dvh bg-[#FAFAF8] text-neutral-900">
      <JudgeHeader
        roomCode={roomCode}
        connStatus={connStatus}
        onNewSession={() => void startNewSession()}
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
