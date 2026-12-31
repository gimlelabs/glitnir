"""Offline conformance tests for draft wire examples. Never authorize a proof."""

import copy
import hashlib
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).parent


def read_unique(pairs: list[tuple[str, object]]) -> dict[str, object]:
    """Reject duplicate keys at any depth, including escaped duplicates."""
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate key")
    return result


def decode(raw: str) -> object:
    """Require the canonical bytes of the restricted JSON profile."""
    value = json.loads(raw, object_pairs_hook=read_unique)
    if json.dumps(value, sort_keys=True, separators=(",", ":")) != raw:
        raise ValueError("Noncanonical JSON")
    return value


class ContractTest(unittest.TestCase):
    """Check independent wire examples, including expected refusals."""

    def setUp(self) -> None:
        """Load the same artifacts used by the backend, API and worker reviewers."""
        schema = json.loads(
            (ROOT / "schema.json").read_bytes(), object_pairs_hook=read_unique
        )
        Draft202012Validator.check_schema(schema)
        self.validator = Draft202012Validator(schema)
        self.vectors = json.loads(
            (ROOT / "vectors.json").read_bytes(), object_pairs_hook=read_unique
        )

    def test_manifests(self) -> None:
        """Pin the digest of each exact manifest and reject malformed alternatives."""
        for case in self.vectors["manifests"]:
            raw = case["canonical"]
            self.validator.validate(decode(raw))
            digest = hashlib.sha256(b"glitnir.goal/v1\0" + raw.encode()).hexdigest()
            self.assertEqual(digest, case["goal_id"])
        for case in self.vectors["invalid_encoding"]:
            with self.subTest(case=case["reason"]), self.assertRaises(ValueError):
                decode(case["raw"])

    def test_wire_records(self) -> None:
        """Closed shapes reject unsupported policies and incomplete evidence."""
        for obj in self.vectors["records"].values():
            self.validator.validate(obj)
        for case in self.vectors["invalid_records"]:
            with self.subTest(case=case["reason"]):
                self.assertFalse(self.validator.is_valid(case["record"]))

    def test_bindings(self) -> None:
        """Ensure the example records describe one coherent success."""
        authorization, attempt, receipt = [
            self.vectors["records"][key]
            for key in ("authorization", "attempt", "receipt")
        ]
        manifest = self.vectors["manifests"][0]
        self.assertEqual(authorization["goal_id"], manifest["goal_id"])
        self.assertEqual(authorization["action"], "approve")
        for key in ("owner", "scope", "goal_id", "generation", "authorization_id"):
            self.assertEqual(attempt[key], authorization[key])
        self.assertEqual(receipt["assignment"], attempt)
        self.assertEqual(receipt["status"], "verified")
        self.assertEqual(
            receipt["challenge_sha256"],
            decode(manifest["canonical"])["challenge_sha256"],
        )

    def test_ineligible_receipts(self) -> None:
        """Valid shapes cannot override the trusted assignment or policy."""
        for case in self.vectors["ineligible"]:
            with self.subTest(case=case["reason"]):
                selected = self.vectors["manifests"][case["manifest"]]
                manifest = json.loads(selected["canonical"])
                expected = dict(
                    self.vectors["records"]["attempt"], goal_id=selected["goal_id"]
                )
                candidate = copy.deepcopy(self.vectors["records"]["receipt"])
                candidate["assignment"] = {
                    **expected,
                    **case.get("assignment_override", {}),
                }
                candidate.update(case.get("receipt_override", {}))
                self.validator.validate(candidate)
                self.assertFalse(
                    candidate["assignment"] == expected
                    and candidate["challenge_sha256"] == manifest["challenge_sha256"]
                    and set(candidate["used_axioms"])
                    <= set(manifest["policy"]["permitted_axioms"])
                )


if __name__ == "__main__":
    unittest.main()
