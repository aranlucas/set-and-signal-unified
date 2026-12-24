import { create } from "zustand";
import { beep, vibrate } from "@/shared/lib/sound.js";
import { api } from "@/shared/lib/api.js";
import { translate } from "@/i18n/translate.js";
import { toast } from "@/shared/lib/toast.js";
import { storedUser, useStore } from "@/app/store/useStore.js";
import { nextSet } from "@/features/workout/next-set";
import type { Timer, WorkTimer } from "@/shared/lib/types.js";

// Requests and the note below act for whoever is signed in to this browser. If
// another tab changed that, this tab's rest must not touch their alert.
const isCurrentAccount = () => storedUser()?.id === useStore.getState().user?.id;

const pushRestTimer = (seconds: number) => {
  if (useStore.getState().user && isCurrentAccount()) {
    api("/api/push/rest-timer", {
      method: "POST",
      body: JSON.stringify({ seconds }),
    }).catch(() => {});
  }
};

const cancelPushRestTimer = () => {
  if (useStore.getState().user && isCurrentAccount()) {
    api("/api/push/rest-timer/cancel", { method: "POST", body: "{}" }).catch(() => {});
  }
};

const saveNote = async (account: string | undefined, note?: string) => {
  const cache = await caches.open("set-and-signal-rest");

  // A queued write may outlive the login that requested it.
  if (storedUser()?.id !== account) {
    return;
  }

  if (note) {
    await cache.put("/next-set", new Response(note));
  } else {
    await cache.delete("/next-set");
  }
};

// Null until the first write: an earlier visit may have left a note behind.
let lastNote: string | null | undefined = null;

let noteWrites: Promise<void> = Promise.resolve();

// An unfinished workout never leaves this device, so the alert that ends a rest
// arrives without it. sw.js adds the next set from this note when it shows one.
// Writes keep their order: a late one must not bring back a cleared note.
const writeNote = (note?: string) => {
  if (note === lastNote || !("caches" in globalThis) || !isCurrentAccount()) {
    return;
  }

  const account = useStore.getState().user?.id;
  lastNote = note;
  noteWrites = noteWrites.then(() => saveNote(account, note)).catch(() => {});
};

// The alert can be delayed while the phone is offline, as long as rest alerts live.
const noteNextSet = (endsAt: number, keepFor = 300_000) => {
  const { user, appState } = useStore.getState();
  const next = user && nextSet(appState);

  writeNote(
    next
      ? JSON.stringify({ endsAt, until: endsAt + keepFor, body: `${next.title}\n${next.load}` })
      : undefined,
  );
};

let restIntervalId: number | undefined;

let updateRestTimer: (() => void) | null = null;

let workIntervalId: number | undefined;

let updateWorkTimer: (() => void) | null = null;

let onWorkComplete: ((elapsedSeconds: number) => void) | null = null;

// Ends the countdown on this device only; the server's alert is separate.
const endRest = () => {
  clearInterval(restIntervalId);
  restIntervalId = undefined;

  if (updateRestTimer) {
    document.removeEventListener("visibilitychange", updateRestTimer);
  }

  updateRestTimer = null;
  writeNote();
  useWorkoutTimer.setState({ timer: null });
};

interface WorkoutTimerState {
  timer: Timer | null;
  work: WorkTimer | null;
  startRest: (seconds: number) => void;
  addRest: (seconds: number) => void;
  stopRest: () => void;
  startWork: (seconds: number, label: string, onDone: (elapsedSeconds: number) => void) => void;
  finishWorkEarly: () => void;
  stopWork: () => void;
}

export const useWorkoutTimer = create<WorkoutTimerState>()((set, get) => ({
  timer: null,
  work: null,

  startRest(seconds) {
    get().stopRest();
    const endsAt = Date.now() + seconds * 1000;
    set({ timer: { left: seconds, total: seconds, endsAt } });
    pushRestTimer(seconds);
    noteNextSet(endsAt);
    updateRestTimer = () => {
      const timer = get().timer;

      if (!timer) {
        return;
      }

      const left = Math.max(0, Math.round((timer.endsAt - Date.now()) / 1000));

      noteNextSet(timer.endsAt); // the set may have been edited during the rest

      if (left === timer.left) {
        return;
      }

      const soundSettings = useStore.getState().appState.sound;

      if (left <= 0) {
        beep(soundSettings, 880, 0.15);
        beep(soundSettings, 880, 0.15, 0.25);
        beep(soundSettings, 1320, 0.4, 0.5);
        vibrate([200, 100, 200]);
        toast(translate("workout.restOverNextSet", "Rest over — next set!"));
        get().stopRest();
        // The alert may already be on its way, too late for this cancel.
        noteNextSet(timer.endsAt, 10_000);

        return;
      }

      if (left <= 3) {
        beep(soundSettings, 660, 0.1);
      }

      set({ timer: { ...timer, left } });
    };

    restIntervalId = setInterval(updateRestTimer, 1000);
    document.addEventListener("visibilitychange", updateRestTimer);
  },

  addRest(seconds) {
    const timer = get().timer;

    if (!timer) {
      return;
    }

    const left = timer.left + seconds;

    if (left <= 0) {
      get().stopRest();

      return;
    }

    const endsAt = timer.endsAt + seconds * 1000;
    set({ timer: { ...timer, left, total: timer.total + seconds, endsAt } });
    pushRestTimer(left);
    noteNextSet(endsAt);
  },

  stopRest() {
    if (get().timer) {
      cancelPushRestTimer();
    }

    endRest();
  },

  startWork(seconds, label, onDone) {
    get().stopWork();
    get().stopRest();
    const total = Math.max(1, Math.round(seconds) || 1);
    const endsAt = Date.now() + total * 1000;
    onWorkComplete = onDone;
    set({ work: { left: total, total, endsAt, label } });
    updateWorkTimer = () => {
      const workTimer = get().work;

      if (!workTimer) {
        return;
      }

      const left = Math.max(0, Math.round((workTimer.endsAt - Date.now()) / 1000));

      if (left === workTimer.left) {
        return;
      }

      const soundSettings = useStore.getState().appState.sound;

      if (left <= 0) {
        beep(soundSettings, 880, 0.15);
        beep(soundSettings, 880, 0.15, 0.25);
        beep(soundSettings, 1320, 0.4, 0.5);
        vibrate([200, 100, 200]);
        const complete = onWorkComplete;
        get().stopWork();

        if (complete) {
          complete(workTimer.total);
        }

        return;
      }

      if (left <= 3) {
        beep(soundSettings, 660, 0.1);
      }

      set({ work: { ...workTimer, left } });
    };

    workIntervalId = setInterval(updateWorkTimer, 1000);
    document.addEventListener("visibilitychange", updateWorkTimer);
  },

  finishWorkEarly() {
    const workTimer = get().work;

    if (!workTimer) {
      return;
    }

    const elapsed = Math.max(1, workTimer.total - workTimer.left);
    const complete = onWorkComplete;
    vibrate(30);
    get().stopWork();

    if (complete) {
      complete(elapsed);
    }
  },

  stopWork() {
    clearInterval(workIntervalId);
    workIntervalId = undefined;

    if (updateWorkTimer) {
      document.removeEventListener("visibilitychange", updateWorkTimer);
    }

    updateWorkTimer = null;
    onWorkComplete = null;
    set({ work: null });
  },
}));

// A rest belongs to the account that started it. Cancelling its alert here would
// reach the next account's timer instead, so only this device forgets it.
useStore.subscribe((state, previous) => {
  if (previous.user && state.user?.id !== previous.user.id) {
    endRest();
  }
});
