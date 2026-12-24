import { queryOptions } from "@tanstack/react-query";
import * as v from "valibot";
import { apiParsed } from "@/shared/lib/api";
import type { IsoDate } from "@/shared/lib/types";

const statusSchema = v.object({ configured: v.boolean(), connected: v.boolean() });

const received = v.nullable(v.number());

export const recoverySchema = v.object({
  availability: v.picklist(["available", "not_received", "permission_denied"]),
  days: v.array(
    v.object({
      date: v.string(),
      sleepSeconds: received,
      hrvMs: received,
      restingHeartRate: received,
    }),
  ),
});

export type RecoveryRange = v.InferOutput<typeof recoverySchema>;

export type RecoveryDay = RecoveryRange["days"][number];

// Every key starts with ["garmin", userId]: disconnecting drops them together, and one
// account's cached values are never read under another.
export const garminStatusQuery = (userId: string) =>
  queryOptions({
    queryKey: ["garmin", userId, "status"],
    queryFn: () => apiParsed("/api/garmin/status", statusSchema),
  });

export const garminRecoveryQuery = (userId: string, start: IsoDate, end: IsoDate) =>
  queryOptions({
    queryKey: ["garmin", userId, "recovery", start, end],
    queryFn: () =>
      apiParsed(
        `/api/garmin/recovery?${new URLSearchParams({ start, end }).toString()}`,
        recoverySchema,
      ),
    staleTime: 5 * 60_000,
  });
