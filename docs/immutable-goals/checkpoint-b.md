# Checkpoint B · local standalone preview

**Release gate closed.** The opt-in macOS arm64 preview exercises the [checkpoint A
contract](README.md) with one pinned Lean installation. There is no production
activation path. No Odin job, notebook badge, saved-file protection or headless v1
response derives authority from a preview receipt.

## What is trusted

The owner, local VS Code host and other extensions, Python installation, Glitnir
wheel, native judge, Lean installation and OS must be trusted. The proof author
can supply proof text only. Project files, settings, sidecars and proof text have
no authority to choose the goal, helper, policy or approval. Remote sessions,
arbitrary declarations and proof files inside Lake projects are outside this preview.

The owner process launches a private one-shot interpreter with an explicit
executable, isolated imports, a minimal environment and a bounded stdin message.
The owner flag separates interface actions. It cannot authenticate two processes
with the same OS identity. Never expose this pipe to an unrestricted agent with
access to the verifier account. Such agents need a separate service identity.

## B1–B6 · verifier

1. Freeze consumes one complete, closed Init proposition. The helper loads only
   trusted Init for parsing and checking that the proposition has no hidden
   local auxiliaries. A term requiring generated local declarations is currently
   unsupported. Review includes the original input, the diagnostic rendering
   of the kernel expression, target assumptions and the permitted set. The
   display is for human review. Only the exact registered export is authoritative.
2. The challenge fixes `Goal.target : Prop` and `Goal.answer : Goal.target`.
   The placeholder is limited to the latter's proof. Independent export replay
   and target-rooted assumption checking run before approval. The editor uses
   the standard axiom policy. The private pipe also supports the empty policy.
3. SQLite in `~/.glitnir-goals` stores the specification, logical baseline,
   canonical manifest, challenge bytes, approval events, proof, solution and
   provenance under a private per-user directory. Transactions compare the
   generation before replacement and result publication. Retiring immediately
   revokes the selection. Deleting retired history leaves a generation floor
   and preserves objects referenced elsewhere. Unreferenced proposals expire
   on the first opening after 30 days. Deletion affects the live database.
   OS backups may retain older versions. Historical receipts cannot activate a goal.
4. Verification accepts the exact generated module with only its proof changed.
   The source digest uses normalized UTF-8 LF. Glitnir runs its ordinary reader,
   cross-checks both reports and replays the isolated candidate. Before teardown
   it exports from that tree and the frozen toolchain, checking name, module,
   range, source identity and artifact digest. The service records the binding
   between that result and the export. It never imports a proof module into
   the judge. The challenge is absent from candidate stages.
5. The public Lake comparator checks the theorem, allowed axioms, primitive
   roots and transitive definitions with zero definition holes. The root
   calculation is checked against the pinned Lake source at build time.
   The exact same solution bytes must also pass Lean's export kernel and
   quotient post-check. Used axioms must agree with the source replay and
   its toolchain provenance. The proof cannot submit its own receipt.
6. A separate service process per action prevents state leaking across retries.
   The helper pin, installed backend code, tool binaries, OS family, architecture
   and revision enter the verifier build digest. The OS account protects these
   files. Local build digests identify a preview. They confer no release trust.

## Snapshot performance and qualification

Every standalone goal capture builds a fresh library tree. The owner opens
files through pinned parents, checks link targets and reserves file and byte
budgets before dispatching large library reads. At most two threads hash up
to four outstanding streams. The owner checks the 4 GiB snapshot budget
before dispatch and polls memory pressure while waiting for workers.
On failure, cleanup joins active reads before closing their streams.
Only the owner publishes store entries and snapshot links. Even on a warm
store hit, the key comes from freshly read toolchain bytes. On a cold miss,
the second read of a worker's stream must match its original digest.

Compare capture and reader timings on identical inputs with alternating
build order. Check that the input digests, snapshot identities and reader
declarations agree. Keep the reader's internal timings separate from the
wall time of the entire subprocess. Stage comparisons guide optimization.
Repeat C1 and C3 on the exact candidate before reconsidering the release
gate, including the full cold and warm runs described below.

## C2 · try it on an isolated Mac

Prepare the ordinary [developer installation](../../DEVELOPMENT.md) with the
matching backend wheel and the toolchain named by
`glitnir.lean.project_inspection.TOOLCHAIN`. The command below builds a native
helper in a fresh private directory on the same filesystem as its metadata.
Use a trusted checkout outside any writable prover directory. Nothing downloads
at check time. The thin VSIX contains no native judge.

