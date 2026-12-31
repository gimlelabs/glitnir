"""Restrict a Linux bubblewrap stage to executing its one trusted program."""

import ctypes
import os
import sys
from collections.abc import Callable
from pathlib import Path


def require_noexec(roots: list[str], flags: Callable[[str], int]) -> None:
    """Require Linux ST_NOEXEC on each data and writable mount after binding."""
    if not roots or any(not flags(path) & 8 for path in roots):
        raise ValueError("Goal input and scratch require noexec mounts.")


def main(args: list[str]) -> None:
    """Apply Landlock inside the private mount namespace or fail closed."""
    libc = ctypes.CDLL(None, use_errno=True)
    # Linux x86_64 and aarch64. The sandbox refuses all other architectures.
    execute = ctypes.c_uint64(1)
    rules = libc.syscall(444, ctypes.byref(execute), ctypes.sizeof(execute), 0)
    if rules < 0:
        raise OSError(ctypes.get_errno(), "Landlock unavailable")
    # LANDLOCK_RULE_PATH_BENEATH uses a packed u64 access mask and s32 fd.
    count = int(args[0])
    require_noexec(args[1 : count + 1], lambda path: os.statvfs(path).f_flag)
    args = args[count + 1 :]
    program = Path(args[0])
    if not program.is_absolute():
        raise ValueError("Expected an absolute trusted program")
    # execve checks both the ELF and its interpreter. Keep all other
    # programs out of the allowlist. noexec also denies file-backed PROT_EXEC.
    loader = {
        "x86_64": "/lib64/ld-linux-x86-64.so.2",
        "aarch64": "/lib/ld-linux-aarch64.so.1",
    }[os.uname().machine]
    for path in (program, Path(loader)):
        descriptor = os.open(path, getattr(os, "O_PATH") | os.O_CLOEXEC)
        try:
            rule = (ctypes.c_int32 * 3)(1, 0, descriptor)
            if libc.syscall(445, rules, 1, ctypes.byref(rule), 0) != 0:
                raise OSError(ctypes.get_errno(), "Cannot bind trusted executable")
        finally:
            os.close(descriptor)
    if libc.prctl(38, 1, 0, 0, 0) or libc.syscall(446, rules, 0):
        raise OSError(ctypes.get_errno(), "Could not restrict executable access")
    os.close(rules)
    os.execv(args[0], args)


if __name__ == "__main__":
    main(sys.argv[1:])
