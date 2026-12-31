# Immutable goals • checkpoint A

**Draft for review.** Glitnir owns formal targets and verification. Odin schedules
proof attempts. The editor change in this phase fixes saved goals and protected
statements. The records here describe a future, separately negotiated capability.
No verifier currently grants a result from these examples.

| Label | Evidence required |
|---|---|
| Goal checked | Ordinary saved-file check, matching name, canonical type and captured environment, complete fresh evidence for the goal and its prerequisites. The type includes reachable local definitions. The editor trusts local records and has no independent challenge. |
| Goal verified | An authorized frozen challenge, matching target and definitions, allowed assumptions and every required kernel check on the same sealed solution. Historical evidence remains dated and scoped to that version. |
| Verified in current revision | Goal verified plus authenticated source-to-export provenance and a fresh complete check of the exact saved revision, inputs and selected declaration. Dirty, stale, partial or unverified inputs withhold this label. |

## Interchange

[JSON Schema](schema.json) defines the closed shapes. [Vectors](vectors.json)
use synthetic digests and identifiers. The first manifest, authorization, attempt
and successful receipt form a single example. Rejection and unavailability are
alternative outcomes. No sample contains a real proof or a credential.

For each `ineligible` vector, select the zero-based manifest index and substitute
its goal ID into the trusted example attempt. Copy this assignment into the
example verified receipt. Apply the two optional shallow overrides to the
receipt's assignment and receipt respectively. The resulting document must
pass shape validation and fail eligibility against the unmodified assignment
and selected policy.

1. Negotiate `glitnir.goal/v1`, the wrapper, policy, toolchain revision, required
   kernels and verifier role. Keep `glitnir.headless/v1` for ordinary checks.
   Unsupported combinations return unavailable. Never downgrade a goal job.
2. **Freeze** takes an approved specification and policy. Initially accept exactly
   one fully consumed, closed Lean expression of type Prop in a fixed Init context.
   Reject extra commands, unresolved variables, admissions in the proposition or
   its data, hidden assumptions and name conflicts. Allocate the names in the
   schema before hashing, inside a fresh module per goal. Lean names are arrays
   of string components. Define `Goal.target : Prop` with that expression and
   declare `Goal.answer : Goal.target`. Only the challenge proof may be a hole.
   Require a single target and zero definition holes. The owner inspects the
   elaborated challenge before approving it.
3. Hash the exact challenge export bytes and the exact logical baseline record
   separately with SHA-256. For this wrapper the baseline record is canonical
   JSON with keys `imports` (exactly `["Init"]`), `options` (empty object),
   `revision` (manifest revision) and `specification_sha256` (SHA-256 of
   UTF-8 input after CRLF-to-LF conversion, without trimming). Always transfer
   the registered bytes. Exclude host paths, platform binaries, time and run IDs.
4. Serialize the manifest as UTF-8 without BOM, whitespace or trailing newline.
   Keys sort recursively by ASCII byte order. Preserve array order. The closed
   manifest vocabulary contains only ASCII strings needing no escaping,
   arrays and objects. Reject duplicate keys before decoding into a map,
   unknown fields or versions, extra escapes and noncanonical bytes. Re-encode
   and compare bytes. Compute the lowercase hexadecimal SHA-256 of the ASCII
   bytes `glitnir.goal/v1`, one zero byte, then those exact manifest bytes.
   Any changed policy or challenge creates a successor requiring fresh approval.
5. **Verify** takes a trusted assignment and sealed submission. Retrieve the
   registered challenge and baseline by the assigned goal ID. Verify all digests
   and the authorized scope. The submission is the exact UTF-8 proof term bytes.
   The source digest binds the complete LF-normalized generated module. The
   trusted wrapper inserts only the parsed term at the proof hole. Refuse any
   conflicting target, module, policy or input supplied by the prover.

## Authority and state

Store blobs and approvals outside the agent's writable checkout and sidecars.
Local use stays offline, including retries. Sharing requires an explicit action.
Restrict the agent to submitting data. An unrestricted process with the owner's
filesystem access requires a separate protected verifier identity. Only trusted
installations and approved build digests may attest. Authenticity comes from
the protected local service or authenticated, enrolled verifier channel.
A well-formed JSON object alone cannot establish identity or authority.

