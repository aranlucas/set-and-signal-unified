import { test } from "@e2e-dev/web";
import { expect } from "e2e";

// Demo mode exercises on-device persistence only. It does not sync with live Convex.
test("a workout survives reload and offline logging without losing or duplicating sets", async ({
  app,
  browser,
  screen,
}) => {
  // On Wednesday the demo schedules Pull Day, leaving Push Day available to start.
  await browser.clock.install({ time: new Date(2026, 11, 16, 12) });
  await app.open("/#/workout");
  await screen.getByRole("button", /Push Day/).tap();
  await screen.getByRole("button", "Save & start workout").tap();

  const benchSet = (number: number) => {
    const label = `barbell bench press, Sets ${number}`;

    return {
      weight: screen.getByRole("textbox", `${label}, Total weight (kg)`),
      reps: screen.getByRole("textbox", `${label}, Reps`),
      done: screen.getByRole("checkbox", `${label}, Done`),
    };
  };

  const first = benchSet(1);
  await first.weight.fill("55");
  await first.reps.fill("7");
  await first.done.tap();
  await expect(first.done).toBeChecked();

  await browser.reload();
  await expect(first.done).toBeChecked();
  await expect(first.weight).toHaveValue("55");
  await expect(first.reps).toHaveValue("7");

  await browser.setNetwork("offline");
  const second = benchSet(2);
  await second.weight.fill("50");
  await second.reps.fill("9");
  await second.done.tap();
  await expect(second.done).toBeChecked();
  await browser.setNetwork("online");

  await screen.getByRole("button", "Finish", { exact: true }).tap();
  await screen.getByRole("button", "Finish workout", { exact: true }).tap();
  await expect(screen.getByRole("dialog", "Workout complete!")).toBeVisible();

  await browser.goto("/#/history");
  await screen.getByRole("button", /Push Day.*\b2 sets/).tap();
  await expect(screen.getByText("55×7 · 50×9", { exact: true })).toBeVisible();
});
