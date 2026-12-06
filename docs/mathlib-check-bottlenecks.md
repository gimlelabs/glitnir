# Mathlib checking after paired reporting

Measured on 6 December 2026 against merged PR #18,
`a704bbeeb5cd57f4d378a664da7abd224283dba7`. The installed runtime matches all 72
Python/Lean source files in that merge. This is profiling evidence and a plan;
no checker behavior or safety checks change here.

## Method and validity

Three sequential runs used the same installed wheel and prepared 29-line,
seven-theorem notebook importing full Mathlib at
`fc4f59e577feb1a4956671bc04ac18aaaf8cd842`: plain before, one cProfile/native-stack
sampling diagnostic, then plain after. Hardware/runtime were Apple M2, eight CPUs,
24 GiB RAM, macOS 27.2.1, CPython 3.12.16 and Lean 4.36.0.

All runs retained normal hashing, sandboxing, independent own-module kernel
replay, the warm validated import-replay record, default Lean threads, the
16,384 MB Lean limit and the 10 GiB disk floor. The same private artifact store
was reused. Only owned Lean processes were sampled; no stack sampling or cProfile
ran in the plain controls. Coarse Python/native spans were present in all runs.

Each run checked 7/7 theorems, retained the same 68,653-file input map and
9,042,995,548 snapshot bytes, and produced identical complete reporter JSON after
replacing only the private check-directory prefix. Input identity remained
`6dd3c52e26c33d9a6791f42627507de94e108c57dbfd76f439d9d41a328f1ede`.
Fresh actual-input comparisons verify the captured bytes; Lake build-input
provenance remains Unverified. Raw receipts, profiles and stack samples contain
private paths and remain outside the repository.

This is one small notebook with a large import closure on a workstation. Cold
import replay, a long proof-heavy notebook, Linux hosts and two concurrent workers
are separate workloads. These results do not establish an optimization speedup.

## Plain controls

Seconds measured in the normal installed checking path, including the callback
that records actual captured inputs. The reports stage includes isolated-tree
preparation and native reporting. Other rows below it identify additional work;
only the whole-check row is the total.

| Stage | Before (s) | After (s) |
| --- | ---: | ---: |
| Lake/environment resolution | 12.92 | 12.26 |
| Input capture | 40.77 | 42.46 |
| Reference reader | 42.27 | 42.44 |
| Candidate compilation | 4.34 | 4.55 |
| Paired reports, including tree preparation | 33.38 | 29.03 |
| Own-module replay stage | 13.52 | 15.44 |
| **Whole check, including remaining work/cleanup** | **161.71** | **160.81** |

Additional spans locate costs hidden inside or between the stages:

| Work | Before (s) | After (s) | Relationship |
| --- | ---: | ---: | --- |
| Two isolated report trees | 8.72 | 9.03 | Already inside reports |
| Actual-input map recording | 5.00 | 4.89 | Outside capture timer |
| Replay identity lookup | 1.75 | 1.45 | Outside native replay |
| Scratch cleanup | 6.60 | 6.27 | Included in whole check |
| Artifact lease finish | 0.15 | 0.20 | Included in whole check |

The worker process consumed 54.8–55.7 CPU seconds, and its children consumed
43.3–45.4 CPU seconds. These include the harness's fingerprint/record work and
Lake/Lean children respectively. More Lean threads would not directly address the
measured Python path-processing and directory-staging work.

## Diagnostic findings

The instrumented check took 236.14 seconds, versus roughly 161 seconds for the
plain controls. Its 356.6 million Python calls demonstrate substantial profiler
perturbation. Use its call counts and stacks to locate work, not its cumulative
seconds to predict savings. Nested cumulative times must not be added together.

- `Path.relative_to`: 330,320 calls. Its diagnostic cumulative time was 36.65 s,
  including nested `is_relative_to` work. Hot callers were input-map `_entry`,
  report-tree preparation and snapshot `copy`.
