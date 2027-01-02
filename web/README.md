# Local browser reader

Open a saved Lean notebook in a browser using the same renderer as VS Code. Only the build machine needs the Glitnir wheel. The reader needs no server, account or Lean installation.

From the repository root with the matching backend installed as described in [Development](../DEVELOPMENT.md), run

```sh
.venv/bin/python -m unittest discover -s web
.venv/bin/python web/reader.py web/examples/interval/Interval.lean /tmp/glitnir-interval
```

Open `/tmp/glitnir-interval/index.html` in Chromium. Choose a new output directory for each build. Keep the directory together. It contains the complete notebook, including source, saved results and any matching recorded goals. Use trusted local files and review the contents before sharing.

## Compare with VS Code

1. Open a copy of [Interval.lean](examples/interval/Interval.lean) and its sibling files in Glitnir. For a fresh desktop check, prepare the pinned Mathlib project with `lake exe cache get`, run **Check** and use **Show proof steps** or **Refresh** under **Explore → Derivation**. Rebuild the reader from that copy.
2. In both windows, select **Explore → Claim graph**, choose `no_maximum` and follow **Uses → midpoint_step**. The arrow points from the supporting lemma to the final theorem.
3. In **Derivation**, select `midpoint_step` and open its steps. Compare the six tactics, four branch headings and the before and after goals. Switch to **Tree** to see how membership splits into two bounds. Follow the first tactic’s line link to line 24.
4. Edit a copy of the source and build again without refreshing. The browser should report that no matching steps are saved. It must never offer to run a check.

## Share a private revision

With an enabled Gimle server, open the rendered notebook in VS Code. Run **Glitnir: Share Notebook to Gimle…** from the Command Palette, sign in if prompted and select an existing project. Confirm the file and account. This sends a snapshot of the complete saved source, prose, results and any matching recorded goals. Save all Lean edits first. Snapshots are limited to 4 MiB.

Choose **Open in browser** or find the file under **Recent notebook revisions** in the project. Sign in with the same account. Copying a link gives nobody else access. A revision identifies the exact uploaded bytes, including recorded goals. Sharing the same bytes again gives the same link. A later share leaves the old one intact.

To prepare a trusted server shell without a notebook, run `.venv/bin/python web/reader.py --shell /tmp/glitnir-shell`. The API operator sets `GIMLE_GLITNIR_READER` to that directory. The offline build above still works independently.

## Share a claim link

Choose **Claim link** in Notebook to share the statement. To share the proof, select **Explore → Claim graph → Overview**, open a claim and choose **Proof link**. Copy the address and open it in a browser or paste it into **Glitnir: Open Shared Claim…** in a trusted VS Code window. If you have no saved sign-in, start from an open Glitnir preview. The recipient needs access to that revision.

Choose a tactic under **Recorded steps** to see how its goals changed. **Open Derivation** shows the full recording. In the browser, **Back to proof** returns from a discussion and **Continue reading** reopens the most recent proof or claim. Both return to the same revision.

Both readers open a read-only copy of the exact snapshot. The final part of the link identifies the claim within that snapshot. If the file matched its committed bytes, the snapshot also contains the full Git commit and repository-relative path shown at confirmation. The reader shows the short commit in its header. Hover for the full ID. The commit describes the shared file, not the state of the entire project or a fresh verification.

The reader can display recorded goals and source lines. It cannot run Lean, start an edit or fetch images from the author's disk. Missing recordings and images have explanatory placeholders. Revocation prevents future downloads. Anyone who has already received a copy can still read it.

## Discuss a claim

In Projects, choose **Manage access** on the revision and enter the collaborator’s GitHub username. If they use Google sign-in only, choose **Share by Gimle account ID instead** and ask them to copy their ID from Projects. **Grant read access** lets them read the notebook and discussions. **Grant view and comment access** lets them reply from **Shared with me**.

Select a claim in the browser or the local VS Code preview that shared the revision and choose **Discuss claim** in the inspector. Click a comment count on the notebook or claim graph to open an existing thread. Blue badges show your unread count. Visible pages check for updates every five seconds. **Refresh** checks immediately. The browser opens a separate authenticated page. **Back to notebook** returns to the claim. All current and future readers of the revision can see comments.

