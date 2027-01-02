# Developing Glitnir

This guide is for contributors and maintainers. To install and use Glitnir, see
the [README](README.md). Pull requests are limited to invited collaborators; see
[CONTRIBUTING.md](CONTRIBUTING.md). [AGENTS.md](AGENTS.md) holds the repository's
invariants, the interface names to review before any rename, and the release
steps; [docs/1.x-compatibility.md](docs/1.x-compatibility.md) decides what 1.x
keeps stable.

## Repository layout

The repository has three parts:

- [`backend/`](backend/README.md): the Python backend, including the notebook
  renderer and the checking services.
- `extension/`: the VS Code extension, with its source, webview assets,
  build scripts and tests.
- [`skills/`](skills/glitnir-notebooks/SKILL.md): the authoring skill for coding
  agents.

## Architecture

- `backend/src/glitnir/lean/` elaborates and replays saved Lean code in a sandbox.
  `notebook/` reads the file and its saved records. `service/` runs checks and
  serves previews. `providers/` defines optional views, evidence and decision providers.
- `backend/src/glitnir/preview/app/` is the renderer for the editor and HTML
  export. During compilation, `glitnir.preview.editor --export` copies it from
  the installed wheel to `dist/media` and records its identity. The extension
  verifies that identity at startup.
- `extension/src/` owns VS Code commands, environment setup and the webview
  bridge. `lean-extension/` contains the separate Lake package for tagged
  proof explanations.

Keep the [records lock](backend/src/glitnir/notebook/records_lock.py) in place
while any process can write check records.

See [AGENTS.md](AGENTS.md) for invariants and the
[engineering archive](docs/repository-restart.md) for implementation notes,
measurements and migration history.

## Build and test

With Python 3.12+, uv and Node 22+, run from the repository root:

```sh
uv build backend --wheel --out-dir backend/dist
uv venv --python 3.12 --no-python-downloads .venv
version=$(node -p 'require("./package.json").version')
wheel="backend/dist/glitnir-${version}-py3-none-any.whl"
test -f "$wheel"
uv pip install --python .venv/bin/python -c backend/requirements-dev.lock \
  "${wheel}[dev]"
(cd backend && ../.venv/bin/python -m pytest \
  && ../.venv/bin/black --check src tests scripts \
  && ../.venv/bin/isort --check-only src tests scripts \
  && ../.venv/bin/flake8 src tests scripts && ../.venv/bin/mypy src scripts)

npm ci
export GLITNIR_BUILD_PYTHON="$PWD/.venv/bin/python"
npm test
npm run package
```

`npm run package` expects exactly one backend wheel in `backend/dist`. Move
older ignored wheels aside before packaging a new version locally. CI downloads
only the wheel built for its source revision.

