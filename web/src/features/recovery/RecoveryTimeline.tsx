import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { RecoveryRange } from "@/features/garmin/garmin-queries";
import { WorkoutRow } from "@/features/history/HistorySheet";
import Icon from "@/shared/components/Icon";
import { fmtDate, fmtDur, fmtNum, fmtVol, formatDate } from "@/shared/lib/format";
import type { IsoDate, Unit, Workout } from "@/shared/lib/types";
import { Button } from "@/shared/ui/button";
import { Skeleton } from "@/shared/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/toggle-group";
import {
  buildTimeline,
  latestDayWithData,
  shiftDate,
  type RecoveryMetric,
  type TimelineDay,
} from "./timeline";
import { TimelineChart } from "./TimelineChart";

/** Why there are, or are not, Garmin values to draw. Each reads differently on the page. */
export type RecoveryStatus =
  | { kind: "signedOut" | "notConfigured" | "notConnected" | "loading" | "failed" }
  | { kind: "loaded"; range: RecoveryRange };

type RecoveryTimelineProps = {
  dates: readonly IsoDate[];
  workouts: readonly Workout[];
  unit: Unit;
  status: RecoveryStatus;
  /** The chosen day, or null to open on the latest day that has something to show. */
  selected: IsoDate | null;
  onSelect: (date: IsoDate) => void;
  onWorkout: (workout: Workout) => void;
  onRetry: () => void;
  onOpenSettings: () => void;
};

type Metric = {
  key: RecoveryMetric;
  title: string;
  unit: string;
  format: (value: number) => string;
  /** Sleep arrives in seconds and is drawn in hours. */
  scale?: number;
};

function useMetrics(): Metric[] {
  const { t } = useTranslation();

  return [
    {
      key: "sleepSeconds",
      title: t("recovery.sleep", "Sleep"),
      unit: t("recovery.hours", "hours"),
      format: (seconds) => fmtDur(seconds * 1000),
      scale: 1 / 3600,
    },
    {
      key: "hrvMs",
      title: t("recovery.hrv", "Overnight HRV"),
      unit: "ms",
      format: (value) => `${fmtNum(value)} ms`,
    },
    {
      key: "restingHeartRate",
      title: t("recovery.restingHeartRate", "Resting heart rate"),
      unit: t("recovery.bpm", "bpm"),
      format: (value) => `${fmtNum(value)} ${t("recovery.bpm", "bpm")}`,
    },
  ];
}

export function RecoveryTimeline({
  dates,
  workouts,
  unit,
  status,
  selected,
  onSelect,
  onWorkout,
  onRetry,
  onOpenSettings,
}: RecoveryTimelineProps) {
  const { t } = useTranslation();
  const metrics = useMetrics();
  const range = status.kind === "loaded" ? status.range : null;
  const drawn = range?.availability === "available";
  const days = buildTimeline(dates, workouts, range?.days ?? []);
  const date = selected ?? latestDayWithData(days) ?? "";
  const index = days.findIndex((day) => day.date === date);
  const day = days[index];

  if (!day) {
    return null;
  }

  const missing = t("recovery.notReceived", "Not received");
  const noWorkout = t("recovery.noWorkout", "No workout logged");

  const training = ({ workouts: logged, volume }: TimelineDay) =>
    logged.length > 0
      ? [
          logged.map((workout) => workout.name).join(", "),
          ...(volume ? [fmtVol(volume, unit)] : []),
        ]
      : [noWorkout];

  const read = (metric: Metric, from: TimelineDay) => {
    const value = from[metric.key];

    return value === null ? missing : metric.format(value);
  };

  const dayLabel = (from: TimelineDay) =>
    [
      fmtDate(t, from.date, true),
      ...training(from),
      ...(drawn ? metrics.map((metric) => `${metric.title}: ${read(metric, from)}`) : []),
    ].join(" · ");

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <section className="min-w-0 rounded-lg border border-border bg-card p-4 lg:col-span-2">
        <div className="flex items-center justify-between gap-3">
          <Button
            variant="circle"
            className="size-11"
            aria-label={t("recovery.previousDay", "Previous day")}
            disabled={index === 0}
            onClick={() => onSelect(shiftDate(date, -1))}
          >
            <Icon name="chevronLeft" />
          </Button>
          <h2 className="text-center text-lg font-semibold tracking-tight" aria-live="polite">
            {fmtDate(t, date, true)}
          </h2>
          <Button
            variant="circle"
            className="size-11"
            aria-label={t("recovery.nextDay", "Next day")}
            disabled={index === days.length - 1}
            onClick={() => onSelect(shiftDate(date, 1))}
          >
            <Icon name="chevronRight" />
          </Button>
        </div>

        <div className="relative">
          <TimelineChart
            title={t("recovery.volume", "Training volume")}
            unit={unit}
            kind="bars"
            values={days.map((item) => item.volume || null)}
            marked={days.map((item) => item.workouts.length > 0)}
            selected={index}
            readout={
              day.volume
                ? fmtVol(day.volume, unit)
                : day.workouts.length > 0
                  ? t("recovery.noVolume", "No lifted weight")
                  : noWorkout
            }
            empty={t("recovery.noTraining", "No lifted volume in these dates")}
          />
          {drawn &&
            metrics.map((metric) => (
              <TimelineChart
                key={metric.key}
                title={metric.title}
                unit={metric.unit}
                kind="line"
                values={days.map((item) => {
                  const value = item[metric.key];

                  return value === null ? null : value * (metric.scale ?? 1);
                })}
                selected={index}
                readout={read(metric, day)}
                empty={t("recovery.metricEmpty", "Nothing received in these dates")}
              />
            ))}
          <DateAxis dates={dates} />
          <ToggleGroup
            aria-label={t("recovery.chooseDay", "Choose a day")}
            variant="column"
            size="fill"
            className="absolute inset-y-0 right-0 left-12 w-auto"
            value={[date]}
            onValueChange={([next]) => {
              // Pressing the chosen day again reports an empty group; it stays chosen.
              if (next) {
                onSelect(next);
              }
            }}
          >
            {days.map((item) => (
              <ToggleGroupItem
                key={item.date}
                value={item.date}
                aria-label={dayLabel(item)}
                title={dayLabel(item)}
              />
            ))}
          </ToggleGroup>
        </div>

        {drawn ? (
          <ChartNotes days={days} />
        ) : (
          <RecoveryUnavailable status={status} onRetry={onRetry} onOpenSettings={onOpenSettings} />
        )}
      </section>

      <section className="min-w-0">
        <h2 className="mb-2 px-1 text-sm text-muted-foreground">
          {t("recovery.workouts", "Workouts on this day")}
        </h2>
        <div className="flex flex-col gap-2">
          {day.workouts.map((workout) => (
            <WorkoutRow key={workout.id} workout={workout} onClick={() => onWorkout(workout)} />
          ))}
          {day.workouts.length === 0 && <p className="px-1">{noWorkout}</p>}
        </div>
      </section>
    </div>
  );
}

