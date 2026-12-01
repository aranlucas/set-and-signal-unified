package store

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

func TestWALWriterCommitsWhileReaderKeepsSnapshot(t *testing.T) {
	st := openTest(t)
	if err := st.CreateUser(User{ID: "u1", Name: "before"}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	reader, err := st.DB.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = reader.Close() }()
	// Explicit deferred transaction: BeginTx uses the store's IMMEDIATE write lock.
	if _, err := reader.ExecContext(ctx, "BEGIN"); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = reader.ExecContext(context.Background(), "ROLLBACK") }()
	readName := func() string {
		t.Helper()
		var name string
		if err := reader.QueryRowContext(ctx, "SELECT name FROM users WHERE id = 'u1'").Scan(&name); err != nil {
			t.Fatal(err)
		}
		return name
	}
	if got := readName(); got != "before" {
		t.Fatalf("initial name = %q", got)
	}
	if _, err := st.DB.ExecContext(ctx, "UPDATE users SET name = 'after' WHERE id = 'u1'"); err != nil {
		t.Fatalf("writer blocked by reader: %v", err)
	}
	if got := readName(); got != "before" {
		t.Fatalf("reader snapshot changed: %q", got)
	}
	user, err := st.UserByID("u1")
	if err != nil || user == nil || user.Name != "after" {
		t.Fatalf("committed update missing: %+v, %v", user, err)
	}
}

func openTest(t *testing.T) *Store {
	t.Helper()
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = st.DB.Close() })
	return st
}

func TestOpenCreatesMaintenanceIndexes(t *testing.T) {
	st := openTest(t)

	want := []string{"push_subs_user_id", "challenges_exp", "oauth_codes_exp", "oauth_refresh_exp"}
	for _, index := range want {
		var name string
		if err := st.DB.QueryRow(
			`SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?`, index,
		).Scan(&name); err != nil {
			t.Errorf("index %q not found: %v", index, err)
		}
	}
}

func TestSecondOpenIsNoOp(t *testing.T) {
	dir := t.TempDir()
	st1, err := Open(dir)
	if err != nil {
		t.Fatalf("first Open: %v", err)
	}
	defer func() { _ = st1.DB.Close() }()
	if _, err := st1.DB.Exec(`INSERT INTO users (id, name, created) VALUES ('u1', 'alice', '2026-01-01')`); err != nil {
		t.Fatalf("seed user: %v", err)
	}

	st2, err := Open(dir)
	if err != nil {
		t.Fatalf("second Open: %v", err)
	}
	defer func() { _ = st2.DB.Close() }()

	var name string
	if err := st2.DB.QueryRow(`SELECT name FROM users WHERE id='u1'`).Scan(&name); err != nil || name != "alice" {
		t.Fatalf("data lost across reopen: name=%q err=%v", name, err)
	}
}

func TestForeignKeysEnforced(t *testing.T) {
	st := openTest(t)

	if _, err := st.DB.Exec(
		`INSERT INTO credentials (id, user_id, public_key) VALUES ('c1', 'missing-user', 'pk')`,
	); err == nil {
		t.Fatal("inserting credential for unknown user should fail with foreign_keys=ON")
	}

	if _, err := st.DB.Exec(`INSERT INTO users (id, name, created) VALUES ('u1', 'alice', '2026-01-01')`); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	if _, err := st.DB.Exec(
		`INSERT INTO credentials (id, user_id, public_key) VALUES ('c1', 'u1', 'pk')`,
	); err != nil {
		t.Fatalf("valid insert rejected: %v", err)
	}
}

func TestOpenCreatesDataDir(t *testing.T) {
	dir := t.TempDir()
	nested := filepath.Join(dir, "a", "b")
	st, err := Open(nested)
	if err != nil {
		t.Fatalf("Open nested dir: %v", err)
	}
	defer func() { _ = st.DB.Close() }()
	var n int
	if err := st.DB.QueryRow(`SELECT count(*) FROM users`).Scan(&n); err != nil {
		t.Fatalf("query after nested Open: %v", err)
	}
}
