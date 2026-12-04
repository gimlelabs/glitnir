"""Replace a file beside a notebook atomically and durably."""

import os
import tempfile
from pathlib import Path


def replace_file(target: Path, data: bytes, *, mode: int | None = None) -> None:
    """Replace ``target`` with ``data``, so a reader sees the old or new bytes.

    The bytes go to a temporary file beside ``target``, synced to disk before
    it replaces ``target``; the directory is synced after, so the replacement
    survives a crash. ``mode``, when given, sets the file's permission bits
    (the temporary file starts private, 0600). On any failure before the
    replacement the temporary file is removed and ``target`` is unchanged.
    """
    handle, temporary = tempfile.mkstemp(
        prefix=f".{target.name}.", suffix=".tmp", dir=target.parent
    )
    try:
        with os.fdopen(handle, "wb") as stream:
            if mode is not None:
                os.fchmod(stream.fileno(), mode)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, target)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise
    _sync_directory(target.parent)


def _sync_directory(directory: Path) -> None:
    """Sync ``directory``'s entries to disk, where its file system can.

    Some file systems cannot open or sync a directory; the replacement has
    been made either way, so that is not an error.
    """
    try:
        descriptor = os.open(directory, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(descriptor)
    except OSError:
        pass
    finally:
        os.close(descriptor)
