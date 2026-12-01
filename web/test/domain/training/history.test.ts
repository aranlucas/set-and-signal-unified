import { requireFixture } from "@test/require-fixture";
import { describe, it, expect } from "vitest";
import {
  modeOf,
  fmtSec,
  setLabel,
  defaultConfig,
  buildSets,
  exLine,
  workoutVolume,
  effortOf,
  stepEffort,
  capEffort,
  isBw,
  sideReps,
  repStep,
  bestWeightFor,
  bestWeightsFor,
  type WorkoutLike,
} from "@/domain/training/history.js";
import { EXDB } from "@/domain/exercises/exercises.js";

// Real ids out of the shipped catalogue, so the body-part fallback is exercised for real.
const CARDIO = requireFixture(EXDB.find((e) => e.bp === "cardio")).id;

// A *loaded* lift: the catalogue's first non-cardio entry is a sit-up, which since issue #32
// defaults to bodyweight and would quietly send every label test down the other path.
const LIFT = requireFixture(EXDB.find((e) => e.bp !== "cardio" && e.eq !== "body weight")).id;

const BW = requireFixture(EXDB.find((e) => e.eq === "body weight")).id;

const BARBELL = requireFixture(EXDB.find((e) => e.eq === "barbell")).id;

describe("bestWeightsFor", () => {
  it("keeps completed working-set records and confirmed top weights across sessions", () => {
    const workouts: WorkoutLike[] = [
      {
        d: "2026-01-01",
        entries: [
          {
            id: LIFT,
            sets: [
              { w: 50, done: true },
              { w: 200, done: false },
            ],
          },
          { id: BW, sets: [{ w: 0, done: true }] },
          { id: CARDIO, sets: [{ min: 20, done: true }] },
        ],
      },
      {
        d: "2026-01-02",
        entries: [
          {
            id: LIFT,
            sets: [
              { w: 40, done: true },
              { w: 150, done: true, wu: true },
            ],
            topW: 60,
          },
          { id: BARBELL, sets: [{ w: 80, done: true }], topW: 70 },
          { id: "custom", sets: [], topW: 25 },
          { id: "__proto__", sets: [{ w: 10, done: true }] },
        ],
      },
    ];

    const weights = bestWeightsFor(workouts);
    expect(weights).toEqual(
      new Map([
        [LIFT, 60],
        [BW, 0],
        [CARDIO, 0],
        [BARBELL, 80],
        ["custom", 25],
        ["__proto__", 10],
      ]),
    );

    for (const [id, weight] of weights) {
      expect(bestWeightFor({ workouts }, id)).toBe(weight);
    }

    expect(weights.get("unlogged") ?? 0).toBe(0);
    expect(bestWeightsFor([]).size).toBe(0);
  });
});

describe("modeOf", () => {
  it("falls back to the body part when a plan has no mode — every existing plan keeps working", () => {
    expect(modeOf({ id: CARDIO })).toBe("cardio");
    expect(modeOf({ id: LIFT })).toBe("reps");
    expect(modeOf({ id: "no-such-exercise" })).toBe("reps");
    expect(modeOf({})).toBe("reps");
    expect(modeOf(null)).toBe("reps");
    expect(modeOf()).toBe("reps");
  });

  it("lets an explicit mode win over the body part", () => {
    expect(modeOf({ id: LIFT, mode: "time" })).toBe("time");
    expect(modeOf({ id: CARDIO, mode: "reps" })).toBe("reps");
    expect(modeOf({ id: CARDIO, mode: "time" })).toBe("time");
  });

  it("ignores a mode it does not know rather than trusting a bad file", () => {
    expect(modeOf({ id: LIFT, mode: "nonsense" })).toBe("reps");
    expect(modeOf({ id: CARDIO, mode: "" })).toBe("cardio");
  });
});

describe("fmtSec", () => {
  it("reads as a clock, not a pile of seconds", () => {
    expect(fmtSec(0)).toBe("0:00");
    expect(fmtSec(9)).toBe("0:09");
    expect(fmtSec(45)).toBe("0:45");
    expect(fmtSec(60)).toBe("1:00");
    expect(fmtSec(90)).toBe("1:30");
    expect(fmtSec(605)).toBe("10:05");
  });
  it("is defensive about junk input", () => {
    expect(fmtSec(-5)).toBe("0:00");
    expect(fmtSec()).toBe("0:00");
    expect(fmtSec(null)).toBe("0:00");
    expect(fmtSec(NaN)).toBe("0:00");
    expect(fmtSec(44.6)).toBe("0:45");
  });
});

