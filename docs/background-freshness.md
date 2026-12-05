# Background saved-result verification

The live notebook and linked-notebook HTTP reads return saved source and
historical proof verdicts while freshness is checked. They do not wait for
toolchain hashing, project-source traversal or dependency Git status. This
changes request scheduling, not fingerprint v6 or independent kernel authority.

## Request and result lifecycle

1. The ordinary snapshot build uses deferred `Fingerprints`. It collects the
   exact import tuples needed by saved claims and provider cards without doing
   any fingerprint I/O. Source-matching claims are Unverified with **Checking
   freshness**. A definite source mismatch, carried claim or failed fresh check
   stays stale. Saved evidence/decisions/failures are uncompared; Pending does
   not enable candidate acceptance.
2. `service.freshness.BackgroundFreshness` computes those fingerprints in one
   service-owned worker. It invokes no renderer or provider callbacks. Identical
   pending reads coalesce. At most four notebook targets are retained, in FIFO
   order, so a linked notebook need not cancel the main notebook's comparison.
   Replacing a target's source or sidecars cancels/discards its old generation;
   excess targets are evicted and canceled.
3. Completed memos are frozen, so delivery cannot start a new synchronous scan
   for an unseen provider import. The next matching read rebuilds the snapshot
   from current service state and that memo. Local source/records/input-map
   metadata guards reject generation changes; these signatures never enter a
   persisted identity and never establish input equality.
4. A completion is consumed once and includes a UTC `compared_at` timestamp.
   Both monotonic and wall-clock ages must lie between zero and two seconds;
   an old result or clock reversal is discarded, returning Pending and
   requesting a new scan. The second clock also rejects a completion retained
   across whole-host sleep. This negative expiry prevents a suspended client
   from consuming an arbitrarily old Current result. Age never makes a result
   match. The worker's completed scan remains a sample, not a continuous
   filesystem guarantee.
5. Subsequent refreshes request new comparisons. The UI polls at one second
   while checking and four seconds otherwise, so currency deliberately cycles
   through Pending on revalidation. Source remains readable throughout.

There is no worker for a snapshot that requests no fingerprint. Nested-project
links retain their existing not-compared behavior. Closing cancels queued/active
generations and joins outside locks within the service close budget.
Cancellation reaches source walks and read chunks, interruptible Git lock
waits, Git child process groups, and captured-input inventories, descriptors,
byte reads and final consistency guards. Interrupted Git cleanup kills its
session even when the leader already exited but a descendant holds a pipe.

The synchronous `snapshot()`/`linked()` default remains available for CLI and
direct consumers. HTTP passes `background=True`. Check, view and directive
actions retain their existing behavior; candidate acceptance still performs
synchronous source/environment validation. No source, record or input map is
written by background verification. Unsupported provenance and Lake build
inputs remain Unverified; links inside the installed toolchain are compared by
their target.

## Validation and measured response cost

Deterministic barrier tests require the real HTTP read to return while its
fingerprint function is blocked. They cover pending coalescing, replaced source
and sidecars, ignored late completion, old completion expiry, suspend/clock reversal, single-worker
target queuing, close during preliminary work, thread startup/fingerprint
failure, frozen unknown imports, canceled Git locks and descendant cleanup.
Renderer tests cover initial Pending, completion and periodic revalidation
without making the source inert. The native toolchain-only positive control
also requires Pending to become Current after a genuine checked-input match.

The [actual HTTP measurement](background-freshness-http.json) used a real saved
Lean notebook with a 12,958-file / 2.723 GB captured input map. In a fresh Python
process on the shared eight-CPU Mac, the first authenticated `/api/notebook`
response returned in **74.5 ms**, with the saved checked verdict visible and
`current: null`. Background verification completed and was delivered after
**8.75 seconds**; that older saved record was marked stale. The source
and both sidecars were byte-identical before and after the read.

The machine was heavily contended (reported load averages 179.55 / 139.13 /
84.83), OS caches were not flushed, and the fixture is one small notebook with
no optional provider. This measures the local HTTP response, not VS Code's
complete opening path or a representative Mathlib/provider-heavy notebook.
The original [isolated verifier timing](freshness-first-open-isolated.json)
remains separate: background scheduling does not eliminate its byte reads.
Further qualification should include large notebooks, optional-provider reader
cost, Mathlib and multiple simultaneous previews.

A [second actual HTTP measurement](background-freshness-http-verified.json) used
the genuinely checked result produced by the successful native positive control.
The saved source and 2.723 GB input map were unchanged. The first response took
**9.85 ms**, with the checked verdict historical and currency Unverified; after
**8.13 seconds** of background comparison/polling it became **Current**. Source
and sidecars stayed byte-identical. This fresh process used the updated
old-reader runtime, unflushed OS caches and a shared eight-CPU Mac at load 18.53;
it is not a quiet-host, cold-disk or end-to-end editor timing. The recorded
0.1-second polling interval differs from the renderer's one-second pending poll.

The local repeat of the independent Lean check itself timed out on the busy
Mac before exercising the background path (capture 51 s, read 97 s,
reference report 288 s). The earlier genuine positive control passed; the
stored-proof HTTP comparison above reruns no Lean. Subsequently, isolated
[workflow 47393755085](https://github.com/gimlelabs/glitnir/actions/runs/47393755085)
passed all four gates on `39c22f64805eade2180fce5e1dcd1a87e693d5ba`, including
all **110 native Lean tests in 44m40s**. That run exercises the full background
path after the completion-expiry fixes. Required CI must also pass on the final
rebased PR head before merging.

The correctness, lifecycle and responsiveness panel found one implementation
cleanup bug: an exited Git leader could leave a pipe-holding descendant alive
after cancellation. A failing regression reproduced it; interrupted cleanup now
kills the entire process group independently of leader status. The panel's
design findings also led to negative completion expiry, cancellation through
preliminary work, bounded distinct-target queuing and fingerprint-only workers.

The final lifecycle pass also found that monotonic-only expiry did not bound
whole-host suspension. Both completion clocks now reject missing, negative or
expired ages. All three suspend/reversal regressions failed before this change
and passed afterward; the lifecycle reviewer cleared the fix.
