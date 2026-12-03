# Lean extension 0.2 release evidence

The 0.2 decision is whether to ship proof explanations as an **optional pilot**.
The independent project check remains the only proof authority. An explanation
card is authored prose; recorded goals describe one Lean observation of saved
source and are shown with their freshness state.

## Reader comparison

Three agents separately reviewed the same public examples on 2026-11-30, in
reader UX, Lean correctness, and product UX roles. The example source was the
same as commit `0d5f43c`. Their findings are synthesized below; no human
reader participated. They compared the existing Counter and Dissipative proofs
with the annotated examples using these reading tasks:

| Task | Existing proof | Annotated proof | Finding |
| --- | --- | --- | --- |
| Find the recurrence fact and the use of the induction hypothesis in `ticks_eq_double` | `skills/glitnir-notebooks/assets/counter-example/counter/Counter.lean`, lines 21–30: follow the `calc` chain and its lemma references. | `lean-extension/Examples/Counter.lean`, lines 25–36: the recurrence and induction-step cards point to the corresponding source; observation can display the typed `hStep`. | Clearer route for readers unfamiliar with the `calc` block. The full `calc` chain still requires Source. |
| Explain why the energy derivative is `-rate * x t ^ 2` | `extension/test/fixtures/Dissipative.lean`, lines 41–47: interpret `pow`, `div_const`, `congr_deriv`, `simp`, and `ring`. | `lean-extension/Examples/Dissipative.lean`, lines 40–48: two cards separate differentiation from vector-field substitution. | The cards explain the local calculation. The original theorem docstring already states its result. |
| Locate why energy is antitone and where `energy_falls` is used | Existing Dissipative prose at lines 51–55 and proof at lines 58–65. | Annotated Dissipative sign card points to its annotation at line 63; Source uses `energy_falls` at line 65. | Easier local navigation; the original prose already gives the high-level argument. |

The authoring cost is two wrappers and an explicit local `have` in Counter,
plus three wrappers in Dissipative. Readers still need theorem headers for
formal assumptions and Source for the exact cross-theorem use of
`energy_falls`. The cards do not claim a machine-derived dependency graph.

This is a code and reading walkthrough by agents, **not a measured reader
study with human participants**. The current examples are also imperfect A/B
fixtures: annotated Counter adds introductory
prose and drops the original theorem docstrings; annotated Dissipative drops
the original view and simulation directives. These differences could affect
preferences independently of the explanation cards. The review supports an
opt-in pilot and a claim of easier proof navigation in these examples. It does
not support a claim that readers understand proofs faster or more accurately.
A future measured study should use matched prose and directives, present the
three tasks in counterbalanced order, and record answer accuracy, time, source
openings, and confusion between observation and proof status.

## Runtime observations

One local macOS arm64 run used Lean 4.35.0 and a clean Counter project with a
separate empty replay cache. These are wall-clock samples, not service-level
guarantees:

| Counter operation | First run | Repeat with the same inputs |
| --- | ---: | ---: |
| Package and notebook build | 4.3 s | — |
| Explicit proof trace | 17.5 s | 16.3 s |
| Sampled input comparison | 8.5 s | 8.5 s |
| Independent project check | 131.2 s | 32.0 s |

Both traces were ready, both comparisons matched, and both checks returned
`checked_snapshot` for all three Counter theorems. The second check reused the
same run's import replay cache; the theorem's own declarations were replayed
again. Authored explanation cards render from saved source without any of
these operations.

The current `lean-extension/Examples/Dissipative.lean` source was also measured
in a prepared Mathlib 4.35.0 project with prebuilt dependencies. Its SHA-256 was
`52dbc696837a984207d5ffa407c9cede8f1e65adfec9654a2e61eb0d7e7ee8e4`.
One trace took 215.3 s and recorded three explanation groups and 17 tactic
steps. The trace ran while a backend test suite was using the same machine, so
this is a loaded sample; an earlier frozen-input trace of a slightly different
annotated draft took 179 s. Input comparison matched in 70.8 s. The independent
check took 580.3 s, returned `checked_snapshot` for all three theorems, and
reused a prior replay of identical imports. Its own stages included 51 s of
capture, 128 s of reading, 85 s of compilation, 166 s of reporting, and 125 s
of replay. The earlier cold Mathlib check took 1,733 s, including 1,304 s to
replay imports once. These are individual samples on local macOS hardware; they
are not cross-platform benchmarks or a latency promise.

**Pilot latency decision:** our product judgment is to proceed only as an
opt-in 0.2 pilot; reader tolerance for these waits has not been measured. No
Lean run is needed to read authored cards. Recording and checking start on
explicit request, show stage and elapsed-time progress, and can be cancelled.
The saved observation avoids a new recording on reopen, but displaying its
goals can still wait for input comparison (71 s in this Mathlib sample).
After a dependency notification, a comparison that may have started earlier
is repeated before its goals are treated as current. This can require two
comparison waits without starting a new Lean recording.
Renderer and service tests exercise progress and cancellation. Large Mathlib
notebooks can wait minutes for a
trace and substantially longer for an independent check. The 0.2 release must
say so; a general low-latency reader claim needs further performance work.
