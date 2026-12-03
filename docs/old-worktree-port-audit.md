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
