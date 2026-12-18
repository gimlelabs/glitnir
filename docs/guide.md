# Glitnir user guide

See the [setup guide](../extension/media/setup.md) to install Glitnir.

## Using the preview

Right-click a `.lean` file in Explorer and choose **Open in Glitnir**, or run
**Glitnir: Open in Glitnir** from the Command Palette.

- **Notebook** renders the explanations and claim cards. Select a claim to open
  its Inspector. Use Contents or **Find a claim** to jump to a statement.
- **Source** shows the saved Lean file. **Edit in VS Code** opens the source editor.
  Use **Go to line** to focus a line number. Use the up and down arrow keys to
  move between visible lines and Enter to open a line in **Notebook**.
- **Explore** shows recorded claim relationships and any authored proof atlas.

Saving refreshes the preview. **More → Follow live edits** controls whether it
scrolls to changes. **Needs review** lists claims that need attention. Use
**Previous** and **Next** to visit them.

**Reading mode** hides Contents and the Inspector. Use the arrows beside it
to revisit claims. In Contents, search by section title or Lean name.
Hover over a linked claim in a card to preview its statement.

In **Explore → Claim graph**, larger notebooks have a searchable list grouped
by section. When there are no recorded links, the list replaces the diagram.
**Read explanation** jumps to a matching numbered heading when the match is
unique. A heading match does not establish a proof dependency.

Select an imported claim and choose **Show dependencies**. You can expand
several notebooks from the same project. Each file has a matching label
and tint. Arrows connect shared lemmas across the expanded notebooks.
Select **×** beside a filename to collapse just that file, or **Open notebook**
to read the selected proof. The graph uses saved results without rerunning
Lean. Glitnir only reads another notebook when you ask it to.

In the claim graph and derivation tree, choose **Fit width** to follow a
long proof vertically or **Fit all** for an overview. Select a claim or tactic
to bring it into view. Drag empty space to pan. Pinch or hold Ctrl or ⌘
while scrolling to zoom around the pointer. The percentage resets zoom to
100%. Choose **⛶** to fill the editor and press **Esc** to return.

For induction proofs, **Tree** can show named cases when Lean records their
tactics without linking the goals. Indentation then shows nested tactics.
Select a step to read its goals and jump to the source.

## Finding claims across notebooks

In VS Code, open a local Lake project and go to **Explore → Claim graph**.
Choose **Search project** to find a saved claim across notebooks or **Show
impact** for the selected claim. The starting point is purple. Direct users
have a solid blue outline and indirect users have a dashed outline. Select a
node to see its file, distance and connections, then choose **Open source**.
Choose **Show prerequisites** to see what the starting claim uses across
files. Arrows always point from a lemma to its user. **Show affected proofs**
returns to downstream users. **Back to notebook graph** restores your selection.

In the Command Palette, run
**Glitnir: Find Project Claim** and type a claim name, filename or saved
status. Select a result to open its Lean source.

**Glitnir: Show Claim Impact** lists direct and indirect users of a claim.
An indirect result names the previous claim on a shortest path.
Both commands read saved Glitnir checks on disk. They skip nested projects
and dependencies under `.lake`. Missing, truncated or outdated records can
leave gaps. Recheck affected files before relying on a result.

## Rechecking affected proofs

In an impact graph, choose **Recheck affected proofs**. Review the file order
and confirm in VS Code. Glitnir checks the whole starting notebook and each
known downstream notebook once, using recorded dependencies. Partial graphs
can miss uses. Save your Lean files and rebuild changed Lake imports first.
Recheck uses existing compiled imports. It does not rebuild dependencies automatically.

Use **Cancel** in the progress notification to stop. A failed check also
stops the queue. Completed checks keep their records. Check **Project health**
for results, including admitted proofs and assumptions. Reopen the impact
graph to see updated dependencies.

## Project health

In a local Lake notebook, open **More → Project health**. Select a count
to filter the file list, then choose a filename to open its Lean source.
**Refresh** reads saved checks from disk without running Lean.

The scan compares saved source and recorded local Lean inputs when available.
These can include other project files beyond direct imports.
It cannot verify all dependencies, the toolchain or unsaved edits.
**Unverified after edit** means the source through a claim still matches
its saved check, but the file changed. Recheck to confirm the result.
**Current inputs unverified** in the toolbar means Glitnir cannot confirm
the current source and dependencies match the last check.
A failed check can still have checked claims before the failure.
Files without records have unknown claim counts. The scan skips
nested projects, hidden folders and dependencies under `.lake`.

