import Opendex.Rules
namespace Opendex

/-! 0. isqrt is the floor square root -/
theorem isqrt_spec (n : Nat) : isqrt n * isqrt n ≤ n ∧ n < (isqrt n + 1) * (isqrt n + 1) :=
  ⟨Nat.sqrt_le n, Nat.lt_succ_sqrt n⟩

theorem isqrt_mono {a b : Nat} (h : a ≤ b) : isqrt a ≤ isqrt b := by
  unfold isqrt
  apply Nat.le_of_not_lt; intro hc
  have h1 : Nat.sqrt b + 1 ≤ Nat.sqrt a := by omega
  have h2 := Nat.mul_self_le_mul_self h1
  have h3 := Nat.sqrt_le a
  have h4 := Nat.lt_succ_sqrt b
  simp only [Nat.succ_eq_add_one] at h4
  omega

/-! 1-5. Score -/
theorem unlisted_zero (s : Stats) (h : ¬ listed s = true) : trendScore s = 0 := by
  simp [trendScore, h]

theorem listed_mono (s s' : Stats) (hl : listed s = true) (hb : s.buys1h ≤ s'.buys1h)
    (hs : s.sells1h ≤ s'.sells1h) (hq : s.liq ≤ s'.liq) : listed s' = true := by
  simp [listed, LIQ_MIN, TRADES_MIN, BUYS_MIN] at hl ⊢
  omega

