import { afterEach, expect, it, vi } from "vitest";
import * as AuthSession from "expo-auth-session";
import Constants from "expo-constants";
import { signIn } from "../src/data/cloud";

afterEach(() => vi.restoreAllMocks());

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
