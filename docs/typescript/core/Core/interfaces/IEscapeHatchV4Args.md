[**@sundaeswap/core**](../../README.md) • **Docs**

***

# Interface: IEscapeHatchV4Args

Arguments for redeeming LP directly against a pool via [TxBuilderV4.escapeHatch](../classes/TxBuilderV4.md#escapehatch).

## Properties

### ident

> **ident**: `string`

The pool identifier (28-byte hex).

#### Defined in

[packages/core/src/TxBuilders/TxBuilder.V4.class.ts:363](https://github.com/SundaeSwap-finance/sundae-sdk/blob/main/packages/core/src/TxBuilders/TxBuilder.V4.class.ts#L363)

***

### redeemedLp

> **redeemedLp**: `bigint`

The LP to burn. Must be positive and at most the pool's circulating LP.

#### Defined in

[packages/core/src/TxBuilders/TxBuilder.V4.class.ts:365](https://github.com/SundaeSwap-finance/sundae-sdk/blob/main/packages/core/src/TxBuilders/TxBuilder.V4.class.ts#L365)
