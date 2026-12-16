import { z } from "zod";
import { afterEach, expect, it, vi } from "vitest";
import * as AuthSession from "expo-auth-session";
import Constants from "expo-constants";
import { signIn } from "../src/data/cloud";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each(["fivefold", "setandsignalqa"])("uses the registered %s OAuth callback", async (scheme) => {
  const redirect = vi.spyOn(AuthSession, "makeRedirectUri").mockImplementation(() => {
    throw new Error("stop before opening the browser");
  });

  if (!Constants.expoConfig) {
    throw new Error("Missing Expo config");
  }

  Constants.expoConfig.scheme = scheme;
  await expect(signIn("https://product.example")).rejects.toThrow("stop before opening");
  expect(redirect).toHaveBeenLastCalledWith({ scheme, path: "auth/oauth" });
});

it("requests offline API access and refreshes without an ID token", async () => {
  vi.stubEnv("EXPO_PUBLIC_SHARED_AUTH_CLIENT_ID", "native");

  const authorize = vi.spyOn(AuthSession.AuthRequest.prototype, "makeAuthUrlAsync");

  const requests = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ access_token: "initial", refresh_token: "offline", expires_in: 30 }),
    )
    .mockResolvedValueOnce(Response.json({ user: { id: "local", name: "Test" } }))
    .mockResolvedValueOnce(Response.json({ access_token: "renewed", expires_in: 900 }))
    .mockResolvedValue(Response.json({ error: "stop before Convex" }, { status: 403 }));

  await expect(signIn("https://product.example")).rejects.toThrow("stop before Convex");
  expect(authorize.mock.instances[0]).toMatchObject({
    config: {
      scopes: ["workset", "offline_access"],
      usePKCE: true,
      extraParams: { resource: "https://product.example/mcp" },
    },
  });
  expect(requests.mock.calls[1]).toMatchObject([
    "https://product.example/api/native/me",
    { headers: { Authorization: "Bearer initial" } },
  ]);
  expect(
    Object.fromEntries(new URLSearchParams(z.string().parse(requests.mock.calls[2]?.[1]?.body))),
  ).toEqual({
    grant_type: "refresh_token",
    client_id: "native",
    refresh_token: "offline",
    resource: "https://product.example/mcp",
  });
  expect(new Headers(requests.mock.calls[3]?.[1]?.headers).get("Authorization")).toBe(
    "Bearer renewed",
  );
});
