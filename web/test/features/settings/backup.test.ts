import { describe, expect, it } from "vitest";
import { DEFAULT_APP_STATE } from "@/domain/training/default-state";
import { parseBackup } from "@/features/settings/backup";

describe("parseBackup", () => {
  it("restores a valid exported state", () => {
    const exportedState = structuredClone(DEFAULT_APP_STATE);
    exportedState.unit = "kg";
    exportedState.effort = "none";
    exportedState.routines.push({
      id: "routine-1",
      name: "Strength",
      emoji: "dumbbell",
      ex: [],
    });
    exportedState.workouts.push({
      id: "workout-1",
      d: "2026-08-24",
      routineId: "routine-1",
      name: "Strength",
      start: 1,
      end: 2,
      vol: 1500,
      prs: [],
      entries: [
        {
          id: "0025",
          sets: [
            { w: 60, r: 10, rpe: 8, done: true },
            { w: 60, r: 5, rir: 0, done: true },
            { w: 60, r: 10, done: true },
          ],
        },
      ],
    });

    const restoredState = parseBackup(JSON.stringify(exportedState));

    expect(restoredState.unit).toBe("kg");
    expect(restoredState.routines[0]?.name).toBe("Strength");
    expect(restoredState.effort).toBe("none");
    expect(restoredState.workouts[0]?.entries[0]?.sets).toEqual([
      { w: 60, r: 10, rpe: 8, done: true },
      { w: 60, r: 5, rir: 0, done: true },
      { w: 60, r: 10, done: true },
    ]);
  });

  it("rejects malformed nested workout data", () => {
    const exportedState = {
      ...structuredClone(DEFAULT_APP_STATE),
      workouts: [
        {
          id: "workout-1",
          d: "2026-08-24",
          name: "Bad",
          start: 1,
          end: 2,
          vol: 0,
          entries: [{ id: "exercise-1", sets: [{ done: "yes", w: 20, r: 5 }] }],
        },
      ],
    };

    expect(() => parseBackup(JSON.stringify(exportedState))).toThrow(/Invalid server payload/u);
  });
});
