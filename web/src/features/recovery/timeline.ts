import type { RecoveryDay } from "@/features/garmin/garmin-queries";
import { isoOf } from "@/shared/lib/format";
import type { IsoDate, Workout } from "@/shared/lib/types";

/** Four whole weeks. The API and the connector accept at most 31 days per read. */
export const TIMELINE_DAYS = 28;

export type RecoveryMetric = "sleepSeconds" | "hrvMs" | "restingHeartRate";

export interface TimelineDay extends RecoveryDay {
  workouts: Workout[];
  volume: number;
}

/** A calendar date moved by whole days. Noon keeps clock changes from skipping or repeating one. */
export function shiftDate(iso: IsoDate, days: number): IsoDate {
  const date = new Date(`${iso}T12:00:00`);
  date.setDate(date.getDate() + days);

  return isoOf(date);
}

export const timelineDates = (end: IsoDate): IsoDate[] =>
  Array.from({ length: TIMELINE_DAYS }, (_, index) => shiftDate(end, index - TIMELINE_DAYS + 1));

/** Puts logged workouts and received values on the same dates. It only reads the log. */
export function buildTimeline(
  dates: readonly IsoDate[],
  workouts: readonly Workout[],
  received: readonly RecoveryDay[],
): TimelineDay[] {
  const values = new Map(received.map((day) => [day.date, day]));

  return dates.map((date) => {
    const logged = workouts.filter((workout) => workout.d === date);
    const day = values.get(date);

    return {
      date,
      workouts: logged,
      volume: logged.reduce((sum, workout) => sum + (workout.vol || 0), 0),
      sleepSeconds: day?.sleepSeconds ?? null,
      hrvMs: day?.hrvMs ?? null,
      restingHeartRate: day?.restingHeartRate ?? null,
    };
  });
}

/** The latest day with something to show, so the page never opens on an empty today. */
export function latestDayWithData(days: readonly TimelineDay[]): IsoDate | undefined {
  const latest = days.findLast(
    (day) =>
      day.workouts.length > 0 ||
      day.sleepSeconds !== null ||
      day.hrvMs !== null ||
      day.restingHeartRate !== null,
  );

  return (latest ?? days.at(-1))?.date;
}

export interface ChartPoint {
  index: number;
  value: number;
}

type Segment = readonly [from: ChartPoint, to: ChartPoint];

/** Lines join neighbouring days only: a missing day ends the line instead of being crossed. */
export function lineSegments(values: readonly (number | null)[]): Segment[] {
  const segments: Segment[] = [];

  for (const [index, value] of values.entries()) {
    const previous = values[index - 1] ?? null;

    if (value !== null && previous !== null) {
      segments.push([
        { index: index - 1, value: previous },
        { index, value },
      ]);
    }
  }

  return segments;
}

const STEPS = [1, 2, 5];

/** Round axis values around the data, at most three intervals so small charts stay readable. */
export function axisTicks(values: readonly number[], fromZero = false): number[] {
  const low = fromZero ? 0 : Math.min(...values);
  const high = Math.max(...values);

  for (let magnitude = 1; ; magnitude *= 10) {
    for (const unit of STEPS) {
      const step = unit * magnitude;
      const first = Math.floor(low / step);
      const last = Math.max(Math.ceil(high / step), first + 1);

      if (last - first <= 3) {
        return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
      }
    }
  }
}
