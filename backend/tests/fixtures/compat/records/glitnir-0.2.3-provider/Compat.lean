/-!
# Compatibility notebook

This notebook pins what earlier Glitnir builds saved for it. It states
$1 + 1 = 2$ and a few neighbours, and has a sibling, [Other](Other.lean).

![Figure](assets/figure.png)

## Saved statuses {fold}

Each declaration below carries the status a project check must report for it.
-/

/-- Proved by a tactic block. -/
theorem checked_claim : 1 + 1 = 2 := by
  decide

-- @view samplebox checked_claim
-- @evidence samplecount checked_claim

/-- Left open on purpose. -/
theorem admitted_claim : 2 + 2 = 4 := by
  sorry

/-- The one assumption `assumed_claim` uses. -/
axiom compat_axiom : ∀ n : Nat, n + 0 = n

/-- Proved only from `compat_axiom`. -/
theorem assumed_claim : (3 : Nat) + 0 = 3 := by
  exact compat_axiom 3

-- @decide sample_goal : sample True

example : 2 * 3 = 6 := by
  decide

example : Nat := 7
