package flaky

import (
	"errors"
	"os"
	"testing"
)

func TestAlternates(t *testing.T) {
	state := os.Getenv("FLAKY_FIXTURE_STATE")
	_, err := os.Stat(state)
	if err == nil {
		if err := os.Remove(state); err != nil {
			t.Fatal(err)
		}
		t.Fatal("intentional failure on alternate attempts")
	}
	if !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	if err := os.WriteFile(state, nil, 0600); err != nil {
		t.Fatal(err)
	}
}

func TestAlwaysPasses(t *testing.T) {}

func TestSkipped(t *testing.T) {
	t.Skip("intentional skip")
}
