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

## Headless checking

Use `python -m glitnir.service.headless FILE.lean` with a JSON object on
standard input. The module writes one JSON response on standard output. Use
`--version` to check for the `glitnir.headless/v1` contract. The command
returns 0 for a structured result, including rejections and unavailable
results, and 2 for invalid requests.

- For a saved file, send `{"source_sha256":"<64 lowercase hex digits>"}`.
  The digest is over the saved source with CRLF converted to LF. The response
  includes the source digest, toolchain, `mode: "file"` and `result`, the
  native snapshot report. Inspect `result.status`, `result.withheld` and
  the per-theorem statuses. A checked snapshot can contain admitted claims
  or cover only a prefix.
- To verify a candidate, also send `"candidate": {"insert_after_line":1,
  "block":"theorem demo : True := trivial","theorem":"demo"}`. Use a
  one-based line at the end of the saved context and the exact fully qualified
  Lean name. Glitnir checks the prefix and block without modifying the file.
  The response includes `mode: "candidate"`, the candidate block digest,
  requested line and theorem, and the replay environment digest when available.
  A checked result includes the elaborated type, axioms and proposition digest.
  It establishes the named declaration in that context. Consumers with a
  specific target statement should verify its identity as part of their policy.

Run the command where the Lean toolchain and any required project artifacts
are available. It uses Glitnir's existing project checker and local sandbox.
