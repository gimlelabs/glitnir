"""Measure first-process and repeated saved-input verification without running Lean."""

import argparse
import hashlib
import json
import os
import platform
import resource
import time
from importlib.metadata import version
from pathlib import Path

from glitnir.lean.environment import MAX_SOURCE_BYTES
from glitnir.lean.fingerprint import environment_fingerprint
from glitnir.lean.project import read_regular


def main() -> None:
    """Print per-open timings, actual hashed bytes and the verification outcome."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--opens", type=int, default=3)
    options = parser.parse_args()
    if not 2 <= options.opens <= 20:
        parser.error("--opens must be between 2 and 20")
    source = options.source.resolve()
    text = read_regular(source, MAX_SOURCE_BYTES).decode().replace("\r\n", "\n")
    measurements = []
    for number in range(options.opens):
        started = time.perf_counter()
        result = environment_fingerprint(source, text)
        measurements.append(
            {
                "open": number + 1,
                "seconds": round(time.perf_counter() - started, 6),
                "load_average": os.getloadavg(),
                "unknown": result["unknown"],
                "input_map_sha256": result["input_map_sha256"],
                "verification": result["input_verification"],
            }
        )
    maximum = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(
        json.dumps(
            {
                "platform": platform.platform(),
                "python": platform.python_version(),
                "logical_cpus": os.cpu_count(),
                "backend_version": version("glitnir"),
                "source_sha256": hashlib.sha256(text.encode()).hexdigest(),
                "max_rss_bytes": (
                    maximum if platform.system() == "Darwin" else maximum * 1024
                ),
                "measurements": measurements,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
