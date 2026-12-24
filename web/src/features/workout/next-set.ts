import { translate } from "@/i18n/translate";
import { exOr, isBarbellEq } from "@/domain/exercises/exercises";
import {
  fmtSec,
  isBw,
  isPerSide,
  isWarmup,
  sideReps,
  supersetUnits,
} from "@/domain/training/history";
import { effectivePlateSetup, platesFor } from "@/domain/training/plates";
import { fmtNum, fmtPlate } from "@/shared/lib/format";
import { repsOf, weightOf } from "@/features/workout/workout-set-fields";
import type { ActiveWorkout, AppState, LoggedSet, ActiveEntry } from "@/shared/lib/types";

export interface NextSet {
  title: string; // "Barbell bench press · set 4 of 5"
  load: string; // "5 × 80 kg · 20 + 10 per side"
}

/** The set the lifter does after this rest: supersets alternate, then the next exercise. */
function findNext(active: ActiveWorkout) {
  const units = supersetUnits(active.entries);
  const current = units.findIndex((unit) => unit.includes(active.cur));

  for (const unit of units.slice(Math.max(0, current))) {
    const open = unit
      .map((index) => {
        const entry = active.entries[index];

        return { entry, setIndex: entry.sets.findIndex((set) => !set.done) };
      })
      .filter(({ setIndex }) => setIndex >= 0)
      .toSorted((a, b) => a.setIndex - b.setIndex);

    if (open[0]) {
      return open[0];
    }
  }

  return null;
}

function platesText(weight: number, state: Pick<AppState, "unit" | "plates">): string {
  const plates = platesFor(weight, effectivePlateSetup(state.unit, state.plates));

  return plates?.exact
    ? " · " +
        translate("workout.rest.platesPerSide", "{{plates}} per side", {
          plates: plates.perSide
            .map(({ w, count }) => (count > 1 ? `${count} × ${fmtPlate(w)}` : fmtPlate(w)))
            .join(" + "),
        })
    : "";
}

function loadText(
  entry: ActiveEntry,
  set: LoggedSet,
  state: Pick<AppState, "unit" | "plates">,
): string {
  if ("min" in set) {
    return `${set.min} min @ ${fmtNum(set.speed)} km/h`;
  }

  const weight = weightOf(set) ?? 0;
  const config = { ...entry.target, id: entry.id };
  const bodyweight = isBw(config);
  const load = weight > 0 ? `${bodyweight ? "+" : ""}${fmtNum(weight)} ${state.unit}` : "";

  if ("sec" in set) {
    return fmtSec(set.sec) + (load && ` · ${load}`);
  }

  const reps = repsOf(set) ?? 0;

  // The number logged is the total, so a one-sided set spells out the split.
  const split = isPerSide(config)
    ? " · " +
      translate("exercise.measurement.side", "{{reps}}/side", { reps: fmtNum(sideReps(reps)) })
    : "";

  if (!load) {
    return translate("workout.rest.reps", "{{count}} reps", { count: reps }) + split;
  }

  const plates = !bodyweight && isBarbellEq(entry.id) ? platesText(weight, state) : "";

  return `${reps} × ${load}${split}${plates}`;
}

export function nextSet(state: Pick<AppState, "active" | "unit" | "plates">): NextSet | null {
  const next = state.active && findNext(state.active);

  if (!next) {
    return null;
  }

  const { entry, setIndex } = next;
  const set = entry.sets[setIndex];
  const name = exOr(entry.id).n;

  const position = isWarmup(set)
    ? translate("workout.warmupSet", "Warm-up set")
    : translate("workout.rest.setOf", "set {{number}} of {{total}}", {
        number: setIndex + 1,
        total: entry.sets.length,
      });

  return {
    title: `${name.charAt(0).toUpperCase()}${name.slice(1)} · ${position}`,
    load: loadText(entry, set, state),
  };
}
