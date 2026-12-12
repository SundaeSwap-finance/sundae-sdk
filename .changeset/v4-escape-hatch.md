---
"@sundaeswap/core": minor
---

Add `TxBuilderV4.escapeHatch({ ident, redeemedLp })`. It redeems LP directly
against a v4 pool through the pool validator's `EscapeHatch` path, with no
order and no scooper. The holder burns the LP and receives
`floor(reserve * redeemedLp / total_lp)` of each declared reserve. No module
runs on this path, so it can redeem a pool's whole circulating LP. A scooped
withdraw of all the LP of a concentrated-liquidity pool is refused, because
the ladder has no witness for empty reserves.
