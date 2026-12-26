// The other end of the requests that leave the Worker: event receivers and Garmin's file download.
// It lists what arrived at /outside/requests. These are real requests, because workerd and
// a stubbed fetch disagree about redirects.
import type { IncomingMessage, ServerResponse } from "node:http";
import { text } from "node:stream/consumers";
import type { Plugin } from "vite";
import { z } from "zod";
import { recordedFitFixture } from "../support.ts";

const callback = z.object({ challenge: z.string().optional() }).loose();

type Received = { path: string; signed: boolean; body: z.infer<typeof callback> | null };

const requests: Received[] = [];

async function answer(request: IncomingMessage): Promise<Response> {
  const url = new URL(request.url ?? "/", "http://outside");

  if (url.pathname === "/requests") {
    return Response.json(requests);
  }

  const body = request.method === "POST" ? callback.parse(JSON.parse(await text(request))) : null;
  requests.push({
    path: url.pathname,
    signed: Boolean(request.headers["webhook-signature"]),
    body,
  });

  const moved = new Response(null, { status: 307, headers: { Location: "/outside/moved" } });

  switch (url.pathname) {
    // "moves-later" passes verification, then redirects every event.
    case "/receiver/ok":
      return Response.json({ challenge: body?.challenge });
    case "/receiver/moves-later":
      return body?.challenge ? Response.json({ challenge: body.challenge }) : moved;
    case "/receiver/redirect":
      return moved;
    case "/file":
      return url.searchParams.get("token") === "redirect"
        ? moved
        : new Response(recordedFitFixture(3));
    // Following a redirect would be accepted, and would show in /outside/requests.
    case "/moved":
      return body
        ? Response.json({ challenge: body.challenge })
        : new Response(recordedFitFixture(3));
    default:
      return new Response(null, { status: 404 });
  }
}

async function respond(request: IncomingMessage, response: ServerResponse) {
  try {
    const result = await answer(request);
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(new Uint8Array(await result.arrayBuffer()));
  } catch {
    response.writeHead(400).end();
  }
}

export function outside(): Plugin {
  return {
    name: "verify-outside",
    configureServer(server) {
      server.middlewares.use("/outside", (request, response) => {
        respond(request, response).catch(() => response.destroy());
      });
    },
  };
}
