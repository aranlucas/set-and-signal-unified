// The demo build is the only Set & Signal surface many people ever see, so its seeded history has to
// exercise the stats it is there to show off — including the effort card, which renders as
// dashes on a history that is rated too thinly or not at all.
import { describe, it, expect } from "vitest";
import { buildDemoState } from "@/features/home/demoSeed.js";
import { effortSummary, effortWeeks, hasEffort, avgRir, rirOf } from "@/domain/training/effort.js";
import type { SetFields } from "@/domain/training/history.js";
import type { Workout, WorkoutEntry } from "@/shared/lib/types.js";

const demoState = buildDemoState();

const eachSet = (fn: (s: SetFields, w: Workout, e: WorkoutEntry) => void) => {
  for (const w of demoState.workouts) {
    for (const e of w.entries) {
      for (const s of e.sets) {
        fn(s, w, e);
      }
    }
  }
};

const sum = effortSummary(demoState, 0); // 0 = the whole history

describe("demo seed — effort", () => {
  it("labels the kilogram-authored seed with kilograms", () => {
    expect(demoState.unit).toBe("kg");
  });

  it("rates enough of the history to clear every guard in the effort stats", () => {
    expect(hasEffort(demoState)).toBe(true);
    expect(sum.avg).not.toBeNull();
    expect(sum.hard).toBeGreaterThan(0);
    expect(sum.hard).toBeLessThan(sum.rated);
  });

  it("leaves coverage partial, because that is the normal case the UI states a denominator for", () => {
    expect(sum.rated).toBeLessThan(sum.done);
  });

  it("leaves one exercise unrated throughout, so the per-exercise Effort toggle is absent for it", () => {
    const rated: Record<string, number> = {};
    eachSet((s, _w, e) => {
      rated[e.id] = (rated[e.id] || 0) + (rirOf(s) == null ? 0 : 1);
    });
    const ids = Object.keys(rated);
    expect(ids.filter((id) => rated[id] === 0)).toEqual(["0605"]);

    // …while the rest carry enough rated sessions for a curve of their own (needs 3).
    const shortSessions = ids
      .filter((id) => id !== "0605")
      .map((id) => {
        const sessions = demoState.workouts.filter((w) => {
          const en = w.entries.find((e) => e.id === id);

          // Completed logged sets retain their real discriminated contracts.
          return (
            en &&
            avgRir(
              en.sets
                .filter((s) => s.done)
                .map((set) => ({
                  rir: "rir" in set ? set.rir : undefined,
                  rpe: "rpe" in set ? set.rpe : undefined,
                })),
            ) != null
          );
        });

        return sessions.length < 3 ? id : null;
      });

    expect(shortSessions.filter((id): id is string => id !== null)).toEqual([]);
  });

  it("makes the deload visible as a genuinely easier week", () => {
    const wks = effortWeeks(demoState, 0);
    const easiest = wks.reduce((a, b) => (b.rir > a.rir ? b : a));
    const rest = wks.filter((w) => w !== easiest);
    const restAvg = rest.reduce((a, w) => a + w.rir, 0) / rest.length;
    expect(easiest.rir - restAvg).toBeGreaterThan(1); // a step, not noise
    // and the blocks around it grind toward failure rather than sitting flat
    const hardest = wks.reduce((a, b) => (b.rir < a.rir ? b : a));
    expect(easiest.rir - hardest.rir).toBeGreaterThan(1.5);
    expect(hardest.t).toBeGreaterThan(easiest.t); // the deepest week comes after it
  });
});
