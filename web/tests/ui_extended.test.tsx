import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { Aurora } from "@/components/Aurora";
import { AuroraGL } from "@/components/AuroraGL";
import { CameraTile } from "@/components/CameraTile";
import { KeyboardFallback } from "@/components/KeyboardFallback";
import { YouTubePlayerCard } from "@/components/YouTubePlayerCard";
import { CalendarDock } from "@/components/dock/CalendarDock";
import { MonthGrid } from "@/components/dock/MonthGrid";
import { SchedulePanel } from "@/components/panels/SchedulePanel";
import type { MediaStatePayload, TodayStateResponse } from "@/lib/protocol";

const RICH_TODAY: TodayStateResponse = {
  water: { total_ml: 1000, goal_ml: 2000, remaining_ml: 1000, last_logged_at: null, logs: [] },
  reminders: [],
  alarms: [{ id: 1, label: "Medication", time_of_day: "21:00", repeat: "daily", status: "active" }],
  schedule: [
    {
      id: 2,
      title: "Eye Clinic",
      starts_at: "2026-12-09T10:00:00Z",
      start_hhmm: "15:30",
      end_hhmm: "16:30",
      location: "City Care",
      remind_before_min: 15,
      status: "active",
    },
    {
      id: 3,
      title: "Call Mom",
      starts_at: "2026-12-09T10:30:00Z",
      start_hhmm: "16:00",
      remind_before_min: 10,
      status: "active",
    },
  ],
  schedule_month: [
    {
      id: 2,
      title: "Eye Clinic",
      starts_at: "2026-12-09T10:00:00Z",
      start_hhmm: "15:30",
      remind_before_min: 15,
      status: "active",
    },
  ],
  tasks: [{ id: 4, title: "Buy fruit", priority: "high", status: "open", due_label: "Today" }],
  memories: [],
  moods: [],
  summary_hint: {},
  guide_state: { active: false, degraded: false, reason: null },
  alerts: [],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Extended UI components", () => {
  it("renders CameraTile when streaming, toggles expand, shows hazard markers, and hides in blackScreen", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const fakeStream = { getTracks: () => [] } as unknown as MediaStream;
    const { container, rerender } = render(
      <CameraTile
        stream={fakeStream}
        streaming={true}
        facing="front"
        blackScreen={false}
        guiding={true}
        isSendingFrame={true}
        hazards={[
          {
            label: "Chair",
            clock_position: 11,
            distance_steps_approx: 2,
            motion: "static",
            urgency: "stop",
          },
        ]}
      />
    );
    const tile = screen.getByRole("button", { name: /Live front camera preview/i });
    expect(tile).toBeInTheDocument();
    expect((await axe(container)).violations).toHaveLength(0);

    fireEvent.click(tile);
    expect(screen.getByText("11h")).toBeInTheDocument();
    expect(screen.getByText(/AI sees this \(local preview\)/i)).toBeInTheDocument();

    rerender(
      <CameraTile
        stream={fakeStream}
        streaming={true}
        facing="rear"
        blackScreen={true}
        guiding={false}
        isSendingFrame={false}
      />
    );
    expect(screen.queryByRole("button", { name: /camera preview/i })).not.toBeInTheDocument();
  });

  it("renders YouTubePlayerCard with mocked YT Player, controls actions, and handles embed error", async () => {
    const mockPlayer = {
      playVideo: vi.fn(),
      pauseVideo: vi.fn(),
      setVolume: vi.fn(),
      getPlayerState: vi.fn(() => 2),
      destroy: vi.fn(),
    };
    let capturedEvents: {
      onReady?: (ev: { target: typeof mockPlayer }) => void;
      onStateChange?: (ev: { data: number }) => void;
      onError?: (ev: { data: number }) => void;
    } = {};

    class FakePlayer {
      constructor(_el: HTMLElement, opts: { events?: typeof capturedEvents }) {
        capturedEvents = opts.events ?? {};
        return mockPlayer;
      }
    }

    (window as unknown as { YT?: unknown }).YT = { Player: FakePlayer };

    const media: MediaStatePayload = {
      status: "playing",
      id: "yt-123",
      title: "Calm Rain",
      channel: "Nature Sounds",
      duration: "10:00",
      volume: 60,
    };
    const onMediaAction = vi.fn();
    const onFallback = vi.fn();
    const { container } = render(
      <YouTubePlayerCard
        media={media}
        ducked={true}
        forcePaused={false}
        onMediaAction={onMediaAction}
        onNonEmbeddableFallback={onFallback}
      />
    );

    await act(async () => {
      await Promise.resolve();
      capturedEvents.onReady?.({ target: mockPlayer });
      capturedEvents.onStateChange?.({ data: 1 });
    });

    expect(mockPlayer.setVolume).toHaveBeenCalled();
    expect((await axe(container)).violations).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Close YouTube player/i }));
    expect(onMediaAction).toHaveBeenCalledWith({
      action: "close",
      id: "yt-123",
      title: "Calm Rain",
    });

    act(() => {
      capturedEvents.onError?.({ data: 150 });
    });
    expect(onFallback).toHaveBeenCalledWith("yt-123", "Calm Rain");
    delete (window as unknown as { YT?: unknown }).YT;
  });

  it("renders Aurora across states and triggers AuroraGL fallback cleanly when WebGL is unavailable", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const { container, rerender } = render(
      <Aurora
        state="speaking"
        audioLevel={0.7}
        seeing={true}
        guiding={false}
        blackScreen={false}
        theme="night"
      />
    );
    expect(container.firstChild).not.toBeNull();

    rerender(
      <Aurora
        state="disconnected"
        audioLevel={0}
        seeing={false}
        guiding={false}
        blackScreen={false}
        theme="light"
      />
    );
    expect(container.firstChild).toBeNull();

    const onFallback = vi.fn();
    render(
      <AuroraGL
        state="listening"
        audioLevel={0.2}
        micLevel={0.5}
        seeing={false}
        guiding={false}
        blackScreen={false}
        onFallbackToCss={onFallback}
      />
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onFallback).toHaveBeenCalledWith(true);
  });

  it("submits text via KeyboardFallback and renders CalendarDock + MonthGrid + SchedulePanel", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<KeyboardFallback disabled={false} onSend={onSend} />);
    fireEvent.click(screen.getByRole("button", { name: /Open text input/i }));
    const input = screen.getByRole("textbox", { name: /Type a message to BAYMAX/i });
    fireEvent.change(input, { target: { value: "  hello baymax  " } });
    fireEvent.submit(input.closest("form")!);
    expect(onSend).toHaveBeenCalledWith("hello baymax");

    const onToggleTheme = vi.fn();
    const onOpenChange = vi.fn();
    const onCompleteTask = vi.fn();
    const { container } = render(
      <CalendarDock
        state={RICH_TODAY}
        theme="night"
        onToggleTheme={onToggleTheme}
        open={true}
        onOpenChange={onOpenChange}
        hidden={false}
        onCompleteTask={onCompleteTask}
        variant="judge"
      />
    );
    expect(screen.getAllByText(/Eye Clinic/).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole("button", { name: /Switch to light theme/i }));
    expect(onToggleTheme).toHaveBeenCalled();

    const onSelectDate = vi.fn();
    render(
      <MonthGrid
        selectedDate="2026-12-09"
        todayDate="2026-12-09"
        dotDates={new Set(["2026-12-09"])}
        onSelectDate={onSelectDate}
      />
    );
    const prevBtns = screen.getAllByRole("button", { name: /Previous month/i });
    const nextBtns = screen.getAllByRole("button", { name: /Next month/i });
    fireEvent.click(prevBtns[0]!);
    fireEvent.click(nextBtns[0]!);
    expect((await axe(container)).violations).toHaveLength(0);

    render(<SchedulePanel items={RICH_TODAY.schedule ?? []} />);
    expect(screen.getAllByText(/Eye Clinic/).length).toBeGreaterThanOrEqual(1);
  });
});
