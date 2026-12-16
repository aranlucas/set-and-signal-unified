import { z } from "zod";
import { afterEach, expect, it, vi } from "vitest";
import * as SecureStore from "expo-secure-store";
import { restoreCloudSession, signOut, cloudSnapshot } from "../src/data/cloud";

afterEach(() => vi.restoreAllMocks());

it("cannot restore a signed-out account when its credential read completes late", async () => {
  const pending = Promise.withResolvers<string | null>();
  vi.spyOn(SecureStore, "getItemAsync").mockImplementation(() => pending.promise);
  const requests = vi.spyOn(globalThis, "fetch");
  const restoring = restoreCloudSession();
  await signOut();
  pending.resolve(
    JSON.stringify({
      base: "https://product.example",
      user: { id: "old-owner", name: "Old owner" },
      clientId: "native",
      accessToken: "fixture",
      issuedAt: Date.now() / 1000,
      expiresIn: 3600,
    }),
  );
  await restoring;
  expect(cloudSnapshot().user).toBeNull();
  expect(cloudSnapshot().phase).toBe("disconnected");
  expect(requests).not.toHaveBeenCalled();
});

it("refreshes at shared Auth with the selected resource before contacting the API", async () => {
  vi.spyOn(SecureStore, "getItemAsync").mockResolvedValue(
    JSON.stringify({
      base: "https://product.example",
      user: { id: "local", name: "Fixture" },
      clientId: "native",
      accessToken: "expired",
      refreshToken: "refresh",
      issuedAt: 1,
      expiresIn: 900,
    }),
  );
  vi.spyOn(SecureStore, "setItemAsync").mockResolvedValue();

  const requests = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ access_token: "new", expires_in: 900 }))
    .mockResolvedValue(new Response(null, { status: 401 }));

  await restoreCloudSession();

  const [url, options] = requests.mock.calls[0] ?? [];
  expect(z.instanceof(URL).parse(url).href).toBe(
    "https://auth.aranlucas.workers.dev/api/auth/oauth2/token",
  );
  expect(Object.fromEntries(new URLSearchParams(z.string().parse(options?.body)))).toEqual({
    grant_type: "refresh_token",
    client_id: "native",
    refresh_token: "refresh",
    resource: "https://product.example/mcp",
  });
  expect(new Headers(requests.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe("Bearer new");
  await signOut();
});
