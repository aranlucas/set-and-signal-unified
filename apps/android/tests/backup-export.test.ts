import { afterEach, expect, it, vi } from "vitest";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { exportData, importData } from "../src/data/exports";
import { parseBackup } from "../src/domain/backup";
import { finishSession, initialState, logSet, startSession } from "../src/domain/workout";
import { fileContents, fileMimeTypes } from "./adapters/file-system-state";
import { requireValue } from "./support/require-value";

afterEach(() => {
  vi.restoreAllMocks();
  fileContents.clear();
  fileMimeTypes.clear();
});

function history(count: number, notes: string) {
  const started = startSession(initialState("kg"), 1000);
  const state = finishSession(logSet(started, "squat", 0, 5, 1500), 2000);
  state.history = Array.from({ length: count }, (_, index) => ({
    ...state.history[0],
    id: `session-${index}`,
    notes,
  }));

  return state;
}

function exportedFile() {
  expect(fileContents.size).toBe(1);

  return requireValue(fileContents.entries().next().value);
}

it("saves ordinary backups as readable JSON and restores them without a picker size", async () => {
  const state = history(2, "Café ☕");
  vi.spyOn(Directory, "pickDirectoryAsync").mockResolvedValue(new Directory("documents"));

  expect(await exportData(state, "json")).toBe("Backup saved.");
  const [uri, saved] = exportedFile();
  expect(uri).toMatch(/^documents\/.+\.json$/);
  expect(fileMimeTypes.get(uri)).toBe("application/json");
  expect(saved).toBe(JSON.stringify(state, null, 2));

  vi.spyOn(DocumentPicker, "getDocumentAsync").mockResolvedValue({
    canceled: false,
    assets: [{ uri, name: "backup.json", lastModified: 0 }],
  });
  expect(await importData()).toEqual(state);
});

it("shares a restorable log when indentation alone would exceed 20 MB in UTF-8", async () => {
  const state = history(10000, "🏋".repeat(325));
  const share = vi.spyOn(Sharing, "shareAsync");
  expect(Buffer.byteLength(JSON.stringify(state, null, 2))).toBeGreaterThan(20_000_000);
  expect(Buffer.byteLength(JSON.stringify(state))).toBeLessThan(20_000_000);

  expect(await exportData(state, "json", true)).toBeNull();
  const [uri, saved] = exportedFile();
  expect(share).toHaveBeenCalledWith(
    uri,
    expect.objectContaining({ mimeType: "application/json" }),
  );
  expect(Buffer.byteLength(saved)).toBeLessThanOrEqual(20_000_000);
  expect(parseBackup(saved)).toEqual(state);
});

it("keeps indentation at exactly 20 MB and 20,000 workouts", async () => {
  const state = history(20000, "");
  const available = 20_000_000 - Buffer.byteLength(JSON.stringify(state, null, 2));
  const perWorkout = Math.floor(available / state.history.length);

  for (const [index, workout] of state.history.entries()) {
    workout.notes = "a".repeat(perWorkout + (index < available % state.history.length ? 1 : 0));
  }

  expect(await exportData(state, "json", true)).toBeNull();
  const [, saved] = exportedFile();
  expect(Buffer.byteLength(saved)).toBe(20_000_000);
  expect(saved).toBe(JSON.stringify(state, null, 2));
});

it("keeps every workout and warns when the file exceeds the restore count", async () => {
  const state = history(20001, "");
  const notice = await exportData(state, "json", true);
  expect(notice).toMatch(/can't be restored/);
  expect(notice).toMatch(/20,000 workouts/);
  const [, saved] = exportedFile();
  expect(saved).toBe(JSON.stringify(state, null, 2));
});

it("warns about an archive that still exceeds 20 MB without indentation", async () => {
  const state = history(4000, "界".repeat(2000));
  const notice = await exportData(state, "json", true);
  expect(notice).toMatch(/can't be restored/);
  expect(notice).toMatch(/20 MB/);
  const [, saved] = exportedFile();
  expect(saved).toBe(JSON.stringify(state));
});

it("saves the full archive and reports both restore limits when both are exceeded", async () => {
  const state = history(20001, "a".repeat(750));
  vi.spyOn(Directory, "pickDirectoryAsync").mockResolvedValue(new Directory("documents"));

  const notice = await exportData(state, "json");
  expect(notice).toMatch(/^Backup saved\..*can't be restored/);
  expect(notice).toContain("20 MB");
  expect(notice).toContain("20,000 workouts");
  const [, saved] = exportedFile();
  expect(saved).toBe(JSON.stringify(state));
});

it("does not write a file or announce success when the folder picker is canceled", async () => {
  vi.spyOn(Directory, "pickDirectoryAsync").mockRejectedValue(new Error("Canceled"));
  expect(await exportData(history(1, ""), "json")).toBeNull();
  expect(fileContents.size).toBe(0);
});

it("saves CSV as a workout log without backup notices", async () => {
  vi.spyOn(Directory, "pickDirectoryAsync").mockResolvedValue(new Directory("documents"));
  expect(await exportData(history(1, "first set"), "csv")).toBe("CSV saved.");
  const [uri, saved] = exportedFile();
  expect(fileMimeTypes.get(uri)).toBe("text/csv");
  expect(saved).toMatch(/^"Date","Workout","Exercise"/);
  expect(saved).toContain('"first set"');
});

it.each([
  { source: "picker", size: 20_000_001, contents: "" },
  { source: "cache", size: undefined, contents: "界".repeat(6_666_667) },
])(
  "rejects oversized files reported by the $source before reading them",
  async ({ size, contents }) => {
    const uri = "cache/large.json";
    fileContents.set(uri, contents);
    vi.spyOn(DocumentPicker, "getDocumentAsync").mockResolvedValue({
      canceled: false,
      assets: [{ uri, name: "large.json", lastModified: 0, size }],
    });
    const read = vi.spyOn(File.prototype, "text");

    await expect(importData()).rejects.toThrow("too large");
    expect(read).not.toHaveBeenCalled();
  },
);

it("enforces the UTF-8 limit even when both reported sizes are too small", async () => {
  const uri = "cache/underreported.json";
  fileContents.set(uri, JSON.stringify(history(4000, "界".repeat(2000))));
  vi.spyOn(DocumentPicker, "getDocumentAsync").mockResolvedValue({
    canceled: false,
    assets: [{ uri, name: "underreported.json", lastModified: 0, size: 1 }],
  });
  vi.spyOn(File.prototype, "size", "get").mockReturnValue(0);

  await expect(importData()).rejects.toThrow("too large");
});
