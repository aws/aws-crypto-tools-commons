// Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Which mutant is on, for mutation testing.
//
// mutate.py adds this file to a throwaway copy of a .NET library, and net-mutant-schemata builds every
// mutant into that copy. Each mutated spot runs its changed code only when On(<its id>) is true, so one
// build and one running server can test every mutant in turn. The server finds this class by name and
// calls Set. Id 0 means no mutant, and no spot has it.

namespace TestServerMutant
{
    public static class MutantSwitch
    {
        private static int active = int.TryParse(System.Environment.GetEnvironmentVariable("TESTSERVER_MUTANT"), out var id) ? id : 0;

        public static bool On(int id) => id != 0 && System.Threading.Volatile.Read(ref active) == id;

        public static void Set(int id) => System.Threading.Volatile.Write(ref active, id);
    }
}
