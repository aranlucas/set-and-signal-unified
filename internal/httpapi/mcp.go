package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"runtime/debug"
	"slices"
	"strings"
	"time"

	mcpauth "github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/aranlucas/set-and-signal-unified/internal/exercises"
	"github.com/aranlucas/set-and-signal-unified/internal/oauth"
	"github.com/aranlucas/set-and-signal-unified/internal/training"
)

type mcpCallerKey struct{}

func mcpVersion() string {
	if bi, ok := debug.ReadBuildInfo(); ok {
		switch bi.Main.Version {
		case "", "(devel)":
		default:
			return bi.Main.Version
		}
	}
	return "dev"
}

func (s *Server) verifyMCPToken(ctx context.Context, secret string, _ *http.Request) (*mcpauth.TokenInfo, error) {
	if s.OAuth == nil {
		return nil, mcpauth.ErrInvalidToken
	}
	return s.OAuth.MCPToken(ctx, secret)
}

type MCPEmptyInput struct{}

func mcpReadAnnotations() mcp.ToolAnnotations {
	return mcp.ToolAnnotations{ReadOnlyHint: true, IdempotentHint: true, DestructiveHint: new(false), OpenWorldHint: new(false)}
}

func mcpWriteAnnotations(destructive, idempotent bool) mcp.ToolAnnotations {
	return mcp.ToolAnnotations{ReadOnlyHint: false, IdempotentHint: idempotent, DestructiveHint: new(destructive), OpenWorldHint: new(false)}
}

func mcpUID(ctx context.Context) string {
	if ti := mcpauth.TokenInfoFromContext(ctx); ti != nil {
		return ti.UserID
	}
	uid, _ := ctx.Value(mcpCallerKey{}).(string)
	return uid
}

func (s *Server) searchExercisesTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPSearchExercisesInput) (*mcp.CallToolResult, training.MCPSearchExercisesOutput, error) {
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPSearchExercisesOutput{}, errors.New("server error")
	}
	limit := 25
	if input.Limit != nil {
		if *input.Limit < 1 || *input.Limit > 100 {
			return nil, training.MCPSearchExercisesOutput{}, errors.New("limit must be between 1 and 100")
		}
		limit = *input.Limit
	}
	rows := training.SearchExercises(view, input.Q, exercises.SearchFilters{BodyPart: input.BP, Equipment: input.EQ, Limit: limit})
	return nil, training.MCPSearchExercisesOutput{Exercises: rows}, nil
}

func (s *Server) getTodayTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPDateInput) (*mcp.CallToolResult, training.MCPTodayResult, error) {
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPTodayResult{}, errors.New("server error")
	}
	iso := ""
	if input.Iso != nil {
		iso = *input.Iso
	}
	if iso != "" && !training.ValidISODate(iso) {
		return nil, training.MCPTodayResult{}, errors.New("date must be YYYY-MM-DD")
	}
	if input.Tz != nil && strings.TrimSpace(*input.Tz) == "" {
		return nil, training.MCPTodayResult{}, errors.New("timezone must not be empty")
	}
	if iso == "" {
		tz := ""
		if input.Tz != nil {
			tz = *input.Tz
		}
		iso = training.TodayISO(tz, time.Now())
	}
	return nil, training.Day(view, iso), nil
}

func (s *Server) getTrainingDigestTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPDateInput) (*mcp.CallToolResult, training.MCPTrainingDigest, error) {
	out, err := s.mcpTrainingDigestFor(mcpUID(ctx), input)
	return nil, out, err
}

func (s *Server) getRoutinesTool(ctx context.Context, _ *mcp.CallToolRequest, _ MCPEmptyInput) (*mcp.CallToolResult, training.MCPRoutinesOutput, error) {
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPRoutinesOutput{}, errors.New("server error")
	}
	return nil, training.MCPRoutinesOutput{Routines: view.Routines}, nil
}

