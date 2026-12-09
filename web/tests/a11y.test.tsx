import { render } from "@testing-library/react";
import { axe } from "vitest-axe";
import { describe, expect, it } from "vitest";
import { CalendarDock } from "@/components/dock/CalendarDock";
import { GlassPanel } from "@/components/GlassPanel";
import { KeyboardFallback } from "@/components/KeyboardFallback";
import { Orb } from "@/components/Orb";
import { AlarmsPanel } from "@/components/panels/AlarmsPanel";
import { SchedulePanel } from "@/components/panels/SchedulePanel";
import { TasksPanel } from "@/components/panels/TasksPanel";
import { WebOpenerCard } from "@/components/WebOpenerCard";
import type { TodayStateResponse } from "@/lib/protocol";

const SAMPLE_STATE: TodayStateResponse = {
  water: { total_ml: 500, goal_ml: 2000, remaining_ml: 1500, last_logged_at: null, logs: [] },
  reminders: [],
  alarms: [{ id: 1, label: "Stretch", time_of_day: "08:00", repeat: "daily", status: "active" }],
  schedule: [
    {
      id: 2,
      title: "Check-in",
      starts_at: "2026-12-09T10:00:00Z",
      start_hhmm: "15:30",
      remind_before_min: 15,
      status: "active",
    },
  ],
  schedule_month: [],
  tasks: [{ id: 3, title: "Order refills", priority: "high", status: "open", due_label: "Today" }],
  memories: [],
  moods: [],
  summary_hint: {},
  guide_state: { active: false, degraded: false, reason: null },
  alerts: [],
};

describe("Automated axe accessibility checks", () => {
  it("reports zero axe violations across Orb, KeyboardFallback, WebOpenerCard, Panels, and CalendarDock", async () => {
    const { container } = render(
      <div>
        <main>
          <Orb state="idle" overlays={[]} audioLevel={0} seeing={false} guiding={false} />
          <KeyboardFallback disabled={false} onSend={async () => {}} />
          <WebOpenerCard
            pending={{
              site: "youtube",
              label: "YouTube",
              url: "https://www.youtube.com",
              expires_at: Math.floor(Date.now() / 1000) + 20,
            }}
            onOpen={() => {}}
            onCancel={() => {}}
          />
          <GlassPanel panel="alarms" title="Alarms" ttlSeconds={8} onClose={() => {}}>
            <AlarmsPanel alarms={SAMPLE_STATE.alarms ?? []} />
            <SchedulePanel items={SAMPLE_STATE.schedule ?? []} />
            <TasksPanel tasks={SAMPLE_STATE.tasks ?? []} />
          </GlassPanel>
        </main>
        <CalendarDock
          state={SAMPLE_STATE}
          theme="night"
          onToggleTheme={() => {}}
          open={false}
          onOpenChange={() => {}}
          hidden={false}
        />
      </div>
    );

    const results = await axe(container);
    expect(results.violations).toHaveLength(0);
  });
});