Approval is an append-only event for an owner, scope, goal and generation.
A trusted transaction locks the current selection, checks the expected generation
and advances it on approval, revocation or replacement. Supersede or revoke events
reference the old approval ID and generation. A replacement gets a new approval ID
and generation. The scheduler binds the active approval before dispatch. Store
immutable assignment bytes by check ID. Each attempt binds one submission.
A retry after unavailability gets a fresh check ID under the same attempt and
unchanged submission. Changing proof bytes requires a new attempt.

| From | Permitted next state |
|---|---|
| queued | running, cancelled, superseded, unavailable |
| running | verified, rejected, unavailable, cancelled, superseded |
| Any other state | Terminal for that check ID |

Apply transitions atomically once. A successful transition requires a receipt
from the assigned verifier, an exact assignment match, current authorization,
active generation, trusted build, matching registered challenge and complete
evidence. Re-evaluate those bindings when reusing results. An identical
redelivery is idempotent. Reject conflicting or late results. Preserve
history without advancing a successor. Only an independently verified root
can close a study. Child success, legacy receipts and a matching display
string cannot do so.

## Mathematical checks

Follow the pinned [Lake comparison driver](https://github.com/leanprover/lean4/blob/v4.36.0/src/lake/Lake/CLI/Check.lean)
and [Lean export replay](https://github.com/leanprover/lean4/blob/v4.36.0/src/LeanChecker.lean).
The `lean-4.36-export/v1` profile is Lean's newline-delimited JSON export.
Independently require the first metadata record to identify `lean4export`
3.1.0, format 3.1.0 and the pinned Lean version and revision. Reject missing,
duplicate or mismatched metadata. Use disjoint sandboxed builds, stop writers
and seal the exports under verifier control. Replay the challenge independently,
permitting the designated theorem placeholder only after checking its type and
definition closure. Require the exact fully qualified theorem, primitive and quotient roots,
transitive definitions and permitted axiom declarations. Allow local binder
renaming under comparator equality. Exclude conversion-only adapters.
Reject a reachable admission or axiom outside policy. Reconcile target-rooted
axiom dependencies with Glitnir's independent replay, including module origin.
Record only actually used axioms, sorted and unique. The empty policy permits
none. Replay the very same solution digest with every required kernel, including
quotient checks. Bind all stage outputs to that digest and job inside the verifier.
Archive the authenticated source, inputs, artifact and export chain by provenance
digest when available. Null provenance permits historical mathematical evidence only.

Reject a definite mismatch, forbidden axiom or invalid proof. A definitive
Lean elaboration error before export binds the assignment and source without
inventing a solution digest. Missing tools,
lost isolation, incomplete output, timeout and unsupported inputs confer no
success. Never send these failures back as an instruction to invent another proof.

## Proposed qualification limits

Per standalone check, cap the specification and proof at 64 KiB each, the
manifest at 16 KiB, each export at 512 MiB and total scratch at 8 GiB.
For local macOS verification, require sampled aggregate RSS and the conservative
peak estimate to stay within the 8 GiB acceptance budget. Brief physical
overshoot is possible. Require hard memory containment for hosted untrusted
jobs. See [Checkpoint B](checkpoint-b.md#local-memory-policy) for the controls.
Abort at 600 seconds wall time. Target p95 at most
300 seconds cold and 60 seconds warm on each supported platform. Measure both
before enabling this capability. Remove scratch on termination. Retain active
or referenced artifacts until explicit deletion and unreferenced blobs for at
most 30 days. An absent artifact prevents reuse. Owner deletion overrides retention.

## Review and next gates

Run `node --test extension/test/goal-contract.test.cjs` for the portable digest
check. Run `python docs/immutable-goals/check_vectors.py` with a Draft 2020-12
capable `jsonschema` installation for the standalone conformance tests.
The schema checker is a review tool outside the Glitnir runtime. Test identical
files on macOS and Linux and import these vectors into API and client contract
tests before rollout.

- **A1 and A2** reproduce the scoped numeral regression and correct editor
  selection, protection, migration and stale actions. See the [guide](../guide.md#follow-a-research-goal).
- **A3** proposes the contract above for owner review. The schema checks shape.
  The verifier and scheduler must enforce all relational and mathematical rules.
- **B1–B6** implement a separate opt-in verifier for approved standalone Init
  challenges, export comparison, independent replay and private local history.
  See the [installation and qualification procedure](checkpoint-b.md).
  Qualification is still required on each platform.
- **After qualification** integrate Odin in shadow mode before
  changing completion, reuse or publication. Saved project theorems need a
  separate policy for exact binders, builds and revision provenance.
