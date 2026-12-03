# Glitnir repository restart

## Source provenance

The public repository starts with one root commit containing the reviewed
standalone source tree after extraction. Local preparation began with commit
`c20ba66`, exported from old repository commit
`c0e6b8e38f6fb4b005869c08f604593d4dfc1062` after `3d16ce3` removed the bundled
Taskvalet provider. Subsequent local work removed its compute runtime and editor
UI as well. That preparation history is retained locally for recovery and is not
pushed to the public repository. No old commits or tags are imported.

The [old worktree port audit](old-worktree-port-audit.md) records the completed
Task026 port and the disposition of the historical worktrees.

The old repository's current `main`, `1988d0e`, adds one documentation
correction after the export point. That correction is carried into this fresh
tree in `docs/lean-extension-plan.md`. The old extraction branch remains;
the Task026 tip is preserved by an archive tag. The historical worktrees were
subsequently audited and removed with every tip retained in verified backups.
The old primary checkout is now retired, as described in the port audit.

An authenticated check on 2026-12-03 confirmed the old `v0.2.1` release assets
remain available. The old repository is currently private, so anonymous access
to those assets is not established. Existing VSIXs pinning that origin need an
authenticated setup or an upgrade to the new extension; do not make the old
source history public as a workaround.

## Boundary

`gimlelabs/glitnir` owns the Lean checker, notebook format, renderer, VS Code
integration, package installation, and generic extension interfaces. Keep the
Marketplace identity `gimle.glitnir` and existing `glitnir.*` commands. The
authoring skill and Lean notebook extension remain with this format.

The private `arnovich/glitnir-taskvalet` package owns Taskvalet request
handoffs, remote compute transport, worker lifecycle, and research-history
interpretation. Forseti and
Gimle providers remain separate packages; neither is bundled in a public core
candidate. Persisted proof and compute format identifiers are compatibility
contracts and do not change merely because Python module paths change.

The existing separate Gimle 0.1.4 and Forseti 0.1.22 provider branches declare
`glitnir>=0.2.2,<0.3`. Their wheels resolved with the fresh 0.2.3 backend in a
clean environment, and Glitnir loaded their entry points without errors. Their
own branch/release approvals are separate from the core release.

## Migration sequence

1. Extract the bundled Taskvalet handoff provider into its own wheel and tests.
   Build and install it against the current core. **Done locally.**
2. Move Taskvalet compute and research adapters behind optional core provider
   interfaces. Keep the local checker authoritative for local checks and require
   explicitly selected, trusted execution providers for remote checks. Update CLI,
   preview, fingerprinting, and editor calls together, then remove the old core
   modules and Taskvalet-specific settings and UI. Preserve receipt recovery
   and separate credential scopes. The preview, CLI, snapshots, and run service
   now route remote checks through `glitnir.execution` entry points. The
   duplicated compute modules and the Taskvalet warm-pool experiment have moved
   to the private package. The research reader has moved behind the optional
   `glitnir.research` entry point. The research view, credentials, settings,
   request review, recovery journals and launch controls now live in the private `editor/` companion. Core retains the
   generic provider protocols and editor registration API. **Done locally.**
   Taskvalet's fetched `origin/main` at `34dec72` includes PR #49 and commit
   `b5e1153`, which add explicitly selected split-runtime support to the worker,
   operator and pool profiles while preserving legacy recovery bindings.
   Before switching Taskvalet deployments to the split runtime, deploy that
   compatible server and install the paired core/private wheels on worker/operator
   hosts. Verify profile/template
   selection and qualify a live upgraded-checker handoff. Task026 successor tools
   and Task410 deployment scripts still need a deployment audit or explicit
   old-core pin. Recover old queued jobs and receipts with their matching runtime;
   the new combined core/plugin checker digest intentionally differs.
   Taskvalet plugin release and deployment cutover are deferred by the owner;
   standalone core validation does not certify those private integrations.
