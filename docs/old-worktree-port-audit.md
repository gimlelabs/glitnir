# Old Glitnir worktree port audit

Audited on 2026-12-03 against old `arnovich/glitnir` `origin/main` at `1988d0e`
and the fresh core root at `c20ba66`. The fresh root has the exact tree of old
extraction commit `3d16ce3`; the one subsequent old-main documentation change
is carried in `docs/lean-extension-plan.md`. The verified bundles under
`glitnir-migration-backups/2026-12-03` retain the old local branch tips.

| Worktree | Port decision |
| --- | --- |
| `glitnir` | Old `main` is clean and supplies the migration baseline. |
| `glitnir-taskvalet-core` | Extraction commit `3d16ce3` seeded the fresh root. Keep its branch until the new core is pushed. |
| `glitnir-task026-diagnostics` | Its worktree and branch have been removed; tag `archive_task026_compute_diagnostics_20261203` retains tip `c5352b5`. All five unique commits are represented by the new core and private package commits listed below. |
| `glitnir-child-limit` | Detached at an ancestor of the Task026 branch; no independent port. |
| `glitnir_private_integration` | Its older Forseti separation and backend-wheel download path are already represented in the fresh core. No separate cherry-pick. |
| `glitnir-preview-install` | Its preview-only opening behavior is present through merged PR #107. No separate cherry-pick. |
| `glitnir-dev` | Its proof-inspector work is represented through merged PR #98. No separate cherry-pick. |

The other detached worktrees are historical ancestors or merged-PR snapshots:
`glitnir-depth-controls`, `glitnir-derivation`, `glitnir-handoff-readiness`,
`glitnir-hoare`, `glitnir-layout`, `glitnir-lean-extension-pilot`,
`glitnir-lean436`, `glitnir-live-launch`, `glitnir-polish`,
`glitnir-release-0.1.12`, `glitnir-release-0.1.17`,
`glitnir-scoped-launch`, `glitnir-skill-explain`, `glitnir-startup`,
`glitnir-swarm-handoff`, and `glitnir-thread-budget`. No tracked file in any
old worktree was dirty at audit time. Five old worktrees have only untracked
`node_modules` directories; these are generated dependencies, not source edits.

Task026's inherited output-file limit and positioned Lean diagnostics are in
fresh core `cd29cf0`. Its capture directory and leased artifact reuse are in
private package `bd3d316`; explicit checker-upgrade import revalidation is in
private package `0f021c2`. The latter was adapted to the new core capture API
and reviewed independently. Its installed wheel passed 222 non-live tests with
8 skips; one later focused logical-disk test also passed. The old branch's
earlier allocated-block accounting was intentionally reverted at its tip and
was not ported. A live upgraded-checker handoff remains a release qualification
step, not a local unit-test result.

The Taskvalet server is a downstream consumer of the removed core compute
module. A later check of fetched `origin/main` at `34dec72` found that PR #49
(`b5e1153`) already adds explicit split-runtime selection in the worker,
operator and pool profiles. Deployment and live paired-wheel qualification remain
unverified here. Audit Task026 successor and Task410 deployment tools before
cutover, preserving explicit legacy runtime selection for old jobs and receipts.

## Worktree cleanup

On 2026-12-03, the 21 old linked worktrees were removed after checking that no
tracked source was modified and the only untracked paths were generated
`node_modules`. Every removed tip is retained under
`refs/archive/worktree_cleanup_20261203/WORKTREE_NAME` in the old repository.
A verified independent bundle and JSON manifest are stored under
`../glitnir-migration-backups/2026-12-03/worktree-cleanup/`.
The old primary checkout and all branch/tag references remain intact.

## Renewed audit and retirement

The owner requested another audit before publication and asked that the old local
checkout be retired to prevent new work landing in it. An authenticated recheck
found old local and remote `main` both at `1988d0e`, no open old-repository PRs,
no remote feature branches, and no tracked local edits. No newer local work was
found in its reflogs or unreachable commits.

The source comparison accounted for all 485 old-main paths: 372 remain identical
in core, 49 were adapted, and all 64 removed from core have destinations or
replacement interfaces in the private package. All 1,397 distinct old Python test
function names remain represented across the split. These counts establish
coverage, not identical behavior or release qualification. Independent history,
feature-coverage and release reviewers found no missing old product work.

The history review also inspected 51 unreachable commit objects. Forty-four are
reachable from existing backup bundle heads. Seven additional amended/stash
objects contain equivalent or superseded work already represented in the source.
Before retirement, a complete copy of the old Git database was saved in
`glitnir-migration-backups/2026-12-03/renewed-audit/old-git-database.tar.gz` and
restored into a temporary directory to verify the old HEAD and all 51 objects.
The old database has stale commit-graph entries; its source objects and those
backup checks remain available without repairing or discarding history.

The whole old checkout is preserved at
`glitnir-migration-backups/2026-12-03/retired-old-glitnir`. Its original local path
contains only retirement instructions pointing to `glitnir-gimlelabs` for core
and `glitnir-taskvalet` for the private integration. The archive has rejecting
commit/push hooks and a disabled origin push URL. This retirement changes no
old GitHub repository, release or source commit.

The private integration remains active and private. Companion extraction PR #1
is open with automatic merge disabled; newer prepared-context commit `514c3a8`
remains on its own branch/worktree. The owner deferred its release. Its known
cache-fixture failure, browser research-view gap and deployment qualifications
are recorded for that later work. The research reader API and VS Code companion
are preserved; full standalone browser research-view parity is not claimed.