describe("setLabel", () => {
  it("describes each mode in its own terms", () => {
    expect(setLabel(LIFT, { w: 60, r: 10 })).toBe("60×10");
    expect(setLabel(CARDIO, { min: 20, speed: 9 })).toBe("20 min @ 9 km/h");
    expect(setLabel(LIFT, { sec: 45, w: 0 }, { mode: "time" })).toBe("0:45");
    expect(setLabel(LIFT, { sec: 90, w: 20 }, { mode: "time" })).toBe("1:30 · 20");
  });

  it("reads an unplanned set without config", () => {
    expect(setLabel(LIFT, { w: 0, r: 0 })).toBe("0×0");
    expect(setLabel(CARDIO, {})).toBe("0 min @ 0 km/h");
  });

  it("appends RIR when present, including a valid 0", () => {
    expect(setLabel(LIFT, { w: 60, r: 10, rir: 2 })).toBe("60×10 (RIR 2)");
    expect(setLabel(LIFT, { w: 60, r: 10, rir: 1.5 })).toBe("60×10 (RIR 1.5)");
    expect(setLabel(LIFT, { w: 60, r: 10, rir: 0 })).toBe("60×10 (RIR 0)");
  });

  it("says nothing about RIR on a set that never logged one", () => {
    expect(setLabel(LIFT, { w: 60, r: 10 })).toBe("60×10");
    // cleared in the UI: the key is dropped, but a null must read the same as absent
    expect(setLabel(LIFT, { w: 60, r: 10, rir: null })).toBe("60×10");
  });

  it("appends RPE for a set logged on that scale", () => {
    expect(setLabel(LIFT, { w: 60, r: 10, rpe: 8 })).toBe("60×10 (RPE 8)");
    expect(setLabel(LIFT, { w: 60, r: 10, rpe: 9.5 })).toBe("60×10 (RPE 9.5)");
    expect(setLabel(LIFT, { w: 60, r: 10, rpe: null })).toBe("60×10");
  });

  it("keeps each set on the scale it was logged with", () => {
    // switching the setting must not rewrite history: an old RIR set still reads as RIR
    expect(setLabel(LIFT, { w: 60, r: 10, rir: 2 })).toBe("60×10 (RIR 2)");
    // and a set that somehow carries both is described once, by the one it was logged with
    expect(setLabel(LIFT, { w: 60, r: 10, rir: 2, rpe: 8 })).toBe("60×10 (RIR 2)");
  });
});

describe("effortOf", () => {
  it("reads the scale a profile logs", () => {
    expect(effortOf({ effort: "rpe" })).toBe("rpe");
    expect(effortOf({ effort: "rir" })).toBe("rir");
    expect(effortOf({ effort: "none" })).toBe("none");
    expect(effortOf({})).toBe("none");
  });

  it("uses no column until a scale is chosen", () => {
    expect(effortOf({ effort: null })).toBe("none");
    expect(effortOf(null)).toBe("none");
    expect(effortOf()).toBe("none");
  });
});

