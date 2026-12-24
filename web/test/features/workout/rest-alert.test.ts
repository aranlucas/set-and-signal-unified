import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

interface Push {
  title: string;
  body: string;
  tag: string;
}

interface PushEvent {
  data: { json: () => Push };
  waitUntil: (work: Promise<void>) => void;
}

interface SentRequest {
  body: string;
}

const worker = vi.hoisted(() => {
  const values = new Map<string, string>();

  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };

  vi.stubGlobal("localStorage", localStorage);

  const handlers = new Map<string, (event: PushEvent) => void>();
  const showNotification = vi.fn<(title: string, options: SentRequest) => Promise<void>>();

  const self = {
    addEventListener: (name: string, handler: (event: PushEvent) => void) =>
      handlers.set(name, handler),
    registration: { showNotification },
  };

  vi.stubGlobal("self", self);

  return { handlers, showNotification, self, localStorage };
});

import { useStore } from "@/app/store/useStore";
import { useWorkoutTimer } from "@/features/workout/useWorkoutTimer";

const generic = { title: "Rest over 💪", body: "Time for your next set.", tag: "rest-timer" };
let stored: Map<string, Response>;
let sent: string[];

/** What the phone shows when this push arrives. */
async function notificationFor(push: Push) {
  const work: Array<Promise<void>> = [];
  worker.showNotification.mockClear();
  worker.handlers.get("push")?.({
    data: { json: () => push },
    waitUntil: (promise) => work.push(promise),
  });
  await Promise.all(work);

  return worker.showNotification.mock.calls[0]?.[1].body;
}

beforeAll(async () => {
  // The real service worker registers its handlers on the stubbed `self`.
  await import(new URL("../../../public/sw.js", import.meta.url).href);
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-22T12:00:00Z") });
  stored = new Map();
  sent = [];
  vi.stubGlobal("self", worker.self);
  vi.stubGlobal("localStorage", worker.localStorage);
  vi.stubGlobal("caches", {
    open: (name: string) =>
      Promise.resolve({
        put: (key: string, response: Response) =>
          Promise.resolve(stored.set(`${name} ${key}`, response)),
        match: (key: string) => Promise.resolve(stored.get(`${name} ${key}`)?.clone()),
        delete: (key: string) => Promise.resolve(stored.delete(`${name} ${key}`)),
      }),
  });
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  });
  worker.localStorage.setItem("gym_user@v1", JSON.stringify({ id: "alice", name: "Alice" }));
  vi.stubGlobal("fetch", (path: string, init: SentRequest) => {
    sent.push(`${path} ${init.body}`);

    return Promise.resolve(new Response("{}"));
  });
  useStore.setState({
    user: { id: "alice", name: "Alice" },
    appState: {
      ...useStore.getState().appState,
      sound: false,
      unit: "kg",
      active: {
        id: "w",
        d: "2026-12-22",
        start: 0,
        routineId: null,
        name: "Push",
        bw: null,
        cur: 0,
        entries: [
          {
            id: "0241",
            target: { id: "0241", sets: 1 },
            plan: null,
            sets: [{ w: 25, r: 12, done: false }],
          },
        ],
      },
    },
  });
});

afterEach(() => {
  useWorkoutTimer.getState().stopRest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("names the next set, as last edited, without sending the workout to the server", async () => {
  useWorkoutTimer.getState().startRest(90);
  await vi.advanceTimersByTimeAsync(10_000);
  const edited = structuredClone(useStore.getState().appState);
  edited.active?.entries[0].sets.splice(0, 1, { w: 30, r: 10, done: false });
  useStore.setState({ appState: edited });
  await vi.advanceTimersByTimeAsync(79_500);

  expect(await notificationFor(generic)).toContain("10 × 30 kg");
  expect(sent).toEqual(['/api/push/rest-timer {"seconds":90}']);
});

it("stays generic when the rest that ended is not this device's", async () => {
  useWorkoutTimer.getState().startRest(90);
  await vi.advanceTimersByTimeAsync(20_000);

  expect(await notificationFor(generic)).toBe(generic.body);
  vi.setSystemTime(Date.now() + 3_600_000);
  expect(await notificationFor(generic)).toBe(generic.body);
});

it("leaves other notifications as they were sent", async () => {
  useWorkoutTimer.getState().startRest(1);
  await vi.advanceTimersByTimeAsync(500);

  expect(await notificationFor({ title: "Push today", body: "On your plan", tag: "day" })).toBe(
    "On your plan",
  );
});

it("stops naming a set once that rest was announced, skipped or long finished", async () => {
  const { startRest, stopRest } = useWorkoutTimer.getState();

  startRest(90);
  await vi.advanceTimersByTimeAsync(89_000);
  expect(await notificationFor(generic)).toContain("12 × 25 kg");
  expect(await notificationFor(generic)).toBe(generic.body);

  startRest(3);
  await vi.advanceTimersByTimeAsync(1000);
  stopRest();
  await vi.advanceTimersByTimeAsync(0);
  expect(await notificationFor(generic)).toBe(generic.body);

  // Finished here a moment before the alert arrives, then long before another one.
  startRest(3);
  await vi.advanceTimersByTimeAsync(4000);
  expect(await notificationFor(generic)).toContain("12 × 25 kg");
  startRest(3);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(await notificationFor(generic)).toBe(generic.body);
});

it("forgets the rest when the account changes, without cancelling the next account's", async () => {
  useWorkoutTimer.getState().startRest(3);
  await vi.advanceTimersByTimeAsync(1000);
  sent = [];
  worker.localStorage.setItem("gym_user@v1", JSON.stringify({ id: "bob", name: "Bob" }));
  useStore.setState({ user: { id: "bob", name: "Bob" } });
  await vi.advanceTimersByTimeAsync(1000);

  expect(useWorkoutTimer.getState().timer).toBeNull();
  expect(await notificationFor(generic)).toBe(generic.body);
  expect(sent).toEqual([]);
});

it("discards a pending note if another tab changes the login before it is saved", async () => {
  useWorkoutTimer.getState().startRest(3);
  worker.localStorage.setItem("gym_user@v1", JSON.stringify({ id: "bob", name: "Bob" }));
  await vi.advanceTimersByTimeAsync(0);

  expect(await notificationFor(generic)).toBe(generic.body);
});

it("leaves the next account alone when another tab signed in as someone else", async () => {
  useWorkoutTimer.getState().startRest(3);
  await vi.advanceTimersByTimeAsync(1000);
  sent = [];
  // The other tab clears the note and changes the login; this tab's store never hears of it.
  stored.clear();
  worker.localStorage.setItem("gym_user@v1", JSON.stringify({ id: "bob", name: "Bob" }));
  await vi.advanceTimersByTimeAsync(3000);

  expect(await notificationFor(generic)).toBe(generic.body);
  expect(sent).toEqual([]);
});

it("forgets a rest left by an earlier visit when that account signs out", async () => {
  useWorkoutTimer.getState().startRest(3);
  await vi.advanceTimersByTimeAsync(1000);
  vi.resetModules(); // the app was closed mid-rest and opened again
  const reopened = await import("@/app/store/useStore");
  await import("@/features/workout/useWorkoutTimer");
  reopened.useStore.setState({ user: { id: "alice", name: "Alice" } });
  worker.localStorage.removeItem("gym_user@v1");
  reopened.useStore.setState({ user: null });
  await vi.advanceTimersByTimeAsync(0);

  expect(await notificationFor(generic)).toBe(generic.body);
});
