---
"@sundaeswap/core": patch
---

`mintPool` (v4) builds a constant-sum creation the deployed module accepts.
`ConstantSumConfig`'s fourth field is `balance_fee: Rational`, not a
`waive_fee_on_claim` flag: `waiveFeeOnClaim` now writes 0 when on and the
pool fee when off. The constant-sum Create redeemer carries the pool output
index after the config. The index fields of the fee_split and governance
Create redeemers no longer depend on the PoolConfig's `module_params`: they
are part of the on-chain types.
