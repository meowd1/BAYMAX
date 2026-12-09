import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CalendarDock } from "@/components/dock/CalendarDock";
import { GlassPanel } from "@/components/GlassPanel";
import { Orb } from "@/components/Orb";
import { AlarmsPanel } from "@/components/panels/AlarmsPanel";
import { TasksPanel } from "@/components/panels/TasksPanel";
import { WebOpenerCard } from "@/components/WebOpenerCard";
import type { TodayStateResponse } from "@/lib/protocol";

const SAMPLE_TODAY: TodayStateResponse = {
  water: { total_ml: 750, goal_ml: 2000, remaining_ml: 1250, last_logged_at: null, logs: [] },
  reminders: [],
  alarms: [
    {
      id: 1,
      label: "Morning Walk",
      time_of_day: "07:00",
      repeat: "daily",
      status: "active",
    },
  ],
  schedule: [
    {
      id: 2,
      title: "Clinic Checkup",
      starts_at: "2026-12-09T11:00:00Z",
      start_hhmm: "16:30",
      remind_before_min: 15,
      status: "active",
    },
  ],
  schedule_month: [],
  tasks: [
    {
      id: 3,
      title: "Refill bottle",
      priority: "high",
      status: "open",
      due_label: "Today",
    },
  ],
  memories: [],
  moods: [],
  summary_hint: {},
  guide_state: { active: false, degraded: false, reason: null },
  alerts: [],
};

describe("UI Components", () => {
  it("renders Orb across states with seeing ring and overlays", () => {
    const { container } = render(
      <Orb
        state="speaking"
        audioLevel={0.4}
        seeing={true}
        guiding={true}
        overlays={[{ kind: "water", totalMl: 1000, goalMl: 2000, until: Date.now() + 5000 }]}
      />
    );
    expect(container.firstChild).not.toBeNull();
  });

  it("renders CalendarDock compactly, triggers task completion, and honors hidden state", () => {
    const onCompleteTask = vi.fn();
    const { rerender } = render(
      <CalendarDock
        state={SAMPLE_TODAY}
        theme="night"
        open={false}
        onOpenChange={() => {}}
        hidden={false}
        onCompleteTask={onCompleteTask}
      />
    );
    expect(screen.getByText(/750 \/ 2000 ml/)).toBeInTheDocument();
    expect(screen.getByText("Morning Walk")).toBeInTheDocument();
    const taskBtn = screen.getByRole("button", { name: "Refill bottle, mark complete" });
    fireEvent.click(taskBtn);
    expect(onCompleteTask).toHaveBeenCalledWith(3);

    rerender(
      <CalendarDock
        state={SAMPLE_TODAY}
        theme="night"
        open={false}
        onOpenChange={() => {}}
        hidden={true}
      />
    );
    expect(screen.queryByText(/750 \/ 2000 ml/)).not.toBeInTheDocument();
  });

  it("renders GlassPanel with AlarmsPanel / TasksPanel and handles Close", () => {
    const onClose = vi.fn();
    render(
      <GlassPanel panel="alarms" title="Alarms" ttlSeconds={8} onClose={onClose}>
        <AlarmsPanel alarms={SAMPLE_TODAY.alarms ?? []} />
        <TasksPanel tasks={SAMPLE_TODAY.tasks ?? []} />
      </GlassPanel>
    );
    expect(screen.getByText("Morning Walk")).toBeInTheDocument();
    expect(screen.getByText("Refill bottle")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close Alarms panel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders WebOpenerCard with listening pause notice and triggers Open/Cancel", () => {
    const onOpen = vi.fn();
    const onCancel = vi.fn();
    render(
      <WebOpenerCard
        pending={{
          site: "wikipedia",
          label: "Wikipedia: hydration",
          url: "https://en.wikipedia.org/wiki/Special:Search?search=hydration",
          expires_at: Math.floor(Date.now() / 1000) + 20,
        }}
        onOpen={onOpen}
        onCancel={onCancel}
      />
    );
    expect(screen.getByText(/Listening pauses while you visit wikipedia/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Wikipedia: hydration" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel opening site" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
