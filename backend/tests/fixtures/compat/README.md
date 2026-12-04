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
(`_private.Compat.0._glitnir_example_792` in both sets) that moves with its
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
  release-candidate wheel (a draft, unpublished; its assets were verified
  against the candidate manifest). Holds `Compat.glitnir.json` and the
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

The published releases are 0.1.18 and 0.2.1, from the old repository. Their
wheels were not available offline when this corpus was created, so they have
no set yet. `generate.py` already lists their SHA-256 digests: once a wheel is
fetched and its digest verified, add its set with the command below, into
`records/glitnir-VERSION/`.

Each set's `provenance.json` names the wheel by file name and SHA-256, its
`release_status`, the toolchain, the generation date and the command. A set
written with a provider also names the provider wheel and its SHA-256.

## Frozen

The files in a set are never edited or replaced, not even to reformat them. A
new release or build may add a set in a new directory; an existing set stays
as it was written. `generate.py` refuses to write into a directory that
already holds a `provenance.json`.

## Generating a set

`generate.py` verifies the wheel's SHA-256 against its own table, installs the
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

To add a set for another build, make sure its wheel's file name, SHA-256,
Lean version (if known) and release status are in `WHEELS` in `generate.py`,
generate into a new directory, and inspect every file for local paths, user
or host names before committing.
