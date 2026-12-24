import type { AppState, SheetClose } from "@/shared/lib/types";
import { useTranslation } from "react-i18next";
import { useStore } from "@/app/store/useStore";
import { fmtDate } from "@/shared/lib/format";
import { effortOf } from "@/domain/training/history";
import { toast } from "@/shared/lib/toast";
import { mergeImport, newWorkouts } from "@/features/settings/import-csv";
import type { ParseResult } from "@/features/settings/import-csv";
import { Button } from "@/shared/ui/button";
import { Grid } from "@/shared/components/Grid";
import { MetricCard } from "@/shared/components/MetricCard";
import { SpaceBetween } from "@/shared/components/SpaceBetween";
import { updateAppState } from "@/features/exercises/sheet-shared";
import { handleAction } from "@/shared/lib/action";

type ImportSummaryProps = { parsed: ParsedOk; close: SheetClose };

type ParsedOk = Exclude<ParseResult, { error: string }>;

export function ImportSummary({ parsed, close }: ImportSummaryProps) {
  const { t } = useTranslation();
  const st = useStore((store) => store.appState);
  const isBW = parsed.kind === "bodyweight";

  const have = isBW
    ? parsed.bodyweight.filter((b) => st.bodyweight.some((x) => x.d === b.d)).length
    : parsed.workouts.length - newWorkouts(st.workouts, parsed).length;

  const fresh = (isBW ? parsed.bodyweight.length : parsed.workouts.length) - have;

  const doImport = () => {
    let added = 0;
    updateAppState((appState) => {
      added = mergeImport(appState, parsed).added;
    });
    void close().catch(console.error);
    toast(
      isBW
        ? t("import.weighInsImported", "{{count}} weigh-ins imported", { count: added })
        : t("import.workoutsImported", "{{count}} workouts imported", { count: added }),
    );
  };

  return (
    <>
      <h3>
        {parsed.source
          ? t("import.importFrom", "Import from {{source}}", { source: parsed.source })
          : t("import.importHistory", "Import history")}
      </h3>
      <div className="mb-3 text-sm leading-snug text-foreground/60">
        {parsed.from && parsed.to
          ? parsed.from === parsed.to
            ? fmtDate(t, parsed.from, true)
            : fmtDate(t, parsed.from, true) + " – " + fmtDate(t, parsed.to, true)
          : ""}
      </div>
      <ImportMetrics parsed={parsed} fresh={fresh} />
      <ImportNotes parsed={parsed} st={st} have={have} />
      <SpaceBetween size="xs">
        <Button className="w-full" variant="default" onClick={doImport} disabled={!fresh}>
          {fresh
            ? t("common.import", "Import")
            : t("import.nothingNewImport", "Nothing new to import")}
        </Button>
        <Button variant="quiet" className="w-full" onClick={() => handleAction(close())}>
          {t("common.cancel", "Cancel")}
        </Button>
      </SpaceBetween>
    </>
  );
}

interface ImportMetricsProps {
  parsed: ParsedOk;
  fresh: number;
}

function ImportMetrics({ parsed, fresh }: ImportMetricsProps) {
  const { t } = useTranslation();

  return (
    <Grid columns={2} className="mb-3">
      {parsed.kind === "bodyweight" ? (
        <>
          <MetricCard>
            <div className="flex items-center gap-1.5 text-sm text-foreground/60">
              {t("import.weighIns", "Weigh-ins")}
            </div>
            <div className="mt-1.5 text-lg leading-tight font-semibold tracking-tight">
              {parsed.bodyweight.length}
            </div>
          </MetricCard>
          <MetricCard>
            <div className="flex items-center gap-1.5 text-sm text-foreground/60">
              {t("common.new", "New")}
            </div>
            <div className="mt-1.5 text-lg leading-tight font-semibold tracking-tight">{fresh}</div>
          </MetricCard>
        </>
      ) : (
        <>
          <MetricCard>
            <div className="flex items-center gap-1.5 text-sm text-foreground/60">
              {t("stats.workouts", "Workouts")}
            </div>
            <div className="mt-1.5 text-lg leading-tight font-semibold tracking-tight">
              {parsed.workouts.length}
            </div>
          </MetricCard>
          <MetricCard>
            <div className="flex items-center gap-1.5 text-sm text-foreground/60">
              {t("exercise.sets", "Sets")}
            </div>
            <div className="mt-1.5 text-lg leading-tight font-semibold tracking-tight">
              {parsed.sets}
            </div>
          </MetricCard>
          <MetricCard>
            <div className="flex items-center gap-1.5 text-sm text-foreground/60">
              {t("import.exercisesMatched", "Exercises matched")}
            </div>
            <div className="mt-1.5 text-lg leading-tight font-semibold tracking-tight">
              {parsed.matched}
            </div>
          </MetricCard>
          <MetricCard>
            <div className="flex items-center gap-1.5 text-sm text-foreground/60">
              {t("import.addedOwn", "Added as your own")}
            </div>
            <div className="mt-1.5 text-lg leading-tight font-semibold tracking-tight">
              {parsed.created}
            </div>
          </MetricCard>
        </>
      )}
    </Grid>
  );
}

