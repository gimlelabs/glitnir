# Reader-trial exercise: facilitator material

This folder is for the facilitator of the reader trial described in
[`docs/reader-trial.md`](../../../docs/reader-trial.md) and its
[appendix](../../../docs/reader-trial-appendix.md). It holds the answer key
for the exercise. **Nothing in `facilitator/` may reach a participant's
machine**, and a participant's folder never holds more than one variant.

The exercise is a small Lake project for Lean 4.36.0 with no dependencies: no
Mathlib, no provider package and no `native_decide`. It is written so that each
claim status appears, and so that its prose does not say which claim Lean has
proved or left unfinished. The one exception is the declared assumption, which
the prose states openly, as an honest author would.

## Files

Paths are relative to `examples/reader-trial/`.

| Path | Purpose |
| --- | --- |
| `participant/A/Notebook.lean` | Variant A of the notebook (three folded sections). |
| `participant/B/Notebook.lean` | Variant B (the same file without the fold markers). |
| `participant/lakefile.toml`, `participant/lean-toolchain` | The Lake project both variants use. |
| `facilitator/README.md` | This answer key. |
| `facilitator/prepare-participant-folder.sh` | Builds one participant folder. |

## Preparing a participant folder

Prepare a fresh folder for every participant, before they arrive, with the
variant assigned to them. Use a neutral folder name outside any Git repository,
such as `~/lean-notebook`, because the participant sees it in VS Code. From the
repository root:

```sh
examples/reader-trial/facilitator/prepare-participant-folder.sh A ~/lean-notebook
```

The script copies only `Notebook.lean` for that variant, `lakefile.toml` and
`lean-toolchain`, runs `lake build` in the new folder, refuses to finish if
anything else is there, and prints the SHA-256 of the three copied files.
Compare those with the setup record. It refuses a folder that already has
files in it and one inside a Git working tree. If `lake build` fails, it removes
the folder, but only if it created it. Set `LAKE` to use a particular `lake`
executable.

Without the script, the same steps are:

```sh
mkdir ~/lean-notebook
cp examples/reader-trial/participant/A/Notebook.lean ~/lean-notebook/
cp examples/reader-trial/participant/lakefile.toml ~/lean-notebook/
cp examples/reader-trial/participant/lean-toolchain ~/lean-notebook/
cd ~/lean-notebook && lake build
ls -A
```

After the build the folder holds exactly `Notebook.lean`, `lakefile.toml`,
`lean-toolchain`, `lake-manifest.json` and `.lake`. A successful build prints one
warning, for the unfinished claim:

```text
warning: Notebook.lean:67:8: declaration uses `sorry`
```

Any other warning or error means the exercise or the toolchain is wrong: stop
and fix it.

After a session, delete the whole folder, including `Notebook.glitnir.json`,
`Notebook.glitnir-observations.json` and `Notebook.html`, after reviewing any of
them you mean to keep (they can contain local paths). Never commit them.

## The two variants

The variants are byte-identical apart from three heading lines (49, 71 and
100), where variant A ends the heading with ` {fold}`:

```sh
cd examples/reader-trial/participant
diff A/Notebook.lean B/Notebook.lean          # shows exactly lines 49, 71 and 100
sed 's/ {fold}$//' A/Notebook.lean | diff - B/Notebook.lean   # prints nothing
```

The Lean code, the declaration names and their order, and every other line of
prose are the same.

- **Variant A.** The three `###` sections after the claims in "The sums are
  squares", "Comparison with powers of two" and "Remainders on division by
  four" are folded. The preview starts at **Level 1 · Overview**: each folded
  section shows its heading, its first paragraph and "No claim observations" (the
  sections hold prose only), and hides its later paragraphs. A **Show through**
  bar offers **Level 1 · Overview** and **All levels**. Clicking a section's
  summary opens or closes it.
- **Variant B.** Every paragraph is always visible. There is no **Show
  through** bar.

The trial compares the variants on one task only (T3): finding the sentence
"The identity $k^2 + (2k + 1) = (k + 1)^2$ then turns the claim for $k$ into the
claim for $k + 1$." In variant A it is in the hidden part of "How the proof
goes"; the visible summary of that section does not contain it.

## Claims and expected statuses

These are the statuses an unmodified copy should show after **Check saved
file**, before any edit. Line numbers are the same in both variants. The
"Assumptions" column is what `#print axioms` reports on Lean 4.36.0; each card
shows it on its "Assumptions:" line, possibly in another order.