describe("stepEffort", () => {
  it("starts at the bottom of the scale and walks up", () => {
    // the first + on an empty cell lands on the lowest value, not on some "typical" middle:
    // the stepper counts up from the floor the way every other stepper in the app does
    expect(stepEffort("rir", null, 1)).toBe(0);
    expect(stepEffort("rpe", null, 1)).toBe(6);
    // and then in even steps
    expect(stepEffort("rir", 0, 1)).toBe(0.5);
    expect(stepEffort("rir", 0.5, 1)).toBe(1);
    expect(stepEffort("rpe", 6, 1)).toBe(6.5);
  });

  it("leaves an untouched cell unlogged when stepped down", () => {
    // one stray − on a fresh row must not stamp "(RIR 0)" — went to failure — on the set
    expect(stepEffort("rir", null, -1)).toBe(null);
    expect(stepEffort("rpe", null, -1)).toBe(null);
    expect(stepEffort("rir", undefined, -1)).toBe(null);
  });

  it("clears the cell again when stepped back off the floor", () => {
    // so a mistap is undoable rather than sticking at the floor for good
    expect(stepEffort("rir", 0, -1)).toBe(null);
    expect(stepEffort("rpe", 6, -1)).toBe(null);
    // but a step that stays inside the scale is an ordinary step
    expect(stepEffort("rir", 0.5, -1)).toBe(0);
    expect(stepEffort("rpe", 6.5, -1)).toBe(6);
  });

  it("stops at the top of the scale", () => {
    expect(stepEffort("rir", 9.5, 1)).toBe(10);
    expect(stepEffort("rir", 10, 1)).toBe(10);
    expect(stepEffort("rpe", 10, 1)).toBe(10);
  });

  it("keeps halves clean instead of drifting into float dust", () => {
    let v: number | null = null;

    for (let i = 0; i < 6; i++) {
      v = stepEffort("rpe", v, 1);
    }

    expect(v).toBe(8.5);
    expect(stepEffort("rir", 0.1 + 0.2, 1)).toBe(0.8);
  });

  it("steps evenly from a value typed below the floor rather than snapping", () => {
    // nothing stops someone typing RPE 3; the stepper must not jump them to 6 on one tap
    expect(stepEffort("rpe", 3, 1)).toBe(3.5);
    // stepping down out of the scale from there just clears it
    expect(stepEffort("rpe", 3, -1)).toBe(null);
  });

  it("does nothing when the profile logs no effort at all", () => {
    expect(stepEffort("none", null, 1)).toBe(null);
    expect(stepEffort("none", 2, 1)).toBe(2);
    expect(stepEffort(undefined, 2, -1)).toBe(2);
  });
});

describe("capEffort", () => {
  it("caps a typed value at the top of the scale", () => {
    expect(capEffort("rir", 12)).toBe(10);
    expect(capEffort("rpe", 99)).toBe(10);
    expect(capEffort("rpe", 8)).toBe(8);
  });

  it('does not floor a typed value, so typing "10" survives its first keystroke', () => {
    // clamping up would turn the "1" of "10" into 6 and fight the input
    expect(capEffort("rpe", 1)).toBe(1);
    expect(capEffort("rir", 0)).toBe(0);
  });

  it("passes an emptied field through untouched", () => {
    expect(capEffort("rir", null)).toBe(null);
    expect(capEffort("rpe")).toBe(undefined);
    expect(capEffort("none", 12)).toBe(12);
  });
});

describe("effort on cardio and timed sets", () => {
  it("never attaches effort to a mode that has no place for it", () => {
    // cardio and timed sets have no third stepper, and their labels ignore the field even
    // if an import or an old file put one there
    expect(setLabel(CARDIO, { min: 20, speed: 9, rpe: 8 })).toBe("20 min @ 9 km/h");
    expect(setLabel(LIFT, { sec: 45, rir: 2 }, { id: LIFT, mode: "time" })).toBe("0:45");
  });
});

describe("defaultConfig", () => {
  it("gives each mode a sensible starting point", () => {
    expect(defaultConfig(LIFT)).toEqual({
      sets: 3,
      reps: 10,
      weight: 0,
      mode: "reps",
    });
    expect(defaultConfig(CARDIO)).toEqual({ sets: 1, min: 20, speed: 8 });
    expect(defaultConfig(LIFT, "time")).toEqual({
      sets: 3,
      sec: 45,
      weight: 0,
      mode: "time",
    });
  });
  it("seeds the bodyweight flag from the catalogue, and only when it is true", () => {
    expect(defaultConfig(BW)).toEqual({
      sets: 3,
      reps: 10,
      weight: 0,
      mode: "reps",
      bodyweight: true,
    });
    expect(defaultConfig(BW, "time")).toEqual({
      sets: 3,
      sec: 45,
      weight: 0,
      mode: "time",
      bodyweight: true,
    });
    expect("bodyweight" in defaultConfig(LIFT)).toBe(false);
  });

  it("starts a barbell exercise at the supplied empty-bar weight", () => {
    expect(defaultConfig(BARBELL, "reps", 45).weight).toBe(45);
    expect(defaultConfig(BARBELL, "time", 20).weight).toBe(20);
  });
});

