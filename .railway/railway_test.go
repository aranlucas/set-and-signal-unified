package main

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// The Railway CLI evaluates Railway().Graph() as JSON. Pin the service build
// block so the app keeps its Railpack build and its deploy skip rules. Railway
// applies negated watch patterns only after a preceding include, and gitignore
// matching prunes a matched parent directory. "**" must stay first, and .github
// must be un-matched and its contents re-included before the nested exclusions.
func TestServiceBuildConfig(t *testing.T) {
	want := map[string]any{
		"builder":          "RAILPACK",
		"buildEnvironment": "V3",
		"watchPatterns": []any{
			"**",
			"!/.github/",
			"/.github/**",
			"!/.github/workflows/",
			"!/.github/workflows/**",
			"!/.github/dependabot.yml",
			"!/.github/dependabot.yaml",
		},
	}
	if got := serviceBuild(t); !reflect.DeepEqual(got, want) {
		t.Fatalf("build = %#v, want %#v", got, want)
	}
}

// Railway watch patterns follow gitignore semantics: a changed path that
// matches triggers a deploy. Check the declared patterns with Git's own matcher
// so a reordering or a pruned parent directory cannot silently skip deploys.
func TestWatchPatternsDeployDecisions(t *testing.T) {
	gitBin, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git not available")
	}
	var patterns []string
	for _, p := range serviceBuild(t)["watchPatterns"].([]any) {
		patterns = append(patterns, p.(string))
	}
	dir := t.TempDir()
	if out, err := exec.Command(gitBin, "-C", dir, "init", "-q").CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, out)
	}
	if err := os.WriteFile(filepath.Join(dir, ".gitignore"), []byte(strings.Join(patterns, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	for path, deploy := range map[string]bool{
		"web/src/main.tsx":             true,
		"pnpm-lock.yaml":               true,
		"README.md":                    true,
		".railway/railway.go":          true,
		".github/release.yml":          true,
		".github/actions/a/action.yml": true,
		".github/workflows/ci.yml":     false,
		".github/workflows/sub/x.yml":  false,
		".github/dependabot.yml":       false,
		".github/dependabot.yaml":      false,
	} {
		// check-ignore exits 0 when the path matches, 1 when it does not.
		err := exec.Command(gitBin, "-C", dir, "check-ignore", "-q", "--no-index", path).Run()
		var exitErr *exec.ExitError
		if err != nil && !errors.As(err, &exitErr) {
			t.Fatalf("git check-ignore %s: %v", path, err)
		}
		if got := err == nil; got != deploy {
			t.Errorf("%s: deploy = %v, want %v", path, got, deploy)
		}
	}
}

// serviceBuild returns the app service's build block from the JSON graph the
// Railway CLI evaluates.
func serviceBuild(t *testing.T) map[string]any {
	t.Helper()
	raw, err := json.Marshal(Railway().Graph())
	if err != nil {
		t.Fatal(err)
	}
	var graph struct {
		Resources []struct {
			Address string         `json:"address"`
			Build   map[string]any `json:"build"`
		} `json:"resources"`
	}
	if err := json.Unmarshal(raw, &graph); err != nil {
		t.Fatal(err)
	}
	for _, r := range graph.Resources {
		if r.Address == "service.opengym2-demo" {
			return r.Build
		}
	}
	t.Fatal("service.opengym2-demo not found in graph")
	return nil
}
