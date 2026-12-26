package training

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"

	"github.com/aranlucas/set-and-signal-unified/internal/store"
)

func openTrainingRepositoryTest(t *testing.T) (*store.Store, *TrainingDataRepository) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	if err := st.CreateUser(store.User{ID: "u1"}); err != nil {
		_ = st.DB.Close()
		t.Fatalf("create user: %v", err)
	}
	t.Cleanup(func() { _ = st.DB.Close() })
	return st, NewTrainingDataRepository(st)
}

func TestTrainingDataRepositoryLoadNormalizesTypedData(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	if err := st.WriteState("u1", jsontext.Value(`{"unit":"kg","routines":[{"id":"r1","name":"Push","ex":null}],"unknown":{"keep":true},"_ts":42}`)); err != nil {
		t.Fatal(err)
	}

	got, err := repo.Load("u1")
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if got.Unit != "kg" || got.Revision != 42 || len(got.Routines) != 1 || got.Routines[0].ID != "r1" {
		t.Fatalf("unexpected typed data: %+v", got)
	}
	if got.Bodyweight == nil || got.Workouts == nil || got.ExWeights == nil {
		t.Fatalf("Load did not normalize collections: %+v", got)
	}
}

func TestDecodeTrainingDataDocumentBoundary(t *testing.T) {
	for _, raw := range []string{"", "null", " {} ", `{"future":{"id":9007199254740993}}`} {
		data, err := decodeTrainingData(jsontext.Value(raw))
		if err != nil || data.Workouts == nil || data.Week == nil {
			t.Errorf("decode %q: unnormalized data or error: %+v, %v", raw, data, err)
		}
	}
	for _, raw := range []string{"[]", "42", `"text"`, "true", `{"workouts":42}`, `{"unit":"kg","unit":"lb"}`} {
		if _, err := decodeTrainingData(jsontext.Value(raw)); err == nil {
			t.Errorf("accepted invalid training document: %s", raw)
		}
	}
}

func TestTrainingDataRepositoryMutationPreservesUnknownFields(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	if err := st.WriteState("u1", jsontext.Value(`{"unit":"lb","targetW":80,"fivefoldNext":"B","futureInteger":9007199254740993,"settings":{"theme":"dark"},"future":[1,{"x":2}],"routines":[]}`)); err != nil {
		t.Fatal(err)
	}
	if err := repo.Mutate("u1", nil, func(data *TrainingData) error {
		data.Unit = "kg"
		data.TargetW = nil
		data.FivefoldNext = ""
		data.Routines = append(data.Routines, MCPRoutine{ID: "r1", Name: "Pull", Ex: []MCPExConfig{}})
		return nil
	}); err != nil {
		t.Fatalf("Mutate: %v", err)
	}

	raw, err := st.ReadState("u1")
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]jsontext.Value
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("stored JSON: %v", err)
	}
	var settings map[string]string
	if err := json.Unmarshal(doc["settings"], &settings); err != nil || settings["theme"] != "dark" {
		t.Fatalf("unknown settings changed: %s", doc["settings"])
	}
	if string(doc["future"]) != `[1,{"x":2}]` {
		t.Fatalf("unknown future field changed: %s", doc["future"])
	}
	if _, ok := doc["fivefoldNext"]; ok {
		t.Fatalf("cleared next session was retained: %s", doc["fivefoldNext"])
	}
	if string(doc["futureInteger"]) != "9007199254740993" {
		t.Fatalf("unknown integer changed: %s", doc["futureInteger"])
	}
	if _, ok := doc["targetW"]; ok {
		t.Fatalf("cleared optional field was retained: %s", doc["targetW"])
	}
	loaded, err := repo.Load("u1")
	if err != nil || loaded.Unit != "kg" || len(loaded.Routines) != 1 {
		t.Fatalf("typed mutation not persisted: %+v, %v", loaded, err)
	}
}

func TestTrainingDataRepositoryRevisionConflictIsTyped(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	if err := st.WriteState("u1", jsontext.Value(`{"unit":"lb","_ts":7}`)); err != nil {
		t.Fatal(err)
	}
	expected := int64(6)
	err := repo.Mutate("u1", &expected, func(data *TrainingData) error {
		data.Unit = "kg"
		return nil
	})
	conflict, ok := errors.AsType[*RevisionConflictError](err)
	if !ok || conflict.Expected != 6 || conflict.Actual != 7 {
		t.Fatalf("expected typed conflict, got %T: %v", err, err)
	}
	sentinelCheck := ErrTrainingDataRevisionConflict
	if !errors.Is(err, sentinelCheck) {
		t.Fatalf("errors.Is conflict = false: %v", err)
	}
	got, err := repo.Load("u1")
	if err != nil || got.Unit != "lb" {
		t.Fatalf("conflicting mutation changed state: %+v, %v", got, err)
	}
}

