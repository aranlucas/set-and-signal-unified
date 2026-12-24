import { produce } from "immer";
import { create } from "zustand";
import { TrainingSync, type SyncStatus, type SyncConflict } from "./training-sync";
import { api, ApiError, getSession } from "@/shared/lib/api.js";
import { localTZ } from "@/shared/lib/format.js";
import { registerCustom } from "@/domain/exercises/exercise-registry.js";
import { DEMO, DEMO_SEEDED } from "@/shared/lib/demo.js";
import { MOBILE, nativeLoad, nativeSave, syncReminder } from "@/shared/lib/mobile.js";
import { DEFAULT_APP_STATE } from "@/domain/training/default-state.js";
import type { ActiveWorkout, AppState, StoreState, User } from "@/shared/lib/types.js";
import { parseStoredState, parseUser } from "@/shared/lib/schemas.js";

const STATE_STORAGE_KEY = "gym_state_v1";

const USER_STORAGE_KEY = "gym_user@v1";

export const DEFAULT_STATE = DEFAULT_APP_STATE;

// For copies that must share nothing with the original. Edits go through Immer
// instead, which copies only what changed and shares the rest of the history.
const cloneValue = <T>(value: T): T => structuredClone(value);

/** The login saved in this browser, which another tab may have changed. */
export function storedUser() {
  try {
    const rawUser = localStorage.getItem(USER_STORAGE_KEY);

    return rawUser ? parseUser(JSON.parse(rawUser)) : null;
  } catch {
    return null;
  }
}

function loadState(): AppState {
  try {
    const rawUser = localStorage.getItem(USER_STORAGE_KEY);
    const user = rawUser ? parseUser(JSON.parse(rawUser)) : null;

    const storedState = parseStoredState(
      localStorage.getItem(user ? `gym_cache:${user.id}` : STATE_STORAGE_KEY),
    );

    const draft = user
      ? parseStoredState(`{"active":${localStorage.getItem(`gym_active:${user.id}`) ?? "null"}}`)
      : null;

    if (storedState || draft) {
      return Object.assign(cloneValue(DEFAULT_STATE), storedState, draft);
    }
  } catch {
    /* ignore */
  }

  return cloneValue(DEFAULT_STATE);
}

export const hasData = (appState: Partial<AppState>) =>
  (appState.workouts || []).length > 0 ||
  (appState.routines || []).length > 0 ||
  (appState.bodyweight || []).length > 0;

interface StoreActions {
  update: (mutate: (draft: AppState) => void, push?: boolean) => void;
  updateActive: (mutate: (draft: ActiveWorkout) => void) => void;
  replaceState: (nextState: AppState, push?: boolean) => void;
  setGuest: (isGuest: boolean) => void;
  setUser: (user: User | null) => void;
  pushState: () => Promise<void>;
  transferGuest: (state: AppState) => Promise<void>;
  pullState: () => Promise<void>;
  signOut: () => Promise<void>;
  signOutAll: () => Promise<void>;
  resetDemo: () => Promise<void>;
  boot: () => Promise<void>;
  syncStatus: SyncStatus;
  profileLoaded: boolean;
  reviewChanges: () => Promise<SyncConflict[]>;
  resolveChanges: (conflicts: SyncConflict[], choice: "local" | "remote") => Promise<void>;
  saveRecovery: () => void;
}

type Store = StoreState & StoreActions;