func (s *Server) previewProgramTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPPreviewProgramInput) (*mcp.CallToolResult, training.MCPProgramPreview, error) {
	prepared, err := prepareTypedProgram(input.Routines, input.Week)
	if err != nil {
		return nil, training.MCPProgramPreview{}, err
	}
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPProgramPreview{}, errors.New("server error")
	}

	applied := typedApplyProgram(view.Routines, view.Week, prepared, input.Replace)
	before := training.MCPProgramState{Routines: slices.Clone(view.Routines), Week: training.CloneWeekSchedule(view.Week)}
	result := training.MCPProgramState{Routines: applied.routines, Week: applied.week}
	revision := new(view.Revision)
	return nil, training.MCPProgramPreview{
		OK:              true,
		Replace:         new(input.Replace),
		Sanitized:       training.MCPProgramInput{Routines: routinesToInput(prepared.routines), Week: training.CloneWeekSchedule(prepared.week), Replace: input.Replace},
		Proposed:        result,
		Result:          result,
		Diff:            typedProgramDiff(before, result),
		Revision:        revision,
		CurrentRevision: revision,
	}, nil
}

func (s *Server) setProgramTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPSetProgramInput) (*mcp.CallToolResult, training.MCPSetProgramOutput, error) {
	prepared, err := prepareTypedProgram(input.Routines, input.Week)
	if err != nil {
		return nil, training.MCPSetProgramOutput{}, err
	}
	uid := mcpUID(ctx)
	if err := s.mutateTypedProgram(uid, prepared, input.Replace, input.ExpectedRevision); err != nil {
		return nil, training.MCPSetProgramOutput{}, err
	}
	data, err := training.NewTrainingDataRepository(s.ST).Load(uid)
	if err != nil {
		return nil, training.MCPSetProgramOutput{}, errors.New("server error")
	}
	return nil, training.MCPSetProgramOutput{
		OK: true, Routines: slices.Clone(data.Routines), Week: training.CloneWeekSchedule(data.Week), Revision: data.Revision,
	}, nil
}

func (s *Server) getBodyweightTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPBodyweightFilterInput) (*mcp.CallToolResult, training.MCPBodyweightOutput, error) {
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPBodyweightOutput{}, errors.New("server error")
	}
	filter := ""
	if input.D != nil {
		filter = *input.D
	}
	if filter != "" && !training.ValidISODate(filter) {
		return nil, training.MCPBodyweightOutput{}, errors.New("date must be YYYY-MM-DD")
	}
	entries := make([]training.MCPBodyweightEntry, 0, len(view.Bodyweight))
	for _, entry := range view.Bodyweight {
		if filter == "" || entry.D == filter {
			entries = append(entries, entry)
		}
	}
	unit := view.Unit
	if unit == "" {
		unit = "kg"
	}
	return nil, training.MCPBodyweightOutput{Unit: unit, Goal: view.TargetW, Bodyweight: entries}, nil
}

func (s *Server) logBodyweightTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPLogBodyweightInput) (*mcp.CallToolResult, training.MCPLogBodyweightOutput, error) {
	date := ""
	if input.D != nil {
		date = *input.D
	}
	if input.Tz != nil && strings.TrimSpace(*input.Tz) == "" {
		return nil, training.MCPLogBodyweightOutput{}, errors.New("timezone must not be empty")
	}
	if date == "" {
		tz := ""
		if input.Tz != nil {
			tz = *input.Tz
		}
		date = training.TodayISO(tz, time.Now())
	}
	data, err := training.NewTrainingDataRepository(s.ST).PutBodyweight(mcpUID(ctx), date, input.W)
	if err != nil {
		return nil, training.MCPLogBodyweightOutput{}, err
	}
	return nil, training.MCPLogBodyweightOutput{Unit: data.Unit, Goal: data.TargetW, OK: true, Date: date}, nil
}

func (s *Server) getHistoryTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPHistoryInput) (*mcp.CallToolResult, training.MCPHistoryOutput, error) {
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPHistoryOutput{}, errors.New("server error")
	}
	limit := 20
	if input.Limit != nil {
		if *input.Limit < 1 || *input.Limit > 100 {
			return nil, training.MCPHistoryOutput{}, errors.New("limit must be between 1 and 100")
		}
		limit = *input.Limit
	}
	query := training.HistoryQuery{Limit: limit}
	if input.Since != nil {
		query.Since = *input.Since
		if !training.ValidISODate(query.Since) {
			return nil, training.MCPHistoryOutput{}, errors.New("since must be YYYY-MM-DD")
		}
	}
	if input.Until != nil {
		query.Until = *input.Until
		if !training.ValidISODate(query.Until) {
			return nil, training.MCPHistoryOutput{}, errors.New("until must be YYYY-MM-DD")
		}
	}
	if input.ExerciseID != nil {
		query.ExerciseID = strings.TrimSpace(*input.ExerciseID)
		if query.ExerciseID == "" {
			return nil, training.MCPHistoryOutput{}, errors.New("exerciseId must not be empty")
		}
	}
	return nil, training.MCPHistoryOutput{History: training.BuildHistory(view, query)}, nil
}

