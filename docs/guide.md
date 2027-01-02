# Glitnir user guide

Press **F1** in VS Code and run **Glitnir: Welcome**.
If you need help installing Glitnir or Lean, see [setup](../extension/media/setup.md).

- **Try Glitnir** opens a local copy of a proof about odd numbers. Choose **Set Up** if prompted. With Lean 4.36.0 installed, choose **Check** and look for **Proof verified**. Choose **Full notebook** to explore the proof.
- **Create a notebook** asks where to save a new `.lean` file. The example counts seats in two rows.
- **Open a notebook** lets you pick an existing Lean file. You can also right-click one in Explorer and choose **Open in Glitnir**. Only trust folders you recognise.

## Using the preview

**Notebook** shows the explanation and the claims. Select a claim to inspect it.

**Source** shows the saved Lean file. Search the outline for a theorem or choose **Fold proofs** to scan statements. Hover over a linked name or focus it with Tab to preview a local declaration. Follow the link to jump there, or select a line number to return to **Notebook**.

Red marks flag `sorry` and `admit`. Look for **!** beside folded proofs. These are reading aids. Use **Check** to verify the proofs.

Choose **Edit in VS Code** to change the file.
Save to refresh the preview. Use **More → Follow live edits** to follow an agent’s work.

## Inspecting a proof

Choose **Create a notebook** on the welcome screen and save the example about seats.

1. Choose **Check**, then **Explore → Claim graph**. An arrow runs from a result to the proof that uses it.
2. Select `extra_seats`. It uses `seats_in_two_rows` to count the seats after each row grows by one.
3. Choose **View proof steps**. If there’s no recording yet, choose **Record proof steps** in **Derivation**. **Refresh** records the proof again.
4. Select a tactic in **Steps** to compare goals before and after it. Watch the proof double the longer row and then expand the product.

In proofs that split into cases, switch to **Tree** and select a case heading to fold its branch.

Recorded goals are separate from check results. Loose files show historical goals.
The graph can miss dependencies, including those used only by unfolding a definition.

<details>
<summary>Saved proof recordings and freshness codes</summary>

The latest ready or partial recording lives in
`<Notebook>.glitnir-observations.json`. Glitnir compares recorded inputs before
showing matched goals. Stale goals stay hidden. Loose-file observations are
historical. Review tactic text, goals and diagnostics for source or local paths
before sharing the recording.

After an upgrade, **Show proof steps** can rerun Lean and replace a compatible
recording even if the source is unchanged. Copy the observations file first if
you want to keep it. If Glitnir reports an incompatible recorder format,
rename the file before recording new steps.

Tools can read a saved observation with:

```sh
python -m glitnir.notebook observation path/to/Notebook.lean
```

The command returns one `glitnir.proof-observation-report/v1` JSON object and
exits 0 when it produces a report. The sidecar format is
`glitnir.proof-observations/v1`. Its size limit is 16 MiB. Input comparison
has a 300-second deadline, plus any cleanup time.

| `freshness.status` | `observation` | Meaning |
| --- | --- | --- |
| `absent` | `null` | The notebook exists but has no sidecar. |
| `matched` | Object | Saved source, recorder, and sampled Lake inputs match. |
| `stale` | `null` | Source, recorder, or captured input changed. |
| `unverified` | Object | Source matches, but loose-file dependencies were not captured; goals are historical. |
| `unavailable` | Object or `null` | A validated observation is historical if comparison failed; an unreadable source or invalid sidecar yields `null`. |

</details>

## The notebook format

Use column-zero `/-! … -/` comments for Markdown. Theorems and lemmas become
claim cards. Lean docstrings describe the declaration immediately below them.
Use `$…$` and `$$…$$` for KaTeX math.

```lean
/-! # Two rows of seats

Each row has $n$ seats. We can count by adding or by doubling.
-/

theorem seats_in_two_rows (n : Nat) : n + n = 2 * n := by
  rw [Nat.two_mul]
```

### Reading levels

Add ` {fold}` to a heading at levels 2–6. The section runs until a heading of
equal or higher rank. Its first paragraph is the summary. **Show through**
opens progressively deeper folded explanations, starting at **Overview**.
Each notebook keeps its own choices until the preview closes.

