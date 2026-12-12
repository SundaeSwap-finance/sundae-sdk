[**@sundaeswap/core**](../README.md) • **Docs**

***

# Core

The primary types and exports for interacting with the core
SundaeSwap protocol.

## Index

### Enumerations

- [EContractVersion](enumerations/EContractVersion.md)
- [EDatumType](enumerations/EDatumType.md)
- [EDestinationType](enumerations/EDestinationType.md)
- [EPoolCoin](enumerations/EPoolCoin.md)
- [EPoolCurve](enumerations/EPoolCurve.md)
- [EPoolSearchType](enumerations/EPoolSearchType.md)
- [ESwapType](enumerations/ESwapType.md)
- [EV4BasicConstraint](enumerations/EV4BasicConstraint.md)

### Classes

- [BlazeHelper](classes/BlazeHelper.md)
- [CancelConfig](classes/CancelConfig.md)
- [Config](classes/Config.md)
- [DatumBuilderAbstract](classes/DatumBuilderAbstract.md)
- [DatumBuilderNftCheck](classes/DatumBuilderNftCheck.md)
- [DatumBuilderStableswaps](classes/DatumBuilderStableswaps.md)
- [DatumBuilderV1](classes/DatumBuilderV1.md)
- [DatumBuilderV3](classes/DatumBuilderV3.md)
- [DatumBuilderV4](classes/DatumBuilderV4.md)
- [DepositConfig](classes/DepositConfig.md)
- [OrderConfig](classes/OrderConfig.md)
- [SundaeSDK](classes/SundaeSDK.md)
- [SwapConfig](classes/SwapConfig.md)
- [TxBuilderStableswaps](classes/TxBuilderStableswaps.md)
- [TxBuilderV1](classes/TxBuilderV1.md)
- [TxBuilderV3](classes/TxBuilderV3.md)
- [TxBuilderV4](classes/TxBuilderV4.md)
- [WithdrawConfig](classes/WithdrawConfig.md)
- [ZapConfig](classes/ZapConfig.md)

### Interfaces

- [IArguments](interfaces/IArguments.md)
- [IBaseConfig](interfaces/IBaseConfig.md)
- [IBasicV4Args](interfaces/IBasicV4Args.md)
- [IBatchV4Args](interfaces/IBatchV4Args.md)
- [ICancelConfigArgs](interfaces/ICancelConfigArgs.md)
- [IChainLegV4](interfaces/IChainLegV4.md)
- [IComposedTx](interfaces/IComposedTx.md)
- [ICurrentFeeFromDecayingFeeArgs](interfaces/ICurrentFeeFromDecayingFeeArgs.md)
- [IDatumBuilderBaseV3Args](interfaces/IDatumBuilderBaseV3Args.md)
- [IDatumBuilderDepositV3Args](interfaces/IDatumBuilderDepositV3Args.md)
- [IDatumBuilderMintPoolArgs](interfaces/IDatumBuilderMintPoolArgs.md)
- [IDatumBuilderMintStablePoolArgs](interfaces/IDatumBuilderMintStablePoolArgs.md)
- [IDatumBuilderNftCheckArgs](interfaces/IDatumBuilderNftCheckArgs.md)
- [IDatumBuilderPoolMintRedeemerV3Args](interfaces/IDatumBuilderPoolMintRedeemerV3Args.md)
- [IDatumBuilderStrategyV3Args](interfaces/IDatumBuilderStrategyV3Args.md)
- [IDatumBuilderSwapV3Args](interfaces/IDatumBuilderSwapV3Args.md)
- [IDatumBuilderV4OrderArgs](interfaces/IDatumBuilderV4OrderArgs.md)
- [IDatumBuilderWithdrawV3Args](interfaces/IDatumBuilderWithdrawV3Args.md)
- [IDepositArguments](interfaces/IDepositArguments.md)
- [IDepositConfigArgs](interfaces/IDepositConfigArgs.md)
- [IEscapeHatchV4Args](interfaces/IEscapeHatchV4Args.md)
- [IFeesConfig](interfaces/IFeesConfig.md)
- [IFractionV4](interfaces/IFractionV4.md)
- [ILimitSwap](interfaces/ILimitSwap.md)
- [IMarketSwap](interfaces/IMarketSwap.md)
- [IMigrateLiquidityConfig](interfaces/IMigrateLiquidityConfig.md)
- [IMigrateYieldFarmingLiquidityConfig](interfaces/IMigrateYieldFarmingLiquidityConfig.md)
- [IMintNftCheckPoolConfigArgs](interfaces/IMintNftCheckPoolConfigArgs.md)
- [IMintPoolConfigArgs](interfaces/IMintPoolConfigArgs.md)
- [IMintPoolV4Args](interfaces/IMintPoolV4Args.md)
- [IOrderConfigArgs](interfaces/IOrderConfigArgs.md)
- [IOrderRouteSwapArgs](interfaces/IOrderRouteSwapArgs.md)
- [IOrderRouteSwapV4Args](interfaces/IOrderRouteSwapV4Args.md)
- [IOrderV4Base](interfaces/IOrderV4Base.md)
- [IPoolBand](interfaces/IPoolBand.md)
- [IPoolByAssetQuery](interfaces/IPoolByAssetQuery.md)
- [IPoolByIdentQuery](interfaces/IPoolByIdentQuery.md)
- [IPoolByPairQuery](interfaces/IPoolByPairQuery.md)
- [IPoolBySearchTermQuery](interfaces/IPoolBySearchTermQuery.md)
- [IPoolData](interfaces/IPoolData.md)
- [IPoolDataAsset](interfaces/IPoolDataAsset.md)
- [IPoolDate](interfaces/IPoolDate.md)
- [IPoolQueryLegacy](interfaces/IPoolQueryLegacy.md)
- [IPoolV4](interfaces/IPoolV4.md)
- [IStrategyConfigArgs](interfaces/IStrategyConfigArgs.md)
- [IStrategyV4Args](interfaces/IStrategyV4Args.md)
- [ISundaeProtocolParams](interfaces/ISundaeProtocolParams.md)
- [ISundaeProtocolParamsFull](interfaces/ISundaeProtocolParamsFull.md)
- [ISundaeProtocolReference](interfaces/ISundaeProtocolReference.md)
- [ISundaeProtocolSetting](interfaces/ISundaeProtocolSetting.md)
- [ISundaeProtocolValidator](interfaces/ISundaeProtocolValidator.md)
- [ISundaeProtocolValidatorFull](interfaces/ISundaeProtocolValidatorFull.md)
- [ISundaeSDKOptions](interfaces/ISundaeSDKOptions.md)
- [ISwapArguments](interfaces/ISwapArguments.md)
- [ISwapConfigArgs](interfaces/ISwapConfigArgs.md)
- [ISwapV4Args](interfaces/ISwapV4Args.md)
- [ITxBuilderCompleteTxArgs](interfaces/ITxBuilderCompleteTxArgs.md)
- [ITxBuilderFees](interfaces/ITxBuilderFees.md)
- [ITxBuilderReferralFee](interfaces/ITxBuilderReferralFee.md)
- [ITxBuilderSubmit](interfaces/ITxBuilderSubmit.md)
- [ITxBuilderV1BlazeParams](interfaces/ITxBuilderV1BlazeParams.md)
- [IUpdateArgs](interfaces/IUpdateArgs.md)
- [IUpdateV4Args](interfaces/IUpdateV4Args.md)
- [IWithdrawArguments](interfaces/IWithdrawArguments.md)
- [IWithdrawConfigArgs](interfaces/IWithdrawConfigArgs.md)
- [IZapArguments](interfaces/IZapArguments.md)
- [IZapConfigArgs](interfaces/IZapConfigArgs.md)

