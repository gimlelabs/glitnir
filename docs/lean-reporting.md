# Paired Lean reporting

With cached import replay, an ordinary successful check uses four Lean processes:
the reference reader, the candidate compiler, one paired reporter, and the
independent kernel replay. A full or incremental import replay adds another
process, and source-prefix retries can add more. The reporter
loads the captured dependency data once, then builds a separate environment for
each version of the checked module. This saves one Lean startup and repeated
reading of the common import closure. There is no process or semantic cache
between checks.

## Independence

The fixed reporter compiles against the trusted toolchain before installing any
project search paths. `module` and `import all Lean.Environment` expose the
supported Lean version's import-state API; they do not compile project modules.

Before sharing anything, the reporter reads each own module's private header,
including server/private companion parts where present. The ordered import
arrays, including `all`, `meta` and `exported`, must agree. It loads those imports
with only the frozen artifact and trusted-toolchain search roots. The checked
module must be absent from that dependency closure, including indirect imports.

Each branch starts from this same dependency-only `ImportState`. Neither the
reference's extended import state nor its finalized environment seeds the
candidate. Each branch adds its own isolated module, then calls `finalizeImport`
with the ordinary root import `#[{ module }]`, private visibility, trust level
zero, `leakEnv=false` and `loadExts=false`. `withImporting` surrounds each import
and finalization, restoring global importing/initializer flags before reporting.
Each environment independently checks that initializer execution is disabled and
that `collectAxioms` walks values rather than imported axiom summaries.

Serialized IR and extension entries remain data. No plugins, project initializers
or imported extension finalizers are executed. Existing canonical encoders,
Python report comparison, closure/provenance checks and axiom cross-checks remain.
`ProjectReplay.lean` is unchanged: it runs in a separate process, builds its kernel
environments from empty, and always checks the own constants. Report output is
still display and a cross-check; it cannot grant a proof status.

## Lifetime and limits

The one-shot reporter retains compacted-region metadata until process exit, while
each branch's environment and import maps leave scope after reporting. It never
calls `freeRegions`: the branches share dependency regions, and Lean global
caches can retain imported names even after a reporting callback returns. The OS
reclaims mappings on exit, including failure, deadline and cancellation.

Each compressed report keeps its former 16 MiB UTF-8 output limit, counting the
newline that the standalone reporter emitted. The paired process may return at
most 32 MiB plus 64 bytes for its fixed JSON envelope. Its stderr remains bounded
at 16 MiB; other helpers keep their original stdout limit. Reports stream in
sequence, but Python accepts output only after successful process completion and
an exact, complete `reference`/`candidate` envelope. Either failure rejects the
whole pair. The existing supervisor owns cancellation, deadlines and reaping.

The display-only `stage_ms.reports` now measures preparation and the paired
process. Separate `report_reference`/`report_candidate` process durations no
longer exist. Stage timings are not persisted in check records or identities.

## Validation

The frozen pre-pair reporter from commit
`c80446c67c3f1120ba96d663e9240d14006734b6` supplies a native oracle. Tests compare
all JSON fields from separate fresh processes with paired reporting over exactly
the same artifact bytes, in both processing orders. Cases cover differing own
constants and axiom dependencies, legacy and module/private companions, prelude,
initializer canaries, mixed-visibility diamond imports, imported-axiom
restatement, and large own modules whose combined reports exceed 16 MiB.
Adversarial tests reject import flag/order mismatches and direct/indirect
own-module inclusion in the base. Other tests cover UTF-8 limits, partial failure,
Stop in either subphase, deadline expiry, malformed envelopes and child cleanup.

## Installed Mathlib comparison (6 December 2026)

The baseline's 72 installed Python/Lean source files match merged PR #17,
`c80446c67c3f1120ba96d663e9240d14006734b6`. The candidate's match implementation
commit `3ac2c87126447db935035164620a8c7b06dd2427`; its installed wheel SHA-256 is
`d9988793ceb7f5db8316ef413e45e48648d934459c196fdd9a3cb302995a49dd`.
The reader and kernel-replay programs are byte-identical across versions.

The sequential installed-wheel comparison used Lean 4.36.0, Python 3.12.16 and an
Apple M2 Mac with eight CPUs and 24 GiB RAM. The 29-line, seven-theorem notebook
imports full Mathlib at `fc4f59e577feb1a4956671bc04ac18aaaf8cd842`. Each run used the
same private warm artifact store and validated import-replay record, with normal
sandboxing, content hashing, independent own-module replay, a 16,384 MB Lean limit,
no thread override and the existing 10 GiB disk floor. No cProfile or stack sampler
ran during these checks; child RSS was sampled once per second.

An A/B/A comparison was followed by one predeclared warmed candidate confirmation
against the last baseline. All runs are retained, including the initially slower
baseline; no further timing trials were selected to improve the result.

| Run | Report process CPU (s) | Report native wall (s) | Reports stage (s) | Whole check (s) | Sampled report peak RSS (GiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline before | 17.12 | 49.15 | 59.37 | 187.87 | 5.66 |
| Candidate | 8.36 | 21.56 | 30.81 | 157.92 | 5.25 |
| Baseline after | 11.93 | 18.00 | 26.85 | 146.92 | 6.32 |
| Candidate confirmation | 7.73 | 17.60 | 26.60 | 147.63 | 5.19 |

Report CPU/native wall sum both sequential reporter subprocesses for the baseline
and the one paired subprocess for the candidate, including the sandbox wrapper.
The reports stage also includes both isolated-tree preparations. RSS is the
largest sampled Lean child RSS during reporting, not a physical-memory footprint.

Against the final warmed baseline, the two candidate runs used 29.9% and 35.2%
less report CPU. Native wall times varied substantially, and the final candidate
whole check was essentially unchanged from the final baseline. These measurements
support reduced reporting CPU, not a general latency or end-to-end speedup claim.
They are a small workstation pilot with warming and host noise, not statistical
qualification. Snapshot capture and reference elaboration remain substantial.

Every run checked 7/7 theorems and produced exactly equal complete report JSON
after replacing only the private check-directory prefix. All captured input maps
had 68,653 files and identity
`6dd3c52e26c33d9a6791f42627507de94e108c57dbfd76f439d9d41a328f1ede`,
with 9,042,995,548 snapshot bytes and zero added artifact bytes. Three fresh
actual-input comparisons per run matched the bytes. Lake build-input provenance
remains Unverified. No computer sleep affected the runs; all owned children were
reaped, and free space stayed above 14.1 GiB.

Raw local receipts include the driver/host observations, native spans and CPU,
RSS samples, normalized reports, full result/input-map records, sleep checks and
installed-source comparisons. They contain private absolute paths and are kept
outside the repository. The tests and frozen reporter oracle are in the repo;
the corpus and raw profiling workspace are not CI prerequisites.
