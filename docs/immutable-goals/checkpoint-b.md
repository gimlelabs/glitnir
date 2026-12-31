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
"$python" backend/scripts/check_local_goals.py "$judge" "$pin" "$out/runs"
```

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

The restart harness loads the packaged JavaScript from a local VSIX in
two separate Node processes with a shared temporary home. It scripts the
VS Code controls and workspace state. Each verifier action launches a new
installed Python process. Run `node extension/test/run-goal-host.cjs` with
the above environment plus `ELAN_HOME` and an absolute `GLITNIR_TEST_VSIX`.
The ordinary installed-extension host suite checks opening the exact untitled
skeleton in a real editor with a fixture reply. Neither test establishes that
a whole VS Code application restart preserves its workspace state.

The [qualification record](releases.json) is deliberately empty. A future
qualified record must bind OS version, architecture, toolchain revision,
kernel set, helper digest, verifier build digest, package checksums and test
report. Revoked build digests take precedence over a qualified entry. Approval
of a release and code to consume its authenticated allowlist remain separate
work. Preview actions never consult a workspace-supplied release record.

Before enabling any build, require Linux parity, measured cold and warm
p95, aggregate memory and scratch enforcement, cancellation and destructive
failure tests, native data-only mapping denials, a verified release artifact
and an upgrade and rollback rehearsal. The preview limits streams, writable
stages and wall time, samples aggregate process RSS during Lean stages and
records sampled disk usage in the rehearsal. Samples can miss short spikes.
Linux's execution guard alone does not establish a ban on executable mappings.
Linux remains limited to comparator testing. No claim is made about a
user's installed release until those checks pass.
