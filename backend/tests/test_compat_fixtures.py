"""The frozen compatibility fixtures are pinned byte for byte and hold no local text.

These tests guard the fixtures themselves, not the code reading them: each
record set's `SHA256SUMS` covers every file in it, the generator's notebook
digest matches every committed notebook, every set states its provenance
honestly, the one derived file is its frozen source with the documented edit,
and nothing committed names this machine.
"""

import getpass
import hashlib
import json
import re
import subprocess
import zipfile
from pathlib import Path

import pytest
from conftest import COMPAT, COMPAT_SETS, SAMPLE_PROVIDER

#: The repository root, which `git ls-files` runs from.
REPOSITORY = Path(__file__).resolve().parents[2]
SUMS = "SHA256SUMS"
#: The digest of each set's `SHA256SUMS`. Changing a fixture together with its
#: `SHA256SUMS` still fails here, so the change is visible in the test too.
SUMS_SHA256 = {
    "dev-build-0.1.9": (
        "39ebcb0e2d986bfdd31ff72cbeb55347d233b70cf8cac246f0bda1551909c5f8"
    ),
    "glitnir-0.2.3": (
        "d940541c694035e1365c414233d51a7c699faaebe9de8bb8f85f3c7f7554c704"
    ),
    "glitnir-0.2.3-provider": (
        "d03434f2788bfb5bc64ba59411510949effcbac25be85829c0ed2c21be8d7468"
    ),
}
#: Text that names a machine: a home, a temporary directory, a drive, a local
#: server or an e-mail host.
FORBIDDEN = (
    "/Users/",
    "/home/",
    "/root/",
    "/private/",
    "/var/folders/",
    "/tmp/",
    "C:\\",
    "localhost:",
    "@gmail.",
)
#: The documented edit that derives the foreign-recorder observation.
FOREIGN_PAYLOAD = "glitnir.explanation/v2"
FROZEN_OBSERVATION = COMPAT / "records/glitnir-0.2.3/Compat.glitnir-observations.json"
DERIVED_OBSERVATION = (
    COMPAT / "derived/foreign-recorder-0.2.3/Compat.glitnir-observations.json"
)


def _files(directory: Path) -> list[str]:
    """Every file git knows or would add under `directory`, relative to it.

    Tracked files and untracked files that are not ignored are both listed,
    so a stray file fails before it is committed.
    """
    relative = directory.resolve().relative_to(REPOSITORY).as_posix()
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"]
        + ["--", relative],
        cwd=REPOSITORY,
        capture_output=True,
        check=True,
        timeout=60,
    ).stdout.decode("utf-8")
    prefix = relative + "/"
    return sorted(
        {name.removeprefix(prefix) for name in listed.split("\0") if name} - {""}
    )


def _encoded(value: object) -> str:
    """Encode JSON as the proof recorder does: sorted, compact, not ASCII-only."""
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def test_every_record_set_is_listed():
    """`COMPAT_SETS` and the pinned digests name exactly the sets in `records/`."""
    found = {path.name for path in (COMPAT / "records").iterdir() if path.is_dir()}
    assert found == set(COMPAT_SETS) == set(SUMS_SHA256)


@pytest.mark.parametrize("name", COMPAT_SETS)
def test_record_set_matches_its_sha256sums(name):
    """`SHA256SUMS` lists every file of the set, and every digest matches.

    It fails on a file that is not listed, a listed file that is missing, a
    digest that differs, a list not sorted as `generate.py` writes it, or a
    `SHA256SUMS` whose own digest is not the one pinned here.
    """
    directory = COMPAT / "records" / name
    sums = (directory / SUMS).read_bytes()
    assert hashlib.sha256(sums).hexdigest() == SUMS_SHA256[name]
    lines = sums.decode("utf-8").splitlines()
    listed = {}
    for line in lines:
        match = re.fullmatch(r"([0-9a-f]{64})  (\S+)", line)
        assert match is not None, line
        listed[match.group(2)] = match.group(1)
    assert list(listed) == sorted(listed), "SHA256SUMS is not sorted"
    files = [path for path in _files(directory) if path != SUMS]
    assert sorted(listed) == files
    for path, digest in listed.items():
        assert (directory / path).is_file(), path
        actual = hashlib.sha256((directory / path).read_bytes()).hexdigest()
        assert actual == digest, path