```sh
export GLITNIR_GOAL_PYTHON="$PWD/.venv/bin/python"
bundle="$HOME/.glitnir-preview-judge"
"$GLITNIR_GOAL_PYTHON" backend/scripts/build_goal_helper.py "$bundle"
shasum -a 256 "$bundle/judge"
cat "$bundle/build.json"
```

Provision private scratch on a separate filesystem with at most 8 GiB
capacity. A directory on a larger disk, a symlink, another owner's directory
or a directory open to other users fails closed. For an isolated rehearsal,
create a disposable APFS image with a unique, absolute mount point.

```sh
lab="$(mktemp -d /private/tmp/glitnir-volume.XXXXXXXX)"
mkdir "$lab/mount"
hdiutil create -quiet -type SPARSE -size 8g -fs APFS -volname GlitnirTest "$lab/scratch"
hdiutil attach -nobrowse -owners on -mountpoint "$lab/mount" "$lab/scratch.sparseimage"
mkdir -m 700 "$lab/mount/jobs"
export GLITNIR_GOAL_SCRATCH="$lab/mount/jobs"
df -h "$GLITNIR_GOAL_SCRATCH"
```

This covers temporary jobs. The private home separately holds durable
toolchain caches and goal history. After all checks and child processes
exit, unset the preview variables, detach with
`hdiutil detach "$lab/mount"` and discard the test image. Never mount a
submitted image or share the directory with a proof author.

Compare the digest to the trusted build output and record it independently.
For this local rehearsal only, export that recorded value as
`GLITNIR_GOAL_SHA256`, set `GLITNIR_GOAL_JUDGE` to the absolute path of
`$bundle/judge`, and set `GLITNIR_GOAL_PREVIEW=1` in the trusted launch
environment. Start a fresh local VS Code process with the preview extension.
Never take the pin or the Python path from a submitted project.

- Open a saved local workspace and choose **Glitnir → Standalone Goal (Local
  Preview)**. Choose **Freeze or replace goal**, enter
  `Nat.zero ≠ Nat.succ Nat.zero`, review the expression and approve.
- Replace `by sorry` with `Nat.zero_ne_one` and save a new standalone
  `.lean` file outside any Lake project. Run **Verify saved proof**. Retry with
  `by intro h; cases h`. The workspace stores only the scope reference.
- **Inspect approved goal** opens the same reviewed version and can regenerate
  an untitled skeleton without touching the saved file. A success message
  refers only to the saved snapshot. Dirty files, a changed selection,
  altered wrappers, missing evidence and missing tools cannot grant success.
  **View last successful receipt** is explicitly historical.
- Retire before deleting a workspace's history. Unset the preview variables
  and restart to remove the command. Keep previously trusted bundles separate
  for rollback. Installing a new bundle requires an independently checked
  pin. Remove obsolete bundles only after disabling them. Ordinary checks
  remain independent of preview installation.

## C1 and C3 · repeatable evidence

Run from the repository root with a matching installed wheel. Use a fresh
output directory for each rehearsal. The native corpus uses fixed test
sources, including the scoped numeral example. Never use it to ingest an
arbitrary source archive.

```sh
python="$GLITNIR_GOAL_PYTHON"
judge="$GLITNIR_GOAL_JUDGE"
pin="$GLITNIR_GOAL_SHA256"
out="$(mktemp -d)"
"$python" backend/scripts/check_goal_corpus.py "$judge" "$pin" "$out/pairs" --generate
cmp docs/immutable-goals/corpus.json "$out/pairs/index.json"
"$python" backend/scripts/check_goal_isolation.py
"$python" backend/scripts/check_goal_recovery.py
"$python" backend/scripts/check_local_goals.py "$judge" "$pin" "$out/runs"
"$python" backend/scripts/check_local_goals.py "$judge" "$pin" "$out/bench" --samples 20
```

Run the functional suite and the benchmark separately against the same
installed verifier. The latter copies only the approved store into a fresh
home for each pair. A cold verification must replay its import closure. A warm
one must reuse that cache and verify a different proof. The nearest-rank p95
uses the 19th of 20 sorted end-to-end times, including startup. Keep the
per-operation stage times, exports, sampled home and scratch allocations,
process tree RSS and conservative acceptance bound. A cold home leaves the
OS page cache intact. These numbers characterize this fixture and machine.

The two original-name negative controls use a separate test-only Lean
driver. It checks the unmodified name `separation.identity` against each
constructor equality and requires the precise Lake mismatch diagnostic.
The production helper always selects `Goal.answer`. The separately named
adapter has the exact reflexive constructor type and passes. Its success
only covers that adapter.