func TestTrainingDataRepositoryMutationsAreAtomic(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	if err := st.WriteState("u1", jsontext.Value(`{"exWeights":{}}`)); err != nil {
		t.Fatal(err)
	}

	const workers = 16
	var wg sync.WaitGroup
	errs := make(chan error, workers)
	for i := range workers {
		wg.Go(func() {
			key := fmt.Sprintf("ex-%d", i)
			if err := repo.Mutate("u1", nil, func(data *TrainingData) error {
				data.ExWeights[key] = MCPExWeightHint{W: float64(i + 1), D: "2026-08-28"}
				return nil
			}); err != nil {
				errs <- err
			}
		})
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	got, err := repo.Load("u1")
	if err != nil {
		t.Fatal(err)
	}
	if len(got.ExWeights) != workers {
		t.Fatalf("lost concurrent typed updates: got %d, want %d", len(got.ExWeights), workers)
	}
}

func TestTrainingDataRepositoryPutBodyweightUpsertsAndSorts(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	if err := st.WriteState("u1", jsontext.Value(`{"unit":"kg","bodyweight":[{"d":"2026-08-28","w":80}]}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.PutBodyweight("u1", "2026-08-27", 81); err != nil {
		t.Fatal(err)
	}
	got, err := repo.PutBodyweight("u1", "2026-08-28", 79.5)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Bodyweight) != 2 || got.Bodyweight[0].D != "2026-08-27" || got.Bodyweight[1].W != 79.5 {
		t.Fatalf("bodyweight = %#v", got.Bodyweight)
	}
}

func TestTrainingDataRepositoryPutWorkoutUpsertsTypedWorkout(t *testing.T) {
	_, repo := openTrainingRepositoryTest(t)
	first := MCPWorkout{ID: " workout-1 ", D: "2026-08-28", Name: "", Entries: []MCPWorkoutEntry{}, PRs: []string{}}
	stored, err := repo.PutWorkout("u1", first)
	if err != nil {
		t.Fatal(err)
	}
	if stored.ID != "workout-1" || stored.Name != "Workout" {
		t.Fatalf("stored = %#v", stored)
	}
	stored.Name = "Pull"
	if _, err := repo.PutWorkout("u1", stored); err != nil {
		t.Fatal(err)
	}
	data, err := repo.Load("u1")
	if err != nil {
		t.Fatal(err)
	}
	if len(data.Workouts) != 1 || data.Workouts[0].Name != "Pull" {
		t.Fatalf("workouts = %#v", data.Workouts)
	}
}

func TestPutWorkoutKeepsWorkoutsInDateOrder(t *testing.T) {
	_, repo := openTrainingRepositoryTest(t)
	for _, id := range []string{"2026-08-24", "2026-08-28", "2026-08-20", "2026-08-24-evening"} {
		if _, err := repo.PutWorkout("u1", MCPWorkout{ID: id, D: id[:10], Entries: []MCPWorkoutEntry{}, PRs: []string{}}); err != nil {
			t.Fatal(err)
		}
	}
	data, err := repo.Load("u1")
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, workout := range data.Workouts {
		ids = append(ids, workout.ID)
	}
	if want := []string{"2026-08-20", "2026-08-24", "2026-08-24-evening", "2026-08-28"}; !slices.Equal(ids, want) {
		t.Fatalf("order = %v, want %v", ids, want)
	}
}

// The web state schema requires a weight on reps and timed sets and a set
// count on targets; one stored record without them hides the whole profile.
func TestPutWorkoutStoresSetsTheWebCanLoad(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	workout := MCPWorkout{ID: "w1", D: "2026-09-01", Name: "Push", Entries: []MCPWorkoutEntry{
		{ID: "0662", Sets: []MCPLoggedSet{{Done: true, R: new(10.0)}}, Target: &MCPExConfig{ID: "0662"}},
		{ID: "plank", Sets: []MCPLoggedSet{{Done: true, Sec: new(45.0)}, {Done: true, Sec: new(40.0)}}, Target: &MCPExConfig{ID: "plank", Mode: new("time"), Sets: new(2.0)}},
	}}
	if _, err := repo.PutWorkout("u1", workout); err != nil {
		t.Fatal(err)
	}
	raw, err := st.ReadState("u1")
	if err != nil {
		t.Fatal(err)
	}
	var state struct {
		Workouts []struct {
			Entries []struct {
				Sets   []map[string]any `json:"sets"`
				Target map[string]any   `json:"target"`
			} `json:"entries"`
		} `json:"workouts"`
	}
	if err := json.Unmarshal(raw, &state); err != nil {
		t.Fatal(err)
	}
	entries := state.Workouts[0].Entries
	if entries[0].Sets[0]["w"] != 0.0 || entries[1].Sets[0]["w"] != 0.0 || entries[1].Sets[1]["w"] != 0.0 {
		t.Fatalf("bodyweight sets stored without a weight: %s", raw)
	}
	if entries[0].Target["sets"] != 1.0 {
		t.Fatalf("target stored without a set count: %s", raw)
	}
	if workout.Entries[0].Sets[0].W != nil || workout.Entries[0].Target.Sets != nil {
		t.Fatal("PutWorkout changed the caller's workout")
	}
}

func TestPutWorkoutRejectsSetsWithoutAWebShape(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	for _, set := range []MCPLoggedSet{{Done: true}, {Done: true, W: new(20.0)}, {Done: true, Min: new(20.0)}} {
		workout := MCPWorkout{ID: "w1", D: "2026-09-01", Entries: []MCPWorkoutEntry{{ID: "3220", Sets: []MCPLoggedSet{set}}}}
		if _, err := repo.PutWorkout("u1", workout); err == nil {
			t.Errorf("accepted set %+v", set)
		}
	}
	if raw, _ := st.ReadState("u1"); string(raw) != "null" {
		t.Fatalf("rejected workouts were stored: %s", raw)
	}
}

func TestTrainingMutationPreservesCustomExerciseSnapshot(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	if err := st.WriteState("u1", jsontext.Value(`{"workouts":[{"id":"w1","d":"2026-09-01","start":1,"end":2,"name":"Custom","entries":[{"id":"deleted","sets":[],"muscleSnapshot":{"n":"Cable Press","bp":"chest","muscleWeights":{"chest":1,"triceps":0.5}}}],"prs":[],"vol":0}]}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.PutBodyweight("u1", "2026-09-01", 80); err != nil {
		t.Fatal(err)
	}
	data, err := repo.Load("u1")
	if err != nil {
		t.Fatal(err)
	}
	snapshot := data.Workouts[0].Entries[0].MuscleSnapshot
	if snapshot == nil || snapshot.N != "Cable Press" || snapshot.BP != "chest" || snapshot.MuscleWeights["triceps"] != 0.5 {
		t.Fatalf("custom exercise snapshot changed: %#v", snapshot)
	}
}

// Correcting the date moves only that workout. A retry must not reorder same-day sessions.
func TestPutWorkoutCorrectsDateWithoutLosingHistory(t *testing.T) {
	_, repo := openTrainingRepositoryTest(t)
	save := func(id, date, name string) {
		t.Helper()
		if _, err := repo.PutWorkout("u1", MCPWorkout{ID: id, D: date, Name: name, Entries: []MCPWorkoutEntry{}, PRs: []string{}}); err != nil {
			t.Fatal(err)
		}
	}
	save("a", "2026-08-24", "Morning")
	save("b", "2026-08-24", "Evening")
	save("c", "2026-08-28", "Wrong date")
	save("c", "2026-08-20", "Earlier")
	save("a", "2026-08-24", "Updated")
	data, err := repo.Load("u1")
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, w := range data.Workouts {
		got = append(got, w.ID+" "+w.D+" "+w.Name)
	}
	if !slices.Equal(got, []string{"c 2026-08-20 Earlier", "a 2026-08-24 Updated", "b 2026-08-24 Evening"}) {
		t.Fatalf("saved workouts = %v", got)
	}
}

// Older clients appended late sessions. A read must show chronological history
// without rewriting storage, and the next save must keep same-day order.
func TestPreviouslySavedOutOfOrderHistory(t *testing.T) {
	st, repo := openTrainingRepositoryTest(t)
	if err := st.WriteState("u1", jsontext.Value(`{"workouts":[
   {"id":"latest","d":"2026-08-28","name":"Latest","entries":[],"prs":[],"progressionApplied":["1760"]},
   {"id":"am","d":"2026-08-20","entries":[],"prs":[]},
   {"id":"pm","d":"2026-08-20","entries":[],"prs":[]}
 ],"future":{"id":9007199254740993}}`)); err != nil {
		t.Fatal(err)
	}
	raw := func() jsontext.Value {
		t.Helper()
		state, err := st.ReadState("u1")
		if err != nil {
			t.Fatal(err)
		}
		return state
	}
	check := func(workouts []MCPWorkout, want []string) {
		t.Helper()
		var ids []string
		for _, w := range workouts {
			ids = append(ids, w.ID)
		}
		if !slices.Equal(ids, want) {
			t.Errorf("history = %v, want %v", ids, want)
		}
	}
	before := raw()
	data, err := repo.Load("u1")
	if err != nil {
		t.Fatal(err)
	}
	check(data.Workouts, []string{"am", "pm", "latest"})
	if string(raw()) != string(before) {
		t.Fatal("read rewrote stored state")
	}
	if _, err := repo.PutWorkout("u1", MCPWorkout{ID: "middle", D: "2026-08-24", Entries: []MCPWorkoutEntry{}, PRs: []string{}}); err != nil {
		t.Fatal(err)
	}
	var saved struct {
		Workouts []MCPWorkout   `json:"workouts"`
		Future   jsontext.Value `json:"future"`
	}
	if err := json.Unmarshal(raw(), &saved); err != nil {
		t.Fatal(err)
	}
	check(saved.Workouts, []string{"am", "pm", "middle", "latest"})
	if string(saved.Future) != `{"id":9007199254740993}` {
		t.Fatalf("unknown field = %s", saved.Future)
	}

	for _, w := range saved.Workouts {
		if w.ID == "latest" && !slices.Equal(w.ProgressionApplied, []string{"1760"}) {
			t.Fatalf("lost progression: %+v", w)
		}
	}
}
