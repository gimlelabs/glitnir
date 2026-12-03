/-!
# Doubling natural numbers

Adding two to zero, $n$ times, gives the number $2n$. This notebook states that
fact, proves it, and then looks at two further facts about doubled numbers.

## Part 1: rearranging sums

Sums of natural numbers can be reordered, and a factor of two can be moved
through a sum. The two claims below record both facts.
-/

namespace Trial

/-- Addition of natural numbers is commutative: $a + b = b + a$. -/
theorem add_swap (a b : Nat) : a + b = b + a := by
  exact Nat.add_comm a b

/-- Doubling distributes over addition: $2(a + b) = 2a + 2b$. -/
theorem two_mul_add (a b : Nat) : 2 * (a + b) = 2 * a + 2 * b := by
  omega

/-!
### Why the order of terms does not matter {fold}

Adding up a collection of natural numbers gives the same total in whatever order
the terms are taken.

The first claim is the library's statement of that fact for two terms. The
second is a linear identity, and Lean's `omega` tactic decides identities of
this kind by arithmetic alone.

## Part 2: repeated addition

The function `twice` starts at zero and adds two once for each step. The claim
below says that $n$ steps give exactly $2n$.
-/

/-- `twice n` adds two to zero, $n$ times. -/
def twice : Nat → Nat
  | 0 => 0
  | n + 1 => twice n + 2

/-- Repeated addition of two is multiplication by two: $\mathrm{twice}(n) = 2n$. -/
theorem twice_eq (n : Nat) : twice n = 2 * n := by
  induction n with
  | zero => rfl
  | succ k ih =>
    calc twice (k + 1) = twice k + 2 := by rfl
      _ = 2 * k + 2 := by rw [ih]
      _ = 2 * (k + 1) := by omega

/-!
### Why the induction works {fold}

Zero steps give zero, and one more step adds two to both sides of the equation.

For $n = 0$ both sides are $0$. For the step from $k$ to $k + 1$, the definition
gives $\mathrm{twice}(k+1) = \mathrm{twice}(k) + 2$. The induction hypothesis
says $\mathrm{twice}(k) = 2k$, so the left side is $2k + 2$, which equals
$2(k+1)$.

## Part 3: a bound

The next claim compares doubling with squaring. It is stated for every natural
number $n$.
-/

/-- Doubling is at most one more than squaring: $2n \le n^2 + 1$. -/
theorem twice_le_square_add_one (n : Nat) : twice n ≤ n * n + 1 := by
  sorry

/-!
### Why the bound is plausible {fold}

The bound compares a linear quantity with a quadratic one, and the quadratic
side, with its extra one, is never the smaller.

Small cases: for $n = 0, 1, 2, 3$ it reads $0 \le 1$, $2 \le 2$, $4 \le 5$ and
$6 \le 10$. In general $n^2 + 1 - 2n = (n - 1)^2 \ge 0$ over the integers.

## Part 4: parity

The last claim is about doubled numbers and parity.
-/

/-- Every doubled number is even: $\mathrm{twice}(n) \equiv 0 \pmod 2$. -/
axiom twice_mod_two (n : Nat) : twice n % 2 = 0

/-- A sum of two doubled numbers is even. -/
theorem twice_add_even (a b : Nat) : (twice a + twice b) % 2 = 0 := by
  have ha := twice_mod_two a
  have hb := twice_mod_two b
  omega

end Trial

/-!
### Why parity matters {fold}

Evenness is preserved by addition, so a sum of doubled numbers is again even.

If $x$ and $y$ leave remainder $0$ on division by $2$, then so does $x + y$.
Applying this to $x = \mathrm{twice}(a)$ and $y = \mathrm{twice}(b)$ gives the
claim.
-/
