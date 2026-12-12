---
"@sundaeswap/core": patch
---

`mintPool` (v4) creates a concentrated-liquidity pool whose launch price is
outside its ladder. It refused one ("the launch sqrt-price must lie inside the
ladder"), but the chain stores no launch price: Create checks the reserves
against the ladder. A price under the ladder now starts the pool at its bottom
edge, all in asset A; a price at or over the top edge starts it at the top
edge, all in asset B. The pool comes into range when the market price reaches
it. At an edge the reserves are the bands' saturated amounts, so a pool whose
edge band is constant-sum needs none of the other asset. A launch sqrt-price
that is not a positive fraction is refused.

The pool output also leaves out a native token whose reserve is 0. Before, a
pool born all in one asset failed with "Cannot create a Value object with a
zero quantity asset".
