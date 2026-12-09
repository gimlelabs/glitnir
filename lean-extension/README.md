# Glitnir Lean extension pilot

This optional Lean 4.36.0 package adds one tactic form:

```lean
import Glitnir

theorem implication_example (P Q : Prop) (p : P) (h : P → Q) : Q := by
  explain "derive-q" "Apply the implication to obtain Q." =>
    have q : Q := h p
  exact q
```

`explain ID MARKDOWN =>` runs its body as an ordinary tactic sequence whenever
the surrounding tactic invokes it. The first string is a stable ID within the
theorem. The second is authored
Markdown. The syntax emits trace metadata; it does not check, save, or certify
the theorem. The Glitnir backend's independent project check remains the only
source of a proof status.

For this pilot, put the package inside a Lake project's root (for example in a
`glitnir_extension/` subdirectory) and add a local dependency:

```toml
[[require]]
name = "glitnir_extension"
path = "glitnir_extension"
```

Then run `lake build` and import `Glitnir` in the annotated module. The
checked-in [`Examples/Counter.lean`](Examples/Counter.lean) adapts an existing
notebook proof: its two explanations make the recurrence fact and the use of
the induction hypothesis visible in Glitnir's reading view.

For a Lean 4.36.0 project, you can also pin the package to this commit in
the public Glitnir repository:

```toml
[[require]]
name = "glitnir_extension"
git = "https://github.com/gimlelabs/glitnir.git"
rev = "05d464e51c97defa7b432970efd54a4f515898dd"
subDir = "lean-extension"
```

The archived 0.2.0 tag targets Lean 4.35.0. Glitnir 1.0 can read those
notebooks. Checking requires a project on Lean 4.36.0. An earlier pilot revision
was fetched and built from the public URL:

```toml
[[require]]
name = "glitnir_extension"
git = "https://github.com/arnovich/glitnir.git"
rev = "8104b60a21ae1fcd7a238a6b5dd9712d09fc37a8"
subDir = "lean-extension"
```

Set the project's `lean-toolchain` to `leanprover/lean4:v4.35.0`, import
`Glitnir`, and run `lake build`. A fresh consumer fetched this commit from the
public URL and built an annotated theorem. The pilot commit predates saved
observations and the machine report; the 0.2.0 tag includes both. The checked-in
[`Examples/Dissipative.lean`](Examples/Dissipative.lean) adapts an existing
Mathlib notebook: it explains the derivative calculation and where the final
theorem uses its sign. It requires Mathlib in the consumer project.

The preview shows unambiguous authored prose from saved source immediately.
An explicit proof-step recording can add the exact Lean goal context and, in
the one-goal case, one newly introduced named local proposition. These are
observations, not proof results. For a Lake project, recording reads a frozen
source, toolchain, and dependency snapshot and returns its environment digest
separately from the saved-source digest. That describes the captured inputs;
each preview trace read starts a cancellable background comparison of the
saved source and Lake inputs. The preview polls for a result before showing
goals as matched to a sampled snapshot. A changed input hides those goals;
an unavailable comparison leaves them explicitly historical. Loose-file
observations are always historical because their dependencies are not frozen.
The recorder identity names the Glitnir version, payload contract, Lean
toolchain, and the exact helper bytes used. Rechecking a large project can take
minutes and uses a separate shared slot without holding a Lean run's slot. Its
input work has a bounded deadline; cleanup can take longer. A
match describes the sampled inputs and does not guarantee they remain unchanged.
The latest ready or partial recording is also saved atomically beside the notebook
as `<Notebook>.glitnir-observations.json`, a separate versioned file capped at
16 MiB. It keeps the source, environment and recorder digests, along with
recorded tactic snippets, goals and diagnostics. Those may contain source text
or local paths; review the sidecar before committing or sharing it. New sidecars
are private to your account by default. Reopening a preview validates its
goals against the saved source before comparing inputs. A stale source or
environment hides old goals while authored Markdown stays readable. A write
failure is shown in the Inspector. Saved goals are shown as recorded, not as a
new proof check.

Nested annotations keep separate authored cards and nested proof-step links.
When one annotation runs in multiple branches, its prose remains one card; the
reader opens **Proof steps** to inspect each recorded execution instead of
selecting one branch's goals for the card. Use distinct IDs for separate
annotations in a claim: duplicate IDs in one claim are ambiguous, so their
prose remains in Source rather than being projected into reading cards. An
unavailable recording leaves the authored prose readable.

Static exports keep authored prose and source links but omit local propositions
and goals, labeling the Lean context as omitted. They do not bundle the
observation sidecar. Linked notebooks likewise show authored prose without
borrowing the referring notebook's observation; open a linked notebook in its
own preview to compare its saved observation. The pinned Git route is verified
for this pilot; durable release tagging and a general compatibility policy
remain later gates.

For a machine-readable report of the latest saved observation, run
`python -m glitnir.notebook observation FILE.lean`. The command validates the
saved source and samples current inputs without starting a proof run. Stale
observations have no goals in the report; unverified inputs can carry
source-validated goals labeled historical. Input comparison can write Glitnir
scratch or artifact-cache files but leaves notebook and project files intact.
See the [guide](../docs/guide.md#inspecting-a-proof)
for the JSON contract and privacy boundary.
