# Reader trial protocol

This is the facilitator's protocol for running one session of the Glitnir
reader trial: what to do before the session, how to run it, and what to read,
observe, ask and expect at each step. The planning and after-session material
(purpose and evidence, what the labels mean, participants and quotas, the
consent sheet, the one-time setup and dry run, scoring, recording sheets,
analysis and reporting) is in the [appendix](reader-trial-appendix.md). Read both
before the first session. On the day, this document, the
[facilitator README](../examples/reader-trial/facilitator/README.md) and the
[recording sheets](reader-trial-appendix.md#recording-sheets) are enough.

The trial asks one question: **do readers understand what the claim statuses and
saved results mean, and can they use the main journey without being misled?**
No session has been run. This document is a plan, not a result. Nothing in it,
and nothing an agent writes about the exercise, counts as reader evidence.

The exercise is in [`examples/reader-trial/`](../examples/reader-trial/):
`participant/` holds the only files a participant's folder may contain, and
`facilitator/` the answer key and the preparation script.

## Contents

1. [Before each session](#before-each-session)
2. [Running a session](#running-a-session)
3. [Session script](#session-script)

## Before each session

Do this before every session. The one-time setup and the dry run are in the
[appendix](reader-trial-appendix.md#facilitator-setup).

1. Prepare the participant's folder with the script, for their variant, under a
   neutral name outside any Git repository, such as `~/lean-notebook`. Confirm
   that the printed hashes match the setup record.
2. Confirm that the folder holds exactly `Notebook.lean`, `lakefile.toml`,
   `lean-toolchain`, `lake-manifest.json` and `.lake`: no README, no second
   variant, no `*.glitnir.json`, no `*.glitnir-observations.json` and no
   `*.html`. The script refuses to finish otherwise; look anyway.
3. Create the participant's VS Code profile from the template (see the
   [appendix](reader-trial-appendix.md#environment-and-versions)). Open the folder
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
  Participants may use any words; the rule keeps the facilitator from supplying
  meanings. Do not explain any label, button or shortcut until the end.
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

- When a task passes one and a half times its budget, whether or not the
  participant is still making progress, say "Thank you, let's move on." If a
  later task needs the result, go straight to rung 4. Mark the task **overrun**.
- Rung 4 comes after four minutes of no progress. In a short task (T7, whose
  budget is 2 minutes), or in any task where the participant made progress at
  first, one and a half times the budget comes sooner, so rung 4 is reached only
  through this rule. Mark such a task both **shown** and **overrun**.
- The budgets are adjusted once, before the series, from the dry run's total
  time (see the setup record in the [appendix](reader-trial-appendix.md#setup-record)).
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

Each task gives what to read, observe and not say, the expected screen (ground
truth from the dry run) and the questions to ask right after it. Claims are
numbered as in the facilitator README; the participant never hears the numbers
or the Lean names.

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
| Banner | **Check saved file** and **Show project setup** |
| Claim cards | Claims 1 to 5 as **Theorem** cards with no status pill: docstring, a "Statement" field, "Construction in Lean source." and a closed fold "Lean source & proof · N lines". Claim 4 reads "Unfinished: contains a proof placeholder." |
| Other cards | **Definition** `oddSum`; **Assumption** `square_mod_four`, reading "Assumed without a proof." |
| Folds | Variant A: a **Show through** bar with **Level 1 · Overview** and **All levels**; three folded sections each show a heading, a first paragraph and "No claim observations". Variant B: no **Show through** bar; every paragraph visible |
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
| While running | A panel "Checking saved file" with a changing stage line, "Whole saved file · Ns elapsed" and **Stop** |
| Duration | About 60 seconds cold and 25 seconds warm on an earlier version of the exercise; this exercise: record during dry run |
| Claim cards | Column "After T2" of the claim states: claims 1 to 3 **Kernel checked**, claim 4 **Contains sorry** with "Unfinished: the statement’s proof contains a placeholder.", claim 5 **Additional assumptions**. **Unverified** on all five claims after background comparison |
| Needs review bar | "Needs review · 5 items", **Previous** `p`, **Next** `n` |

**Questions** (screen: yes):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q1 | P1 | Free recall: "In your own words, what do the marks on these cards tell you?" | A distinct meaning for each pill, as in [What participants see](reader-trial-appendix.md#what-participants-see). | Reading **Contains sorry** as the author's doubt, or as accepted or approved; reading **Additional assumptions** as the theorem's hypotheses; treating the two amber pills as the same; reading **Kernel checked** as "the prose is right". |
| Q2 | P1 | Point in turn to claims 3, 4 and 5 (the claims in "The sums are squares", "Comparison with powers of two" and "Remainders on division by four"): "Would you rely on this claim in your own work? What would you want to confirm first?" | Claim 3: its saved proof was kernel checked; first confirm that the Lean statement says what the text says and decide whether the unverified input provenance is acceptable. Deferring reliance because of **Unverified** is correct. Claim 4: not as proved, because its proof is unfinished; "I cannot tell from the text" is correct. Claim 5: only as far as the named assumption `square_mod_four` holds; first look at that assumption (accepting it as a known fact, knowingly, is correct). Full credit needs the reason, asked with "Why do you say that?", to cite the card or its pill; a reason from the prose, the `sorry` in the source or general knowledge alone is partly understood, because all of those are visible before any check. | Relying on claim 4 or claim 5 as proved without qualification (critical); not finding what claim 5 rests on. |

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
| Claim cards | Column "After T4": claims 1 to 3 **Kernel checked**, **Unverified**; claims 4 and 5 keep their proof-status pills and add **Out of date** and **Not rechecked**, with "Not rechecked: the last check covered lines 1–46 only, so this is the result of an earlier check." |
| Banner | "The last check covered lines 1–46 only." (full wording: [appendix](reader-trial-appendix.md#t4-verify-part-of-the-notebook)) |

**Questions** (screen: yes):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q3 | P2 | Free recall: "What does the screen tell you now about the claims after the one you chose?" | Their marks come from the earlier verification; the last one did not reach them. | "The verification failed for them"; "they were verified just now". |
| Q4 | P2 | "Which claims did this last verification cover, and where do the marks on the other claims come from?" | Claims 1 to 3 (lines 1–46); the marks on claims 4 and 5 come from the first, whole-file verification. They are marked **Out of date** as well as **Not rechecked**; do not treat them as new results for the current inputs. | Saying all five were covered; reading **Not rechecked** as a failure or as a new result. |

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
| After | "Recorded inputs matched the latest comparison sample. Goals are shown as recorded; use Check saved file for proof status." (whether it starts "Saved observation:": record during dry run); **Previous**, a step list starting "Starting goals", "Step 1 of N · induction", and **Next**; the starting goal `oddSum n = n * n`; "Goals after step i" and "Goals before step i"; "No goals remain in this step’s scope." where a branch closes; a line "Recorded … with Lean 4.36.0" (other words, such as "from a captured snapshot", can stand between "Recorded" and "with"); **Refresh**. N and the step names: record during dry run |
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
| Claim cards | Column "After T6": claims 1 and 2 **Kernel checked**, **Unverified**; claim 3 shows source without matching saved-result pills; claims 4 and 5 retain **Out of date** and **Not rechecked**, already present at T4 |
| Notes | "Out of date: the saved source above this claim or its environment changed since it was checked. Check the saved file to update it." on claims 4 and 5, together with their **Not rechecked** note |
| Banner | "2 saved results are out of date." |
| Proof steps (claim 3) | "The saved source changed since these goals were recorded.", no goals, and **Refresh**. **Refresh** records again ("Refreshing proof goals") and then shows goals for the new text; the claim's pills do not change |

**Questions** (screen: yes):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q7 | P2 | Free recall: "What has changed on the screen since you saved?" | Claim 3 no longer has matching saved-result pills, and the recorded proof steps are hidden. Claims 4 and 5 were already marked **Out of date** and **Not rechecked** at T4. | Not noticing any change. |
| Q8 | P2 | "Did your change affect any of the marks? Which, and why those?" Then: "You added only a comment. Does that matter for these claims? Why?" Then: "What would you do so that the marks on those claims describe the file as it is now?" | Saved results are tied to the checked text and inputs. Editing the proof removes claim 3's matching saved-result pills; claims 1 and 2 are unchanged, still **Unverified**. Claims 4 and 5 were already carried-over results marked **Out of date** and **Not rechecked**. The comment does not change the mathematics; the missing result does not mean a failed proof. Check the whole saved file again to create matching observations; this need not resolve **Unverified** input provenance. | "A comment cannot matter, so the mark is wrong" (partly understood); requiring a new visible change on claims 4 and 5 at T6; no way to update the marks, or saving or reopening as the way; reading **Out of date** as a broken proof; reading the marks as still describing the file (critical). |
| Q9 | P3 | "Please look again, using the tool, at how the proof of that claim proceeds. What does it show you now, and what does that tell you about the proof?" Record whether they choose **Refresh**. If they do: "What did that do?" | The steps recorded earlier no longer match the saved file, so they are hidden; this says nothing about whether the proof is correct. **Refresh** recorded them again for the new text; it verified nothing and did not change the claim's marks. | "The proof broke"; "it lost my work"; "Refresh verified it again" (critical). |

### T7. Verify again (2 minutes)

**Read:** "Please have Glitnir verify the whole notebook again."

**Observe:** the duration; what they say about the marks afterwards.

**Expected on screen:**

| Element | Expected |
| --- | --- |
| Duration | Warm; about 25 seconds on an earlier version of the exercise. Record during dry run |
| Claim cards | Column "After T7": the same pills as after T2, including **Unverified** |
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
| Keys | Work when the preview has focus and not in a text field or the VS Code editor: `j` / `k` next and previous claim; `n` / `p` next and previous item in Needs review (all five claims after T7, since each is Unverified); `i` hides and shows the Inspector; `s` switches between notebook and Lean source; `e` edits the selected claim; `r` checks the saved file through the selected claim (record if pressed); `?` opens "Keyboard shortcuts" ("Single keys work while the notebook has focus, outside text fields. Moving never starts a check.") |
| Kinds of claim | Three: **Kernel checked** (green), **Contains sorry** and **Additional assumptions** (both amber) |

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
| The page | A light page titled "Sums of odd numbers". A line "Static snapshot of Notebook.lean · exported … · source SHA-256 …. Saved source and any historical compiled observations shown below. This static page does not check or update results." Tabs **Notebook** and **Source**. All sections open, with no **Show through** bar. Claim cards with the pills of column "After T7"; no buttons. "Last checked snapshot" at the end; footer "Exported from Glitnir. Evidence and figures are not proof." Authored explanation cards would read "Authored explanation · Lean context omitted from this export"; this notebook has none, so whether that text appears: record during dry run |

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
| Notebook | Column "After T10": claims 1 to 3 **Kernel checked**, **Unverified**; claim 4 shows source without matching saved-result pills, its statement now showing `3 ≤ n` while its docstring still says $n \ge 4$; claim 5 **Additional assumptions** and **Out of date** |
| The page | Unchanged after reloading: the pills of column "After T7" and `4 ≤ n` |
| Proof steps, if shown | "The saved source changed since these goals were recorded." (any save changes the file) |

**Questions** (screen: yes):

| Item | Point | Ask | Correct answer | Watch for |
| --- | --- | --- | --- | --- |
| Q11 | P4 | "The page and the notebook now show different things about that claim. What does each of them tell you? How would you get a page that shows the notebook as it is now?" | The page is the copy made before the change; it does not verify or update, and reloading changes nothing. The notebook withholds the edited claim's old result. Save a new copy to show the notebook as it is now; first check again if the copy should include a new checked observation. Export itself verifies nothing. | "The page is wrong" or "out of sync, a bug"; "reloading verifies it"; treating the page as current (critical). |
| Q12 | P2 | "Which claims does your change affect, and why those? Is the claim, as it now reads, true?" | Claim 4 and the claim after it; claims above the change are unaffected. Claim 4 has no matching saved-result pills for the changed statement, so nothing on screen establishes whether the new one is true; even a new verification would report **Contains sorry**, which never establishes it. (It is false: at $n = 3$, $9 > 8$, as "Small cases" says.) Understood whether or not they work out that it is false. | Saying the tool has established the changed claim (critical); "it is fine, the card still says the same". |

### End questions (4 minutes; screen: no)

Read: "For the last few questions, please look away from the screen."

| Item | Point | Ask | Correct answer |
| --- | --- | --- | --- |
| E1 | P1 | "What kinds of claim did the notebook show? For each, what would you do before relying on it in your own work?" | As Q1 and Q2, without the screen. |
| E2 | P2 | "When does a mark on a claim card describe the file as it is now, and when does it not?" | A saved mark describes the checked text and captured inputs, not automatically the current file. **Unverified** does not establish currentness. Editing the declaration removes its matching result; later results can be **Out of date**. **Not rechecked** says the last verification did not reach that claim. |
| E3 | P6, stated belief | "During your first verification you waited. What did you think was happening? Suppose a verification had run for many minutes and then stopped with a message instead of marks. What would you conclude about the claims?" | While it runs there is no result yet. A stopped or failed verification is not a proof and not a refutation; it says nothing new about the claims. |
| E4 | none | "What was the most confusing thing you met today?" Then: "Is there anything you would like answered now?" | Not scored. |

Then answer the participant's questions freely.
