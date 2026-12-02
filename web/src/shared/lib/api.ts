import * as validation from "valibot";
// Backend + WebAuthn helpers.
//
// The backend speaks the WebAuthn JSON format. SimpleWebAuthn owns the
// browser-specific base64url/buffer conversion and credential serialization so
// this boundary stays small and follows the maintained library contract.
import {
  authResponse,
  jsonValue,
  configResponse,
  loginOptionsResponse,
  parsePayload,
  payloadMessage,
  pushKeyResponse,
  registrationOptionsResponse,
  sessionResponse,
} from "@/shared/lib/schemas.js";
import type { JsonValue, PayloadSchema } from "@/shared/lib/schemas.js";
import type { User } from "@/shared/lib/types.js";

export const IS_APPLE = /iPhone|iPad|iPod|Macintosh/u.test(navigator.userAgent);

export const IS_ANDROID = /Android/u.test(navigator.userAgent);

export const BIO = IS_APPLE
  ? "Face ID / Touch ID"
  : IS_ANDROID
    ? "fingerprint or face unlock"
    : "your fingerprint, face or PIN";

export const webauthnOK = () =>
  globalThis.PublicKeyCredential !== undefined &&
  validation.is(validation.function(), globalThis.PublicKeyCredential);

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function api(path: string, opts?: RequestInit): Promise<JsonValue> {
  const response = await fetch(
    path,
    Object.assign({ headers: { "Content-Type": "application/json" } }, opts),
  );

  if (!response.ok) {
    const errorPayload: unknown = await response.json().catch(() => ({}));
    const message = payloadMessage(errorPayload) ?? `HTTP ${response.status}`;
    throw new ApiError(message, response.status);
  }

  return validation.parse(jsonValue, await response.json().catch(() => ({})));
}

export async function apiParsed<T>(
  path: string,
  schema: PayloadSchema<T>,
  opts?: RequestInit,
): Promise<T> {
  return parsePayload(schema, await api(path, opts));
}

export async function passkeyRegister(name: string, code: string): Promise<User> {
  const [{ cid, options }, { startRegistration }] = await Promise.all([
    apiParsed("/api/register/options", registrationOptionsResponse, {
      method: "POST",
      body: JSON.stringify({ name, code: code || "" }),
    }),
    import("@simplewebauthn/browser"),
  ]);

  const credential = await startRegistration({
    optionsJSON: options.publicKey,
  });

  const res = await apiParsed("/api/register/verify", authResponse, {
    method: "POST",
    body: JSON.stringify({ cid, credential }),
  });

  return res.user;
}

export async function passkeyLogin(): Promise<User> {
  const [{ cid, options }, { startAuthentication }] = await Promise.all([
    apiParsed("/api/login/options", loginOptionsResponse, {
      method: "POST",
      body: "{}",
    }),
    import("@simplewebauthn/browser"),
  ]);

  const credential = await startAuthentication({
    optionsJSON: options.publicKey,
  });

  const res = await apiParsed("/api/login/verify", authResponse, {
    method: "POST",
    body: JSON.stringify({ cid, credential }),
  });

  return res.user;
}

export const getConfig = () => apiParsed("/api/config", configResponse);

export const getSession = () => apiParsed("/api/me", sessionResponse);

export const getPushKey = () => apiParsed("/api/push/public-key", pushKeyResponse);
