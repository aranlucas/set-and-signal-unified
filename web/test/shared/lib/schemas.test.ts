import { describe, expect, it } from "vitest";
import {
  appStatePatch,
  configResponse,
  parsePayload,
  parseStoredState,
  sessionResponse,
} from "@/shared/lib/schemas";
import { DEFAULT_APP_STATE } from "@/domain/training/default-state";

describe("runtime payload schemas", () => {
  it("accepts the small public config contract", () => {
    expect(parsePayload(configResponse, { mcp_url: "https://example.org/mcp" })).toEqual({
      mcp_url: "https://example.org/mcp",
    });
  });

  it("rejects malformed session identities instead of trusting a cast", () => {
    expect(() => parsePayload(sessionResponse, { user: { id: "u1", name: 42 } })).toThrow(
      /Invalid server payload/u,
    );
  });

  it("rejects malformed persisted state and lets the store use defaults", () => {
    expect(parseStoredState('{"unit":"stones"}')).toBeNull();
    expect(parseStoredState("not json")).toBeNull();
  });

  it("accepts a valid state patch without requiring unrelated fields", () => {
    expect(parsePayload(appStatePatch, { unit: "lb", sound: false })).toEqual({
      unit: "lb",
      sound: false,
    });
  });

  it("validates persisted active workouts instead of trusting nested unknown data", () => {
    expect(
      parseStoredState(
        JSON.stringify({
          active: {
            id: "active-1",
            d: "2026-08-24",
            start: Date.now(),
            routineId: null,
            name: "Freestyle",
            bw: null,
            cur: 0,
            entries: [
              {
                id: "squat",
                target: { id: "squat", sets: 3 },
                sets: "invalid",
              },
            ],
          },
        }),
      ),
    ).toBeNull();
  });

  it("retains custom-exercise snapshots in finished history", () => {
    const parsed = parseStoredState(
      JSON.stringify({
        ...DEFAULT_APP_STATE,
        workouts: [
          {
            id: "workout-1",
            d: "2026-08-30",
            start: 1,
            end: 2,
            routineId: null,
            name: "Freestyle",
            bw: null,
            entries: [
              {
                id: "deleted-custom",
                sets: [{ done: true, w: 0, r: 10 }],
                muscleSnapshot: {
                  n: "Deleted custom",
                  bp: "chest",
                  muscleWeights: { chest: 1 },
                },
              },
            ],
            prs: [],
            vol: 0,
          },
        ],
      }),
    );

    expect(parsed?.workouts?.[0]?.entries[0]?.muscleSnapshot).toEqual({
      n: "Deleted custom",
      bp: "chest",
      muscleWeights: { chest: 1 },
    });
  });

  it.each([
    { week: { "1": "routine-a" } },
    { week: { "3": ["routine-b", "routine-c"] } },
    { dayPlan: { "2026-09-14": "routine-a" } },
    { dayPlan: { "2026-09-15": "rest" } },
    { dayPlan: { "2026-09-16": {} } },
  ])("rejects obsolete schedule formats: %j", (state) => {
    expect(parseStoredState(JSON.stringify(state))).toBeNull();
  });

  it("rejects an unknown effort scale at the validation boundary", () => {
    expect(parseStoredState('{"effort":"rpe10"}')).toBeNull();
  });
});

describe("empty schedule overrides", () => {
  it("preserves explicit empty session lists", () => {
    expect(
      parseStoredState(JSON.stringify({ dayPlan: { "2026-09-15": { sessions: [] } } }))?.dayPlan,
    ).toEqual({ "2026-09-15": { sessions: [] } });
  });
});

describe("typed day plans", () => {
  it("requires a rest day or an explicit sessions list", () => {
    expect(() =>
      parsePayload(appStatePatch, { dayPlan: { "2026-09-16": { rest: false } } }),
    ).toThrow(/Invalid server payload/u);
    expect(
      parsePayload(appStatePatch, { dayPlan: { "2026-09-16": { rest: true } } }).dayPlan,
    ).toEqual({ "2026-09-16": { rest: true } });
    expect(
      parsePayload(appStatePatch, { dayPlan: { "2026-09-16": { sessions: [] } } }).dayPlan,
    ).toEqual({ "2026-09-16": { sessions: [] } });
  });
});
