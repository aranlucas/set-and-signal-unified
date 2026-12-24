Root [AGENTS.md](../../AGENTS.md) conventions apply. Run `pnpm check` here.

- Never create workouts or calendar entries in a real Garmin account for testing: deleted fixtures left broken cards in Garmin Connect. Use the read-only `exchange-live` test for live checks.
- Never repeat an ambiguous Garmin write automatically, or an ambiguous FIT download: its link works once.
- Keep callback URLs, tokens and the push URL out of logs and tool results. Log only fixed event names.
- Missing Garmin data is "not received", never zero. Don't infer rest or sets, or substitute targets for recorded work.
- OAuth and consent belong to the shared Auth service; this Worker only verifies its JWTs with `jose`. Use `@modelcontextprotocol/server` for MCP and `zod` for inputs and Garmin responses.
