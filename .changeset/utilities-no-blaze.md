---
"@sundaeswap/core": patch
---

`@sundaeswap/core/utilities` no longer imports Blaze at runtime. Core 3.7.0
added `SundaeUtils.getStakeCredential`, which imported `@blaze-cardano/sdk`, so
any app that loads the utilities entry eagerly got about 280 KB (brotli) more
JavaScript. The helper is now `BlazeHelper.getStakeCredential`. A test fails if
the utilities entry imports Blaze again.