## Checking

In **Notebook**, **Source** and **Explore**, **Check** saves and checks only
the open notebook. Use **Impact → Recheck** to check affected notebooks.

Glitnir runs Lean and replays the
declarations in Lean’s kernel. **Last check** shows the saved verdicts.

| Claim status | Meaning |
| --- | --- |
| **Kernel checked** | The proof uses only Lean's standard axioms. |
| **Contains sorry** | The proof depends on `sorry`. |
| **Additional assumptions** | The proof depends on extra axioms. Inspect the list. |

For a long file, save first and choose **Check lines 1–…** on a claim.
Later claims are **Not rechecked**. A stopped check gives no new verdict for unfinished claims.

**Input verification** tells you whether those verdicts still apply.
A proof can be **Kernel checked** and still have **Inputs unverified**.
For example, a Lake library’s source may have changed since it was compiled.
Rebuild changed imports before checking again.

| Freshness | Meaning |
| --- | --- |
| **Comparing inputs…** | Comparison is running. Known changes still show as out of date. |
| **Out of date** | A captured input or the saved source for the result changed. |
| **Inputs not verified** or **Inputs unverified** | Glitnir cannot confirm all the inputs used by Lean. |
| **Build not verified** | The recorded files match, but Glitnir cannot confirm how Lake compiled the imports. Check uses existing builds, so this label can remain after a successful check. |
| **Current** | For a supported loose-file check, the saved source and captured toolchain inputs match. |

Glitnir saves the verdicts in `<Notebook>.glitnir.json`. Its optional
`<Notebook>.glitnir-inputs.json` records the inputs used to compare freshness.
Keep the notebook and verdicts together in Git. The input map is regenerable
and can be large. Without it, readers see **Inputs unverified**.
Running **Check** regenerates the map.

### Imports and caches

In a Lake project, run `lake build` first. For Mathlib, run `lake exe cache get` before building.

**More → Project details** shows a Lake project’s toolchain and local dependencies.

The first check replays imported libraries. This can take many minutes for
Mathlib. Later checks reuse the replay while its inputs match. Changes to the
replay program or environment format can invalidate saved results and caches.

## Reviewing edits

1. Before editing, choose **Review → Review options → Set baseline**. If you already protect theorems, look under **Baseline and export**.
2. Search for the main theorem and choose **Protect theorem** to remember its statement.
3. After editing, run **Check**. In **Review**, start with **Check first**. Follow dependencies to see whether a new `sorry` or axiom affects a protected proof.
4. Use **Go to line** to read the source. **Mark reviewed** saves your place. Warnings stay visible. Choose **Next unread** to continue.

**Changes** uses the same baseline. In a project notebook, **Changes → Mark notebook reviewed** sets the version to compare against later edits.

## Coding agents

Run **Glitnir: Set Up Coding Agent**, pick Codex or Claude Code, then start a
new session and ask it to use `glitnir-notebooks`. You can also export the
skill for another agent. **Glitnir: Copy Validation Command** gives the agent
a command to check the notebook.

To include agent context, set a Review baseline and ask the agent to record
a review session using the notebook skill before it edits. Glitnir shows the
latest self-reported name, time and summary only when both versions match.
Anyone with file access can write a report. It does not verify authorship or
affect Lean results. Keep `*.lean.glitnir-session.json` out of Git and delete
the file to remove the report.

## Follow a research goal

Run **Check**, then open **Review → Research goals → Add goal**. Search by
theorem name or line number. Glitnir remembers your list for this notebook
in the VS Code workspace. **Move to top** chooses the goal shown in Review.
**Stop tracking** leaves theorem protection in place.

Choose **Set baseline** before editing to see source differences. After the
next **Check**, select a blocked goal to follow the dependency path to a proof
gap. Expand a long path to inspect individual claims. **View source** opens
the corresponding lines. **Open in Review** lets you inspect the full change
or protect the theorem.

Choose **View in graph** to follow one goal, or **Explore → Claim graph →
Goals** to see all tracked goals. The red link selects the recorded proof gap
that blocks the most original goals in this notebook. Fixing it may still leave
other gaps. Select a count on a dashed arrow to reveal the middle claim. Repeat
to narrow a long path, or search for a particular lemma.

