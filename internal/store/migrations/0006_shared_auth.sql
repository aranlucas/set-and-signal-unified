-- +goose Up
DROP TABLE IF EXISTS oauth_refresh;
DROP TABLE IF EXISTS oauth_codes;
DROP TABLE IF EXISTS oauth_clients;
CREATE UNIQUE INDEX IF NOT EXISTS shared_user ON oidc_identities(user_id) WHERE provider='shared';
UPDATE users SET sv=coalesce(sv,0)+1;