/* ---------- bodyweight and per side (issues #31/#32/#33) ---------- */

describe("isBw", () => {
  it("defaults from the catalogue so an existing plan needs no flag", () => {
    expect(isBw({ id: BW })).toBe(true);
    expect(isBw({ id: LIFT })).toBe(false);
  });
  it("lets the config win in both directions — a belt on a dip, a flag on a machine", () => {
    expect(isBw({ id: BW, bodyweight: false })).toBe(false);
    expect(isBw({ id: LIFT, bodyweight: true })).toBe(true);
  });
});

describe("sideReps", () => {
  it("halves the logged total, because the total is what was logged", () => {
    expect(sideReps(16)).toBe(8);
    expect(sideReps(0)).toBe(0);
  });
  it("shows an odd total as it falls rather than rounding the imbalance away", () => {
    expect(sideReps(17)).toBe(8.5);
  });
});

describe("exLine — per side never reaches a timed hold", () => {
  it("ignores a stale side flag on a hold, which has no reps to split", () => {
    expect(exLine({ id: LIFT, sets: 3, sec: 45, mode: "time", side: true }, "kg")).toBe("3 × 0:45");
  });
});

describe("repStep", () => {
  it("steps unilateral work in twos so the total stays splittable", () => {
    expect(repStep({ side: true })).toBe(2);
    expect(repStep({})).toBe(1);
    expect(repStep(null)).toBe(1);
  });
});

describe("setLabel — bodyweight", () => {
  it('reads as reps alone, because "0×12" describes nothing', () => {
    expect(setLabel(BW, { w: 0, r: 12 }, { id: BW })).toBe("12");
  });
  it("spells out a belt as an addition", () => {
    expect(setLabel(BW, { w: 10, r: 8 }, { id: BW })).toBe("+10 × 8");
  });
  it("logs a per-side set as the plain total, like every other set in the app", () => {
    expect(setLabel(BW, { w: 0, r: 16 }, { id: BW, side: true })).toBe("16");
    expect(setLabel(LIFT, { w: 20, r: 16 }, { id: LIFT, side: true })).toBe("20×16");
  });
  it("keeps the effort tail", () => {
    expect(setLabel(BW, { w: 0, r: 12, rir: 2 }, { id: BW })).toBe("12 (RIR 2)");
  });
});

describe("exLine", () => {
  it("shows the split where there is room for it, next to the total you log", () => {
    expect(exLine({ id: LIFT, sets: 3, reps: 16, side: true }, "kg")).toBe("3 × 16 · 8/side");
  });
  it("marks added weight as added", () => {
    expect(exLine({ id: BW, sets: 3, reps: 8, weight: 10 }, "kg")).toBe("3 × 8 · +10 kg");
  });
  it("summarises a planned exercise per mode", () => {
    expect(exLine({ id: LIFT, sets: 3, reps: 10 }, "kg")).toBe("3 × 10");
    expect(exLine({ id: LIFT, sets: 3, reps: 10, weight: 60 }, "kg")).toBe("3 × 10 · 60 kg");
    expect(exLine({ id: LIFT, sets: 3, sec: 45, mode: "time" }, "kg")).toBe("3 × 0:45");
    expect(exLine({ id: LIFT, sets: 2, sec: 90, weight: 20, mode: "time" }, "kg")).toBe(
      "2 × 1:30 · 20 kg",
    );
    expect(exLine({ id: CARDIO, sets: 1, min: 20, speed: 8 }, "kg")).toBe("1 × 20 min @ 8 km/h");
  });
});

const emptyS = { workouts: [], exWeights: {} };