func (s *Server) getWorkoutsTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPLimitInput) (*mcp.CallToolResult, training.MCPWorkoutsOutput, error) {
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPWorkoutsOutput{}, errors.New("server error")
	}
	limit := 20
	if input.Limit != nil {
		if *input.Limit < 1 || *input.Limit > 100 {
			return nil, training.MCPWorkoutsOutput{}, errors.New("limit must be between 1 and 100")
		}
		limit = *input.Limit
	}
	workouts := slices.Clone(view.Workouts)
	slices.Reverse(workouts)
	if len(workouts) > limit {
		workouts = workouts[:limit]
	}
	return nil, training.MCPWorkoutsOutput{Workouts: workouts}, nil
}

func (s *Server) logWorkoutTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPLogWorkoutInput) (*mcp.CallToolResult, training.MCPWorkoutOutput, error) {
	workout, err := training.NewTrainingDataRepository(s.ST).PutWorkout(mcpUID(ctx), input.Workout)
	if err != nil {
		return nil, training.MCPWorkoutOutput{}, err
	}
	return nil, training.MCPWorkoutOutput{OK: true, Workout: workout}, nil
}

func (s *Server) nextWorkoutSuggestionTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPDateInput) (*mcp.CallToolResult, training.MCPSuggestionOutput, error) {
	digest, err := s.mcpTrainingDigestFor(mcpUID(ctx), input)
	if err != nil {
		return nil, training.MCPSuggestionOutput{}, err
	}
	suggestion, code, msg := s.nextWorkoutSuggestionMCP(ctx, digest)
	if code != 0 {
		return nil, training.MCPSuggestionOutput{}, errors.New(msg)
	}
	return nil, suggestion, nil
}

func (s *Server) getStrengthProgressTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPStrengthProgressInput) (*mcp.CallToolResult, training.MCPStrengthProgress, error) {
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPStrengthProgress{}, errors.New("server error")
	}
	formula := ""
	if input.Formula != nil {
		formula = *input.Formula
	}
	if formula == "" {
		formula = "epley"
	}
	if formula != "epley" && formula != "brzycki" && formula != "lombardi" {
		return nil, training.MCPStrengthProgress{}, errors.New("formula must be epley, brzycki, or lombardi")
	}
	input.ExerciseID = strings.TrimSpace(input.ExerciseID)
	if input.ExerciseID == "" {
		return nil, training.MCPStrengthProgress{}, errors.New("exerciseId must not be empty")
	}
	return nil, training.StrengthProgress(view, input.ExerciseID, formula), nil
}

func (s *Server) getMuscleBalanceTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPMuscleBalanceInput) (*mcp.CallToolResult, training.MCPMuscleBalance, error) {
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPMuscleBalance{}, errors.New("server error")
	}
	days := 30
	if input.Days != nil {
		days = *input.Days
	}
	if days != 0 && days != 7 && days != 30 && days != 90 {
		return nil, training.MCPMuscleBalance{}, errors.New("days must be 0, 7, 30, or 90")
	}
	asOf := ""
	if input.AsOf != nil {
		asOf = *input.AsOf
	}
	if asOf == "" {
		asOf = training.TodayISO("", time.Now())
	} else if !training.ValidISODate(asOf) {
		return nil, training.MCPMuscleBalance{}, errors.New("asOf must be YYYY-MM-DD")
	}
	return nil, training.MuscleBalance(view, asOf, days), nil
}