Anyone with comment access can **Resolve discussion** or **Reopen discussion**. A new reply reopens a resolved thread. Resolution never changes proof status.

VS Code uses the latest share for the signed-in account and file. Save and share again after editing. Offline exports contain no discussions.

## Project discussions

In VS Code, run **Glitnir: Project Discussions…** and choose a project. If you need to sign in, start from a trusted notebook preview. In Gimle, open **Projects → Project discussions** on your project or beside a notebook under **Shared with me**.

Each row opens the conversation on that exact revision. **Unread** counts threads with new messages, including resolved threads. Reading a list preview leaves the messages unread. **Open** and **Resolved** show the current discussion status. The lists refresh every five seconds while visible. A shared project shows only revisions you can read.

Use **@ Mention** to tag the owner or a reader with comment access. Choose an assignee and **Save assignment** to request a review. **Mentions** and **Assigned to me** in Project discussions show your follow-ups. These are in-app lists. They do not send email or grant access.

When you share a new revision from the same signed-in VS Code preview to the same project, the confirmation identifies the previous revision. A discussion follows a uniquely named claim if both revisions have current checked results with matching printed and canonical Lean statements. A different proof or position is fine. Older results without a canonical fingerprint need a new check before they can be matched.

Earlier comments keep their original access rules. You need access to both revisions to read them. New replies are visible to readers of the new revision only. Assignments and access grants stay on their original revision. Matching a discussion does not verify a proof.

## What this proves

The two hosts share the notebook, source, graph, inspector and derivation code. The browser adapter serves two in-memory reads, for the notebook and its recording. It rejects writes. The source hash identifies the file only. It cannot certify the project or its dependencies. The browser shows historical results even when all four statements passed the last desktop check.

This first comparison covers a single file with no external assets. Project links, custom providers, Odin requests and independent verification remain outside this prototype. The read-only bridge declares which actions and recordings the renderer can use in each reader.

One desktop parser limitation surfaced during the comparison. Replacing `le_of_lt hx.2` with `hx.2.le` in the boundedness proof also passes Lean, but Glitnir 2.1 stops recognising later command boundaries. That can mark the last three results out of date or cause a subsequent prose block to display as raw source. The example uses the first spelling. The parser needs its own regression test before changing freshness behaviour.

## Prepare a portable project

In the shared workspace, choose **Export revision** and save the replay bundle.
With the Glitnir backend installed, run the following from the repository root.
Use a trusted local folder, an existing parent and a fresh destination name.

```sh
.venv/bin/python web/publish_project.py "$HOME/Downloads/revision.json" "$HOME/glitnir-preview"
```

Open `glitnir-preview/index.html` in Chromium. Each notebook uses the same
offline reader. The download links provide the exact Lean sources and Lake
configuration in `project.zip`, plus the original `revision.json`.

### Replay without an account

Use a trusted Glitnir checkout, its matching backend and Lean 4.36. After
reviewing the project, run this from the repository root.

```sh
.venv/bin/python web/replay_project.py "$HOME/glitnir-preview/revision.json"
```

The command uses the Lean sources embedded in the bundle. It builds the
modules in dependency order and runs kernel replay in the local sandbox.
It checks each recorded statement, name and line range, then prints the
revision digest, counts and axioms. Compare the digest with one obtained
separately from the author. A successful replay applies to this revision
alone. It does not authenticate the author, the recorded worker, an earlier
revision or the accompanying web pages.

Only self-contained default Lake TOML libraries with recorded statements
in every module are supported. Creating or opening the preview runs no
Lean. The included evidence is historical.

**Keep this directory private until reviewed.** It contains the entire
revision, including comments, project configuration and any worker or project
identifiers in receipts. Review the bundle as well as the visible pages.
Anyone with a copy can redistribute it even if access to Gimle is revoked.
The command creates local files only. If approved for sharing, distribute
the complete folder together.
