# Glitnir backend

The Python backend for [Glitnir](https://github.com/gimlelabs/glitnir), a notebook
format and VS Code extension for Lean. It renders notebooks and runs Lean checks
for the extension. The package is `glitnir`, imported as `glitnir`.
Its packages are layered from `glitnir.providers` and `glitnir.lean` up to
`glitnir.service`; see DEVELOPMENT.md.

Local Lean checking works with the core wheel alone. Optional remote execution
providers register through `glitnir.execution` and are selected explicitly with
`GLITNIR_EXECUTION_BACKEND`. A selected provider supplies the remote checker and
the complete fingerprint identity of that checker and its context. Its results
can determine proof status, so install only providers and remote workers you
trust to check Lean code.

Install it through the extension's **Glitnir: Set Up Environment** command, into a
dedicated environment. The core wheel has no runtime dependencies. Views come
from optional provider packages found through the `glitnir.providers` entry
point; the privately distributed `glitnir-forseti` package draws Forseti
circuit, model and dynamics views, runs
`-- @evidence simulate|iterate|sample|hedge` directives and decides `-- @decide`
goals when installed into the same environment.

To check a saved file from a terminal or coding agent:

```sh
python -m glitnir.notebook check FILE.lean
```

It prints one JSON result and exits 0 when every theorem is kernel checked, 1 when
some contain `sorry` or extra assumptions or when a failing command withheld the
claims after it, and 2 when checking is unavailable.
The editor's **Check** additionally saves results to
`<Notebook>.glitnir.json`.

Remote compute and checked-source handoffs belong to optional execution
providers. The private
[Taskvalet integration](https://github.com/arnovich/glitnir-taskvalet)
owns its operator commands and handoff documentation.

See the [Glitnir README](https://github.com/gimlelabs/glitnir#readme) for
installation and the notebook format, and
[DEVELOPMENT.md](https://github.com/gimlelabs/glitnir/blob/main/DEVELOPMENT.md)
for development.
