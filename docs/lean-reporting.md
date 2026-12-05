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
