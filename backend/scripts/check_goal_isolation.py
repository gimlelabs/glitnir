"""Live data-only mount probes. A missing denial must fail qualification."""

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from glitnir.lean.sandbox import confine

PROBE = """
import errno, mmap, os, socket, sys
data, peer, scratch = sys.argv[1:]
def denied(action):
    try:
        action()
    except OSError as error:
        if error.errno not in (errno.EPERM, errno.EACCES, errno.ENOENT, errno.EROFS):
            raise
        return
    raise RuntimeError("Unexpected sandbox grant")
if sys.platform == "darwin":
    denied(lambda: socket.socket().connect(("127.0.0.1", 1)))
    denied(os.fork)
    allocation = bytearray(80 * 1024**2)
with open(data, "rb") as f:
    assert f.read(1)
    denied(lambda: mmap.mmap(f.fileno(), 0, flags=mmap.MAP_PRIVATE,
                              prot=mmap.PROT_READ | mmap.PROT_EXEC))
denied(lambda: open(peer, "rb"))
# The Linux namespace has a private tmpfs at HOME. A new shadow file
# there says nothing about write access to the existing host challenge.
denied(lambda: open(peer, "r+b"))
denied(lambda: open(data, "ab"))
with open(scratch, "wb") as f:
    f.write(b"x"*4096)
with open(scratch, "rb") as f:
    denied(lambda: mmap.mmap(f.fileno(), 0, flags=mmap.MAP_PRIVATE,
                              prot=mmap.PROT_READ | mmap.PROT_EXEC))
denied(lambda: os.execv(data, [data]))
print("isolated")
"""


def main() -> None:
    """Check execution, mappings and cross-stage custody with real syscalls."""
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp).resolve()
        data = root / "input"
        peer = root / "challenge"
        build = root / "build"
        build.mkdir()
        peer.write_text("not granted")
        shutil.copyfile("/usr/bin/true", data)
        data.chmod(0o700)
        python = Path("/usr/bin/python3")
        readable: list[Path] = []
        if sys.platform == "darwin":
            python = Path(sys.executable).resolve()
            readable.append(python.parents[1])
        command = confine(
            [
                str(python),
                "-I",
                "-B",
                "-S",
                "-c",
                PROBE,
                str(data),
                str(peer),
                str(build / "output"),
            ],
            cwd=build,
            readable=readable,
            writable=[build],
            data=[data],
            required=True,
        )
        result = subprocess.run(
            command, cwd=build, stdout=subprocess.PIPE, timeout=20, check=True
        )
        if result.stdout != b"isolated\n" or peer.read_text() != "not granted":
            raise ValueError("Missing data-only denial evidence.")
        if sys.platform == "darwin":
            import resource

            if resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss < 80 * 1024**2:
                raise ValueError("Missing supervised child high-water mark")
        print("PASS data read, exec denial, executable mapping denials, peer isolation")


if __name__ == "__main__":
    main()
