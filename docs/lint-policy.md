# Lint policy

Oxforge (`@aranlucas/oxforge`) owns the shared rules and their tests; this
repository has no local lint-rule implementations.

`pnpm --dir web lint` runs type-aware Oxlint over `src` and `test` with zero
warnings allowed, then `lint:policy` (`web/oxlint.policy.config.ts`) over all web,
Convex and build JavaScript and TypeScript, so Convex functions and build scripts
get the shared policy without frontend-only rules. Vendored agent skills are
excluded; application source and tests are not.

## Documented boundary exceptions

Per-line exceptions keep established contracts where changing a type or adding
a schema wrapper only to satisfy syntax would be misleading. Consumers still
validate domain fields.

- `parsePayload`, `payloadMessage`, `parseUser`: arbitrary server/account input
  immediately passes through its Valibot schema; existing normalized error text
  remains part of the contract.
- `parseCSV`, `parseWhen`, `parseWorkoutCSV`, `parseBodyweight`, `parseImport`:
  public import boundaries preserve accepted raw inputs and coercion, followed by
  their existing CSV/XML/date/domain checks. Internal cell helpers now use their
  actual string-cell contracts.
- `estimate1RM` load/repetition inputs and `clampToolNumber`: editable inputs are
  numerically coerced, checked for finite/range/cap constraints, and rejected or
  clamped before calculation. Normalizer exports use native schema parsers.
- The weight Slider callback validates the library's untyped scalar/array input
  before selecting a number. The Convex snapshot callback validates state before
  admitting it.
- `packages/training/src/state.ts`: heterogeneous forward-compatible persisted fields remain
  unknown through splitting/reassembly. The canonical serializer retains its
  object discrimination to avoid cloning values or changing property/getter
  evaluation and canonical conflict bytes. Collection IDs and mutation payloads
  are separately validated. Regression tests cover unknown fields, nested record
  metadata, prototype-named keys, omission versus null, stable key ordering,
  preserved collection order, and duplicate/invalid IDs.

## Test seams

Tests do not replace modules. Convex tests inject a disabled real client and spy
only on instance operations. UI tests use real translation and router providers.
Browser globals use Vitest's scoped stubs and are restored. The web Vitest config
selects `test/**/*.test.*`.
