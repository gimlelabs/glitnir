# Saved-result freshness reproductions

Status: characterization work for the 1.0 contract. These tests intentionally
exercise the documented v5 gaps. Passing them means the current limitation was
reproduced; it does not mean the limitation was fixed or accepted for 1.0.

The fast environment fingerprint reads source and Lake build identities without
reading compiled module files. An explicit check separately captures and hashes
the actual files used by Lean and independently kernel-checks its inputs.

## Disposable project and observations

The fixture in `backend/tests/conftest.py` builds a three-module project:

```text
Example.lean -> Example.Helper -> Example.Leaf -> payload.txt (include_str)
```

`payload.txt` initially contains `before`. The notebook proves that the helper's
string equals `before`. Each test saves a real successful independent check and
reopens the preview when inspecting its saved claim status. All builds, file
replacements, sidecars and caches belong to disposable test directories.

| Case | Mutation | Characterized fast result | Positive control |
| --- | --- | --- | --- |
| F1: transitive rebuild | Change the embedded data and rebuild only `Example.Leaf`. Its artifact and trace change; the directly imported helper's trace stays unchanged. | The environment digest and saved claim's current flag stay unchanged. A new explicit check must refuse the old claim. | Rebuilding the helper changes its trace; the old saved claim becomes stale. |
| F2: embedded input | Change `payload.txt` without rebuilding the imports. No Lean source or compiled import changes yet. | The fast digest and saved current flag stay unchanged despite changed build input. This is a dependency-preparation gap, not evidence that the old compiled import changed. | Rebuilding leaf and helper changes the direct build identity; the saved claim becomes stale, and a new check must refuse the old claim. |
| F3: artifact/trace mismatch | Build an alternate helper that returns `after`, and replace the original helper's actual importable artifacts while retaining the original source and trace. | The fast digest and saved current flag stay unchanged. A new explicit check must refuse the old claim. | Replacing the direct trace with the alternate build's trace changes the digest and makes the old saved claim stale. |

F3's positive control isolates the trace's role; copying a trace is not a
recommended project-repair procedure. Rebuild a real project from its intended
sources instead. F1/F2 use a missing leaf artifact to force rebuilding the changed
embedded input, independently of whether Lake schedules `include_str` rebuilds.

A checked prefix with the old theorem explicitly withheld is a safe refusal;
`checked_snapshot` alone does not mean every theorem passed. The tests require
the old theorem not to be checked and a positioned theorem-elaboration error
that identifies the affected goal, without depending on the tactic's wording.
F1/F3 may instead refuse the inconsistent helper's prepared build during Lake
dependency inspection, before elaborating the theorem. Timeouts,
cancellation and sandbox failures do not count as successful refusal evidence.

## Running the reproductions

Use the installed backend wheel from this source, its existing test dependencies,
Lean 4.36.0 and a functioning platform sandbox, as in DEVELOPMENT.md. From
`backend/`, with the compatible environment at the repository root:

```sh
GLITNIR_REQUIRE_PROJECT_INSPECTION=1 GLITNIR_TEST_PROOF_TRACE=1 \
  ../.venv/bin/python -m pytest tests/test_freshness_reproductions.py \
  -v -rA --junitxml=/tmp/glitnir-freshness-reproductions.xml
```

Without the explicit live-test gate the tests skip; that is not reproduction
evidence. CI selects these `test_live_` tests in its existing live job, where a
skip fails. No private provider, external corpus, network fetch or sandbox bypass
is needed.

Coordinate these runs with other local checks and backend suites: Glitnir's
execution lock is shared by processes with the same UID and temporary directory.
Separate worktrees/environments do not isolate it. For independent test runs,
use a private temporary namespace inherited by every child process, or run
serially. Do not remove another worker's lock to force progress.

## Disposition for 1.0

These are characterization assertions, not a request to preserve missed
invalidation. Replace the affected assertions with stale/unverified-result
regressions when detection is fixed. Keep the actual-artifact mutations,
independent-check comparisons and supported-build positive controls.

The proposed [1.x contract](1.x-compatibility.md) requires either detecting these
states or explicitly narrowing currentness semantics and implementing that
distinction in the user-facing status and documentation. This change does not
alter fingerprint v5, saved formats, checker behavior or a release candidate.
