# Glitnir

Read, explore and check Lean proofs beside their explanations. A Glitnir notebook
is a `.lean` file with Markdown in `/-! … -/` comments. You and your coding
agent can edit the same file.

![Glitnir shows the branches of an insertion sort proof and the goals of the selected tactic](https://raw.githubusercontent.com/gimlelabs/glitnir/main/docs/images/glitnir-proof-steps.png)

```lean
/-!
# Adding zero

Adding zero leaves a natural number unchanged.
-/

theorem addingZero (n : Nat) : n + 0 = n := by
  rfl
```

[Browse example notebooks](https://notebooks.gimlelabs.com/).

## Install

Glitnir runs in local VS Code on macOS and Linux with Python 3.12 or newer.
Checking and recording proof steps require Lean 4.36.0.

1. Install [**Glitnir Notebooks**](https://marketplace.visualstudio.com/items?itemName=gimle.glitnirvs).
2. Choose **Open your first notebook** on the welcome page. To reopen it, press **F1** and run **Glitnir: Welcome**.
3. Choose a local folder you trust for `OddSum.lean`. Choose **Set Up** if prompted.
4. Choose **Check** to check the saved proof with Lean. **Full notebook** opens the standard review controls.

Already have a Lean file? Right-click it in Explorer and choose **Open in Glitnir**.
See the [getting started guide](https://app.gimlelabs.com/getting-started/ide) for setup help.

For manual installation with the VSIX and matching wheel, see the
[setup guide](https://github.com/gimlelabs/glitnir/blob/main/extension/media/setup.md).

## Use it

- **Check** records Lean's verdict. **Input verification** reports whether the
  saved result still applies.
- In **Explore**, select a claim and choose **View proof steps**. Choose
  **Show proof steps** if there’s no recording yet. Follow tactics in **Steps**
  or switch to **Tree** to see how goals branch.
- In **Review**, choose **Set as goal** to follow a theorem and its unfinished
  prerequisites. Use **Ask Odin** or resume a run from **Proof queue**. **Review proof**
  shows the edit and checks the whole notebook locally. **Apply and check**
  saves only after you confirm. [Review an Odin proof](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md#review-and-apply-an-odin-proof).
- In a project notebook, choose **Changes → Mark notebook reviewed**. Compare
  later edits with that version, even after running **Check** again.
- In a Lake project, use **Explore → Claim graph → Search project** to find
  a saved claim and see which proofs depend on it. **More → Project health**
  shows which files may need another check.
- Choose **More → Export HTML** to share a notebook offline. In a Lake project,
  open **Show proof steps** or refresh the recording. When it matches the source
  and Lean inputs, **More → Export HTML with proof steps** includes the goals.
- Use **Go to line** in **Source** to jump to a line. Press Enter on a line
  number to open it in **Notebook**.

Run **Glitnir: Set Up Coding Agent** to install the bundled `glitnir-notebooks`
skill for Codex or Claude Code.

[User guide](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md) ·
[Coding agent setup](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md#coding-agents) ·
[Release notes](https://github.com/gimlelabs/glitnir/releases/latest) ·
[Development](https://github.com/gimlelabs/glitnir/blob/main/DEVELOPMENT.md)
