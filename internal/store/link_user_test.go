package store

import (
	"os"
	"strings"
	"testing"
)

func TestLinkUser(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.DB.Close() }()
	if err := st.CreateUser(User{ID: "local", Name: "fixture"}); err != nil {
		t.Fatal(err)
	}
	script, err := os.ReadFile("../../docs/link-user.sql")
	if err != nil {
		t.Fatal(err)
	}
	sql := strings.NewReplacer("@uid", "'local'", "@sub", "'subject'").Replace(string(script))
	apply := strings.Replace(sql, "ROLLBACK;", "COMMIT;", 1)
	for i, query := range []string{sql, apply, apply} {
		if _, err := st.DB.Exec(query); err != nil {
			t.Fatal(err)
		}
		var count int
		if err := st.DB.QueryRow("SELECT count(*) FROM oidc_identities WHERE provider='shared' AND user_id='local' AND subject='subject'").Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != min(i, 1) {
			t.Fatalf("step %d: unexpected mapping count %d", i, count)
		}
	}
}
