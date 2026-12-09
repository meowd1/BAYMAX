import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Feed } from "@/components/judge/Feed";
import { Latency } from "@/components/judge/Latency";
import { PairingQR } from "@/components/judge/PairingQR";
import { SeenFrame } from "@/components/judge/SeenFrame";
import { TodayState } from "@/components/judge/TodayState";
import type { TodayStateResponse } from "@/lib/protocol";
import { fetchFromBackend, getServerBackendUrl } from "@/lib/serverBackend";

const TODAY_SAMPLE: TodayStateResponse = {
  water: { total_ml: 750, goal_ml: 2000, remaining_ml: 1250, last_logged_at: null, logs: [] },
  reminders: [
    { id: 1, title: "Stretch", due_at: "2026-12-09T12:00:00Z", status: "pending", repeat: "none" },
  ],
  alarms: [],
  schedule: [],
  schedule_month: [],
  tasks: [],
  memories: [
    {
      id: 2,
      category: "preference",
      text: "Likes warm tea",
      confirmed_via: "voice",
      confirmed_at: "2026-12-09T10:00:00Z",
    },
  ],
  moods: [
    { id: 3, label: "calm", score: 4, note: "Doing well", logged_at: "2026-12-09T09:00:00Z" },
  ],
  summary_hint: {},
  guide_state: { active: true, degraded: false, reason: null },
  alerts: [],
};

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Judge dashboard components and serverBackend helper", () => {
  it("renders Feed, Latency, and PairingQR across empty and active states", () => {
    render(<Feed transcripts={[]} toolCalls={[]} />);
    expect(screen.getByText(/Waiting for speech/i)).toBeInTheDocument();

    render(
      <Feed
        transcripts={[{ id: "t1", speaker: "user", text: "Hi BAYMAX", ts: 1 }]}
        toolCalls={[
          {
            call_id: "c1",
            name: "log_water",
            args: { amount_ml: 250 },
            status: "succeeded",
            ms: 20,
          },
        ]}
      />
    );
    expect(screen.getByText(/Hi BAYMAX/)).toBeInTheDocument();
    expect(screen.getByText(/log_water/)).toBeInTheDocument();

    render(<Latency samplesMs={[120, 80, 200]} lastGesture="thumbs_up" />);
    expect(screen.getByText(/med: 120 ms/i)).toBeInTheDocument();
    expect(screen.getByText(/thumbs_up/)).toBeInTheDocument();

    const { rerender } = render(
      <PairingQR phoneUrl={null} room="bx-1" pairCode="1234" phoneConnected={false} />
    );
    expect(screen.getByText(/Creating room/i)).toBeInTheDocument();

    rerender(
      <PairingQR
        phoneUrl="https://baymax.test/?room=bx-1&pair=1234"
        room="bx-1"
        pairCode="1234"
        phoneConnected={false}
      />
    );
    expect(screen.getAllByText(/1234/).length).toBeGreaterThanOrEqual(1);
    const link = screen.getByRole("link", { name: /Open phone view/i });
    expect(link).toHaveAttribute("href", "https://baymax.test/?room=bx-1&pair=1234");
    expect(screen.getByRole("button", { name: /Copy link/i })).toBeInTheDocument();

    rerender(
      <PairingQR
        phoneUrl="https://baymax.test/?room=bx-1"
        room="bx-1"
        pairCode={null}
        phoneConnected={true}
      />
    );
    expect(screen.getByText(/Phone connected/)).toBeInTheDocument();
  });

  it("renders SeenFrame and TodayState with loading and populated states", () => {
    render(
      <SeenFrame
        thumbnailB64="AA=="
        capturedAt={Math.floor(Date.now() / 1000)}
        guideState={{ active: true, degraded: false, reason: null }}
        analysis={{
          task: "hazards",
          filtered_summary: "Step at 12 o'clock",
          captured_at: Math.floor(Date.now() / 1000),
          ms: 210,
          result: {
            scene_quality: "ok",
            items: [
              {
                label: "Curb",
                clock_position: 12,
                distance_steps_approx: 2,
                motion: "static",
                urgency: "stop",
              },
            ],
            captured_at: Math.floor(Date.now() / 1000),
          },
        }}
        alerts={[
          {
            type: "guide.alert",
            urgency: "stop",
            text: "Curb ahead",
            clock: 12,
            steps: 2,
            captured_at: 1,
          },
        ]}
      />
    );
    expect(screen.getAllByText(/Curb/).length).toBeGreaterThanOrEqual(1);

    const { rerender } = render(<TodayState state={null} />);
    expect(screen.getByText(/Loading today's state/i)).toBeInTheDocument();
    rerender(<TodayState state={TODAY_SAMPLE} />);
    expect(screen.getByText(/750 \/ 2000 ml/)).toBeInTheDocument();
    expect(screen.getByText(/Likes warm tea/)).toBeInTheDocument();
  });

  it("reads BACKEND_URL and proxies requests via fetchFromBackend", async () => {
    vi.stubEnv("BACKEND_URL", "https://api.internal.test");
    expect(getServerBackendUrl()).toBe("https://api.internal.test");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ status: "ok" }), { status: 200 }));

    const res = await fetchFromBackend("/api/health");
    expect(res.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      new URL("/api/health", "https://api.internal.test"),
      undefined
    );
  });
});
