# Compatibility record sets

Each directory under `records/` is one frozen record set: the sidecar files a
real Glitnir build (never the current source tree) wrote for the same small
notebook, plus the exact project it checked. Tests read these files to prove
that later code still reads data saved by earlier builds. Tests never
regenerate them.

The corpus is a dependency-free Lake project (`lakefile.toml`, `lean-toolchain`,
`Compat.lean`, `Other.lean`, `assets/figure.png`). `Compat.lean` is
byte-identical in every set; only `lean-toolchain` differs, because each build
supports exactly one Lean version. Its declarations and the statuses a check
reports for them:

| Declaration | Status |
| --- | --- |
| `checked_claim` | `checked` |
| `admitted_claim` | `admitted` |
| `assumed_claim` (uses `axiom compat_axiom`) | `assumptions` |
| `example : 2 * 3 = 6` | `checked`, with `"example": true` |
| `example : Nat` | not a claim (`non_claims`) |

The example claim is stored under a checker-generated name
(`_private.Compat.0._glitnir_example_792` in every set) that moves with its
position, so tests match it by `"example": true` and its statement, never by
name.

The notebook also holds prose (headings, inline math, a link, an image, a
folded section) and one `@view`, `@evidence` and `@decide` directive, which a
core-only check reads as ordinary Lean comments.

## Sets

- `records/dev-build-0.1.9/`: written with Lean 4.35.0 by an unpublished local
  development build labelled 0.1.9 (SHA-256 `ba0d8abb…34d2`). It is not a
  release. It is kept because it is the oldest writer that was available
  offline. Holds `Compat.glitnir.json`.
- `records/glitnir-0.2.3/`: written with Lean 4.36.0 by the Glitnir 0.2.3
  release-candidate wheel (unpublished, and it will not be published; its
  assets were verified against the candidate manifest). Holds `Compat.glitnir.json` and the
  proof-observation sidecar `Compat.glitnir-observations.json`.
- `records/glitnir-0.2.3-provider/`: written by the same 0.2.3 candidate wheel,
  with the frozen sample provider (`../sample_provider/`) installed beside it.
  Its `Compat.glitnir.json` holds the same check's claims plus one entry in each
  of `evidence`, `decisions`, `views`, `evidence_failures` and
  `decision_failures`. The candidate's own notebook service wrote those
  sections through the routes the editor uses: it ran the evidence and the
  decision, drew the view, and then, in a second service started with
  `GLITNIR_SAMPLE_PROVIDER_FAIL=1`, ran the evidence and the decision again,
  which the provider refused. A failure saved after a success keeps both, so
  each failure section holds that refusal beside the success. The decision's
  block was checked by the candidate's kernel check. `provenance.json` names
  both wheels and how each section was written.

`glitnir-0.2.3-provider` is a variant of the 0.2.3 set, not additional
release coverage: it was written by the same wheel and adds only the provider
sections. Each set holds its own copy of the corpus project on purpose, so a
set stands alone as exactly what its build checked; `Compat.lean` is pinned
identical across sets by a test.

Glitnir 1.0 is the first public release. The existing sets were written by
pre-release builds (a local development build labelled 0.1.9 and the 0.2.3
candidate, which will not be published) and guard data written before 1.0 in
the same format. A set written by the 1.0 release candidate is added once
that candidate exists, as the first use of "Adding a set" below; from then
on, every release adds its own set.

Each set's `provenance.json` names the wheel by file name and SHA-256, what is
known about the `source` revision it was built from, whether the wheel is
`retrievable` (with a one-line `retrieval_note` saying where it is kept), its
dated `release_status` ("as of DATE, ..."), the toolchain, the generation date
and the command. A set written with a provider also names the provider wheel
and its SHA-256. The wheels of the sets so far are not publicly downloadable;
they are kept in the owner's private migration-evidence archive.

Each set's `SHA256SUMS` (the `sha256sum` format, sorted by path) pins every
other file of the set byte for byte; `tests/test_compat_fixtures.py` fails on
a changed, missing or unlisted file, and the digest of each `SHA256SUMS` is
pinned in that test too. `.gitattributes` marks `records/` and `derived/`
`-text`, so git never converts line endings in them.

`derived/` holds files made from a frozen set by a documented edit rather than
by a build; see `derived/README.md`.

## Frozen

The files in a set are never edited or replaced, not even to reformat them;
`provenance.json` and `SHA256SUMS` are part of the set. A new release or build
may add a set in a new directory; an existing set stays as it was written.
`generate.py` refuses to write into a directory that already holds a
`provenance.json`.

## When a frozen test fails

A failing test over these sets, or over `../sample_provider/`, means the 1.x
compatibility contract is broken: current code no longer reads what an earlier
build wrote, or no longer serves the frozen provider. There are two allowed
outcomes:

1. Fix the reader, so the frozen data reads as before.
2. Document the break and take a major-version decision: the break goes in
   the release notes, and it ships only in 2.0.

Never edit, regenerate or replace a fixture to make a test pass. Never weaken a
frozen assertion without an explicit "contract change" note in the pull
request that says which promise changed and why. A new record format gets a
new set beside the old ones, plus a migration test that reads the old sets
with the new code.

## Requirements and known limits