3. Give this repo a fresh root commit and bind new releases to
   `gimlelabs/glitnir`. Keep `arnovich/glitnir` and its old releases reachable
   because installed older VSIXs pin that origin. **Done:** public `main` starts at single-root commit `3aaf1a6`.
4. Require the complete core checks, package and installed-host checks, and exact
   candidate asset verification. Private plugin checks and deployment qualification
   gate its later release independently. Configure a Marketplace
   Trusted Publishing policy for publisher `gimle`, repository
   `gimlelabs/glitnir`, workflow `marketplace.yml`, and environment
   `marketplace`. Publish the reviewed GitHub release's exact VSIX through
   OIDC after the environment review gate. Verify the Marketplace listing and
   an anonymous fresh install. **Pending.**

The first new public version must be newer than the existing Marketplace
version. An unpublished `0.2.3` is the current candidate number; bump it again
if another candidate is needed after a tag is created.

## Remaining ports from old main

| Area | Old-main files and destination |
| --- | --- |
| Research history | **Done locally:** `research_history.py` and its 25 tests moved into the private package. The public preview now uses the optional `glitnir.research` provider interface for snapshot links and investigation reads, preserving source, claim, environment, and axiom-policy checks. |
| Research view | **Done locally:** research JavaScript, CSS and evidence-view tests live in the private companion. Core exposes optional inspector hooks and injects only registered companion assets. |
| Editor integration | **Done locally:** Taskvalet settings, secrets, request review and recovery UI moved to private `editor/`. Core retains generic editor API 1 and Python handoff protocols. Existing journals and secrets retain their original storage owner through the API. |
| Server and operator | **Code support is in fetched Taskvalet `origin/main` at `34dec72` (PR #49, implementation `b5e1153`).** Deploy and qualify its explicit split-runtime profiles with the paired wheels; audit Task026 successor and Task410 deployment tools. Preserve legacy worker recovery bindings. |
| Public docs and release | Taskvalet setup and research documentation moved to the private package. Create `gimlelabs/glitnir`, push the reviewed fresh history, then configure the existing candidate and Marketplace workflows and verify an anonymous install. |

The public core is pushed to `gimlelabs/glitnir` with one initial commit and
no preparation history or old tags. The private integration is pushed to
`arnovich/glitnir-taskvalet`; its companion extraction is reviewed in PR #1.
There is no `gimlelabs/glitnir-taskvalet` repository.

## Repository and deployment cutover status

On 2026-12-03 the new public repository enabled required CI/PR checks on `main`,
immutable releases, private vulnerability reporting, and a reviewed `marketplace`
environment limited to `main` and version tags. Version tags cannot be updated
or deleted. Candidate generation remains disabled during initial qualification.
The owner approved and created the active Microsoft Marketplace Trusted Publishing
policy for owner `gimlelabs`, repository `glitnir`, workflow `marketplace.yml`,
and environment `marketplace`. This grants the scoped workflow permission;
it does not publish an extension. No release has been published from the new repo.

The Task048 staging build retains its own approved source pins and
lifecycle. An initial local comparison confirmed the core's 68 checker-related
Python/Lean source files and the private package's 19 Python source files are
byte-identical to the build's original `86fece22`/`e5867c50` inputs. Editor extraction
changes the packaged renderer and adds a companion VSIX; it does not change those
checking sources. Staging subsequently selected private plugin commit `514c3a8`,
which changes the prepared-context budgets; the earlier equivalence comparison
does not describe that newer runtime. Its branch and worktree remain intact.
Combining that work with companion PR #1 and qualifying the final private pair
are deferred. No private plugin release or merge is implied by the core release.

The renewed source/history audit found no missing old product work. It also found
an old-history source pin in the bundled Counter walkthrough. The source bytes
match public root `3aaf1a6`; the outline and atlas now pin that public commit.
A regression vendors the example from a clone containing only reachable history,
so local preparation or old-repository objects cannot satisfy the source pin.
