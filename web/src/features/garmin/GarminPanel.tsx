import type { UseFormReturn } from "react-hook-form";
import type { TFunction } from "i18next";
import type { AppState } from "@/shared/lib/types";
import {
  reconcileGarminRecording,
  unlinkGarminRecording,
} from "@set-and-signal/training/reconcile";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useIsFetching, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { valibotResolver } from "@hookform/resolvers/valibot";
import * as v from "valibot";
import { garminStrengthWorkout } from "@set-and-signal/training/garmin";
import {
  garminRecordedWorkout,
  assignRecordedRoutine,
  type GarminRecordingPreview,
} from "@set-and-signal/training/garmin-recording";
import { useStore } from "@/app/store/useStore";
import { api, apiParsed } from "@/shared/lib/api";
import { DEMO } from "@/shared/lib/demo";
import { todayISO } from "@/shared/lib/format";
import { exOr } from "@/domain/exercises/exercises";
import { modeOf } from "@/domain/training/history";
import {
  nextPrescription,
  applyPrescriptionToConfig,
  applyWorkoutProgression,
} from "@/domain/training/progression";
import { Section } from "@/shared/components/layout";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { Input } from "@/shared/ui/input";
import { NativeSelect, NativeSelectOption } from "@/shared/ui/native-select";

const statusSchema = v.object({ configured: v.boolean(), connected: v.boolean() });

const urlSchema = v.object({ url: v.string() });

const sectionSchema = v.object({
  availability: v.string(),
  hasMore: v.boolean(),
  nextOffset: v.nullable(v.number()),
  records: v.array(
    v.object({
      summaryId: v.string(),
      receivedAt: v.string(),
      activityId: v.optional(v.nullable(v.union([v.string(), v.number()]))),
    }),
  ),
});

const daySchema = v.object({ date: v.string(), sections: v.record(v.string(), sectionSchema) });

const publicationSchema = v.object({
  phase: v.string(),
  message: v.string(),
  workoutId: v.optional(v.number()),
  scheduleId: v.optional(v.number()),
});

const formSchema = v.object({
  date: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/u)),
  routineId: v.pipe(v.string(), v.minLength(1)),
});

type PlanForm = v.InferOutput<typeof formSchema>;

type Prepared = ReturnType<typeof garminStrengthWorkout>;

type PublishResult = v.InferOutput<typeof publicationSchema>;

export function GarminPanel() {
  const { t } = useTranslation();
  const user = useStore((store) => store.user);

  return (
    <Section
      title={t("garmin.title", "Garmin · train on your watch")}
      footer={t(
        "garmin.footer",
        "Recorded results stay distinct from planned targets. A scheduled workout still needs to sync to your watch.",
      )}
    >
      <div className="space-y-4 p-4">
        <p className="text-sm text-muted-foreground">
          {t(
            "garmin.description",
            "Send a planned strength session to Garmin, or review a workout recorded on your watch. Phone and watch recordings can share one history entry.",
          )}
        </p>
        {!user || DEMO ? (
          <p>
            {t(
              "garmin.signInFirst",
              "Sign in to connect Garmin. Local phone training stays available.",
            )}
          </p>
        ) : (
          <GarminAccount key={user.id} userId={user.id} />
        )}
      </div>
    </Section>
  );
}

interface GarminAccountProps {
  userId: string;
}

