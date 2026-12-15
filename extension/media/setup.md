# Glitnir setup guide

## Requirements

- Local VS Code 1.96 or newer on macOS or Linux, with a trusted workspace.
- Python 3.12 or newer and [uv](https://docs.astral.sh/uv/getting-started/installation/).
  Setup can install uv. It looks in `~/.local/bin`,
  `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin` and `/bin`.
- For checking and proof steps, install Lean 4.36.0 with
  `elan toolchain install leanprover/lean4:v4.36.0`. A Lake project's
  `lean-toolchain` must select that version. Build it with `lake build`
  (for Mathlib, run `lake exe cache get` first). You can read notebooks without Lean or with a different version.
- On Linux, checking needs bubblewrap and unprivileged user namespaces. On
  Ubuntu 24.04, install `bubblewrap apparmor apparmor-profiles` and run
  `sudo apparmor_parser -r /usr/share/apparmor/extra-profiles/bwrap-userns-restrict`.
  macOS uses its built-in sandbox.

## Install the extension

In the Extensions view, search for [**Glitnir Notebooks**](https://marketplace.visualstudio.com/items?itemName=gimle.glitnirvs) (`gimle.glitnirvs`).
For a test build or a download from [GitHub Releases](https://github.com/gimlelabs/glitnir/releases),
run **Extensions: Install from VSIX…** and choose the VSIX file.

VS Code treats `gimle.glitnirvs` as a new extension. If you have an older
`gimle.glitnir` installation, disable it before enabling Glitnir Notebooks
to avoid duplicate commands. Then set up the matching backend below.

## Set Up Environment

1. Open a Lean file in a trusted workspace.
2. Run **Glitnir: Set Up Environment → Set Up**. This verifies and installs
   the backend wheel for the extension's release.
   For an offline install or test build, choose **More Options… → Choose
   downloaded backend wheel** instead, and select the matching wheel.
   Glitnir verifies it against the checksum recorded in the extension.
3. Run **Glitnir: Open in Glitnir**.

**Choose Existing Environment** selects Python with a matching backend
already installed. You can also set `glitnir.pythonPath` explicitly.

If setup cannot find uv, **Install uv** previews the command for confirmation.
It uses Homebrew if found, otherwise the pinned official installer
`/usr/bin/curl -LsSf https://astral.sh/uv/0.12.23/install.sh | /bin/sh`.
The command runs in the **Install uv** terminal with a minimal environment.
The official installer writes to `~/.local/bin` and leaves shell profiles
alone. Choose **Retry** if you install uv yourself.

To install the backend manually, download the wheel and `SHA256SUMS`
from the same release as the VSIX. On Linux, use
`sha256sum -c --ignore-missing SHA256SUMS` for the first command.

```sh
shasum -a 256 -c --ignore-missing SHA256SUMS &&
uv venv --python 3.12 --no-python-downloads "$HOME/.local/share/glitnir/venv" &&
uv pip install --python "$HOME/.local/share/glitnir/venv/bin/python" --reinstall \
  ./glitnir-*-py3-none-any.whl
```

Set `glitnir.pythonPath` to that environment's `bin/python`.

## Gimle and Forseti

The private Gimle wheel includes Forseti. If you use it, wait for a wheel
that supports Glitnir 1.4.0 before upgrading. Gimle 0.2.3 requires Glitnir
1.3.1, Gimle 0.2.2 requires 1.2.1, Gimle 0.2.1 requires 1.2.0 and
Gimle 0.2.0 requires 1.1.0.
If you used the standalone Forseti package, start with a fresh backend
environment to avoid overlapping files. Obtain and verify the private wheel,
then run **Glitnir: Install Extension Package… → Gimle → Choose
downloaded wheel**. Add the `z3` extra for decision procedures. For
`iterate` evidence, install the private `gimle-asgard` wheel into the backend
Python as well. **Output → Glitnir** shows which Python the preview uses.
Reopen the preview after a manual install. See the [user guide](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md#extension-packages)
for the available directives.

## Upgrading

Marketplace installs update through VS Code. For a VSIX install, install
the newer VSIX yourself. Run **Glitnir: Set Up Backend for This Version** to
install its matching backend into a new environment. The confirmation lists
downloads, package changes and any Python settings it will update.

Glitnir switches environments after setup succeeds. If setup fails or you
cancel, you can retry with the earlier environment still available. Reinstall
private and third-party packages when prompted. Set
`glitnir.offerBackendUpdate` to `false` to silence the upgrade prompt.

Managed backends live under `~/.local/share/glitnir/backends`, one directory
per wheel checksum. Remove a previous environment only once no window uses
it and there is no corresponding `.lock` directory.

## Troubleshooting

Open **Output → Glitnir** for the selected Python, setup log and backend output.

| Symptom | What to do |
| --- | --- |
| Missing or incompatible backend | Run **Glitnir: Set Up Backend for This Version**. For a test build, use its matching local wheel. |
| Lean version mismatch | Check the project's `lean-toolchain`. Glitnir checks projects on 4.36.0. If the project supports it, switch toolchains, rebuild and reopen the preview. |
| No working sandbox | Check bubblewrap and user namespaces on Linux. Keep confinement enabled. |
| Missing imports or views need a Lake project | Open the file in its built Lake project. |
| Lean runs out of memory or times out | Adjust `glitnir.memoryLimitMb` or `glitnir.elaborationTimeoutMs` and reopen the preview. The initial import replay has a separate 60-minute limit. |
| Results are out of date after an upgrade | Check the saved file again. See [Imports and caches](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md#imports-and-caches). |
| The cache uses too much disk | Clear `glitnir/replay` and `glitnir/artifacts` in your user cache directory. The next check rebuilds them. |
| Backend setup is already in progress | Wait for the other setup. If it was interrupted, remove the named `.lock` directory once setup has stopped. |

## Help

See the [user guide](https://github.com/gimlelabs/glitnir/blob/main/docs/guide.md)
or [open an issue](https://github.com/gimlelabs/glitnir/issues) with your OS,
Glitnir version and a minimal example.
