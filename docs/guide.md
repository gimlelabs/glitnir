# Glitnir user guide

Glitnir lets you read, inspect and check Lean notebooks in VS Code. A notebook
is an ordinary `.lean` file, with explanations alongside the definitions and proofs.
For installation, upgrades or a backend that will not start, use the
[setup guide](../extension/media/setup.md).

## Using the preview

Right-click a `.lean` file in Explorer and choose **Open in Glitnir**. This opens
its notebook without starting the Lean source editor. You can also use the
**Glitnir: Open in Glitnir** command from an open file.

- **Notebook** shows the mathematical narrative and claim cards. Use Contents
  to find a section or declaration; select a claim to open its Inspector.
- **Source** shows the saved Lean file. Line links connect it to the notebook;
  **Edit in VS Code** opens the source for editing.
- **Explore** shows recorded claim relationships or a guided proof atlas.

Saving the file refreshes the preview, including saves made by a coding agent.
**More → Follow live edits** controls whether the notebook scrolls to changes.
It does not start a proof check.

In narrow previews, lists of more than eight claims collapse into **Find a
claim**. Open it to filter by a claim's displayed or qualified name, then select
a result to jump to it. Enter selects the first match; Escape closes the finder.
Search and keyboard focus survive background freshness updates. Wide Notebook
views retain the Contents sidebar.

**Needs review** lists claims that are out of date, contain `sorry`, use extra
assumptions, or were not rechecked. Use **Previous** and **Next** to visit them.
An empty review list does not certify the file. The status beside the filename
separates the backend connection from check results; click it for details.

## Checking

Save the file, then choose **Check saved file**. Glitnir elaborates it in a
sandbox and independently replays its declarations in Lean's kernel. Checking
needs **Lean 4.36.0**. For a Lake project, build its dependencies first
(`lake build`; for Mathlib, first run `lake exe cache get`). A loose `.lean`
file can use the standard library without a Lake project. Files using another Lean version remain readable, but
Glitnir cannot check them.

| Claim status | Meaning |
| --- | --- |
| **checked** | The proof uses only Lean's standard axioms. |
| **admitted** | The proof depends on `sorry`. |
| **assumptions** | The proof depends on additional axioms; inspect the list. |

A failed, stopped or unavailable check is not a proof. Drawings and simulations
never change a claim's status. `native_decide` introduces an additional axiom
and therefore gives **assumptions**.

To check only the work so far, select a claim and use its **Check lines 1–…** action.
Later claims keep their earlier results, marked **Not rechecked**. Unsupported
commands such as `#eval` and `#check` stop checking from that point; the preview
explains where and why.

