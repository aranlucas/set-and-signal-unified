package validation

import (
	"strings"
	"testing"
)

// These messages reach MCP clients and the web app, so they must name the field and the rule in plain words.
func TestMessagesNameTheFieldAndTheRule(t *testing.T) {
	type entry struct {
		ID     string   `json:"id" validate:"required,max=5"`
		Weight *float64 `json:"weight" validate:"omitempty,gte=0,lte=1000"`
	}
	type plan struct {
		Name    string           `json:"name" validate:"min=2"`
		Day     string           `json:"d" validate:"omitempty,datetime=2006-01-02"`
		Start   string           `json:"start" validate:"omitempty,datetime=15:04"`
		Mode    string           `json:"mode" validate:"omitempty,oneof=reps time"`
		Theme   string           `json:"theme" validate:"eq=|oneof=dark light"`
		Rest    bool             `json:"rest"`
		Entries []entry          `json:"ex" validate:"max=2,dive"`
		Planned []string         `json:"sessions" validate:"required_if=Rest false"`
		Week    map[string]entry `json:"week" validate:"dive,keys,oneof=0 1,endkeys"`
	}
	valid := func() plan { return plan{Name: "Push", Planned: []string{"push"}} }
	for _, test := range []struct {
		want string
		edit func(*plan)
	}{
		{"name must be at least 2 characters in length", func(p *plan) { p.Name = "P" }},
		{"d must be a date in YYYY-MM-DD format", func(p *plan) { p.Day = "25-12-2026" }},
		{"start must be a time in HH:MM format", func(p *plan) { p.Start = "25:00" }},
		{"mode must be one of [reps time]", func(p *plan) { p.Mode = "fast" }},
		{"theme must be empty or one of [dark light]", func(p *plan) { p.Theme = "blue" }},
		{"ex must contain at most 2 items", func(p *plan) { p.Entries = []entry{{ID: "a"}, {ID: "b"}, {ID: "c"}} }},
		{"ex[1].id is a required field", func(p *plan) { p.Entries = []entry{{ID: "a"}, {}} }},
		{"ex[0].id must be a maximum of 5 characters in length", func(p *plan) { p.Entries = []entry{{ID: "abcdef"}} }},
		{"ex[0].weight must be 0 or greater", func(p *plan) { p.Entries = []entry{{ID: "a", Weight: new(-1.0)}} }},
		{"ex[0].weight must be 1,000 or less", func(p *plan) { p.Entries = []entry{{ID: "a", Weight: new(1001.0)}} }},
		{"sessions is a required field", func(p *plan) { p.Planned = nil }},
		{"week[7] must be one of [0 1]", func(p *plan) { p.Week = map[string]entry{"7": {ID: "a"}} }},
		{"name must be at least 2 characters in length; mode must be one of [reps time]", func(p *plan) { p.Name, p.Mode = "P", "fast" }},
	} {
		input := valid()
		test.edit(&input)
		if err := Struct(input); err == nil || err.Error() != test.want {
			t.Errorf("got %v, want %q", err, test.want)
		}
	}
	if err := Struct(valid()); err != nil {
		t.Errorf("valid input was refused: %v", err)
	}
	if err := Var("routines", []string{}, "required,min=1"); err == nil || !strings.HasPrefix(err.Error(), "routines must contain at least 1 item") {
		t.Errorf("got %v, want the name and the rule", err)
	}
}
