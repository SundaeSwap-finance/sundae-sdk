---
"@sundaeswap/core": minor
---

Concentrated liquidity: the pool config has the fifth field `ext` of the
audited module (sundae-v4 `115f19d`). `buildConcentratedLiquidityConfigDatum`
and `buildConcentratedLiquidityCreateRedeemer` now write it as Void. A config
without the field does not decode on chain, so pool creation with the
four-field form fails.
