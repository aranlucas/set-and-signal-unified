import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import * as DocumentPicker from "expo-document-picker";
import {
  backupTooLargeMessage,
  maxBackupBytes,
  parseBackup,
  serializeBackup,
} from "../domain/backup";
import { type AppState } from "../domain/workout";
import { toCSV } from "../domain/csv";

export async function exportData(
  state: AppState,
  format: "json" | "csv",
  share = false,
): Promise<string | null> {
  let directory: Directory | undefined;

  if (!share) {
    try {
      directory = await Directory.pickDirectoryAsync();
    } catch (error) {
      if (error instanceof Error && /cancel/i.test(error.message)) {
        return null;
      }

      throw error;
    }
  }

  const mimeType = format === "json" ? "application/json" : "text/csv";
  const filename = `fivefold-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.${format}`;

  const { contents, warning } =
    format === "json" ? serializeBackup(state) : { contents: toCSV(state), warning: null };

  if (directory) {
    await directory.createFile(filename, mimeType).write(contents);

    const message = format === "json" ? "Backup saved." : "CSV saved.";

    return warning ? `${message} ${warning}` : message;
  }

  const file = new File(Paths.cache, filename);
  file.create({ overwrite: true });
  await file.write(contents);

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Sharing isn't available.");
  }

  await Sharing.shareAsync(file.uri, {
    mimeType,
    dialogTitle: "Save your Fivefold data",
  });

  return warning;
}

export async function importData(): Promise<AppState | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: "*/*",
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (result.canceled) {
    return null;
  }

  const asset = result.assets[0];
  const file = new File(asset.uri);

  if ((asset.size ?? 0) > maxBackupBytes || file.size > maxBackupBytes) {
    throw new Error(backupTooLargeMessage);
  }

  return parseBackup(await file.text());
}

export async function shareTrainingFile(contents: string, name: string): Promise<void> {
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  await file.write(contents);

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Sharing is not available");
  }

  await Sharing.shareAsync(file.uri, {
    mimeType: "application/json",
    dialogTitle: "Save Set & Signal training",
  });
}
