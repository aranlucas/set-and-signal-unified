import { afterEach, describe, expect, it, vi } from "vitest";
import {
  axisTicks,
  buildTimeline,
  latestDayWithData,
  lineSegments,
  shiftDate,
  timelineDates,
} from "@/features/recovery/timeline";
import { todayISO } from "@/shared/lib/format";
import type { Workout } from "@/shared/lib/types";

const workout = (d: string, vol: number): Workout => ({
  id: `${d}-${vol}`,
  d,
  start: 0,
  end: 0,
  routineId: null,
  name: "Push A",
  entries: [],
  prs: [],
  vol,
});

const night = (date: string) => ({ date, sleepSeconds: 25_200, hrvMs: 60, restingHeartRate: 52 });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("timeline dates", () => {
  // The same instant is three different local dates; the last column must be the user's own.
  it.each([
    { zone: "America/Los_Angeles", today: "2026-12-22" },
    { zone: "UTC", today: "2026-12-23" },
    { zone: "Pacific/Kiritimati", today: "2026-12-23" },
  ])("ends on the local day in $zone", ({ zone, today }) => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({ now: new Date("2026-12-23T05:00:00Z") });

    expect(timelineDates(todayISO()).at(-1)).toBe(today);
  });

  it.each(["America/Los_Angeles", "Europe/Berlin", "Australia/Lord_Howe", "America/Santiago"])(
    "names 28 consecutive dates across clock changes in %s",
    (zone) => {
      vi.stubEnv("TZ", zone);

      for (const end of ["2026-04-10", "2026-09-20", "2026-11-05", "2027-01-05"]) {
        const dates = timelineDates(end);
        const last = Date.parse(end);

        expect(dates).toEqual(
          Array.from({ length: 28 }, (_, index) =>
            new Date(last - (27 - index) * 86_400_000).toISOString().slice(0, 10),
          ),
        );
      }
    },
  );

  it("moves over a month end", () => {
    expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("buildTimeline", () => {
  it("joins workouts and received values by date and leaves the rest empty", () => {
    const days = buildTimeline(
      ["2026-12-20", "2026-12-21", "2026-12-22"],
      [workout("2026-12-20", 1000), workout("2026-12-20", 500), workout("2026-12-01", 9000)],
      [night("2026-12-21"), night("2026-12-31")],
    );

    expect(days.map((day) => [day.workouts.length, day.volume, day.sleepSeconds])).toEqual([
      [2, 1500, null],
      [0, 0, 25_200],
      [0, 0, null],
    ]);
  });

  it("opens on the latest day that has something, not an empty today", () => {
    const dates = ["2026-12-20", "2026-12-21", "2026-12-22"];

    expect(latestDayWithData(buildTimeline(dates, [], [night("2026-12-21")]))).toBe("2026-12-21");
    expect(latestDayWithData(buildTimeline(dates, [], []))).toBe("2026-12-22");
  });
});

describe("chart geometry", () => {
  it("never joins the days on either side of a gap", () => {
    const joined = lineSegments([50, 51, null, 53, null, 55, 56]).map(([from, to]) => [
      from.index,
      to.index,
    ]);

    expect(joined).toEqual([
      [0, 1],
      [5, 6],
    ]);
  });

  it.each([
    { values: [49, 55], fromZero: false },
    { values: [52], fromZero: false },
    { values: [6.1, 8.4], fromZero: false },
    { values: [12_340], fromZero: true },
    { values: [0.4], fromZero: true },
  ])("keeps $values inside a short round axis", ({ values, fromZero }) => {
    const ticks = axisTicks(values, fromZero);

    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(ticks.length).toBeLessThanOrEqual(4);
    expect(ticks[0]).toBeLessThanOrEqual(Math.min(...values));
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(Math.max(...values));
  });

  it("starts volume bars at zero", () => {
    expect(axisTicks([12_340, 11_900], true)[0]).toBe(0);
  });
});