describe("buildSets", () => {
  it("builds reps sets from the plan when there is no history", () => {
    expect(buildSets(emptyS, { id: LIFT, sets: 3, reps: 8, weight: 50 })).toEqual([
      { w: 50, r: 8, done: false },
      { w: 50, r: 8, done: false },
      { w: 50, r: 8, done: false },
    ]);
  });

  it("uses the configured bar as the minimum starting load for barbell work", () => {
    const state = {
      workouts: [],
      exWeights: {},
      unit: "lb" as const,
      plates: { on: true, bar: 35, avail: [10, 5] },
    };

    expect(buildSets(state, { id: BARBELL, sets: 2, reps: 5, weight: 0 })).toEqual([
      { w: 35, r: 5, done: false },
      { w: 35, r: 5, done: false },
    ]);
  });

  it("builds timed sets, carrying the planned duration and load", () => {
    expect(
      buildSets(emptyS, {
        id: LIFT,
        mode: "time",
        sets: 2,
        sec: 60,
        weight: 20,
      }),
    ).toEqual([
      { sec: 60, w: 20, done: false },
      { sec: 60, w: 20, done: false },
    ]);
  });

  it("builds cardio sets unchanged", () => {
    expect(buildSets(emptyS, { id: CARDIO, sets: 1, min: 25, speed: 9 })).toEqual([
      { min: 25, speed: 9, done: false },
    ]);
  });

  it("carries last time's numbers forward within the same mode", () => {
    const state = {
      exWeights: {},
      workouts: [
        {
          d: "2026-01-01",
          entries: [
            {
              id: LIFT,
              target: { mode: "time" },
              sets: [{ sec: 70, w: 10, done: true }],
            },
          ],
        },
      ],
    };

    expect(buildSets(state, { id: LIFT, mode: "time", sets: 2, sec: 45, weight: 0 })).toEqual([
      { sec: 70, w: 10, done: false },
      { sec: 70, w: 10, done: false },
    ]);
  });

  it("does not seed a duration from a rep count when an exercise switches to time", () => {
    const state = {
      exWeights: {},
      workouts: [
        {
          d: "2026-01-01",
          entries: [{ id: LIFT, sets: [{ w: 60, r: 10, done: true }] }],
        },
      ],
    };

    expect(buildSets(state, { id: LIFT, mode: "time", sets: 1, sec: 45, weight: 0 })).toEqual([
      { sec: 45, w: 0, done: false },
    ]);
  });

  it("does not seed reps from a timed set when an exercise switches back", () => {
    const state = {
      exWeights: {},
      workouts: [
        {
          d: "2026-01-01",
          entries: [
            {
              id: LIFT,
              target: { mode: "time" },
              sets: [{ sec: 70, w: 10, done: true }],
            },
          ],
        },
      ],
    };

    expect(
      buildSets(state, {
        id: LIFT,
        mode: "reps",
        sets: 1,
        reps: 8,
        weight: 40,
      }),
    ).toEqual([{ w: 40, r: 8, done: false }]);
  });

  it("still prefers the confirmed working weight for reps sets", () => {
    const state = {
      exWeights: { [LIFT]: { w: 75 } },
      workouts: [
        {
          d: "2026-01-01",
          entries: [{ id: LIFT, sets: [{ w: 60, r: 10, done: true }] }],
        },
      ],
    };

    expect(buildSets(state, { id: LIFT, sets: 1, reps: 8, weight: 50 })).toEqual([
      { w: 75, r: 10, done: false },
    ]);
  });
});

describe("workoutVolume", () => {
  it("counts reps work and leaves timed/cardio sets out — there is no weight × reps for a hold", () => {
    const w = {
      entries: [
        {
          id: LIFT,
          sets: [
            { w: 60, r: 10, done: true },
            { w: 60, r: 10, done: false },
          ],
        },
        {
          id: LIFT,
          target: { mode: "time" },
          sets: [{ sec: 60, w: 20, done: true }],
        },
        { id: CARDIO, sets: [{ min: 20, speed: 9, done: true }] },
      ],
    };

    expect(workoutVolume(w)).toBe(600);
  });

  it("needs no per-side case — the logged reps are already both sides (issue #31)", () => {
    const w = {
      entries: [
        {
          id: LIFT,
          target: { side: true },
          sets: [{ w: 20, r: 16, done: true }],
        },
      ],
    };

    expect(workoutVolume(w)).toBe(320);
  });

  it("leaves an unloaded bodyweight set at zero volume rather than inventing a number", () => {
    const w = {
      entries: [
        {
          id: BW,
          target: { bodyweight: true },
          sets: [{ w: 0, r: 20, done: true }],
        },
      ],
    };

    expect(workoutVolume(w)).toBe(0);
  });
});
