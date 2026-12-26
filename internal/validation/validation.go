// Package validation configures the shared struct-tag validator for typed inputs.
package validation

import (
	"errors"
	"reflect"
	"strings"

	"github.com/go-playground/locales/en"
	ut "github.com/go-playground/universal-translator"
	"github.com/go-playground/validator/v10"
	translations "github.com/go-playground/validator/v10/translations/en"
)

// A single validator caches the request schemas and is safe to reuse across requests.
var Validator = func() *validator.Validate {
	v := validator.New(validator.WithRequiredStructEnabled())
	v.RegisterTagNameFunc(func(field reflect.StructField) string {
		name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		return name
	})
	return v
}()

var english = func() ut.Translator {
	locale := en.New()
	translator, _ := ut.New(locale, locale).GetTranslator(locale.Locale())
	if err := translations.RegisterDefaultTranslations(Validator, translator); err != nil {
		panic(err)
	}
	return translator
}()

// Struct checks the validate tags of value. Its error names each field and rule for API and MCP clients.
func Struct(value any) error {
	return plain(Validator.Struct(value))
}

// Var checks one value that has no struct tags. Name is what clients call it.
func Var(name string, value any, tag string) error {
	return plain(Validator.VarWithKey(name, value, tag))
}

func plain(err error) error {
	fields, ok := errors.AsType[validator.ValidationErrors](err)
	if !ok {
		return err
	}
	messages := make([]string, 0, len(fields))
	for _, field := range fields {
		messages = append(messages, message(field))
	}
	return errors.New(strings.Join(messages, "; "))
}

func message(field validator.FieldError) string {
	// The namespace of a struct field starts with the Go type, which clients do not know.
	path := field.Namespace()
	if _, inner, ok := strings.Cut(path, "."); ok {
		path = inner
	}
	options, orEmpty := strings.CutPrefix(field.Tag(), "eq=|oneof=")
	switch {
	case orEmpty:
		return path + " must be empty or one of [" + options + "]"
	case field.Param() == "2006-01-02":
		return path + " must be a date in YYYY-MM-DD format"
	case field.Param() == "15:04":
		return path + " must be a time in HH:MM format"
	}
	return path + strings.TrimPrefix(field.Translate(english), field.Field())
}