Backend tests import the installed wheel, so rebuild and reinstall it after
changing `backend/src`. `pytest -m "not live"` leaves out the live Lean tests
(see [Live Lean tests](#live-lean-tests)).

Native checking consumers can opt into `check_project(include_error_detail=True)`.
When a later compiler failure leaves a successfully checked prefix, the result
includes `first_lean_error`: a line, column and at most 1024 characters of compiler
context. This is diagnostic only and never changes claim status. First-command
and unavailable failures retain their existing message contract. Subprocess file
output limits also retain any tighter soft or hard limit inherited from the host.

`GLITNIR_BUILD_PYTHON` is the Python whose installed backend `npm test`,
`npm run compile` and `npm run package` export the renderer from (default
`python3`). Point it at an environment holding the wheel built from the same
commit.

### Packaging the VSIX

`npm run package` builds the universal thin `glitnir-VERSION.vsix` in the
repository root. It needs exactly one backend wheel in `backend/dist`, which it
pins, and then verifies the package: no managed runtime or native binaries, the
size limits, the version and the backend binding. `GLITNIR_PACKAGE_VERSION`
overrides the package version and `GLITNIR_BACKEND_RELEASE_TAG` (such as
`v0.1.1`) records the release the backend is downloaded from; CI sets the tag
from `package.json`.

`.vscodeignore` lists what the VSIX includes: `README.md` (the Marketplace page),
`LICENSE`, `THIRD_PARTY_NOTICES.md`, `CONTRIBUTING.md`, `SECURITY.md`, `dist/`,
the authoring skill and a few runtime dependencies. This file is not packaged.
The README must not contain SVG images other than trusted badges, which `vsce`
rejects, and its links to repository files are absolute GitHub URLs so they
work on the Marketplace.

### Host test

`npm run test:host` runs the extension in a separate VS Code profile and never
touches your own settings. It uses `GLITNIR_TEST_PYTHON` (or
`GLITNIR_BUILD_PYTHON`) as the installed backend. Set `GLITNIR_TEST_VSIX` to a
packaged VSIX to test that installation instead of the source tree, and
`VSCODE_EXECUTABLE_PATH` to use an installed VS Code rather than downloading one.
On Linux, run it under `xvfb-run -a`. If your shell sets `ELECTRON_RUN_AS_NODE`
(some editor-integrated terminals do), unset it first. CI also checks a fresh
setup from the packaged VSIX with `extension/scripts/check-thin-install.cjs`.

Run `npm test`, `npm run package` and `npm run test:host` when host behavior
changes. Run the backend's complete pytest, black, isort, flake8 and mypy checks
when changing Python or its packaging. The private provider repository runs
its own checks.

## Live Lean tests

The backend's `test_live_` tests run Lean. The backend's conftest marks them
`live`, and a test that uses the `project_toolchain` fixture must have that
name. They skip locally unless `GLITNIR_REQUIRE_PROJECT_INSPECTION=1` and
`GLITNIR_TEST_PROOF_TRACE=1` are set with Lean 4.36.0 (the one version Glitnir
checks, `project_inspection.TOOLCHAIN`) and a working sandbox; with both set, a
live test that skips fails instead.

```sh
cd backend
GLITNIR_REQUIRE_PROJECT_INSPECTION=1 GLITNIR_TEST_PROOF_TRACE=1 \
  ../.venv/bin/python -m pytest -m live -rs
```

Replay-cache tests that only need a recorded base start from a per-test copy of
one recorded once per session (`recorded_replay_cache`); tests of the cold path
use `fresh_replay_cache`.

Each project check a backend live test runs through
`project_checking.check_project` or `check_candidate` (looked up when called,
so not those made through the editor service or the compute worker), writes a
`check stages <test> <file>: resolve 4.2 s, capture …` line after the test's
outcome, so CI logs show where each check's time goes.
The stages are those of the result's `stage_ms` (see
`project_checking.StageTimes`), which is never saved in `.glitnir.json`.

Glitnir runs its Lean helper programs (`backend/src/glitnir/lean/*.lean`) with
`lean --run` and reads JSON from their output, so they must elaborate on the
supported Lean with no messages at all; a deprecation warning breaks a check.
`backend/scripts/check_helpers.py` composes each one as a check does, from the
installed backend, and elaborates it with the installed toolchain, failing on any
output. Run it after changing a helper or `TOOLCHAIN`:

```sh
.venv/bin/python backend/scripts/check_helpers.py
```

Two helpers mirror Lean 4.36.0 structures with `unsafeCast`:
`ProjectReplay.lean`'s `KernelFields` (`Kernel.Environment`, through which
`rebuild` places the replayed imports in an empty environment) and
`ProjectReport.lean`'s `ExportedAxioms`. When changing `TOOLCHAIN`, compare
each with the new Lean's source field by field. `rebuild` refuses to run on any
other Lean version and checks the mirror against the public accessors before
using it, so a stale mirror fails the check rather than building anything.

## Continuous integration

CI (`.github/workflows/check.yml`) runs on Linux only; verify macOS locally. Its
jobs are:

- **build** builds the backend wheel once per run, so a retry tests
  the same bytes.
- **extension** installs the backend wheel, runs the backend's tests with
  `-m "not live"` and its linters, `npm test`,
  the minimal runtime bridge test, `npm run package`, a fresh setup from the
  packaged VSIX and the isolated host test.
- **live** runs the backend's `-m live` tests against the supported Lean
  (`TOOLCHAIN`, 4.36.0) in the bubblewrap sandbox, where a skipped live test
  fails.
- **helpers** elaborates every Lean helper program on that Lean with
  `backend/scripts/check_helpers.py`, requiring no output.
- **candidate** creates a release candidate from a `main` push when the
  extension, live and helpers jobs pass and the
  `RELEASE_CANDIDATES` repository variable is `true`
  (`.github/workflows/candidate.yml`).

Keep public CI independent of private repositories. Tests requiring an external
corpus or optional simulation must declare those prerequisites without skipping
independent tests in the same module.

