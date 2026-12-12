[**@sundaeswap/core**](../../README.md) • **Docs**

***

# Interface: IMintPoolV4Args

Arguments for creating a v4 pool via [TxBuilderV4.mintPool](../classes/TxBuilderV4.md#mintpool).

## Properties

### assets

> **assets**: `AssetAmount`\<`IAssetAmountMetadata`\>[]

The initial reserves — at least two distinct assets.

#### Defined in

[packages/core/src/TxBuilders/TxBuilder.V4.class.ts:332](https://github.com/SundaeSwap-finance/sundae-sdk/blob/main/packages/core/src/TxBuilders/TxBuilder.V4.class.ts#L332)

***

### curve

> **curve**: [`TPoolCurveV4`](../type-aliases/TPoolCurveV4.md)

The curve (pool kind) and its config.

#### Defined in

[packages/core/src/TxBuilders/TxBuilder.V4.class.ts:334](https://github.com/SundaeSwap-finance/sundae-sdk/blob/main/packages/core/src/TxBuilders/TxBuilder.V4.class.ts#L334)

***

### ownerAddress

> **ownerAddress**: `string`

The pool creator (bech32) — funds the seed UTxO and receives the circulating LP.

#### Defined in

[packages/core/src/TxBuilders/TxBuilder.V4.class.ts:336](https://github.com/SundaeSwap-finance/sundae-sdk/blob/main/packages/core/src/TxBuilders/TxBuilder.V4.class.ts#L336)

***

### poolStakeAddress?

> `optional` **poolStakeAddress**: `string`

A bech32 stake address. The pool address carries its credential, so the
pool's ADA delegates through it. Omitted, the pool address has no stake
credential and its ADA is never delegated. Only the pool address can say
this, and a pool's address never changes, so the choice is permanent.

#### Defined in

[packages/core/src/TxBuilders/TxBuilder.V4.class.ts:343](https://github.com/SundaeSwap-finance/sundae-sdk/blob/main/packages/core/src/TxBuilders/TxBuilder.V4.class.ts#L343)

***

### referenceTokenAddress?

> `optional` **referenceTokenAddress**: `string`

A bech32 address for the CIP-68 reference (`100`) token. Defaults to
`ownerAddress`. Never a pool address or a stake address. A pool spend
requires the pool's own datum, so a token there could never move, and
Destroy, which burns it, could never run. The output carries an inline
Void datum, so a script address works if its script accepts that datum.

#### Defined in

[packages/core/src/TxBuilders/TxBuilder.V4.class.ts:351](https://github.com/SundaeSwap-finance/sundae-sdk/blob/main/packages/core/src/TxBuilders/TxBuilder.V4.class.ts#L351)

***

### totalLp?

> `optional` **totalLp**: `bigint`

Override the initial circulating LP supply (also the preminted buffer). When
omitted it is computed per curve — for constant-sum, `Σ price_i·reserve_i`.

#### Defined in

[packages/core/src/TxBuilders/TxBuilder.V4.class.ts:356](https://github.com/SundaeSwap-finance/sundae-sdk/blob/main/packages/core/src/TxBuilders/TxBuilder.V4.class.ts#L356)