**Show prerequisites** brings back checked branches. Select an imported
claim and choose **Show dependencies** to inspect a linked notebook when its
saved results are available. The graph uses saved checks. Opening a branch
doesn't run Lean or change the notebook.

**Saved proof** means Lean checked the proof but project inputs remain
unverified. A proof of a changed statement can pass the kernel check and
still fall outside the count of proofs matching your original goals.

**Goal checked** means the saved check covers this theorem and its prerequisites,
and Glitnir found matching project inputs, theorem name and elaborated type.
A different proof can still match. Changes to imported inputs require review,
even if the printed theorem looks identical. The comparison includes local
definitions reached by the statement and can flag unrelated project changes.
It relies on the saved evidence and your workspace. It does not independently
verify a proof against a frozen, owner-approved proposition.

If you see **Statement unverified**, run **Check** first. Keep the existing
protection or goal while you check. If the statement matches, keep the
selection and review any remaining warnings separately.

If the saved selection predates statement tracking, compare the checked
statement and its definitions with the original. Only if they match your intent,
choose **Update goal** for a goal or **Unprotect** then **Protect theorem** for
a protection. These actions replace the original selection.

### Ask Odin for a proof

In a trusted local VS Code window, Glitnir checks for a saved key or an existing
[Gimle CLI](https://app.gimlelabs.com/account/setup) login when the first notebook opens.
If your name doesn’t appear beside **Lean jobs**, choose **Sign in with Gimle**.
A saved key takes precedence. Run **Glitnir: Forget Gimle API Key** to switch to the CLI.

Open your account menu to see the verification worker status. If none is connected,
choose **Connect a worker** to open setup. The menu also links to Odin Prover and
Glitnir Verify. **Disconnect window**
clears the connection from all notebooks in this window. Your saved login stays
available. Local proof checks and Review work without signing in.

To request a proof, select a theorem in **Review** and choose **Ask Odin…**.

Check the goal and choose **Inspect what will be shared** before confirming.

- **Goal only** sends the theorem name, closed proposition, selected agents, time limit and request ID.
- **Lake project** lets a proof use earlier local definitions. It also sends the entire saved file, including comments, relative path, insertion line, project alias and manifest hash to Gimle. Matching runners and verifiers can read it. Agents may share checkout context with their providers.

Select **Choose agents…** and review the account, agents and time limit.
Each attempt may cost money. Disconnecting leaves remote work running.

### My runs

Once signed in, choose **Review → Open Odin**. **My runs** lists your
ten most recent Odin runs across devices. Select one to inspect the attempts.
**Opened here** marks a run previously submitted or opened here on this device.
**Same theorem name** is a search hint. Check the statement before using a proof.
Use **Paste run link…** for older runs.

Active runs refresh every 15 seconds while Review is visible. A message above the
results tells you when a worker has checked a proposal. You can also choose
**Refresh**. If the connection drops, refresh before using a proof.

An Odin runner proposes a proof. A separate Glitnir worker verifies it.
**Worker checked** is the result for that proposal. Use **Check** for your
current notebook. Opening a run never submits your file or starts a new job.
**Disconnect** clears the run from Review and leaves remote work running.

### Review and apply an Odin proof

Choose **Review proof** to compare the saved notebook with the proposed edit.
The declaration must end in `:= by` followed by a line containing only
two spaces and `sorry`. Glitnir preserves the statement and removes matching
`intro` steps for arguments the theorem already binds. The preview lists
local lemmas used by the proposed proof.

Check the diff and affected theorems. Glitnir checks both versions locally,
compares their statements and checks protected theorems. New admissions and
regressions block the change. Review **Unchanged unfinished claims** separately.
If the file or Lake project changed, check the inputs again before proceeding.

**Cancel review** leaves the file alone. **Apply and check** asks for confirmation,
saves the change and checks the file. If that check fails, the edit is already
saved. Choose **Retry check** or **Undo proof edit** in the same session before editing further.

## Finding claims across notebooks

Open **Explore → Claim graph** and type in **Find a claim**. Search includes
notebook claims beyond the drawing limit. **Focus** shows the selected claim
and its direct connections. **Full graph** returns to the notebook graph.

Choose **Overview** to start with the notebook sections. Use **+** to peek
inside a section or open it to follow the proofs. A number such as **+23**
stands for 23 intermediate claims. Select it to reveal the middle claim.
Search by name or source line to jump straight to a proof. **Esc** goes back.

In a shared revision, choose a recorded tactic below the proof to highlight
its lines and compare the goals before and after it. **Open Derivation**
shows the branches. A warning about `sorry` can come from a lemma the proof uses.

In a trusted local Lake project, select the project name above the sections
to see which notebooks use results from other files. The arrows come from
saved checks and may be incomplete. Opening a file does not run Lean.

In the inspector, **Saved result** describes the recorded check. Expand
**Inputs** to see why a comparison is uncertain. **View proof steps**
opens the selected theorem in Derivation and loads any saved recording
without starting a new recording. If none exists, choose **Record proof steps**
to record it. Use **Refresh** to replace a stale recording.
**Show in Notebook** takes you to the statement.

In a local Lake project, choose **Impact** to follow **Affected proofs** or
**Prerequisites** across files. To start from another notebook, click the
search field and choose **Search project**.

### Rechecking affected proofs

In **Impact → Affected proofs**, **Recheck notebook** checks the whole saved
file immediately. For multiple files, **Recheck 3 notebooks** (for example)
shows the order first. Choose **Recheck** to start or **Cancel** to go back.

The starting claim determines which notebooks to check, even when you select
another node. The count includes known dependents beyond the visible graph.
Incomplete records can miss uses. Save your Lean files and rebuild changed Lake
imports first. Glitnir uses the existing builds and stops at the first failure.
You can cancel a running check in the inspector or the VS Code notification.

### Project health

In a local Lake notebook, open **More → Project health**. Select a count
to filter the file list, then choose a filename to open its Lean source.
**Refresh** reads saved checks from disk without running Lean.

In **Project health**, choose **Project changes…** and select HEAD, a local
branch or a recent commit. Glitnir compares saved Lean files and check records
with that snapshot. It leaves the working tree alone.

## Extension packages

For the optional Gimle provider, see [setup](../extension/media/setup.md#gimle-provider).
`-- @view` draws a model, `-- @evidence` runs a simulation, and `-- @decide`
proposes a block for Glitnir to check. Saved records can be edited. Choose
**Accept** to review the proposed code in a read-only tab. Choose **Insert
and Save** only if you trust the code, then run **Check** on the updated
notebook. Drawings and
simulations leave proof verdicts unchanged. In a Lake project, matching inputs
still show an **Unverified** note. If evidence or a decision says **Not compared**,
check the saved file and run it again.

## Share a notebook

1. Save your changes. In the rendered notebook, press **F1** and run **Glitnir: Share Notebook to Gimle…**. Sign in and choose a project on a server with sharing enabled.
2. Review the upload before confirming. It includes the complete saved source, prose, results and any matching recorded goals. If the file matches Git, it also includes the commit and relative path. Later edits stay local until you share again.
3. In Gimle **Projects**, choose **Manage access** on that revision. Enter the reader’s GitHub username with or without `@` and grant read or comment access. They need to have signed in to Gimle with GitHub.
4. Choose **Claim link** in Notebook or **Proof link** in Overview. Readers with access can open the link in a browser or paste it into **Glitnir: Open Shared Claim…** in a trusted VS Code window. For first-time sign-in, open a Glitnir notebook preview first.

In the browser, choose **Discuss claim** in the inspector to start a conversation. **Glitnir: Project Discussions…** lists unread threads, mentions and assignments across notebooks. All readers of a revision can see its comments.

The shared view shows saved results. Run a fresh check on the local project in VS Code. See [discussion history and access across revisions](../web/README.md#project-discussions).

## Propose and review a proof

1. The owner runs **Glitnir: Share Lake Project Revision…** in VS Code. In the workspace, choose **Manage access**, enter a GitHub username and select **Can propose proofs and add notes**.
2. Starting with a local copy of that revision, edit one theorem or lemma with a `by` proof. Keep the statement, other declarations and Lake inputs unchanged. Save and check the project.
3. Run **Glitnir: Share Lake Project Revision…**, choose the shared project and the revision you started from. Review the file list before choosing **Submit proof proposal**. This sends the whole saved snapshot.
4. The owner opens **Glitnir: Open Project Workspace…** or the project in Gimle. Choose **Review revision** and inspect the proof, assumptions and dependent claims. **Accept proof** updates the shared revision. **Decline** preserves the proposal in history. Both decisions require a reason. Neither changes local files or independently verifies the proof.

If the shared project has moved, compare both versions and submit your edit against the new base. Blocked proposals need a new check and a fresh submission.

Open **Memory** to search questions, failed attempts, counterexamples and decisions across revisions you can access. Select an entry to revisit its claim or proof comparison. Decision reasons are shared with the proposer. Notes stay on the revision where they were added.

## Work on a shared revision

Open **Glitnir: Open Project Workspace…** or open the project in Gimle.
The project owner can choose a claim in the current revision and then
**Protect statement** to require independent checks before accepting a proof.

- **Ask Odin** sends the entire saved Lean file to the selected runner for a single proof. Enter the Lake project name configured on that runner. Check the preview and cost warning. After the candidate passes its first check, choose **Create proposal** to see the change.
- **Start study** compares two teams. Set a limit of 3–16 proof attempts across all rounds. Research turns can incur additional costs. In **Research**, read the reports, cancel a running study or resume at a checkpoint.
- **Verify revision** asks an enrolled worker to replay the project. Owners can grant a reader a limited number of checks under **Manage access → Checks**. Access and allowances are specific to one revision.

Review the proposal and its dependencies. An Odin proposal or a change to
a protected project needs a successful independent replay before acceptance.
A checked candidate alone is insufficient. **View receipt** shows what was
checked, including assumptions and revision identifiers. Queue time ends when a
worker takes the job. Worker time includes any wait for its local Lean process.
The worker currently supports self-contained Lean 4.36 libraries with a
default Lake TOML configuration. Projects with external packages still need
local checks.

After accepting, the owner can choose **Apply locally…** in VS Code. Choose
the matching checkout, review the diff and confirm the edit. Save and run
**Check** for fresh local results. Auto Save may save immediately. If the
checkout has changed, compare the revisions and reconcile your edits first.

**Export revision** saves private Lean sources, configuration and available
verification evidence. Review the complete bundle before sharing. You can
[prepare an offline project](../web/README.md#prepare-a-portable-project)
without uploading anything.

## Export and history

**More → Export HTML** writes a self-contained snapshot with its saved Lean
source and the results available at export time. To include a Derivation, open
**Show proof steps** first, then choose **More → Export HTML with proof steps**.
This includes recorded tactics and goals for all claims with matching source
and Lean inputs. Review the goals before sharing. The offline copy cannot recheck them.
Open **Proof summary** in the HTML to jump to admissions, skipped checks
and other results. Ordinary exports omit your protection labels. To include
them, choose **Review → Baseline and export → Export HTML with protected labels**.
Missing protected statements appear as a count. The export omits research goals,
Odin run links and review notes.
Export linked notebooks first and into the same folder to preserve their links.
**More → History** shows recent Git commits and diffs.

## Settings

Run **Glitnir: Open Settings** to choose a backend Python, change time or
memory limits, or select an installed execution provider. Reopen previews
after changing runtime settings. Remote saved-file checking through providers
is experimental. Proof inspection, views, evidence and decisions run locally.

## Keyboard shortcuts

Press **?** with the preview focused. Single keys work outside text fields.

<!-- shortcuts:start (a test keeps this table equal to the preview's list) -->
| Keys | Action |
|---|---|
| `j` `k` | Next / previous claim |
| `n` `p` | Next / previous claim that needs attention: out of date, not rechecked, contains sorry, additional assumptions, or where checking stopped |
| `s` | Switch between notebook and Lean source |
| `g` | Show the recorded proof graph |
| `i` | Show or hide the claim inspector in Notebook |
| `r` | Check the saved file through the selected claim |
| `e` | Edit the selected claim in VS Code |
| `?` | Show these shortcuts |
| `Esc` | Close this dialog or the History panel |
| `⌘K` then `G` (macOS), `Ctrl+K` then `G` (Linux) | In the Lean editor: show the cursor’s place in Glitnir. Release the first keys before G |
<!-- shortcuts:end -->
