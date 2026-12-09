/-!
# Sums of odd numbers

The sums $1$, $1 + 3$, $1 + 3 + 5$ and $1 + 3 + 5 + 7$ of the first odd
numbers are $1$, $4$, $9$ and $16$: perfect squares. This notebook defines that
running sum, states the pattern for every $n$, compares the sums with powers of
two, and looks at their remainders on division by $4$.

## Definition and first values

Write $S(n)$ for the sum of the first $n$ odd numbers, so that $S(0) = 0$ and
$S(n + 1) = S(n) + (2n + 1)$. In Lean, $S$ is the function `oddSum`. The two
claims below record its first four values and the step from $n$ to $n + 1$.
-/

/-- $S(n)$, the sum of the first $n$ odd numbers $1 + 3 + \dots + (2n - 1)$. -/
def oddSum : Nat → Nat
  | 0 => 0
  | n + 1 => oddSum n + (2 * n + 1)

/-- The first four values: $S(0) = 0$, $S(1) = 1$, $S(2) = 4$ and $S(3) = 9$. -/
theorem oddSum_first_values :
    oddSum 0 = 0 ∧ oddSum 1 = 1 ∧ oddSum 2 = 4 ∧ oddSum 3 = 9 := by
  decide

/-- One step adds the next odd number: $S(n + 1) = S(n) + (2n + 1)$. -/
theorem oddSum_succ (n : Nat) : oddSum (n + 1) = oddSum n + (2 * n + 1) := by
  rfl

/-!
## The sums are squares

The next claim says that the pattern of the first values continues for every
$n$.
-/

/-- The sum of the first $n$ odd numbers is $n$ squared: $S(n) = n \cdot n$. -/
theorem oddSum_eq_square (n : Nat) : oddSum n = n * n := by
  induction n with
  | zero => rfl
  | succ k ih =>
    calc oddSum (k + 1) = oddSum k + (2 * k + 1) := oddSum_succ k
      _ = k * k + (2 * k + 1) := by rw [ih]
      _ = (k + 1) * (k + 1) := by
        rw [Nat.add_mul, Nat.mul_add, Nat.mul_one, Nat.one_mul]
        omega

/-!
### How the proof goes {fold}

The proof is an induction on $n$ that uses the step formula from the first
section.

For $n = 0$ both sides are $0$. For the step from $k$ to $k + 1$, the step
formula gives $S(k + 1) = S(k) + (2k + 1)$, and the induction hypothesis
replaces $S(k)$ by $k^2$. The identity $k^2 + (2k + 1) = (k + 1)^2$ then turns
the claim for $k$ into the claim for $k + 1$.

## Comparison with powers of two

Powers of two eventually grow faster than squares. The next claim says that
from $n = 4$ on, the sum $S(n)$ is at most $2^n$.
-/

/-- For every $n \ge 4$, the sum of the first $n$ odd numbers is at most $2^n$:
$S(n) \le 2^n$. -/
theorem oddSum_le_two_pow (n : Nat) (h : 4 ≤ n) : oddSum n ≤ 2 ^ n := by
  sorry

/-!
### Small cases {fold}

At $n = 4$ the two sides are equal: $S(4) = 16 = 2^4$.

At $n = 5$ they are $25$ and $32$, and at $n = 6$ they are $36$ and $64$. The
bound fails at $n = 3$, where $S(3) = 9$ and $2^3 = 8$, which is why the claim
starts at $4$. From one $n$ to the next, the left side grows by $2n + 1$ while
the right side doubles.

## Remainders on division by four

The last claim is about the remainder of $S(a) + S(b)$ on division by $4$. Its
argument relies on a fact about squares that this notebook does not prove:
every square leaves remainder $0$ or $1$ on division by $4$. That fact is
stated next, without a proof, and the claim after it combines it with the
formula $S(n) = n^2$.
-/

/-- Every square leaves remainder $0$ or $1$ on division by $4$. -/
axiom square_mod_four (n : Nat) : n * n % 4 = 0 ∨ n * n % 4 = 1

/-- A sum $S(a) + S(b)$ never leaves remainder $3$ on division by $4$. -/
theorem oddSum_add_mod_four (a b : Nat) : (oddSum a + oddSum b) % 4 ≠ 3 := by
  rw [oddSum_eq_square a, oddSum_eq_square b]
  have ha := square_mod_four a
  have hb := square_mod_four b
  omega

/-!
### Why the remainder cannot be three {fold}

Two remainders, each $0$ or $1$, add up to $0$, $1$ or $2$.

By the formula for $S$, the sum $S(a) + S(b)$ equals $a^2 + b^2$. Each square
leaves remainder $0$ or $1$ on division by $4$, so their sum leaves remainder
$0$, $1$ or $2$, never $3$. This is the first step of the classical fact that
no number of the form $4k + 3$ is a sum of two squares.
-/
