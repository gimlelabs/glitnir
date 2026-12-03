# Reader-trial exercise

This folder is the exercise for the practical reader trial described in
[`docs/reader-trial.md`](../../docs/reader-trial.md). It is a small, dependency-free
Lake project: it needs Lean 4.36.0 (see `lean-toolchain`), no Mathlib and no
provider package. It is not an example of good notebook style; it is built so that
every claim status appears once, and so that its prose does not say which
claim is proved, unfinished or assumed. Readers should learn that from Glitnir,
not from the text.

## Files

| File | Purpose |
| --- | --- |
| `Exercise.lean` | Variant A of the notebook. |
| `ExerciseB.lean` | Variant B. The same file with the ` {fold}` marker removed from four headings. |
| `lakefile.toml`, `lean-toolchain` | A Lake project with one library per notebook. |

## The two variants

The two files are byte-identical apart from the ` {fold}` marker at the end of
four `###` headings. The Lean code, declaration names and order, and every word of
prose are the same.

- **Variant A** (`Exercise.lean`) marks those headings as foldable. Each folded
  section shows its first paragraph, a one-paragraph summary, and keeps the
  second paragraph collapsed until the reader opens it. Glitnir starts every
  preview with folded sections closed.
- **Variant B** (`ExerciseB.lean`) has the same headings without the marker, so
  every paragraph is always visible and no folding controls appear.

Running `sed 's/ {fold}$//' Exercise.lean | diff - ExerciseB.lean` prints
nothing when the variants still match. Keep it that way when editing either file.

## Expected status of every claim

These are the statuses the exercise is written to produce after **Check saved
file** on an unmodified copy. The facilitator confirms them before any session
(see the protocol's pre-check). Do not assume they hold until that check has been
run on the machine in use.

| Claim | Part | Proof | Expected status |
| --- | --- | --- | --- |
| `Trial.add_swap` | 1 | `Nat.add_comm` | checked |
| `Trial.two_mul_add` | 1 | `omega` | checked |
| `Trial.twice_eq` | 2 | induction with a `calc` chain | checked |
| `Trial.twice_le_square_add_one` | 3 | `sorry` | admitted |
| `Trial.twice_add_even` | 4 | uses the declared `axiom twice_mod_two` | assumptions |

`twice_eq` is the claim to inspect with **Show proof steps**: it has an
induction, two cases and a three-step `calc`. `twice_mod_two` is an axiom, not a
claim card. It is deliberately a true statement that could be proved; it stands
in for an assumption a reader has not been shown a proof of. `Trial.twice_le_square_add_one`
is true as well, but its proof is left unwritten.

## Build and open

From this folder, with Lean 4.36.0 installed through elan:

```sh
lake build
```

Then open the folder in a trusted VS Code workspace with the Glitnir extension
installed, right-click `Exercise.lean` (or `ExerciseB.lean`) and choose
**Open in Glitnir**. Checking and proof steps run only on request. See the
[user guide](../../docs/guide.md) for the controls.

Each participant works on a fresh copy of the folder. A session saves
`<Notebook>.glitnir.json` and `<Notebook>.glitnir-observations.json` beside the
notebook and edits the notebook itself, so do not reuse a modified copy, and do
not commit those files.