func (s *Server) getNextProgressionTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPNextProgressionInput) (*mcp.CallToolResult, training.MCPProgression, error) {
	input.ExerciseID = strings.TrimSpace(input.ExerciseID)
	if input.ExerciseID == "" {
		return nil, training.MCPProgression{}, errors.New("exerciseId must not be empty")
	}
	if input.RoutineID != nil {
		trimmed := strings.TrimSpace(*input.RoutineID)
		if trimmed == "" {
			return nil, training.MCPProgression{}, errors.New("routineId must not be empty")
		}
		input.RoutineID = new(trimmed)
	}
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPProgression{}, errors.New("server error")
	}
	var selected training.MCPRoutine
	var config training.MCPExConfig
	if input.RoutineID != nil {
		selected, err = view.FindRoutine(*input.RoutineID)
		if err != nil {
			return nil, training.MCPProgression{}, err
		}
		found := false
		for _, candidate := range selected.Ex {
			if candidate.ID == input.ExerciseID {
				config, found = candidate, true
				break
			}
		}
		if !found {
			return nil, training.MCPProgression{}, fmt.Errorf("exercise %q not found in routine %q", input.ExerciseID, selected.ID)
		}
	} else {
		ref, lookupErr := view.FindExerciseConfig(input.ExerciseID)
		if lookupErr != nil {
			return nil, training.MCPProgression{}, lookupErr
		}
		selected, err = view.FindRoutine(ref.RoutineID)
		if err != nil {
			return nil, training.MCPProgression{}, err
		}
		config = ref.Config
	}
	return nil, training.NextProgression(view, config, selected), nil
}

func (s *Server) getSessionPrescriptionTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPDateInput) (*mcp.CallToolResult, training.MCPDayPrescription, error) {
	view, err := s.loadTrainingData(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPDayPrescription{}, errors.New("server error")
	}
	iso := ""
	if input.Iso != nil {
		iso = *input.Iso
	}
	if iso != "" && !training.ValidISODate(iso) {
		return nil, training.MCPDayPrescription{}, errors.New("date must be YYYY-MM-DD")
	}
	if input.Tz != nil && strings.TrimSpace(*input.Tz) == "" {
		return nil, training.MCPDayPrescription{}, errors.New("timezone must not be empty")
	}
	if iso == "" {
		tz := ""
		if input.Tz != nil {
			tz = *input.Tz
		}
		iso = training.TodayISO(tz, time.Now())
	}
	return nil, training.SessionPrescription(view, iso), nil
}

func (s *Server) addDaySessionTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPAddDaySessionInput) (*mcp.CallToolResult, training.MCPDaySessionsOutput, error) {
	iso := strings.TrimSpace(input.Iso)
	if !training.ValidISODate(iso) {
		return nil, training.MCPDaySessionsOutput{}, errors.New("date must be YYYY-MM-DD")
	}
	repo := training.NewTrainingDataRepository(s.ST)
	if err := repo.Mutate(mcpUID(ctx), input.ExpectedRevision, func(data *training.TrainingData) error {
		return training.AddSessionToDayPlan(data, iso, training.MCPDaySession{
			RoutineID: input.RoutineID, Start: input.Start, Label: input.Label,
		})
	}); err != nil {
		return nil, training.MCPDaySessionsOutput{}, err
	}
	data, err := repo.Load(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPDaySessionsOutput{}, errors.New("server error")
	}
	sessions, _, rest := training.ResolveDaySessions(data, iso)
	return nil, training.MCPDaySessionsOutput{OK: true, Iso: iso, Rest: rest, Sessions: sessions, Revision: data.Revision}, nil
}

func (s *Server) removeDaySessionTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPRemoveDaySessionInput) (*mcp.CallToolResult, training.MCPDaySessionsOutput, error) {
	iso := strings.TrimSpace(input.Iso)
	if !training.ValidISODate(iso) {
		return nil, training.MCPDaySessionsOutput{}, errors.New("date must be YYYY-MM-DD")
	}
	repo := training.NewTrainingDataRepository(s.ST)
	if err := repo.Mutate(mcpUID(ctx), input.ExpectedRevision, func(data *training.TrainingData) error {
		return training.RemoveSessionFromDayPlan(data, iso, input.RoutineID, input.Index)
	}); err != nil {
		return nil, training.MCPDaySessionsOutput{}, err
	}
	data, err := repo.Load(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPDaySessionsOutput{}, errors.New("server error")
	}
	sessions, _, rest := training.ResolveDaySessions(data, iso)
	return nil, training.MCPDaySessionsOutput{OK: true, Iso: iso, Rest: rest, Sessions: sessions, Revision: data.Revision}, nil
}

