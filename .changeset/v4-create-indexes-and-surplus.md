---
"@sundaeswap/core": patch
---

`mintPool` (v4) builds a creation the audited modules accept. The Create
redeemers of fee_split and governance carry the pool output index and the
settings reference index (fee_split also the stake list reference index) when
the PoolConfig has `module_params` for the module. The pool output holds the
PoolConfig's `min_surplus` in lovelace on top of any ADA reserve; without it
pool_mint rejects CreatePool.
