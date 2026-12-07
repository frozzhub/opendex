# opendex rules, proved in Lean 4

`Opendex/Rules.lean` mirrors `src/rules.js` line for line. `Opendex/Theorems.lean` proves the claims below (core Lean 4.36, no Mathlib, no `sorry`, only the standard axioms propext, Classical.choice, Quot.sound).

- `isqrt_spec`: isqrt n is the floor square root, r*r ≤ n < (r+1)*(r+1). `isqrt_mono`: it never decreases.
- `unlisted_zero`: a coin below the listing bar scores 0.
- `score_mono_vol`: more volume never lowers the score.
- `score_mono_trades` / `score_mono_trades_below_cap`: more buys or sells never lower the score (a coin becoming listed only raises it from 0).
- `trades_cap`: for a listed coin at or past the trade cap, more trades change nothing.
- `score_le_cap`: score ≤ isqrt(vol) * TRADES_CAP, so one big trade cannot buy rank. `few_trades_zero`: under TRADES_MIN trades scores 0 whatever the volume.
- `rank_total`, `rank_trichotomy`, `before_irrefl`, `before_trans`, `before_asymm`: rank order is a strict total order (for distinct mints).
- `compareRank_lt/gt/eq`: compareRank agrees with that order.
- `rank_deterministic`: two rank-sorted arrangements of the same list are equal. `sortRank_sorted`, `sortRank_perm`: sorting a list with distinct mints gives a sorted permutation, so the result is unique.
- `canEdit_sound` / `canEdit_complete`: canEdit is true exactly when the signer is in the authorities, not shared, and not empty.
- `no_replay`: an update cannot be accepted twice (newer i i _ is false). `chain_increasing`: accepted updates strictly increase in issued time.
- `stale_rejected`: issued + MAX_AGE < now is always rejected.

Not proved: the JS code itself. `test/lean-diff.test.mjs` runs 20,000 cases (including thresholds, squares and clock edges) through both and fails on any difference.

Run: `cd lean && lake build` (elan at ~/.elan/bin), then from the repo root `node --test test/lean-diff.test.mjs`.
