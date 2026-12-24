// The real Worker with its two external services stubbed: Garmin's API and Auth's token broker.
import { WorkerEntrypoint } from "cloudflare:workers";
import worker from "../../src/index";

export { GarminUserData } from "../../src/index";

export default worker;

const realFetch = globalThis.fetch;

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

  // oxlint-disable-next-line no-console -- The skill counts these lines to prove a write was sent once.
  console.warn(`GARMIN WRITE ${pathname}`);

  return Response.json({ ...(await request.json<object>()), ...ids });
}

globalThis.fetch = (input, init) => {
  const request = new Request(input, init);

  return new URL(request.url).hostname === "127.0.0.1" ? realFetch(request) : garminApi(request);
};

export class GarminTokens extends WorkerEntrypoint {
  accessToken(subject: string) {
    return { accessToken: "fixture", expiresAt: Date.now() + 3_600_000, garminUserId: subject };
  }
}
