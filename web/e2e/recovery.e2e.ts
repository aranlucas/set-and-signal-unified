import { test } from "@e2e-dev/web";
import { expect } from "e2e";

// The offline demo draws labelled example values through the same view a connected account uses.
test("reads one day's training and recovery together and keeps gaps visible", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/#/stats");
  await screen.getByRole("button", { name: /Recovery timeline/u }).click();
  await expect(
    screen.getByText("Example data. The demo has no Garmin connection.", { exact: true }),
  ).toBeVisible();

  const saved = await browser.evaluate(() => localStorage.getItem("gym_state_v1"));

  const days = browser.locator('[role="group"][aria-label="Choose a day"] button');
  await expect(days).toHaveCount(28);

  // A trained day with a full set of values: its workout and its numbers are on screen at once.
  const trained = browser.locator(
    '[aria-label="Choose a day"] [aria-label*=" kg · "]:not([aria-label*="Not received"])',
  );

  await trained.first().click();
  await expect(trained.first()).toHaveAttribute("aria-pressed", "true");
  await expect(screen.getByText("No workout logged", { exact: true })).toHaveCount(0);

  // A night with nothing received says so instead of reading as zero.
  await browser
    .locator('[aria-label*="Sleep: Not received"][aria-label*="Overnight HRV: Not received"]')
    .first()
    .click();
  await expect(screen.getByText("Not received", { exact: true }).first()).toBeVisible();

  // Looking never writes to the training log.
  expect(await browser.evaluate(() => localStorage.getItem("gym_state_v1"))).toBe(saved);
});
