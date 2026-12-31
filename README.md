# Glitnir Notebooks

Read the explanation beside a Lean proof, follow each step and check it locally
in VS Code. A notebook is a single `.lean` file you can edit with your coding agent.

![Glitnir shows the branches of an insertion sort proof and the goals of the selected tactic](https://raw.githubusercontent.com/gimlelabs/glitnir/main/docs/images/glitnir-proof-steps.png)

## Try Glitnir

1. [Install Glitnir Notebooks](https://marketplace.visualstudio.com/items?itemName=gimle.glitnirvs) in local VS Code on macOS or Linux. You’ll need Python 3.12 or newer.
2. Choose **Try Glitnir** on the welcome screen. If you’ve closed it, press **F1** and run **Glitnir: Welcome**.
3. Choose **Set Up** if prompted. If you need uv, choose **Install uv** or install it yourself and choose **Retry**.
4. Read why two odd numbers add up to an even number. To verify the proof, choose **Check**. You’ll need Lean 4.36.0 and, on Linux, [a working sandbox](https://github.com/gimlelabs/glitnir/blob/main/extension/media/setup.md#requirements).

[Setup help](https://app.gimlelabs.com/getting-started/ide) · [Manual installation](https://github.com/gimlelabs/glitnir/blob/main/extension/media/setup.md)

## Work on a proof

Choose **Create a notebook** to start with two short proofs about theatre seats,
or **Open a notebook** to use an existing Lean file.

- **Explore** shows which claims depend on each other. Follow a proof in **Steps** or see its branches in **Tree**.
- **Review** highlights changes and flags proofs that depend on `sorry`. Protect a theorem before an edit or [review a proof proposed by Odin](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md#review-and-apply-an-odin-proof).
- **More → Export HTML** saves an offline copy you can share.

## Review together

On a Gimle server with sharing enabled, run **Glitnir: Share Notebook to Gimle…**.
A collaborator can [open a claim](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md#share-a-notebook)
in VS Code or discuss it in a browser without installing Lean.

For a whole Lake project, [share a revision](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md#work-on-a-shared-revision)
to compare edits, discuss claims and request an independent check before accepting a proof.

## Work with Odin

Glitnir recognises your existing Gimle login. Otherwise choose **Sign in with Gimle**
beside **Lean jobs**. Open **Review → Open Odin** to see your recent runs across devices.
Your account menu shows whether a verification worker is connected.

Active runs refresh while you read Review. When a proof is ready, inspect it and
check it locally before applying it. [Set up a worker](https://app.gimlelabs.com/account/setup/verify).

[Example notebooks](https://notebooks.gimlelabs.com/) ·
[User guide](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md) ·
[Coding agent setup](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md#coding-agents) ·
[Release notes](https://github.com/gimlelabs/glitnir/releases/latest) ·
[Development](https://github.com/gimlelabs/glitnir/blob/main/DEVELOPMENT.md)
