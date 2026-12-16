-- SQLite CLI parameters @sub and @uid must identify a verified pair.
PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;
CREATE UNIQUE INDEX IF NOT EXISTS shared_user ON oidc_identities(user_id) WHERE provider='shared';
INSERT INTO oidc_identities(provider, subject, user_id, created)
VALUES ('shared', nullif(trim(@sub), ''), nullif(trim(@uid), ''), datetime('now'))
ON CONFLICT(provider, subject) DO UPDATE SET
  user_id = CASE WHEN user_id = excluded.user_id THEN user_id ELSE NULL END;
SELECT subject, user_id FROM oidc_identities WHERE provider='shared' AND subject=@sub;
-- To apply a verified pair, change only the final statement in a local copy.
ROLLBACK;
