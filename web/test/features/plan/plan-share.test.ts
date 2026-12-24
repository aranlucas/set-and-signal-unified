import { requireFixture } from "@test/require-fixture";
import { describe, expect, it } from "vitest";
import { buildPlanBundle, mergePlan, parsePlan } from "@/features/plan/plan-share";
import { DEFAULT_APP_STATE } from "@/domain/training/default-state";

describe("multi-session plan sharing", () => {
  it("preserves ordered sessions and metadata through export and import with new routine IDs", () => {
    const source = structuredClone(DEFAULT_APP_STATE);
    source.routines = [
      { id: "rehab", name: "Rehab", emoji: "", ex: [] },
      { id: "run", name: "Run", emoji: "", ex: [] },
    ];
    source.week = {
      2: [{ routineId: "rehab" }, { routineId: "run", start: "18:00", label: "Easy" }],
    };
    const exported = buildPlanBundle(source);
    expect(exported.opengym_plan).toBe(2);
    const destination = structuredClone(DEFAULT_APP_STATE);
    mergePlan(destination, parsePlan(JSON.stringify(exported)), { schedule: true });
    const sessions = requireFixture(destination.week[2]);
    expect(
      sessions.map(
        (session) => destination.routines.find((routine) => routine.id === session.routineId)?.name,
      ),
    ).toEqual(["Rehab", "Run"]);
    expect(sessions[1]).toMatchObject({ start: "18:00", label: "Easy" });
    expect(sessions[1].routineId).not.toBe("run");
  });

  it.each([
    [{ start: "6pm" }, {}],
    [{ start: "25:00" }, {}],
    [{ start: "18:00:00" }, {}],
    [{ start: " 7:30 " }, { start: "07:30" }],
    [{ start: "18:00", label: "  " }, { start: "18:00" }],
    [{ label: "é".repeat(81) }, { label: "é".repeat(80) }],
    [{ label: "🏃".repeat(80) }, { label: "🏃".repeat(80) }],
  ])("imports session details the API accepts: %j", (details, expected) => {
    const parsed = parsePlan(
      JSON.stringify({
        opengym_plan: 2,
        exported: "2026-09-15",
        name: "Plan",
        week: { 2: [{ routineId: "a", ...details }] },
        routines: [{ id: "a", name: "A", ex: [] }],
        customEx: [],
      }),
    );

    expect(parsed.week).toEqual({ 2: [{ routineId: "a", ...expected }] });
    expect(parsed.scheduledDays).toBe(1);
  });

  it.each([
    { opengym_plan: 1, week: { 2: [{ routineId: "a" }] } },
    { opengym_plan: 2, week: { 2: "a" } },
  ])("rejects obsolete plan formats: %j", (fields) => {
    expect(() =>
      parsePlan(
        JSON.stringify({
          ...fields,
          exported: "2026-09-15",
          name: "Plan",
          routines: [],
          customEx: [],
        }),
      ),
    ).toThrow(/Set & Signal plan file/u);
  });
});

describe("plan import isolation", () => {
  it("can import a custom-exercise bundle into independent profiles without modifying it", () => {
    const source = structuredClone(DEFAULT_APP_STATE);
    source.customEx = [{ id: "custom-row", n: "My row", bp: "back", custom: true }];
    source.routines = [
      { id: "row-plan", name: "Rows", emoji: "", ex: [{ id: "custom-row", sets: 3, reps: 8 }] },
    ];
    const bundle = parsePlan(buildPlanBundle(source));
    const original = structuredClone(bundle);
    const first = structuredClone(DEFAULT_APP_STATE);
    const second = structuredClone(DEFAULT_APP_STATE);

    mergePlan(first, bundle);
    mergePlan(second, bundle);

    expect(bundle).toEqual(original);
    expect(first.routines[0].ex[0].id).toBe(first.customEx[0].id);
    expect(second.routines[0].ex[0].id).toBe(second.customEx[0].id);
    first.routines[0].ex[0].reps = 12;
    expect(second.routines[0].ex[0].reps).toBe(8);
    expect(bundle.routines[0].ex[0].reps).toBe(8);
  });
});
