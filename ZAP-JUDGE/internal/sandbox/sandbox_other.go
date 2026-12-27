//go:build !linux

package sandbox

import (
	"context"
	"errors"
)

// The sandbox needs Linux. These stubs let the rest of the judge build elsewhere.

var errLinuxOnly = errors.New("sandbox: only supported on Linux")

type Sandbox struct{}

func RunChild()                                              {}
func New(dir string) (*Sandbox, error)                       { return nil, errLinuxOnly }
func (s *Sandbox) MemoryMethod() string                      { return "none" }
func (s *Sandbox) TempDir() (string, error)                  { return "", errLinuxOnly }
func (s *Sandbox) Run(context.Context, Spec) (Result, error) { return Result{}, errLinuxOnly }