## Releases

Release instructions for maintainers are in [AGENTS.md](AGENTS.md#releases),
including [Marketplace publication](AGENTS.md#marketplace-publication): publishing
a GitHub release publishes its exact VSIX after verification and the owner's
approval. Package versions are explicit in `package.json` and `package-lock.json`;
the private Forseti provider has its own version and release process.

Keep version-specific release notes in `docs/releases/vVERSION.md`. Candidate
uploads generate installation and validation instructions; the publication
handoff must also link the reviewed version-specific notes at the candidate's
source commit. Leave draft notes untouched while upload retries are possible.

The Marketplace icon `extension/icon/glitnir-128.png` is rendered from
`extension/icon/glitnir-icon.svg` by `extension/icon/render-icon.sh` (needs
`rsvg-convert`); commit both after a change.

## Extension packages

Glitnir finds provider packages through the `glitnir.providers` entry-point
group and installs them with **Glitnir: Install Extension Package…**. Before
installing, it reads the wheel's metadata without running it and refuses:

- a file that declares no `glitnir.providers` entry point, or is the backend
  itself;
- a wheel that could reach beyond its package: one that touches the backend's
  own files, adds a startup hook (`.pth`, `sitecustomize`), names a command like
  a path or after another package's command, or needs an extra it does not
  offer;
- an `entry_points.txt` that is not plain `[group]` headers and
  `name = module:attribute` lines, without comments or indentation;
- file names or a file list (RECORD) that are not plain ASCII, a file list that
  does not give each file's SHA-256 hash and size, or an archive that is not a
  plain zip (ZIP64 records, an archive comment).

uv installs a copy that Glitnir writes from exactly the files it checked. Only
extras whose packages Glitnir knows to be published on PyPI are offered (for now
`z3-solver`).

The package picker offers an authorized user a local Gimle wheel. Public
releases carry only the Glitnir VSIX and backend wheel; they do not pin or
publish a private provider. Historical releases that pinned a provider remain
verifiable by `release-candidate.cjs` and `release-assets.ts`.
`extension/scripts/providers.py packages` reports each provider's installed
extras (those whose requirements are all installed), which the upgrade carries
over, filtered through the registry's extras. **Install uv** runs Homebrew or the
official installer of `UV_VERSION` in `extension/src/backend-install.ts`, in a
terminal created with an explicit environment and `strictEnv: true` (the host
test checks that neither the editor's environment nor `terminal.integrated.env`
reaches it); bump it, and the version shown in `extension/media/setup.md`, to a uv release at least two weeks old.

## Static export (galleries)

A gallery can publish notebooks from their committed `<Notebook>.glitnir.json`
without running any checks. This gallery API is experimental in 1.x (see
[docs/1.x-compatibility.md](docs/1.x-compatibility.md)): a gallery pins a core
range no wider than one minor release. `glitnir.service.static_export.SavedNotebook`
reads a saved notebook and its saved results for the canonical renderer:

- `snapshot(run_prompts=False)` returns the snapshot the renderer reads from
  `GET /api/notebook`. Each saved result is compared only with the saved source:
  one whose source changed since its check is out of date, and every other one
  is shown as recorded. It is never compared with the reader's Lean environment,
  so the snapshot sets `preview.recorded` and the renderer shows "Saved results,
  shown as recorded", never "current". By default, evidence and decision cards
  show their saved results without what running them would need, such as an
  extra to install; `run_prompts=True` keeps those prompts. A result saved
  without a known environment fingerprint is never shown as recorded, and
  `preview.project` gives the project's root relative to the notebook, so the
  snapshot holds no local absolute path. Saved failed evidence and decision
  runs are shown as recorded too: a card whose last run failed for this source
  says so ("Failed, as recorded", or a note above its chart or outcome), and a
  failure recorded for other source is not shown.
- `asset(path, sha256)` returns an image the prose shows.
- `view_imports()` lists the modules to build before drawing views.
- `draw_view(cell, line)` returns the view's saved drawing from the `views`
  section of `<Notebook>.glitnir.json` as recorded, without running Lean, when
  the source through its directive and the provider match. Otherwise it draws
  the view and waits for it, as the editor does: with Lean in the sandbox, from
  the project's own build, with the notebook's proofs skipped. That drawing is
  not saved; static export never writes records. Drawing checks nothing.
  Committing the `.glitnir.json` keeps a gallery Lean-free for views.

The module's `export_styles()` returns the CSS that **Export HTML** embeds
(`GET /api/export/styles`). `sibling_exports(directory, snapshot["references"])`
returns the referenced modules whose regular `Module.html` files already exist
beside the page being built. Pass that list to the renderer as the available
exports so notebook and imported-claim links work without emitting dead links.
For a clean multi-page gallery, use two passes: write every page without sibling
links first, then regenerate every final page after all expected HTML files are
present. Publish only the final pass. This makes links in both directions
independent of generation order while still verifying every target on disk.
Reading a snapshot or an image runs no Lean, git or provider run and writes no
file.
Nothing here checks the notebook or writes its source or results; drawing a view
writes only Glitnir's own temporary and cache files, never the project. Saved
results are matched to the saved source result by result, so a gallery that
must publish only complete results should also compare the results file's
`source_sha256` with the snapshot's `sha256`.

Render the snapshot with the packaged renderer (`glitnir/preview/app`; a gallery
finds its assets with `glitnir.preview.editor.renderer_directory()`, never the
private `_APP`), and
export it with its **Export HTML**, through the same `window.glitnirHost`
interface the editor uses (`fetch`, `asset`, `prepareHTMLExport` and
`saveHTML`). `prepareHTMLExport` returns `{saved, token, siblings}`; for a gallery,
derive `siblings` with `sibling_exports` and bind `token` to the selected output
path until `saveHTML`. The exported page contains document and exact Lean-source
views, switches between them without scripts, and links only the sibling exports
named by that response. Answer `fetch` from the prepared data and refuse anything
else:

```python
import json
from pathlib import Path

from glitnir.service.static_export import (
    SavedNotebook,
    export_styles,
    sibling_exports,
)

with SavedNotebook(Path("path/to/Notebook.lean")) as notebook:
    snapshot = notebook.snapshot()  # GET /api/notebook
    views = {  # GET /api/view?cell=C&line=L: a drawing, or {"error": ...}
        f"{view['cell']}:{view['line']}": notebook.draw_view(view["cell"], view["line"])
        for view in snapshot["views"]
    }
output = Path("gallery/Notebook.html")
page = {
    "snapshot": snapshot,
    "views": views,
    "css": export_styles(),
    "siblings": sibling_exports(output.parent, snapshot["references"]),
}
Path("notebook.json").write_text(json.dumps(page))  # read by your renderer driver
```

### Optional execution backends

Local checking is the default. In a trusted workspace an extension can call
`registerIntegration` on the experimental editor API returned by `activate()`.
API 2 accepts a provider name, an optional list of `GLITNIR_` environment
variable names and an optional `environment(uri)` callback. The editor removes
inherited `GLITNIR_*_TOKEN` variables before launching the backend. Supply any
required token through `environment(uri)`. The editor calls it only for the
explicitly selected backend. Registering or removing a backend
closes existing previews so each server uses a single checker. Selecting an
unavailable backend fails until the user installs it or selects `local`.

#### Migration from editor API 1

Use the built-in [Odin proof workflow](docs/guide.md#ask-odin-for-a-proof)
for proof requests. The editor no longer shares extension storage, credentials,
webview resources, job rows or message handlers with a companion. The Python
handoff callbacks, external history reader and its HTTP route have also been
removed. Disable API 1 companions and reset `glitnir.executionBackend` to
`local` if the old backend is unavailable. Recover earlier requests with
their original editor profile and matching extension and backend versions.
Resolve pending requests there before starting another run. No requests
or credentials migrate automatically.

The editor integration version and the VSIX-to-backend protocol version are
independent. Ordinary view, evidence and decision providers still register
through `glitnir.providers`. Remove legacy handoff callbacks from mixed entry
points. One invalid callback rejects that entire entry, while providers in
other entries still load. Remote checkers register through `glitnir.execution`.
Install execution-only packages separately in the selected Python environment.
The editor's package installer and upgrade report cover `glitnir.providers`.
Reviewing an Odin proposal requires local checking.

### Marketplace changelog

Start each version note with a short feature heading and a paragraph for readers.
CI generates CHANGELOG.md from these notes for the candidate and previous public
stable releases before packaging. The website reads the same notes at published
tags. For a local packaging check, run the generation step in check.yml first.
