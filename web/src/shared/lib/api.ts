import * as validation from "valibot";
import {
  jsonValue,
  configResponse,
  parsePayload,
  payloadMessage,
  pushKeyResponse,
  sessionResponse,
} from "@/shared/lib/schemas.js";
import type { JsonValue, PayloadSchema } from "@/shared/lib/schemas.js";

export const IS_APPLE = /iPhone|iPad|iPod|Macintosh/u.test(navigator.userAgent);

export const IS_ANDROID = /Android/u.test(navigator.userAgent);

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

export const getConfig = () => apiParsed("/api/config", configResponse);

export const getSession = () => apiParsed("/api/me", sessionResponse);

export const getPushKey = () => apiParsed("/api/push/public-key", pushKeyResponse);