The optional Linux CI input `goal_comparator` regenerates the [digest
matrix](corpus.json), checks byte identity, then runs the sandboxed stock
driver with both export paths, including the invalid-proof mutation. Missing
roots, missing targets and malformed metadata have separate local assertions.
Metadata validation, duplicate keys, 1 MiB record limits and full consumption
of the source term are stricter local input checks. The scripts report failure
on missing stages or an unexpected verdict.

The Linux workflow uses a bounded noexec tmpfs for data and verifies mount
flags after binding. The live probe tests both execution and executable
mappings. The stock CLI gives only a kernel exit summary for an ill-typed
proof. Require the exact summary, a valid control and the native kernel's
diagnostic naming `Goal.answer` on those same invalid bytes. Linux is a
comparison reference only. The local service remains macOS arm64 only.

The restart harness loads the packaged JavaScript from a local VSIX in
two separate Node processes with a shared temporary home. It scripts the
VS Code controls and workspace state. Each verifier action launches a new
installed Python process. Run `node extension/test/run-goal-host.cjs` with
the above environment plus `ELAN_HOME` and an absolute `GLITNIR_TEST_VSIX`.
The ordinary installed-extension host suite checks opening the exact untitled
skeleton in a real editor with a fixture reply. For a full restart set
`VSCODE_EXECUTABLE_PATH` to the Code executable and run
`node extension/test/run-goal-restart.cjs`. This installs the VSIX in an
isolated profile and loads its goal module in a test driver. Two separate
applications use the driver's real workspace storage, real untitled and
saved documents and the installed verifier. Prompts are scripted. This
tests the packaged workflow separately from command registration.

## C3 review gate

The [release list](releases.json) stays empty. No service or editor path
reads it. Use the offline audit tool only with independently verified inputs.

```sh
"$python" backend/scripts/audit_goal_release.py "$bundle" "$wheel" "$vsix" "$report"
"$python" backend/scripts/audit_goal_release.py "$bundle" "$wheel" "$vsix" "$report" \
  --list docs/immutable-goals/releases.json --pin "$trusted_current_list_sha256"
```

The first invocation proposes an entry only after a complete passing
`glitnir.goal.report/v1` for the installed verifier, wheel and VSIX.
The second compares the measured entry to an exact allowlist entry and
rejects revoked builds. The current list digest must come from the trusted
reviewer independently of the files under review. Keeping an old pin would
also keep the old revocation state. The audit checks report contents and
binding. A reviewer still needs to authenticate the evidence. Neither
command changes the list, ships a release or enables verification.

Rehearse clean install, upgrade, rollback and restoration with the actual
pinned wheel and VSIX pairs in a disposable profile. Preserve the approved
store. Check the same challenge, previous receipt and fresh results across
transitions. Test a missing and a superseded judge against the current pin.
Both must block goal verification and leave ordinary headless checks usable.

## Local memory policy

The local macOS verifier uses an 8 GiB memory acceptance budget. Hosted
execution of untrusted jobs requires hard memory containment before rollout.
This policy does not qualify a build or enable verification.

The scratch filesystem limits bytes even between polls. The verifier
checks the 600-second deadline during snapshot capture, sweeps abandoned
jobs at startup, samples aggregate RSS during Lean stages and rejects a
missing or excessive post-run high-water measurement. The latter adds the
parent peak to four times the largest reaped child peak, covering a Lean
process, its supervisor, caffeinate and the sampler. This is conservative
for the fixed one-shot process layout. It can reject a small job if one
child has a large peak. It cannot stop a brief physical memory excess
before exit. Revisit the bound if the process layout changes.

- Allow one freeze, inspection, approval, verification or history read at a
  time per private store across projects and editor windows. A competing
  request returns `unavailable` with reason `busy` immediately. Selection,
  retirement and deletion remain available without launching Lean.
- Check macOS memory pressure during snapshot capture, before and during
  supervised work and at the final accounting gate. Allow normal and warning
  readings. Stop on critical, unknown or unavailable readings.
- Report resource failures as `unavailable` with reason `resource_limit`.
  Do not issue a proof rejection or request a new proof. Retry after resources
  recover. Check cancellation and accounting inside the transaction before
  publishing a frozen goal, approval or verification result.
- Exercise tiny budgets, missing accounting, simulated critical pressure,
  overlap, cancellation and restart. Run `backend/scripts/check_goal_recovery.py`
  with the isolated qualification setup above. Never induce machine-wide
  pressure for a test. Review any budget miss before qualifying a release.
