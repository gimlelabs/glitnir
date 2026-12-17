/-! # Why is the sum of two odd numbers even?

Imagine five blue dots and three gold dots. Pair up each colour.
One blue dot and one gold dot are left over. Together they make the fourth pair.

Every odd number has pairs plus one extra dot. If we start with a pairs
and b pairs, the extra dots make one more pair. Lean asks us to find
the total number of pairs, k. We choose k = a + b + 1.
-/

theorem odd_sum_even (a b : Nat) :
    ∃ k : Nat, (2 * a + 1) + (2 * b + 1) = 2 * k := by
  refine ⟨a + b + 1, ?_⟩
  omega

/-! ## Try it with your agent

Give your coding agent this prompt.

Prove that an odd number plus an even number is odd.
Explain why in plain English above the new proof.
-/
