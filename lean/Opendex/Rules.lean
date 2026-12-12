namespace Opendex

-- Mirrors src/rules.js line for line. Change one, change the other; test/lean-diff.test.mjs checks they agree.
def LIQ_MIN : Nat := 1000000000
def TRADES_MIN : Nat := 20
def BUYS_MIN : Nat := 5
def TRADES_CAP : Nat := 2000
def CLOCK_SKEW : Nat := 60
def MAX_AGE : Nat := 600
def HOLDER_BPS : Nat := 10

def shared : List String := ["TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM"]

/-- floor(sqrt n). Core Lean's Nat.sqrt; Theorems proves r*r ≤ n < (r+1)*(r+1). -/
def isqrt (n : Nat) : Nat := Nat.sqrt n

structure Stats where
  vol1h : Nat
  buys1h : Nat
  sells1h : Nat
  liq : Nat

def listed (s : Stats) : Bool :=
  decide (s.liq ≥ LIQ_MIN) && decide (s.buys1h + s.sells1h ≥ TRADES_MIN) && decide (s.buys1h ≥ BUYS_MIN)

def trendScore (s : Stats) : Nat :=
  if listed s then isqrt s.vol1h * min (s.buys1h + s.sells1h) TRADES_CAP else 0

/-- Highest score first (lt = a comes first), then mint ascending.
    Mints are base58, so pure ASCII: String's code-point order equals JS's UTF-16 order. -/
def compareRank (a b : Nat × String) : Ordering :=
  match compare b.1 a.1 with
  | .eq => compare a.2 b.2
  | o => o

/-- a strictly before b. -/
def before (a b : Nat × String) : Prop := b.1 < a.1 ∨ (a.1 = b.1 ∧ a.2 < b.2)

instance : DecidableRel before := fun a b => by unfold before; infer_instance

def sortRank (l : List (Nat × String)) : List (Nat × String) :=
  l.mergeSort (fun a b => decide (¬ before b a))

def canEdit (signer : String) (authorities : List String) : Bool :=
  !(signer == "") && !(shared.contains signer) && authorities.contains signer

/-- supply > 0 and balance ≥ HOLDER_BPS / 10000 of supply, multiplied out so there's no division. -/
def holderOk (balance supply : Nat) : Bool :=
  decide (supply > 0) && decide (balance * 10000 ≥ supply * HOLDER_BPS)

def mayEdit (signer : String) (authorities : List String) (balance supply : Nat) : Bool :=
  !(signer == "") && !(shared.contains signer) && (authorities.contains signer || holderOk balance supply)

/-- issued > prev, issued ≤ now + CLOCK_SKEW, issued + MAX_AGE ≥ now. Nat, no subtraction. -/
def newer (issued prev now : Nat) : Bool :=
  decide (issued > prev) && decide (issued ≤ now + CLOCK_SKEW) && decide (issued + MAX_AGE ≥ now)

end Opendex
