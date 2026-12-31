import Mathlib.Topology.Instances.Real.Lemmas
import Mathlib.Tactic.Linarith

/-!
# A bound without a maximum

A continuous function on $[0,1]$ attains a maximum. What changes if we remove the right endpoint?

Take $f(x) = x$ on $[0,1)$. The number $1$ is an upper bound, but no point in the interval reaches it.
-/

/-- The identity function is continuous on the half-open interval. -/
theorem identity_continuous : ContinuousOn (fun x : ℝ => x) (Set.Ico 0 1) := by
  exact continuous_id.continuousOn

/-- Every value lies between zero and one. -/
theorem identity_bounded (x : ℝ) (hx : x ∈ Set.Ico (0 : ℝ) 1) :
    0 ≤ x ∧ x ≤ 1 := by
  exact ⟨hx.1, le_of_lt hx.2⟩

/-- Halfway from $x$ to $1$ is a larger point, still inside the interval. -/
theorem midpoint_step (x : ℝ) (hx : x ∈ Set.Ico (0 : ℝ) 1) :
    (x + 1) / 2 ∈ Set.Ico (0 : ℝ) 1 ∧ x < (x + 1) / 2 := by
  obtain ⟨h₀, h₁⟩ := hx
  constructor
  · constructor
    · linarith
    · linarith
  · linarith

/-- The midpoint contradicts any claim that a point is greatest. -/
theorem no_maximum : ¬ ∃ x ∈ Set.Ico (0 : ℝ) 1, ∀ y ∈ Set.Ico (0 : ℝ) 1, y ≤ x := by
  rintro ⟨x, hx, greatest⟩
  obtain ⟨inside, larger⟩ := midpoint_step x hx
  exact (not_le_of_gt larger) (greatest _ inside)
