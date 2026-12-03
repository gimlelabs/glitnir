# Optional notebook features

Inspect a working example using the same project and runtime before adding one
of these features. Preserve existing directives.

## Images and links

Put local images under `assets/` beside the notebook and refer to them from prose
as `![caption](assets/figure.png)`, on a line of its own. Only PNG, JPEG, GIF,
WebP and SVG files of at most 10 MB inside `assets/` are shown; check that the
preview shows each image rather than a missing, invalid or changed note. Images
illustrate and never change a check, so do not rely on a figure to carry an
argument.
`[Another notebook](Another.lean)` is a prose link for navigation, not a Lean
import. To use another notebook's results, `import` it as an ordinary Lean module
of the same Lake project and build it first.

## Views

A standalone Lean comment line `-- @view KIND TARGET` requests a view from an
installed provider package. The target must exist in the preceding Lean context
and have a type the provider supports. A view is a picture of an object; it
never establishes a claim. Read that provider's documentation for its view
kinds, supported targets and required Lean modules.

## Evidence

A standalone `-- @evidence VERB TARGET (options)` line asks a provider to compute
an observation. Nothing runs when the preview opens. The user presses **Run**;
Lean executes in the sandbox and the provider computes from its output. Glitnir
saves the result beside the notebook in `<Notebook>.glitnir.json` and marks it
out of date when the preceding source or environment changes. Never hand-edit
that file. Evidence does not change any claim's proof status. Consult the
provider's documentation for verbs, options and dependencies.

## Decisions

A standalone `-- @decide NAME : GOAL` line, with continuation lines beginning
`--  `, asks a provider to propose a Lean proof or refutation. **Run** asks the
provider, then Glitnir checks the proposed block with the project's Lean kernel.
Only a checked candidate can be **Accepted** into the saved source. A failed or
unknown proposal proves nothing. The provider's documentation defines its goal
syntax and required imports. After acceptance, run the project's Lean validation
and **Check saved file**. Leave existing directives and saved results untouched
unless the user asks for a change.
