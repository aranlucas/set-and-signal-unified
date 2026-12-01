import { renderWithTranslations as renderToStaticMarkup } from "@test/render-with-i18n";
import { describe, expect, it } from "vitest";
import { PlannedSessions } from "@/features/workout/PlannedSessions";
import type { PlannedSession } from "@/domain/training/schedule";

const sessions: PlannedSession[] = [
  {
    key: "rehab:1",
    routineId: "rehab",
    routine: { id: "rehab", name: "Rehab", emoji: "", ex: [] },
    completed: true,
  },
  {
    key: "run:1",
    routineId: "run",
    routine: { id: "run", name: "Easy run", emoji: "", ex: [] },
    completed: false,
    start: "18:00",
    label: "Three miles",
  },
];

describe("daily planned workouts", () => {
  it("prevents starting another workout while a session is active", () => {
    const markup = renderToStaticMarkup(
      <PlannedSessions sessions={sessions} onStart={() => {}} disabled />,
    );

    expect(markup).toContain('disabled=""');
  });
});