theorem score_mono_vol (s : Stats) (v v' : Nat) (h : v ≤ v') :
    trendScore { s with vol1h := v } ≤ trendScore { s with vol1h := v' } := by
  have hl : listed { s with vol1h := v } = listed { s with vol1h := v' } := rfl
  unfold trendScore
  rw [hl]
  split
  · exact Nat.mul_le_mul_right _ (isqrt_mono h)
  · exact Nat.le_refl _

/-- Holds for all trade counts, including past the cap. listed can flip false → true; that only raises the score. -/
theorem score_mono_trades (s s' : Stats) (hv : s.vol1h = s'.vol1h) (hq : s.liq = s'.liq)
    (hb : s.buys1h ≤ s'.buys1h) (hs : s.sells1h ≤ s'.sells1h) : trendScore s ≤ trendScore s' := by
  unfold trendScore
  by_cases h : listed s = true
  · have h' := listed_mono s s' h hb hs (by omega)
    simp only [h, h', ite_true, hv]
    exact Nat.mul_le_mul_left _ (Nat.le_min.2 ⟨Nat.le_trans (Nat.min_le_left _ _) (by omega), Nat.min_le_right _ _⟩)
  · simp [h]

theorem score_mono_trades_below_cap (s s' : Stats) (hv : s.vol1h = s'.vol1h) (hq : s.liq = s'.liq)
    (hb : s.buys1h ≤ s'.buys1h) (hs : s.sells1h ≤ s'.sells1h) (_hcap : s'.buys1h + s'.sells1h ≤ TRADES_CAP) :
    trendScore s ≤ trendScore s' := score_mono_trades s s' hv hq hb hs

/-- Past the cap, more trades change nothing for a listed coin. (An unlisted coin with buys < BUYS_MIN can
    become listed by one more buy, which is a rise from 0, so the statement needs `listed s`.) -/
theorem trades_cap (s s' : Stats) (hl : listed s = true) (hv : s.vol1h = s'.vol1h) (hq : s.liq = s'.liq)
    (hb : s.buys1h ≤ s'.buys1h) (hs : s.sells1h ≤ s'.sells1h)
    (hcap : s.buys1h + s.sells1h ≥ TRADES_CAP) : trendScore s' = trendScore s := by
  have h' := listed_mono s s' hl hb hs (by omega)
  unfold trendScore
  have e1 : min (s.buys1h + s.sells1h) TRADES_CAP = TRADES_CAP := Nat.min_eq_right hcap
  have e2 : min (s'.buys1h + s'.sells1h) TRADES_CAP = TRADES_CAP := Nat.min_eq_right (by omega)
  simp only [hl, h', ite_true, e1, e2, hv]

theorem score_le_cap (s : Stats) : trendScore s ≤ isqrt s.vol1h * TRADES_CAP := by
  unfold trendScore
  split
  · exact Nat.mul_le_mul_left _ (Nat.min_le_right _ _)
  · exact Nat.zero_le _

theorem few_trades_zero (s : Stats) (h : s.buys1h + s.sells1h < TRADES_MIN) : trendScore s = 0 := by
  apply unlisted_zero
  simp [listed, TRADES_MIN] at h ⊢
  intro _ ; omega

/-! 6. Ranking -/
theorem before_irrefl (a : Nat × String) : ¬ before a a := by
  unfold before; intro h; rcases h with h | ⟨_, h⟩
  · omega
  · exact Std.lt_irrefl h

theorem before_trans {a b c : Nat × String} (h1 : before a b) (h2 : before b c) : before a c := by
  unfold before at *
  rcases h1 with h1 | ⟨e1, s1⟩ <;> rcases h2 with h2 | ⟨e2, s2⟩
  · left; omega
  · left; omega
  · left; omega
  · right; exact ⟨by omega, String.lt_trans s1 s2⟩

theorem before_asymm {a b : Nat × String} (h1 : before a b) (h2 : before b a) : False :=
  before_irrefl a (before_trans h1 h2)

/-- Entries with distinct mints are always strictly ordered one way or the other. -/
theorem rank_total (a b : Nat × String) (hm : a.2 ≠ b.2) : before a b ∨ before b a := by
  unfold before
  rcases Nat.lt_trichotomy a.1 b.1 with h | h | h
  · right; left; exact h
  · rcases Std.lt_trichotomy a.2 b.2 with s | s | s
    · left; right; exact ⟨h, s⟩
    · exact absurd s hm
    · right; right; exact ⟨h.symm, s⟩
  · left; left; exact h

/-- compareRank agrees with `before`: lt means a first, gt means b first, eq means same score and mint. -/
theorem compareRank_lt (a b : Nat × String) : compareRank a b = .lt ↔ before a b := by
  unfold compareRank before
  rcases Nat.lt_trichotomy b.1 a.1 with h | h | h
  · have := Nat.compare_eq_lt.2 h; simp [this, h]
  · have : compare b.1 a.1 = .eq := Nat.compare_eq_eq.2 h
    simp [this, h, Std.compare_eq_lt]
  · have := Nat.compare_eq_gt.2 h; simp [this]; omega

theorem compareRank_gt (a b : Nat × String) : compareRank a b = .gt ↔ before b a := by
  unfold compareRank before
  rcases Nat.lt_trichotomy b.1 a.1 with h | h | h
  · have := Nat.compare_eq_lt.2 h; simp [this]; omega
  · have : compare b.1 a.1 = .eq := Nat.compare_eq_eq.2 h
    simp [this, h, Std.compare_eq_gt]
  · have := Nat.compare_eq_gt.2 h; simp [this, h]

theorem compareRank_eq (a b : Nat × String) : compareRank a b = .eq ↔ a = b := by
  obtain ⟨a1, a2⟩ := a; obtain ⟨b1, b2⟩ := b
  unfold compareRank
  rcases Nat.lt_trichotomy b1 a1 with h | h | h
  · have := Nat.compare_eq_lt.2 h; simp [this]; omega
  · have : compare b1 a1 = .eq := Nat.compare_eq_eq.2 h
    simp [this, Std.compare_eq_iff_eq, h]
  · have := Nat.compare_eq_gt.2 h; simp [this]; omega

/-- Any two sorted (strictly ordered by rank) arrangements of the same list are equal. -/
theorem rank_deterministic (l₁ l₂ : List (Nat × String)) (hp : l₁.Perm l₂)
    (h1 : l₁.Pairwise before) (h2 : l₂.Pairwise before) : l₁ = l₂ :=
  List.Perm.eq_of_pairwise (fun _ _ _ _ h h' => (before_asymm h h').elim) h1 h2 hp

theorem rank_trichotomy (a b : Nat × String) : before a b ∨ a = b ∨ before b a := by
  by_cases hm : a.2 = b.2
  · rcases Nat.lt_trichotomy a.1 b.1 with h | h | h
    · right; right; left; exact h
    · right; left; exact Prod.ext h hm
    · left; left; exact h
  · rcases rank_total a b hm with h | h
    · exact Or.inl h
    · exact Or.inr (Or.inr h)

theorem sortRank_perm (l : List (Nat × String)) : (sortRank l).Perm l := List.mergeSort_perm _ _

/-- With distinct mints, sortRank returns a strictly rank-ordered list. -/
theorem sortRank_sorted (l : List (Nat × String)) (hd : (l.map Prod.snd).Nodup) :
    (sortRank l).Pairwise before := by
  have hle : (sortRank l).Pairwise (fun a b => ¬ before b a) := by
    unfold sortRank
    have := List.pairwise_mergeSort (le := fun a b => decide (¬ before b a))
      (fun a b c h1 h2 => by
        simp only [decide_eq_true_eq] at *
        intro hc
        rcases rank_trichotomy c b with h | h | h
        · exact h2 h
        · subst h; exact h1 hc
        · exact h1 (before_trans h hc))
      (fun a b => by
        simp only [Bool.or_eq_true, decide_eq_true_eq]
        by_cases h : before b a
        · right; exact fun h' => before_asymm h h'
        · left; exact h) l
    simpa using this
  have hp := (sortRank_perm l)
  have hd' : ((sortRank l).map Prod.snd).Nodup := (hp.map Prod.snd).nodup_iff.2 hd
  have hne := List.pairwise_map.1 hd'
  refine (hle.and hne).imp ?_
  intro a b ⟨h1, h2⟩
  rcases rank_total a b h2 with h | h
  · exact h
  · exact (h1 h).elim

/-! 7. Who may edit -/
theorem canEdit_sound (signer : String) (auths : List String) (h : canEdit signer auths = true) :
    signer ∈ auths ∧ signer ∉ shared ∧ signer ≠ "" := by
  simp [canEdit] at h
  exact ⟨h.2, h.1.2, h.1.1⟩

theorem canEdit_complete (signer : String) (auths : List String)
    (h : signer ∈ auths ∧ signer ∉ shared ∧ signer ≠ "") : canEdit signer auths = true := by
  simp [canEdit]
  exact ⟨⟨h.2.2, h.2.1⟩, h.1⟩

/-- A profile signer is never empty or shared, and is an authority or holds at least 0.1% of supply. -/
theorem mayEdit_sound (signer : String) (auths : List String) (bal sup : Nat) (h : mayEdit signer auths bal sup = true) :
    signer ≠ "" ∧ signer ∉ shared ∧ (signer ∈ auths ∨ (sup > 0 ∧ bal * 10000 ≥ sup * HOLDER_BPS)) := by
  simp [mayEdit, holderOk] at h
  exact ⟨h.1.1, h.1.2, h.2⟩

theorem mayEdit_complete (signer : String) (auths : List String) (bal sup : Nat)
    (h : signer ≠ "" ∧ signer ∉ shared ∧ (signer ∈ auths ∨ (sup > 0 ∧ bal * 10000 ≥ sup * HOLDER_BPS))) :
    mayEdit signer auths bal sup = true := by
  simp [mayEdit, holderOk]
  exact ⟨⟨h.1, h.2.1⟩, h.2.2⟩

/-- An authority keeps the right it had: holding tokens is an extra way in, never a requirement. -/
theorem canEdit_mayEdit (signer : String) (auths : List String) (bal sup : Nat) (h : canEdit signer auths = true) :
    mayEdit signer auths bal sup = true := by
  simp [canEdit] at h
  simp [mayEdit]
  exact ⟨⟨h.1.1, h.1.2⟩, Or.inl h.2⟩

/-! 8-9. Signed updates -/
theorem newer_gt {i p now : Nat} (h : newer i p now = true) : p < i := by
  simp [newer] at h; omega

theorem no_replay (i p now now' : Nat) (h : newer i p now = true) : newer i i now' = false := by
  simp [newer]

/-- A chain of accepted updates: each is newer than the one before it, at the time it was checked. -/
def chainOk (prev : Nat) : List (Nat × Nat) → Prop
  | [] => True
  | (i, n) :: r => newer i prev n = true ∧ chainOk i r

theorem chain_increasing (l : List (Nat × Nat)) (prev : Nat) (h : chainOk prev l) :
    (prev :: l.map Prod.fst).Pairwise (· < ·) := by
  induction l generalizing prev with
  | nil => simp
  | cons x r ih =>
    obtain ⟨i, n⟩ := x
    obtain ⟨h1, h2⟩ := h
    have ih' := ih i h2
    have hp := newer_gt h1
    simp only [List.map_cons, List.pairwise_cons, List.mem_cons] at ih' ⊢
    refine ⟨?_, ih'⟩
    intro y hy
    rcases hy with rfl | hy
    · exact hp
    · exact Nat.lt_trans hp (ih'.1 y hy)

theorem stale_rejected (issued p now : Nat) (h : issued + MAX_AGE < now) : newer issued p now = false := by
  simp [newer, MAX_AGE] at h ⊢; omega


end Opendex
