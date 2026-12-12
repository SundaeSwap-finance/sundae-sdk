# Change Log

## 3.8.0

### Minor Changes

- 81ce280: Add `TxBuilderV4.escapeHatch({ ident, redeemedLp })`. It redeems LP directly
  against a v4 pool through the pool validator's `EscapeHatch` path, with no
  order and no scooper. The holder burns the LP and receives
  `floor(reserve * redeemedLp / total_lp)` of each declared reserve. No module
  runs on this path, so it can redeem a pool's whole circulating LP. A scooped
  withdraw of all the LP of a concentrated-liquidity pool is refused, because
  the ladder has no witness for empty reserves.

## 3.7.2

### Patch Changes

- 7198511: `mintPool` (v4) creates a concentrated-liquidity pool whose launch price is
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

## 3.7.1

### Patch Changes

- 41b69f2: `@sundaeswap/core/utilities` no longer imports Blaze at runtime. Core 3.7.0
  added `SundaeUtils.getStakeCredential`, which imported `@blaze-cardano/sdk`, so
  any app that loads the utilities entry eagerly got about 280 KB (brotli) more
  JavaScript. The helper is now `BlazeHelper.getStakeCredential`. A test fails if
  the utilities entry imports Blaze again.

## 3.7.0

### Minor Changes

- a2864c8: `mintPool` (v4) takes `poolStakeAddress`, a bech32 stake address whose credential
  the pool address carries, so the pool's ADA delegates through it. Without it the
  pool address has no stake credential, as before. A pool's address never changes,
  so the choice is permanent.

  `mintPool` (v4) sends the CIP-68 reference token to `referenceTokenAddress`, or to
  `ownerAddress` when it is omitted. It no longer sends it to the pool address: a
  pool spend requires a datum, so a reference token there could never move, and
  Destroy, which burns it, could never run. A pool address is refused.
  A stake address is refused too: it cannot hold an output. The reference output
  carries an inline Void datum, so a Plutus V1/V2 script address can spend it.

  `SundaeUtils.getStakeCredential` returns the stake credential of a bech32 stake
  address.

## 3.6.1

### Patch Changes

- 5962775: `mintPool` (v4) builds a constant-sum creation the deployed module accepts.
  `ConstantSumConfig`'s fourth field is `balance_fee: Rational`, not a
  `waive_fee_on_claim` flag: `waiveFeeOnClaim` now writes 0 when on and the
  pool fee when off. The constant-sum Create redeemer carries the pool output
  index after the config. The index fields of the fee_split and governance
  Create redeemers no longer depend on the PoolConfig's `module_params`: they
  are part of the on-chain types.
- 5a938b0: `mintPool` (v4) builds a creation the audited modules accept. The Create
  redeemers of fee_split and governance carry the pool output index and the
  settings reference index (fee_split also the stake list reference index) when
  the PoolConfig has `module_params` for the module. The pool output holds the
  PoolConfig's `min_surplus` in lovelace on top of any ADA reserve; without it
  pool_mint rejects CreatePool.

## 3.6.0

### Minor Changes

- 4e1cc87: Concentrated liquidity: the pool config has the fifth field `ext` of the
  audited module (sundae-v4 `115f19d`). `buildConcentratedLiquidityConfigDatum`
  and `buildConcentratedLiquidityCreateRedeemer` now write it as Void. A config
  without the field does not decode on chain, so pool creation with the
  four-field form fails.

## 3.5.0

### Minor Changes

- fcd5bdd: Concentrated liquidity on Sundae v4 is now the ladder curve. The SDK
  supports it. The old single-range curve did not reach production, and
  this release removes it.

  A concentrated-liquidity pool is a ladder of sqrt-price bands. Each band
  is a concentrated-liquidity arc or a constant-sum bin, with its own share
  of the pool's liquidity and its own two fees. LP is one fungible token for
  the whole ladder.

  ## What you can do
  - **Quote swaps.** `SundaeUtils.getSwapOutput` quotes a
    concentrated-liquidity pool across as many bands as the swap crosses.
    `SundaeUtils.calculateLiquidity` quotes a deposit. The math is
    `ConcentratedLiquidityPool` in `@sundaeswap/math`: the ladder index, the
    witness search, the multi-band swap output, per-band state and the ladder
    builders `uniformLadder` and `shapedLadder`. The on-chain test vectors
    check it.
  - **Read pool data.** The query provider reads the ladder from the API
    into `IPoolData`: `bands` (type `IPoolBand`), `bandClosing`, `activeBand`,
    `bandCounter` and `bandWeightTotal`. It maps the API identifier
    `concentrated_liquidity` to `EPoolCurve.ConcentratedLiquidity`. It also
    accepts the identifier that the API used before the rename.
  - **Create pools.** `TxBuilderV4.mintPool` with
    `curve: { kind: "concentratedLiquidity", ladder, launchSqrtPrice }`
    creates a pool, with or without the oracle module (`oracle: true`). The
    SDK calculates the reserves from the ladder at the launch price. The
    pool's `total_lp` is the ladder counter. `DatumBuilderV4` builds the
    module's config (`buildConcentratedLiquidityConfigDatum`) and its Create
    redeemer (`buildConcentratedLiquidityCreateRedeemer`).
  - **Move liquidity.** `TxBuilderV4.moveLiquidity` puts a movement of
    liquidity between pools into one order.

  ## Fixes from the sundae-v4 SV4 audit
  - The band fee rounds up, as the contract does (`bandFee`). A quote can
    pay one unit less than with a fee that rounds down.
  - The contract requires a counter (`total_lp`) of at least
    `1000 × weightTotal` at Create (`MIN_COUNTER_PER_WEIGHT`,
    `minCreateCounter`). `mintPool` throws for a smaller explicit `counter`.
    The default counter is the larger of 1,000,000,000 and that minimum.

  ## Changes to the concentrated-liquidity API

  The single-range curve never reached mainnet, so this release removes it
  in a minor version. `EPoolCurve.ConcentratedLiquidity`
  (`"concentrated_liquidity"`) now means the ladder curve, not the
  single-range curve.

  Removed from `@sundaeswap/math`, in `ConcentratedLiquidityPool`:
  - `getSwapInput`
  - `calculateLiquidity`
  - `TSqrtPrice`
  - the single-range `getSwapOutput` signature. `getSwapOutput` now takes
    `(inputMetadata, input, aReserve, bReserve, ladder, isAInput, hint?)`.

  Removed from `@sundaeswap/core`:
  - `IPoolData.sqrtPrices`. The pool queries no longer select `sqrtPrices`.
  - The single-range branches of `SundaeUtils`. `SundaeUtils.getSwapInput`
    now throws for a concentrated-liquidity pool.

  Renamed in pre-release builds of this work:
  - `BandedConcentratedLiquidityPool` is now `ConcentratedLiquidityPool`.
  - `EPoolCurve.BandedConcentratedLiquidity` is now
    `EPoolCurve.ConcentratedLiquidity`.
  - The `mintPool` kind `"bandedConcentratedLiquidity"` is now
    `"concentratedLiquidity"`.
  - `V4_VALIDATORS.bandedConcentratedLiquidity` is now
    `V4_VALIDATORS.concentratedLiquidity`, with the title
    `concentrated_liquidity.withdraw`. `mintPool` uses the old title
    `banded_concentrated_liquidity.withdraw` if the protocol has no entry for
    the new title.
  - `DatumBuilderV4.buildBandedCLConfigDatum` and
    `buildBandedCLCreateRedeemer` are now
    `buildConcentratedLiquidityConfigDatum` and
    `buildConcentratedLiquidityCreateRedeemer`.
  - The contract types `BandedCLConfig` and `BandedCLCreate` are now
    `ConcentratedLiquidityConfig` and `ConcentratedLiquidityCreate`.

### Patch Changes

- Updated dependencies [fcd5bdd]
  - @sundaeswap/math@0.6.0

## 3.4.0

### Minor Changes

- 123f5b7: `IComposedTx`, `ITxBuilderSign` and `ITxBuilderSubmit` take a `SubmitResult` type parameter: what `submit()` resolves to. It defaults to `string`, the transaction hash, so every existing builder and caller is unchanged. A builder that hands its transaction to a destination other than the wallet can declare a richer result for those builds only.
- 9e63b24: `TxBuilderV4.orderRouteSwap` places chained swaps that start on v4. It takes
  `legs`, the orders in the order they fill: the first is the v4 order the
  transaction places (`TV4ChainFirstLeg`), and each later one is a `TChainLeg`
  the order before it pays into. This covers routes such as v4 → v3,
  v4 → v3 → v4 and v4 → v3 → v3 → stableswap, the reverse of the legacy builders'
  chains into v4.

  The v4 order is a plain intent, like `swapIntent`, with a `Fixed` destination at
  the next order's script address carrying that order's datum inline. It does not
  use the route constraint that `TxBuilderV4.swap` refuses to build.

  These chains are refused:
  - No v1 order after the v4 one: a v1 order cannot read the inline datum a v4
    order attaches, so its funds could never be spent or cancelled.
  - Only v3 and stableswap older-pool orders: an nft-check order is only scooped
    while it holds its condition NFT, which a chain does not forward.
  - Each older-pool order's pool must hold the asset the order before it
    delivers.
  - At most five orders: each order nests the next one's datum, and a long
    enough chain nests deeper than SundaeSwap's datum parsers read.
  - No two v4 orders in a row: one v4 order already routes across any number of
    v4 pools.
  - A later v4 order must be the last one; a v4 order in the middle of a chain is
    not supported yet.

  For the chains it places:
  - Each older-pool order offers exactly the least the order before it can
    deliver. Anything an order wins above that is passed on to the next order's
    destination.
  - The v4 order carries every later order's fee, plus the extra routed deposit
    when the chain has more than one later order. `fees.scooperFee` reports the
    v4 budget plus that forwarded ADA.
  - `ownerAddress` owns every order, so the owner can cancel any order that
    cannot fill.
  - Every order's referral fee is paid in one output, so they must name the same
    destination; differing destinations throw. The label published under
    metadata key 674 is the first one in `legs` order.

  The v1 and v3 `orderRouteSwap` builders now compare ADA asset ids alias-aware
  (`""`, `"."`, `"ada.lovelace"` are the same asset) when working out which asset
  their first leg delivers. An ADA id written in an alias form previously picked
  the wrong side of the pool, so the second leg was offered the wrong asset.