Choose **Recheck** beside a file to check its saved source after confirmation.
If imports changed, choose **Build project…** first. Confirm only for a trusted
project. This runs `lake build` locally outside the checker sandbox and can
download dependencies. Wait for the task to finish before rechecking.

### Compare a project with Git

In **Project health**, choose **Project changes…** and select HEAD, a local
branch or a recent commit. Glitnir compares saved Lean files and check records
with that snapshot. It leaves the working tree alone.

A regression means a previously checked claim with the same name and file now has
`sorry` or extra assumptions. Anonymous examples are excluded. Missing, stale or incomplete records can leave
the comparison inconclusive. The comparison does not run Lean or verify imports.

The list shows the regression count per file. **Needs recheck** means the
current results are missing or outdated. **No comparison** means a recheck
alone cannot establish a comparison, for example when a file was added or removed.

Choose a file to see claim changes or open a read-only source diff. While the
diff is active, use **Back to changes** or **Mark reviewed** in the status bar.
**Mark reviewed** remembers this exact comparison in your workspace.
Changing the source, saved results or baseline starts a new review for that file.
An incomplete scan can omit files, including large Git blobs. The list shows
up to 200 changed files.

## Follow a research goal

1. **Check** the notebook. In **Review**, search for the theorem you want to
   prove and choose **Set as goal**. Use **Protect theorem** separately to
   guard its statement during proof acceptance.
2. **Work on** opens the next unfinished prerequisite in the saved graph.
   You can edit locally, use **Ask Odin** or resume a run in **Proof queue**.
   Selecting a goal never starts an agent.
3. Compare attempts and their assumptions. **Review proof** checks the proposed
   edit locally. After **Apply and check**, inspect the goal and remaining
   admissions. You can undo the edit while the review is open.
4. Open **Show impact** to see downstream users or their prerequisites.
   Use **Export HTML** to share a static notebook. The research goal stays
   private. Share protection labels only with the explicit Review export.

VS Code stores one goal name and statement fingerprint per notebook in this
workspace. It recalculates the next step from saved results. If the statement
changes, compare it before choosing **Update goal**. **Clear goal** leaves
your Lean file, protection settings and run links intact.

**Goal verified** means the proof passed and the project inputs match.
**Goal checked in saved proof** means Lean accepted the saved proof, but
Glitnir could not verify the current project inputs. An unrelated admission
can remain in either case.

## Reviewing edits

Before editing, open **Review** and choose **Set baseline** under **Review options**
(or **Baseline and export** if you have protected theorems). Search for the
main theorem and choose **Protect theorem**. After the edit, run **Check**
and return to **Review**. Start with **Check first**, then follow a recorded
path to a protected theorem. A proof can inherit an admission or an axiom
even when its own source is unchanged.

**Go to line** opens the saved source. **Mark reviewed** saves your place
in this workspace. Reopen Review to resume at the first unread item.
Changes to a proof or its recorded evidence reset that mark. Rows without
a mapped claim reset on any saved edit. Replacing or clearing the baseline
clears all marks. Marking a proof reviewed leaves warnings in place.
**Next unread** follows the current search. Run a full check when only part
of the notebook was checked. Unverified inputs still need investigation.

Protection remembers the theorem name and recorded statement fingerprint
for this workspace and file. Changing the baseline or clearing review
history keeps protection. Choose **Unprotect** to remove it. Paths use
recorded references within the notebook and can be incomplete.

**Compare proofs** focuses on the two proof bodies and hides comments.
Choose **Show full source** to inspect the statements and surrounding text.
If Glitnir cannot separate both proofs, it keeps the source visible.

In a local Lake project, **Show impact** opens the saved downstream
dependencies in Explore. They may predate your edits. **Back to Review**
returns to the selected claim and refreshes its evidence.

Choose **Leave feedback** to draft a request for the selected claim.
Check the handoff preview before choosing **Copy handoff**. It includes
the notebook filename, claim, saved hashes, check status, assumptions and
any recorded path to a protected theorem. Paste it into your agent yourself.
Glitnir sends nothing and discards drafts when you close the preview.

### Connect to Odin

In a trusted local window on macOS or Linux, choose **Sign in with Gimle**.
If you previously saved a manual key in VS Code, run **Glitnir: Forget Gimle
API Key** first. Otherwise that key takes precedence over your CLI account.

