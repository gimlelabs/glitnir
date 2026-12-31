/-! # Two rows of seats

A theatre has two rows with the same number of seats. If each row
has $n$ seats, we can count them by adding or by doubling.
-/

theorem seats_in_two_rows (n : Nat) : n + n = 2 * n := by
  rw [Nat.two_mul]

/-! ## Add a seat to each row

How many seats do we gain? Use the first result with $n + 1$ seats
per row, then expand the product.
-/

theorem extra_seats (n : Nat) : (n + 1) + (n + 1) = 2 * n + 2 := by
  rw [seats_in_two_rows]
  rw [Nat.mul_add]
