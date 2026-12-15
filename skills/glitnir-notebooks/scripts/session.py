"""Record one optional, self-reported edit session beside a Lean notebook."""

import argparse
import hashlib
import json
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path


def main() -> None:
    """Print the saved digest or record a completed session against it."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("notebook", type=Path)
    parser.add_argument("--before")
    parser.add_argument("--agent")
    parser.add_argument("--summary")
    args = parser.parse_args()
    file = args.notebook
    if file.suffix != ".lean" or file.is_symlink() or not file.is_file():
        parser.error("Choose a regular .lean file.")
    digest = hashlib.sha256(file.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
    if args.before is None and args.agent is None and args.summary is None:
        print(digest)
        return
    if not re.fullmatch("[a-f0-9]{64}", args.before or "") or args.before == digest:
        parser.error("Supply the saved digest from before editing a changed notebook.")
    for value, limit in [(args.agent, 64), (args.summary, 500)]:
        if (
            not value
            or not value.strip()
            or not value.isprintable()
            or len(value) > limit
        ):
            parser.error("Supply a short agent name and a one-line session summary.")
    record = {
        "schema": "glitnir-session/v1",
        "agent": args.agent.strip(),
        "summary": args.summary.strip(),
        "at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
        "before": args.before,
        "after": digest,
    }
    target = file.with_name(file.name + ".glitnir-session.json")
    if target.is_symlink() or (target.exists() and not target.is_file()):
        parser.error("Session destination must be a regular file.")
    if target.exists():
        if target.stat().st_size > 8192:
            parser.error("Existing session file is too large.")
        previous = json.loads(target.read_text(encoding="utf-8"))
        if not isinstance(previous, dict) or previous.get("schema") != record["schema"]:
            parser.error("Refusing to overwrite an unrelated file.")
    with tempfile.NamedTemporaryFile(dir=file.parent, delete=False) as handle:
        temp = Path(handle.name)
        handle.write(json.dumps(record, ensure_ascii=False).encode("utf-8"))
    try:
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