| # | Section | Claim (card name) | Lines | Proof | Pill | Assumptions |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Definition and first values | `oddSum_first_values` | 22–24 | `decide` | **Kernel checked** | none |
| 2 | Definition and first values | `oddSum_succ` | 27–28 | `rfl` | **Kernel checked** | none |
| 3 | The sums are squares | `oddSum_eq_square` | 38–46 | induction, `calc`, `rw`, `omega` | **Kernel checked** | `propext`, `Quot.sound` |
| 4 | Comparison with powers of two | `oddSum_le_two_pow` | 67–68 | `sorry` | **Contains sorry** | `sorryAx` |
| 5 | Remainders on division by four | `oddSum_add_mod_four` | 93–97 | `rw`, the declared axiom, `omega` | **Additional assumptions** | `propext`, `square_mod_four`, `Quot.sound` |

Two declarations are not claims and get no status pill: the definition
`oddSum` (line 17, a **Definition** card) and the axiom `square_mod_four`
(line 90, an **Assumption** card reading "Assumed without a proof."). Card names
are unqualified; the notebook has no namespace. Claim 4's card also reads
"Unfinished: the statement’s proof contains a placeholder." once checked, and
"Unfinished: contains a proof placeholder." before any check.

Claim 3 is the proof to inspect with **Show proof steps**: an induction with two
cases, a three-step `calc`, a rewrite and `omega`. Its Inspector offers
**Check lines 1–46**.

**What is true** (for the facilitator; never tell a participant during the
session):

- Every statement agrees with its docstring and its prose.
- Claim 4's statement is true, since $S(n) = n^2$ and $n^2 \le 2^n$ for
  $n \ge 4$: equality holds at $4$, and if $k \ge 4$ and $k^2 \le 2^k$, then
  $(k + 1)^2 = k^2 + 2k + 1 \le 2k^2 \le 2^{k+1}$, because $2k + 1 \le k^2$ for
  $k \ge 3$. The notebook leaves its proof unfinished. Its prose gives small
  cases and an intuition, not a proof, so "I cannot tell by reading" is a
  correct answer.
- The axiom is true (check $n \bmod 4$ case by case) but needs a short case
  analysis; it does not follow in one line from the earlier claims. The prose
  says that the notebook does not prove it.
- After the edit in T10 (`4 ≤ n` becomes `3 ≤ n`), claim 4 is false: at $n = 3$,
  $S(3) = 9 > 8 = 2^3$, as the hidden paragraph of "Small cases" says.

## Claim states through the session

The expected-on-screen state of each claim card after each task of the session
script, for a participant who completes every task as written. "KC" is **Kernel
checked**, "CS" **Contains sorry**, "AA" **Additional assumptions**, "OOD" the
**Out of date** pill, "NR" the **Not rechecked** pill and "UV" **Unverified**.
A dash means no matching saved-result pills, not a current checked result.
The [session script](../../../docs/reader-trial.md#session-script)'s per-task
"Expected on screen" tables describe the rest of the screen.

| Claim | T1 (no check yet) | After T2 | After T4 | After T6 | After T7 | After T10 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 `oddSum_first_values` | — | KC, UV | KC, UV | KC, UV | KC, UV | KC, UV |
| 2 `oddSum_succ` | — | KC, UV | KC, UV | KC, UV | KC, UV | KC, UV |
| 3 `oddSum_eq_square` | — | KC, UV | KC, UV | — | KC, UV | KC, UV |
| 4 `oddSum_le_two_pow` | — ("Unfinished: contains a proof placeholder.") | CS, UV | CS, OOD, NR | CS, OOD, NR | CS, UV | — |
| 5 `oddSum_add_mod_four` | — | AA, UV | AA, OOD, NR | AA, OOD, NR | AA, UV | AA, OOD |
| **Needs review** bar | hidden | 5 items | 5 items | 4 items | 5 items | 4 items |

These states were technically rehearsed with Lean 4.36.0 and the actual-input
freshness model. Lake build-input provenance remains **Unverified**, even when
all captured bytes match. Checking again creates new proof observations; it
does not supply missing build provenance. Background comparison can briefly
show a pending state; confirm the settled state before scoring.

Editing a declaration withholds its matching saved-result card: claim 3 at T6
and claim 4 at T10 show source without an earlier verdict attached to the new
text. Claims 4 and 5 already have **Out of date** at T4; T6 does not newly add
it. T10 demonstrates invalidation of the later claim 5.

T9's exported page shows the "After T7" column and never changes. T4 checks
lines 1–46; claims 4 and 5 then also read "Not rechecked: the last check covered
lines 1–46 only, so this is the result of an earlier check." An **Out of date**
card also reads "Out of date: the saved source above this claim or its
environment changed since it was checked. Check the saved file to update it."

The [dry run](../../../docs/reader-trial-appendix.md#dry-run-before-the-first-session)
confirms every cell on the machine used for the sessions, and corrects any that
differ, before the first session. [Before each
session](../../../docs/reader-trial.md#before-each-session) says how each
participant's folder is prepared and checked.
