// The real Worker with its two external services stubbed: Garmin's API and Auth's token broker.
// Event callbacks and file downloads leave for real, to outside.ts.
import { env, WorkerEntrypoint } from "cloudflare:workers";
import { z } from "zod";
import worker from "../../src/index";

export { GarminUserData } from "../../src/index";

export default worker;

const realFetch = globalThis.fetch;

const { VERIFY_OUTSIDE } = z.object({ VERIFY_OUTSIDE: z.url() }).parse(env);

async function garminApi(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);

  if (pathname.endsWith("/user/permissions")) {
    return Response.json({ permissions: ["HEALTH_EXPORT", "ACTIVITY_EXPORT", "WORKOUT_IMPORT"] });
  }

  const ids = new Map<string, object>([
    ["/workoutportal/workout/v2", { ownerId: 52, workoutId: 871 }],
    ["/training-api/schedule/", { scheduleId: 472 }],
  ]).get(pathname);

  if (request.method !== "POST" || !ids) {
    return Response.json({ error: `verify stub: no fixture for ${pathname}` }, { status: 502 });
  }

  const body = await request.json<object>();
  // oxlint-disable-next-line no-console -- The skill reads these lines: what was sent, and how often.
  console.warn(`GARMIN WRITE ${pathname} ${JSON.stringify(body)}`);

  return Response.json({ ...body, ...ids });
}

function outsideUrl(url: URL) {
  if (url.hostname === "receiver.example.com") {
    return `${VERIFY_OUTSIDE}/receiver${url.pathname}`;
  }

  return url.pathname === "/wellness-api/rest/activityFile"
    ? `${VERIFY_OUTSIDE}/file${url.search}`
    : null;
}

globalThis.fetch = (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const leaves = outsideUrl(url);

  if (leaves) {
    return realFetch(new Request(leaves, request));
  }

  return url.hostname === "127.0.0.1" ? realFetch(request) : garminApi(request);
};

export class GarminTokens extends WorkerEntrypoint {
  accessToken(subject: string) {
    return { accessToken: "fixture", expiresAt: Date.now() + 3_600_000, garminUserId: subject };
  }
}
