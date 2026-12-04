# Frozen sample provider

`glitnir-sample-provider` 1.0.0 is a minimal provider package. It is the old
consumer of Glitnir's provider interfaces: the `glitnir.providers` entry point
and `ViewProvider`, `EvidenceProvider`/`EvidenceRequest` and
`DecisionProvider`/`DecisionRequest` in `glitnir/providers/__init__.py`. Its
wheel was built once and is checked in, so later core changes are tested
against a provider that was not written for them.

## Frozen

`glitnir_sample_provider-1.0.0-py3-none-any.whl` is never rebuilt, replaced or
edited within 1.x, and neither is its source in `src/`, not even to reformat
it. `SHA256SUMS` holds the wheel's digest. `tests/test_compat_provider.py`
checks the wheel against that digest and the checked-in source against the
wheel's one module. This directory is excluded from black, isort and flake8
on purpose (`backend/pyproject.toml`, `backend/.flake8`), so that a new
formatter release never asks for a change; its source must not be
reformatted. If the core can no longer serve this wheel, that is a
break of the 1.x provider interfaces, not a reason to rebuild it. A provider
written for a later contract goes in a new directory. `.gitattributes` marks
this directory `-text`, so git never converts its line endings.

A failing test over this wheel follows the policy in
`../compat/README.md` ("When a frozen test fails"): fix the core, or document
the break and take a major-version decision. Never edit the fixture, and
never weaken a frozen assertion without an explicit "contract change" note in
the pull request.

## What it provides

The entry point `[glitnir.providers] sample = glitnir_sample_provider:providers`
returns three providers, all named `sample`:

- a `ViewProvider` for the view kind `samplebox`, whose command prints one
  fixed SVG after the marker `sampleView:`;
- an `EvidenceProvider` for the verb `samplecount`, which takes no options and
  whose command prints the fixed JSON `{"counts":[1,2,3]}` after the marker
  `sampleEvidence:`; `compute` turns it into one fixed `glitnir.evidence/v1`
  snapshot;
- a `DecisionProvider` for goals of the kind `sample`: for `sample True` it
  proposes `theorem <name> : True := True.intro`, and for any other goal it
  returns a fixed `unknown` outcome.

Each Lean command is `#eval IO.print "…"`, which elaborates on Lean's core with
no imports; the providers declare no imports and an empty preamble. The wheel
requires only `glitnir>=0.2.3,<2` (its metadata spells it `glitnir<2,>=0.2.3`).
Its output is deterministic and it does no I/O.

## Failing on purpose

The provider reads one environment variable, `GLITNIR_SAMPLE_PROVIDER_FAIL`,
when `compute` or `decide` is called. Set to `1`, both raise
`ValueError("The sample provider was asked to fail.")`, a fixed message naming
no path, which Glitnir saves as a `refused` failure. Otherwise it behaves as
described above. That is how the failure sections of
`../compat/records/glitnir-0.2.3-provider/` were written.

## How the wheel was built

Once, offline, with hatchling 1.33.0 from uv's cache, in a temporary copy of
`pyproject.toml` and `src/`:

```sh
cp -R pyproject.toml src "$COPY"
cd "$COPY"
uv build --offline --wheel --out-dir "$OUT"
```

The wheel was then copied here and its digest written with
`shasum -a 256 glitnir_sample_provider-1.0.0-py3-none-any.whl > SHA256SUMS`.
Hatchling dates every file in the archive 2020-02-02, and the archive holds
no path, user or host name.

## Record set

`../compat/records/glitnir-0.2.3-provider/` holds what the Glitnir 0.2.3
candidate's own notebook service saved when it served the compatibility
notebook with this wheel installed; see `../compat/README.md`.