### Type Aliases

- [TCancelerAddress](type-aliases/TCancelerAddress.md)
- [TChainLeg](type-aliases/TChainLeg.md)
- [TChainLegLegacy](type-aliases/TChainLegLegacy.md)
- [TConditionDatumArgs](type-aliases/TConditionDatumArgs.md)
- [TDatum](type-aliases/TDatum.md)
- [TDatumHash](type-aliases/TDatumHash.md)
- [TDatumInline](type-aliases/TDatumInline.md)
- [TDatumNone](type-aliases/TDatumNone.md)
- [TDatumResult](type-aliases/TDatumResult.md)
- [TDepositMixed](type-aliases/TDepositMixed.md)
- [TDepositSingle](type-aliases/TDepositSingle.md)
- [TDestination](type-aliases/TDestination.md)
- [TDestinationAddress](type-aliases/TDestinationAddress.md)
- [TDestinationFixed](type-aliases/TDestinationFixed.md)
- [TDestinationSelf](type-aliases/TDestinationSelf.md)
- [TFee](type-aliases/TFee.md)
- [TIdent](type-aliases/TIdent.md)
- [TOrderAddressesArgs](type-aliases/TOrderAddressesArgs.md)
- [TPoolCurveV4](type-aliases/TPoolCurveV4.md)
- [TPubKeyHash](type-aliases/TPubKeyHash.md)
- [TSwap](type-aliases/TSwap.md)
- [TSwapType](type-aliases/TSwapType.md)
- [TUpdateConfig](type-aliases/TUpdateConfig.md)
- [TUpdateStrategy](type-aliases/TUpdateStrategy.md)
- [TUpdateSwap](type-aliases/TUpdateSwap.md)
- [TUpdateV4Order](type-aliases/TUpdateV4Order.md)
- [TUTXO](type-aliases/TUTXO.md)
- [TV4ChainFirstLeg](type-aliases/TV4ChainFirstLeg.md)
- [TWithdraw](type-aliases/TWithdraw.md)

### Variables

- [ADA\_ASSET\_ID](variables/ADA_ASSET_ID.md)
- [MIN\_ASSET\_LENGTH](variables/MIN_ASSET_LENGTH.md)
- [V1\_MAX\_POOL\_IDENT\_LENGTH](variables/V1_MAX_POOL_IDENT_LENGTH.md)
- [V3\_POOL\_IDENT\_LENGTH](variables/V3_POOL_IDENT_LENGTH.md)
- [V4\_ORDER\_CONFIG\_LABEL](variables/V4_ORDER_CONFIG_LABEL.md)
- [V4\_VALIDATORS](variables/V4_VALIDATORS.md)

### Exported TxBuilders

- [TxBuilderAbstractV1](classes/TxBuilderAbstractV1.md)
- [TxBuilderAbstractV3](classes/TxBuilderAbstractV3.md)
- [TxBuilderAbstractV4](classes/TxBuilderAbstractV4.md)

### Extension Builders

- [QueryProvider](classes/QueryProvider.md)

### Extensions

- [QueryProviderSundaeSwap](classes/QueryProviderSundaeSwap.md)
- [QueryProviderSundaeSwapLegacy](classes/QueryProviderSundaeSwapLegacy.md)

### Utility Types

- [TSupportedNetworks](type-aliases/TSupportedNetworks.md)
