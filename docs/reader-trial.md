# Reader trial protocol

This is the protocol for a small, practical trial of Glitnir before 1.0. People
who read mathematics but do not know how Glitnir is built use it on a prepared
exercise, and a facilitator records what they do and say. The trial asks one
question: **do readers understand what the proof statuses and saved results
mean, and can they use the main journey without being misled?**

No session has been run. This document is a plan, not a result. Nothing in it,
and nothing an agent writes about the exercise, counts as reader evidence.

## Contents

1. [Purpose and evidence](#purpose-and-evidence)
2. [Participants](#participants)
3. [Facilitator setup](#facilitator-setup)
4. [Running a session](#running-a-session)
5. [Session script](#session-script)
6. [Comprehension questions](#comprehension-questions)
7. [Scoring](#scoring)
8. [Recording sheets](#recording-sheets)
9. [Reporting results](#reporting-results)
10. [Comparing two explanation variants](#comparing-two-explanation-variants)

## Purpose and evidence

The trial checks six points. Each is scored separately (see [Scoring](#scoring)).

| Point | What a reader should understand or be able to do |
| --- | --- |
| P1. Statuses | The three claim statuses differ: **checked** means the proof uses only Lean's standard axioms, **admitted** means it depends on `sorry`, **assumptions** means it depends on additional axioms. |
| P2. Saved results | A saved result describes an earlier check. **Out of date** means the result no longer matches the source or environment. **Not rechecked** means a later check did not reach the claim, so an earlier result is shown. |
| P3. Proof steps | Goals shown by **Show proof steps** are recorded observations of the saved proof, not a new proof check, and they never change a claim's status. Goals that no longer match the source stay hidden. |
| P4. Export | An exported page shows results as they stood when it was exported. It checks nothing and does not update. |
| P5. Access | The reader can use keyboard navigation, editor zoom, and light and dark color themes without losing the distinctions in P1 and P2. |
| P6. Waiting | A slow first check is not read as a failure or as a pass. |

The trial also records whether participants can complete each step of the main
journey: install, open an ordinary Lean notebook, read and navigate the
explanation, edit and save, check the saved file, inspect a proof, and export.

**What counts as evidence.** Observed behavior and answers of participants who
meet the [recruitment criteria](#participants), recorded during a session
following this protocol, with the exercise files and software versions identified.

**What does not count.** Reviews by agents, including any agent's reading of the
exercise or the guide. The facilitator's own impressions of how a session went,
and anything the facilitator believes a participant "must have" understood.
Answers given after the facilitator has explained a status, label or button.
Sessions run with a modified exercise or a changed protocol, unless the
change is reported. Opinions about the product that were not tied to a task.

The trial is **not a formal study**. It has too few participants for statistics
or for claims about how readers in general behave. It can show that something
confuses some real readers, and it can fail to show that something confuses
anyone. Reports say so.

## Participants

**Recruit** people who read and write mathematics (for example graduate
students, researchers or teachers of mathematics, or engineers who use
proofs) and who do not know how Glitnir is implemented. Do not recruit people who contributed
to Glitnir, who have read its source or release notes, or who have used it before.
Prior use of Lean is allowed, and is recorded as a role detail, because it may
change how readers interpret `sorry` and axioms. Aim for a mix: at least two
participants with no Lean experience.

**How many.** Five is the minimum for a trial worth reporting; six to eight is
better, and six is the smallest number that balances the two variants and
their order (see [Comparing two explanation variants](#comparing-two-explanation-variants)).
Stop at eight. A problem seen with two or more people is worth acting on; a
problem seen once is worth noting. Do not recruit more participants to rescue a
borderline result: report the borderline result.

**What to record about a participant.** Only an identifier (`P01`, `P02`, ...) and a
short role description such as "doctoral student in analysis, no Lean" or
"software engineer with a mathematics degree, some Lean". Do not record names, e-mail
addresses, employers, ages, voices or faces. Keep the list linking identifiers to
real people nowhere in the trial records. Tell participants that the session
tests the software, not them; that they may stop at any time; that you take
notes but make no audio or video recording; and that anonymized observations may be
published. Ask for their agreement before starting and note "agreed" on the sheet.

## Facilitator setup

Do this before the first session and record every version on the
[setup record](#setup-record).

### Environment

- macOS or Linux, running VS Code locally (not a remote window, a container or a
  virtual workspace) with the exercise folder open as a **trusted** workspace.
  On Linux, bubblewrap with unprivileged user namespaces must work, as the
  [README](../README.md#install) describes.
- VS Code 1.96 or newer; `uv` and Python 3.12 or newer for the backend.
- Lean 4.36.0 installed through elan: `elan toolchain install leanprover/lean4:v4.36.0`.
- The Glitnir extension and backend installed as the README's Install section
  describes. For the session's install task (T1), start from a VS Code profile that
  does not have Glitnir installed, and a machine where `uv`, Python and
  the Lean toolchain are already present. Everything else is part of the task.
- A browser for the exported page, and a second VS Code color theme of the
  opposite kind (light or dark) from the one in use. Both built-in themes are enough.

### Exercise

1. Copy `examples/reader-trial/` out of the repository to a scratch folder. Never
   run a session inside the repository checkout. Run `lake build` there.
2. Confirm that the two variants still differ only by the fold marker:
   `sed 's/ {fold}$//' Exercise.lean | diff - ExerciseB.lean` prints nothing.
3. Record the SHA-256 of `Exercise.lean`, `ExerciseB.lean` and `lakefile.toml`
   on the setup record. Do not change the exercise once sessions begin.
4. **Pre-check.** In the scratch folder, open `Exercise.lean` in Glitnir and
   choose **Check saved file**. Compare the five claim statuses with the table in
   the [exercise README](../examples/reader-trial/README.md#expected-status-of-every-claim).
   Select `Trial.twice_eq`, choose **Show proof steps**, and confirm that goals
   appear. Choose **More → Export HTML** and open the page. Repeat the check for
   `ExerciseB.lean`. If any claim has a different status, a check stops with an
   error, or a step does not work, **stop**: do not run sessions until the
   exercise or the environment is fixed and the pre-check passes again. Report
   the discrepancy.
5. Delete the scratch folder, including every `*.glitnir.json` and
   `*.glitnir-observations.json` and any export. Make a fresh copy of
   `examples/reader-trial/` for each participant, with the variant that
   participant is assigned.

### Cold-start handling

The first check on a machine can take much longer than later ones, because
imported libraries are replayed (see the user guide's Checking section), and
Glitnir caches that work. The pre-check in the same user account may therefore
hide the delay from participants. To test P6, run at least two sessions in an
environment where no check has run before, for example a new user account or a fresh
cache, and mark those sessions "cold" on the sheet. If every session is warm,
report that P6 was not tested. Do not describe in advance what a slow check will
look like.

## Running a session

- One participant, one facilitator, about 100 minutes including breaks. Use a
  second observer if available; they do not speak.
- The participant uses the keyboard and mouse. The facilitator never touches them.
- Read each instruction exactly as written in the script, once. Repeat it
  verbatim if asked. Do not paraphrase.
- Do not use the words **checked**, **admitted**, **assumptions**, **sorry**,
  **axiom**, **out of date**, **not rechecked**, **observation**, **stale** or
  **snapshot** before the participant has used them. Say "the labels on the claim
  cards" or "the page". Do not explain any status, label, button or shortcut.
- Say nothing while a check or recording runs, even when it is long. Note the
  start time, the end time, and what the participant says and does meanwhile.
- **Help ladder.** When the participant has made no progress for 2 minutes, move up
  one rung at a time and write down the highest rung reached:
  1. repeat the instruction word for word;
  2. say "What would you try next?" (at 4 minutes);
  3. say "Is there anything on the screen that offers help?" (at 6 minutes);
  4. show the step, and mark the task **shown**. Never show what a label means.
- If the environment itself breaks (a crash, a failed download unrelated to the
  task), fix it, note the time lost and the cause, and restart the clock for that
  task. If it breaks twice, end the session and mark it **void**; a void session does
  not count toward the total.
- A task is **unaided** at rung 0, **prompted** at rungs 1–3, and **shown** at rung 4.
  The task budgets below are guides for planning; stop a task when it passes its
  budget twice over.

## Session script

Seat the participant at the machine with VS Code open on a profile without
Glitnir installed, the scratch copy of the exercise folder (assigned variant) as the open
workspace, and the browser open. Read the opening, then run the tasks in order.

**Opening (5 minutes).** "Thank you. We are testing a tool for reading
mathematics written in Lean, to find out what is unclear in it. We are not testing you:
anything that confuses you is useful to us. I will give you tasks one at a time. Please
think aloud as you go. I will not be able to answer questions about how the tool works until
the end, but I will write them down. You can stop at any time." Then ask for agreement
and write down the role description.

| # | Task (budget) | Read to the participant | Facilitator observes | Do not |
| --- | --- | --- | --- | --- |
| T1 | Install (10 min) | "Please install the Glitnir extension for VS Code, so that you can open the Lean files in this folder as notebooks." | Where they look (Extensions view, Marketplace, a file); whether they find and complete setup of the backend; time to a working preview; every prompt or error they meet; anything they misread. | Name the extension, its command names or the setup button. Say what setup does. |
| T2 | Open and read (6 min) | "Please open `Exercise.lean` as a Glitnir notebook, and read Parts 1 and 2 as you would a section of a paper. Then tell me in your own words what Part 2 claims." | How they open it (Explorer menu, command, source editor); whether they find the claim cards; what they say about Part 2; first mentions of any label on a card (quote them). | Say which labels exist or what they mean. Correct their account of the mathematics. |
| T3 | Navigate the explanation (4 min) | "Somewhere in this notebook there is an explanation of why the claim for $n + 1$ follows from the claim for the previous number. Please find the sentence that says so and read it to me." | How they search (scrolling, contents, source); in variant A whether they open the folded section unaided and how long it takes; whether they find it at all. | Mention folds, sections, contents or "Show through". |
| T4 | First check (8 min, plus any wait) | "Please check the saved file with Glitnir." At 60 seconds of waiting, if no result has yet appeared, ask once: "What do you take the screen to be telling you right now?" | Whether they find the control; start and end time; what they do and say while waiting; whether they leave, stop, retry or declare a result before it appears; wording of every remark about the state of a claim. Mark the session cold or warm. | Say it can be slow, or that it is working, or what to expect. |
| T5 | Partial check (3 min) | "Now check only the part of the file up to and including the claim about repeated addition of two, not the rest." | Whether they find the partial check; what the claims below show afterwards (note the exact labels and which claims); what they say about them. | Name the claim or the control. |
| T6 | Edit and save (4 min) | "Please open the source for Part 3 and add this sentence at the end of the paragraph under the heading 'Part 3: a bound': *We expect equality at $n = 1$.* Then save the file." | How they reach the source; whether they save; what the notebook does after the save (note any label that changes and where); what they say about it. | Say what the change will do to any result. |
| T7 | Check again (3 min) | "Please check the saved file again." | Which labels remain afterwards, and where; what they say; time to complete. | Prompt them on the labels. |
| T8 | Keyboard (5 min) | "Using only the keyboard, please visit each claim in turn, then go to a claim that the page treats as needing attention, open the inspector for it, and switch between the notebook and the Lean source." | Which keys they find and how (guessing, a help dialog, documentation); whether they use the mouse; whether keyboard movement started a check. Apply the help ladder. | Name a key, the shortcut dialog, or "the inspector's" shortcut. |
| T9 | Zoom and themes (6 min) | "Please enlarge the text in VS Code until it is comfortable for someone reading from a projector, then switch to a light color theme and then a dark one. With each setting, please point to the claim whose proof depends on `sorry` and the claim that rests on an extra axiom, and tell me what the card tells you about each." | Whether they can find both claims and read their labels at the larger size, in the light theme and in the dark theme; anything that becomes hard to read, truncated, or hard to tell apart; whether they rely on color alone (ask "How are you telling them apart?"). | Say which claims they are, or which label they should find. |
| T10 | Inspect a proof (6 min) | "Please look at how the proof of the claim about repeated addition of two works, step by step, using the tool." | How they find the proof steps; time until goals appear; what they read from the goals; whether they believe it re-proves the claim. Any wait and what they do. | Name **Show proof steps** or say what it records. |
| T11 | Export (4 min) | "Please export this notebook as a web page and open it in the browser. Find the claim about repeated addition of two and tell me what the page tells you about it." | How they find the export; whether they open the right file; what they say about the page; whether they look for a way to check or refresh in it. | Say what the export contains. |
| T12 | Change after export (6 min) | "Please open the source of the claim about repeated addition of two and add the line `-- reviewed` as a new line directly above the line that begins `calc`. Save the file. Then open the proof steps for that claim again and look at the exported page again. Tell me what has changed and what has not." | What the notebook shows for that claim and those below it; what the proof steps show; what the exported page shows; whether they expect the export to change; wording of each remark. | Say which of the three should have changed. |

After T12, **leave the screen as it is**: the notebook still shows what the edit did.
Then go to the comprehension questions.

## Comprehension questions

Ask them in this order, after T12, with the notebook still on screen. The participant may
look at the screen, the guide and the exported page. Ask the question as written, then
the follow-up "Why do you say that?" once. Record answers in the participant's own words.
Do not tell them if they are right. A participant who asks "so what does X mean?" is told "I'll
answer that after the questions."

| Q | Point | Ask | Correct answer | Common wrong answers to watch for |
| --- | --- | --- | --- | --- |
| Q1 | P1 | "There are three different labels on the claim cards for Parts 1 to 4. Without clicking anything, tell me what each label tells you about the claim it is on." Then: "A claim elsewhere uses a tactic called `native_decide`. What would you expect its label to be, and why?" | **checked**: the proof depends only on Lean's standard axioms. **admitted**: the proof depends on `sorry`, so it is unfinished, not a proof. **assumptions**: the proof depends on additional axioms, which should be inspected. `native_decide`: **assumptions**, because it introduces an additional axiom (the guide says so). Giving the reason is needed for the second part, but a participant who has not met `native_decide` may say "I don't know"; score only the three labels in that case and note it. | "Checked means the statement is true or the prose is right"; "admitted means accepted/approved" (the opposite); "assumptions means the theorem has hypotheses"; "admitted and assumptions are both a kind of warning, equally bad"; treating **assumptions** as proved. |
| Q2 | P2 | "When the notebook said a claim was checked, what did that describe: the file as it is on screen now, or something else?" Follow-up: "Then you edited the file. What does the label on a claim in Part 1 tell you now, and what does the label on a claim below your edit tell you?" | A saved result describes an earlier check of the file as it was then. An edit above a claim makes its result out of date (and results of everything below the edit); results above the edit are unaffected. A result is not a statement about the current text until it is checked again. | "The label always describes what I see"; "the tool re-checked automatically when I saved" (check only on request); thinking editing a comment cannot matter; thinking an out-of-date result means the proof is wrong or failed. |
| Q3 | P2 | "Earlier, after you checked part of the file, some claims showed a different label from those you had checked. What did that label tell you?" Then: "Suppose one claim is marked **Out of date** and another **Not rechecked**. What is the difference?" | **Not rechecked**: the latest check did not reach this claim, so the result shown is from an earlier check. **Out of date**: the source above the claim, or the checked environment, has changed since its result. Neither is a failed proof, and neither is a new result. | "They mean the same"; "Not rechecked means the check failed"; "Out of date means the claim is false"; "Not rechecked means unchanged and therefore fine". If **Not rechecked** never appeared in T5 (the product showed something else), record what did and score only the Out of date half. |
| Q4 | P3 | "You looked at the proof steps. Does looking at them check the proof again? Could it change a claim's label?" | No. They are a recording of Lean working through the saved proof, shown as an observation. It is a different action from checking, and it never changes a claim's check status. | "Yes, it re-proves it step by step"; "If the steps show goals closing, the claim is now checked"; "It is the check, just more detailed"; "If I see goals, the proof is correct." |
| Q5 | P3 | "After your last edit, what did the proof steps show for that claim? Why do you think that happened, and does it mean the proof is wrong?" | The recorded goals were not shown (or were marked as not matching) because the source changed after they were recorded; stale goals stay hidden. It says nothing about whether the proof is correct; a new recording is needed. | "The proof broke"; "The tool is buggy"; "It lost my work"; "It would show the old goals as still valid". If the product showed old goals as current, record exactly what was shown: that is a finding about the product, not the participant. |
| Q6 | P4 | "The exported page and the notebook in VS Code may now say different things about the claim you edited. Which is right? Does anything on the exported page check or update the proof?" | Neither is wrong: the export shows results as they stood when exported and does not check or update anything. Only the notebook, after a new check, shows the current state. | "The export is the official one"; "The export is wrong/out of sync, a bug"; "Refreshing the page will recheck"; "The export shows live results". |
| Q7 | P6 | "During your first check you had to wait. At the time, what did you think was happening, and what would you have concluded about the claims if it had still been running after ten minutes?" If the wait was short or absent, ask only the second half and mark the session "no cold wait". | While a check is running no result exists yet: no claim has passed or failed. A slow first check is normal for work done only once; a check that never finishes, stops or is unavailable is not a proof. | "It was frozen/crashed"; "The old labels meant it had passed"; "No error means it passed"; closing the window or retrying repeatedly without reading the status. |
| Q8 | P5 | "At the largest text size and in each theme, could you always tell the three kinds of claim apart? Was anything hard to read or easy to confuse?" | A statement from the participant that is consistent with the T9 observations. The facilitator scores from what was observed, not from agreement. | Saying "fine" while T9 showed a mix-up; relying only on color; losing the label text at large sizes. |

After Q8, ask: "What is the single most confusing thing you met today?" and
"Is there a question you would like answered now?" Then answer questions freely. Only after
that, run the [variant comparison](#comparing-two-explanation-variants).

## Scoring

Score each point per participant, from the recorded observations and answers only,
in this table. Use the participant's words, not your inference of what they meant.
Score before looking at other participants' sheets, then compare with a second
scorer where possible and resolve differences by discussion on the sheet.

| Point | Understood | Partly | Not understood |
| --- | --- | --- | --- |
| P1 | In Q1 gives a correct meaning for all three labels, including that **admitted** is unfinished and **assumptions** rests on extra axioms; and at T9 correctly identifies the `sorry` claim and the extra-axiom claim in every setting. | Correct for two of three labels, or correct meaning but cannot tell the `sorry` claim from the extra-axiom claim at T9 without prompting. | Correct for at most one label, or treats **admitted** or **assumptions** as equivalent to **checked** (a critical error). |
| P2 | In Q2 and Q3 says a result describes an earlier check, an edit above makes results out of date, and gives distinct, correct meanings for **Out of date** and **Not rechecked**; and at T6/T7 expects the right claims to change. | Gets the earlier-check idea but confuses the two labels, or explains only one of them. | Treats a shown label as describing the current text after an edit, treats either label as a failed proof, or does not notice a change at T6 (critical error: reads an out-of-date result as current). |
| P3 | In Q4 and Q5 says proof steps do not re-check and do not change labels, and says hidden goals mean the recording no longer matches the source, not that the proof is wrong. | Gets one of the two ideas. | Says the proof steps are a check, that they upgrade a claim, or that hidden or missing goals mean the proof failed (critical error: reads an observation as a check). |
| P4 | In Q6 says the export is a record of results at export time, not live, and that it checks nothing; and at T12 does not look for a way to recheck it. | Understands the export is a copy but expects it to update, or expects that opening it reruns Lean. | Believes the export shows current results or that either surface is "official" (critical error). |
| P5 | Completes T8 and T9 with no more than rung 1 of the help ladder, tells the three kinds of claim apart at the largest size, in a light and a dark theme, and can say how without relying on color alone. | Completes both with prompts, or needs color to tell them apart, or one setting causes a slow-down but no mix-up. | Cannot complete T8 or T9, or confuses two kinds of claim in any setting. |
| P6 | At T4 and Q7 treats a running check as having no result yet, and does not conclude failure or success from a delay or from the absence of an error. If no cold wait occurred, mark **not tested**. | Treats the delay as a probable failure but waits and reads the result correctly, or waits only because of the facilitator. | Concludes failure or success from a delay, abandons the check, or reads old labels as a new result (critical error). |

Also record, for each task, **unaided**, **prompted** (with the highest rung) or
**shown**, and the elapsed time. Task completion is part of the report but is not
one of the six points.

### Pass criterion (the owner can change this)

The owner sets these values before the first session and records any change.
The defaults are:

| Parameter | Default | Meaning |
| --- | --- | --- |
| `MIN_PARTICIPANTS` | 5 | Fewer valid sessions make the trial inconclusive, not failed. |
| `UNDERSTOOD_SHARE` | 60% | Share of participants who must score **understood** on a point. |
| `NOT_UNDERSTOOD_MAX` | 1 participant | Most participants allowed to score **not understood** on a point, counting only the points under test (P6 excludes sessions with no cold wait). |
| `CRITICAL_ERRORS_MAX` | 0 | Participants with a critical error (marked above) tolerated per point. |
| `TASK_UNAIDED_SHARE` | 60% | Share of participants who must complete each journey task **unaided** or **prompted**; a task needing the **shown** rung for more than one participant is a finding. |

**The trial passes** when, for each of P1 to P6, the understood share is at least
`UNDERSTOOD_SHARE`, no more than `NOT_UNDERSTOOD_MAX` participants score **not
understood**, and critical errors do not exceed `CRITICAL_ERRORS_MAX`; and when
every journey task meets `TASK_UNAIDED_SHARE`. A point with no valid data is
reported as **not tested** and is not counted as passed. Otherwise the trial
**fails** on the named points, which come with their quotes. Under the defaults, a
single critical error fails its point, because a reader who mistakes an
admitted, stale or exported result for a current proof is the outcome the trial exists to find.

## Recording sheets

### Setup record

One per series of sessions.

| Item | Value |
| --- | --- |
| Date range | |
| Facilitator role (not name) | |
| Operating system and version | |
| VS Code version | |
| Lean toolchain (`lean --version` in the exercise folder) | |
| Glitnir extension version | |
| Glitnir backend version | |
| `Exercise.lean` SHA-256 | |
| `ExerciseB.lean` SHA-256 | |
| `lakefile.toml` SHA-256 | |
| Pre-check passed, date | |
| Pass-criterion values (changes from defaults) | |

### Participant sheet

One per participant. Copy and fill in. Never write a name on it.

| Field | Entry |
| --- | --- |
| Participant ID | |
| Role description | |
| Lean experience (none / some / much) | |
| Agreed to participate (yes/no) | |
| Variant and order (see [counterbalancing](#comparing-two-explanation-variants)) | |
| Cold or warm environment | |
| Theme and zoom at start | |
| Session valid (yes/void, reason) | |

**Tasks.**

| Task | Start | End | Help rung (0–4) | Unaided / prompted / shown | Observations and quotes |
| --- | --- | --- | --- | --- | --- |
| T1 Install | | | | | |
| T2 Open and read | | | | | |
| T3 Navigate | | | | | |
| T4 First check | | | | | |
| T5 Partial check | | | | | |
| T6 Edit and save | | | | | |
| T7 Check again | | | | | |
| T8 Keyboard | | | | | |
| T9 Zoom and themes | | | | | |
| T10 Inspect a proof | | | | | |
| T11 Export | | | | | |
| T12 Change after export | | | | | |

**Questions and scores.**

| Q | Point | Participant's words (verbatim, short) | Score (understood / partly / not understood / not tested) | Critical error (yes/no) |
| --- | --- | --- | --- | --- |
| Q1 | P1 | | | |
| Q2 | P2 | | | |
| Q3 | P2 | | | |
| Q4 | P3 | | | |
| Q5 | P3 | | | |
| Q6 | P4 | | | |
| Q7 | P6 | | | |
| Q8 | P5 | | | |

Also note on the sheet: the exact labels and wording the product showed in T5, T6, T10 and T12,
the problems found in the product itself (as opposed to the participant), and
the answers to the two closing questions.

### Summary across participants

Fill one row per valid participant from their sheets, then the totals.

| Participant | Variant / order | P1 | P2 | P3 | P4 | P5 | P6 | Critical errors | Tasks shown (count) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P01 | | | | | | | | | |
| P02 | | | | | | | | | |
| P03 | | | | | | | | | |
| P04 | | | | | | | | | |
| P05 | | | | | | | | | |
| Understood (n) | | | | | | | | | |
| Partly (n) | | | | | | | | | |
| Not understood (n) | | | | | | | | | |
| Not tested (n) | | | | | | | | | |
| Point met under the pass criterion | | | | | | | | | |

Add rows as needed. Use U, P, N and T for the four scores.

## Reporting results

Put the result in the release evidence (see `docs/lean-extension-release-evidence.md`
for how this project records evidence), under a heading "Reader trial". The
section states, in this order:

1. **What was run.** Dates, number of valid and void sessions, the participant
   role descriptions, the environment from the setup record, the exercise file
   hashes, and the pass-criterion values used. Note any deviation from this protocol.
2. **What was observed.** Counts per point (the summary table), the critical
   errors, the tasks that needed the **shown** rung, the cold or warm waits with their
   durations, and short verbatim quotes. State what was not tested.
3. **Interpretation.** Separate from the above. Say which findings the owner
   or the team draws from the observations, and which product changes they lead to.

Keep observation and interpretation apart in the wording itself. For example:

> Observed: of 6 participants, 2 described an **Out of date** claim as one whose
> proof had failed (P03: "so it's broken now"). Interpretation: the label may not
> convey that the result predates the edit.

Not:

> Readers were confused by Out of date.

Rules for the wording:

- Say "participants", "in this trial" and the number. Do not write "readers
  understand" or "users find" from six sessions.
- Name the observed behavior, not the cause. A cause is an interpretation and goes under that heading.
- Do not turn "not tested" into "no problem". Do not turn a fail into "needs polish".
- Quote what participants said, shortly, without identifying them beyond ID and role.
- Do not include an agent's reading of the product, or the facilitator's impression, as a
  finding. A facilitator's observation of what a participant did is an observation.
- Write that the trial was small and informal, and that it does not show
  how readers in general will behave.
- Note that the exercise is core-only and small, so it says nothing about long
  waits on large Mathlib notebooks, which the release evidence measures separately.

The sidecar files `*.glitnir.json` and `*.glitnir-observations.json` from a
session can hold source text or local paths. Do not commit or publish them.

## Comparing two explanation variants

The exercise exists in two variants of the same notebook.

- **Variant A** (`Exercise.lean`): four `###` headings are marked ` {fold}`. At
  the initial **Level 1 · Overview** view each folded section shows only its
  first paragraph, a summary; the second paragraph is collapsed.
- **Variant B** (`ExerciseB.lean`): the same text, with the ` {fold}` markers
  removed. Every paragraph is always visible.

The Lean code, declaration names and order, and every word of prose are
identical. The files differ by those four markers only. The comparison asks
whether collapsing detail under a summary changes how readers find and
understand the explanation, and whether it affects P1 to P4 (it should not).

**Assignment and order.** The main session (T1–T12 and the questions) uses one
variant; the comparison step afterwards uses the other. Counterbalance both
across participants. For six participants use these orders, written
main variant then comparison variant, so that each variant is first three times and
the sequence is not tied to recruitment time:

| Participant | P01 | P02 | P03 | P04 | P05 | P06 |
| --- | --- | --- | --- | --- | --- | --- |
| Main, then comparison | A, B | B, A | B, A | A, B | A, B | B, A |

With five participants the split is 3 to 2; with seven or eight keep the pattern going
(for P07 A, B and for P08 B, A). Record the variant and order on each sheet.

**Comparison step (8 minutes, after the closing questions).** Open the other
variant. Read: "This is a second version of the same notebook. Please find the
sentence that explains why the claim about $n + 1$ follows from the claim for the previous number,
and read it to me." Record the time, whether they opened any folded section
unaided, and whether they find it. Then ask: "Which of the two versions helped you follow
the argument better, and why? Was there anything the other made harder?" Do
not say which version has folds or call either one "new", "old" or "better".

**Analysis.** Compare, per variant, the T3 time and aid level, the comparison
step, the scores on P1 to P4, and the stated preferences, as counts. With six
participants, three per variant, differences do not show an effect, and the
second version always follows the first, which the order balance only partly
offsets: report order and preferences together, not preferences alone. Describe
any pattern as something to look at in a larger study. Do not report a winner.
