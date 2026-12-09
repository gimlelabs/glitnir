# Reader trial appendix

This is the planning and after-session material for the Glitnir reader trial.
The facilitator's day-of protocol (before each session, running a session, and
the session script with its questions and expected screens) is
[`reader-trial.md`](reader-trial.md). Read both before the first session.

No session has been run. This is a plan, not a result. The exercise is in
[`examples/reader-trial/`](../examples/reader-trial/): `participant/` holds the
only files a participant's folder may contain (one `Notebook.lean` per variant,
`lakefile.toml` and `lean-toolchain`), and `facilitator/` holds the answer key,
the claim states through the session and the script that prepares a
participant's folder.

## Contents

1. [Purpose and evidence](#purpose-and-evidence)
2. [What participants see](#what-participants-see)
3. [Participants](#participants)
4. [Information and consent](#information-and-consent)
5. [Facilitator setup](#facilitator-setup)
6. [Scoring](#scoring)
7. [Recording sheets](#recording-sheets)
8. [Analysis and reporting](#analysis-and-reporting)
9. [Changes during a series](#changes-during-a-series)
10. [Further screen detail for the dry run](#further-screen-detail-for-the-dry-run)

## Purpose and evidence

The trial looks at six points.

| Point | What a reader should understand or be able to do | How it is used |
| --- | --- | --- |
| P1. Statuses | The three claim statuses differ, and each means something different for relying on the claim (see [What participants see](#what-participants-see)). | Scored |
| P2. Saved results | A mark on a claim card describes an earlier check of the exact text and captured inputs. **Unverified** means currentness has not been established; changing a declaration can remove its matching saved-result pills. **Out of date** means the saved source above the claim, or its environment, has changed since; **Not rechecked** means the latest check did not reach the claim, so its mark comes from an earlier check. Neither means that the proof failed. | Scored |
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
| **Unverified** | unverified | The saved proof observation is available, but its correspondence to current inputs is not established. In this Lake exercise, captured bytes can match while build-input provenance remains unverified. |
| No saved-result pills | no matching saved result | The card may be source-only, including after an edit to its declaration. Absence of a freshness pill alone does not establish currentness. |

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
  namespaces must work, as the [setup guide](../extension/media/setup.md#requirements) describes.
- `uv` and Python 3.12 or newer, and Lean 4.36.0 through elan:
  `elan toolchain install leanprover/lean4:v4.36.0`. These are present before
  the session; installing them is not part of the install segment.
- **A fresh VS Code profile for each participant**, created from one template
  profile for the series, without Glitnir, with extension auto-update off
  (`"extensions.autoUpdate": false`), Lake's output hidden from Explorer
  (`"files.exclude": {".lake": true, "lake-manifest.json": true}`) and window
  zoom at 0. Keep one VS Code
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

### Technical rehearsal of freshness and export

A development rehearsal on 2026-12-04 used core commit `3b4cd7c` and Lean
4.36.0. Both unchanged participant variants built successfully. A service-level
run on variant A exercised T1, full check T2, partial check T4, proof-step
recording T5, the scripted comment edit T6, full recheck T7 and statement edit
T10. The shared renderer and canonical export-button path were exercised over
those actual snapshots. They produced the states tabulated in the facilitator
README. This is diagnostic evidence, not a participant session or comprehension
score.

With separate empty Glitnir artifact/replay caches, the first check took 69.63 s;
the partial check took 21.90 s and the whole-file recheck 18.84 s. OS caches were
not flushed, and the Mac was shared: these are observations, not performance
guarantees. Proof-step recording returned 17 nodes; the source edit hid them,
and rechecking did not record them again. The 149,483-byte static export
retained the original statement, source tab and **Unverified** labels after the
live source changed, and contained no live action buttons.

The review drawer now calls the same unsupported freshness **Unverified** as
the cards; **Not compared** remains for a missing comparison without an
explanatory verification message. Freshness comparisons may return to a pending
state on later polls. A facilitator should confirm the completed comparison
message (for this exercise, "Lake build-input provenance is unverified;
captured bytes match.") before scoring the settled tables. Rechecking does not
supply missing Lake build provenance.

This rehearsal did **not** qualify the fresh-account installer, native keyboard
and zoom tasks, browser layout/fonts, variant B's full session, session length
or the consent placeholders. Complete the following dry run on the chosen
candidate and session machine before recruiting participants.

### Dry run (before the first session)

The dry run produces the ground truth that the sessions are scored against.

1. Prepare two folders with
   [`prepare-participant-folder.sh`](../examples/reader-trial/facilitator/prepare-participant-folder.sh),
   one per variant (see the
   [facilitator README](../examples/reader-trial/facilitator/README.md#preparing-a-participant-folder)).
   The build must succeed with one warning only: line 67 "declaration uses
   `sorry`".
2. In a fresh participant profile, with the caches cleared as
   [before each session](reader-trial.md#before-each-session), carry out the install segment
   and every task of the [session script](reader-trial.md#session-script) yourself, in order, on variant A, with
   the scripted edits. At each **Expected on screen** table, and in
   [further screen detail](#further-screen-detail-for-the-dry-run), confirm each cell,
   correct any that differ, and fill in every cell marked "record during dry
   run". Compare the claim cards with the
   [claim states through the session](../examples/reader-trial/facilitator/README.md#claim-states-through-the-session).
3. Repeat the install segment and T1 to T3 on variant B.
4. Record on the setup record: the total time of the dry run, from the install
   segment to the end of T10, and the duration of the first (cold) and second
   (warm) check, the proof-step recording time and the number of recorded steps,
   and every correction made to the tables.
5. If the dry run's total time, with a few minutes added for a participant's
   thinking aloud and questions, does not fit the session plan, adjust the task
   budgets in the [session plan](reader-trial.md#running-a-session) once, before
   the first session, and record the change.
6. If a claim has a different status, a check stops with an error, or a step
   does not work, **stop**. Fix the exercise or the environment, repeat the dry
   run and report the discrepancy.
7. Record the SHA-256 of `participant/A/Notebook.lean`,
   `participant/B/Notebook.lean`, `participant/lakefile.toml` and
   `participant/lean-toolchain`, and the repository commit.
8. Delete the dry-run folders and profiles.

Once sessions begin, do not change the exercise, the expected tables or the
versions (see [Changes during a series](#changes-during-a-series)).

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

## Scoring

Score each point for each participant from the recorded observations only, using
the participant's words, not your inference of what they meant. Score before
looking at other participants' sheets.

| Point | Evidence | Understood | Partly | Not understood |
| --- | --- | --- | --- | --- |
| P1 | Q1, Q2 with its "Why do you say that?", E1 (T8 part b is P5b) | A correct meaning for all three pills, and Q2 decisions that follow from them, with reasons that cite the card or its pill: does not rely on claim 4 as proved; relies on claim 5 only as far as its named assumption; for claim 3, distinguishes the recorded proof from currentness, checks the statement against the prose and may defer reliance because of **Unverified**. | Two of the three meanings right; or right meanings with a decision that does not follow; or says **Kernel checked** means the prose is right; or right Q2 decisions whose reasons come only from the prose, the source or general knowledge. | At most one meaning right, or critical misreading C1. |
| P2 | Q3, Q4, Q7, Q8, Q12, E2; behavior in T6, T7, T10 | A mark describes the checked text and inputs. **Unverified** does not establish currentness. A declaration edit removes its matching result; later results can be **Out of date**. At T6 the later cards already had that mark from T4; T10 demonstrates later-prefix invalidation. **Not rechecked** means the latest check did not reach the claim. None means a failed proof. Asked in Q8, names checking again to create matching observations, without promising to resolve missing provenance. | The earlier-verification idea with the two marks confused or only one explained; or "a comment cannot matter"; or, at T10, expects only claim 4 to be affected and misses later claim 5 (only claim 3 visibly changing at T6 is correct); or no way, or a wrong way, to update the marks. | Critical misreading C2, or either mark read as a failed proof or a false claim. |
| P3 | Q5, Q6, Q9 | Proof steps are a recording of the saved proof's goals, not a verification, and change no mark; hidden goals after the edit mean the recording no longer matches, not that the proof is wrong; if **Refresh** was used, it recorded again and verified nothing. | One of these ideas. | Critical misreading C3, or hidden goals read as a failed proof. |
| P4 | Q10, Q11 | The page is a copy as it stood when saved; it verifies and updates nothing; an updated page needs a new copy; checking first is needed only to include a new checked observation. | A copy, but expected to update on reload or to run Lean when opened. | Critical misreading C4. |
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
  file as it is now, or reads **Unverified** as established currentness, including treating the changed claim 4 as established.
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
| Dry-run durations: total (install to end of T10), first check (cold), second check (warm), proof-step recording; recorded steps of claim 3 | |
| Task budgets changed after the dry run (which, and why) | |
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

### Limitations

Every report states these limitations.

- **Detection limit.** See [below](#detection-limit).
- **Small and informal.** The trial does not show how readers in general behave.
- **Core-only exercise.** It is small and has no Mathlib, so it says nothing
  about long waits on large notebooks, which the release evidence measures
  separately.
- **Cues visible before any check.** Before the first check the screen already
  shows "Unfinished: contains a proof placeholder." on claim 4 and "Assumed
  without a proof." on the axiom, `sorry` is visible in the source, and claim 5's
  prose says that the notebook does not prove the fact it relies on. A correct
  decision in Q2 or E1 can therefore come from these cues and not from the status
  pills. Q2 gives full credit only for reasons that cite the card or its pill;
  report how many correct decisions were scored partly for this reason.
- **Task order.** Later tasks (T6, T7, T10) start from the state the earlier ones
  leave; a task shown or skipped changes what the participant sees next.

### Detection limit

Say this plainly in every report. With five participants, a misreading that one
reader in seven makes is missed entirely about half the time (46%), and shows up
in two or more participants only about one time in seven (15%). With eight
participants the figures are about 29% and 32%. A point with no problems means
"not seen in N sessions", never "readers understand".

### Reporting

Record the result under **Reader trial** in the facilitator’s release evidence.
See the [earlier release evidence](https://github.com/gimlelabs/glitnir-archive-2026-12-09/blob/d4f32853e8a4d763be7f03f7299669ef4a55d47f/docs/lean-extension-release-evidence.md) for the format. Include the following in order.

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
- State the [limitations](#limitations).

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

## Further screen detail for the dry run

The day-of [session script](reader-trial.md#session-script) keeps the key checks
for each task. These further cells complete its **Expected on screen** tables;
the dry run confirms or corrects them like the others.

### Install segment

| Element | Expected |
| --- | --- |
| Duration | Record during dry run |

### T1. Open and read

| Element | Expected |
| --- | --- |
| Header | "Glitnir / Notebook.lean"; **Notebook**, **Source**, **Explore**; **More**; **?** |
| Status beside the filename | "Connected" and "No check results" |
| Needs review bar | Not shown |

### T2. Verify the notebook

| Element | Expected |
| --- | --- |
| "Assumptions:" lines | Claims 1 and 2: none. Claim 3: `propext`, `Quot.sound`. Claim 4: `sorryAx`. Claim 5: `propext`, `square_mod_four`, `Quot.sound`. Order: record during dry run |
| Status beside the filename | "3 kernel checked", "1 contains sorry", "1 additional assumptions" |
| Needs review bar | "Needs review · 5 items" |
| Result panel | "Last checked snapshot", one entry per claim with its pill text and "Assumptions: …", and **Check details** |
| Inspector | Claim 1 selected: "theorem · kernel checked"; name, lines, result "unverified", uses; a **Proof steps** section with **Show proof steps**; "Assumptions from the last check"; **Check lines 1–24** |
| Check stages | Stages include "Preparing check…", "Inspecting project dependencies…", "Preparing isolated environment…" and "Checking saved file…", and with empty caches "Replaying imported modules once; later checks reuse it…". Exact sequence: record during dry run |

### T4. Verify part of the notebook

| Element | Expected |
| --- | --- |
| While running | "Checking up to oddSum_eq_square", stage "Checking lines 1–46 of the saved file…" among others, "Lines 1–46 · Ns elapsed", **Stop** |
| Status beside the filename | Adds "2 not rechecked" and "last check: lines 1–46" |
| Needs review bar | "Needs review · 5 items" |
| Inspector on claim 4 | "theorem · contains sorry"; result "out of date · not rechecked by the last check" |
| Banners | Above the notebook: "The last check covered lines 1–46 only, on request. Claims after line 46 were not rechecked: each keeps its earlier saved result, if it has one, marked Not rechecked." In the banner: "The last check covered lines 1–46 only." Result panel: "Last checked snapshot · lines 1–46", "Checked lines 1–46 on request; nothing after line 46 was checked." |

### T6. Add a comment

| Element | Expected |
| --- | --- |
| After saving | The preview updates by itself ("Updating preview…" briefly) and briefly highlights the changed part |
| Status beside the filename | Retains "2 out of date"; the edited claim has no matching saved result |
| Needs review bar | "Needs review · 4 items" |
| Banners | In the banner: "2 saved results are out of date." and "The last check covered lines 1–46 only." Above the notebook: "The last check, of an earlier version of this file, covered lines 1–46 only, on request. …". Exact wording: record during dry run |

### T7. Verify again

| Element | Expected |
| --- | --- |
| Status and bar | "3 kernel checked", "1 contains sorry", "1 additional assumptions"; "Needs review · 5 items"; no "out of date" in the banner |

### T8. Keyboard and zoom

| Element | Expected |
| --- | --- |
| Layout at +2 and +4 | Record during dry run (whether the Inspector stays beside the notebook, whether pills wrap) |

### T10. Change the notebook after the copy

| Element | Expected |
| --- | --- |
| Banner and bar | "1 saved result is out of date."; "Needs review · 4 items" |
