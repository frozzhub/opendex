import Opendex
open Opendex

def stats? (v b s l : String) : Option Stats := do
  pure ⟨← v.toNat?, ← b.toNat?, ← s.toNat?, ← l.toNat?⟩

def ordInt : Ordering → String | .lt => "-1" | .eq => "0" | .gt => "1"

def run (line : String) : String :=
  match line.trimAscii.toString.splitOn " " with
  | ["isqrt", n] => (n.toNat?.map fun n => toString (isqrt n)).getD "parse-error"
  | ["score", v, b, s, l] => ((stats? v b s l).map fun x => toString (trendScore x)).getD "parse-error"
  | ["listed", v, b, s, l] => ((stats? v b s l).map fun x => if listed x then "1" else "0").getD "parse-error"
  | ["cmp", v1, b1, s1, l1, m1, v2, b2, s2, l2, m2] =>
    match stats? v1 b1 s1 l1, stats? v2 b2 s2 l2 with
    | some x, some y => ordInt (compareRank (trendScore x, m1) (trendScore y, m2))
    | _, _ => "parse-error"
  -- "-" stands for the empty signer / empty authority list
  | ["edit", signer, auths] =>
    let sg := if signer == "-" then "" else signer
    let al := if auths == "-" then [] else auths.splitOn ","
    if canEdit sg al then "1" else "0"
  | ["mayedit", signer, auths, bal, sup] =>
    let sg := if signer == "-" then "" else signer
    let al := if auths == "-" then [] else auths.splitOn ","
    match bal.toNat?, sup.toNat? with
    | some b, some s => if mayEdit sg al b s then "1" else "0"
    | _, _ => "parse-error"
  | ["newer", i, p, n] =>
    match i.toNat?, p.toNat?, n.toNat? with
    | some i, some p, some n => if newer i p n then "1" else "0"
    | _, _, _ => "parse-error"
  | _ => "parse-error"

partial def loop (h out : IO.FS.Stream) : IO Unit := do
  let line ← h.getLine
  if line.isEmpty then return
  if !line.trimAscii.isEmpty then out.putStrLn (run line)
  loop h out

def main : IO Unit := do loop (← IO.getStdin) (← IO.getStdout)