function GarminAccount({ userId }: GarminAccountProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const state = useStore((store) => store.appState);
  const update = useStore((store) => store.update);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [preview, setPreview] = useState<GarminRecordingPreview | null>(null);
  const [match, setMatch] = useState("");
  const [recordedRoutine, setRecordedRoutine] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<PublishResult | null>(null);

  const form = useForm<PlanForm>({
    resolver: valibotResolver(formSchema),
    defaultValues: { date: todayISO(), routineId: state.routines[0]?.id ?? "" },
  });

  const date = useWatch({ control: form.control, name: "date" });

  const status = useQuery({
    queryKey: ["garmin", userId, "status"],
    queryFn: () => apiParsed("/api/garmin/status", statusSchema),
  });

  const connected = status.data?.connected === true;

  const day = useQuery({
    queryKey: ["garmin", userId, "day", date],
    queryFn: () => apiParsed(`/api/garmin/day?date=${encodeURIComponent(date)}`, daySchema),
    enabled: connected && /^\d{4}-\d{2}-\d{2}$/u.test(date),
  });

  const failure = (cause: unknown) =>
    setError(
      cause instanceof Error
        ? cause.message
        : t("garmin.requestFailed", "Garmin request failed. Your training data is saved."),
    );

  const connect = useMutation({
    mutationFn: () => apiParsed("/api/garmin/connect", urlSchema, { method: "POST", body: "{}" }),
    onSuccess: (value) => window.location.assign(value.url),
    onError: failure,
  });

  const disconnect = useMutation({
    mutationFn: () => api("/api/garmin/disconnect", { method: "POST", body: "{}" }),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ["garmin", userId] });
      setPreview(null);
      setPrepared(null);
      void status.refetch().catch(failure);
    },
    onError: failure,
  });

  const publish = useMutation({
    mutationFn: () => {
      if (!prepared) {
        throw new Error("Preview the session first");
      }

      // Keep the same operation identity after a lost response or page reload.
      const key = "garmin-publication:" + userId + ":" + JSON.stringify([date, prepared.workout]);
      const id = localStorage.getItem(key) ?? crypto.randomUUID();
      localStorage.setItem(key, id);

      return apiParsed("/api/garmin/workout", publicationSchema, {
        method: "POST",
        body: JSON.stringify({ id, date, workout: prepared.workout }),
      });
    },
    onSuccess: (value) => {
      void queryClient
        .invalidateQueries({ queryKey: ["garmin", userId, "day", date] })
        .catch(failure);
      setResult(value);
      setPrepared(null);
    },
    onError: failure,
    retry: false,
  });

  const activityKey = ["garmin", userId, "activity"];
  const loadingActivity = useIsFetching({ queryKey: activityKey }) > 0;

  const reviewActivity = async (id: string) => {
    try {
      const value = await queryClient.fetchQuery({
        queryKey: [...activityKey, id],
        queryFn: () => api(`/api/garmin/activity?activityId=${encodeURIComponent(id)}`),
      });

      setPreview(garminRecordedWorkout(value, state.unit));
      setMatch("");
      setRecordedRoutine("");
    } catch (cause) {
      failure(cause);
    }
  };

  const doPreview = form.handleSubmit(({ routineId }) => {
    setError("");
    setResult(null);

    try {
      setPrepared(prepareWatchWorkout(state, routineId, t));
    } catch (cause) {
      failure(cause);
    }
  });

  const acceptRecording = () => {
    const workout = preview?.workout;

    if (!workout) {
      return;
    }

    try {
      update((draft) =>
        importRecording(draft, workout, preview.customExercises, recordedRoutine, match),
      );
      setPreview(null);
    } catch (cause) {
      failure(cause);
    }
  };

  const errorMessage = error || status.error?.message || day.error?.message;

  return (
    <>
      <GarminConnection
        connected={connected}
        configured={status.data?.configured !== false}
        connecting={connect.isPending}
        disconnecting={disconnect.isPending}
        onConnect={() => connect.mutate()}
        onDisconnect={() => disconnect.mutate()}
      />
      {connected && (
        <>
          <GarminPlanForm doPreview={doPreview} failure={failure} form={form} state={state} />
          {prepared && (
            <PublicationPreview
              prepared={prepared}
              date={date}
              publishing={publish.isPending}
              onPublish={() => publish.mutate()}
              setPrepared={setPrepared}
            />
          )}
          {result && (
            <p role="status">
              {result.message}
              {result.workoutId ? ` (${result.workoutId})` : ""}
            </p>
          )}
          <DailyActivities
            loadingDay={day.isPending}
            refreshDay={() => void day.refetch().catch(failure)}
            activities={activityIds(day.data)}
            loadingActivity={loadingActivity}
            reviewActivity={reviewActivity}
          />
          {preview && (
            <RecordingReview
              preview={preview}
              state={state}
              match={match}
              setMatch={setMatch}
              recordedRoutine={recordedRoutine}
              setRecordedRoutine={setRecordedRoutine}
              acceptRecording={acceptRecording}
              setPreview={setPreview}
            />
          )}
          <LinkedRecordings workouts={state.workouts} failure={failure} />
          <div className="text-sm text-muted-foreground">
            {t("garmin.healthAvailability", "Sleep: {{sleep}} · HRV: {{hrv}}", {
              sleep: day.data?.sections.sleeps?.availability ?? "not received",
              hrv: day.data?.sections.hrv?.availability ?? "not received",
            })}
          </div>
        </>
      )}
      {errorMessage && (
        <p role="alert" className="text-destructive">
          {errorMessage}
        </p>
      )}
    </>
  );
}

