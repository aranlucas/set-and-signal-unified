# Security policy

Set & Signal is self-hostable software. Please do not publish credentials,
session material, personal training data, or an exploit in a public issue.

## Reporting

For a suspected vulnerability, contact the maintainer privately through the
GitHub account that owns this repository (`aranlucas`), or open a
[private security advisory](https://github.com/aranlucas/set-and-signal/security/advisories/new)
on the predecessor repository, which shares this code. Include:

- the affected commit, route, or deployment configuration;
- a concise reproduction and impact assessment;
- any proposed mitigation and whether the report is safe to reproduce.

Allow reasonable time for a fix before public disclosure. Rotate any exposed
OAuth, VAPID, session, database, or ZeroRouter credentials immediately.

## Deployment baseline

Use HTTPS for `PUBLIC_URL` and OAuth callbacks, keep `/data` on a private volume,
set a strong invite/admin policy, and never commit `.env` or provider secrets.

### Workout suggestions

Setting `ZEROROUTER_API_KEY` turns on AI workout suggestions, off by default. Each
request sends ZeroRouter the instructions, this instance's address and a digest of
the person's training: today's routine, the last eight workouts with dates and
sets, routine and exercise names they wrote, the last ten body weights and their
goal weight. It does not send their name, email or account ID.

ZeroRouter records full traces: the whole prompt and reply are kept for about 14
days and can be read by whoever has access to the ZeroRouter account. It also
passes the prompt to the model provider it picks. Set & Signal does not ask it to
skip the trace. Leave the key empty when that is not acceptable, and tell the
people using your instance when it is on.