- `Path.resolve`: 237,815 calls, with repeated resolutions in snapshot root
  checks and artifact preparation. `lstat` ran about 4.08 million times overall.
  Some of this is required path/binding validation; it cannot simply be removed.
- 149,712 symlinks were created, and 149,737 entries unlinked. Report-tree
  preparation alone handles 45,585 dependency files twice: 91,170 aliases.
- SHA-256 `update` consumed 3.81 diagnostic self seconds. Buffered reads consumed
  15.83 s. Hashing is required, but the evidence does not justify treating SHA-256
  computation as the dominant remaining cost or skipping fresh byte reads.
- Approximately 99 diagnostic seconds in `time.sleep` largely represent waiting
  for child processes. This is not removable Python business logic; cancellation,
  deadline and output supervision must remain.

Native samples caught the reader in two distinct contexts: trusted helper
frontend import/finalization, and the helper's running `processHeaderCore` for the
project. Import loading/finalization appeared in both; one sampled project-import
stack also reached module-data reads and `mmap`. Reader native wall time was about
42 s in the controls, with about 11 CPU seconds. This locates import/startup work
and waiting, but does not quantify the split between helper bootstrap, project
imports, memory pressure and physical I/O. Sleeping scheduler threads must not be
counted as independent causes of elapsed time.

## Next implementation order

1. **Reduce repeated lexical path work in measured hot loops.** Derive relative
   components directly where ancestry is already established, or use a narrow
   component-prefix helper with equivalent `Path` semantics on supported hosts.
   Start with report-tree/input-map paths; keep source `.resolve`, no-follow
   opens, root-escape checks and final directory-binding revalidation intact.
   Avoid broad replacement of security checks. Validate prefix collisions,
   anchors, absolute/relative paths (including an empty `.` root), Unicode, dot
   components and failure behavior. Benchmark each implementation with new matched
   installed baseline/candidate runs, per-stage attribution and input/report
   equivalence; this historical pair is a reference, not a causal comparator.
2. **Reduce report-tree alias creation.** Explore directory aliases for frozen
   dependency subtrees that do not contain the own-module override. Materialize
   the own module's ancestor branch separately, with independent reference and
   candidate data. The current 8.7–9.0 s preparation plus part of 6.3–6.6 s cleanup
   gives a bounded target, not a promised saving. Require namespace-overlap,
   private/server companion, self-import, mutation and provenance regressions.
   Today's replay verifier expects an exact leaf-link chain: a different layout
   must prove the same frozen-CAS provenance and companion-file absence, rather
   than accepting paths merely because `resolve()` reaches a readable file.
   Aliases must target only this check's frozen artifact tree under its active
   store lease. Own modules remain separate regular copies. Cleanup must unlink
   aliases without following or modifying targets; preserve Stop/deadline and
   traversal/descriptor bounds, and test interrupted cleanup with another check's
   data unchanged. This work overlaps the lexical-path optimization; their
   potential savings must not be added independently.
3. **Separate reader bootstrap from project import cost.** A diagnostic timer at
   helper entry and around `processHeaderCore`, or an equivalent controlled
   probe, should precede changes to helper module mode or precompilation. Bind
   any reusable trusted-helper artifact to the exact toolchain/helper bytes.
   Keep project execution sandboxed and kernel replay independent. Do not edit
   the replay program just to collect timing: its hash binds import-replay reuse.
4. **Investigate loading/memory behavior on the intended worker host.** Wall/CPU
   gaps and fault counters motivate a controlled import/I/O study, not a claim
   that a particular cache hint or thread count will help. Preserve all byte
   verification and immutable-input bindings. Check one worker before qualifying
   two-worker throughput and memory pressure.

The next concrete change should target Python path/staging overhead. A long-lived
Lean process, persisted elaborator environment or cross-check semantic cache
requires a separate lifetime/state-isolation design; the paired reporter's region
retention is safe because its process exits after one check.