type DateAxisProps = { dates: readonly IsoDate[] };

function DateAxis({ dates }: DateAxisProps) {
  const { t } = useTranslation();

  return (
    <div className="flex" aria-hidden="true">
      <span className="w-12 flex-none" />
      <svg className="min-w-0 flex-1" height="24">
        {dates.map((date, index) =>
          index % 7 === 3 ? (
            <text
              key={date}
              x={`${((index + 0.5) / dates.length) * 100}%`}
              y="16"
              textAnchor="middle"
              className="fill-muted-foreground text-xs"
            >
              {formatDate(t, new Date(`${date}T12:00:00`), { day: "numeric", month: "short" })}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
}

type ChartNotesProps = { days: readonly TimelineDay[] };

function ChartNotes({ days }: ChartNotesProps) {
  const { t } = useTranslation();

  return (
    <div className="mt-3 space-y-1.5 border-t border-border pt-3 text-sm text-muted-foreground">
      {days.some((day) => day.workouts.length > 0 && !day.volume) && (
        <p>{t("recovery.openDot", "An open dot is a workout without lifted weight.")}</p>
      )}
      <p>
        {t(
          "recovery.gaps",
          "A dash means nothing was received for that day. It is not a zero, and the line stops there.",
        )}
      </p>
      <p>
        {t(
          "recovery.source",
          "Sleep and HRV are on the day you woke up. Garmin's values are shown as received and never change your log. Sharing a date doesn't mean one caused the other.",
        )}
      </p>
    </div>
  );
}

type RecoveryUnavailableProps = {
  status: RecoveryStatus;
  onRetry: () => void;
  onOpenSettings: () => void;
};

function RecoveryUnavailable({ status, onRetry, onOpenSettings }: RecoveryUnavailableProps) {
  const { t } = useTranslation();

  const settings = (
    <Button size="sm" onClick={onOpenSettings}>
      {t("recovery.openSettings", "Open settings")}
    </Button>
  );

  switch (status.kind) {
    case "loading":
      return (
        <div className="mt-4 space-y-3" role="status">
          <p className="text-sm text-muted-foreground">
            {t("garmin.loading", "Reading received Garmin data…")}
          </p>
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      );
    case "failed":
      return (
        <Notice
          alert
          title={t("recovery.failed", "Couldn't load Garmin data")}
          action={
            <Button size="sm" onClick={onRetry}>
              {t("sync.retry", "Try again")}
            </Button>
          }
        >
          {t(
            "recovery.failedDetail",
            "The request failed, so we don't know what Garmin has sent. Your training log is not affected.",
          )}
        </Notice>
      );
    case "signedOut":
      return (
        <Notice title={t("garmin.notConnected", "Garmin not connected")}>
          {t(
            "garmin.signInFirst",
            "Sign in to connect Garmin. Local phone training stays available.",
          )}
        </Notice>
      );
    case "notConfigured":
      return (
        <Notice title={t("garmin.notConnected", "Garmin not connected")}>
          {t("garmin.notConfigured", "The server has not configured Garmin yet.")}
        </Notice>
      );
    case "notConnected":
      return (
        <Notice title={t("garmin.notConnected", "Garmin not connected")} action={settings}>
          {t(
            "recovery.connectFirst",
            "Connect Garmin in Settings to see sleep, overnight HRV and resting heart rate here.",
          )}
        </Notice>
      );
    case "loaded":
      return status.range.availability === "permission_denied" ? (
        <Notice title={t("recovery.denied", "Garmin isn't sharing health data")} action={settings}>
          {t(
            "recovery.deniedDetail",
            "Garmin is connected without permission to share health data. Reconnect it and allow health data.",
          )}
        </Notice>
      ) : (
        <Notice title={t("recovery.metricEmpty", "Nothing received in these dates")}>
          {t(
            "recovery.nothingYet",
            "Garmin is connected, but it has sent no sleep, HRV or resting heart rate for these dates. Data starts once you connect and sync your watch; earlier days are not sent.",
          )}
        </Notice>
      );
  }
}

type NoticeProps = { title: string; children: ReactNode; action?: ReactNode; alert?: boolean };

function Notice({ title, children, action, alert }: NoticeProps) {
  return (
    <div className="mt-4 space-y-2 border-t border-border pt-4" role={alert ? "alert" : undefined}>
      <h3 className={alert ? "font-semibold text-destructive" : "font-semibold"}>{title}</h3>
      <p className="max-w-prose text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}
