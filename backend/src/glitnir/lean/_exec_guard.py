"""Restrict a Linux bubblewrap stage to executing its one trusted program."""

import ctypes
import os
import sys
from pathlib import Path


def main(args: list[str]) -> None:
    """Apply Landlock inside the private mount namespace or fail closed."""
    libc = ctypes.CDLL(None, use_errno=True)
    # Linux x86_64 and aarch64. The sandbox refuses all other architectures.
    execute = ctypes.c_uint64(1)
    rules = libc.syscall(444, ctypes.byref(execute), ctypes.sizeof(execute), 0)
    if rules < 0:
        raise OSError(ctypes.get_errno(), "Landlock unavailable")
    # LANDLOCK_RULE_PATH_BENEATH uses a packed u64 access mask and s32 fd.
    program = Path(args[0])
    if not program.is_absolute():
        raise ValueError("Expected an absolute trusted program")
    descriptor = os.open(program, getattr(os, "O_PATH") | os.O_CLOEXEC)
    rule = (ctypes.c_int32 * 3)(1, 0, descriptor)
    if (
        libc.syscall(445, rules, 1, ctypes.byref(rule), 0) != 0
        or libc.prctl(38, 1, 0, 0, 0) != 0
        or libc.syscall(446, rules, 0) != 0
    ):
        raise OSError(ctypes.get_errno(), "Could not restrict executable access")
    os.close(rules)
    os.close(descriptor)
    os.execv(args[0], args)


if __name__ == "__main__":
    main(sys.argv[1:])
