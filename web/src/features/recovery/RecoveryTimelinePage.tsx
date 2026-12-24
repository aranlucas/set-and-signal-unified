import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useStore } from "@/app/store/useStore";
import { garminRecoveryQuery, garminStatusQuery } from "@/features/garmin/garmin-queries";
import { WorkoutDetail } from "@/features/history/HistorySheet";
import { Header } from "@/shared/components/Header";
import Icon from "@/shared/components/Icon";
import { RouteBottomSheet } from "@/shared/components/RouteBottomSheet";
import { useToday } from "@/shared/hooks/use-today";
import { handleAction } from "@/shared/lib/action";
import { ApiError } from "@/shared/lib/api";
import { DEMO } from "@/shared/lib/demo";
import { fmtDate } from "@/shared/lib/format";
import type { IsoDate, Workout } from "@/shared/lib/types";
import { Button } from "@/shared/ui/button";
import { RecoveryTimeline, type RecoveryStatus } from "./RecoveryTimeline";
import { shiftDate, timelineDates, TIMELINE_DAYS } from "./timeline";

export default function RecoveryTimelinePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useStore((store) => store.user);
  const workouts = useStore((store) => store.appState.workouts);
  const unit = useStore((store) => store.appState.unit);
  const today = useToday();
  const [periodsBack, setPeriodsBack] = useState(0);
  const [selected, setSelected] = useState<IsoDate | null>(null);
  const [workout, setWorkout] = useState<Workout | null>(null);
  // The range ends on the user's own calendar day, the same day their workouts are filed under.
  const end = shiftDate(today, -periodsBack * TIMELINE_DAYS);
  const dates = timelineDates(end);
  const { status, retry } = useRecovery(user?.id ?? null, dates, end);

  const showPeriod = (next: number) => {
    setPeriodsBack(next);
    setSelected(null);
  };

  return (
    <>
      <Header
        variant="h1"
        className="mt-2 mb-4.5"
        description={t(
          "recovery.description",
          "Your training and what Garmin recorded, on the same dates",
        )}
        actions={
          <Button
            variant="circle"
            className="size-11"
            aria-label={t("recovery.back", "Back to progress")}
            onClick={() => handleAction(navigate({ to: "/stats" }))}
          >
            <Icon name="chevronLeft" />
          </Button>
        }
      >
        {t("recovery.title", "Recovery timeline")}
      </Header>
      {DEMO && (
        <p className="mb-3 text-sm font-medium">
          {t("recovery.demo", "Example data. The demo has no Garmin connection.")}
        </p>
      )}
      <div className="mb-3 flex items-center justify-between gap-3">
        <Button size="sm" variant="outline" onClick={() => showPeriod(periodsBack + 1)}>
          {t("recovery.earlier", "Earlier")}
        </Button>
        <span className="text-center text-sm text-muted-foreground">
          {fmtDate(t, dates[0])} – {fmtDate(t, end)}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={periodsBack === 0}
          onClick={() => showPeriod(periodsBack - 1)}
        >
          {t("recovery.later", "Later")}
        </Button>
      </div>
      <RecoveryTimeline
        dates={dates}
        workouts={workouts}
        unit={unit}
        status={status}
        selected={selected !== null && dates.includes(selected) ? selected : null}
        onSelect={setSelected}
        onWorkout={setWorkout}
        onRetry={retry}
        onOpenSettings={() => handleAction(navigate({ to: "/settings" }))}
      />
      <RouteBottomSheet
        open={workout !== null}
        title={workout?.name}
        onOpenChange={(open) => {
          if (!open) {
            setWorkout(null);
          }
        }}
      >
        {workout && (
          <WorkoutDetail
            workoutId={workout.id}
            close={() => {
              setWorkout(null);

              return Promise.resolve();
            }}
          />
        )}
      </RouteBottomSheet>
    </>
  );
}

function useRecovery(userId: string | null, dates: readonly IsoDate[], end: IsoDate) {
  const start = dates[0];
  const account = useQuery({ ...garminStatusQuery(userId ?? ""), enabled: userId !== null });
  const connected = account.data?.connected === true;

  const recovery = useQuery({
    ...garminRecoveryQuery(userId ?? "", start, end),
    enabled: userId !== null && connected,
  });

  const example = useQuery({
    queryKey: ["demo-recovery", start, end],
    queryFn: async () => {
      const { demoRecovery } = await import("./demoRecovery");

      return demoRecovery(dates);
    },
    enabled: DEMO,
  });

  const retry = () => {
    handleAction((connected ? recovery : account).refetch());
  };

  return { retry, status: recoveryStatus() };

  function recoveryStatus(): RecoveryStatus {
    if (DEMO) {
      return example.data ? { kind: "loaded", range: example.data } : { kind: "loading" };
    }

    if (userId === null) {
      return { kind: "signedOut" };
    }

    if (account.data && !account.data.connected) {
      return { kind: account.data.configured ? "notConnected" : "notConfigured" };
    }

    // A cached range stays on screen if a later refresh fails; it is still what was received.
    if (recovery.data) {
      return { kind: "loaded", range: recovery.data };
    }

    // The API answers 409 when the saved connection no longer works and must be made again.
    if (recovery.error instanceof ApiError && recovery.error.status === 409) {
      return { kind: "notConnected" };
    }

    return { kind: account.error || recovery.error ? "failed" : "loading" };
  }
}
