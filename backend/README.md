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

## Sharing builds and import replays

This opt-in path is for a trusted group of matching Lean 4.36.0 installations.
Each worker has a separate local checkout. Only a group-private POSIX share
is common. It needs atomic rename, hard links and coherent cross-host flock.
Use a setgid directory with a common build group and mount it read-only on
readers. The share contains compiled code and may expose project details.
Use separate shares and keys for different trust domains.

Keep an OpenSSH allowed_signers file and dedicated signing keys on protected
local storage outside both the checkout and the share. Authorize the principal
`build` for the builder key and `replay` for the verifier key. Example format
with the actual public keys substituted for the placeholders

```text
build namespaces="glitnir-build-v1" ssh-ed25519 BUILDER_PUBLIC_KEY
replay namespaces="glitnir-replay-v1" ssh-ed25519 VERIFIER_PUBLIC_KEY
```

All participants set these two variables in their own service environment.

```sh
export GLITNIR_SHARED_CACHE=/mnt/team/glitnir
export GLITNIR_CACHE_SIGNERS=/etc/glitnir/cache.allowed
```

The optional commands use /usr/bin/ssh-keygen. On dedicated builders, run
the following concurrently against separate clean copies of a trusted tree.

```sh
python -m glitnir.lean.shared_build /work/project --jobs 2 --signing-key /secure/build
```

Readers run the same command without the signing option. The JSON result
lists modules built and published, reused, or compiled locally on a reader
miss. Prepare the checkout offline, with exclusive access. The command owns
the generated .lake/build directory and refuses an existing unmanaged build.
Do not place other files there. Run the command again after a source edit.
An unchanged branch reuses authenticated outputs. Each key binds the compiler,
libraries, project configuration, source path and bytes, and the identities
and output digests of all direct dependencies, recursively. Workers cooperate
through per-key locks. Lake traces travel with the outputs.

Use deterministic import-only Lean sources with default compiler options.
Self-contained lakefile.toml libraries with the supported lean-toolchain and
a prepared empty dependency manifest are supported. Prepare with lake update.
Language headers such as #lang lean4 are refused because Lean dependency
discovery can miss imports below them. Cache identity v3 excludes prior builds.
Use normal Lake preparation for other projects. This command runs Lean and
Lake as the builder user. Project review is essential. File reads, environment
inputs, generated modules, custom plugins, executable Lake configurations,
and arbitrary customer submissions are outside this build contract. The
guard against common file-reading constructs is only a preflight check.

An independent trusted verifier can issue a receipt by running a normal local
Glitnir check with GLITNIR_REPLAY_SIGNING_KEY set to its own absolute key path
for that process only. Keep both keys off ordinary workers and out of guests.
A publisher with a missing receipt performs a full import replay even if it
has a private hit. It signs only when the independent replay and rebuild
agree. The signed key binds the captured toolchain, replay program, direct
imports and ordered closure including every loaded sidecar. Every checker
still replays the submitted module. A shared hit is never promoted into the
private cache. Removing a signer takes effect on the next read. An invalid
receipt falls back to the existing private or full replay path. This mode
also works with prepared projects that use ordinary Lake builds.

Keep a storage quota per share. Stop publishers before removing unused
build-, replay- and lock- files. Deleting cache entries only causes misses.
