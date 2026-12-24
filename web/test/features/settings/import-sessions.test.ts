import { expect, it } from "vitest";
import { workoutsToCsv } from "@/features/settings/export-csv";
import { mergeImport, parseWorkoutCSV } from "@/features/settings/import-csv";
import type { Workout } from "@/shared/lib/types";

const header = "title,start_time,end_time,exercise_title,set_index,reps";
const morning = "Lift,2026-08-20 07:00:12,2026-08-20 07:30:00,Squat,1,5";
const night = "Lift,2026-08-20 23:50:00,2026-08-21 00:15:30,Squat,1,8";
const nextDay = "Lift,2026-08-21 06:00:00,2026-08-21 06:30:00,Squat,1,9";

it("groups sets by session and keeps overnight finishes on the following date", () => {
  const parsed = parseWorkoutCSV(
    [
      header,
      nextDay,
      night,
      morning,
      "Lift,2026-08-20 23:50:00,2026-08-21 00:15:30,Squat,2,6",
    ].join("\n"),
  );

  expect(parsed).toMatchObject({
    from: "2026-08-20",
    to: "2026-08-21",
    workouts: [
      { start: new Date(2026, 7, 20, 7, 0, 12).getTime(), entries: [{ sets: [{ r: 5 }] }] },
      {
        d: "2026-08-20",
        start: new Date(2026, 7, 20, 23, 50).getTime(),
        end: new Date(2026, 7, 21, 0, 15, 30).getTime(),
        entries: [{ sets: [{ r: 8 }, { r: 6 }] }],
      },
      { d: "2026-08-21", entries: [{ sets: [{ r: 9 }] }] },
    ],
  });
});

it("fills a missing same-day session in order and skips both on a fresh retry", () => {
  const state = { workouts: new Array<Workout>(), customEx: [], bodyweight: [], exWeights: {} };
  const csv = [header, night, morning].join("\n");
  mergeImport(state, parseWorkoutCSV([header, nextDay, night].join("\n")));
  expect(mergeImport(state, parseWorkoutCSV(csv))).toEqual({ added: 1, skipped: 1 });
  expect(mergeImport(state, parseWorkoutCSV(csv))).toEqual({ added: 0, skipped: 2 });
  expect(state.workouts.map((workout) => new Date(workout.start).getHours())).toEqual([7, 23, 6]);
});

const lift = (id: string, start: Date, end: Date): Workout => ({
  id,
  d: "2026-08-20",
  name: "Lift",
  routineId: null,
  start: start.getTime(),
  end: end.getTime(),
  entries: [{ id: "0043", sets: [{ w: 50, r: 5, done: true }] }],
  prs: [],
  vol: 250,
});

it("preserves same-day sessions and their durations in the app's own CSV", () => {
  const early = lift("a", new Date(2026, 7, 20, 7), new Date(2026, 7, 20, 8));
  const late = lift("b", new Date(2026, 7, 20, 23, 50), new Date(2026, 7, 21, 0, 15, 30));
  const csv = workoutsToCsv({ workouts: [early, late], unit: "lb" }, () => "Squat");
  expect(parseWorkoutCSV(csv)).toMatchObject({
    workouts: [
      { start: early.start, end: early.end },
      { start: late.start, end: late.end },
    ],
  });
});

it("keeps the existing day when a legacy CSV supplies no session time", () => {
  const state = { workouts: new Array<Workout>(), customEx: [], bodyweight: [], exWeights: {} };
  mergeImport(state, parseWorkoutCSV([header, morning].join("\n")));
  expect(mergeImport(state, parseWorkoutCSV("date,exercise,reps\n2026-08-20,Squat,5"))).toEqual({
    added: 0,
    skipped: 1,
  });
});

it("keeps the later load suggestion when backfilling a morning session", () => {
  const state = { workouts: new Array<Workout>(), customEx: [], bodyweight: [], exWeights: {} };
  const columns = "date,exercise,weight_lb,reps\n";
  mergeImport(state, parseWorkoutCSV(columns + "2026-08-20 19:00,Squat,80,5"));
  mergeImport(state, parseWorkoutCSV(columns + "2026-08-20 07:00,Squat,50,5"));
  expect(state.exWeights).toMatchObject({ "0043": { w: 80 } });
});
