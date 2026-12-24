# Garmin MCP

The Garmin connector of [Set & Signal](../../README.md), a Cloudflare Worker using the
shared [Auth service](https://auth.aranlucas.workers.dev). Set & Signal users connect in
Android or web settings. To use it from another MCP client, add this remote HTTP
connector with OAuth, then sign in to Auth and link Garmin:

```text
https://garmin-mcp.aranlucas.workers.dev/mcp
```

It creates and schedules workouts, and reads Health and Activity summaries, recovery
values and decoded FIT files. Clients that support MCP Events can subscribe to workout,
sleep, body-composition and Health Snapshot events.

## Limits

- **No historical backfill.** Data arrives after the user authorizes sharing and syncs a
  device. Empty results mean nothing was received, not zero activity.
- Workout changes need the user's approval of details and dates. Do not repeat an
  ambiguous write automatically. Scheduling does not confirm watch delivery.
- Stored records have no automatic expiration. Users can delete them, disconnect Garmin
  or withdraw sharing. Removing only an MCP client does not stop collection.
- Review [privacy and AI processing](https://garmin-mcp.aranlucas.workers.dev/privacy)
  before connecting an assistant.

## Configure

The Worker uses `AUTH_ISSUER`, an `AUTH` binding to the `auth` Worker's `GarminTokens`
export, `USER_DATA`, and the private `GARMIN_PUSH_TOKEN`. Auth needs `GARMIN_CLIENT_ID`,
`GARMIN_CLIENT_SECRET`, `GARMIN_MCP_RESOURCE` and its `GARMIN_BROKER` binding.

In Garmin's API Configuration Tool, enable Health, Activity and Training. Point the push
categories, both common notification endpoints and Activity Files at
`https://garmin-mcp.aranlucas.workers.dev/webhook/garmin/<GARMIN_PUSH_TOKEN>`. Keep that
whole URL private. The tool drops query parameters, so the token must be in the path.

## Develop

```sh
pnpm install
pnpm check
pnpm run deploy
pnpm smoke
```

`pnpm check` uses fake secrets and a local store. The `exchange-live`, `push-live` and
`personal-backfill-live` Vitest projects reach real services and are opt-in; each reads a
private JSON file outside the repository (`GARMIN_E2E_EXCHANGE_FILE`,
`GARMIN_E2E_PUSH_SECRET_FILE`, `GARMIN_BACKFILL_SETTINGS_FILE`). The backfill only
validates unless `GARMIN_BACKFILL_COMMIT=1` is set.

`src/garmin-api` is generated from `docs/garmin-personal-openapi.json`. Run
`pnpm run generate:api` after changing it; CI fails if the output differs.
