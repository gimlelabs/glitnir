/-! # Reusing facts in nested branches

Given a proof of `P`, a proof of `Q`, and either `R` or `S`, we can
choose a branch for each half of a conjunction. Follow the nested
bullets to see where each assumption is used.
-/

theorem keep_left {P Q : Prop} (h : P ∧ Q) : P := h.1

theorem distribute_cases {P Q R S : Prop} (hp : P) (hq : Q)
    (cases : R ∨ S) : ((P ∧ R) ∨ (P ∧ S)) ∧ ((Q ∧ R) ∨ (Q ∧ S)) := by
  have known : P ∧ Q := ⟨hp, hq⟩
  constructor
  · cases cases with
    | inl hr =>
      left
      constructor
      · exact keep_left known
      · exact hr
    | inr hs =>
      right
      constructor
      · exact known.1
      · exact hs
  · cases cases with
    | inl hr =>
      left
      constructor
      · exact known.2
      · exact hr
    | inr hs =>
      right
      constructor
      · exact known.2
      · exact hs
