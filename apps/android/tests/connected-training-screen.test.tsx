import { splitState } from "@set-and-signal/training/state";
import * as SecureStore from "expo-secure-store";
import { openDatabaseSync } from "expo-sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { prepareCloudStorage, receiveCloudRecords } from "../src/data/cloud-storage";
import {
  cloudSnapshot,
  readHostedDraft,
  restoreCloudSession,
  signOut,
  writeHostedDraft,
} from "../src/data/cloud";
import { retry } from "../src/data/store";
import type { HostedDocument, HostedDraft } from "../src/domain/hosted";
import { initialState } from "../src/domain/workout";
import { ConnectedTrainingScreen } from "../src/screens/connected-training-screen";
import { configureTestNativeServices } from "./support/native";
import { act, cleanup, hostCallback, render, text, type Root } from "./support/native-renderer";
import { resetStorage } from "./support/storage";

const db = openDatabaseSync("test");

const plan = (sets: number): HostedDocument => ({
  unit: "kg",
  routines: [{ id: "push", name: "Push", ex: [{ id: "0025", sets, reps: 5, weight: 100 }] }],
});

const kilogramDraft: HostedDraft = {
  unit: "kg",
  restEndsAt: 0,
  workout: {
    id: "session",
    d: "2026-12-23",
    start: 1,
    end: 1,
    routineId: "push",
    name: "Push",
    prs: [],
    vol: 0,
    entries: [{ id: "0025", sets: [{ done: true, r: 5, w: 100, recordedWeight: 100 }] }],
  },
};

let renderer: Root;

/** Restores an offline account whose saved copy holds this profile. */
async function open(profile: HostedDocument, draft: HostedDraft | null = null) {
  receiveCloudRecords(db, "owner", splitState(profile));
  await restoreCloudSession();
  writeHostedDraft(draft);
  renderer = render(<ConnectedTrainingScreen />);
}

const button = (label: string) =>
  renderer.container.queryAll(
    (node) =>
      ["Button", "TextButton", "FilledTonalButton"].includes(node.type) && text(node) === label,
  )[0];

async function press(label: string) {
  await act(async () => {
    hostCallback(button(label), "onClick")();
    await Promise.resolve();
  });
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  configureTestNativeServices();
  resetStorage(initialState("kg"));
  retry();
  prepareCloudStorage(db);
  vi.spyOn(SecureStore, "getItemAsync").mockResolvedValue(
    JSON.stringify({
      base: "https://product.example",
      user: { id: "owner", name: "Owner" },
      clientId: "native",
      accessToken: "fixture",
      issuedAt: Date.now() / 1000,
      expiresIn: 3600,
    }),
  );
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Offline"));
});

afterEach(async () => {
  cleanup();
  writeHostedDraft(null);
  await signOut();
  db.execSync("DELETE FROM cloud_records; DELETE FROM cloud_queue;");
  vi.restoreAllMocks();
});

it("blocks new workouts and imports instead of assuming pounds for an unreadable profile", async () => {
  await open(plan(2.5));

  expect(text(renderer.container)).toContain("could not be read");
  expect(button("Train on phone")).toBeUndefined();
  expect(button("Refresh Garmin recordings")).toBeUndefined();
});

it("keeps an unfinished kilogram session on the device while the profile is unreadable", async () => {
  await open(plan(2.5), kilogramDraft);
  await press("Finish & save workout");

  expect(cloudSnapshot().profile).not.toHaveProperty("workouts");
  expect(readHostedDraft()).toEqual(kilogramDraft);
});

it("records a readable kilogram plan in kilograms", async () => {
  await open(plan(3));
  await press("Train on phone");
  await press("Record set 1");
  await press("Finish & save workout");

  expect(cloudSnapshot().profile.workouts).toMatchObject([
    { source: { recordedUnit: "kg" }, vol: 500 },
  ]);
});

it("still opens the planner for an account with no profile yet", async () => {
  await open({});

  expect(text(renderer.container)).toContain("No routines have synced yet");
  expect(text(renderer.container)).not.toContain("could not be read");
  expect(button("Refresh Garmin recordings")).toBeDefined();
});