def test_generator_source_digest_matches_every_committed_notebook():
    """The generator's `SOURCE_SHA256` is the digest of every set's `Compat.lean`.

    The generator is read as text, never imported or run.
    """
    text = (COMPAT / "generate.py").read_text(encoding="utf-8")
    [digest] = re.findall(r'^SOURCE_SHA256 = "([0-9a-f]{64})"$', text, re.MULTILINE)
    for name in COMPAT_SETS:
        notebook = COMPAT / "records" / name / "Compat.lean"
        assert hashlib.sha256(notebook.read_bytes()).hexdigest() == digest, name


@pytest.mark.parametrize("name", COMPAT_SETS)
def test_record_set_states_its_provenance(name):
    """Each set says where its wheel came from, whether it can be fetched, and when.

    The release status is dated, because a status can change after generation.
    """
    provenance = json.loads(
        (COMPAT / "records" / name / "provenance.json").read_text(encoding="utf-8")
    )
    assert isinstance(provenance["source"], str) and provenance["source"]
    assert isinstance(provenance["retrievable"], bool)
    if not provenance["retrievable"]:
        assert isinstance(provenance["retrieval_note"], str)
        assert "\n" not in provenance["retrieval_note"]
    assert re.match(r"as of \d{4}-\d{2}-\d{2}, ", provenance["release_status"])


def test_derived_observation_is_its_frozen_source_with_the_documented_edit():
    """The foreign-recorder file differs from its source only by the README's edit."""
    envelope = json.loads(FROZEN_OBSERVATION.read_text(encoding="utf-8"))
    assert (_encoded(envelope) + "\n").encode() == FROZEN_OBSERVATION.read_bytes()
    envelope["observation"]["producer"]["payload"] = FOREIGN_PAYLOAD
    envelope["observation_sha256"] = hashlib.sha256(
        _encoded(envelope["observation"]).encode()
    ).hexdigest()
    assert (_encoded(envelope) + "\n").encode() == DERIVED_OBSERVATION.read_bytes()


def _markers() -> tuple[str, ...]:
    """The forbidden markers, plus this machine's home and user name in a path.

    The user name is searched for only where it names a machine: as a path
    component, with either slash, or an address (`user@`). As a bare word it
    could be ordinary text (CI's user is `runner`, and frozen notes use that
    word), so it is never searched for alone.
    """
    user = getpass.getuser()
    home = str(Path.home())
    named = (f"/{user}/", f"\\{user}\\", f"{user}@") if user else ()
    return FORBIDDEN + named + ((home,) if home not in ("", "/") else ())


def _contents(root: Path):
    """Yield (label, bytes) for each file git lists under `root`, and its wheels'."""
    for name in _files(root):
        path = root / name
        data = path.read_bytes()
        yield name, data
        if path.suffix == ".whl":
            with zipfile.ZipFile(path) as wheel:
                for member in wheel.namelist():
                    yield f"{name}!{member}", wheel.read(member)


@pytest.mark.parametrize("root", [COMPAT, SAMPLE_PROVIDER], ids=["compat", "provider"])
def test_compat_fixtures_hold_no_machine_specific_text(root):
    """No fixture names a home, a temporary directory, a drive, a server or a user."""
    markers = [marker.encode("utf-8") for marker in _markers()]
    found = [
        (label, marker.decode("utf-8"))
        for label, data in _contents(root)
        for marker in markers
        if marker in data
    ]
    assert found == []
