package training

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"reflect"
	"strings"
	"testing"
)

func TestRemovingFinalDaySessionSurvivesPersistence(t *testing.T) {
	data := TrainingData{Routines: []MCPRoutine{{ID: "a", Name: "A"}}, Week: WeekSchedule{"2": {{RoutineID: "a"}}}}
	if err := RemoveSessionFromDayPlan(&data, "2026-09-15", "a", nil); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	reloaded, err := decodeTrainingData(raw)
	if err != nil {
		t.Fatalf("reload empty override: %v; state: %s", err, raw)
	}
	if got := Day(reloaded, "2026-09-15"); !got.Rest || len(got.Sessions) != 0 {
		t.Fatalf("removed session returned: %#v", got)
	}
	if err := AddSessionToDayPlan(&reloaded, "2026-09-15", MCPDaySession{RoutineID: "a"}); err != nil {
		t.Fatal(err)
	}
}

func TestStoredScheduleTextDoesNotLockOutOwner(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	label := strings.Repeat("x", 81)
	week := `{"2":[{"routineId":"a","start":"6pm","label":"` + label + `"}]}`
	dayPlan := `{"2026-09-15":{"sessions":[{"routineId":"a","start":"25:00"}]}}`
	if err := st.WriteState("u1", jsontext.Value(`{"unit":"kg","routines":[{"id":"a","name":"A","emoji":"","ex":[]}],"week":`+week+`,"dayPlan":`+dayPlan+`}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Load("u1"); err != nil {
		t.Fatalf("Load: %v", err)
	}
	if _, err := repo.PutBodyweight("u1", "2026-09-15", 80); err != nil {
		t.Fatalf("unrelated write: %v", err)
	}
	raw, err := st.ReadState("u1")
	if err != nil {
		t.Fatal(err)
	}
	var stored map[string]jsontext.Value
	if err := json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	for key, want := range map[string]string{"week": week, "dayPlan": dayPlan} {
		var got, expected any
		if err := json.Unmarshal(stored[key], &got); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal([]byte(want), &expected); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, expected) {
			t.Errorf("unrelated write changed %s: got %s, want %s", key, stored[key], want)
		}
	}
	for name, session := range map[string]MCPDaySession{
		"start": {RoutineID: "a", Start: new("6pm")},
		"label": {RoutineID: "a", Label: new(label)},
	} {
		if err := repo.Mutate("u1", nil, func(data *TrainingData) error {
			return AddSessionToDayPlan(data, "2026-09-16", session)
		}); err == nil {
			t.Errorf("accepted a new session with a bad %s", name)
		}
	}
}

func TestStoredScheduleStillRejectsBrokenStructure(t *testing.T) {
	for _, raw := range []string{
		`{"week":{"7":[{"routineId":"a"}]}}`,
		`{"week":{"1":[{"start":"18:00"}]}}`,
		`{"dayPlan":{"tomorrow":{"rest":true}}}`,
	} {
		if _, err := decodeTrainingData(jsontext.Value(raw)); err == nil {
			t.Errorf("accepted %s", raw)
		}
	}
}