Results are saved in `<Notebook>.glitnir.json`, with the actual checking input
map in `<Notebook>.glitnir-inputs.json`, beside the source. Keep the notebook and
its results file in Git. The input map is a regenerable cache that the next check
rewrites. Committing it lets readers see **Out of date** when a recorded input
changes and, for a notebook outside any Lake project checked on the same
platform, **Current**; without it, results read as **Unverified** until they
check the file themselves. It can be large (tens of MB with all of Mathlib). A definite
change to a captured input makes the saved result out of date.
Missing or unsupported input provenance shows **Unverified**, with an explanation;
the previous proof verdict remains historical. Lake projects currently show
Unverified even when captured bytes match: this does not establish that compiled
imports reflect every source or embedded data input. Build-time provenance is
still needed for that. Links inside the installed toolchain (such as the Linux
vendor distribution's library links) are compared by the bytes they point to; a
link that leaves the toolchain, or any link among the project's inputs, stays
Unverified. Independent proof checks still run.
Toolchain-only checks can be Current when their captured
inputs and whole saved source match, unless the notebook reads files while it is
checked (`include_str`, `IO.FS` and the like): those files are not recorded, so it
stays Unverified. Once a check has recorded a Lake project's inputs, and they
still match, evidence there reads **Unverified** and drawings carry an Unverified
note, not out of date:
running them again will not change that. A decision candidate keeps its
**Candidate** label with the same note and can still be accepted; the next check
judges the inserted block. Before any check, or when an input changed or could
not be compared, evidence and decisions read **Not compared** and drawings carry
the Unverified note: check the saved file, then run them again. First open hashes the captured files; later opens
in the same backend reuse unchanged file hashes. Input maps use relative names
and content digests so they can be compared after moving a checkout.

If `<Notebook>.glitnir.json` exists but Glitnir cannot read it, for example
because a newer Glitnir wrote it, a check still shows its results but does not
save them, and the preview says why. Glitnir never replaces or deletes that
file; move it aside (rename it) to save results again.

The live preview opens the saved notebook while freshness is compared in the
background. **Checking freshness** means that saved results are Unverified;
known source changes still show out of date. A completed comparison updates the
cards. Later refreshes compare again, so the Pending state may reappear. This
does not rerun Lean or change the saved proof verdict. Candidate acceptance
still validates the saved source and environment before offering an edit.

### Imports and caches

The first check replays the imported libraries too, which can take many minutes
for Mathlib. Later checks reuse that replay while its inputs match; the notebook's
own declarations are always replayed. Some upgrades invalidate the cache and
saved results, so the next check takes longer. See
[development notes](../DEVELOPMENT.md#architecture) for the checking design and
[troubleshooting](../extension/media/setup.md#troubleshooting) for setup problems.

## Inspecting a proof

Select a claim, then choose **Show proof steps** in its Inspector. Glitnir records
the saved proof with Lean and shows the starting goals, each tactic, and the
goals before and after it. The latest ready or partial recording is saved beside the
notebook in `<Notebook>.glitnir-observations.json`; the existing
`<Notebook>.glitnir.json` check records are independent. On reopening, **Show
proof steps** compares the recorded source, recorder and Lake inputs before
showing matched goals. Stale goals stay hidden; loose-file observations remain
historical because their dependencies were not captured. A write failure is
reported in the preview. The sidecar contains recorded tactic snippets, goals
and diagnostics; those may include source text or local paths. Review it before
committing or sharing it. The file is private to your account by default.
Recorded goals are shown as observed, not as a new proof check.
If an annotation runs in several branches, its reading card keeps the prose
and **Proof steps** shows each execution; the card does not choose one branch's
goals. Use a distinct ID for each annotation in a claim. Duplicate IDs leave
those annotations in Source rather than creating ambiguous reading cards.
Inspection is a separate action from checking. Static HTML exports keep authored
explanations and their source links, but omit saved local propositions and goals;
the page labels that Lean context as omitted. An export does not read or bundle
the observation sidecar. Linked notebooks show their own authored explanations
without the referring notebook's observation. Open a linked notebook in its own
preview to load and compare its saved observation. This keeps observations
attached to the notebook whose source and Lake inputs were sampled.

Tools can read a saved observation without starting a proof recording or check:

```sh
python -m glitnir.notebook observation path/to/Notebook.lean
```

The command prints one JSON object with `format` equal to
`glitnir.proof-observation-report/v1` and `observation_format` equal to
`glitnir.proof-observations/v1`. It returns exit code 0 when it produces a
report; read `freshness.status` to determine whether goals can be used.

| `freshness.status` | `observation` | Meaning |
| --- | --- | --- |
| `absent` | `null` | The notebook exists but has no sidecar. |
| `matched` | Object | Saved source, recorder, and sampled Lake inputs match. |
| `stale` | `null` | Source, recorder, or captured input changed. |
| `unverified` | Object | Source matches, but loose-file dependencies were not captured; goals are historical. |
| `unavailable` | Object or `null` | A validated observation is historical if comparison failed; an unreadable source or invalid sidecar yields `null`. |

`freshness` has `status` and an optional `message`. A non-null `observation`
has `id`, `status` (`ready` or `partial`), `created`, `source_sha256`,
`environment`, `producer`, `nodes`, `explanations`, `errors`, and `warnings`.
Each node has a source byte range (`start`, `end`), a line/character `range`,
`parent`, `text`, `kind`, `declaration`, and `before`/`after` goal arrays. Nodes
may also have `before_ids`, `after_ids`, or `introduced_local`. Explanations
have `authored_id`, `markdown`, `declaration`, `parent`, and the same source
ranges. `observation.status` describes the recording's completeness; it never
supplies a proof verdict. The independent check record remains separate.

The sidecar read is capped at 16 MiB. Input comparison has a 120-second
deadline, though cleanup can take longer. The command does not modify the
notebook, sidecar, or other project files; comparison may write Glitnir scratch
or artifact-cache files. Freshness is a sample, so inputs can change after the
report. Goal text and diagnostics may include source text or local paths; review
the JSON before sharing it.

**Explore** shows the relationships recorded by a check. Select a statement to
see its uses and users, then **Show in Notebook** to return to the explanation.
The graph is a reading aid: it can omit dependencies used only by unfolding.

A walkthrough may also provide a proof atlas: **Read** explains an argument,
**Route map** follows a curated route, and **Statement graph** shows its mapped
statements. Use **Search proof**, route choices and navigation history to find
your way. These routes are explanations, not extracted proof dependencies.
Walkthroughs for incompatible Lean versions stay **Unchecked**.

## The notebook format

Put Markdown prose in column-zero `/-! … -/` comments. Everything between those
comments is Lean code. Named theorems and lemmas become claim cards; `/-- … -/`
docstrings describe the declaration immediately below them.

```lean
/-!
# A first notebook

Explain the idea, then state and prove it.
-/

theorem hello : True := by
  trivial
```

Use `$…$` for inline mathematics and `$$…$$` for displayed equations. Headings
structure the notebook. Add ` {fold}` to a heading to make its section
collapsible, with the first paragraph as its visible summary. Put readable
mathematical statements alongside important Lean definitions and theorems,
preserving their assumptions and quantifiers. Mathematics uses KaTeX-compatible
LaTeX; handwritten prose and formulas are explanatory, not checked translations.

### Reading levels

Use headings of levels 2–6 with `{fold}` to build nested explanations:

```lean
/-!
## Main result {fold}

Under the stated assumptions, every trajectory stays bounded.

### Why it works {fold}

Energy cannot increase, which confines the trajectory.

#### The calculation {fold}

Expand the derivative and establish its sign here.
-/
```

A section includes subsequent prose and Lean declarations up to the next heading
of equal or higher rank. The first paragraph is its visible summary. Make each
level a coherent account, keeping essential assumptions and limitations in the
summary and placing detailed reasoning in later paragraphs or nested sections.

The **Show through** controls appear above notebooks with folded sections:

- **Level 1 · Overview** is the initial view: all folded sections are closed.
- **Level 2** opens outer sections, revealing their details and child summaries.
  Further levels open progressively deeper sections.
- **All levels** opens every section. Lean source/proof folds stay independent.

Reading levels count nested folded sections, not heading numbers. An ordinary
heading stays expanded; jumping from `##` to `####` creates no extra reading
level. Click a section summary to open or close just that branch. The controls
reflect the resulting folds, with **Custom depth** when no preset matches.
Navigation to a hidden claim or section opens its ancestors.

Depth choices and individual folds survive saved-file refreshes and view switches
within the preview, independently for each linked notebook. Newly added sections
follow that notebook's last chosen depth (or Overview if none was chosen).
Reopening the preview starts at Overview. Static HTML exports start with all
sections open and retain native section folding; they have no depth toolbar.

An image on its own line, `![Caption](assets/figure.png)`, embeds a local image
from the notebook's `assets/` folder. `[Next](Next.lean)` links to a sibling
notebook; Glitnir reads it in the same panel, with Back and Forward navigation.
To check that notebook, choose **Open in its own preview**.

For the full authoring conventions and directive syntax, use the
[notebook authoring skill](../skills/glitnir-notebooks/SKILL.md).

## Extension packages

Ordinary Lean and Mathlib notebooks need no plugin. For authorized Forseti
projects, obtain the privately distributed provider wheel and run
**Glitnir: Install Extension Package… → Forseti → Choose downloaded wheel**.
Choose the `z3` extra if you want decision procedures.

- **Views** (`-- @view`) draw supported circuits and models.
- **Evidence** (`-- @evidence`) runs simulations and displays their results.
- **Decisions** (`-- @decide`) propose a proof or refutation as a Lean block.
  Glitnir checks that block before **Accept** inserts it into the saved notebook.
  An unresolved decision establishes neither the claim nor its negation.

The notebook must import the Lean libraries its directives use. The private
provider repository lists supported goals, options and dependencies. The
[setup guide](../extension/media/setup.md#the-forseti-plugin)
covers installation. Packages share the backend environment, so changes affect
other windows using it too; reopen their previews after installing or upgrading.

## Export and history

Choose **More → Export HTML** for a self-contained, light-mode page with the
rendered notebook and its complete saved Lean source. It works offline without
scripts. Export linked notebooks into the same folder to retain links between
them. Export the linked notebooks first, then re-export the referring notebook.
The snapshot records results as they stood when exported; it does not
check them or keep them up to date.

**More → History** shows recent Git commits of the notebook and their diffs.

## Coding agents

Run **Glitnir: Set Up Coding Agent**, choose the workspace and agent, then start
a new agent session and ask it to use `glitnir-notebooks`. The command supports
Codex and Claude Code, or exports the skill for another agent. Use
**Glitnir: Copy Validation Command** to give an agent the command for checking
the notebook.

Optional execution providers, experimental in 1.x, can run saved-file checks
remotely. Install their
Python package and companion editor extension, then follow that provider’s setup.
Proof inspection, views, evidence and decisions continue to run locally.

## Settings

Use **Glitnir: Open Settings** to choose the backend Python, adjust Lean's time
and memory limits, or choose an installed execution provider. Reopen previews after changing their
runtime settings. The defaults allow ten minutes and up to 16 GB for Lean;
the memory default is lower on smaller machines. Import replay has its own
longer time limit.

## Keyboard shortcuts

Single keys work when the preview has focus, outside text fields. Press **?**
to see the shortcuts. Navigation never starts a check.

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
