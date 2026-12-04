# Saved-result freshness verification

Status: implemented on the freshness branch for review, separately from reader
compatibility work. This does not declare 1.0 ready or change release artifacts.

Fingerprint v6 binds the explicit check's actual captured input map, stored in
`<Notebook>.glitnir-inputs.json`. Reading a saved result compares actual captured
artifact, toolchain, source and configuration bytes and bounded inventory guards;
it does not execute Lean, Lake or project code. Trace normalization remains
unchanged: absolute captions, logs and synthetic flags never enter the identity.

## Supported currentness boundary

A definite captured-byte difference is **Out of date**. Missing/foreign/malformed
maps, unsafe paths, races, budget exhaustion and unsupported provenance are
**Unverified**, with the saved proof verdict retained as history.

All Lake preparation is currently unverified, even when captured bytes match.
Compiled-byte equality cannot prove that an artifact was built from the current
source or every external build input. In particular, hashing `include_str` data
when a check starts would incorrectly rebaseline an old artifact onto new data.
Arbitrary Lean metaprogramming also prevents a complete static I/O inventory.
Build-time input attestations and resolver provenance are future work; no token
denylist or inferred build-directory convention stands in for them here.
Toolchain-only checks can be Current under the existing trusted installed Lean
boundary. This is intentionally conservative for Lake/Mathlib notebooks.

Older v5 records remain readable history and acquire no verified v6 currentness.
A map is freshness metadata, not proof authority. Saved-source prefix matching, independent kernel replay and replay-cache
acceptance remain. Supported toolchain-only currentness additionally binds the
whole saved file, since an elaborator can read its own later text. A partial
recheck cannot grant its latest map to later carried results from another check.

## Real Lean regressions

The disposable fixture builds:

```text
Example.lean -> Example.Helper -> Example.Leaf -> payload.txt (include_str)
```

Each test saves an actual successful independent check. Initially captured bytes
must match, while Lake build provenance is explicitly Unverified. No random
unknown-state nonce is used as invalidation evidence; comparisons use the stable
identity, actual artifact hashes and saved preview status.

| Case | Mutation | Required result | Positive control |
| --- | --- | --- | --- |
| F1: transitive rebuild | Change data, rebuild only Leaf, restore data to isolate the artifact change. Helper's trace stays unchanged. | Stable identity changes; saved claim is stale; a new check refuses the old claim. | Rebuild Helper; saved claim remains stale. |
| F2: embedded input | Change payload without rebuilding any import. | Captured compiled bytes match, but result remains Unverified. A new successful check over those old artifacts must also remain Unverified. | Rebuild imports; actual artifact change is stale and the old theorem is refused. |
| F3: artifact/trace mismatch | Replace Helper's actual importable artifacts using an alternate build, retain original source/trace. | Stable identity changes; saved claim is stale; an explicit check refuses it. | Replacing the direct trace also stays stale. |
| Supported boundary | Independently check a loose toolchain-only theorem. | Saved claim is Current after verifying the captured inputs. | Unit controls cover touch/no-op, changed bytes with restored mtime, and relocation. |

A safe explicit refusal is either a positioned error withholding the old theorem
or rejection of an inconsistent prepared build. Timeouts, cancellation and
sandbox failures are not refusal evidence. All mutation files, sidecars and
stores belong to disposable test directories.

## Validation and timing

Use the installed wheel and supported Lean with a functioning platform sandbox:

```sh
GLITNIR_REQUIRE_PROJECT_INSPECTION=1 GLITNIR_TEST_PROOF_TRACE=1 \
  .venv/bin/python -m pytest -v backend/tests/test_freshness_reproductions.py
.venv/bin/python backend/scripts/measure_freshness.py PATH/Notebook.lean
```

Live gates make skipped Lean tests fail. Use separate private `TMPDIR` namespaces
for concurrent suites: worktrees/environments do not isolate the UID-wide Lean
slot. Do not remove another worker's lock. The benchmark reports first-process
and repeated comparisons, file count, actual hashed bytes, status and peak RSS.
It neither flushes the OS file cache nor runs Lean. A quick Unverified response
with zero compared files is not evidence of full-input comparison performance.

## Measured first-open cost and review

The [raw measurement](freshness-first-open.json) is a contended failure-path
measurement on an 8-core, 24 GiB Apple Silicon Mac, Python 3.12.16 / Lean 4.36.0.
It is not a normal-load baseline or complete editor-opening measurement. Other
Lean builds drove load averages from 55.65 to 138.52 during the run; OS caches
were not flushed. The JSON pins the measured wheel, source and input-map digests.

| Open | Wall seconds | Actual hashed bytes | Files compared | Outcome |
| --- | ---: | ---: | ---: | --- |
| First process open | 91.062 | 2,723,289,017 | 12,958 | Unverified: final consistency inventory exceeded the budget. |
| Repeated open | 94.565 | 0 | 12,958 | Unverified: consistency comparison exceeded the budget. |
| Repeated open | 93.001 | 0 | 12,958 | Unverified: final consistency inventory exceeded the budget. |

Peak Python RSS was 43.33 MiB. The cache avoided repeated byte reads, but full
metadata/inventory rechecks still do work proportional to the captured inputs.
Budget exhaustion correctly grants no Current status. These measurements do
**not** qualify launch latency; repeat on a quiet machine and on representative
Mathlib inputs. Pending/background comparison or a smaller authoritative capture
inventory may be needed before shipping synchronous full-inventory polling.
Do not replace it with guessed paths, incomplete input scans or stale stat caches.

Three-role review covered correctness, filesystem safety and performance. It
removed inferred embedded-data provenance, retained stale carried claims,
hardened directory-confined publication, bounded cancellation throughout map
recording, added exact-map per-request comparison reuse, and required full-source
binding for supported loose files. Kernel replay and cache proof authority are
unchanged. Complete test counts and remaining CI/qualification are recorded in
the review PR; representative Mathlib/platform/reader qualification and normal-load
latency remain launch gates.
