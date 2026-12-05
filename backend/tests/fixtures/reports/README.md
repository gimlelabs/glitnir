# Paired reporter fixtures

`LegacyProjectReport.lean` is the unchanged reporter suffix from Glitnir commit
`c80446c67c3f1120ba96d663e9240d14006734b6` (PR #17). Tests append it to the
installed canonical AxiomReport prefix, then compare every JSON field from
separate fresh processes with the paired reporter on the exact same module bytes.
Do not update this oracle to mirror the paired implementation.

`ForgeModule.lean` changes only test-owned module import headers. It exercises
ordered import/flag equality and direct/indirect own-module rejection before a
shared dependency base can be used. It is never packaged or used by the checker.
