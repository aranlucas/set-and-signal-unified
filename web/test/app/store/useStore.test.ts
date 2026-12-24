import { beforeEach, expect, it, vi } from "vitest";

const { fake, saved } = vi.hoisted(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });

  return { saved: storage, fake: { fetch: vi.fn<typeof fetch>() } };
});

import { useStore } from "@/app/store/useStore";
import { exOr } from "@/domain/exercises/exercises";

beforeEach(() => {
  useStore.getState().setUser(null);
  saved.clear();
  fake.fetch.mockReset();
  fake.fetch.mockRejectedValue(new Error("Unexpected network request in account-state test"));
  vi.stubGlobal("fetch", fake.fetch);
});

it("hides one account's history immediately when switching profiles", () => {
  useStore.getState().setUser({ id: "alice", name: "Alice" });
  useStore.setState({
    profileLoaded: true,
    appState: { ...useStore.getState().appState, restSec: 123 },
  });
  useStore.getState().setUser({ id: "bob", name: "Bob" });
  expect(useStore.getState().profileLoaded).toBe(false);
  expect(useStore.getState().appState.restSec).not.toBe(123);
});

it("leaves the account and edits intact if sign-out cannot save", async () => {
  useStore.getState().setUser({ id: "alice", name: "Alice" });
  saved.set("gym_pending_convex:alice", "pending edits");
  useStore.setState({ syncStatus: { phase: "offline", pending: 1 } });
  await expect(useStore.getState().signOut()).rejects.toThrow("still signed in");
  expect(useStore.getState().user?.id).toBe("alice");
  expect(saved.get("gym_pending_convex:alice")).toBe("pending edits");
  expect(fake.fetch).not.toHaveBeenCalled();
});

it("saves a logged set on the device without touching or syncing the history", () => {
  useStore.getState().setUser({ id: "alice", name: "Alice" });
  const before = useStore.getState().appState;

  const active = {
    id: "w1",
    d: "2026-12-22",
    start: 1,
    routineId: null,
    name: "Push",
    bw: null,
    cur: 0,
    entries: [
      {
        id: "0025",
        target: { id: "0025", sets: 1 },
        plan: null,
        sets: [{ w: 60, r: 8, done: false }],
      },
    ],
  };

  useStore.setState({ appState: { ...before, active } });

  // No training connection exists yet, so an edit that tried to sync would throw.
  useStore.getState().updateActive((draft) => {
    draft.entries[0].sets[0].done = true;
  });

  const { appState } = useStore.getState();
  expect(appState.active?.entries[0].sets[0].done).toBe(true);
  expect(active.entries[0].sets[0].done).toBe(false);
  expect(appState.workouts).toBe(before.workouts);
  expect(JSON.parse(saved.get("gym_active:alice") ?? "null")).toEqual(appState.active);
  expect(saved.has("gym_pending_convex:alice")).toBe(false);
});

it("shares the untouched history between one edit and the next", () => {
  const routine = { id: "push", name: "Push", emoji: "dumbbell", ex: [] };
  const other = { id: "pull", name: "Pull", emoji: "dumbbell", ex: [] };
  useStore.setState({
    appState: { ...useStore.getState().appState, routines: [routine, other] },
  });
  const before = useStore.getState().appState;

  useStore.getState().update((draft) => {
    draft.routines[0].name = "Press";
  });

  const { appState } = useStore.getState();
  expect(appState.routines[0].name).toBe("Press");
  expect(before.routines[0].name).toBe("Push");
  expect(appState.routines[1]).toBe(before.routines[1]);
  expect(appState.workouts).toBe(before.workouts);
});

const profileWithExercise = (id: string, name: string) =>
  JSON.stringify({ customEx: [{ id, n: name, bp: "chest" }] });

it("knows only the current profile's own exercises when its saved copy is already current", async () => {
  saved.set("gym_cache:alice", profileWithExercise("c-alice", "Alice fly"));
  saved.set("gym_cache:bob", profileWithExercise("c-bob", "Bob row"));
  // The server is unreachable, so only the saved copies can supply the names.
  useStore.getState().setUser({ id: "alice", name: "Alice" });
  await useStore
    .getState()
    .pullState()
    .catch(() => {});
  expect(exOr("c-alice").n).toBe("Alice fly");
  useStore.getState().setUser({ id: "bob", name: "Bob" });
  await useStore
    .getState()
    .pullState()
    .catch(() => {});
  expect(exOr("c-bob").n).toBe("Bob row");
  expect(exOr("c-alice").n).not.toBe("Alice fly");
});
