// Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Package testservermutant says which mutant is on, for mutation testing.
//
// mutate.py copies this package into a throwaway copy of a Go library and
// go-mutant-schemata builds every mutant into that copy. Each mutated spot runs
// its changed code only when On(<its id>) is true, so one build and one running
// server can test every mutant in turn. Id 0 means no mutant.
package testservermutant

import (
	"os"
	"strconv"
	"sync/atomic"
)

var on atomic.Int64

func init() {
	// A process that tests one mutant can name it in TESTSERVER_MUTANT.
	id, _ := strconv.ParseInt(os.Getenv("TESTSERVER_MUTANT"), 10, 64)
	on.Store(id)
}

// On reports whether the mutant with this id is on.
func On(id int) bool { return on.Load() == int64(id) }

// Set turns on the mutant with this id, and every other mutant off. 0 turns them all off.
func Set(id int) { on.Store(int64(id)) }