interface ImportNotesProps {
  parsed: ParsedOk;
  st: AppState;
  have: number;
}

function ImportNotes({ parsed, st, have }: ImportNotesProps) {
  const { t } = useTranslation();
  const isBW = parsed.kind === "bodyweight";
  const mixedUnits = parsed.kind === "workouts" && parsed.mixedUnits;

  return (
    <>
      {mixedUnits ? (
        <div className="mb-2.5 text-sm leading-snug text-warning">
          {t(
            "import.fileMixesKgLbEach",
            "The file mixes kg and lb — each set is converted to {{unit}}.",
            {
              unit: st.unit,
            },
          )}
        </div>
      ) : parsed.converted ? (
        <div className="mb-2.5 text-sm leading-snug text-warning">
          {t(
            "import.fileInProfileInWeightsConverted",
            "The file is in {{fileUnit}} and your profile is in {{profileUnit}} — weights will be converted.",
            {
              fileUnit: parsed.fileUnit,
              profileUnit: st.unit,
            },
          )}
        </div>
      ) : null}
      {!isBW && !parsed.fileUnit && !mixedUnits && (
        <div className="mb-2.5 text-sm leading-snug text-muted-foreground">
          {t(
            "import.fileNotSayWhichUnit",
            "The file does not say which unit it uses — numbers are imported as they are.",
          )}
        </div>
      )}
      {!isBW && have > 0 && (
        <div className="mb-2.5 text-sm text-muted-foreground">
          {t("common.new", "New")} · {parsed.workouts.length - have} / {parsed.workouts.length}
        </div>
      )}
      {isBW && have > 0 && (
        <div className="mb-2.5 text-sm leading-snug text-muted-foreground">
          {t(
            "import.daysAlreadyHaveDataHere",
            "{{count}} days already have data here and will be left alone.",
            {
              count: have,
            },
          )}
        </div>
      )}
      {parsed.kind === "workouts" && <ImportEffortNote parsed={parsed} st={st} />}
      {!isBW && parsed.unmatchedNames.length > 0 && (
        <>
          <h4 className="my-5.5 mb-2 px-1 text-sm font-normal tracking-tight text-foreground/60">
            {t(
              "import.notLibraryAddedOwnExercises",
              "Not in the library — added as your own exercises",
            )}
          </h4>
          <div className="mt-1 mb-3 flex flex-wrap gap-1.5">
            {parsed.unmatchedNames.slice(0, 12).map((n) => (
              <span
                key={n}
                className="rounded-full bg-muted px-2.5 py-1 text-xs text-foreground/60 capitalize"
              >
                {n}
              </span>
            ))}
            {parsed.unmatchedNames.length > 12 && (
              <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-foreground/60">
                +{parsed.unmatchedNames.length - 12}
              </span>
            )}
          </div>
        </>
      )}
    </>
  );
}

interface ImportEffortNoteProps {
  parsed: Extract<ParsedOk, { kind: "workouts" }>;
  st: AppState;
}

function ImportEffortNote({ parsed, st }: ImportEffortNoteProps) {
  const { t } = useTranslation();

  if (parsed.rirSets + parsed.rpeSets === 0) {
    return null;
  }

  const rating = {
    count: parsed.rirSets || parsed.rpeSets,
    scale: parsed.rirSets ? "RIR" : "RPE",
  };

  return (
    <div className="mb-2.5 text-sm leading-snug text-muted-foreground">
      {effortOf(st) === "none"
        ? t(
            "effort.setsBringThemSwitchEffort",
            "{{count}} sets bring an {{scale}} with them — switch on Effort per set in Settings to see it.",
            rating,
          )
        : t("effort.setsBringThem", "{{count}} sets bring an {{scale}} with them.", rating)}
    </div>
  );
}