Glitnir uses the [Gimle CLI](https://app.gimlelabs.com/account/setup) at
`~/.local/bin/gimle`. If you’re signed in already, it uses that account.
Otherwise, enter the code shown in VS Code in your browser within five minutes.
Leave both worker options off if you only want to submit or review proofs.
The CLI saves the login in the OS credential store. VS Code keeps the client
key in memory for the connection. Disconnect and run `gimle logout` to remove
the shared login locally. Revoke access in Setup to end existing access.

For a remote window or manual setup, choose **Use an API key**.
In [Gimle CLI and API keys](https://app.gimlelabs.com/account/setup#keys),
choose **Create key** and give it a name such as *Glitnir VS Code*.
Paste the full client API key into the VS Code password prompt. Odin runner
keys (`gimle_odin_`) and Glitnir worker keys (`gimle_worker_`) are for the
processes that perform the work.

After Gimle verifies the key, choose **Use once** or **Remember securely in
VS Code**. Remembered keys use VS Code SecretStorage and work across notebooks.
**Disconnect** ends a connection without deleting the saved key.
Run **Glitnir: Forget Gimle API Key** from the Command Palette to remove it
and disconnect all previews in this window. Other windows may still have
active connections. Revoke the key in Gimle Setup to disable it everywhere.

### Return to a proof

Open **Review → Proof queue** to find admissions and see which ones depend on
another unfinished claim. Choose **Show my runs** to sign in and **Resume**
to fetch a run again. Compare the proof text, line counts and assumptions
before reviewing an attempt. A worker result alone never changes a notebook.

Glitnir remembers up to 20 links per notebook in local VS Code workspace
storage, including the account ID, theorem name and time. **Forget** removes
a local link. Disconnecting leaves remote work running.

### Assign independent goals

Choose **Refresh plan** in the proof queue. **Assign** prepares one goal for
up to four agents. Check the time limit and the files you are sharing before
confirming. Agent providers may charge for each attempt. Glitnir checks the
saved notebook locally before sending a planned request. You can disconnect
and assign another ready goal while the agents work.

A waiting theorem links to its prerequisite in Review. Apply the prerequisite,
check the saved notebook and refresh the plan. A downstream theorem may
already pass. Incomplete dependency records and unresolved imports need
manual review. Glitnir never starts the next run automatically.

### Ask Odin for a proof

Select a theorem in **Review** and choose **Ask Odin…**. Arithmetic statements
can span several lines and use explicit natural number arguments such as
`(a b : Nat)` or `(left : Nat) (right : Nat)`. Glitnir closes the goal over
these arguments in order. Check that the preview matches your intention.

**Goal only** sends the theorem name, closed proposition, selected agents,
time limit and request ID. It omits the notebook. Use **Lake project** for
earlier lemmas in the file. Glitnir requires Lake when a goal uses a local
definition. A prepared project needs a saved `lake-manifest.json`. Both an
Odin runner and a Glitnir verifier need the same project alias, file,
manifest and compatible build. Lake notebooks can be up to 64,000 bytes.

**Inspect what will be shared** before checking the sharing box. A Lake run
adds the entire saved Lean file including comments, its relative path,
the insertion line, project alias and manifest hash. The file goes to
Gimle. Any matching runner and verifier can read it. Agents can inspect
the prepared checkout and share additional context with their providers.

Choose 5–300 seconds per agent. Select **Choose agents…** and sign in if
prompted. For Lake runs, Glitnir lists matching project offers. Select
one list, then up to four agents together and press Enter. Matching is by
project and agents. A busy runner may queue the request.

Confirm the account, destination, project and selected agents in VS Code.
Starting a run can incur costs. If the file or manifest changes, preview
the request again.

Use **Refresh** to see attempts. Standalone Lean can interpret notation
differently from your project. A worker check leaves the notebook and its
local warnings unchanged. Save the run ID to reopen it later. Disconnecting
does not stop remote work. If submission is uncertain, check Odin before
trying again. Identical requests in the same preview reuse the same run ID.

### Read an Odin Prover run

In **Review**, choose **Open Odin run…**. Paste a Gimle Prover link or run ID
and sign in if prompted. The extension
reads your account, the run and its linked checks from `https://api.gimlelabs.com`.
It sends no notebook content.
Choose **Disconnect**, close the preview or run **Glitnir: Disconnect All Odin Runs**
to end the connection. You can disconnect from the Command Palette even with unsaved edits.

**Refresh** reads the latest results. Each attempt shows the proposed proof
when Glitnir recognizes Odin’s wrapper. Expand **Verification block** to inspect
the exact Lean block sent to the worker, including generated declarations.
**Run details** shows the server, run ID and last refresh. While an attempt is
pending, **Refresh** also checks your verification workers. An Odin runner proposes
proofs. A separate Glitnir worker must be connected to verify them.

For a **Worker checked** standalone or matching Lake proof, choose **Try proof locally** and
confirm. Glitnir checks the full goal with the saved lines before the matching
theorem in the local Lean sandbox. The declaration must follow at least one
line and match the arithmetic goal exactly. The trial skips later claims and
leaves the notebook and check records untouched.

### Review and apply an Odin proof

Choose **Review proof** to compare the saved notebook with the proposed edit.
The declaration must end in `:= by` followed by a line containing only
two spaces and `sorry`. Glitnir preserves the statement and removes matching
`intro` steps for arguments the theorem already binds. The preview lists
local lemmas used by the proposed proof.

For an existing Lake run, Glitnir requires the same saved source, relative
file path, manifest and insertion point immediately before the theorem.
The goal may refer to a definition from earlier in that file. Glitnir
checks the proof locally with those earlier declarations in scope.

During either local review check, **Cancel review** leaves the file unchanged.
You can review the same attempt again. Cancelling a local review does not
stop a remote Odin run.

Inspect the diff and the dependent theorems. Glitnir checks both versions in
the local sandbox, compares every canonical Lean statement and checks all
protected statements against their pins. The selected proof, its dependents
and every protected theorem must pass. An unrelated admission may remain
only if its statement, replay dependencies and axioms are unchanged. A new
admission or a previously checked claim regressing blocks the edit.
Expand **Unchanged unfinished claims** to see what remains.

**Apply and check** asks for confirmation, revalidates the proposal, saves
the edit and checks the saved file. The confirmation shows the replacement
and its line number. Proof review shows the claim counts. Review marks stay
unchanged. If checking
fails after saving, inspect the file and choose **Retry check**. **Undo proof
edit** asks before restoring the admission and rechecks the notebook. These
actions require the same unchanged editor and review session.

For Lake runs, Glitnir compares the saved file, project-relative path and Lake
manifest at refresh. Matching those inputs does not establish that the local
environment or the theorem is unchanged. Standalone runs have no notebook binding.

Opening an existing run is read-only. Applying a proof is a separate, confirmed action.

### Changes dialog

**Changes** shares the same baseline as **Review**.

In a project notebook, read the saved file and choose **Changes → Mark notebook
reviewed**. After you or an agent saves edits, reopen **Changes** to compare
claims with that version. Expand a row to compare source, assumptions and
recorded dependencies. Minus and plus signs show removed and added lines.
Select **unchanged lines** to show more context.
Expand **Recorded Lean results** to compare assumptions and check status.
**Check** never replaces your review point.

For a changed claim with a saved check in a local Lake project, choose
**Show impact** to see downstream proofs in Explore. **Back to Changes**
returns to the comparison. If a check or the review point changed while
you were away, Glitnir refreshes the comparison.

The labels describe source differences and saved Lean results. They cannot
tell who edited a proof or establish that two statements are equivalent.
Inspect the full source for changes in notation, imports or definitions.
Review points are local to the VS Code workspace and file. Glitnir retains
one source copy with claim data (up to 1 MB) and up to 20 dates and hashes.
**Clear review history** removes both.

## Checking

Choose **Check**. In VS Code, Glitnir saves edits to the open notebook first.
It then elaborates the file in a sandbox
and independently replays its declarations in Lean's kernel. Checking requires
Lean 4.36.0. In a Lake project, build the dependencies first with `lake build`.
For Mathlib, run `lake exe cache get` before building.

| Claim status | Meaning |
| --- | --- |
| **Kernel checked** | The proof uses only Lean's standard axioms. |
| **Contains sorry** | The proof depends on `sorry`. |
| **Additional assumptions** | The proof depends on extra axioms. Inspect the list. |

Select a claim and choose **Check lines 1–…** to check through that claim.
Save your edits before using this action. Later claims retain their prior results,
marked **Not rechecked**. Unsupported
commands such as `#eval` and `#check` stop the check at that point. A stopped
or failed check gives no new verdict for unfinished claims. When Lean returns
a checked prefix, Glitnir drops the old result for the failing command and
shows later saved results as out of date until they are checked again.

Glitnir saves the verdicts in `<Notebook>.glitnir.json`. Its optional
`<Notebook>.glitnir-inputs.json` records the inputs used to compare freshness.
Keep the notebook and verdicts together in Git. The input map is regenerable
and can be large. Without it, readers see **Inputs unverified**.
Running **Check** regenerates the map.

**Last check** summarizes Lean's saved verdicts. **Input verification** reports
what Glitnir can establish about whether those verdicts apply to the current
inputs. The preview compares inputs in the background without rerunning Lean.
Each comparison is a sample.

A theorem can show **Kernel checked** and **Inputs unverified** together.
Lean accepted the proof when this claim was last checked. With the input map,
Glitnir can tell whether the compiled files have changed since then. In a Lake
project, Glitnir lacks a build record tying those files to their sources and data.
For example, a library's source may have changed while its compiled copy
stayed the same. Repeating **Check** alone cannot resolve this for Lake
projects, even when the notebook has no imports.

| Freshness | Meaning |
| --- | --- |
| **Checking freshness** | Comparison is running. Known changes still show as out of date. |
| **Out of date** | A captured input or the saved source for the result changed. |
| **Inputs unverified** | Provenance is incomplete. Lake builds stay unverified even when captured bytes match. |
| **Current** | For a supported loose-file check, the saved source and captured toolchain inputs match. |

Loose-file checks that use `include_str` or similar file or environment reads
stay unverified because those reads are outside the captured inputs. If Glitnir cannot read a
verdicts file, it displays new results without saving them. Move the old file
aside to resume saving.

### Imports and caches

**More → Project details** shows a Lake project’s toolchain and local dependencies.

The first check replays imported libraries. This can take many minutes for
Mathlib. Later checks reuse the replay while its inputs match. Changes to the
replay program or environment format can invalidate saved results and caches.

## Inspecting a proof

Select a claim and choose **Show proof steps** to see its tactics and the goals
before and after each step. In **Explore → Claim graph**, select a claim and
choose **View proof steps** to open its **Derivation**. If it has no recording
yet, choose **Show proof steps** there. **Steps** lists tactics in source order
with nested branch headings. In **Tree**, select a case heading to fold or
reopen its branch. **Expand all** reopens every case.
Select a tactic to see its source and goals. Use **Previous step** and **Next step**, or
the left and right arrow keys on a tactic, to walk through the proof.
**Surrounding source** highlights its line. For supported transitions,
Glitnir summarizes changes in the printed goals. Expand **Full Lean goals
and context** for the complete recording. In a narrow **Steps** pane, use **Details** and
**Back to steps** to move between the tactic and its goals.

Use **Refresh** to record the proof again. The latest ready or partial recording lives in
`<Notebook>.glitnir-observations.json`. Glitnir compares recorded inputs before
showing matched goals. Stale goals stay hidden. Loose-file observations are
historical. Review tactic text, goals and diagnostics for source or local paths
before sharing the recording.

If a different proof recorder wrote the saved goals, rename the observations
file before recording new steps. This keeps the original available.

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

Check results are independent of the recording. **Explore** shows a recorded
statement's uses and users. Authored proof atlases offer a reading route and
a statement graph, with **Search proof** and navigation history. The recorded
graph can omit dependencies used only by unfolding.

## The notebook format

Use column-zero `/-! … -/` comments for Markdown. Theorems and lemmas become
claim cards. Lean docstrings describe the declaration immediately below them.
Use `$…$` and `$$…$$` for KaTeX math.

```lean
/-!
# A first notebook

Explain the idea, then state and prove it.
-/

theorem hello : True := by
  trivial
```

Use a standalone `![Caption](assets/figure.png)` to embed an image and
`[Next](Next.lean)` to link a neighboring notebook. To check a linked notebook,
choose **Open in its own preview**. Use
[the authoring skill](../skills/glitnir-notebooks/SKILL.md) for annotation IDs
and directive syntax.

### Reading levels

Add ` {fold}` to a heading at levels 2–6. The section runs until a heading of
equal or higher rank. Its first paragraph is the summary. **Show through**
opens progressively deeper folded explanations, starting at **Overview**.
Each notebook keeps its own choices until the preview closes.

## Extension packages

For the optional Gimle and Forseti providers, see [setup](../extension/media/setup.md#gimle-and-forseti).
`-- @view` draws a model, `-- @evidence` runs a simulation, and `-- @decide`
proposes a block for Glitnir to check. Saved records can be edited. Choose
**Accept** to review the proposed code in a read-only tab. Choose **Insert
and Save** only if you trust the code, then run **Check** on the updated
notebook. Drawings and
simulations leave proof verdicts unchanged. In a Lake project, matching inputs
still show an **Unverified** note. If evidence or a decision says **Not compared**,
check the saved file and run it again.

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