### Patch Changes

- 07f36be: `@sundaeswap/core/utilities` no longer pulls in the Cardano serialization
  library. `constants.ts` built `VOID_BYTES` with `@blaze-cardano/sdk` and
  `@blaze-cardano/data`, and `SundaeUtils` imports `constants.ts`, so any app that
  imported only `SundaeUtils` or a plain constant shipped all of blaze (about
  290 KB brotli in the dex app's first load).

  `VOID_BYTES` is removed; the datum builders that used it now build the empty
  `extension` value inline.

- 0d26585: `BlazeHelper.mergeValues` now sums native tokens across every value. It reset
  its token map for each token-bearing input, so only the last one's tokens
  survived: merged referral fees in `orderRouteSwap` (v1, v3, v4) and in
  cancel-and-replace updates under-paid token referrals.
- 04fc356: `SundaeUtils.getSwapOutput` now compares asset ids alias-aware, as
  `getSwapInput` already did. It matched the supplied asset against the pool's
  `assetA` with a raw `===`, so ADA written as `""` or `"."` against a pool whose
  `assetA` is `"ada.lovelace"` was priced against the other side of the pool. A
  MARKET swap's minimum received, which comes from this quote, was then wrong. In
  a chained swap that could leave an order unable to fill. On a v4 pool the
  alias was refused outright as an asset the pool does not hold.
- fffafd0: A chained v4 order's `offered` override (`IChainLegV4.offered`) is now checked
  against what the order before it delivers, in both `orderRouteSwap` directions:
  - It must name the asset that arrives, or it throws. Naming another asset built
    an order that could never fill.
  - ADA is capped at what the order before it guarantees. The v4 scooper spends
    the full offered lovelace, so an ADA offer above what arrived was paid from
    the order's deposit and budget, and once those ran out the order could not
    fill. The docs said over-offering was always safe; that holds only for
    native tokens, which the scooper caps at what the order holds.

- 6eed8d3: `TxBuilderV4` now publishes a referral fee's `feeLabel` under metadata key 674,
  as the v1 and v3 builders do. Every v4 order, batch, cancel and pool mint paid
  the referral but dropped its label.

## 3.3.0

### Minor Changes

- 139214f: `orderRouteSwap` can pay a route's final output somewhere other than the owner.

  `IOrderRouteSwapArgs.destination` sets where the last leg pays out. It defaults
  to `ownerAddress` with no datum, so existing calls build the same transactions.

  Only the payout moves: `ownerAddress` still owns every leg and is the only
  party that can cancel one. For a v1 last leg that means naming the owner as the
  order's alternate, because a v1 order without one can be cancelled only by its
  destination.

  Script destinations require a datum: v4 requires INLINE, v3 accepts either,
  and v1 pays out with a hash. For v1 destinations that are not known order
  scripts, supplying INLINE hashes the datum and publishes its bytes under
  metadata label 103251; supplying HASH requires the datum to be available
  separately. The destination is validated when the last leg is built.

  Also fixes a chained v3 leg taking its owner from its destination:
  `SwapConfig.buildArgs()` drops `ownerAddress`, and a v3 order falls back to its
  destination as owner. That was harmless while the destination was always the
  owner, but with a redirected payout it would have let the recipient cancel the
  leg.

### Patch Changes

- 02f8743: V1 orders name an inline destination datum by its hash and publish the datum
  under metadata label 103251, so a scooper can supply it. Previously the datum's
  raw bytes went where V1 expects a hash, so the order could never fill.

  V1 zap and order-route swaps also keep a referral fee's 674 label now, which
  publishing their chained datum used to drop.

## 3.2.0

### Minor Changes

- 94f4d84: A chained v4 leg may be offered more than the previous leg guarantees.

  A chain's datums are all fixed when it is placed, before any leg has filled, so
  a later leg could only ever name its predecessor's guaranteed MINIMUM. Whatever
  the predecessor won above that arrived in the UTxO unclaimed and came back
  unconverted, leaving the owner holding the intermediate asset in proportion to
  their slippage setting. On a live 100 ADA -> sUSDrf chain at 3% slippage, the
  first leg delivered 22.483230 USDCx, the second claimed 21.808734, and the
  0.674496 difference was returned as USDCx rather than converted.

  `IChainLegV4.offered` overrides it. A v4 order's `offered` is an UPPER BOUND,
  not an exact amount — `check_basic_consumption` checks `consumed <= offered`
  per asset — so naming more than arrives does not make the order unfillable; the
  scooper consumes what is there. A chain into v4 can therefore state the
  expected fill and convert all of it.

  Only safe for a leg whose contract bounds consumption that way, which is why it
  is a per-leg override rather than the default: v1 and v3 cannot overstate what
  they offer.

  A caller using it must calibrate `minReceived` against the PESSIMISTIC path —
  what the previous leg's minimum converts to. It is an absolute floor checked
  gross, not a proportion of what arrived, so an optimistic `offered` paired with
  an optimistic floor leaves the order unable to fill whenever the previous leg
  underfills.

## 3.1.0

### Minor Changes

- 4b0d11f: A v3 order can chain into a v4 intent.

  `orderRouteSwap` already chains across versions: leg A's payout destination is
  leg B's order script address, carrying leg B's datum. v4 was unreachable as a
  chain target, so a route crossing from v3 into v4 could not be built.

  `Utilities/ChainLeg.ts` describes a chain leg from the point of view of the leg
  before it — order address, datum, datum type, and the ADA to forward — and
  dispatches on the leg's contract version. A v4 leg is placed through
  `swapIntent`, because `TxBuilderV4.swap` throws by design, and is reached
  through the explicit `builder(V4)` overload, so the shared `TTxBuilder` union
  is unchanged. `TxBuilderV4` gains `getDatumType`, which returns `INLINE`.

  `IOrderRouteSwapArgs.swapB` now accepts either a legacy swap against one pool
  or a v4 intent (`IChainLegV4`). A v4 tail is a SINGLE leg: a v4 order is
  pool-agnostic and the scooper routes and splits it across any number of v4
  pools inside one scoop, so a three-pool route whose tail is v4 places two
  orders, not three.

  `OrderAddresses.PoolDestinationScooperFee` states the destination order's
  exact budget, instead of querying a constant the destination version may not
  have — a v4 order's `service_budget` is chosen per order. The existing getter
  path still runs when it is omitted, so `v1 -> v3` and `v3 -> v3` are unchanged.

  `TxBuilderV1.orderRouteSwap` refuses a v4 leg: a v1 order names its
  destination datum by hash, and a v4 order needs an inline datum to be
  spendable, so the chain would place a UTxO no scooper can spend.

### Patch Changes

- Updated dependencies [c29a43e]
  - @sundaeswap/math@0.5.1

## 3.0.0

### Major Changes

- 8741b34: Upgrade to the latest `@blaze-cardano` packages: `sdk@^0.3.1`,
  `data@^0.6.9`, `core@^0.9.1`, `emulator@^0.5.2`.

  `@blaze-cardano/data@0.6.9` requires `@blaze-cardano/core@^0.9.1`, so every
  blaze package moves together to keep a single copy of `core` in the tree.
  Consumers passing their own `Blaze` instance should upgrade to
  `@blaze-cardano/sdk@^0.3` to avoid type mismatches.

### Minor Changes

- 6b42d60: A zap quote for v4 constant-sum pools.

  `ConstantSumPool.calculateZap` finds the swap that leaves a non-proportional
  two-asset basket proportional to the post-swap reserves — a closed form, since
  the dx² terms cancel — and runs the target-pinned deposit on what is left.
  `SundaeUtils.getZapQuote` wraps it for an `IPoolData`: expected LP, a
  slippage-derived `minLp` for the order's `minReceived`, the swap leg, and
  the change. The order itself is a plain `TxBuilderV4.deposit`.

  `QueryProviderSundaeSwap` now maps a v4 pool's `curve`, constant-sum
  `prices` and datum `totalLp` onto `IPoolData`, so the constant-sum
  branches of `getSwapOutput`, `getSwapInput` and `calculateLiquidity` work
  on pools fetched from the API instead of throwing on the missing prices.

  The CLI gains a `Zap (v4)` menu.

### Patch Changes

- 4a56528: `QueryProviderSundaeSwap` now denominates `liquidity.lpTotal` in the pool's
  `total_lp`, not its circulating LP supply.

  Every v4 curve module divides by the pool datum's `total_lp` — circulating LP
  plus the protocol's earned-but-unharvested fees — and concentrated liquidity
  uses it as its liquidity term `L`. The provider mapped `current.quantityLP`
  instead, which is the circulating supply alone, so any v4 deposit, withdrawal
  or concentrated-liquidity swap quoted from a pool this provider returned was
  computed against a different pool than the chain validates. Measured on live v4
  pools, the gap reaches 0.16% of the supply.

  Pre-v4 pools are unaffected in value. There is no separate fee accounting
  before v4, so `totalLp` and `current.quantityLP` are the same number — verified
  across 222 live v1, v3 and Stableswaps pools on mainnet, preview and preprod,
  with no exception. The mapping is therefore uniform rather than version-aware.

  `QueryProviderSundaeSwapLegacy` is deliberately unchanged: it queries the stats
  API, whose schema has no `totalLp` field and which serves pre-v4 pools only,
  where the circulating supply is the right denominator.

- Updated dependencies [6b42d60]
  - @sundaeswap/math@0.5.0

## 2.15.0

### Minor Changes

- 571cb48: v4 stableswap pool math.

  `EPoolCurve.V4Stableswap` is the v4 stableswap invariant module: a Curve-style
  two-asset curve for pegged pairs. It is NOT `EContractVersion.Stableswaps`,
  which is the v3 stableswap contract. The two share a curve shape and nothing
  else, so the estimator is a separate module, `V4StableswapPool`, and the pool
  data fields are separate too.

  `V4StableswapPool` covers the sum invariant `D`, swap output, reverse swap
  (input for a wanted output), the curve's marginal price, and target-pinned
  deposits. `D` and the swap output both need Newton's method, so the module
  reproduces the scooper's solvers and their integer rounding rather than
  approximating them. The fee comes off the gross output, not the input, so
  `lpFee` is denominated in the output asset.

  `IPoolData` gains `rates`, the per-asset integer rates aligned to
  `[assetA, assetB]`. The amplification the curve also needs is the existing
  `linearAmplificationFactor`: one parameter, one field, both versions, on one
  scale. Each implementation applies its own internal scaling.

  `QueryProviderSundaeSwap` now selects and maps the v4 curve config — `modules`
  (which names the curve), `prices`, `sqrtPrices` and `rates` — on every pool
  query, minimal ones included. It selected none of them before, so a v4 pool
  fetched through the standard provider arrived with no curve and could not be
  quoted at all. That applied to constant sum and concentrated liquidity as much
  as to stableswap.

  `SundaeUtils.getSwapOutput`, `getSwapInput`, `calculateLiquidity` and `getPrice`
  all dispatch the new curve. `getPrice` takes the curve's marginal price at the
  current reserves, because a stableswap pool's price moves with its reserves —
  unlike constant sum, whose price is fixed.

### Patch Changes

- Updated dependencies [571cb48]
  - @sundaeswap/math@0.4.0

## 2.14.1

### Patch Changes

- e0e88ca: Republish with real dependency ranges. The 2026-09-09 releases (core 2.14.0,
  taste-test 3.0.19, yield-farming 3.1.18) shipped literal `workspace:*`
  dependency specs: the previous `bun publish` pipeline rewrote the workspace
  protocol at pack time, and the npm-based trusted-publishing pipeline does
  not. Those versions cannot be installed by any consumer. Internal
  dependencies are now declared as real semver ranges in the manifests, which
  `npm publish` ships verbatim and changesets keeps current on each release.

## 2.14.0

### Minor Changes

- bf3ba49: Adopt the audit-final v4 PoolDatum, PoolConfig and order constraint sets — the
  shapes the deployed launch scripts actually enforce.

  `PoolDatum` gains `min_surplus` and `extension` (ADR-0012); `buildPoolDatum`
  takes the surplus floor and pins a Void extension. `PoolConfig` is fully ported
  (`module_params`, `mint_permission`, `min_surplus`, `extension`) and `mintPool`
  pins the config's `min_surplus` into the datum it writes. `resolvePoolConfig`
  accepts the per-curve entry labels the deployment publishes — `cs-pool`,
  `cp-pool`, `cl-pool` — alongside the bare `pool` label of earlier eras.

  The new shapes are REQUIRED on reads: a pre-audit 7-field `PoolDatum` (or the
  short `PoolConfig`) no longer decodes. That is deliberate — no live deployment
  carries the old shapes (the 2026-09-07 redeploy replaced preview and preprod
  wholesale; mainnet never had v4), and parsing them with invented defaults
  would feed fabricated `min_surplus` values into real transactions. Historical
  old-era decoding is the indexers' job, not the SDK's.

  Order constraints are now derived from the settings entry's `OrderConfig`
  rather than hardcoded. The order validator requires the datum's constraint list
  to match its config exactly, and which constraints a package carries is
  deployment-defined: the audited launch packages are `trade + fee`, where
  earlier deployments used `trade + fairness`. `buildBasicPlacement` and
  `strategy` parse the entry and fill each required constraint, so an order built
  against the launch deployment is accepted rather than rejected for carrying the
  wrong set. A caller-supplied `configToken` that is not indexed falls back to
  the package the deployed modules imply: fairness where the deployment ships
  it, the fee constraint where it replaced fairness, and a slot with neither is
  dropped.

  Without this, orders built by a published SDK carry `[basic, fairness]` and no
  fill is valid against the launch scripts.

## 2.13.1

### Patch Changes

- 1a449fa: Fix the published `@sundaeswap/math` dependency so Core includes the pool math
  exports it imports.

## 2.13.0

### Minor Changes

- 13b0ffd: Constant-sum and concentrated-liquidity pool math, and two new ways to place v4
  orders.

  `ConstantSumPool` and `ConcentratedLiquidityPool` cover swap output, reverse
  swap (input for a wanted output), and deposits. Deposits are target-pinned the
  way the chain resolves them — capped by the scarcest offered asset rather than
  by the plain value sum, which matches only exactly proportional offers and
  otherwise mints less than it predicts.

  `TxBuilderV4.swapIntent` places a v4 swap: an offer and a floor, naming no
  pool, which the scooper fills across one pool, several, or a chain.
  `TxBuilderV4.swap` now throws — swap orders carry the route constraint, which
  is outside the audited launch surface, and the name is kept so an integrator
  reaching for it is told what to use instead. Updating an order to a route order
  is gone from the type for the same reason.
  `TxBuilderV4.batch` places several basic orders in one transaction, for intents
  that are irreducibly plural — depositing across every concentrated-liquidity
  pool a price range touches is several orders because it is several pools, and
  one signature per pool leaves a half-built position.

  Also: `SundaeUtils.isLPAsset` recognizes v4 LP assets, and v4 validator titles
  follow the dotted convention used by V1/V3. New `SundaeUtils.resolveLPVersion`
  answers "which version minted this LP?" the only way it can be answered — by
  comparing the asset's policy id against each version's `pool.mint` hash —
  and `getPoolVersionFromAssetId` is deprecated: an asset name is a naming
  convention shared by V3, Stableswaps, V4 and every future version, so it
  cannot carry a version.

### Patch Changes

- Updated dependencies [13b0ffd]
  - @sundaeswap/math@0.3.0

## 2.12.0

### Minor Changes

- 1a7263c: Add Sundae v4 support to the SDK: `TxBuilderV4` with `swap`, `basic`
  (`deposit`/`withdraw`/`claim`), `strategy`, `cancel`, `update`, and `mintPool`
  (constant-sum), plus `getPoolByIdent` for v4-native pool lookup. Orders resolve
  their `config_token` and defaults (share-batcher) from the protocol settings,
  and pool creation follows the on-chain `PoolConfig` generically (modules
  resolved by hash → title → reference, configs read from settings). The composed
  `fees.scooperFee` now reflects the order's reserved `budget`.

## 2.11.0

### Minor Changes

- c0566b9: Add preprod network support with automatic network detection from Blaze provider.

  **Features:**
  - Added `SundaeUtils.getNetworkFromProvider()` to convert Blaze's `NetworkName` to SDK's `TSupportedNetworks`
  - Preprod network support for core SDK network detection, query providers, and V3/Stableswaps TxBuilders
  - Added `network` property on `SundaeSDK` class for easy access to the detected network
  - Network is automatically detected from `blazeInstance.provider.networkName` - correctly distinguishes mainnet, preview, and preprod

  **Note:** V1 TxBuilder and YieldFarming features are not supported on preprod.

  **Fixes:**
  - Fixed circular dependency in TxBuilders by converting static SundaeSDK imports to dynamic imports

## 2.10.0

### Minor Changes

- 4cd67ec: Add SundaeUtils.calculateLiquidity with version branching for stableswaps

  This method calculates liquidity provision parameters (LP tokens generated, pool share, actual deposits) by branching to the appropriate pool math based on contract version. Supports constant product pools (V1, V3, NftCheck) and stableswaps pools.

## 2.9.0

### Minor Changes

- 2b8c9bf: Add SundaeUtils.getSwapInput with version branching for stableswaps

  This method calculates the required input amount for a desired output, similar to getSwapOutput but in reverse. It correctly handles both constant product pools (V1, V3, NftCheck) and stableswaps pools by using the appropriate math for each pool type.

  For stableswaps, it uses linearAmplificationFactor and protocolFee parameters instead of defaulting to constant product math.

## 2.8.7

### Patch Changes

- c0c6651: Add swap fee padding support to TxBuilder V1 and V3. Extends config types for swap fee padding options and applies fee padding when building swap transactions.

## 2.8.6

### Patch Changes

- 06a6ee8: getPrice method changed to use decimals in price calculations and be consistent with price logic elsewhere

## 2.8.5

### Patch Changes

- 5fcfe64: Include Contract types as an export.

## 2.8.4

### Patch Changes

- 4b5718b: Attempts to remove double publish scripts
- Updated dependencies [4b5718b]
  - @sundaeswap/math@0.2.2

## 2.8.3

### Patch Changes

- 78a3a40: Fixes publish scripts so that they can be run with lerna and in order of their deps.
- Updated dependencies [78a3a40]
  - @sundaeswap/math@0.2.1

## 2.8.2

### Patch Changes

- 17f73cc: Add asset metadata to lp fee field in TSwapOutcome
- Updated dependencies [17f73cc]
  - @sundaeswap/math@0.2.0

## 2.8.1

### Patch Changes

- dd140ed: Updates the versioning because dependencies were not getting their workspace:\* version updated at publish time.
- Updated dependencies [dd140ed]
  - @sundaeswap/math@0.1.1

## 2.8.0

### Minor Changes

- 786dff4: Adds stableswap support to the `core` library and also updates packages to be self-supporting (i.e. no more peer dependency management).

### Patch Changes

- Updated dependencies [786dff4]
  - @sundaeswap/math@0.1.0

## 2.7.0

### Minor Changes

- 412f119: Changes the TxBuilderV3 update method to receive different update configs based on the order type.

## 2.6.8

### Patch Changes

- 637dd97: Publishes a new math library for calculations, and updates core to use it.
- Updated dependencies [637dd97]
  - @sundaeswap/math@0.0.2

## 2.6.7

### Patch Changes

- 3659bb0: Small usability improvements to the CLI

## 2.6.6

### Patch Changes

- cc31dff: Adds support for a minimal pool fetch.

## 2.6.5

### Patch Changes

- eb04f24: Updates dependencies.

## 2.6.4

### Patch Changes

- 081f794: Temporarily avoids caching reference utxos due to errors in @cardano-sdk/core where using these throws private member access errors.

## 2.6.3

### Patch Changes

- 9448981: Updates class references when adding referenceInputs to Blaze's transaction builder. This is an attempt to avoid private class member access somewhere in the tree.

## 2.6.2

### Patch Changes

- f7e612b: Updates contract types to use generated blueprints and removes old references to blaze versions.

## 2.6.1

### Patch Changes

- 322374a: Fix coin selection for exotic pool minting.

## 2.6.0

### Minor Changes

- c839c39: - Update blaze-cardano dependencies and use @blaze-cardano/data for serializing/parsing plutusdata.
  - Contract types generated using @blaze-cardano/blueprint

## 2.5.0

### Minor Changes

- 494e0d8: Adds support for condition pools such as the NFT check pool type

## 2.4.1

### Patch Changes

- 9d52d55: Attempts to remove private class access when adding reference inputs during V3 pool creation. Also idealistically limits the number of collateral inputs.

## 2.4.0

### Minor Changes

- f6f077c: Fixes and issue where wallets with limited UTxO sets would not require the right amount of ADA for minting a pool.

## 2.3.0

### Minor Changes

- a36c4ae: Updates pool mint UTXO selection and minimum ADA padding for creating a pool. Solves edge-cases where low balances are used, including insufficient inputs at times getting selected to cover the costs.

## 2.2.0

### Minor Changes

- 903192c: Adds support to the v3 mint pool method in /core for adding a custom fee manager.

## 2.1.0

### Minor Changes

- 33d3347: Adds a `strategy()` method to the V3 transaction builder, to support strategy orders.

## 2.0.4

### Patch Changes

- fd2afe7: Allows arbitrary datums on script destinations that are not SundaeSwap-related in the V1 transaction builder.

## 2.0.3

### Patch Changes

- 7b32bc9: Gracefully fail `isLPAsset`

## 2.0.2

### Patch Changes

- 622d0bf: Updates the `isLPAsset` function to more strictly check v3 LP tokens.

## 2.0.1

### Patch Changes

- d3d00e0: Updates relevant packages with the new `@blaze-cardano/sdk` library that builds transactions more efficiently.

## 2.0.0

### Major Changes

- bfcf614: Removes multi-builder support by removing Lucid, and assumes a Blaze environment.

## 1.3.48

### Patch Changes

- bbd726e: Fixes cancellation of mid-hop V1 orders.

All notable changes to this project will be documented in this file.
See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## 1.3.47 (2025-01-27)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.46 (2024-12-20)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.45 (2024-12-20)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.44 (2024-11-21)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.43 (2024-11-14)

### Bug Fixes

- assetName requirement when minting a pool ([1edea6b](https://github.com/SundaeSwap-finance/sundae-sdk/commit/1edea6b5fbfcccd19bf2eaa6e29741e6c8ae55b8))

## 1.3.42 (2024-11-08)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.41 (2024-10-08)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.40 (2024-10-08)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.39 (2024-10-03)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.38 (2024-09-27)

### Bug Fixes

- unlocking v1 positions fee padding ([a37497f](https://github.com/SundaeSwap-finance/sundae-sdk/commit/a37497f70c1b28b7188af6edf63c4fc473b2b680))

## 1.3.37 (2024-09-23)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.36 (2024-09-23)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.35 (2024-09-23)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.34 (2024-09-19)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.33 (2024-09-18)

### Bug Fixes

- min fee on unlock yf ([582ce15](https://github.com/SundaeSwap-finance/sundae-sdk/commit/582ce1540bad8793ff23a684a38f3d1feea20b7c))

## 1.3.32 (2024-09-16)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.31 (2024-09-16)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.30 (2024-09-16)

### Bug Fixes

- YF Unlock V1 ([5f9289c](https://github.com/SundaeSwap-finance/sundae-sdk/commit/5f9289cbc9cfb9d9275cbe1413e0ff1c21031154))

## 1.3.29 (2024-09-16)

### Bug Fixes

- unlocking v1 yf position ([3bf7b22](https://github.com/SundaeSwap-finance/sundae-sdk/commit/3bf7b22bf1e1275cdafd2f82c3af3ebe396603e6))

## 1.3.28 (2024-09-11)

**Note:** Version bump only for package @sundaeswap/core

## 1.3.27 (2024-09-11)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.26](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.25...@sundaeswap/core@1.3.26) (2024-09-10)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.25](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.24...@sundaeswap/core@1.3.25) (2024-09-10)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.24](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.23...@sundaeswap/core@1.3.24) (2024-09-09)

### Bug Fixes

- blaze types ([6c79ca4](https://github.com/SundaeSwap-finance/sundae-sdk/commit/6c79ca45cb25d7218318c49300db746bfe8296e5))

## [1.3.23](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.22...@sundaeswap/core@1.3.23) (2024-09-09)

### Bug Fixes

- minfee on cancellations ([79c26e5](https://github.com/SundaeSwap-finance/sundae-sdk/commit/79c26e50d2df92e72096a6aa3b65b22f2a3da0bd))

## [1.3.22](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.21...@sundaeswap/core@1.3.22) (2024-09-09)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.21](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.20...@sundaeswap/core@1.3.21) (2024-09-05)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.20](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.19...@sundaeswap/core@1.3.20) (2024-09-05)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.19](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.18...@sundaeswap/core@1.3.19) (2024-09-05)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.18](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.17...@sundaeswap/core@1.3.18) (2024-09-05)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.17](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.16...@sundaeswap/core@1.3.17) (2024-09-04)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.16](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.15...@sundaeswap/core@1.3.16) (2024-09-03)

### Bug Fixes

- minfee for deposit/withdraw ([76e0f54](https://github.com/SundaeSwap-finance/sundae-sdk/commit/76e0f540602e27d564ea856763ea577df57170e6))

## [1.3.15](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.14...@sundaeswap/core@1.3.15) (2024-09-03)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.14](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.13...@sundaeswap/core@1.3.14) (2024-09-02)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.13](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.12...@sundaeswap/core@1.3.13) (2024-08-31)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.12](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.11...@sundaeswap/core@1.3.12) (2024-08-30)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.11](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.10...@sundaeswap/core@1.3.11) (2024-08-30)

### Bug Fixes

- remove log ([720d75d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/720d75d2c378028fc28197882982967adeda2c24))

## [1.3.10](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.9...@sundaeswap/core@1.3.10) (2024-08-29)

### Bug Fixes

- attempt to resolve a private class instance error ([7146d41](https://github.com/SundaeSwap-finance/sundae-sdk/commit/7146d413e36ba4476b09f7ec2324085ccc799452))

## [1.3.9](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.8...@sundaeswap/core@1.3.9) (2024-08-29)

### Bug Fixes

- destructured output throws blaze error ([2eab046](https://github.com/SundaeSwap-finance/sundae-sdk/commit/2eab046490549daed7b8e30dd077cfd2425bf85b))

## [1.3.8](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.7...@sundaeswap/core@1.3.8) (2024-08-29)

### Bug Fixes

- output issue and tests ([24aec24](https://github.com/SundaeSwap-finance/sundae-sdk/commit/24aec24bba5d994b4c44460270e20b58901d8585))

## [1.3.7](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.6...@sundaeswap/core@1.3.7) (2024-08-28)

### Bug Fixes

- tests ([27cfd95](https://github.com/SundaeSwap-finance/sundae-sdk/commit/27cfd95fc94ac0f534a8eb0b6817b3098b849820))

## [1.3.6](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.5...@sundaeswap/core@1.3.6) (2024-08-28)

### Bug Fixes

- jest imports making it into non-testing export paths ([87dfde7](https://github.com/SundaeSwap-finance/sundae-sdk/commit/87dfde7525c09c60f649543d22cc397a9a8bbe91))

## [1.3.5](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.4...@sundaeswap/core@1.3.5) (2024-08-28)

### Bug Fixes

- misc bugs and exports ([4d224e6](https://github.com/SundaeSwap-finance/sundae-sdk/commit/4d224e6b4cfcbc3de99b86b962b70f540af2e764))

## [1.3.4](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.3...@sundaeswap/core@1.3.4) (2024-08-27)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.3](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.2...@sundaeswap/core@1.3.3) (2024-08-26)

**Note:** Version bump only for package @sundaeswap/core

## [1.3.2](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.3.1...@sundaeswap/core@1.3.2) (2024-08-26)

### Bug Fixes

- tests ([f8711dd](https://github.com/SundaeSwap-finance/sundae-sdk/commit/f8711ddf168262bdd2eac5a0c4d67efb9f3a0eb9))
- type overload and remove maxScooperFee patch ([149fb8c](https://github.com/SundaeSwap-finance/sundae-sdk/commit/149fb8c817522151b76e50c6825359fe9e902e05))

## [1.3.1](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.9...@sundaeswap/core@1.3.1) (2024-08-26)

### Bug Fixes

- casing issue ([857f864](https://github.com/SundaeSwap-finance/sundae-sdk/commit/857f8649b143f0b062eab825fbdfbcf573224e3b))
- migrate and cancel tests in v1 ([1ad34b8](https://github.com/SundaeSwap-finance/sundae-sdk/commit/1ad34b805be3013342713f4f61ed6abbc105c2fd))
- type ([2825a9f](https://github.com/SundaeSwap-finance/sundae-sdk/commit/2825a9fc69e412c2accae48a34366ddad65ba595))
- v1 and v3 datum builder tests ([82d789b](https://github.com/SundaeSwap-finance/sundae-sdk/commit/82d789b06856f945a3ef654007f04f44b13b0153))
- yield farming blaze test ([a25c531](https://github.com/SundaeSwap-finance/sundae-sdk/commit/a25c531389c9dde9f6aaf04be47f1451991ca36b))

## [1.2.9](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.8...@sundaeswap/core@1.2.9) (2024-08-06)

**Note:** Version bump only for package @sundaeswap/core

## [1.2.8](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.7...@sundaeswap/core@1.2.8) (2024-08-01)

### Bug Fixes

- verbage ([861bc15](https://github.com/SundaeSwap-finance/sundae-sdk/commit/861bc15769f3fe5b6d601236061af29dfb2dafe0))

## [1.2.7](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.6...@sundaeswap/core@1.2.7) (2024-07-19)

**Note:** Version bump only for package @sundaeswap/core

## [1.2.6](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.5...@sundaeswap/core@1.2.6) (2024-07-19)

### Bug Fixes

- datum lookup for cancel operations ([162ffda](https://github.com/SundaeSwap-finance/sundae-sdk/commit/162ffda303730494acc5de0a09685442d711a3de))

## [1.2.5](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.4...@sundaeswap/core@1.2.5) (2024-07-11)

**Note:** Version bump only for package @sundaeswap/core

## [1.2.4](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.3...@sundaeswap/core@1.2.4) (2024-07-03)

### Bug Fixes

- should throw errors if minReceivable is negative ([dcb03b2](https://github.com/SundaeSwap-finance/sundae-sdk/commit/dcb03b2fb0b4454a986fd2b64c471cc0816b4476))

## [1.2.3](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.2...@sundaeswap/core@1.2.3) (2024-07-02)

### Bug Fixes

- add sorbet to allowed list ([0f0439b](https://github.com/SundaeSwap-finance/sundae-sdk/commit/0f0439bf3a9dcaafd03112422aaec754f6781ed2))

## [1.2.2](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.1...@sundaeswap/core@1.2.2) (2024-07-02)

**Note:** Version bump only for package @sundaeswap/core

## [1.2.1](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.2.0...@sundaeswap/core@1.2.1) (2024-07-02)

### Bug Fixes

- test ([629f2c1](https://github.com/SundaeSwap-finance/sundae-sdk/commit/629f2c1848c53eae868b64aba7054fdabdb97f96))

# [1.2.0](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.12...@sundaeswap/core@1.2.0) (2024-07-01)

### Features

- the ability to send LP tokens to the treasury ([0558941](https://github.com/SundaeSwap-finance/sundae-sdk/commit/0558941dc0c7eeefeb881b608d12faaec5ef81ef))

## [1.1.12](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.11...@sundaeswap/core@1.1.12) (2024-06-11)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.11](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.10...@sundaeswap/core@1.1.11) (2024-06-05)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.10](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.9...@sundaeswap/core@1.1.10) (2024-05-31)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.9](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.8...@sundaeswap/core@1.1.9) (2024-05-30)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.8](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.7...@sundaeswap/core@1.1.8) (2024-05-28)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.7](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.6...@sundaeswap/core@1.1.7) (2024-05-27)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.6](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.5...@sundaeswap/core@1.1.6) (2024-05-20)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.5](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.4...@sundaeswap/core@1.1.5) (2024-05-15)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.4](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.3...@sundaeswap/core@1.1.4) (2024-05-07)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.3](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.2...@sundaeswap/core@1.1.3) (2024-05-07)

### Bug Fixes

- stake credential calculation ([f1be560](https://github.com/SundaeSwap-finance/sundae-sdk/commit/f1be5603d8c1f58ade08658881eabbb5181729a0))

## [1.1.2](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.1.1...@sundaeswap/core@1.1.2) (2024-05-07)

**Note:** Version bump only for package @sundaeswap/core

## [1.1.1](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.12...@sundaeswap/core@1.1.1) (2024-05-03)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.12](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.11...@sundaeswap/core@1.0.12) (2024-05-02)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.11](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.10...@sundaeswap/core@1.0.11) (2024-04-19)

### Bug Fixes

- cancellation on v3 and param retrieval ([d4be646](https://github.com/SundaeSwap-finance/sundae-sdk/commit/d4be646bb78d29196e83c7fb7f2b8eef316cf1d1))

## [1.0.10](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.9...@sundaeswap/core@1.0.10) (2024-04-18)

### Bug Fixes

- use staking address for pool mint assets ([64e83c7](https://github.com/SundaeSwap-finance/sundae-sdk/commit/64e83c7e66cb808ed97b944a7bedc56ce3a843c4))

## [1.0.9](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.8...@sundaeswap/core@1.0.9) (2024-04-18)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.8](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.7...@sundaeswap/core@1.0.8) (2024-04-18)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.7](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.6...@sundaeswap/core@1.0.7) (2024-04-05)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.6](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.5...@sundaeswap/core@1.0.6) (2024-04-05)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.5](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.4...@sundaeswap/core@1.0.5) (2024-03-22)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.4](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.3...@sundaeswap/core@1.0.4) (2024-02-27)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.3](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.2...@sundaeswap/core@1.0.3) (2024-02-23)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.2](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.1...@sundaeswap/core@1.0.2) (2024-02-15)

**Note:** Version bump only for package @sundaeswap/core

## [1.0.1](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.0-beta.2...@sundaeswap/core@1.0.1) (2024-02-14)

**Note:** Version bump only for package @sundaeswap/core

# [1.0.0-beta.33](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.32...@sundaeswap/core-private@1.0.0-beta.33) (2024-02-06)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.32](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.31...@sundaeswap/core-private@1.0.0-beta.32) (2024-01-30)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.31](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.30...@sundaeswap/core-private@1.0.0-beta.31) (2024-01-30)

### Bug Fixes

- update isAssetIdsEqual util function ([767b824](https://github.com/SundaeSwap-finance/sundae-sdk/commit/767b8248335605c1d30224ba74e7eb5532b0434d))

# [1.0.0-beta.30](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.29...@sundaeswap/core-private@1.0.0-beta.30) (2024-01-27)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.29](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.28...@sundaeswap/core-private@1.0.0-beta.29) (2024-01-26)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.28](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.27...@sundaeswap/core-private@1.0.0-beta.28) (2024-01-26)

### Bug Fixes

- add staking credential to v3 zaps ([9733906](https://github.com/SundaeSwap-finance/sundae-sdk/commit/9733906b7ca56bb338b54b828eba0f20660573c9))

# [1.0.0-beta.27](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.26...@sundaeswap/core-private@1.0.0-beta.27) (2024-01-26)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.26](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.25...@sundaeswap/core-private@1.0.0-beta.26) (2024-01-25)

### Bug Fixes

- missing alt key in migration methods ([a76ae3e](https://github.com/SundaeSwap-finance/sundae-sdk/commit/a76ae3e17139b1f0db23288d9cb2358a727f3c2f))

# [1.0.0-beta.25](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.24...@sundaeswap/core-private@1.0.0-beta.25) (2024-01-19)

### Bug Fixes

- swap direction in v1 txbuilder ([dc1fb7a](https://github.com/SundaeSwap-finance/sundae-sdk/commit/dc1fb7a7ba53b5f9156a7d31c00142592d9f4d0e))

# [1.0.0-beta.24](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.23...@sundaeswap/core-private@1.0.0-beta.24) (2024-01-19)

### Features

- update isLPAsset to receive protocols as a paramenter ([b98517f](https://github.com/SundaeSwap-finance/sundae-sdk/commit/b98517f7c1605ca85bd7792700f535d5a535e52e))

# [1.0.0-beta.23](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.22...@sundaeswap/core-private@1.0.0-beta.23) (2024-01-18)

### Bug Fixes

- enforce ada as given when selecting best pool ([033655e](https://github.com/SundaeSwap-finance/sundae-sdk/commit/033655e49a66be81102c9c126810908d028eb869))
- logic ([3efccf4](https://github.com/SundaeSwap-finance/sundae-sdk/commit/3efccf4eaec84d7da7ed47ee78a63fd06a79aaac))

# [1.0.0-beta.22](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.21...@sundaeswap/core-private@1.0.0-beta.22) (2024-01-17)

### Bug Fixes

- add js extension to QueryProviderSundaeSwap import ([2d1f946](https://github.com/SundaeSwap-finance/sundae-sdk/commit/2d1f94644d260ca0566836f1b23acc51c96d1f23))

### Features

- add isLPAsset function to SundaeUtils ([d0ab656](https://github.com/SundaeSwap-finance/sundae-sdk/commit/d0ab656cff387b2855ed72c81dbd636190ae50bf))
- adding test ([6b1030d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/6b1030d1c1794b7a977a4d02f3a6f3418a02dd2e))

# [1.0.0-beta.21](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.20...@sundaeswap/core-private@1.0.0-beta.21) (2024-01-16)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.20](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.19...@sundaeswap/core-private@1.0.0-beta.20) (2024-01-16)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.19](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.18...@sundaeswap/core-private@1.0.0-beta.19) (2024-01-16)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.18](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.17...@sundaeswap/core-private@1.0.0-beta.18) (2024-01-11)

### Bug Fixes

- update frankenstein method to be more descriptive ([46fd829](https://github.com/SundaeSwap-finance/sundae-sdk/commit/46fd8295ce33d506e0df92b6a7c7fb653ff1698a))

# [1.0.0-beta.17](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.16...@sundaeswap/core-private@1.0.0-beta.17) (2024-01-09)

### Bug Fixes

- sorting of assets function ([ba0d6eb](https://github.com/SundaeSwap-finance/sundae-sdk/commit/ba0d6eb27a5696d26e44bdfcd7ba49eda0c7b8bb))

# [1.0.0-beta.16](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.15...@sundaeswap/core-private@1.0.0-beta.16) (2024-01-08)

### Bug Fixes

- mocks ([07749fd](https://github.com/SundaeSwap-finance/sundae-sdk/commit/07749fd8b821d4f5e70f329d7a0d14f71417b724))
- versioning ([27a3eeb](https://github.com/SundaeSwap-finance/sundae-sdk/commit/27a3eeb8c5387566287b182f067e23c2ab8af6cc))

# [1.0.0-beta.15](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.14...@sundaeswap/core-private@1.0.0-beta.15) (2023-12-22)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.14](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.13...@sundaeswap/core-private@1.0.0-beta.14) (2023-12-20)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.13](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.12...@sundaeswap/core-private@1.0.0-beta.13) (2023-12-20)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.12](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.11...@sundaeswap/core-private@1.0.0-beta.12) (2023-12-13)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.11](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.10...@sundaeswap/core-private@1.0.0-beta.11) (2023-12-08)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.10](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.9...@sundaeswap/core-private@1.0.0-beta.10) (2023-12-01)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.9](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.8...@sundaeswap/core-private@1.0.0-beta.9) (2023-12-01)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.8](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.7...@sundaeswap/core-private@1.0.0-beta.8) (2023-11-30)

### Bug Fixes

- v3 contract datum ([dcdf31a](https://github.com/SundaeSwap-finance/sundae-sdk/commit/dcdf31a876822eab3356d812db0a3702a2be0905))

# [1.0.0-beta.7](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.6...@sundaeswap/core-private@1.0.0-beta.7) (2023-11-22)

### Bug Fixes

- minReceivable ([d7e81a3](https://github.com/SundaeSwap-finance/sundae-sdk/commit/d7e81a38bf2e0dce65ee41751f34aca825628198))

# [1.0.0-beta.6](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.5...@sundaeswap/core-private@1.0.0-beta.6) (2023-11-20)

**Note:** Version bump only for package @sundaeswap/core-private

# [1.0.0-beta.5](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.4...@sundaeswap/core-private@1.0.0-beta.5) (2023-11-20)

### Bug Fixes

- linting ([7089bae](https://github.com/SundaeSwap-finance/sundae-sdk/commit/7089baeb40a36d11ebe155c1c9e0890aa798ea2c))

# [1.0.0-beta.4](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core-private@1.0.0-beta.3...@sundaeswap/core-private@1.0.0-beta.4) (2023-11-20)

### Bug Fixes

- tests ([9cde739](https://github.com/SundaeSwap-finance/sundae-sdk/commit/9cde739529d9b46c11948aeb879740787ab4eb0c))

# 1.0.0-beta.3 (2023-11-20)

### Bug Fixes

- allow mainnet addresses ([0ccb9ac](https://github.com/SundaeSwap-finance/sundae-sdk/commit/0ccb9ac8c21a5132762258b60c4f4fbac50ee286))
- annotate type ([a1c8e42](https://github.com/SundaeSwap-finance/sundae-sdk/commit/a1c8e42c78557cafd2a08d5ecd27e7d46fbe26c4))
- buffer check ([599b88f](https://github.com/SundaeSwap-finance/sundae-sdk/commit/599b88f38deee3f2765830507b63ed8b4bc1f51f))
- calculation of output and minReceived ([9e9780a](https://github.com/SundaeSwap-finance/sundae-sdk/commit/9e9780aff9e9bc265129932f8f57c1de754e0d6f))
- cancel redeemer was wrong ([f3ad3b9](https://github.com/SundaeSwap-finance/sundae-sdk/commit/f3ad3b9a32f28d7451ec8a08d516ab3e1a150754))
- complete API ([cdd9baf](https://github.com/SundaeSwap-finance/sundae-sdk/commit/cdd9baf43e0358fea4996421e993eb8d32a5f188))
- debugger statement ([216816d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/216816dbd620b8b4fbd6982646f29d1a4e33a06c))
- deposit amount on withdraw ([bedd47d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/bedd47d30057cc98ec1d6cd6cfe927d93ca36f60))
- doc generation ([6de530b](https://github.com/SundaeSwap-finance/sundae-sdk/commit/6de530b9836be0a2f1c5739aa208a4fbc30ba80d))
- doc structure ([69deaca](https://github.com/SundaeSwap-finance/sundae-sdk/commit/69deaca616b9278834305bb2effaf34eefac6201))
- ensure datum coverage for legacy inputs ([3045935](https://github.com/SundaeSwap-finance/sundae-sdk/commit/30459359f42c75f0867d62a5a45a9e4cf3db5504))
- ensure that a tx does not complete prematurely ([76c2cc4](https://github.com/SundaeSwap-finance/sundae-sdk/commit/76c2cc418187cfab4678baf5873d7e942e0d391b))
- error when updating lock position ([806f039](https://github.com/SundaeSwap-finance/sundae-sdk/commit/806f039c29b172e589f1104acdf6eda3ee82f0bd))
- incorrect config for limitSwap ([1597851](https://github.com/SundaeSwap-finance/sundae-sdk/commit/1597851b4f576d2227a01b15c8bbc33f9d4fafc1))
- mainnet stats url ([2c190d6](https://github.com/SundaeSwap-finance/sundae-sdk/commit/2c190d68adbf7225e74d037096b10f976cabe91e))
- merge issues with relative imports ([fd054be](https://github.com/SundaeSwap-finance/sundae-sdk/commit/fd054be963c05651a865b25aff0cc38ec9bd6892))
- narrow logic condition for swap direction ([dbd5962](https://github.com/SundaeSwap-finance/sundae-sdk/commit/dbd59622b295cad96e0609e94960e57bf29099c8))
- old references ([1f740fc](https://github.com/SundaeSwap-finance/sundae-sdk/commit/1f740fc58544acc994ad74056eb54647b3853994))
- remove percent option ([d1dff1d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/d1dff1dda2c05d631079411246b6f33d5ad78325))
- review comment ([6acd99a](https://github.com/SundaeSwap-finance/sundae-sdk/commit/6acd99a05b40956cf4034b9dd9e962e30d5af79a))
- zap was swapping full supplied amount ([4733ae3](https://github.com/SundaeSwap-finance/sundae-sdk/commit/4733ae3644adfe8a69a5a6b1ff6c5a92a885dd0c))

### Features

- add referral fee ([d31a408](https://github.com/SundaeSwap-finance/sundae-sdk/commit/d31a4086ab341b2331fdf1aa0feed3e55716e9a9))
- add support for zaps ([10e017b](https://github.com/SundaeSwap-finance/sundae-sdk/commit/10e017bffcdb867fe859a562938cc5ee7616b00e))
- add testing exports ([75463b8](https://github.com/SundaeSwap-finance/sundae-sdk/commit/75463b8e4fc4f6a6fb5640271ea1007b72f56132))
- **cancel:** adds cancellation ([7b68059](https://github.com/SundaeSwap-finance/sundae-sdk/commit/7b680594e3270241074e384fbbd3c189b4a08916))

# [1.0.0-beta.2](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.0-beta.1...@sundaeswap/core@1.0.0-beta.2) (2023-11-01)

**Note:** Version bump only for package @sundaeswap/core

# [1.0.0-beta.1](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/core@1.0.0-beta.0...@sundaeswap/core@1.0.0-beta.1) (2023-10-20)

**Note:** Version bump only for package @sundaeswap/core

# 1.0.0-beta.0 (2023-10-12)

### Bug Fixes

- doc generation ([6de530b](https://github.com/SundaeSwap-finance/sundae-sdk/commit/6de530b9836be0a2f1c5739aa208a4fbc30ba80d))

# 1.1.0-alpha.5 (2023-08-22)

### Bug Fixes

- debugger statement ([216816d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/216816dbd620b8b4fbd6982646f29d1a4e33a06c))

# 1.1.0-alpha.4 (2023-08-22)

# 1.0.0-alpha.3 (2023-08-22)

# 1.0.0-alpha.2 (2023-08-08)

### Bug Fixes

- deposit amount on withdraw ([bedd47d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/bedd47d30057cc98ec1d6cd6cfe927d93ca36f60))

# 1.0.0-alpha.1 (2023-08-03)

### Bug Fixes

- remove percent option ([d1dff1d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/d1dff1dda2c05d631079411246b6f33d5ad78325))
- review comment ([6acd99a](https://github.com/SundaeSwap-finance/sundae-sdk/commit/6acd99a05b40956cf4034b9dd9e962e30d5af79a))

### Features

- add referral fee ([d31a408](https://github.com/SundaeSwap-finance/sundae-sdk/commit/d31a4086ab341b2331fdf1aa0feed3e55716e9a9))

# 1.0.0-alpha.0 (2023-07-19)

### Bug Fixes

- complete API ([cdd9baf](https://github.com/SundaeSwap-finance/sundae-sdk/commit/cdd9baf43e0358fea4996421e993eb8d32a5f188))

# 0.2.0-alpha.34 (2023-07-18)

# 0.2.0-alpha.33 (2023-07-12)

### Bug Fixes

- zap was swapping full supplied amount ([4733ae3](https://github.com/SundaeSwap-finance/sundae-sdk/commit/4733ae3644adfe8a69a5a6b1ff6c5a92a885dd0c))

# 0.2.0-alpha.32 (2023-07-07)

### Bug Fixes

- cancel redeemer was wrong ([f3ad3b9](https://github.com/SundaeSwap-finance/sundae-sdk/commit/f3ad3b9a32f28d7451ec8a08d516ab3e1a150754))

# 0.2.0-alpha.31 (2023-07-06)

# 0.2.0-alpha.30 (2023-07-05)

# 0.2.0-alpha.29 (2023-07-05)

### Bug Fixes

- error when updating lock position ([806f039](https://github.com/SundaeSwap-finance/sundae-sdk/commit/806f039c29b172e589f1104acdf6eda3ee82f0bd))

# 0.2.0-alpha.28 (2023-07-03)

# 0.2.0-alpha.27 (2023-07-03)

### Bug Fixes

- ensure datum coverage for legacy inputs ([3045935](https://github.com/SundaeSwap-finance/sundae-sdk/commit/30459359f42c75f0867d62a5a45a9e4cf3db5504))

# 0.2.0-alpha.26 (2023-07-03)

# 0.2.0-alpha.25 (2023-06-30)

# 0.2.0-alpha.24 (2023-06-27)

# 0.2.0-alpha.23 (2023-06-14)

# 0.2.0-alpha.22 (2023-06-13)

# 0.2.0-alpha.21 (2023-05-22)

### Bug Fixes

- annotate type ([a1c8e42](https://github.com/SundaeSwap-finance/sundae-sdk/commit/a1c8e42c78557cafd2a08d5ecd27e7d46fbe26c4))

# 0.2.0-alpha.20 (2023-05-22)

# 0.2.0-alpha.19 (2023-05-22)

### Bug Fixes

- incorrect config for limitSwap ([1597851](https://github.com/SundaeSwap-finance/sundae-sdk/commit/1597851b4f576d2227a01b15c8bbc33f9d4fafc1))

# 0.2.0-alpha.18 (2023-05-19)

# 0.2.0-alpha.17 (2023-05-17)

### Bug Fixes

- ensure that a tx does not complete prematurely ([76c2cc4](https://github.com/SundaeSwap-finance/sundae-sdk/commit/76c2cc418187cfab4678baf5873d7e942e0d391b))

# 0.2.0-alpha.16 (2023-05-16)

# 0.2.0-alpha.15 (2023-05-09)

### Bug Fixes

- old references ([1f740fc](https://github.com/SundaeSwap-finance/sundae-sdk/commit/1f740fc58544acc994ad74056eb54647b3853994))

# 0.2.0-alpha.14 (2023-05-05)

### Bug Fixes

- calculation of output and minReceived ([9e9780a](https://github.com/SundaeSwap-finance/sundae-sdk/commit/9e9780aff9e9bc265129932f8f57c1de754e0d6f))

# 0.2.0-alpha.13 (2023-04-18)

### Bug Fixes

- mainnet stats url ([2c190d6](https://github.com/SundaeSwap-finance/sundae-sdk/commit/2c190d68adbf7225e74d037096b10f976cabe91e))

# 0.2.0-alpha.12 (2023-04-17)

### Bug Fixes

- allow mainnet addresses ([0ccb9ac](https://github.com/SundaeSwap-finance/sundae-sdk/commit/0ccb9ac8c21a5132762258b60c4f4fbac50ee286))

# 0.2.0-alpha.11 (2023-04-11)

### Bug Fixes

- narrow logic condition for swap direction ([dbd5962](https://github.com/SundaeSwap-finance/sundae-sdk/commit/dbd59622b295cad96e0609e94960e57bf29099c8))

# 0.2.0-alpha.10 (2023-03-28)

# 0.2.0-alpha.9 (2023-02-28)

# 0.2.0-alpha.8 (2023-02-23)

# 0.2.0-alpha.7 (2023-02-15)

# 0.2.0-alpha.6 (2023-02-15)

### Bug Fixes

- buffer check ([599b88f](https://github.com/SundaeSwap-finance/sundae-sdk/commit/599b88f38deee3f2765830507b63ed8b4bc1f51f))

# 0.2.0-alpha.5 (2023-02-15)

# 0.2.0-alpha.4 (2023-02-14)

# 0.2.0-alpha.3 (2023-02-14)

### Features

- **cancel:** adds cancellation ([7b68059](https://github.com/SundaeSwap-finance/sundae-sdk/commit/7b680594e3270241074e384fbbd3c189b4a08916))

# 0.2.0-alpha.2 (2023-02-08)

### Features

- add support for zaps ([10e017b](https://github.com/SundaeSwap-finance/sundae-sdk/commit/10e017bffcdb867fe859a562938cc5ee7616b00e))

# 0.2.0-alpha.1 (2023-01-25)

### Bug Fixes

- merge issues with relative imports ([fd054be](https://github.com/SundaeSwap-finance/sundae-sdk/commit/fd054be963c05651a865b25aff0cc38ec9bd6892))

# 0.2.0-alpha.0 (2023-01-24)

### Features

- add testing exports ([75463b8](https://github.com/SundaeSwap-finance/sundae-sdk/commit/75463b8e4fc4f6a6fb5640271ea1007b72f56132))

## 0.1.7-alpha.1 (2023-01-23)

## 0.1.7-alpha.0 (2023-01-23)

### Bug Fixes

- doc structure ([69deaca](https://github.com/SundaeSwap-finance/sundae-sdk/commit/69deaca616b9278834305bb2effaf34eefac6201))

# [1.1.0-alpha.5](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v1.1.0-alpha.4...v1.1.0-alpha.5) (2023-08-22)

### Bug Fixes

- debugger statement ([216816d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/216816dbd620b8b4fbd6982646f29d1a4e33a06c))

# [1.1.0-alpha.4](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v1.0.0-alpha.3...v1.1.0-alpha.4) (2023-08-22)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [1.0.0-alpha.3](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v1.0.0-alpha.2...v1.0.0-alpha.3) (2023-08-22)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [1.0.0-alpha.2](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v1.0.0-alpha.1...v1.0.0-alpha.2) (2023-08-08)

### Bug Fixes

- deposit amount on withdraw ([bedd47d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/bedd47d30057cc98ec1d6cd6cfe927d93ca36f60))

# [1.0.0-alpha.1](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v1.0.0-alpha.0...v1.0.0-alpha.1) (2023-08-03)

### Bug Fixes

- remove percent option ([d1dff1d](https://github.com/SundaeSwap-finance/sundae-sdk/commit/d1dff1dda2c05d631079411246b6f33d5ad78325))
- review comment ([6acd99a](https://github.com/SundaeSwap-finance/sundae-sdk/commit/6acd99a05b40956cf4034b9dd9e962e30d5af79a))

### Features

- add referral fee ([d31a408](https://github.com/SundaeSwap-finance/sundae-sdk/commit/d31a4086ab341b2331fdf1aa0feed3e55716e9a9))

# [1.0.0-alpha.0](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.34...v1.0.0-alpha.0) (2023-07-19)

### Bug Fixes

- complete API ([cdd9baf](https://github.com/SundaeSwap-finance/sundae-sdk/commit/cdd9baf43e0358fea4996421e993eb8d32a5f188))

# [0.2.0-alpha.34](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.33...v0.2.0-alpha.34) (2023-07-18)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.33](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.32...v0.2.0-alpha.33) (2023-07-12)

### Bug Fixes

- zap was swapping full supplied amount ([4733ae3](https://github.com/SundaeSwap-finance/sundae-sdk/commit/4733ae3644adfe8a69a5a6b1ff6c5a92a885dd0c))

# [0.2.0-alpha.32](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.31...v0.2.0-alpha.32) (2023-07-07)

### Bug Fixes

- cancel redeemer was wrong ([f3ad3b9](https://github.com/SundaeSwap-finance/sundae-sdk/commit/f3ad3b9a32f28d7451ec8a08d516ab3e1a150754))

# [0.2.0-alpha.31](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.30...v0.2.0-alpha.31) (2023-07-06)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.30](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.29...v0.2.0-alpha.30) (2023-07-05)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.29](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.28...v0.2.0-alpha.29) (2023-07-05)

### Bug Fixes

- error when updating lock position ([806f039](https://github.com/SundaeSwap-finance/sundae-sdk/commit/806f039c29b172e589f1104acdf6eda3ee82f0bd))

# [0.2.0-alpha.28](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.27...v0.2.0-alpha.28) (2023-07-03)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.27](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.26...v0.2.0-alpha.27) (2023-07-03)

### Bug Fixes

- ensure datum coverage for legacy inputs ([3045935](https://github.com/SundaeSwap-finance/sundae-sdk/commit/30459359f42c75f0867d62a5a45a9e4cf3db5504))

# [0.2.0-alpha.26](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.25...v0.2.0-alpha.26) (2023-07-03)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.25](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.24...v0.2.0-alpha.25) (2023-06-30)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.24](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.23...v0.2.0-alpha.24) (2023-06-27)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.23](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.22...v0.2.0-alpha.23) (2023-06-14)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.22](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.21...v0.2.0-alpha.22) (2023-06-13)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.21](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.20...v0.2.0-alpha.21) (2023-05-22)

### Bug Fixes

- annotate type ([a1c8e42](https://github.com/SundaeSwap-finance/sundae-sdk/commit/a1c8e42c78557cafd2a08d5ecd27e7d46fbe26c4))

# [0.2.0-alpha.20](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.19...v0.2.0-alpha.20) (2023-05-22)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.19](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.18...v0.2.0-alpha.19) (2023-05-22)

### Bug Fixes

- incorrect config for limitSwap ([1597851](https://github.com/SundaeSwap-finance/sundae-sdk/commit/1597851b4f576d2227a01b15c8bbc33f9d4fafc1))

# [0.2.0-alpha.18](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.17...v0.2.0-alpha.18) (2023-05-19)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.17](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.16...v0.2.0-alpha.17) (2023-05-17)

### Bug Fixes

- ensure that a tx does not complete prematurely ([76c2cc4](https://github.com/SundaeSwap-finance/sundae-sdk/commit/76c2cc418187cfab4678baf5873d7e942e0d391b))

# [0.2.0-alpha.16](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.15...v0.2.0-alpha.16) (2023-05-16)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.15](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.14...v0.2.0-alpha.15) (2023-05-09)

### Bug Fixes

- old references ([1f740fc](https://github.com/SundaeSwap-finance/sundae-sdk/commit/1f740fc58544acc994ad74056eb54647b3853994))

# [0.2.0-alpha.14](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.13...v0.2.0-alpha.14) (2023-05-05)

### Bug Fixes

- calculation of output and minReceived ([9e9780a](https://github.com/SundaeSwap-finance/sundae-sdk/commit/9e9780aff9e9bc265129932f8f57c1de754e0d6f))

# [0.2.0-alpha.13](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.12...v0.2.0-alpha.13) (2023-04-18)

### Bug Fixes

- mainnet stats url ([2c190d6](https://github.com/SundaeSwap-finance/sundae-sdk/commit/2c190d68adbf7225e74d037096b10f976cabe91e))

# [0.2.0-alpha.12](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.11...v0.2.0-alpha.12) (2023-04-17)

### Bug Fixes

- allow mainnet addresses ([0ccb9ac](https://github.com/SundaeSwap-finance/sundae-sdk/commit/0ccb9ac8c21a5132762258b60c4f4fbac50ee286))

# [0.2.0-alpha.11](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.10...v0.2.0-alpha.11) (2023-04-11)

### Bug Fixes

- narrow logic condition for swap direction ([dbd5962](https://github.com/SundaeSwap-finance/sundae-sdk/commit/dbd59622b295cad96e0609e94960e57bf29099c8))

# [0.2.0-alpha.10](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.9...v0.2.0-alpha.10) (2023-03-28)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.9](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.8...v0.2.0-alpha.9) (2023-02-28)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.8](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.7...v0.2.0-alpha.8) (2023-02-23)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.7](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.6...v0.2.0-alpha.7) (2023-02-15)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.6](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.5...v0.2.0-alpha.6) (2023-02-15)

### Bug Fixes

- buffer check ([599b88f](https://github.com/SundaeSwap-finance/sundae-sdk/commit/599b88f38deee3f2765830507b63ed8b4bc1f51f))

# [0.2.0-alpha.5](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.4...v0.2.0-alpha.5) (2023-02-15)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.4](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.3...v0.2.0-alpha.4) (2023-02-14)

**Note:** Version bump only for package @sundaeswap/sdk-core

# [0.2.0-alpha.3](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.2...v0.2.0-alpha.3) (2023-02-14)

### Features

- **cancel:** adds cancellation ([7b68059](https://github.com/SundaeSwap-finance/sundae-sdk/commit/7b680594e3270241074e384fbbd3c189b4a08916))

# [0.2.0-alpha.2](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.1...v0.2.0-alpha.2) (2023-02-08)

### Features

- add support for zaps ([10e017b](https://github.com/SundaeSwap-finance/sundae-sdk/commit/10e017bffcdb867fe859a562938cc5ee7616b00e))

# [0.2.0-alpha.1](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.2.0-alpha.0...v0.2.0-alpha.1) (2023-01-25)

### Bug Fixes

- merge issues with relative imports ([fd054be](https://github.com/SundaeSwap-finance/sundae-sdk/commit/fd054be963c05651a865b25aff0cc38ec9bd6892))

# [0.2.0-alpha.0](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.1.7-alpha.1...v0.2.0-alpha.0) (2023-01-24)

### Features

- add testing exports ([75463b8](https://github.com/SundaeSwap-finance/sundae-sdk/commit/75463b8e4fc4f6a6fb5640271ea1007b72f56132))

## [0.1.7-alpha.1](https://github.com/SundaeSwap-finance/sundae-sdk/compare/v0.1.7-alpha.0...v0.1.7-alpha.1) (2023-01-23)

**Note:** Version bump only for package @sundaeswap/sdk-core

## 0.1.7-alpha.0 (2023-01-23)

### Bug Fixes

- doc structure ([69deaca](https://github.com/SundaeSwap-finance/sundae-sdk/commit/69deaca616b9278834305bb2effaf34eefac6201))

## [0.1.6](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/sdk-core@0.1.5...@sundaeswap/sdk-core@0.1.6) (2023-01-20)

**Note:** Version bump only for package @sundaeswap/sdk-core

## [0.1.5](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/sdk-core@0.1.4...@sundaeswap/sdk-core@0.1.5) (2023-01-12)

**Note:** Version bump only for package @sundaeswap/sdk-core

## [0.1.4](https://github.com/SundaeSwap-finance/sundae-sdk/compare/@sundaeswap/sdk-core@0.1.3...@sundaeswap/sdk-core@0.1.4) (2023-01-12)

**Note:** Version bump only for package @sundaeswap/sdk-core

## 0.1.3 (2023-01-12)

### Bug Fixes

- doc structure ([69deaca](https://github.com/SundaeSwap-finance/sundae-sdk/commit/69deaca616b9278834305bb2effaf34eefac6201))
