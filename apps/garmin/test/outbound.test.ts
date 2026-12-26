// Requests through the Workers runtime's own fetch. A stubbed fetch accepts options that the
// runtime rejects, so the other suites cannot show that these requests are ever sent.
import { expect, it } from "vitest";
import { fetchActivityFile } from "../src/activity/files";
import { postWebhook, verifyCallback } from "../src/events/webhook";
import { recordedFitFixture } from "./support";

const secret = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;

const callback = "https://callback.example.com/events";

const redirecting = "https://callback.example.com/redirect";

function download(token: string) {
  const query = new URLSearchParams({
    id: Buffer.from(recordedFitFixture()).toString("base64"),
    token,
  });

  return fetchActivityFile(
    `https://apis.garmin.com/wellness-api/rest/activityFile?${query.toString()}`,
    "private-access",
    AbortSignal.timeout(5000),
    fetch,
  );
}

it("verifies and delivers an event callback", async () => {
  await expect(verifyCallback(callback, "sub-1", secret)).resolves.toBeUndefined();
  expect((await postWebhook(callback, "evt-1", "sub-1", [secret], "{}")).status).toBe(200);
});

it("does not follow a redirecting event callback", async () => {
  await expect(verifyCallback(redirecting, "sub-1", secret)).rejects.toMatchObject({
    code: -32015,
    data: { reason: "http_4xx" },
  });
  const response = await postWebhook(redirecting, "evt-1", "sub-1", [secret], "{}");
  expect(response.status).toBe(307);
  expect(response.ok).toBe(false);
});

it("downloads an activity file", async () => {
  expect(await download("ok")).toMatchObject({ source: "Garmin Activity API FIT file" });
});

it("does not follow a redirecting activity file with the Garmin token", async () => {
  await expect(download("redirect")).rejects.toThrow("Garmin activity file is unavailable.");
});
