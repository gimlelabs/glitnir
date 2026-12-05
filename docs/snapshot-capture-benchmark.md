# Snapshot capture: pinned parent handles

Each captured file previously reopened every input ancestor. A full
Mathlib capture made over one million directory opens. Capture now reuses
up to 32 pinned parent handles, retaining directory identities through
eviction and checking live bindings before returning the snapshot.
File contents are freshly opened and hashed on every capture.

## Method

- Baseline: `3ab7a48772d10e8f3492240d2ffec735b49c3ee8` (PR #16).
- Candidate checker source: `2b7bdb76e2abdaf39b1f740c2a0008ff7c27ec21`.
- Installed wheel SHA-256: `32a34387ff1266167d684fc7e345b4d94d56f2580eb4b207d510e2d64c835ce2`.
- Only `glitnir/lean/project_snapshot.py` differs between the installed
  baseline and candidate packages; all Lean helpers are identical.
- Lean 4.36.0, Python 3.12.16, macOS 27.2.1, Apple M2, eight CPUs, 24 GB RAM.
- Prepared seven-theorem, 29-line notebook importing all Mathlib;
  Mathlib revision `fc4f59e577feb1a4956671bc04ac18aaaf8cd842`.
- Same isolated warm artifact store and exact validated import replay
  record throughout. Every phase captures the same 68,653-file input map
  and 9,042,995,548 snapshot bytes, uses 58,539 existing blobs, and adds zero
  artifact bytes. The capture-only snapshot identities also match.
- Normal byte hashing, sandbox, independent replay, deadlines, memory
  settings and cancellation remain enabled; no Lean thread-count override.

Capture-only runs include an identical lightweight `os.open` counting
wrapper on both versions. Their timer covers production capture, including
the candidate’s final binding checks; it excludes inspection, input-map
recording and temporary-tree cleanup. The full checks have no open-count
wrapper or cProfile instrumentation.

## Capture-only comparison

| Run | Capture seconds | Directory opens | File opens |
| --- | ---: | ---: | ---: |
| Baseline before | 51.668 | 1,119,129 | 68,655 |
| Candidate | 37.600 | 5,414 | 68,655 |
| Baseline after | 49.272 | 1,119,129 | 68,655 |

Directory opens fall by about 99.5%, with the same file opens and captured
bytes. Counted timings include wrapper overhead proportional to open count;
the uncounted capture stages below corroborate the direction of the result.

## Full Mathlib checks

| Run | Capture seconds | Checker seconds | Theorems checked |
| --- | ---: | ---: | ---: |
| Baseline before | 49.845 | 252.211 | 7/7 |
| Candidate | 41.589 | 214.492 | 7/7 |
| Baseline repeated after wake | 49.368 | 161.567 | 7/7 |

Every full run reports `imports cached` and independently kernel-replays
the notebook’s own declarations. The checker time includes input-map
recording; it excludes service-level full-fingerprint calls, queueing and
UI rendering. It is not editor Check latency. Other Lean stage durations
varied substantially: the candidate total falls within the wide baseline
range. These totals do not establish an end-to-end speedup; baseline
variation is larger than the observed capture gain.

The original final baseline detected a 20-minute computer sleep during
capture. Its successful result is retained as correctness evidence and
excluded from performance comparisons. The baseline was repeated after
wake; a sleep-inclusive monotonic watch covers that entire repeat.
Independent start/end timestamp checks find no corresponding sleep gap
in the selected earlier baseline or candidate.

## Verification and limits

Three actual-input comparisons matched all captured bytes. Lake build-input
provenance remains **Unverified**, as required by the existing policy.

- Comparison 1: 20.771s, `inputs_match=True`.
- Comparison 2: 4.111s, `inputs_match=True`.
- Comparison 3: 4.146s, `inputs_match=True`.

This is one sequential comparison on a contended host, not a statistical
speedup estimate or a quiet-machine benchmark. Host load, swap pressure
and OS file-cache state vary. Artifacts and replay records are warm;
first-use import replay and large theorem-heavy notebooks are separate
workloads. The repeated baseline follows the sleep interruption, which
further limits temporal control. No global performance guarantee is made.

Local validation: 2,501 backend tests pass, 112 prerequisite/platform
tests skip, and coverage is 92.73%. Black, isort, flake8, mypy and whitespace
checks pass. Nineteen path-safety tests cover reuse, symlinks/nonregular
files, directory replacement during open/while cached/after eviction,
successful eviction, fresh leaf bytes, resource bounds, cancellation,
deadlines and descriptor cleanup. The final-parent-replacement regression
fails on the baseline and passes on the candidate.

All selected post-prune benchmark drivers exit successfully without owned process
survivors. The 10 GiB disk floor remains enabled. Local review artifacts
retain wheel/script hashes, actual input maps, stage timings, resource
receipts, the excluded sleep run and the repeated baseline’s sleep watch.

- `full-baseline-before` host one-minute load min/median/max: 3.1/9.0/19.6.
- `full-candidate` host one-minute load min/median/max: 12.7/14.5/22.0.
- `full-baseline-after-awake` host one-minute load min/median/max: 18.1/19.5/25.5.
