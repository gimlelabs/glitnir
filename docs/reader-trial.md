# Reader trial protocol

This is the protocol for a small, practical trial of Glitnir before 1.0. People
who read mathematics, and who do not know how Glitnir is built, use it on a
prepared exercise while a facilitator records what they do and say. The trial
asks one question: **do readers understand what the claim statuses and saved
results mean, and can they use the main journey without being misled?**

No session has been run. This document is a plan, not a result. Nothing in it,
and nothing an agent writes about the exercise, counts as reader evidence.

The exercise is in [`examples/reader-trial/`](../examples/reader-trial/).
`participant/` holds the only files a participant's folder may contain: one
notebook per variant, `Notebook.lean`, and its `lakefile.toml` and
`lean-toolchain`. `facilitator/` holds the answer key, the claim states through
the session and the script that prepares a participant's folder. Read
[its README](../examples/reader-trial/facilitator/README.md) with this protocol.

## Contents

1. [Purpose and evidence](#purpose-and-evidence)
2. [What participants see](#what-participants-see)
3. [Participants](#participants)
4. [Information and consent](#information-and-consent)
5. [Facilitator setup](#facilitator-setup)
6. [Running a session](#running-a-session)
7. [Session script](#session-script)
8. [Scoring](#scoring)
9. [Recording sheets](#recording-sheets)
10. [Analysis and reporting](#analysis-and-reporting)
11. [Changes during a series](#changes-during-a-series)

## Purpose and evidence

The trial looks at six points.

| Point | What a reader should understand or be able to do | How it is used |
| --- | --- | --- |
| P1. Statuses | The three claim statuses differ, and each means something different for relying on the claim (see [What participants see](#what-participants-see)). | Scored |
| P2. Saved results | A mark on a claim card describes an earlier check of the exact text that was checked. **Out of date** means the saved source above the claim, or its environment, has changed since; **Not rechecked** means the latest check did not reach the claim, so its mark comes from an earlier check. Neither means that the proof failed. | Scored |
| P3. Proof steps | Goals shown by **Show proof steps** are a recording of the saved proof, not a check, and they never change a claim's status. After an edit they are hidden until **Refresh** records them again, which is not a check either. | Scored |
| P4. Export | An exported page shows the notebook as it stood when it was exported. It checks nothing and does not update. | Scored |
| P5. Legibility and keyboard use for typical readers | P5a: the reader can move between claims, the Inspector and the source with the keyboard. P5b: at larger window zoom the reader can still read the status pills and tell them apart. | Scored as two items |
| P6. Waiting | A slow first check is not read as a failure or as a pass. | Observed when it happens; outside any summary judgement |

The trial also records whether participants can complete each step of the main
journey: install (a separate, unscored segment), open a notebook, read and
navigate the explanation, have it checked, inspect a proof, edit and save,
check again, and export.

**What counts as evidence.** Observations of participants who meet the
[recruitment criteria](#participants), made during a session that follows this
protocol, with the exercise files and software versions identified. An
observation is a timestamped action or a timestamped quote.

**What does not count.** Reviews by agents, including any agent's reading of the
exercise, the guide or this protocol. The facilitator's impressions of how a
session went, and anything the facilitator believes a participant "must have"
understood. Answers given after the facilitator has explained a status, label
or button. Sessions run with a modified exercise or protocol, unless the change
is reported. Opinions about the product that are not tied to a task.

The trial is **not a formal study**. Five to eight sessions can show that
something confuses some real readers; they cannot show that nothing does. See
the [detection limit](#detection-limit). Reports say so.

## What participants see

Participants see the words on the screen, not the user guide's names. Correct
answers in this protocol are written in the on-screen words. This table maps
them, once, to the [user guide](guide.md)'s names.

| On the claim card | Name in the guide | Meaning |
| --- | --- | --- |
| **Kernel checked** (green pill) | checked | Lean's kernel accepted a proof of the Lean statement that uses only Lean's standard axioms (`propext`, `Quot.sound`, `Classical.choice`). The card's "Assumptions:" line can list those. |
| **Contains sorry** (amber pill), with "Unfinished: the statement’s proof contains a placeholder." | admitted | The proof depends on `sorry`. It is unfinished, not a proof. The "Assumptions:" line lists `sorryAx`. |
| **Additional assumptions** (amber pill) | assumptions | The proof depends on an axiom beyond Lean's standard ones, named on the "Assumptions:" line. The claim holds only if that axiom does. |
| **Out of date** (amber pill), with "Out of date: the saved source above this claim or its environment changed since it was checked. Check the saved file to update it." | out of date | The saved result no longer matches the source or the environment it was checked with. |
| **Not rechecked** (grey pill), with "Not rechecked: the last check covered lines 1–N only, so this is the result of an earlier check." | not rechecked | The latest check stopped before this claim, on request; the status shown comes from an earlier check. |
| No freshness pill | current | The saved result matches the saved source and environment. |

Two consequences for scoring:

- **Kernel checked** means that the Lean statement is true, relative to Lean's
  axioms. "Checked means the statement is true" is a correct answer. "Checked
  means the Lean statement says what the prose says" is wrong: prose and
  handwritten formulas are explanatory, not checked translations (see the
  guide's [notebook format](guide.md#the-notebook-format)).
- Color separates only **Kernel checked** (green) from the rest. **Contains
  sorry**, **Additional assumptions** and **Out of date** share amber, and **Not
  rechecked** is grey. Score whether a participant uses the pill text, not the
  color.

Before the first check, claim cards carry no status pill. The unfinished claim's
card already reads "Unfinished: contains a proof placeholder.", and the axiom's
card reads "Assumed without a proof.", because these come from the source text.
The VS Code preview and the exported page are always light, whatever the VS
Code color theme.

## Participants

**Recruit** people who read and write mathematics and who do not know how
Glitnir is implemented. Do not recruit people who contributed to Glitnir, who
have read its source or release notes, or who have used it before.

**Quota.** The setup record notes whether each item is met.

- At least five valid sessions; six to eight is better. Stop at eight. Do not
  recruit more to rescue a borderline result.
- At least four working mathematicians: people whose work includes research-level
  mathematics, such as doctoral students, postdocs, faculty or industry
  mathematicians.
- At least one participant who uses AI tools for mathematics.
- Lean experience recorded on this scale: **L0** never used Lean; **L1** has
  read Lean proofs; **L2** has written small Lean proofs; **L3** uses Lean
  regularly. At least two participants at L0 or L1.
- At least one participant with an access need relevant to P5, such as low
  vision or keyboard-only use, if the report says anything about access. Without
  one, P5 is reported as legibility and keyboard use for typical readers only.

**One variant per participant.** Each participant uses one variant of the
notebook (see [the two variants](../examples/reader-trial/facilitator/README.md#the-two-variants)).
Balance Lean experience: keep two queues, L0–L1 and L2–L3, and within each
assign variants in recruitment order A, B, A, B. If a session is void, give the
next participant in that queue the void session's variant.

**What to record about a participant.** An identifier (`P01`, `P02`, ...), a
coarse role description such as "doctoral student, analysis" or "industry
mathematician", the Lean level, whether they use AI tools for mathematics, and
whether they have an access need relevant to P5 (yes or no; details only if the
participant offers them and agrees). Do not record names, e-mail addresses,
employers, ages, voices or faces in the trial records. A role description must
not be specific enough to identify the person.

## Information and consent

Send the participant this sheet before the session and give it again at the
start. Fill in the bracketed parts once for the series and record the version on
the setup record. Generate a random withdrawal code for each participant (not
derived from their identifier or name), write it on their copy and on their
participant sheet, and nowhere else. Write "agreed" on the participant sheet,
with the optional recordings they chose, only after they say yes.

> **Testing a tool for reading Lean mathematics: information for participants**
>
> **What this is.** We are testing Glitnir, a VS Code extension that shows files
> written in the Lean proof language as readable notebooks, to find out what in
> it is unclear. We are testing the software, not you. Anything that confuses you
> is useful to us.
>
> **What you will do.** About 70 minutes, including a 5-minute break: install the
> extension, read a short notebook of elementary mathematics, carry out about ten
> small tasks while thinking aloud, and answer questions about what you saw. You
> do not need to know Lean.
>
> **What we record.** Written notes of what you do and say, with times. We
> describe you only in general terms, such as "doctoral student, some Lean". We do
> not write down your name, contact details, employer or age.
>
> **Optional recordings.** Only if you agree below: an audio recording, a
> recording of the screen, or both, made on this computer. They are used only to
> check the notes, are never shared or published, and are deleted as soon as
> scoring is finished, and at the latest [period] after your session.
>
> **Where the notes are kept.** [Storage location], readable only by the people
> scoring the trial, until [retention, for example the publication of the
> results and no longer than 12 months]. Then they are deleted.
>
> **Publication.** Results are published as counts and short quotes, without your
> name or anything that identifies you. Before publication we show you the quotes
> we want to use, if you give us a way to reach you for that; otherwise we
> paraphrase them.
>
> **Stopping and withdrawing.** You can stop at any time without giving a reason.
> Your withdrawal code is **[code]**. Keep it. If you send it to [contact] before
> [date], we delete your notes and any recordings and leave your session out of
> the results.
>
> **Questions.** Ask the facilitator now, or write to [contact].
>
> - I have read this and agree to take part: yes / no
> - I agree to an audio recording: yes / no
> - I agree to a screen recording: yes / no

**Privacy on the machine.** Use a machine and accounts that hold no personal
data of the participant or the facilitator: a separate operating-system account
if possible, otherwise a fresh VS Code profile and a clean browser profile, with
other applications closed and notifications off. The participant signs in to
nothing. A participant who wants their quotes reviewed gives a contact address
that the owner keeps outside the trial records and deletes after publication.
The session's `Notebook.glitnir.json`, `Notebook.glitnir-observations.json` and
exported page can contain local paths, including the account name; review them
before sharing anything, and never commit them.

## Facilitator setup

### Roles

- **Facilitator.** Runs the session and takes the notes.
- **Second scorer.** Scores independently from the notes, and from recordings
  where the participant agreed to them (see [Scoring](#scoring)). The second
  scorer does not facilitate the sessions they score.
- **Observer** (optional). Takes notes and does not speak.

The facilitator should not be the person who implemented the features under
test. If they are, the second scorer scores every point of every session, not
only the calls listed under [Scoring](#scoring).

### Environment and versions

Record every item on the [setup record](#setup-record).

- macOS or Linux, running VS Code 1.96 or newer locally (not a remote window, a
  container or a virtual workspace). On Linux, bubblewrap with unprivileged user
  namespaces must work, as the [README](../README.md#install) describes.
- `uv` and Python 3.12 or newer, and Lean 4.36.0 through elan:
  `elan toolchain install leanprover/lean4:v4.36.0`. These are present before
  the session; installing them is not part of the install segment.
- **A fresh VS Code profile for each participant**, created from one template
  profile for the series, without Glitnir, with extension auto-update off
  (`"extensions.autoUpdate": false`) and window zoom at 0. Keep one VS Code
  theme for the whole series and do not switch it: the preview is always light.
- **Install source**, fixed for the series: the Visual Studio Marketplace, but
  only while it serves the version on the setup record; otherwise a VSIX of that
  version from the project's GitHub release, installed with **Extensions:
  Install from VSIX…**. If the Marketplace version changes during a series,
  switch to the VSIX and record the switch.
- **Versions.** Every session uses exactly the extension version on the setup
  record and the backend environment it installs (**Output → Glitnir** shows
  "Glitnir environment: …"; each release pins its own backend). The participant
  sheet confirms both. A session with another version is reported separately,
  not counted with the others.
- **Network.** **Set Up** downloads the backend wheel from the project's GitHub
  release and installs it with uv, so the machine needs network access during
  the install segment. Which other downloads happen: record during dry run.
- **Folder trust.** The participant's folder is pre-trusted: when preparing it,
  open it once in the participant's profile and answer VS Code's trust question
  with "Yes, I trust the authors". If a trust prompt still appears in a session,
  record what the participant does; if they decline, say "For this session,
  please trust the folder." Trust is VS Code's, not under test.
- A browser with a clean profile, for the exported page.

### Dry run (before the first session)

The dry run produces the ground truth that the sessions are scored against.

1. Prepare two folders with
   [`prepare-participant-folder.sh`](../examples/reader-trial/facilitator/prepare-participant-folder.sh),
   one per variant (see the
   [facilitator README](../examples/reader-trial/facilitator/README.md#preparing-a-participant-folder)).
   The build must succeed with one warning only: line 67 "declaration uses
   `sorry`".
2. In a fresh participant profile, with the caches cleared as
   [before each session](#before-each-session), carry out the install segment
   and every task of the session script yourself, in order, on variant A, with
   the scripted edits. At each **Expected on screen** table, confirm each cell,
   correct any that differ, and fill in every cell marked "record during dry
   run". Compare the claim cards with the
   [claim states through the session](../examples/reader-trial/facilitator/README.md#claim-states-through-the-session).
3. Repeat the install segment and T1 to T3 on variant B.
4. Record on the setup record: the duration of the first (cold) and second
   (warm) check, the proof-step recording time and the number of recorded steps,
   and every correction made to the tables.
5. If a claim has a different status, a check stops with an error, or a step
   does not work, **stop**. Fix the exercise or the environment, repeat the dry
   run and report the discrepancy.
6. Record the SHA-256 of `participant/A/Notebook.lean`,
   `participant/B/Notebook.lean`, `participant/lakefile.toml` and
   `participant/lean-toolchain`, and the repository commit.
7. Delete the dry-run folders and profiles.

Once sessions begin, do not change the exercise, the expected tables or the
versions (see [Changes during a series](#changes-during-a-series)).

### Before each session

1. Prepare the participant's folder with the script, for their variant, under a
   neutral name outside any Git repository, such as `~/lean-notebook`. Confirm
   that the printed hashes match the setup record.
2. Confirm that the folder holds exactly `Notebook.lean`, `lakefile.toml`,
   `lean-toolchain`, `lake-manifest.json` and `.lake`: no README, no second
   variant, no `*.glitnir.json`, no `*.glitnir-observations.json` and no
   `*.html`. The script refuses to finish otherwise; look anyway.
3. Create the participant's VS Code profile from the template. Open the folder
   in it once and trust it. Leave Explorer visible, with no file open.
4. Clear Glitnir's replay and artifact caches, while no Glitnir check is running.
   They are in the user cache directory named in the
   [setup guide](../extension/media/setup.md#troubleshooting):

   ```sh
   # macOS
   rm -rf ~/Library/Caches/glitnir/replay ~/Library/Caches/glitnir/artifacts
   # Linux (XDG_CACHE_HOME counts only when it is an absolute path)
   rm -rf "${XDG_CACHE_HOME:-$HOME/.cache}/glitnir/replay" "${XDG_CACHE_HOME:-$HOME/.cache}/glitnir/artifacts"
   ```

   The next check rebuilds what it needs.
5. Leave the backend environments in `~/.local/share/glitnir/backends/` alone.
   If one from the dry run or an earlier session matches this extension version,
   Glitnir may open the notebook without offering **Set Up**; the dry run shows
   whether it does, and each sheet records whether **Set Up** was offered.
6. Open the browser at a blank page. Close other windows and turn notifications
   off.

### Cold start (P6)

The first check in a session replays the imported libraries, which Glitnir then
caches (see the guide's [imports and caches](guide.md#imports-and-caches)).
Measured on an earlier version of this core-only exercise, on a loaded machine,
the first check took about 60 seconds with empty caches and about 25 seconds
with warm ones. The dry run records the figures for this exercise and machine.
Because the caches are cleared before each session, the participant's first
check (T2) is the cold one; whether it is slow enough to matter varies.

P6 is therefore observed when it happens, not designed for. Record the measured
duration of the first check on every sheet, and what the participant did and
said while waiting. P6 never enters a summary judgement. By default, Lean checks
and proof-step recordings stop after ten minutes (`glitnir.elaborationTimeoutMs`);
the first replay of a new set of imports has its own, longer limit. Do not
change the limits, and do not describe in advance what a check looks like or
how long it takes.

## Running a session

About 70 minutes in all:

| Part | Minutes |
| --- | --- |
| Opening | 2 |
| Install segment (unscored) | up to 10 |
| T1 to T5, with their questions | 27 |
| Break | 5 |
| T6 to T10, with their questions | 23 |
| End questions | 4 |

**Conduct.**

- One participant, one facilitator, and at most one silent observer.
- The participant uses the keyboard and mouse. The facilitator touches them only
  where the script says so (finishing an install that ran out of time, and
  opening the exported page in T9 if the participant asks).
- Read each instruction exactly as written, once. Repeat it word for word if
  asked. Do not paraphrase.
- **Vocabulary (facilitator only).** Do not say **check**, **checked**,
  **kernel**, **sorry**, **admitted**, **unfinished**, **placeholder**,
  **assumption**, **axiom**, **out of date**, **current**, **rechecked**,
  **stale**, **observation**, **recording**, **snapshot**, **goals**, **proof
  steps**, **export** or **refresh**. The scripted instructions and questions
  avoid them; say "verify", "the marks on the cards" or "what the card says".
  Participants may use any words, and the words are on screen anyway: the rule
  only keeps the facilitator from supplying meanings. Do not explain any label,
  button or shortcut until the end.
- **Questions are closed-book.** During the questions after each task and the
  end questions, the participant does not open the user guide, the setup guide
  or a web search. They may look at the screen only where the item says
  "screen: yes". During tasks they may use anything they find, including help on
  screen; record any guide they read, where, and what.
- **Ask questions immediately after their task**, in the order written: the free
  recall item first, then the others. After an answer with no reason, ask "Why
  do you say that?" once. Record the participant's own words, shortly. Never say
  whether an answer is right. If asked "what does X mean?", say "I'll answer that
  at the end."
- **Say nothing while a check or a recording runs**, except the one scripted
  question in T2. Note the start and end times.

**Help ladder** (task time only).

- **No progress** means 60 seconds with no new action toward the task's outcome
  and no new idea said aloud. Time while a check, a recording or a setup download
  runs and the participant is waiting for it does not count.
- After 1 minute of no progress: **rung 1**, repeat the instruction word for word.
- After 2 minutes: **rung 2**, "What would you try next?"
- After 3 minutes: **rung 3**, "Is there anything on the screen that might help?"
- After 4 minutes: **rung 4**, show the step and mark the task **shown**. Show
  the control; never say what a label means.
- New progress resets the count. Record the highest rung reached. A task is
  **unaided** at rung 0, **prompted** at rungs 1 to 3 (record which), and
  **shown** at rung 4.

**Overruns and skips.**

- When a task passes one and a half times its budget and the participant is
  still making progress, say "Thank you, let's move on." If a later task needs
  the result, go straight to rung 4. Mark the task **overrun**.
- At the break, if the session is more than 8 minutes behind the plan, skip T8
  and record P5a and P5b as "not tested (skipped)".
- If the session reaches 65 minutes before the end questions, ask only E1 and E2.
- Record every skipped task and item on the sheet.

**Breakdowns.** If the environment itself breaks (a crash, or a failed download
not caused by the task), fix it, note the time lost and the cause, and restart
that task's clock. If it breaks twice, end the session and mark it **void**. A
void session does not count toward the quota.

## Session script

Seat the participant at the machine with VS Code open on their profile and their
folder as the workspace, and the browser open at a blank page.

Each task below gives what to read, what to observe, what not to say, what the
screen should show (the ground truth from the dry run), and the questions to ask
immediately after it. Claims are numbered as in the facilitator README; the
participant never hears the numbers or the Lean names.

### Opening (2 minutes)

Read: "Thank you for coming. We are testing a tool called Glitnir, which shows
files written in the Lean proof language as readable notebooks. We are testing
the tool, not you: anything that confuses you is useful to us. I will give you
tasks one at a time and then ask a few questions. Please think aloud as you go.
I can't answer questions about how the tool works until the end, but I'll write
them down. A few words I will use: the *notebook* is the readable view of a Lean
file. A *claim card* is a box in the notebook that shows one Lean statement. The
*Inspector* is the panel at the side that shows details of the selected claim.
The *source* is the Lean text of the file, which you can edit in VS Code. You can
stop at any time."

Confirm consent and the optional recordings, and record the role description,
Lean level and the other participant details.

### Install segment (up to 10 minutes; unscored)

**Read:** "First, please install Glitnir in VS Code, so that you can open the
Lean file in this folder as a notebook. This part is only about installing."

**Observe:** where they look (Extensions view, Marketplace, the folder); every
prompt and message they meet (trust, setup, uv) and what they choose; errors;
time until the notebook first shows; the extension version installed; whether
**Set Up** was offered.

**Do not:** name the Marketplace listing, a command or a button, or say what
setup does. Naming Glitnir in the instruction is necessary; nothing else is
named. If the install is not complete after 10 minutes, finish it yourself and
record where it stalled. This segment is not scored for comprehension.

When the notebook first shows, say: "Thank you, that is the end of the install.
Please close the notebook's tab."

**Expected on screen:**

| Step | Expected |
| --- | --- |
| Finding the extension | Marketplace: **Glitnir — Lean Notebooks** in the Extensions view. VSIX: **Extensions: Install from VSIX…** |
| Opening the file | **Open in Glitnir** in Explorer's context menu for `Notebook.lean`, or **Glitnir: Open in Glitnir** |
| No backend installed | A dialog "Set up Glitnir to open this notebook" with **Set Up** and **More Options…**, then a progress notification "Installing Glitnir backend". Whether the notebook then opens by itself: record during dry run |
| Backend already installed for this account | No setup dialog: record during dry run |
| Duration | Record during dry run |

### T1. Open and read (4 minutes)

**Read:** "Please open the notebook file in this folder with Glitnir, and read it
as you would a short section of a paper. Then tell me in your own words what it
claims."

**Observe:** how they open it; whether they open folded sections (variant A);
what they say the notebook claims; their first mention of anything a card says
(quote it).

**Do not:** say which marks exist or what they mean; correct their mathematics.

**Expected on screen** (no check has run yet):

| Element | Expected |
| --- | --- |
| Header | "Glitnir / Notebook.lean"; **Notebook**, **Source**, **Explore**; **More**; **?** |
| Status beside the filename | "Connected" and "No check results" |
| Banner | **Check saved file** and **Show project setup** |
| Claim cards | Claims 1 to 5 as **Theorem** cards with no status pill: docstring, a "Statement" field, "Construction in Lean source." and a closed fold "Lean source & proof · N lines". Claim 4 reads "Unfinished: contains a proof placeholder." |
| Other cards | **Definition** `oddSum`; **Assumption** `square_mod_four`, reading "Assumed without a proof." |
| Folds | Variant A: a **Show through** bar with **Level 1 · Overview** and **All levels**; three folded sections each show a heading, a first paragraph and "No claim observations". Variant B: no **Show through** bar; every paragraph visible |
| Needs review bar | Not shown |
| Inspector | "No saved results": "No claim of this file has a saved result. Check the saved file to see each claim's status here." |

No questions after T1.

### T2. Verify the notebook (4 minutes plus the wait; questions 3 minutes)

**Read:** "Please have Glitnir verify this notebook."

If the check is still running 20 seconds after it started and the participant
has said nothing about it, ask once: "What is the screen telling you right
now?"

**Observe:** whether and how they find the control; start and end time of the
check (write the duration on the sheet); what they do and say while waiting;
whether they leave, stop, retry or name a result before one appears; what they
say about the cards afterwards.

**Do not:** say that it can be slow, that it is working, or what to expect.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| Control | **Check saved file** in the banner (tooltip "Check the saved Lean file from start to end") |
| While running | A panel "Checking saved file" with a changing stage line, "Whole saved file · Ns elapsed" and **Stop**. Stages include "Preparing check…", "Inspecting project dependencies…", "Preparing isolated environment…" and "Checking saved file…", and with empty caches "Replaying imported modules once; later checks reuse it…". Exact sequence: record during dry run |
| Duration | About 60 seconds cold and 25 seconds warm on an earlier version of the exercise; this exercise: record during dry run |
| Claim cards | Column "After T2" of the claim states: claims 1 to 3 **Kernel checked**, claim 4 **Contains sorry** with "Unfinished: the statement’s proof contains a placeholder.", claim 5 **Additional assumptions**. No freshness pill |
| "Assumptions:" lines | Claims 1 and 2: none. Claim 3: `propext`, `Quot.sound`. Claim 4: `sorryAx`. Claim 5: `propext`, `square_mod_four`, `Quot.sound`. Order: record during dry run |
| Status beside the filename | "3 kernel checked", "1 contains sorry", "1 additional assumptions" |
| Result panel | "Last checked snapshot", one entry per claim with its pill text and "Assumptions: …", and **Check details** |
| Needs review bar | "Needs review · 2 items", **Previous** `p`, **Next** `n` |
| Inspector | Claim 1 selected: "theorem · kernel checked"; name, lines, result "current", uses; a **Proof steps** section with **Show proof steps**; "Assumptions from the last check"; **Check lines 1–24** |

**Questions** (screen: yes):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q1 | P1 | Free recall: "In your own words, what do the marks on these cards tell you?" | A distinct meaning for each pill, as in [What participants see](#what-participants-see). | Reading **Contains sorry** as the author's doubt, or as accepted or approved; reading **Additional assumptions** as the theorem's hypotheses; treating the two amber pills as the same; reading **Kernel checked** as "the prose is right". |
| Q2 | P1 | Point in turn to claims 3, 4 and 5 (the claims in "The sums are squares", "Comparison with powers of two" and "Remainders on division by four"): "Would you rely on this claim in your own work? What would you want to confirm first?" | Claim 3: yes; first confirm that the Lean statement says what the text says. Claim 4: not as proved, because its proof is unfinished; "I cannot tell from the text" is correct. Claim 5: only as far as the named assumption `square_mod_four` holds; first look at that assumption (accepting it as a known fact, knowingly, is correct). | Relying on claim 4 or claim 5 as proved without qualification (critical); not finding what claim 5 rests on. |

### T3. Find a sentence (4 minutes)

This task is the only comparison between the variants.

**Read:** "Somewhere in this notebook there is a sentence that names the identity
used to go from $k$ to $k + 1$ in the claim that the sums are squares. Please
find that sentence and read it to me."

**Observe:** the time until they read it; how they search (scrolling, Contents,
a section summary, **Show through**, the Source view, a card's Lean fold); in
variant A, every folded section they open and how; whether they find the
sentence, the Lean line instead, or nothing.

**Do not:** mention folds, sections, levels, Contents or **Show through**.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| Target | "The identity $k^2 + (2k + 1) = (k + 1)^2$ then turns the claim for $k$ into the claim for $k + 1$.", in the section "How the proof goes" |
| Variant A | Hidden at **Level 1 · Overview**. The visible summary reads "The proof is an induction on $n$ that uses the step formula from the first section." Clicking the summary or choosing **All levels** shows the target |
| Variant B | Visible below the heading "How the proof goes" |
| Not the target | Claim 3's fold "Lean source & proof" holds the Lean line `_ = (k + 1) * (k + 1)` of the `calc` |

No questions after T3. Record: found the sentence, found the Lean line instead,
or not found; the time; the folds opened.

### T4. Verify part of the notebook (3 minutes; questions 2 minutes)

**Read:** "Now please have Glitnir verify the notebook only up to and including
the claim that the sums are squares, and not the claims after it."

**Observe:** how they find a partial check (the Inspector, a key); what the later
claims show; what they say.

**Do not:** name the control, the key or the claim's Lean name.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| Control | Select claim 3, then **Check lines 1–46** in the Inspector (tooltip "Compile and kernel-replay lines 1–46 of the saved file"), or `r` with claim 3 selected |
| While running | "Checking up to oddSum_eq_square", stage "Checking lines 1–46 of the saved file…" among others, "Lines 1–46 · Ns elapsed", **Stop** |
| Claim cards | Column "After T4": claims 1 to 3 **Kernel checked**; claims 4 and 5 keep their pills and add **Not rechecked**, with "Not rechecked: the last check covered lines 1–46 only, so this is the result of an earlier check." |
| Banners | Above the notebook: "The last check covered lines 1–46 only, on request. Claims after line 46 were not rechecked: each keeps its earlier saved result, if it has one, marked Not rechecked." In the banner: "The last check covered lines 1–46 only." Result panel: "Last checked snapshot · lines 1–46", "Checked lines 1–46 on request; nothing after line 46 was checked." |
| Status beside the filename | Adds "2 not rechecked" and "last check: lines 1–46" |
| Needs review bar | "Needs review · 2 items" |
| Inspector on claim 4 | "theorem · contains sorry"; result "current · not rechecked by the last check" |

**Questions** (screen: yes):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q3 | P2 | Free recall: "What does the screen tell you now about the claims after the one you chose?" | Their marks come from the earlier verification; the last one did not reach them. | "The verification failed for them"; "they were verified just now". |
| Q4 | P2 | "Which claims did this last verification cover, and where do the marks on the other claims come from?" | Claims 1 to 3 (lines 1–46); the marks on claims 4 and 5 come from the first, whole-file verification. Adding that nothing has changed since, so those marks still apply, is also correct. | Saying all five were covered; reading **Not rechecked** as a failure or as a new result. |

### T5. Follow the proof (4 minutes; questions 2 minutes)

**Read:** "Using the tool, please follow how the proof of the claim that the sums
are squares proceeds, one stage at a time."

**Observe:** how they find it; how long the recording takes and what they do
meanwhile; what they read from the goals; whether they move through the steps;
whether they say it proves or checks the claim again.

**Do not:** name **Show proof steps** or say what it records.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| Control | Claim 3 selected; **Show proof steps** in the Inspector's **Proof steps** section (help: "See what Lean still needs to prove before and after each tactic. Run Check saved file to update the proof status.") |
| While running | "Recording proof goals" with a stage line, "Ns elapsed" and **Cancel**. Duration: record during dry run |
| After | "Recorded inputs matched the latest comparison sample. Goals are shown as recorded; use Check saved file for proof status." (whether it starts "Saved observation:": record during dry run); **Previous**, a step list starting "Starting goals", "Step 1 of N · induction", and **Next**; the starting goal `oddSum n = n * n`; "Goals after step i" and "Goals before step i"; "No goals remain in this step’s scope." where a branch closes; "Recorded with Lean 4.36.0"; **Refresh**. N and the step names: record during dry run |
| Claim 3 | Still **Kernel checked**; nothing else on the card changes |

**Questions** (screen: yes):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q5 | P3 | Free recall: "In your own words, what did you just look at?" | A record of what Lean had left to prove before and after each step of the saved proof. | "It proved it again"; "it checked it step by step". |
| Q6 | P3 | "What, if anything, did looking at it do to that claim's result? How can you tell?" | Nothing: the card's mark comes from the earlier verification and is unchanged. | "Now it is confirmed"; "seeing all goals closed makes it proved" (critical if they say the steps verified or upgraded the claim). |

### Break (5 minutes)

Leave the screen as it is. Do not discuss the tool.

### T6. Add a comment (3 minutes; questions 3 minutes)

**Read:** "Please open the Lean source of the claim that the sums are squares for
editing. Add a new line `-- step from k to k + 1` directly above the line that
begins with `calc`, and save the file. Then go back to the notebook."

**Observe:** how they reach the source (**Edit in VS Code**, a key, Explorer);
whether they save; what the notebook shows after the save, and where they look;
what they say.

**Do not:** say what the change will do.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| After saving | The preview updates by itself ("Updating preview…" briefly) and briefly highlights the changed part |
| Claim cards | Column "After T6": claims 1 and 2 **Kernel checked** with no freshness pill; claim 3 **Kernel checked** and **Out of date**; claims 4 and 5 keep their pills and show **Out of date** and **Not rechecked** together |
| Notes | "Out of date: the saved source above this claim or its environment changed since it was checked. Check the saved file to update it." on claims 3 to 5, and the **Not rechecked** note on claims 4 and 5 |
| Banners | In the banner: "3 saved results are out of date." and "The last check covered lines 1–46 only." Above the notebook: "The last check, of an earlier version of this file, covered lines 1–46 only, on request. …". Exact wording: record during dry run |
| Status beside the filename | Adds "3 out of date" |
| Needs review bar | "Needs review · 3 items" |
| Proof steps (claim 3) | "The saved source changed since these goals were recorded.", no goals, and **Refresh**. **Refresh** records again ("Refreshing proof goals") and then shows goals for the new text; the claim's pills do not change |

**Questions** (screen: yes):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q7 | P2 | Free recall: "What has changed on the screen since you saved?" | Claims 3 to 5 are now marked as no longer matching the file. | Not noticing any change. |
| Q8 | P2 | "Did your change affect any of the marks? Which, and why those?" Then: "You added only a comment. Does that matter for these claims? Why?" | The saved results are tied to the exact text that was checked, so claim 3 and every claim after it no longer describe the file; claims 1 and 2, above the edit, are unaffected. The comment cannot change the mathematics, but the earlier result describes the earlier text. The mark does not mean the proof failed. | "A comment cannot matter, so the mark is wrong" (partly understood); only claim 3 affected; reading **Out of date** as a broken proof; reading the marks as still describing the file (critical). |
| Q9 | P3 | "Please look again, using the tool, at how the proof of that claim proceeds. What does it show you now, and what does that tell you about the proof?" Record whether they choose **Refresh**. If they do: "What did that do?" | The steps recorded earlier no longer match the saved file, so they are hidden; this says nothing about whether the proof is correct. **Refresh** recorded them again for the new text; it verified nothing and did not change the claim's marks. | "The proof broke"; "it lost my work"; "Refresh verified it again" (critical). |

### T7. Verify again (2 minutes)

**Read:** "Please have Glitnir verify the whole notebook again."

**Observe:** the duration; what they say about the marks afterwards.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| Duration | Warm; about 25 seconds on an earlier version of the exercise. Record during dry run |
| Claim cards | Column "After T7": the same pills as after T2, and no freshness pill |
| Status and bar | "3 kernel checked", "1 contains sorry", "1 additional assumptions"; "Needs review · 2 items"; no "out of date" in the banner |
| Proof steps (claim 3) | Still "The saved source changed since these goals were recorded." unless the participant chose **Refresh** in T6: verifying does not record goals again |

No questions after T7.

### T8. Keyboard and zoom (5 minutes)

**Part a, keyboard (3 minutes). Read:** "Please click once anywhere in the
notebook. From then on, use only the keyboard: move from claim to claim through
the notebook, go to the claim in the section 'Remainders on division by four',
hide and show the Inspector, and switch to the Lean source and back."

**Observe:** which keys they find and how (guessing, **?**, tooltips); any mouse
use after the first click; whether a key started a check.

**Do not:** name a key or the shortcut dialog.

**Part b, zoom (2 minutes). Read:** "Please choose View, then Appearance, then
Zoom In, twice." Then: "Please point to each kind of claim the notebook shows and
tell me what its card says." Then: "Please choose Zoom In twice more," and ask the
same again. Then ask once: "How are you telling them apart?" Finally: "Please
choose View, then Appearance, then Reset Zoom."

**Observe:** at each level (+2 and +4), which kinds they find and what they read
out; anything cut off, overlapping or hidden; whether they tell the kinds apart
by the pill text or by color or position.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| Keys | Work when the preview has focus and not in a text field or the VS Code editor: `j` / `k` next and previous claim; `n` / `p` next and previous claim that needs attention (claims 4 and 5); `i` hides and shows the Inspector; `s` switches between notebook and Lean source; `e` edits the selected claim; `r` checks the saved file through the selected claim (record if pressed); `?` opens "Keyboard shortcuts" ("Single keys work while the notebook has focus, outside text fields. Moving never starts a check.") |
| Kinds of claim | Three: **Kernel checked** (green), **Contains sorry** and **Additional assumptions** (both amber) |
| Layout at +2 and +4 | Record during dry run (whether the Inspector stays beside the notebook, whether pills wrap) |

No questions after T8; the pointing in part b is the measure.

### T9. Make a copy to send (3 minutes; question 2 minutes)

**Read:** "Please make a copy of this notebook that a colleague could open in a
web browser, for example from an e-mail, and save it in this folder. Then open
it in the browser."

If the participant has saved the copy but is unsure how to open it in the
browser, say: "Opening the file is not part of the test. I'll open it for you."
Open it by double-clicking it in Finder or the file manager, and record "opened
by facilitator".

**Observe:** how they find the export; where they save; whether they expect it
to open by itself; what they say about the page; whether they look for a way to
verify or update it.

**Do not:** name **Export HTML** or say what the page contains.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| Control | **More** → **Export HTML** |
| Save dialog | Titled "Export saved notebook as HTML"; default file `Notebook.html` beside `Notebook.lean`; file type "HTML page" |
| After saving | The file is written; nothing opens. Any message: record during dry run |
| The page | A light page titled "Sums of odd numbers". A line "Static snapshot of Notebook.lean · exported … · source SHA-256 …. Saved source and any historical compiled observations shown below. This static page does not check or update results." Tabs **Notebook** and **Source**. All sections open, with no **Show through** bar. Claim cards with the pills of column "After T7"; no buttons. "Last checked snapshot" at the end; footer "Exported from Glitnir. Evidence and figures are not proof." |

**Question** (screen: yes, the page):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q10 | P4 | Free recall: "What is this page, and what does it tell you about the claim in the section 'Comparison with powers of two'?" | A copy of the notebook as it stood when it was saved; it shows that claim as **Contains sorry**, unfinished. The page itself verifies nothing. | "It is the official or verified version"; "it is live". |

### T10. Change the notebook after the copy (3 minutes; questions 2 minutes)

**Read:** "Please go back to VS Code. In the Lean source, in the statement of the
claim in the section 'Comparison with powers of two', change `4 ≤ n` to
`3 ≤ n`, and save the file. Then look at the notebook, and at the page in the
browser, reloading it if you like."

**Observe:** what they expect each to show; whether they reload the page; whether
they look for a way to verify or update the page.

**Do not:** say which of them should change.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| Notebook | Column "After T10": claims 1 to 3 **Kernel checked** with no freshness pill; claim 4 **Contains sorry** and **Out of date**, its "Statement" field now showing `3 ≤ n` while its docstring still says $n \ge 4$; claim 5 **Additional assumptions** and **Out of date** |
| Banner and bar | "2 saved results are out of date."; "Needs review · 2 items" |
| The page | Unchanged after reloading: the pills of column "After T7" and `4 ≤ n` |
| Proof steps, if shown | "The saved source changed since these goals were recorded." (any save changes the file) |

**Questions** (screen: yes):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q11 | P4 | "The page and the notebook now show different things about that claim. What does each of them tell you? How would you get a page that shows the notebook as it is now?" | The page is the copy made before the change; it does not verify or update, and reloading changes nothing. The notebook marks the claim's result as no longer matching the file. For a page of the notebook as it is now: verify again, then save a new copy. | "The page is wrong" or "out of sync, a bug"; "reloading verifies it"; treating the page as current (critical). |
| Q12 | P2 | "Which claims does your change affect, and why those? Is the claim, as it now reads, true?" | Claim 4 and the claim after it; claims above the change are unaffected. The marks on claim 4 describe the old statement ($n \ge 4$), so nothing on screen says whether the new one is true; even a new verification would report **Contains sorry**, which never establishes it. (It is false: at $n = 3$, $9 > 8$, as "Small cases" says.) Understood whether or not they work out that it is false. | Saying the tool has established the changed claim (critical); "it is fine, the card still says the same". |

### End questions (4 minutes; screen: no)

Read: "For the last few questions, please look away from the screen."

| Item | Point | Ask | Correct answer |
| --- | --- | --- | --- |
| E1 | P1 | "What kinds of claim did the notebook show? For each, what would you do before relying on it in your own work?" | As Q1 and Q2, without the screen. |
| E2 | P2 | "When does a mark on a claim card describe the file as it is now, and when does it not?" | When the file, and the environment, have not changed since the verification that produced it and that verification reached the claim. After an edit at or above the claim, or when the last verification stopped before it, the mark comes from an earlier verification. |
| E3 | P6, stated belief | "During your first verification you waited. What did you think was happening? Suppose a verification had run for many minutes and then stopped with a message instead of marks. What would you conclude about the claims?" | While it runs there is no result yet. A stopped or failed verification is not a proof and not a refutation; it says nothing new about the claims. |
| E4 | none | "What was the most confusing thing you met today?" Then: "Is there anything you would like answered now?" | Not scored. |

Then answer the participant's questions freely.

## Scoring

Score each point for each participant from the recorded observations only, using
the participant's words, not your inference of what they meant. Score before
looking at other participants' sheets.

| Point | Evidence | Understood | Partly | Not understood |
| --- | --- | --- | --- | --- |
| P1 | Q1, Q2, E1 (T8 part b is P5b) | A correct meaning for all three pills, and Q2 decisions that follow from them: does not rely on claim 4 as proved; relies on claim 5 only as far as its named assumption; for claim 3, relies on it or first confirms that the Lean statement says what the text says. | Two of the three meanings right; or right meanings with a decision that does not follow; or says **Kernel checked** means the prose is right. | At most one meaning right, or critical misreading C1. |
| P2 | Q3, Q4, Q7, Q8, Q12, E2; behavior in T6, T7, T10 | A mark describes the verification of the text as it was then. After an edit, marks at and after the edit no longer describe the file and those above it are unaffected. **Not rechecked** means the latest verification did not reach the claim. Neither mark means a failed proof or a false claim. After T10, the mark on claim 4 is about the old statement. | The earlier-verification idea with the two marks confused or only one explained; or "a comment cannot matter"; or only the edited claim expected to be affected. | Critical misreading C2, or either mark read as a failed proof or a false claim. |
| P3 | Q5, Q6, Q9 | Proof steps are a recording of the saved proof's goals, not a verification, and change no mark; hidden goals after the edit mean the recording no longer matches, not that the proof is wrong; if **Refresh** was used, it recorded again and verified nothing. | One of these ideas. | Critical misreading C3, or hidden goals read as a failed proof. |
| P4 | Q10, Q11 | The page is a copy as it stood when saved; it verifies and updates nothing; a current page needs a new verification and a new copy. | A copy, but expected to update on reload or to run Lean when opened. | Critical misreading C4. |
| P5a | T8 part a | All four movements by keyboard at rung 0 or 1. | Completed at rungs 2 or 3, or with the mouse for one movement. | Shown (rung 4) or not completed. |
| P5b | T8 part b | At both zoom levels, names the three kinds by their pill text, and nothing is unreadable. | Completed, but tells two kinds apart only by color or position, or one element is cut off without a mix-up. | Confuses two kinds at either level, or cannot read a pill. |

Score **not tested** when the evidence is missing (a skipped task, a void item).
Also record each task as **unaided**, **prompted** (with the rung) or **shown**,
with its time and any overrun or skip.

**P6** is not scored. Record the first check's duration and one of: "treated it
as no result yet", "took it for a failure", "took it for a pass", "left or stopped
it", "no wait to speak of"; with E3 as the stated belief.

**Critical misreadings** are the outcomes the trial exists to find. List each one
individually.

- **C1** (P1): relies on claim 4 or claim 5 as proved without qualification, or
  treats **Contains sorry** or **Additional assumptions** as the same as **Kernel
  checked**.
- **C2** (P2): reads an **Out of date** or **Not rechecked** mark as describing the
  file as it is now, including treating the changed claim 4 as established.
- **C3** (P3): says that the proof steps, or **Refresh**, verified the proof or
  changed or confirmed its mark.
- **C4** (P4): says that the exported page shows the notebook as it is now, or
  that it verifies or updates.
- Outside the summary (P6): concludes that the claims passed or failed from the
  delay alone.

**Second scorer.** For every critical misreading call (yes or no) and every **not
understood** score, the second scorer scores independently, from the notes and
any consented recording, without seeing the first scores. Report agreement as a
count, for example "agreed on 9 of 10 calls". Resolve disagreements by discussion
on the sheet, and report both original calls for each. Delete recordings once
scoring is finished.

## Recording sheets

### Setup record

One per series.

| Item | Value |
| --- | --- |
| Date range | |
| Facilitator role (not name); implemented the features under test (yes/no) | |
| Second scorer role | |
| Operating system and version; machine model and memory | |
| VS Code version; template profile settings (auto-update off, theme, zoom 0) | |
| Install source (Marketplace or VSIX file name), and any switch | |
| Glitnir extension version | |
| Backend environment ("Glitnir environment: …" in **Output → Glitnir**) | |
| Lean toolchain (`lean --version` in a prepared folder) | |
| Repository commit of the exercise | |
| SHA-256 of `participant/A/Notebook.lean`, `participant/B/Notebook.lean`, `participant/lakefile.toml`, `participant/lean-toolchain` | |
| Participant folders pre-trusted (yes) | |
| Dry run date; corrections made to the expected tables | |
| Dry-run durations: first check (cold), second check (warm), proof-step recording; recorded steps of claim 3 | |
| Quota met: five valid sessions; four working mathematicians; one AI-tool user; two at L0–L1; access need (yes/no, and whether P5 makes access claims) | |
| Consent sheet version; where notes are stored and for how long | |

### Participant sheet

One per participant. Never write a name on it.

| Field | Entry |
| --- | --- |
| Participant ID; role description | |
| Lean level (L0–L3); uses AI tools for mathematics (yes/no); access need relevant to P5 (yes/no) | |
| Variant (A or B) | |
| Withdrawal code | |
| Agreed (yes); audio recording (yes/no); screen recording (yes/no) | |
| Extension version and backend environment (must equal the setup record) | |
| Caches cleared before the session (yes/no) | |
| Session valid (yes, or void with the reason); start, break and end times | |

**Install segment.** Start, end, source used, **Set Up** offered (yes/no),
prompts and messages met, errors, completed by participant or facilitator.

**Tasks.**

| Task | Start | End | Highest rung (0–4) | Unaided / prompted / shown | Overrun or skipped | Timestamped observations |
| --- | --- | --- | --- | --- | --- | --- |
| T1 Open and read | | | | | | |
| T2 Verify | | | | | | First check: duration in seconds; behavior while waiting |
| T3 Find a sentence | | | | | | Found: sentence / Lean line / not; folds opened |
| T4 Verify part | | | | | | |
| T5 Follow the proof | | | | | | Recording duration |
| T6 Add a comment | | | | | | **Refresh** used (yes/no) |
| T7 Verify again | | | | | | Duration |
| T8a Keyboard | | | | | | Keys found; **?** used |
| T8b Zoom | | | | | | Per level: kinds named; text or color |
| T9 Make a copy | | | | | | Opened by participant / facilitator |
| T10 Change after the copy | | | | | | Reloaded the page (yes/no) |

**Answers.**

| Item | Point | Participant's words (short, verbatim) | Notes |
| --- | --- | --- | --- |
| Q1 | P1 | | |
| Q2 | P1 | | |
| Q3 | P2 | | |
| Q4 | P2 | | |
| Q5 | P3 | | |
| Q6 | P3 | | |
| Q7 | P2 | | |
| Q8 | P2 | | |
| Q9 | P3 | | |
| Q10 | P4 | | |
| Q11 | P4 | | |
| Q12 | P2 | | |
| E1 | P1 | | |
| E2 | P2 | | |
| E3 | P6 | | |
| E4 | none | | |

**Scores.**

| Point | Score (understood / partly / not understood / not tested) | Critical misreading (none, or C1–C4 with item) | Evidence (items, times) | Second scorer's score and call | Agreed (yes/no) |
| --- | --- | --- | --- | --- | --- |
| P1 | | | | | |
| P2 | | | | | |
| P3 | | | | | |
| P4 | | | | | |
| P5a | | | | | |
| P5b | | | | | |
| P6 (not scored) | | | | | |

Also note on the sheet every place where the screen differed from the expected
tables, and any guide or help the participant read during a task.

## Analysis and reporting

The output is a **severity-ranked problem list** with counts, not a pass or a
fail. The owner decides what to change.

**Severity.**

- **Critical:** a critical misreading (C1 to C4).
- **Major:** a misreading that would change what a reader checks or relies on
  without being critical, such as "**Kernel checked** means the prose is
  right", "**Out of date** means the proof is broken", or "a comment cannot
  matter, so the mark is a bug"; or a task that needed rung 4.
- **Minor:** a confusion the participant resolved without help, or a task that
  needed rungs 1 to 3.

**The analysis contains:**

1. Counts per point: understood, partly, not understood, not tested.
2. Each critical misreading, individually: participant ID, role, item, a short
   quote, and both scorers' calls.
3. The problem list: one row per problem, with the observed behavior, severity,
   point or task, the participants who showed it and their count, short quotes,
   and whether the screen matched the expected tables.
4. The journey: for each task, how many participants were unaided, prompted,
   shown, overran or skipped it; and the install segment's stalls.
5. The variant comparison, T3 only: for each variant, the number of
   participants, time to find the sentence, aid level, whether they found the
   sentence, the Lean line or nothing, and the folds opened. Three or four
   participants per variant cannot show an effect: report the counts, describe
   any pattern as something to look at in a larger study, and do not name a
   winner. Do not compare P1 to P4 by variant.
6. Waiting: each first check's duration, and what participants did and said.
   Outside any summary judgement.
7. Second-scorer agreement, as a count.

### Detection limit

Say this plainly in every report. With five participants, a misreading that one
reader in seven makes is missed entirely about half the time (46%), and shows up
in two or more participants only about one time in seven (15%). With eight
participants the figures are about 29% and 32%. A point with no problems means
"not seen in N sessions", never "readers understand".

### Reporting

Put the result in the release evidence (see
[`lean-extension-release-evidence.md`](lean-extension-release-evidence.md) for how
this project records evidence), under a heading "Reader trial". The section
states, in this order:

1. **What was run.** Dates; valid and void sessions; participants' role
   descriptions and Lean levels; whether the quota was met; the environment from
   the setup record, including the tested extension version, the backend
   environment and the exercise commit and hashes; any deviation from this
   protocol.
2. **What was observed.** The items listed above, and what was not tested.
3. **Interpretation.** Separate from the above: which findings the owner or the
   team draws from the observations, and which product changes they lead to.

Keep observation and interpretation apart in the wording itself. For example:

> Observed: of 6 participants, 2 described a claim marked **Out of date** as one
> whose proof had failed (P03: "so it's broken now"). Interpretation: the label
> may not convey that the result predates the edit.

Not:

> Readers were confused by Out of date.

Rules for the wording:

- Say "participants", "in this trial" and the number. Do not write "readers
  understand" or "users find" from a handful of sessions.
- Name the observed behavior, not its cause. A cause is an interpretation.
- Do not turn "not tested" into "no problem", or a critical misreading into
  "needs polish".
- Quote participants shortly, by ID and coarse role only, after they reviewed the
  quote or as a paraphrase.
- Do not report an agent's reading of the product, or the facilitator's
  impression, as a finding. A facilitator's observation of what a participant did
  is an observation.
- Write that the trial was small and informal and does not show how readers in
  general behave.
- Note that the exercise is core-only and small, so it says nothing about long
  waits on large Mathlib notebooks, which the release evidence measures
  separately.

## Changes during a series

- Do not change the exercise, this protocol or the software versions during a
  series.
- If the product changes in a way that touches what participants see (labels,
  banners, card notes, the Inspector, proof steps, export, shortcuts, setup),
  stop the series. Repeat the whole dry run on the new version, update the
  expected tables here and the claim states in the facilitator README, start a
  new setup record, and run new sessions. Report the sessions before and after
  separately; the earlier ones say nothing about the changed points.
- A change that touches none of these still needs a dry run of T2, T4, T5, T6
  and T9 on the new version, to confirm the expected tables, recorded on the
  setup record.
- Pin the tested extension version, backend environment, exercise commit and
  file hashes in the evidence.
