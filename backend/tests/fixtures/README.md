# Test fixtures

These files are inputs for the backend regression suite, not installable example
projects or proof certificates.

- `ordinary/` and `project_checking/` exercise ordinary Lean source inspection
  and independent kernel checking, including intentionally forged imports.
- `project_checking/ReaderStartupBaseline.lean` is the frozen reader before the
  startup optimization, copied byte for byte from the
  [archived source](https://github.com/gimlelabs/glitnir-archive-2026-12-07/blob/de2af9fff475135f25c1a3c8fa455a3803c84732/backend/src/glitnir/lean/ProjectRead.lean).
  The reader startup tests pin its SHA-256 and compare it with the installed reader.

Fixtures for Forseti notebooks, saved evidence and the pinned release origin live
in the private provider repository. Large external notebook corpora are optional
integration inputs and are not included in this repository.