func (s *Server) logExerciseSetsTool(ctx context.Context, _ *mcp.CallToolRequest, input training.MCPLogExerciseSetsInput) (*mcp.CallToolResult, training.MCPLogExerciseSetsOutput, error) {
	repo := training.NewTrainingDataRepository(s.ST)
	var workout training.MCPWorkout
	var next training.MCPProgression
	if err := repo.Mutate(mcpUID(ctx), nil, func(data *training.TrainingData) error {
		var err error
		workout, next, err = training.LogExerciseSets(data, input, time.Now())
		return err
	}); err != nil {
		return nil, training.MCPLogExerciseSetsOutput{}, err
	}
	data, err := repo.Load(mcpUID(ctx))
	if err != nil {
		return nil, training.MCPLogExerciseSetsOutput{}, errors.New("server error")
	}
	return nil, training.MCPLogExerciseSetsOutput{OK: true, Workout: workout, Next: next, Revision: data.Revision}, nil
}

func (s *Server) mcpTrainingDigestFor(uid string, input training.MCPDateInput) (training.MCPTrainingDigest, error) {
	view, err := s.loadTrainingData(uid)
	if err != nil {
		return training.MCPTrainingDigest{}, errors.New("server error")
	}
	iso := ""
	if input.Iso != nil {
		iso = *input.Iso
	}
	if iso != "" && !training.ValidISODate(iso) {
		return training.MCPTrainingDigest{}, errors.New("date must be YYYY-MM-DD")
	}
	if input.Tz != nil && strings.TrimSpace(*input.Tz) == "" {
		return training.MCPTrainingDigest{}, errors.New("timezone must not be empty")
	}
	if iso == "" {
		tz := ""
		if input.Tz != nil {
			tz = *input.Tz
		}
		iso = training.TodayISO(tz, time.Now())
	}
	today := training.Day(view, iso)
	if today.Rest || len(today.Sessions) == 0 {
		return training.MCPTrainingDigest{}, errors.New("rest day — nothing scheduled")
	}
	sessions := make([]training.MCPDaySession, 0, len(today.Sessions))
	for _, session := range today.Sessions {
		sessions = append(sessions, training.MCPDaySession{
			RoutineID: session.RoutineID, Start: session.Start, Label: session.Label,
		})
	}
	return training.BuildDigest(view, sessions, iso), nil
}

func (s *Server) buildMCPServer() *mcp.Server {
	srv := mcp.NewServer(&mcp.Implementation{Name: "Set & Signal", Version: mcpVersion()}, &mcp.ServerOptions{Instructions: "Set & Signal manages the authenticated user's training state. Preview changes before replacing programs; use expectedRevision when applying changes. Weekdays map to ordered session lists — use add_day_session / remove_day_session to pin one session onto a date without replacing the week."})
	read := mcpReadAnnotations()
	write := mcpWriteAnnotations(true, false)
	bwWrite := mcpWriteAnnotations(true, true)
	workoutWrite := mcpWriteAnnotations(true, true)
	openWorldRead := mcpReadAnnotations()
	openWorldRead.OpenWorldHint = new(true)
	mcp.AddTool(srv, &mcp.Tool{Name: "search_exercises", Description: "Search the exercise catalog and custom exercises by name, muscle, or equipment. Use returned ids in set_program.", Annotations: &read}, s.searchExercisesTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_today", Description: "Resolve today's or a supplied ISO date to ordered sessions (each with its own routine), override, weekday slots, or rest day. Planned weights are filled from history so a logged lift is not prescribed at 0.", Annotations: &read}, s.getTodayTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_training_digest", Description: "Build the compact training-log digest used for coaching. Returns every session for the day with its own exercise list; entries include the next working weight when history exists.", Annotations: &read}, s.getTrainingDigestTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_routines", Description: "List the caller's routines with their exercise entries.", Annotations: &read}, s.getRoutinesTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "preview_program", Description: "Validate and preview a program change; pass its revision as expectedRevision to set_program.", Annotations: &read}, s.previewProgramTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "set_program", Description: "Create or update a full training program. Week values are ordered session lists per weekday. Preview first and pass its revision as expectedRevision for a guarded apply.", Annotations: &write}, s.setProgramTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "add_day_session", Description: "Append one routine as a session on a specific ISO date via day override, without replacing the weekly template. Use this to pin an extra workout onto an existing rehab or training day.", Annotations: &write}, s.addDaySessionTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "remove_day_session", Description: "Remove one session from a specific ISO date's day override (materializes the weekly plan into an override first when needed).", Annotations: &write}, s.removeDaySessionTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_bodyweight", Description: "Read bodyweight history, including profile unit and goal.", Annotations: &read}, s.getBodyweightTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "log_bodyweight", Description: "Log bodyweight in the profile's unit; optional tz controls today's local date.", Annotations: &bwWrite}, s.logBodyweightTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_history", Description: "Browse completed workout history newest first, with per-set weight×reps, last working weight, and whether the target was hit.", Annotations: &read}, s.getHistoryTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_workouts", Description: "List raw completed workouts newest first.", Annotations: &read}, s.getWorkoutsTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "log_workout", Description: "Append one completed workout object in the web app's stored shape. Working sets on loaded lifts need a weight greater than 0. Progression stays keyed to routineId.", Annotations: &workoutWrite}, s.logWorkoutTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "log_exercise_sets", Description: "Log one exercise's working sets (exercise id, date, [{w, r, done}]). Updates the source routine's working weight. Supply a distinct workoutId for each separate session of the same routine on a date; reuse it for subsequent exercises or corrections. Without workoutId, updates the latest workout for that date and routine.", Annotations: &workoutWrite}, s.logExerciseSetsTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "next_workout_suggestion", Description: "Suggest a workout from a server-built training digest (requires ZEROROUTER_API_KEY).", Annotations: &openWorldRead}, s.nextWorkoutSuggestionTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_strength_progress", Description: "Return the estimated one-rep-max trend and best source set for an exercise.", Annotations: &read}, s.getStrengthProgressTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_muscle_balance", Description: "Summarize recent muscle loading; days accepts 0, 7, 30, or 90 and defaults to 30.", Annotations: &read}, s.getMuscleBalanceTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_next_progression", Description: "Return the next actionable progression for an exercise; provide routineId when an exercise appears in multiple routines.", Annotations: &read}, s.getNextProgressionTool)
	mcp.AddTool(srv, &mcp.Tool{Name: "get_session_prescription", Description: "Today's coaching prescription for every session: last working-set performance, next sets×reps×weight, and increased/held/deload with a one-line reason. Warm-ups are ignored. Sessions are not flattened.", Annotations: &read}, s.getSessionPrescriptionTool)
	s.registerGarminMCP(srv)
	return srv
}