export const useStore = create<Store>()((set, get) => {
  let trainingSync: TrainingSync | undefined;
  let syncUser: string | undefined;
  let syncStart: Promise<void> | undefined;
  let saveTimerId: number | undefined;
  let isBooting = false;

  // Mobile build: mirror the state into a file in the app's data directory (survives WebView
  // storage eviction) and keep the native reminder schedule in step with the weekly plan.
  const nativePersist = () => {
    clearTimeout(saveTimerId);
    saveTimerId = setTimeout(() => {
      saveTimerId = undefined;
      void nativeSave(get().appState).catch(console.error);
      void syncReminder(get().appState).catch(console.error);
    }, 800);
  };

  const persist = (edited: AppState, push = true) => {
    const previous = get().appState;
    let nextState = edited;
    registerCustom(nextState.customEx);

    if (MOBILE || DEMO || !get().user) {
      nextState = { ...edited, _ts: Date.now() };
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(nextState));
    } else {
      if (push) {
        if (!trainingSync) {
          throw new Error("Training connection is not ready. Your existing draft is preserved.");
        }

        trainingSync.enqueue(previous, nextState);
      }

      localStorage.setItem(
        `gym_active:${String(get().user?.id)}`,
        JSON.stringify(nextState.active),
      );
    }

    set({ appState: nextState });

    if (MOBILE) {
      nativePersist();
    }
  };

  // A setting changed right before switching away/closing the tab must not get lost mid-debounce
  // (e.g. setting the reminder time then immediately backgrounding to test it). On mobile the
  // same applies to the file mirror — backgrounding is often the last thing before the OS
  // kills the app.
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "hidden") {
        return;
      }

      if (MOBILE && saveTimerId) {
        clearTimeout(saveTimerId);
        saveTimerId = undefined;
        void nativeSave(get().appState).catch(console.error);
      }
    });
  }

  // Everything a sign-out leaves behind on this device, whichever way it was triggered.
  const clearLocalSession = () => {
    const uid = get().user?.id;

    if (uid) {
      localStorage.removeItem(`gym_cache:${uid}`);
      // Keep the unfinished workout for this account on this device.
      localStorage.removeItem(`gym_pending_convex:${uid}`);
    }

    get().setUser(null);
    get().setGuest(false);
    localStorage.removeItem(STATE_STORAGE_KEY);
    persist(cloneValue(DEFAULT_STATE), false);
  };

  return {
    appState: (() => {
      const savedState = loadState();
      registerCustom(savedState.customEx);

      return savedState;
    })(),
    user: storedUser(),
    isGuest: localStorage.getItem("gym_guest") === "1",
    isReady: false,
    profileLoaded: (() => {
      try {
        const raw = localStorage.getItem(USER_STORAGE_KEY);
        const user = raw ? parseUser(JSON.parse(raw)) : null;

        return !!user && !!parseStoredState(localStorage.getItem(`gym_cache:${user.id}`));
      } catch {
        return false;
      }
    })(),
    syncStatus: { phase: "loading", pending: 0 },
    async reviewChanges() {
      return (await trainingSync?.conflicts()) ?? [];
    },
    async resolveChanges(conflicts, choice) {
      await trainingSync?.resolve(conflicts, choice);
    },
    saveRecovery() {
      trainingSync?.saveRecovery();
    },

    // Mutate a draft of appState via producer fn, then persist + schedule sync.
    update(mutate, push = true) {
      const nextState = produce(get().appState, (draft) => {
        mutate(draft);
      });

      persist(nextState, push);
    },
    // The active workout never syncs, so logging a set copies and saves only the
    // workout. Everything else, the history above all, is shared by reference.
    updateActive(mutate) {
      const { appState } = get();

      if (!appState.active) {
        return;
      }

      const active = cloneValue(appState.active);
      mutate(active);
      persist({ ...appState, active }, false);
    },
    replaceState(nextState, push = false) {
      persist(cloneValue(nextState), push);
    },

    setGuest(isGuest) {
      if (isGuest) {
        localStorage.setItem("gym_guest", "1");
      } else {
        localStorage.removeItem("gym_guest");
      }

      set({ isGuest });
    },

    setUser(user) {
      if (user) {
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
        localStorage.removeItem("gym_guest");
      } else {
        localStorage.removeItem(USER_STORAGE_KEY);
      }

      const previousUser = get().user?.id;

      if (previousUser && !user) {
        localStorage.removeItem(STATE_STORAGE_KEY);
        set({ appState: cloneValue(DEFAULT_STATE) });
      }

      if (previousUser !== user?.id && user) {
        const saved = parseStoredState(
          `{"active":${localStorage.getItem(`gym_active:${user.id}`) ?? "null"}}`,
        );

        const next = Object.assign(cloneValue(DEFAULT_STATE), saved ?? { active: null });
        set({ appState: next });
      }

      if (syncUser !== user?.id) {
        if (trainingSync) {
          trainingSync.close().catch(console.error);
        }

        trainingSync = undefined;
        syncUser = undefined;
        syncStart = undefined;
      }

      set(user ? { user, isGuest: false } : { user });

      if (previousUser !== user?.id) {
        set({ profileLoaded: false, syncStatus: { phase: "loading", pending: 0 } });
      }
    },

    async transferGuest(state) {
      const uid = get().user?.id;

      if (!uid) {
        throw new Error("Sign in before transferring guest data");
      }

      localStorage.setItem(`gym_guest_transfer:${uid}`, JSON.stringify(state));
      localStorage.setItem(`gym_active:${uid}`, JSON.stringify(state.active));
      await get().pullState();
    },
    async pushState() {
      if (!get().user) {
        return;
      }

      if (get().syncStatus.phase === "offline" || get().syncStatus.phase === "conflict") {
        throw new Error(
          "Your latest changes haven’t synced yet. You’re still signed in; reconnect or review changes and try again.",
        );
      }

      if (!trainingSync) {
        await get().pullState();
      }

      await trainingSync?.flush();
    },
    async pullState() {
      const uid = get().user?.id;

      if (!uid) {
        return;
      }

      if (syncUser === uid && syncStart) {
        await syncStart;
        await trainingSync?.flush();

        return;
      }

      await trainingSync?.close();

      if (get().user?.id !== uid) {
        return;
      }

      syncUser = uid;
      const profileCache = parseStoredState(localStorage.getItem(`gym_cache:${uid}`));
      // An up-to-date copy is never downloaded again, so its exercises register here.
      registerCustom(profileCache?.customEx);

      if (profileCache) {
        set({
          appState: Object.assign(cloneValue(DEFAULT_STATE), profileCache),
          profileLoaded: true,
        });
      }

      const cached = parseStoredState(
        `{"active":${localStorage.getItem(`gym_active:${uid}`) ?? "null"}}`,
      );

      if (cached?.active) {
        set({ appState: Object.assign(cloneValue(get().appState), cached) });
      }

      trainingSync = new TrainingSync(
        uid,
        (remote) => {
          if (get().user?.id !== uid) {
            return;
          }

          const active = get().appState.active;
          const nextState = Object.assign(cloneValue(DEFAULT_STATE), remote, { active });
          localStorage.setItem(`gym_cache:${uid}`, JSON.stringify(remote));
          registerCustom(nextState.customEx);
          set({ appState: nextState, profileLoaded: true });
        },
        () => {},
        (syncStatus) => {
          if (get().user?.id === uid) {
            set({ syncStatus });
          }
        },
      );
      const transfer = parseStoredState(localStorage.getItem(`gym_guest_transfer:${uid}`));

      if (transfer) {
        trainingSync.enqueue({}, Object.assign(cloneValue(DEFAULT_STATE), transfer));
        localStorage.removeItem(`gym_guest_transfer:${uid}`);
      }

      syncStart = trainingSync.start();

      try {
        await syncStart;
      } catch (error) {
        if (syncUser === uid) {
          syncStart = undefined;
        }

        throw error;
      }
    },

    async signOut() {
      await get().pushState();
      await api("/api/logout", { method: "POST", body: "{}" });
      clearLocalSession();
    },

    // "Sign out everywhere": the server bumps this profile's session version, which kills every
    // session it has on any device — this browser included, so the app has to end up exactly
    // where a normal signOut leaves it. Unlike signOut the request is NOT swallowed: if it fails
    // the sessions elsewhere are all still valid, and wiping this device's copy of the data
    // would sign the user out of the one place the bump didn't reach. Caller reports the error.
    async signOutAll() {
      await get().pushState();
      await api("/api/logout/all", { method: "POST", body: "{}" });
      clearLocalSession();
    },

    // Demo build only: drop the seeded example profile back in (Settings → "Reset demo data").
    // Dynamic import so the generator never ships in a self-hosted bundle.
    async resetDemo() {
      const { buildDemoState } = await import("@/features/home/demoSeed.js");
      persist(Object.assign(cloneValue(DEFAULT_STATE), buildDemoState()), false);
    },

    // Boot: ask the server who we are, then pull.
    async boot() {
      if (isBooting || get().isReady) {
        return;
      }

      isBooting = true;

      try {
        // Mobile build: no backend either — restore from the file mirror (the durable copy;
        // localStorage may have been evicted since the last run) and go straight in.
        if (MOBILE) {
          const saved = await nativeLoad();
          const localState = get().appState;

          if (saved && (saved._ts || 0) >= (localState._ts || 0)) {
            persist(Object.assign(cloneValue(DEFAULT_STATE), saved), false);
          } else if (localState._ts || hasData(localState)) {
            void nativeSave(localState).catch(console.error); // first run after an update from a file-less version: seed the mirror
          }

          get().setGuest(true);
          void syncReminder(get().appState).catch(console.error);
          set({ isReady: true });

          return;
        }

        // Demo build (GitHub Pages): no backend at all — seed once, stay in guest mode.
        if (DEMO) {
          if (!localStorage.getItem(DEMO_SEEDED)) {
            localStorage.setItem(DEMO_SEEDED, "1");
            await get().resetDemo();
          }

          get().setGuest(true);
          set({ isReady: true });

          return;
        }

        try {
          const me = await getSession();
          get().setUser(me.user);
          get().setGuest(false);
          await get().pullState();
          // Re-stamp the reminder's timezone on every load — keeps it correct if you're travelling,
          // without needing to revisit Settings.
          const tz = localTZ();

          if (get().appState.reminder?.on && get().appState.reminder.tz !== tz) {
            get().update((s) => {
              s.reminder = { ...s.reminder, tz };
            });
          }
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) {
            get().setUser(null);
            get().setGuest(false); // hosted builds require sign-in
          } else if (get().user) {
            // Construct the durable queue even when token refresh is offline.
            await get()
              .pullState()
              .catch(() => {});
          }
        }

        set({ isReady: true });
      } finally {
        isBooting = false;
      }
    },
  };
});