interface RecordingReviewProps {
  preview: GarminRecordingPreview;
  state: AppState;
  match: string;
  setMatch: (value: string) => void;
  recordedRoutine: string;
  setRecordedRoutine: (value: string) => void;
  acceptRecording: () => void;
  setPreview: (value: GarminRecordingPreview | null) => void;
}

function RecordingReview({
  preview,
  state,
  match,
  setMatch,
  recordedRoutine,
  setRecordedRoutine,
  acceptRecording,
  setPreview,
}: RecordingReviewProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-3 border-t border-border pt-3">
      {preview.warnings.map((warning) => (
        <p key={warning} role="status">
          {warning}
        </p>
      ))}
      {preview.workout && (
        <>
          <h3 className="font-semibold">{preview.workout.name}</h3>
          {preview.workout.entries.map((entry) => (
            <p key={entry.id}>
              {entry.muscleSnapshot?.n} ·{" "}
              {entry.sets.map((set) => `${set.r} × ${set.w.toFixed(1)} ${state.unit}`).join(", ")}
            </p>
          ))}
          <Label className="block">
            <span>{t("garmin.match", "Match this to a phone log?")}</span>
            <NativeSelect
              className="w-full"
              value={match}
              onChange={(event) => setMatch(event.target.value)}
            >
              <NativeSelectOption value="">
                {t("garmin.newRecording", "Import as a separate recorded workout")}
              </NativeSelectOption>
              {state.workouts
                .filter(
                  (workout) =>
                    workout.d === preview.workout?.d && workout.source?.provider !== "garmin",
                )
                .map((workout) => (
                  <NativeSelectOption key={workout.id} value={workout.id}>
                    {workout.name}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
          </Label>
          {!match && (
            <Label className="block">
              <span>{t("garmin.recordedRoutine", "Apply recorded results to a routine")}</span>
              <NativeSelect
                value={recordedRoutine}
                onChange={(event) => setRecordedRoutine(event.target.value)}
              >
                <NativeSelectOption value="">
                  {t("garmin.historyOnly", "History only · keep plan unchanged")}
                </NativeSelectOption>
                {state.routines.map((routine) => (
                  <NativeSelectOption key={routine.id} value={routine.id}>
                    {routine.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Label>
          )}
          <Button onClick={acceptRecording}>
            {match
              ? t("garmin.linkRecording", "Link recording without adding a workout")
              : t("garmin.importRecording", "Import recorded sets")}
          </Button>
        </>
      )}
      <Button variant="ghost" onClick={() => setPreview(null)}>
        {t("common.cancel", "Cancel")}
      </Button>
    </div>
  );
}

interface PublicationPreviewProps {
  prepared: Prepared;
  date: string;
  publishing: boolean;
  onPublish: () => void;
  setPrepared: (value: Prepared | null) => void;
}

function PublicationPreview({
  prepared,
  date,
  publishing,
  onPublish,
  setPrepared,
}: PublicationPreviewProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-3 border-t border-border pt-3">
      <h3 className="font-semibold">
        {prepared.workout.workoutName} · {date}
      </h3>
      <ol className="list-inside list-decimal space-y-1">
        {prepared.workout.segments[0].steps
          .filter((step) => step.intensity === "ACTIVE")
          .map((step) => (
            <li key={step.stepOrder}>
              {step.description} · {step.durationValue} {t("garmin.reps", "reps")}
            </li>
          ))}
      </ol>
      {prepared.unmapped.length > 0 && (
        <p>
          {t("garmin.unmapped", "These exercises will use descriptions: {{names}}", {
            names: prepared.unmapped.join(", "),
          })}
        </p>
      )}
      <Button onClick={onPublish} disabled={publishing}>
        {t("garmin.send", "Confirm & send to Garmin")}
      </Button>
      <Button variant="ghost" onClick={() => setPrepared(null)}>
        {t("common.cancel", "Cancel")}
      </Button>
    </div>
  );
}

interface GarminPlanFormProps {
  doPreview: (e?: React.BaseSyntheticEvent) => Promise<void | undefined>;
  failure: (cause: unknown) => void;
  form: UseFormReturn<PlanForm>;
  state: AppState;
}

function GarminPlanForm({ doPreview, failure, form, state }: GarminPlanFormProps) {
  const { t } = useTranslation();

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        void doPreview(event).catch(failure);
      }}
    >
      <Label className="block">
        <span>{t("garmin.date", "Training date")}</span>
        <Input type="date" {...form.register("date")} />
      </Label>
      <Label className="block">
        <span>{t("garmin.routine", "Routine")}</span>
        <NativeSelect className="w-full" {...form.register("routineId")}>
          {state.routines.map((routine) => (
            <NativeSelectOption key={routine.id} value={routine.id}>
              {routine.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Label>
      <Button type="submit" disabled={!state.routines.length}>
        {t("garmin.preview", "Preview watch workout")}
      </Button>
    </form>
  );
}

interface DailyActivitiesProps {
  loadingDay: boolean;
  refreshDay: () => void;
  activities: string[];
  loadingActivity: boolean;
  reviewActivity: (id: string) => Promise<void>;
}

function DailyActivities({
  loadingDay,
  refreshDay,
  activities,
  loadingActivity,
  reviewActivity,
}: DailyActivitiesProps) {
  const { t } = useTranslation();

  return (
    <div className="border-t border-border pt-3">
      <h3 className="font-semibold">{t("garmin.recordings", "Recorded workouts")}</h3>
      {loadingDay ? <p>{t("garmin.loading", "Reading received Garmin data…")}</p> : null}
      {activities.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t(
            "garmin.noRecordings",
            "No activity records have been received for this date. Sync Garmin Connect and refresh.",
          )}
        </p>
      )}
      {activities.map((id) => (
        <Button
          key={id}
          variant="outline"
          className="mt-2 mr-2"
          disabled={loadingActivity}
          onClick={() => void reviewActivity(id)}
        >
          {t("garmin.reviewActivity", "Review activity {{id}}", { id })}
        </Button>
      ))}
      <Button variant="ghost" onClick={refreshDay}>
        {t("garmin.refresh", "Refresh Garmin")}
      </Button>
    </div>
  );
}

function prepareWatchWorkout(state: AppState, routineId: string, t: TFunction) {
  const routine = state.routines.find((candidate) => candidate.id === routineId);

  if (!routine) {
    throw new Error("Choose a routine");
  }

  const exercises = routine.ex.map((original) => {
    const cfg = applyPrescriptionToConfig(original, nextPrescription(state, original, routine));

    if (modeOf(cfg) !== "reps") {
      throw new Error(
        t(
          "garmin.strengthOnly",
          "This watch preview supports strength sets. Split timed or cardio exercises into a separate workout.",
        ),
      );
    }

    return {
      id: cfg.id,
      name: state.customEx.find((exercise) => exercise.id === cfg.id)?.n ?? exOr(cfg.id).n,
      sets: cfg.sets,
      reps: cfg.reps ?? 5,
      weight: cfg.weight ?? 0,
    };
  });

  return garminStrengthWorkout({
    name: routine.name,
    unit: state.unit,
    restSeconds: state.restSec,
    exercises,
  });
}

function importRecording(
  draft: AppState,
  workout: NonNullable<GarminRecordingPreview["workout"]>,
  customExercises: GarminRecordingPreview["customExercises"],
  recordedRoutine: string,
  match: string,
) {
  const selected = draft.routines.find((routine) => routine.id === recordedRoutine);

  const record = selected && !match ? assignRecordedRoutine(workout, selected) : workout;

  const existed = draft.workouts.some(
    (existing) =>
      existing.id === record.id || existing.garminActivityIds?.includes(record.source?.id ?? ""),
  );

  draft.workouts = reconcileGarminRecording(draft.workouts, record, match || undefined);

  if (!existed && !match && selected) {
    applyWorkoutProgression(draft, record);
  }

  for (const exercise of customExercises) {
    if (!draft.customEx.some((candidate) => candidate.id === exercise.id)) {
      draft.customEx.push(exercise);
    }
  }
}

interface GarminConnectionProps {
  connected: boolean;
  configured: boolean;
  connecting: boolean;
  disconnecting: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
}

function GarminConnection({
  connected,
  configured,
  connecting,
  disconnecting,
  onConnect,
  onDisconnect,
}: GarminConnectionProps) {
  const { t } = useTranslation();

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <strong>
          {connected
            ? t("garmin.connected", "Garmin connected")
            : t("garmin.notConnected", "Garmin not connected")}
        </strong>
        <Button onClick={onConnect} disabled={connecting || !configured}>
          {connected ? t("garmin.reconnect", "Reconnect") : t("garmin.connect", "Connect Garmin")}
        </Button>
        {connected && (
          <Button variant="outline" onClick={onDisconnect} disabled={disconnecting}>
            {t("garmin.disconnect", "Disconnect")}
          </Button>
        )}
      </div>
      {!configured && (
        <p role="status">
          {t("garmin.notConfigured", "The server has not configured Garmin yet.")}
        </p>
      )}
    </>
  );
}

interface LinkedRecordingsProps {
  workouts: AppState["workouts"];
  failure: (cause: unknown) => void;
}

function LinkedRecordings({ workouts, failure }: LinkedRecordingsProps) {
  const { t } = useTranslation();
  const update = useStore((store) => store.update);

  return (
    <>
      {workouts
        .filter((workout) => workout.garminActivityIds?.length)
        .map((workout) => (
          <div key={workout.id} className="space-y-2">
            <p>
              {workout.name} · {workout.d}
            </p>
            {workout.garminActivityIds?.map((id) => (
              <Button
                key={id}
                variant="ghost"
                onClick={() => {
                  try {
                    update((draft) => {
                      draft.workouts = unlinkGarminRecording(draft.workouts, workout.id, id);
                    });
                  } catch (cause) {
                    failure(cause);
                  }
                }}
              >
                {t("garmin.unlinkRecording", "Unlink activity {{id}}", { id })}
              </Button>
            ))}
          </div>
        ))}
    </>
  );
}

function activityIds(data: v.InferOutput<typeof daySchema> | undefined) {
  return [
    ...new Set(
      Object.values(data?.sections ?? {}).flatMap((section) =>
        section.records.flatMap(({ activityId }) =>
          activityId == null ? [] : [String(activityId)],
        ),
      ),
    ),
  ];
}
