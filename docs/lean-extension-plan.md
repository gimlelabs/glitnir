# Lean extension pilot

**Baseline:** Glitnir `main` at `bb2088438f6265bcada92ced9323bed8dc8848c3`
(the same source tree as this branch's `efa8f6c`), Lean 4.35.0.

## Purpose

Give Glitnir an optional Lean package for explanations attached to proof steps.
The first result should help a reader find an intermediate fact, its assumptions,
and the associated proof source in one nontrivial notebook. Lean elaboration
supplies semantic links; the existing sandboxed project check remains the only
authority for proof status.

The initial branch covered the feasibility spike and a narrow reader pilot.
Subsequent slices added bounded saved observations, nested and repeated groups,
and a machine-readable report. Static exports intentionally omit goals. The
remaining release decision concerns the optional 0.2 pilot, its performance
tradeoff, and versioned package distribution; a broader compatibility and
reader-benefit claim needs separate evidence.

## Existing seams

- `backend/src/glitnir/lean/ProofTrace.lean` gathers tactic information trees.
  `proof_trace.py` runs it on explicit request against a frozen Lake project
  snapshot (or the selected toolchain for a loose file), and
  `service/proof_steps.py` keeps one result in memory.
- `observer.py` compiles helpers with `LEAN_PATH=""`; the target project's
  modules are loaded later by each helper. A custom payload type cannot simply
  be imported at the top of `ProofTrace.lean`.
- `notebook/document.py` supplies fast source cells. `preview/snapshot.py` and
  `preview/app` supply the canonical renderer. Existing notebooks need no import.
- `notebook/check_records.py` owns `.glitnir.json`; its check results must never
  be inferred from explanation metadata.

## Milestones and gates

### 1. Package and transport spike

Create a small companion Lean package in this repository and a clean Lake
fixture that imports it. Write a failing live test first for the two-implication
proof: a fact introduced in one annotated block remains available in the next.
Prove how `ProofTrace.lean` can decode a typed annotation payload from that same
package under the existing helper sandbox and packaging checks. Check an
annotated theorem through the normal project checker. Keep the prototype's
metadata out of saved records.

**Gate:** normal Lake build, trace extraction, and independent check all load
the intended package. The helper must not re-execute a tactic to collect its
metadata, grant a proof status, or relax the sandbox. If the typed transport
cannot be made reliable, revise the transport before UI work.

### 2. Reader pilot

Expose a deliberately constrained, source-readable annotation form with a
stable ID and Markdown string. Extend the fast notebook projection to show
unambiguous authored text immediately, without claiming Lean semantics. Extend
the trace contract and one canonical renderer path for flat groups, a simple
named local `have`, before/after goals, and source navigation. Request semantic
inspection explicitly; keep its result in preview memory for this pilot.

**Gate:** a representative existing proof is clearer to read: a reader can
identify its key intermediate fact, assumptions, and source step from the
explanation view. A failed or unavailable trace leaves authored prose readable.
Proof status still comes only from the independent check. Existing notebooks
render without importing the new package.

### 3. Release decision

Review the compiled spike, reader comparison, authoring friction, runtime cost,
and compatibility. Continue only with evidence that the semantic layer improves
more than one notebook and is viable as a reusable extension point.

If continued, plan separate changes for a portable observation identity,
bounded saved records and cross-writer retention, nesting and repeated
executions, static and linked rendering, package distribution, and
machine-readable access. The observation's source, environment, and producer
identity must be distinct from the existing check verdict and fingerprint.

## Validation

- Follow the repository's live Lean test gate for the package, helper, trace,
  and independent checker. Verify the helper produces no Lean output.
- Run relevant backend tests and its black, isort, flake8, and mypy checks for
  changed Python. Run renderer and extension packaging checks for UI changes.
- Compare a real annotated notebook with its current Glitnir presentation.
- Review the completed pilot with Lean-correctness, integration, and reader-UX
  judges before a release decision.

## Progress

- [x] Confirmed the current repository seams and Lean 4.35.0 baseline.
- [x] Package and transport spike: a clean local Lake dependency builds; the
  helper decodes a version-tagged `Json` held in `CustomInfo` without changing
  its toolchain-only import path; the existing sandboxed trace and independent
  checker pass on the two-implication proof. Live test:
  `backend/tests/test_lean_extension.py`.
- [x] Reader pilot: Counter example, source projection, typed local proposition,
  explicit goal observation, and static export boundary.
- [x] Second notebook trial: the annotated Dissipative Mathlib proof elaborates,
  and its three authored cards project across the derivative and antitone
  theorems without a Lean run.
- [x] Second notebook check: the sandboxed trace records all three groups and
  the independent snapshot check marks all three Mathlib theorems checked.
- [x] Lake trace input capture: proof observation now reads the same bounded
  frozen source, toolchain, and dependency inputs as checking. Tests cover a
  changed artifact during observation and identity after project relocation.
- [x] Package-route trial: a clean Lean 4.35.0 consumer builds the extension
  from a pinned local Git revision using Lake's `subDir = "lean-extension"`.
- [x] Remote package-route trial: a fresh consumer fetched the pushed pilot
  commit from the public Git URL and built the annotated theorem. A live test
  now guards the Git `subDir` and manifest pin without network access.
- [x] Preview-memory provenance: producer, saved source and sampled Lake inputs
  are compared before goals are shown as matched.
- [x] Bounded persistence: one latest observation is saved separately from
  check records, with an atomic 16 MiB sidecar and source validation on reload.
- [x] Boundary semantics: a live Lean test covers nested groups and repeated
  execution of one annotation across branches. Reading cards withhold a
  branch-specific goal when an annotation ran more than once and keep the prose
  with a link to Proof steps; its step picker names the annotation ID. Duplicate
  IDs in a claim remain source-only;
  unavailable observations leave authored prose readable. Changed import
  artifacts remain covered by frozen-input and freshness tests.
- [x] Machine-readable report: the source-preserving `observation` CLI returns a
  versioned, bounded JSON report from the saved sidecar. Source or input
  staleness withholds goals; unavailable or loose-file comparisons label
  source-validated goals historical. It starts no proof recording or check;
  input comparison may use Glitnir scratch and artifact cache.
- [x] Static and linked presentation: authored explanations and source links
  remain readable. Static exports omit local propositions and goals and label
  their absence; linked notebooks never borrow another notebook's observation
  and point readers to their own preview. Renderer tests cover both states.
- [x] Reader comparison for an optional pilot: three independent role-based
  agent walkthroughs found a clearer route through the Counter recurrence and
  Dissipative derivative calculation. The examples are not controlled A/B
  fixtures and no reader study measured comprehension; see
  [release evidence](lean-extension-release-evidence.md).
- [x] Performance acceptance for an optional pilot: Counter and Mathlib trace,
  input-comparison, and check timings are recorded in the release evidence.
  Mathlib waits can be minutes; Lean work stays explicit with progress and
  cancellation. No low-latency claim is made.
- [x] 0.2 pilot release: Glitnir v0.2.1 was published on 30 November 2026
  to GitHub Releases and the VS Code Marketplace, and the installed packages
  were verified. The v0.2.0 draft was never published.

## Pilot evidence and decision boundary

The reader pilot is implemented on this branch. `Examples/Counter.lean` adapts
the existing `Counter.ticks_eq_double` induction proof. The original reading
view presents the theorem and its proof source fold; finding the recurrence
equation and where the induction hypothesis applies requires reading the `calc`
block. The annotated version adds two authored explanation cards from the saved
source. An explicit Lean observation attaches the typed local proposition
`hStep : ticks (n + 1) = ticks n + 2`, the before/after goals, and source links.
The check status remains separate. This costs two annotation wrappers and an
explicit `have` in the proof.

The normal Lake build, trace extraction, and independent check passed for the
two-implication scope fixture and the adapted Counter proof. Counter's three
theorems were independently checked. The live integration test covers both;
the snapshot test confirms the two cards appear before a Lean run; the renderer
test covers the initial, observed, linked, and static-export states. The cold
live integration test took about 203 seconds on the local macOS toolchain,
including package build, two traces, and two independent checks; it is not an
isolated UI or trace timing measurement. The same live test took 235 seconds
after the Lake traces moved to frozen snapshots.

The first pilot showed a plausible readability gain in one representative
proof. The next trial tests whether the annotation can be authored in a
different argument.

## Second notebook and distribution trial

`Examples/Dissipative.lean` adapts the existing
`extension/test/fixtures/Dissipative.lean` Mathlib notebook. Its source already
states the high-level argument: show the energy derivative is non-positive,
then conclude energy is antitone. The original proof leaves the derivative
calculation and final use of `energy_falls` inside tactic code. The adapted
proof adds three explanation groups: differentiate the squared state, simplify
the derivative, and apply its sign in `energy_antitone`. The reading projection
places the first two cards in `energy_deriv` and the last in `energy_antitone`.
This is a cross-theorem case: the prose names the derivative calculation and
the final use of `energy_falls`, and no extra logical lemma or altered proof
statement was needed. The authoring cost is three wrappers. The source cards
do not display a theorem dependency graph; the reader still follows the source
to see the exact link. We have not measured whether readers understand or
navigate this proof better with the cards.

The unmodified and annotated files both elaborated with Lean 4.35.0 and the
prebuilt Mathlib artifacts available locally. The annotated file produced no
Lean errors. A source-projection test verifies all three cards and their two
claim cells. An isolated Lake project with cloned local Mathlib build artifacts
then built the annotated module, and Glitnir's sandboxed trace recorded its
three explanation groups and 17 tactic nodes. The independent project check
returned the run status `checked_snapshot`, with per-theorem status `checked`
for `energy_falls`, `energy_deriv`, and `energy_antitone`. This is proof-status
evidence for the second notebook;
reader benefit remains unmeasured.

The cold Mathlib check took 1,733 seconds: 10 seconds resolving, 87 seconds
capturing, 120 seconds reading, 53 seconds compiling, 114 seconds preparing
reports, 1,304 seconds replaying 8,952 imported modules once, and 30 seconds
replaying the checked module, with stage overhead between them. That one-time
import replay is outside the ordinary check budget and is intended for reuse;
this trial did not measure a warm check. The original live-input trace took
143 seconds. With frozen inputs, the trace still found the same groups and
nodes in 179 seconds and returned the captured environment identity. These
costs are significant for a Mathlib notebook and should inform the reader UI.

The manual elaboration used Lean 4.35.0, Mathlib revision
`56a005855ea17e0b0958f73ec801ae140b0a1679` from a local Mathlib
`lake-manifest.json`, its prebuilt transitive library roots, and the
built Glitnir package at revision `0a27ff00d4a43c80346bab7547ad6c9b35fb939d`.
The command was `lean Dissipative.lean` with `LEAN_PATH` containing those 11
`build/lib/lean` roots. For the sandboxed run, the same installed package tree
was cloned into a temporary Lake project with Mathlib revision `v4.35.0` and a
local `glitnir_extension` requirement. `lake --keep-toolchain build Dissipative`
prepared the module. This external Mathlib project remains a
manual gate; public CI keeps its independent, self-contained live tests.

A separate clean Lean 4.35.0 project first built a consumer module importing
`Glitnir` from a full Git commit with Lake's `subDir = "lean-extension"`.
The fixture pointed Lake's Git requirement at a local Glitnir checkout, with
`rev = "0a27ff00d4a43c80346bab7547ad6c9b35fb939d"` and
`subDir = "lean-extension"`, then ran `lake --keep-toolchain build Consumer`.
`Consumer.lean` imported `Glitnir` and proved one annotated implication. The
public URL was then tested in a separate fresh directory at revision
`8104b60a21ae1fcd7a238a6b5dd9712d09fc37a8`. Lake fetched that full
commit from `https://github.com/arnovich/glitnir.git`, checked out
`lean-extension`, and built `Glitnir` and the annotated `Consumer` in six jobs.
`backend/tests/test_lean_extension.py` now repeats the Git subdirectory build
against a temporary local repository and checks the manifest's commit and
`subDir`. This keeps CI independent of a public network fetch while detecting
a broken package layout. The remote fetch was a manual smoke test; release
tagging and a public compatibility contract are still pending. The tested
commit is reachable from `lean_extension_pilot`, not `main`, so it needs a
retained branch or other durable ref until the package enters a versioned
release. The repository's existing candidate workflow creates immutable
version tags from green `main` builds when `RELEASE_CANDIDATES` is `true`;
the owner approves publication after candidate validation. No tag is created
on this pilot branch.

## Recommended next implementation slices

Continue with the optional Lean package. The second proof demonstrates that
the annotation is usable in a different proof shape; its reader benefit remains
to be tested. The unresolved gates call for small, separately reviewable
changes before offering this as a general extension setup.

1. **Distribute a pinned package.** The clean remote Git build and local Git
   regression test are complete. Document Lean version compatibility and the
   full commit pin for pilot users, and retain the branch while it is the only
   ref for that pin. Include the package in the existing versioned Glitnir
   candidate flow after merging to `main`; define a separate tag policy only
   if the package will release independently. Keep the import optional for
   ordinary notebooks. Do not change the independent checker or its authority.
2. **Validate observation provenance in preview memory.** Lake traces run against a
   bounded frozen snapshot. The response carries the LF-normalized saved-source
   SHA-256 separately from the captured environment's `environment_sha256` and
   a producer identity naming the Glitnir version, explanation payload schema,
   Lean toolchain, and observer helper digest.
   The checker's combined snapshot identity still includes source bytes. Tests
   show that relocating identical inputs preserves that environment identity,
   changing a dependency artifact changes it, and mutation after capture does
   not change what Lean loads. The proof-step timeout now spans inspection,
   capture, and Lean execution. Each finished trace API read starts a
   cancellable background comparison of the installed producer and saved
   source, then re-inspects and rehashes Lake inputs under a 120-second limit.
   Comparisons share a separate cross-preview slot, leaving the Lean execution
   slot available for explicit runs. The client polls until comparison finishes.
   Matching snapshot identities expose goals as matched to the sampled inputs;
   changed inputs hide them, and an unavailable comparison labels them historical.
   Loose-file observations
   remain historical because their live toolchain dependencies have no captured
   identity. The page withholds an earlier result while comparison is pending;
   normal editor change events invalidate it between reads. A comparison is a
   sample, not a guarantee against changes during or after the read.
   Store cleanup can extend beyond the hashing deadline. Measure this added
   latency on Mathlib before general release.
   Do not reuse the check fingerprint or a run UUID. Preserve exact group IDs
   and source ranges.
3. **Persist bounded observations.** One latest ready or partial trace is saved
   as `<Notebook>.glitnir-observations.json`, with a separate v1 format, a
   16 MiB file limit and atomic replacement. This avoids read-modify-write
   collisions with check, evidence, decision and view records in
   `<Notebook>.glitnir.json`. Reload validates goals against the saved source;
   a source or environment mismatch displays authored Markdown alone and marks
   the observation stale. A write failure leaves the result in preview memory
   and is visible to the reader. Static export still omits observed goals until
   it has a suitable provenance presentation. The sidecar has a digest to detect
   accidental changes, not to authenticate the recording against deliberate
   edits; only a new Lean run can provide a fresh observation. Goal text and
   diagnostics may include source text or local paths, so review before sharing.
4. **Exercise the boundary cases.** The public pilot supports nested groups and
   repeated execution of one source annotation. A repeated group keeps one
   authored card but shows its individual goal observations in Proof steps;
   the reader never chooses one branch as representative. Duplicate IDs in a
   claim stay in Source because the authored cards are ambiguous. Unavailable
   traces leave prose readable, and changed import artifacts make observations
   stale. Live and renderer tests cover those boundaries. The read-only
   `observation` CLI now exposes a versioned, bounded report from the saved
   contract, with source validation and sampled freshness before goals appear.

The remote Git build, two-notebook trace/check, frozen Lake-input,
preview-memory provenance, bounded sidecar, and static/linked presentation
gates have passed. Independent role-based agent walkthroughs support an optional
pilot for navigating proofs, without a claim of measured reader benefit. The
Counter and Mathlib timing samples make the long on-demand latency explicit;
progress and cancellation are tested. The versioned Glitnir candidate
containing the package must pass release validation and receive owner approval
for publication. Saved observations are display-only and never substitute for
the independent check.
