// Example values for the offline demo, which has no Garmin connection. The page labels them as
// example data. They follow the calendar only, never the demo's workouts, so the demo cannot
// suggest that training moved them.
import type { RecoveryRange } from "@/features/garmin/garmin-queries";
import type { IsoDate } from "@/shared/lib/types";

const wave = (day: number, seed: number) =>
  (Math.sin(day * 1.7 + seed) + Math.sin(day * 0.61 + seed * 3)) / 2;

export function demoRecovery(dates: readonly IsoDate[]): RecoveryRange {
  return {
    availability: "available",
    days: dates.map((date) => {
      const day = Date.parse(date) / 86_400_000;
      const watchOff = day % 11 === 3 || day % 11 === 4;

      return {
        date,
        sleepSeconds: watchOff ? null : Math.round(25_800 + wave(day, 1) * 5400),
        hrvMs: watchOff || day % 13 === 6 ? null : Math.round(58 + wave(day, 2) * 11),
        restingHeartRate: day % 11 === 3 ? null : Math.round(52 + wave(day, 4) * 4),
      };
    }),
  };
}
