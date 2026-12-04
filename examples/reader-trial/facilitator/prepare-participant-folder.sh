#!/bin/sh
# Prepare one participant folder for the Glitnir reader trial.
#
# Copies only the files a participant may see (one variant's Notebook.lean,
# lakefile.toml and lean-toolchain) into a new folder outside any Git working
# tree, builds it with Lake, and refuses to finish if anything else is there.
#
# Usage: prepare-participant-folder.sh A|B TARGET_FOLDER
# Set LAKE to use a particular lake executable (default: lake from elan).
set -eu

usage() {
  echo "usage: $0 A|B TARGET_FOLDER" >&2
  exit 2
}

[ "$#" -eq 2 ] || usage
variant=$1
target=$2
case "$variant" in
  A | B) ;;
  *) usage ;;
esac

here=$(cd "$(dirname "$0")" && pwd)
participant="$here/../participant"

if [ -e "$target" ] && [ -n "$(ls -A "$target")" ]; then
  echo "$target already exists and is not empty. Delete it or choose another folder." >&2
  exit 1
fi
created=no
if [ ! -e "$target" ]; then
  mkdir -p "$target"
  created=yes
fi
# Remove the target folder, but only if this script created it.
discard() {
  if [ "$created" = yes ]; then
    rm -rf "$target"
  fi
}
if git -C "$target" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "$target is inside a Git working tree. Use a folder outside any repository." >&2
  discard
  exit 1
fi

cp "$participant/$variant/Notebook.lean" "$target/Notebook.lean"
cp "$participant/lakefile.toml" "$target/lakefile.toml"
cp "$participant/lean-toolchain" "$target/lean-toolchain"

if ! (cd "$target" && "${LAKE:-lake}" build); then
  echo "lake build failed in $target." >&2
  if [ "$created" = yes ]; then
    echo "Removed $target, which this script created." >&2
  fi
  discard
  exit 1
fi

# Only the three copied files and Lake's own output may be in the folder.
unexpected=$(ls -A "$target" | grep -v -x -e Notebook.lean -e lakefile.toml \
  -e lean-toolchain -e lake-manifest.json -e .lake || true)
if [ -n "$unexpected" ]; then
  echo "Unexpected files in $target:" >&2
  echo "$unexpected" >&2
  exit 1
fi

echo "Prepared variant $variant in $target. Its files:"
ls -A "$target"
echo "SHA-256 of the copied files (compare with the setup record):"
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$target" && sha256sum Notebook.lean lakefile.toml lean-toolchain)
else
  (cd "$target" && shasum -a 256 Notebook.lean lakefile.toml lean-toolchain)
fi
