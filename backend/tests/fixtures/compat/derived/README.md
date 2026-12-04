# Derived fixtures

Files here are DERIVED from a frozen record set by one documented edit. No
Glitnir build wrote them, so they are not evidence of what any build saved.
Each exists to describe a case no available build can produce yet. Tests
check that each file is exactly its frozen source with the edit below applied,
so neither side can drift.

## `foreign-recorder-0.2.3/Compat.glitnir-observations.json`

Source: `../records/glitnir-0.2.3/Compat.glitnir-observations.json`.

The edit, applied by the controller of the 1.x contract work:

1. Read the envelope as JSON.
2. Set `observation.producer.payload` to `glitnir.explanation/v2`, a payload
   contract that no released recorder writes yet.
3. Set `observation_sha256` to the SHA-256 of `observation` encoded as the
   recorder encodes it: JSON with sorted keys, `ensure_ascii` off and the
   separators `,` and `:`, as UTF-8.
4. Write the envelope in that same encoding, followed by one newline. That
   encoding reproduces the frozen file byte for byte when nothing is changed.

It stands for an observation saved by a later recorder whose payload this
reader does not know. The observation command reports such a file as `stale`
("The proof recorder changed."), with its goals hidden, rather than as damaged
(`tests/test_known_contract_gaps.py`, `tests/test_compat_observation.py`). The
editor preview leaves it idle, without a misleading "invalid" message
(`tests/test_proof_steps.py`).

## Policy

A derived file is never edited by hand. To change one, change the edit
described here and the test that checks it in the same commit. The frozen
sets under `../records/` stay as their builds wrote them.
