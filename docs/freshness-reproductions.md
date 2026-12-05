# Saved-result freshness verification

Status: implemented on `main` (fingerprint v6). This does not declare 1.0 ready
or change release artifacts.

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


## Cost reduction before merge

The [paired follow-up measurements](freshness-first-open-optimized.json) alternate
baseline/optimized/optimized/baseline processes over the same source and input-map
digests. Each process hashes all 2,723,289,017 bytes on its first comparison; each
repeat hashes zero bytes. Every comparison fully matches all 12,958 files.

| Reader | First process comparison | Repeated comparison median |
| --- | ---: | ---: |
| PR initial implementation | 8.494–10.326 s | 5.632 s |
| Reused directory descriptors + relative-name inventory | 2.150–4.680 s | 0.868 s |

These are shared-Mac measurements after the large competing Lean builds ended
(load averages 3.28–4.02), not a pristine quiet-host or cold-disk claim. The first
process range remains sensitive to OS caching and background activity. Warm
comparison is about 6.5 times faster in these paired runs. Python profiling found
977,105 `open` calls across two baseline comparisons and substantial repeated
`Path.relative_to` work. The optimized reader opens parents through a per-comparison
32-descriptor LRU, retains bounded ancestor identities, and verifies child bindings
before ancestors at completion. Inventory scans compose portable relative names
directly. Symlink refusal, byte hashes, ctime-aware digest reuse, mutations,
budgets, cleanup and the persisted v6 identity remain unchanged.

The `helpers` CI job now measures the same operation on its own runner after
helper elaboration ends. It captures installed toolchain bytes into a disposable
fixture without creating any proof verdict, then benchmarks in a separate fresh
process and retains the JSON artifact. A partial comparison cannot qualify timing.
Use dedicated-runner evidence with green CI before merging; the Mac data alone
is not the requested isolated-machine qualification.

Remaining cost is explicit: first-process verification still reads the complete
capture, and repeated comparisons still inspect every file. For further launch
responsiveness, move comparison off the snapshot request path with an explicit
pending/Unverified state, cancellation and bounded coalescing. A smaller capture
inventory needs authoritative access/provenance evidence; inferred trace paths
or a time-based cache cannot replace actual input validation. Representative
Mathlib bytes and multiple open notebooks still need qualification.


## Linux vendor layout and supported positive controls

The first isolated Linux measurement found a real support boundary:
`libLLVM-23.so` in Lean's vendor distribution is a symlink. Production then
stayed Unverified; links inside the toolchain are now compared by their target
(below). The [raw stock-layout result](freshness-linux-vendor-links.json)
reported 2.741 seconds initially and 0.840/0.847 seconds on repeats at load 1.07,
but stopped at that link. Those numbers do not qualify complete-input latency.

The full-match CI benchmark and native positive controls now use a disposable
materialized-toolchain copy: the genuine Lean/Lake binaries and capture-selected
library bytes are copied, with links materialized and originals left intact.
No fingerprint rule, proof verdict or runtime rejection is stubbed for these
controls. Negative link tests still require Unverified. The complete-input
benchmark artifact must be labelled **materialized-toolchain positive control**;
it does not by itself qualify a stock linked Linux installation. Comparison now
follows a link inside the installed toolchain once and compares the bytes it
points to; a link that leaves the toolchain, and any link among project inputs,
stays Unverified (`test_toolchain_links_inside_the_toolchain_compare_their_target`).

Native provider regressions preserve real computed evidence and the
kernel-checked candidate verdict and type. Before a check records the inputs they
are not compared; once recorded inputs match but provenance is unverified, they
are marked Unverified and the candidate stays acceptable.


## Isolated-runner complete-input timing

The [retained full-match result](freshness-first-open-isolated.json) is from
[CI run 47342769299](https://github.com/gimlelabs/glitnir/actions/runs/47342769299),
commit `1b9840191d40d11b9ba6ad5178eb6a56cef91b42`. On the helpers job's separate
four-CPU Linux runner, after helper elaboration and with no competing test/build
process, it measured **2.584 seconds** for the first process comparison and
**0.749 / 0.769 seconds** for repeated comparisons. All **12,991 files** matched.
The first comparison hashed **2,801,512,030 bytes**; repeats hashed zero bytes.
Load averages were 1.56–1.60; peak Python RSS was 59,592,704 bytes.

This is the **materialized-toolchain positive control** described above. The
source/map digests, environment, outcomes and byte counts are retained in the
JSON. A fresh process does not imply cold disk: fixture preparation warmed OS
caches, which were not flushed. These numbers measure input verification, not
the complete editor opening path, and do not qualify stock Linux vendor links
or representative Mathlib inputs. Together with the paired Mac runs they support
keeping the directory-walk optimization; further responsiveness work should
remove full comparison from synchronous preview requests.
