import { describe, expect, it } from "vitest";
import { nextSet } from "@/features/workout/next-set";
import type { ActiveEntry, ActiveWorkout, LoggedSet } from "@/shared/lib/types";

const BENCH = "0025"; // barbell
const PUSHDOWN = "0241"; // cable
const PUSH_UP = "0662"; // body weight

const reps = (w: number, r: number, done = false, wu = false): LoggedSet =>
  wu ? { w, r, done, wu } : { w, r, done };

const entry = (id: string, sets: LoggedSet[], extra: Partial<ActiveEntry> = {}): ActiveEntry => ({
  id,
  target: { id, sets: sets.length },
  plan: null,
  sets,
  ...extra,
});

const workout = (entries: ActiveEntry[], cur = 0): ActiveWorkout => ({
  id: "w",
  d: "2026-12-22",
  start: 0,
  routineId: null,
  name: "Push",
  bw: null,
  cur,
  entries,
});

const describeNext = (active: ActiveWorkout | null) =>
  nextSet({ active, unit: "kg", plates: { on: true, bar: 20, avail: [20, 10, 5, 2.5] } });

describe("what the rest timer says is next", () => {
  it("names the set, load and plates to put on the bar", () => {
    const done = [reps(80, 5, true), reps(80, 5, true), reps(80, 5, true)];

    expect(describeNext(workout([entry(BENCH, [...done, reps(80, 5), reps(80, 5)])]))).toEqual({
      title: "Barbell bench press · set 4 of 5",
      load: "5 × 80 kg · 20 + 10 per side",
    });
  });

  it("counts repeated plates instead of listing each one", () => {
    expect(describeNext(workout([entry(BENCH, [reps(150, 3)])]))?.load).toBe(
      "3 × 150 kg · 3 × 20 + 5 per side",
    );
  });

  it("alternates through a superset", () => {
    const entries = [
      entry(BENCH, [reps(60, 8, true), reps(60, 8)], { sg: "a" }),
      entry(PUSHDOWN, [reps(25, 12, true), reps(25, 12)], { sg: "a" }),
    ];

    expect(describeNext(workout(entries, 1))?.title).toMatch(/^Barbell bench press · set 2 of 2/);
    entries[0].sets[1].done = true;
    expect(describeNext(workout(entries, 1))?.load).toBe("12 × 25 kg");
  });

  it("moves to the next exercise after the last set and stops when nothing is open", () => {
    const entries = [entry(BENCH, [reps(60, 8, true)]), entry(PUSH_UP, [reps(0, 12)])];
    expect(describeNext(workout(entries))?.load).toBe("12 reps");
    entries[1].sets[0].done = true;
    expect(describeNext(workout(entries))).toBeNull();
    expect(describeNext(null)).toBeNull();
  });

  it("leaves out plates the rack cannot load exactly and marks warm-ups", () => {
    expect(describeNext(workout([entry(BENCH, [reps(41, 5, false, true)])]))).toEqual({
      title: "Barbell bench press · Warm-up set",
      load: "5 × 41 kg",
    });
  });

  it("describes timed and cardio sets in their own units", () => {
    const timed = entry(PUSH_UP, [{ sec: 45, w: 0, done: false }]);
    expect(describeNext(workout([timed]))?.load).toBe("0:45");
    const cardio = entry("0685", [{ min: 20, speed: 8, done: false }]);
    expect(describeNext(workout([cardio]))?.load).toBe("20 min @ 8 km/h");
  });
});