- Offline: the generator installs wheels with `uv pip install --no-index
  --no-deps`, so the core wheel (and the provider wheel) must already be on
  disk, with digests matching `WHEELS` (and `../sample_provider/SHA256SUMS`).
- Python 3.12 through uv: the throwaway venv is made with `uv venv --python
  3.12 --no-python-downloads`, so a Python 3.12 that uv can find must be
  installed.
- The Lean toolchain the wheel supports, installed with elan before the run,
  for example `elan toolchain install leanprover/lean4:v4.36.0` for 0.2.3 and
  `elan toolchain install leanprover/lean4:v4.35.0` for the 0.1.9 build.
- The platform sandbox the wheel's checker uses: bubblewrap (`bwrap`) on
  Linux, Seatbelt (`sandbox-exec`) on macOS.
- Timeouts: `lake build` 600 s; the wheel's check (and observation) 1800 s;
  the provider service 120 s to start, 300 s per request, and 1800 s for each
  evidence, decision or view run.
- One Lean job at a time: the check takes the per-user Lean slot.
- An old wheel may have different internals from the current tree: the
  runner imports `glitnir.lean.artifact_store`, `replay_cache`,
  `fingerprint`, `project_checking` and `glitnir.notebook.check_records` by
  their 0.2.3 names. Before writing a set, probe the wheel: install it into a
  throwaway venv (`uv venv --python 3.12`, then `uv pip install --no-index
  --no-deps WHEEL`), read the one Lean version it supports (today
  `glitnir.lean.project_inspection.TOOLCHAIN`), and do a probe run of the
  generator into a scratch directory outside `records/`. Adapt the runner
  only if the probe fails, and say so in the set's notes.
- `generate.py` refuses a `WHEELS` entry whose `lean`, `source`,
  `retrievable` or `retrieval_note` is still None, and asks for that probe.

## Naming

A set's directory is `<channel>-<version>[-<variant>]`: `glitnir-<version>`
for a release candidate or a release, and `dev-build-<version>` for an
unpublished development build. A variant (such as `-provider`) is another
set written by the same wheel with something added; it is not additional
release coverage.

## Adding a set

Every release, starting with the 1.0 release candidate, adds its own set:

1. Add the wheel to `WHEELS` in `generate.py`: file name, SHA-256, the one
   Lean version it supports (probe it, see above), `source`, `retrievable`,
   `retrieval_note` and `release_status`.
2. Probe-run the generator into a scratch directory, then run it into
   `records/<channel>-<version>[-<variant>]/` (commands below).
3. Run `tests/test_compat_fixtures.py`, whose machine-text test fails on any
   local path, temporary directory, server or user name; inspect every file
   by eye as well.
4. Check that the generator wrote `SHA256SUMS` beside the set's other files.
5. Add the set to `COMPAT_SETS` in `tests/conftest.py` (every parametrized
   compatibility test reads it), the SHA-256 of its `SHA256SUMS` to
   `SUMS_SHA256` in `tests/test_compat_fixtures.py`, and the set to any other
   test it should be read by.
6. Commit the set, its `provenance.json` and `SHA256SUMS`, and the test
   changes together, naming each path explicitly.

## Generating a set

`generate.py` verifies the wheel's SHA-256 against its own table, refuses an
entry nobody has probed yet, installs the
wheel into a throwaway venv (`uv`, no index, no dependencies), writes the
project into a temporary directory, builds it with `lake`, and runs that wheel's
own `check_project`, `environment_fingerprint`, `records_from_check` and
`save_records` (and, with `--observation`, `trace_file` and `save_observation`).
With `--provider-wheel`, it verifies that wheel against
`../sample_provider/SHA256SUMS`, installs it beside the core wheel and, after
the check, serves the project with the core wheel's own notebook service (what
`python -m glitnir.notebook serve` runs) to write the provider sections, as
described for `glitnir-0.2.3-provider` above; it refuses to write the set
unless each of those sections holds exactly one entry and both failures were
saved as refusals. The service keeps its caches in the temporary directory,
as the check does. It needs the matching Lean toolchain installed with elan
and the platform sandbox. Run one Lean job at a time. From the repository
root:

```sh
python backend/tests/fixtures/compat/generate.py \
  --wheel WHEEL_DIR/glitnir-0.1.9-py3-none-any.whl \
  --out backend/tests/fixtures/compat/records/dev-build-0.1.9 \
  --toolchain 4.35.0

python backend/tests/fixtures/compat/generate.py \
  --wheel WHEEL_DIR/glitnir-0.2.3-py3-none-any.whl \
  --out backend/tests/fixtures/compat/records/glitnir-0.2.3 \
  --toolchain 4.36.0 --observation

python backend/tests/fixtures/compat/generate.py \
  --wheel WHEEL_DIR/glitnir-0.2.3-py3-none-any.whl \
  --out backend/tests/fixtures/compat/records/glitnir-0.2.3-provider \
  --toolchain 4.36.0 \
  --provider-wheel backend/tests/fixtures/sample_provider/glitnir_sample_provider-1.0.0-py3-none-any.whl
```

It writes the set's `provenance.json` and then its `SHA256SUMS`. To add a set
for another build, follow "Adding a set" above.
