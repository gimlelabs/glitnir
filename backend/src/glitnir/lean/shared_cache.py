"""Authenticated, optional cache on a shared filesystem outside Lean's sandbox."""

import hashlib
import logging
import os
import re
import stat
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Self

Purpose = Literal["build", "replay"]
_LIMIT = {"build": 128 << 20, "replay": 128}
_SEPARATOR = b"-----END SSH SIGNATURE-----\n"
_RECEIPT = b"full import replay and matching rebuild"


def _message(kind: Purpose, key: str, data: bytes) -> bytes:
    return f"glitnir/v1/{kind}/{key}/{hashlib.sha256(data).hexdigest()}".encode()


def _ssh(*args: str, data: bytes) -> bytes:
    """Never use a forwarded agent or interactive prompt."""
    return subprocess.run(
        ["/usr/bin/ssh-keygen", "-Y", *args],
        input=data,
        capture_output=True,
        check=True,
        timeout=5,
        env={"SSH_ASKPASS_REQUIRE": "never"},
        start_new_session=True,
    ).stdout


@dataclass(frozen=True)
class SharedCache:
    """Trust local allowed_signers principals, never the storage server."""

    root: Path
    signers: Path

    @classmethod
    def configured(cls) -> Self | None:
        """Both paths must be configured by the operator."""
        root = Path(os.environ.get("GLITNIR_SHARED_CACHE", ""))
        signers = Path(os.environ.get("GLITNIR_CACHE_SIGNERS", ""))
        if root.is_absolute() and signers.is_absolute():
            return cls(root, signers)
        if os.environ.get("GLITNIR_REPLAY_SIGNING_KEY"):
            logging.getLogger(__name__).warning(
                "Shared replay issuer requires absolute paths for "
                "GLITNIR_SHARED_CACHE and GLITNIR_CACHE_SIGNERS."
            )
        return None

    def _path(self, kind: Purpose, key: str) -> Path:
        if not re.fullmatch("[0-9a-f]{64}", key) or kind not in _LIMIT:
            raise ValueError("Invalid cache identity")
        return self.root / f"{kind}-{key}"

    def _local(self, path: Path) -> Path:
        root = self.root.resolve(strict=True)
        resolved = path.resolve(strict=True)
        if (
            not path.is_absolute()
            or path.is_relative_to(self.root)
            or resolved.is_relative_to(root)
            or not resolved.is_file()
            or resolved.stat().st_mode & 0o022
        ):
            raise ValueError("Keep cache trust files on protected local storage")
        return resolved

    def _verify(self, kind: Purpose, key: str, data: bytes, signature: bytes) -> None:
        with tempfile.NamedTemporaryFile() as temp:
            temp.write(signature)
            temp.flush()
            _ssh(
                "verify",
                "-f",
                str(self._local(self.signers)),
                "-I",
                kind,
                "-n",
                f"glitnir-{kind}-v1",
                "-s",
                temp.name,
                data=_message(kind, key, data),
            )

    def read(self, kind: Purpose, key: str) -> bytes | None:
        """Authenticate the bytes in memory, without reopening the shared file."""
        try:
            fd = os.open(
                self._path(kind, key), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            )
            with os.fdopen(fd, "rb") as file:
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_size > _LIMIT[kind] + 8192:
                    return None
                sig, end, data = file.read(_LIMIT[kind] + 8193).partition(_SEPARATOR)
            if not end or len(sig) > 8100 or len(data) > _LIMIT[kind]:
                return None
            self._verify(kind, key, data, sig + end)
            return data
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            return None

    def publish(self, kind: Purpose, key: str, data: bytes, issuer: Path) -> bool:
        """Only issue entries for fresh results on a dedicated trusted machine."""
        try:
            path = self._path(kind, key)
            if len(data) > _LIMIT[kind] or not issuer.is_absolute():
                return False
            signature = _ssh(
                "sign",
                "-f",
                str(self._local(issuer)),
                "-n",
                f"glitnir-{kind}-v1",
                data=_message(kind, key, data),
            )
            self._verify(kind, key, data, signature)
            with tempfile.NamedTemporaryFile(dir=self.root, delete_on_close=False) as f:
                f.write(signature)
                f.write(data)
                os.fchmod(f.fileno(), 0o640)
                f.close()
                os.replace(f.name, path)
            return True
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            return False

    def replayed(self, key: str) -> bool:
        """Check the receipt bound to the toolchain, program and ordered imports."""
        return self.read("replay", key) == _RECEIPT

    def issuing(self) -> bool:
        """Require a fresh import replay when publishing a missing receipt."""
        return bool(os.environ.get("GLITNIR_REPLAY_SIGNING_KEY"))

    def record_replay(self, key: str) -> None:
        """Issue receipts only on trusted replay publishers."""
        issuer = os.environ.get("GLITNIR_REPLAY_SIGNING_KEY")
        if issuer and not self.publish("replay", key, _RECEIPT, Path(issuer)):
            logging.getLogger(__name__).warning(
                "Failed to publish shared replay receipt. Check the replay signing "
                "key, allowed signers and cache write permissions."
            )
