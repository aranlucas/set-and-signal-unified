import { describe, expect, it, vi } from "vitest";
import { renderWithTranslations } from "@test/render-with-i18n";
import { RecoveryTimeline, type RecoveryStatus } from "@/features/recovery/RecoveryTimeline";
import type { RecoveryRange } from "@/features/garmin/garmin-queries";
import type { Workout } from "@/shared/lib/types";

// The workout rows read the app store, which opens browser storage when it is first imported.
vi.hoisted(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
});

const dates = ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23"];

const push: Workout = {
  id: "push",
  d: "2026-12-21",
  start: 0,
  end: 0,
  routineId: null,
  name: "Push A",
  entries: [],
  prs: [],
  vol: 5400,
};

type Reason = readonly [status: RecoveryStatus, message: string];

const none = { sleepSeconds: null, hrvMs: null, restingHeartRate: null };

const range: RecoveryRange = {
  availability: "available",
  days: [
    { date: "2026-12-20", sleepSeconds: 27_000, hrvMs: 61, restingHeartRate: 52 },
    { date: "2026-12-21", sleepSeconds: 25_920, hrvMs: null, restingHeartRate: 53 },
    { date: "2026-12-22", ...none },
    { date: "2026-12-23", sleepSeconds: 28_800, hrvMs: 63, restingHeartRate: 51 },
  ],
};

const render = (status: RecoveryStatus, selected: string | null = null) =>
  renderWithTranslations(
    <RecoveryTimeline
      dates={dates}
      workouts={[push]}
      unit="kg"
      status={status}
      selected={selected}
      onSelect={() => {}}
      onWorkout={() => {}}
      onRetry={() => {}}
      onOpenSettings={() => {}}
    />,
  );

const count = (markup: string, text: string) => markup.split(text).length - 1;

describe("RecoveryTimeline", () => {
  it("reads the chosen day's workout and recovery values together", () => {
    const markup = render({ kind: "loaded", range }, "2026-12-21");

    const day =
      /aria-pressed="true"[^>]*aria-label="([^"]*)"|aria-label="([^"]*)"[^>]*aria-pressed="true"/u.exec(
        markup,
      );

    expect(day?.[1] ?? day?.[2]).toMatch(
      /Push A · 5,400 kg · Sleep: 7h 12m · Overnight HRV: Not received · Resting heart rate: 53 bpm$/u,
    );
  });

  it("marks each missing value and draws no line over it", () => {
    const markup = render({ kind: "loaded", range });

    // Missing: one night, one night plus the HRV before it, one day.
    expect(count(markup, 'data-slot="not-received"')).toBe(4);
    // Only 20–21 December are neighbours with values, for sleep and resting heart rate.
    expect(count(markup, 'data-slot="segment"')).toBe(2);
  });

  it("says why there are no Garmin values, differently for each reason", () => {
    const empty = { days: dates.map((date) => ({ date, ...none })) };

    const reasons: Reason[] = [
      [{ kind: "notConnected" }, "Connect Garmin in Settings"],
      [{ kind: "notConfigured" }, "The server has not configured Garmin"],
      [{ kind: "signedOut" }, "Sign in to connect Garmin"],
      [{ kind: "loading" }, "Reading received Garmin data"],
      [{ kind: "failed" }, "Couldn&#x27;t load Garmin data"],
      [
        { kind: "loaded", range: { availability: "not_received", ...empty } },
        "it has sent no sleep",
      ],
      [
        { kind: "loaded", range: { availability: "permission_denied", ...empty } },
        "without permission to share health data",
      ],
    ];

    for (const [status, message] of reasons) {
      const markup = render(status);

      expect(reasons.filter(([, text]) => markup.includes(text))).toEqual([[status, message]]);
      // The training row never depends on Garmin, and no value is implied for the other rows.
      expect(markup).toContain("Push A · 5,400 kg");
      expect(markup).not.toContain("Not received");
    }
  });
});
