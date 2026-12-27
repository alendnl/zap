package judge

import (
	"fmt"
	"slices"
	"strings"

	"zap-judge/internal/harness"
)

// copyIgnoredSettings keeps a mistake of the first executor, so that marks do not change.
//
// It gives the wrapper Python enum members, whose text is "IOMode.PROGRAM" and
// "OutputFormat.LINES". The wrapper knows only "PROGRAM" and "LINES". So a question in
// PROGRAM mode is handled as a function (a program that is recognised as complete still
// runs as it is), and LINES prints JSON. compareMode does work.
//
// Task 13 of the plan compares both ways on real submissions. Set this to false to obey
// the two settings.
const copyIgnoredSettings = true

// wrapperSchema is the question's schema as the wrapper gets it.
func wrapperSchema(s *harness.Schema, copyIgnored bool) *harness.Schema {
	if s == nil {
		return nil
	}
	full := *s
	full.Mode = or(s.Mode, "FUNCTION")
	full.MethodName = or(s.MethodName, "solve")
	full.ReturnType = or(s.ReturnType, "void_stdout")
	full.OutputFormat = or(s.OutputFormat, "JSON")
	full.CompareMode = or(s.CompareMode, "EXACT")
	if copyIgnored {
		full.Mode = "IOMode." + full.Mode
		full.OutputFormat = "OutputFormat." + full.OutputFormat
		full.CompareMode = "CompareMode." + full.CompareMode // only copied into the program
	}
	return &full
}

func compareMode(s *harness.Schema) string {
	if s == nil {
		return "EXACT"
	}
	return s.CompareMode
}

func or(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

// The types that ZAP-BE allows (app/questions/schema_utils.py). A wrong one must not look
// like a mistake of the student.
var (
	paramTypes  = strings.Fields(`Integer Integer[] Integer[][] ListNode TreeNode bool bool[] bool[][] char char[] char[][] double double[] double[][] int int[] int[][] long long[] long[][] string string[] string[][]`)
	returnTypes = append(strings.Fields("void_stdout void_inplace Object[]"), paramTypes...)
)

func checkTypes(s *harness.Schema) error {
	if s == nil {
		return nil
	}
	for _, p := range s.Params {
		if !slices.Contains(paramTypes, p.Type) {
			return fmt.Errorf("unsupported parameter type '%s'", p.Type)
		}
	}
	if s.ReturnType != "" && !slices.Contains(returnTypes, s.ReturnType) {
		return fmt.Errorf("unsupported return type '%s'", s.ReturnType)
	}
	return nil
}