func (s *Server) mcpHandler() http.Handler {
	public, err := url.Parse(s.Cfg.PublicURL)
	dev := err == nil && public.User == nil && (public.Scheme == "http" || public.Scheme == "https") && strings.HasSuffix(public.Hostname(), ".localhost")
	stream := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return s.mcpServer() }, &mcp.StreamableHTTPOptions{
		Stateless:                  true,
		DisableLocalhostProtection: dev,
	})
	var handler http.Handler = stream
	if dev {
		// Portless uses the public authority or its api. sibling. Match the port
		// too, so another development server cannot use this exception.
		handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !strings.EqualFold(r.Host, public.Host) && !strings.EqualFold(r.Host, "api."+public.Host) {
				http.Error(w, "invalid Host header", http.StatusForbidden)
				return
			}
			stream.ServeHTTP(w, r)
		})
	}
	metaURL := ""
	if s.OAuth != nil {
		metaURL = s.OAuth.ResourceMetadataURL()
	}
	return mcpauth.RequireBearerToken(s.verifyMCPToken, &mcpauth.RequireBearerTokenOptions{
		ResourceMetadataURL: metaURL,
		Scopes:              []string{oauth.ScopeRead},
	})(handler)
}

func (s *Server) mcpServer() *mcp.Server {
	s.mcpOnce.Do(func() { s.mcpSrv = s.buildMCPServer() })
	return s.mcpSrv
}

// Browser MCP clients use bearer tokens without cookies and need to read challenges.
func mcpCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Access-Control-Expose-Headers", "WWW-Authenticate, MCP-Session-Id, MCP-Protocol-Version")
		if r.Method == http.MethodOptions {
			h.Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
			h.Add("Vary", "Access-Control-Request-Headers")
			var allowed strings.Builder
			allowed.WriteString("Authorization, Content-Type, Accept, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID, MCP-Method, MCP-Name")
			// The SDK derives parameter header names from individual tool schemas.
			for name := range strings.SplitSeq(r.Header.Get("Access-Control-Request-Headers"), ",") {
				name = http.CanonicalHeaderKey(strings.TrimSpace(name))
				if strings.HasPrefix(name, "Mcp-Param-") {
					allowed.WriteString(", " + name)
				}
			}
			h.Set("Access-Control-Allow-Headers", allowed.String())
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
