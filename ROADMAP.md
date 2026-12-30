# Glitnir roadmap

Proposed sequence after 2.1, December 2026. Each milestone has a demonstration that determines whether it is ready. Versions describe scope, not delivery dates.

**One Lean project, two ways to work.** Desktop remains a local-first VS Code extension. People and local agents can edit Lean files directly, with Odin optional. Web is a browser workspace for reading, directing agents and reviewing proposals. Lean source is visible and read-only there. A desktop save is private until explicitly shared.

## 3.0 development review

The local build combines the milestones below in the shared project workspace.
See the [workflow](docs/guide.md#work-on-a-shared-revision) and
[offline replay instructions](web/README.md#replay-without-an-account).

| Milestone | Implemented and exercised locally | Still to validate or extend |
| --- | --- | --- |
| 2.4 | One proposal tied to a revision, protected statements, project replay and an explicit desktop diff | Live paid runner trial, helper and multi-file edits |
| 2.5 | Two research teams, proof limits, approval at checkpoints, retries, cancellation and usage reports | Actual provider spend and recovery after a real interruption |
| 2.6 | Reader allowances for one revision, revocation, expiring leases and a rotating worker for one owner's projects | Hosted service across independent owners and scheduling under load |
| 3.0 | Two-account rational interval investigation, protected conclusion, source-bound export and independent replay | Staging with real accounts, external dependencies for the original real interval example and approval for public distribution |

The browser and VS Code use the same project view. Deploy the matching reader
and API together, then verify both with an enrolled worker before release.
The service supports self-contained default Lake TOML libraries on Lean 4.36.
Only the owner can launch paid work. A proof attempt limit does not cap total
provider charges.

## 2.2 · Shared reader

Start with the same saved notebook, renderer and proof observations in VS Code and a browser. Compare the exposition, source, claim dependencies, tactic order, branches and goals. Mark imported results as historical. Keep the browser independent of a running editor or local Lean process.

The first fixture asks whether a continuous bounded function on the half-open unit interval must attain a maximum. For the identity function, the midpoint between any proposed maximum and one gives a larger point. Follow the proof to the midpoint lemma in both interfaces.

- [x] Compare the [local read-only browser prototype](web/README.md) with VS Code on the same saved source.
- [x] Extract the host capabilities needed for the reader, including safe asset handling and a missing-recording state. Keep rendering and proof logic shared.
- [x] Share one saved notebook from VS Code to an authenticated Gimle project. Reopen the exact snapshot and follow the supporting lemma in the browser. Deny access to other accounts.
- [x] Grant a second account access to one revision and exchange comments on the midpoint lemma between VS Code and the browser. Check read-only access and revocation.
- [x] Show discussion activity and personal unread counts in Notebook and Claim graph. Synchronise replies, resolution and reopening between two accounts.
- [x] Review unread, open and resolved discussions across shared notebooks in a project. Verify that withdrawing one revision updates both readers.
- [x] Mention commenters and assign reviews in either host. Carry discussions to matching checked claims and verify access changes with two accounts.
- [x] Bind shared links to a full Git commit, path and claim when the saved file matches HEAD. Keep snapshot-only links for other files. Reopen the supporting lemma directly from either host.
- [x] Keep recorded dependencies accessible beyond the diagram limit. Check both graph scopes and follow a claim from the final page of a 257-claim list.
- [ ] Validate with a reader who has no local Lean installation and with a large, multi-file project. Desktop must still work offline.

## 2.3 · Projects and research memory

Connect each research project to versioned Lake sources, toolchains and resolved dependencies. Link questions, notes, failed attempts, counterexamples and decisions to the relevant claims. Keep local drafts and personal review state separate. Demonstrate a colleague sharing a new proof and the browser reopening it without copying code. Preserve both changes if the shared head moves.

- [x] Share saved Lake projects from VS Code with explicit confirmation. Browse files, claims and configuration in both hosts. By default only the owner can see project history.
- [x] Compare immutable revisions, surface recorded admissions and trace downstream claims. Preserve concurrent edits separately without writing to the local checkout.
- [x] Grant read or note-writing access to individual project revisions separately from single-notebook permissions. Link research notes to a recorded claim by revision, file and declaration. Keep private notes separate until explicitly linked.
- [x] Propose one checked tactic proof from a shared base. Review the saved source and recorded assumptions in either host. Preserve competing edits and require an owner decision.
- [x] Search accessible research notes and decisions across revisions. Reopen the original claim or proof comparison.
- [ ] Validate the matching browser build on staging with two real GitHub identities and a reader without Lean installed.

## 2.4 · Odin edits and Glitnir Verify

Start with one explicit proof request. Present the exact proposed edit, canonical statement, assumptions and effect on protected theorems. Require a separate worker to check the resulting revision, including imported inputs. An accepted edit creates a revision. Acceptance alone confers no verification status. Reject stale proposals, hidden admissions and altered statements. Extend to helpers and multi-file edits only after the single-proof path is reliable.

## 2.5 · Coordinated research

Turn a goal into dependency-ordered assignments. Compare approaches from several agents, preserve useful failures and give researchers control over scope, cost, cancellation and approvals. Demonstrate resuming an interrupted investigation without duplicate dispatch or expenditure.

## 2.6 · Collaboration and shared compute

Add team permissions, sponsored allowances, isolated jobs, fair scheduling and independently replayable receipts. A second researcher should be able to finish a task on authorised institutional machines without sharing credentials or operating a personal worker.

## 3.0 · Integrated research platform

Demonstrate the full two-person interval investigation. A browser researcher poses the question, a desktop collaborator contributes the midpoint lemma and both inspect the same independently verified revision. Publish a reproducible project alongside the readable notebook. Measure setup time, cost per accepted result, queue delay, failed attempts and independent replay success.
