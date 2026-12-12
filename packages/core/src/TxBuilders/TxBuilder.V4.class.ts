import { ConcentratedLiquidityPool } from "@sundaeswap/math";
import { parse, Void } from "@blaze-cardano/data";
import { Blaze, Core, makeValue, Provider, Wallet } from "@blaze-cardano/sdk";
import { AssetAmount, IAssetAmountMetadata } from "@sundaeswap/asset";

import type {
  ICancelConfigArgs,
  IComposedTx,
  ISundaeProtocolParamsFull,
  ISundaeProtocolReference,
  ISundaeProtocolSetting,
  ISundaeProtocolValidatorFull,
  ITxBuilderFees,
  ITxBuilderReferralFee,
  TChainLeg,
  TSupportedNetworks,
  TUTXO,
} from "../@types/index.js";
import { EContractVersion } from "../@types/index.js";
import { CancelConfig } from "../Configs/CancelConfig.class.js";
import { EDatumType, TDestinationAddress } from "../@types/datumbuilder.js";
import { TxBuilderAbstractV4 } from "../Abstracts/TxBuilderAbstract.V4.class.js";
import {
  ADA_METADATA,
  ORDER_DEPOSIT_DEFAULT,
  ORDER_ROUTE_DEPOSIT_DEFAULT,
} from "../constants.js";
import { SwapConfig } from "../Configs/SwapConfig.class.js";
import { V4Types } from "../DatumBuilders/ContractTypes/index.js";
import {
  DatumBuilderV4,
  EV4BasicConstraint,
} from "../DatumBuilders/DatumBuilder.V4.class.js";
import { QueryProviderSundaeSwap } from "../QueryProviders/QueryProviderSundaeSwap.js";
import { BlazeHelper } from "../Utilities/BlazeHelper.class.js";
import {
  buildChainLeg,
  isChainLegV4,
  legacyLegMinOutput,
} from "../Utilities/ChainLeg.js";
import { SundaeUtils } from "../Utilities/SundaeUtils.class.js";

type TBlazeTx = ReturnType<Blaze<Provider, Wallet>["newTransaction"]>;

/**
 * The validator titles the v4 builder resolves out of the protocol params
 * (via the Sundae API `protocols` query — the same source V3 uses). These are
 * the deployment's canonical module keys, matching the `V4` entry in the
 * `*-sundae-protocol--protocol` table, which is populated from the sundae-v4
 * deployment blueprint (`<network>-blueprint.json`) — dotted `module.purpose`
 * titles matching the V1/V3/Stableswaps convention (`pool.mint`,
 * `order.spend`, …), not the kebab-case names the scooper's own config uses.
 */
export const V4_VALIDATORS = {
  /** The order spend validator — its hash forms the order script address. */
  order: "order.spend",
  /** The swap-order constraint module — keyed in a Swap order's constraints. */
  swapConstraint: "swap_order.withdraw",
  /** The basic-order constraint module — keyed in Deposit/Withdraw/Claim orders. */
  basicConstraint: "basic_order.withdraw",
  /** The route-order constraint module — keyed in route-carrying packages. */
  routeConstraint: "route_order.withdraw",
  /** The strategy-order constraint module — keyed in a strategy order's constraints. */
  strategyConstraint: "strategy_order.withdraw",
  /** The fairness-order constraint module — keyed in pre-audit packages; the
   *  audited launch packages carry the fee constraint instead. Which
   *  constraints a package requires is deployment-defined (its OrderConfig). */
  fairnessConstraint: "fairness_order.withdraw",
  /** The fee constraint — the once-per-scoop service-fee aggregator required
   *  by the audited `trade + fee` order packages (docs/fee-system.md). */
  feeConstraint: "fee_constraint.withdraw",
  /** The pool NFT minting policy. */
  poolMint: "pool.mint",
  /** The pool spend validator — its hash is the pool script address. */
  pool: "pool.spend",
  /** The constant-sum curve module. */
  constantSum: "constant_sum.withdraw",
  /** The fee-split module carried by every pool. */
  feeSplit: "fee_split.withdraw",
  /** The fairness pool module (distinct from the `fairness_order` constraint). */
  fairnessModule: "fairness.withdraw",
  /** The concentrated-liquidity curve module. */
  concentratedLiquidity: "concentrated_liquidity.withdraw",
  /** The price-and-volume oracle module a pool may carry beside its curve. */
  oracle: "oracle.withdraw",
} as const;

/**
 * The title a protocol row gave the concentrated-liquidity module before the
 * module was renamed. `mintPool` falls back to it when the protocol row has
 * no `V4_VALIDATORS.concentratedLiquidity` entry.
 */
const LEGACY_CONCENTRATED_LIQUIDITY_TITLE =
  "banded_concentrated_liquidity.withdraw";

/**
 * Default order economics (see sundae-v4 docs/fee-system.md). Callers can
 * override per order.
 *
 * `DEFAULT_BUDGET` is the lifetime `service_budget`; at 3 ADA it funds one
 * partial fill plus a terminal settlement at the default cap.
 * `DEFAULT_MAX_PER_EXECUTION` is the per-scoop cap — the flat fee a terminal
 * fill settles at, and what buys the scooper's routing fan-out (2 ADA covers
 * `baseFee + 2·feePerStep` at the current fee settings, i.e. up to a 2-pool
 * route). Used only when the fee-settings node can't be resolved.
 */
const DEFAULT_BUDGET = 3_000_000n;
const DEFAULT_MAX_PER_EXECUTION = 2_000_000n;
/**
 * The most orders {@link TxBuilderV4.orderRouteSwap} chains. Each order nests
 * the next one's datum, and SundaeSwap's Go datum parsers stop at 32 levels of
 * CBOR nesting, which a chain of 10 orders exceeds. Five leaves room for a
 * custom destination's own datum.
 */
const MAX_CHAIN_ORDERS = 5;

/** Min-ADA overhead for a token-only pool UTxO (no ADA reserve). */
const POOL_MIN_ADA = 3_000_000n;
/** Min-ADA for the CIP-68 reference-token output parked at the pool address. */
const POOL_REF_MIN_ADA = 2_000_000n;

/**
 * The settings `label` of the OrderConfig entry each order type fulfills. Used
 * to resolve an order's `config_token` from the protocol query's indexed
 * settings when the caller doesn't pass one explicitly.
 */
export const V4_ORDER_CONFIG_LABEL = {
  swap: "swap-order",
  basic: "basic-order",
  strategy: "strategy-order",
} as const;

/**
 * Shared shape for placing a v4 order. `budget` is the max batcher fee the
 * order will pay (lovelace); `configToken` is the asset name of the OrderConfig
 * settings entry this order's constraints must satisfy. Both are protocol/
 * settings-derived; until the protocol query exposes them they are supplied
 * here explicitly.
 */
export interface IOrderV4Base {
  /** The order owner (bech32). Also the default payout destination. */
  ownerAddress: string;
  /** Where fills pay out. Defaults to a `Fixed` destination at `ownerAddress`. */
  destination?: TDestinationAddress | "Self";
  /**
   * Lifetime service-fee allocation (`service_budget`), in lovelace. Defaults
   * to `DEFAULT_BUDGET` (3 ADA).
   */
  budget?: bigint;
  /**
   * Flat per-scoop fee cap (`max_per_execution`), in lovelace — also the
   * terminal-settlement amount, and the scooper's routing-fan-out budget
   * (`maxPerExecution / costPerPool` pools). Defaults to
   * `baseFee + 2·feePerStep` from the protocol's fee settings, falling back to
   * `DEFAULT_MAX_PER_EXECUTION` (2 ADA). Too small a value makes the order
   * unroutable: below `baseFee` the scooper can't afford a single pool.
   */
  maxPerExecution?: bigint;
  /**
   * The OrderConfig settings-entry asset name whose `required_constraints` this
   * order fulfills. Optional — when omitted it is resolved from the protocol
   * query's indexed settings (the entry labeled `swap-order` / `basic-order`).
   * Pass it explicitly to override, or if the API isn't serving settings yet.
   */
  configToken?: string;
  referralFee?: ITxBuilderReferralFee;
}

/** Arguments for placing a v4 swap order via `TxBuilderV4.swap`. */
export interface ISwapV4Args extends IOrderV4Base {
  /** The asset (and amount) being offered into the swap. */
  offered: AssetAmount<IAssetAmountMetadata>;
  /** The minimum the owner will accept, per asset. */
  minReceived:
    | AssetAmount<IAssetAmountMetadata>
    | AssetAmount<IAssetAmountMetadata>[];
}

/** Arguments for placing a v4 basic order via `TxBuilderV4.basic`/`deposit`/`withdraw`. */
export interface IBasicV4Args extends IOrderV4Base {
  /** Deposit / Withdraw / Claim. */
  type: EV4BasicConstraint;
  /** The assets (and amounts) offered. */
  offered: AssetAmount<IAssetAmountMetadata>[];
  /** The minimum received, per asset. */
  minReceived: AssetAmount<IAssetAmountMetadata>[];
}

/**
 * Arguments for placing a v4 strategy order via `TxBuilderV4.strategy`. The
 * order locks the offered assets; a designated strategist later signs a
 * `StrategyExecution` (off-chain) that the scooper fills. The order carries the
 * full `[strategy-order, route-order, fairness-order]` constraint set.
 */
export interface IStrategyV4Args extends IOrderV4Base {
  /** The assets (and amounts) locked for the strategy to execute against. */
  offered: AssetAmount<IAssetAmountMetadata>[];
  /**
   * The party authorized to sign executions — a bech32 address (single-`Signature`
   * auth) or an explicit `MultisigScript` for richer authorization.
   */
  authSigner: string | V4Types.MultisigScript;
  /**
   * Allowed final payout destinations an execution may route to (an execution
   * picks one by index, or falls back to the order's own destination).
   * Defaults to `[]`.
   */
  finalDestinations?: TDestinationAddress[];
}

/**
 * The replacement order for an {@link TxBuilderV4.update} — a fresh swap or
 * basic order placed in the same transaction that cancels the old one. The
 * `kind` discriminator selects which constraint set the new order carries.
 */
/**
 * The order shapes an update may produce. No `swap` member: an update cancels
 * and re-places, so replacing a route order is placing one, and that is outside
 * the audited surface (see {@link TxBuilderV4.swap}). An existing route order
 * can still be cancelled.
 */
export type TUpdateV4Order = { kind: "basic" } & IBasicV4Args;

/**
 * Arguments for placing several basic orders in one transaction via
 * {@link TxBuilderV4.batch}.
 */
export interface IBatchV4Args {
  /**
   * The orders to place. Each carries its own type, offered assets and
   * minimums; their `referralFee` fields are ignored in favour of the batch's.
   */
  orders: IBasicV4Args[];
  /** Taken once for the whole batch, not per order. */
  referralFee?: ITxBuilderReferralFee;
}

/**
 * The first order of a chain that starts on v4: the v4 order the transaction
 * places. `minReceived` is a single asset because it is exactly what the next
 * order offers, so it must be one of that order's pool assets.
 */
export type TV4ChainFirstLeg = Omit<
  ISwapV4Args,
  "ownerAddress" | "destination" | "minReceived"
> & {
  minReceived: AssetAmount<IAssetAmountMetadata>;
};

/** Arguments for {@link TxBuilderV4.orderRouteSwap}. */
export interface IOrderRouteSwapV4Args {
  /** Owns every order in the chain, and is the only party that can cancel one. */
  ownerAddress: string;
  /**
   * The orders, in the order they fill. The first is the v4 order this
   * transaction places; each later order is the one the order before it pays
   * into.
   */
  legs: [TV4ChainFirstLeg, TChainLeg, ...TChainLeg[]];
  /** Where the last order pays out. Defaults to `ownerAddress`. */
  destination?: TDestinationAddress;
}

/** Arguments for updating a v4 order via {@link TxBuilderV4.update}. */
export interface IUpdateV4Args {
  /** The order UTxO being replaced — spent via the order validator's Cancel path. */
  cancelUtxo: TUTXO;
  /** The replacement order (swap or basic) locked in the same transaction. */
  order: TUpdateV4Order;
}

/** A `Rational` fraction (`num/den`) as used by v4 module configs. */
export interface IFractionV4 {
  num: bigint;
  den: bigint;
}

/**
 * The curve (pool kind) for {@link TxBuilderV4.mintPool}. A discriminated union
 * so new curves slot in without changing the call shape. `constantSum` and
 * `concentratedLiquidity` are wired today; `constantProduct` is reserved.
 */
export type TPoolCurveV4 =
  | {
      kind: "constantSum";
      /** Per-asset price weights (defaults to all `1n`, i.e. equal-valued assets). */
      prices?: bigint[];
      /** The pool's swap fee. */
      fee: IFractionV4;
      /** Rebalance-bounty rate; defaults to `fee / 2`. Pass `{num:0n,den:1n}` to disable. */
      bountyK?: IFractionV4;
      /** Whether tag-5 claim steps waive the LP fee on the embedded swap. */
      waiveFeeOnClaim?: boolean;
    }
  | {
      kind: "concentratedLiquidity";
      /**
       * The ladder: bands in ascending sqrt-price order, the top edge and
       * the weight total. Build one with `shapedLadder` / `uniformLadder`
       * from `@sundaeswap/math`. The index the chain pins is derived here.
       */
      ladder: ConcentratedLiquidityPool.TLadder;
      /**
       * The launch sqrt-price (B per A, under a square root). The pool's
       * reserves are DERIVED from it and the counter: `args.assets` names
       * the two assets and their order; its amounts are replaced by what the
       * ladder holds at this price. A price under the ladder starts the pool
       * at its bottom edge, all in asset A; a price at or over its top edge
       * starts it at the top edge, all in asset B.
       */
      launchSqrtPrice: IFractionV4;
      /**
       * The ladder counter, the pool's initial `total_lp` and liquidity
       * scale. The chain requires at least `1000 × ladder.weightTotal` at
       * Create (`minCreateCounter`); a smaller value is refused. The
       * default is the larger of 1,000,000,000 and that minimum. Rounding
       * of the derived reserves can move the counter the chain accepts by
       * a few; the pool is built on the one it accepts, raised if needed
       * so that it is not below the minimum.
       */
      counter?: bigint;
      /**
       * Create the pool against the PoolConfig that also runs the oracle
       * module, so the pool records executed prices and volumes on chain.
       */
      oracle?: boolean;
    };

/** Arguments for creating a v4 pool via {@link TxBuilderV4.mintPool}. */
export interface IMintPoolV4Args {
  /** The initial reserves — at least two distinct assets. */
  assets: AssetAmount<IAssetAmountMetadata>[];
  /** The curve (pool kind) and its config. */
  curve: TPoolCurveV4;
  /** The pool creator (bech32) — funds the seed UTxO and receives the circulating LP. */
  ownerAddress: string;
  /**
   * A bech32 stake address. The pool address carries its credential, so the
   * pool's ADA delegates through it. Omitted, the pool address has no stake
   * credential and its ADA is never delegated. Only the pool address can say
   * this, and a pool's address never changes, so the choice is permanent.
   */
  poolStakeAddress?: string;
  /**
   * A bech32 address for the CIP-68 reference (`100`) token. Defaults to
   * `ownerAddress`. Never a pool address or a stake address. A pool spend
   * requires the pool's own datum, so a token there could never move, and
   * Destroy, which burns it, could never run. The output carries an inline
   * Void datum, so a script address works if its script accepts that datum.
   */
  referenceTokenAddress?: string;
  /**
   * Override the initial circulating LP supply (also the preminted buffer). When
   * omitted it is computed per curve — for constant-sum, `Σ price_i·reserve_i`.
   */
  totalLp?: bigint;
  referralFee?: ITxBuilderReferralFee;
}

/** Arguments for redeeming LP directly against a pool via {@link TxBuilderV4.escapeHatch}. */
export interface IEscapeHatchV4Args {
  /** The pool identifier (28-byte hex). */
  ident: string;
  /** The LP to burn. Must be positive and at most the pool's circulating LP. */
  redeemedLp: bigint;
}

/**
 * A decoded v4 pool — the shape returned by {@link TxBuilderV4.getPoolByIdent}.
 * Unlike the 2-asset `IPoolData`, this represents the full v4 `PoolDatum`
 * (2–16 assets for constant-sum) and the CIP-68 LP/NFT asset ids, so callers
 * can build deposit/withdraw orders against it.
 */
export interface IPoolV4 {
  /** The pool identifier (28-byte hex). */
  ident: string;
  /** Reserves, in pool-datum order. `assetId` is `policy.name` (`ada.lovelace` for ADA). */
  assets: Array<{ assetId: string; quantity: bigint }>;
  /** LP accounting from the pool datum. */
  totalLp: bigint;
  circulatingLp: bigint;
  premintedLp: bigint;
  /** The pool's LP token (`policy.name`), i.e. the `333` asset. */
  lpAssetId: string;
  /** The pool's NFT (`policy.name`), i.e. the `222` asset. */
  nftAssetId: string;
  /** The live pool UTxO. */
  utxo: Core.TransactionUnspentOutput;
}

/**
 * `TxBuilderV4` builds transactions against the sundae-v4 protocol.
 *
 * v4 is a module-composable redesign: swap math (curve), authorization, and fee
 * policy are pluggable withdraw-validator modules rather than hardcoded into the
 * pool. Order placement is a generic `OrderDatum` carrying a list of
 * `(module_hash, data)` constraints; `swap`/`deposit`/`withdraw` are convenience
 * wrappers that attach the appropriate constraint via {@link DatumBuilderV4}.
 *
 * Deployment addresses/hashes (order validator, constraint modules, pool policy)
 * are resolved from `getProtocolParams()` — the Sundae API `protocols` query
 * filtered to {@link EContractVersion.V4}. That entry must be present for these
 * methods to run; the titles resolved are {@link V4_VALIDATORS}.
 *
 * @extends {TxBuilderAbstractV4}
 */
export class TxBuilderV4 extends TxBuilderAbstractV4 {
  /** The oracle module's hash, resolved once; null when the deployment has none. */
  private oracleModuleHash: string | null | undefined;
  contractVersion: EContractVersion = EContractVersion.V4;
  datumBuilder: DatumBuilderV4;
  queryProvider: QueryProviderSundaeSwap;
  network: TSupportedNetworks;
  protocolParams: ISundaeProtocolParamsFull | undefined;
  settings: ISundaeProtocolSetting[] | undefined;
  tracing: boolean = false;

  constructor(
    public blaze: Blaze<Provider, Wallet>,
    queryProvider?: QueryProviderSundaeSwap,
  ) {
    super();
    const resolvedNetwork = SundaeUtils.getNetworkFromProvider(
      blaze.provider.networkName,
    );
    this.network = resolvedNetwork;
    this.queryProvider =
      queryProvider ?? new QueryProviderSundaeSwap(resolvedNetwork);
    this.datumBuilder = new DatumBuilderV4(resolvedNetwork);
  }

  public enableTracing(enable: boolean): TxBuilderV4 {
    this.tracing = enable;
    return this;
  }

  public newTxInstance(): TBlazeTx {
    const instance = this.blaze.newTransaction();
    instance.enableTracing(this.tracing);
    return instance;
  }

  /**
   * Pays a referral fee and, when it carries a `feeLabel`, publishes the label
   * under metadata key 674, as the legacy builders' `newTxInstance(fee)` do.
   */
  private payReferral(tx: TBlazeTx, fee?: ITxBuilderReferralFee): void {
    if (!fee) {
      return;
    }
    tx.payAssets(Core.addressFromBech32(fee.destination), fee.payment);
    if (fee.feeLabel) {
      const data = new Core.AuxiliaryData();
      data.setMetadata(
        new Core.Metadata(
          new Map([[674n, Core.Metadatum.newText(fee.feeLabel)]]),
        ),
      );
      tx.setAuxiliaryData(data);
    }
  }

  // -- Protocol params ------------------------------------------------

  public async getProtocolParams(): Promise<ISundaeProtocolParamsFull> {
    if (!this.protocolParams) {
      this.protocolParams =
        await this.queryProvider.getProtocolParamsWithScripts(
          this.contractVersion,
        );
    }

    if (!this.protocolParams) {
      throw new Error(
        "No v4 protocol parameters were found. The Sundae API must expose a " +
          "protocol entry with `version: V4` (validators + references) for the " +
          "v4 builder to resolve deployment addresses.",
      );
    }

    return this.protocolParams;
  }

  public async getValidatorScript(
    name: string,
  ): Promise<ISundaeProtocolValidatorFull> {
    const { blueprint } = await this.getProtocolParams();
    const result = blueprint.validators.find(({ title }) => title === name);
    if (!result) {
      throw new Error(
        `Could not find a validator that matched the key: ${name}`,
      );
    }
    return result;
  }

  public async getReferenceScript(
    key: string,
  ): Promise<ISundaeProtocolReference> {
    const { references } = await this.getProtocolParams();
    const match = references.find((ref) => ref.key === key);
    if (!match) {
      throw new Error(`Could not find reference input with key: ${key}`);
    }
    return match;
  }

  /**
   * The protocol's indexed settings (root settings + v4 OrderConfig registry).
   * Returns `[]` if the API isn't serving settings yet — callers must then pass
   * `configToken` explicitly.
   */
  public async getSettings(): Promise<ISundaeProtocolSetting[]> {
    if (!this.settings) {
      const fetched = await this.queryProvider.getProtocolSettings(
        this.contractVersion,
      );
      // Only cache a real result. `undefined` means the API didn't serve
      // settings (transient error or not-yet-migrated env) — return `[]` without
      // caching so a later call in the same instance can retry.
      if (fetched === undefined) {
        return [];
      }
      this.settings = fetched;
    }
    return this.settings;
  }

  /**
   * Builds an order's `(hash, data)` constraint list from its OrderConfig
   * entry's on-chain `required_constraints` — the order validator requires an
   * exact match, and which constraints a package carries is deployment-defined
   * (the audited launch packages are `trade + fee`; earlier deployments used
   * `trade + fairness`). The primary (trade) constraint's data is supplied by
   * the caller; every other known constraint takes its canonical filler:
   * fairness/fee → Void, route → an empty (any-pool) whitelist.
   */
  private async resolveOrderConstraints(
    configToken: string,
    primary: [hash: string, data: Core.PlutusData],
    fallback: Array<[keyof typeof V4_VALIDATORS, Core.PlutusData]>,
  ): Promise<Array<[string, Core.PlutusData]>> {
    const settings = await this.getSettings();
    const entry = settings.find(
      (st) =>
        (st.values?.token as string | undefined) === configToken && st.datum,
    );
    if (!entry) {
      // A caller-supplied token the API doesn't index (e.g. a custom config
      // on a dev deployment): build the package from the modules this
      // deployment actually ships. A missing fairness module substitutes the
      // fee constraint (both carry Void); any other missing module is
      // dropped. This one rule reproduces both known eras: legacy
      // deployments ship fairness/route and get the legacy package;
      // audit-final deployments ship the fee constraint instead and get
      // `[primary, fee]` — where the old code threw on the missing module.
      const rest: Array<[string, Core.PlutusData]> = [];
      for (const [name, data] of fallback) {
        let resolved = await this.tryValidatorHash(V4_VALIDATORS[name]);
        if (resolved === undefined && name === "fairnessConstraint") {
          resolved = await this.tryValidatorHash(V4_VALIDATORS.feeConstraint);
        }
        if (resolved !== undefined && !rest.some(([h]) => h === resolved)) {
          rest.push([resolved, data]);
        }
      }
      return [primary, ...rest];
    }
    const config = parse(
      V4Types.OrderConfig,
      Core.PlutusData.fromCbor(Core.HexBlob(entry.datum as string)),
    );
    const [primaryHash, primaryData] = primary;
    const fillers: Array<[keyof typeof V4_VALIDATORS, Core.PlutusData]> = [
      ["fairnessConstraint", DatumBuilderV4.buildVoidData()],
      ["feeConstraint", DatumBuilderV4.buildVoidData()],
      ["routeConstraint", emptyListData()],
    ];
    const fillerHashes = new Map<string, Core.PlutusData>();
    for (const [name, data] of fillers) {
      // A module absent from this deployment can't appear in
      // required_constraints either.
      const hash = await this.tryValidatorHash(V4_VALIDATORS[name]);
      if (hash !== undefined) {
        fillerHashes.set(hash, data);
      }
    }
    return config.required_constraints.map(
      (hash: string): [string, Core.PlutusData] => {
        if (hash === primaryHash) return [hash, primaryData];
        const data = fillerHashes.get(hash);
        if (!data) {
          throw new Error(
            `OrderConfig ${configToken} requires constraint ${hash}, which is ` +
              "not a module this SDK knows how to satisfy.",
          );
        }
        return [hash, data];
      },
    );
  }

  /**
   * The hash of a deployed validator, or `undefined` when this deployment
   * does not ship it.
   */
  private async tryValidatorHash(name: string): Promise<string | undefined> {
    try {
      const { hash } = await this.getValidatorScript(name);
      return hash;
    } catch {
      return undefined;
    }
  }

  /**
   * Resolves an order type's `config_token` (the value an order sets as its
   * `config_token`) from the indexed settings, by the OrderConfig entry's label.
   */
  public async getOrderConfigToken(label: string): Promise<string> {
    const settings = await this.getSettings();
    const entry = settings.find((s) => s.label === label);
    const token = entry?.values?.token;
    if (typeof token !== "string") {
      throw new Error(
        `Could not resolve the "${label}" OrderConfig token from the protocol ` +
          `settings. Either the API isn't serving v4 settings yet, or the entry ` +
          `is missing — pass \`configToken\` explicitly to the order.`,
      );
    }
    return token;
  }

  /**
   * Fetches a v4 pool by its `ident`: resolves the live pool UTxO by its `222`
   * NFT and decodes the `PoolDatum`. Returns the reserves (2–16 assets), LP
   * accounting, and the CIP-68 LP/NFT asset ids — everything a caller needs to
   * build a deposit/withdraw order against the pool. See {@link IPoolV4}.
   */
  public async getPoolByIdent(ident: string): Promise<IPoolV4> {
    const poolMint = await this.getValidatorScript(V4_VALIDATORS.poolMint);
    const { nft, lp } = DatumBuilderV4.cip68Names(ident);
    const nftUnit = poolMint.hash + nft;
    const utxo = await this.blaze.provider.getUnspentOutputByNFT(
      Core.AssetId(nftUnit),
    );
    const inline = utxo.output().datum()?.asInlineData();
    if (!inline) {
      throw new Error(
        `getPoolByIdent: pool UTxO for ${ident} has no inline datum.`,
      );
    }
    const datum = parse(V4Types.PoolDatum, inline);
    const toAssetId = (ac: { policy: string; name: string }) =>
      ac.policy === "" ? "ada.lovelace" : `${ac.policy}.${ac.name}`;
    return {
      ident,
      assets: datum.assets.map(([ac, qty]) => ({
        assetId: toAssetId(ac),
        quantity: qty,
      })),
      totalLp: datum.total_lp,
      circulatingLp: datum.circulating_lp,
      premintedLp: datum.preminted_lp,
      lpAssetId: `${poolMint.hash}.${lp}`,
      nftAssetId: `${poolMint.hash}.${nft}`,
      utxo,
    };
  }

  /**
   * How a preceding order must attach a v4 order's datum when it pays out to
   * the v4 order address. v4 locks its orders with an inline datum (see
   * `basic`), so a chained leg needs no datum-hash metadata entry.
   *
   * Present so a v1/v3 `orderRouteSwap` can chain into v4: the first leg reads
   * this to decide how to carry the next leg's datum.
   */
  getDatumType(): EDatumType {
    return EDatumType.INLINE;
  }

  /**
   * The order script address: the order validator's hash as the payment
   * credential, with the owner's stake credential attached (when present) so
   * placed orders stay delegated to the owner's pool.
   */
  public async getOrderScriptAddress(ownerAddress?: string): Promise<string> {
    const { hash } = await this.getValidatorScript(V4_VALIDATORS.order);
    const networkId = this.network === "mainnet" ? 1 : 0;

    const enterprise = Core.addressFromCredential(
      networkId,
      Core.Credential.fromCore({
        hash: Core.Hash28ByteBase16(hash),
        type: Core.CredentialType.ScriptHash,
      }),
    ).toBech32();

    const ownerStakeCred = ownerAddress
      ? Core.addressFromBech32(ownerAddress).asBase()?.getStakeCredential()
      : undefined;
    if (!ownerStakeCred) {
      return enterprise;
    }

    // The address type must match the owner's stake-credential type — a script
    // stake credential needs `BasePaymentScriptStakeScript`, not `...StakeKey`.
    const stakeIsScript =
      ownerStakeCred.type === Core.CredentialType.ScriptHash;
    return new Core.Address({
      type: stakeIsScript
        ? Core.AddressType.BasePaymentScriptStakeScript
        : Core.AddressType.BasePaymentScriptStakeKey,
      paymentPart: {
        hash: Core.Hash28ByteBase16(hash),
        type: Core.CredentialType.ScriptHash,
      },
      delegationPart: ownerStakeCred,
      networkId,
    }).toBech32();
  }

  // -- Order placement ------------------------------------------------

  /**
   * NOT IMPLEMENTED — use {@link swapIntent}.
   *
   * A swap order carries the route constraint, which validates a strictly
   * serial chain on-chain. That module is outside the launch's audited surface,
   * so this builder will not construct one: an unaudited validator that nothing
   * can reach is a validator nobody has to trust.
   *
   * The name is kept, and throws, on purpose. It is the method an integrator
   * reaches for first, and failing loudly with a pointer is better than either
   * a missing method (which reads as "v4 cannot swap") or a silent build
   * against a validator we are not standing behind.
   *
   * Returns when the route module is audited and route orders are supported.
   */
  public async swap(_args: ISwapV4Args): Promise<never> {
    throw new Error(
      "TxBuilderV4.swap is not implemented: swap orders carry the route " +
        "constraint, which is not part of the audited launch surface. Use " +
        "swapIntent(), which places the same trade as a basic order.",
    );
  }

  /**
   * Places a v4 swap.
   *
   * An INTENT, which is what a v4 order is: an offer and a floor, naming no
   * pool. The scooper decides how to fill it — one pool, a split across a
   * pair's pools, or a multi-hop chain — and `minReceived` is what bounds the
   * result. Nothing here mentions routes, reserves or curves, because the order
   * does not.
   *
   * The route constraint that {@link swap} carries enforces strictly serial
   * routing on-chain (each hop's output is consumed by the next), so it cannot
   * represent a parallel same-pair split. A basic order carries only
   * `[basic-order, fairness-order]` (no route), leaving the aggregate
   * consumption bound + the `minReceived` floor as the sole on-chain checks — so
   * the scooper is free to fan the fill out across pools. Because `minReceived`
   * is set from the *blended* quote (tighter than any single pool can deliver),
   * the floor itself bounds how far a fill can deviate from the intended split.
   *
   * A basic order settles single-shot to a `Fixed` destination (no partial
   * fills) — a market swap, not a resting/limit order. Route a serial fill
   * (single pool, or a genuine multi-hop chain across different pairs) through
   * {@link swap} instead, to keep its on-chain anti-skim guarantee.
   */
  public async swapIntent(
    args: ISwapV4Args,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const minReceived = Array.isArray(args.minReceived)
      ? args.minReceived
      : [args.minReceived];
    return this.basic({
      ...args,
      type: EV4BasicConstraint.Swap,
      offered: [args.offered],
      minReceived,
    });
  }

  /**
   * Places a chain of orders that starts on v4: a v4 order that pays its
   * output into the next order in `legs`, which pays into the one after it,
   * and so on. Each order is filled in its own scoop, one after another; if a
   * later order cannot fill, the earlier ones have still filled.
   *
   * This is the reverse of the v1/v3 `orderRouteSwap`, which chain an older
   * order into v4. The v4 order is the same plain order {@link swapIntent}
   * places, with its payout sent to the next order's script address and that
   * order's datum attached inline. It does not use the route constraint that
   * {@link swap} refuses to build.
   *
   * It refuses these chains:
   *
   * - **No v1.** A v4 order can only attach its payout's datum inline, and a
   *   v1 order is a Plutus V1 script, which cannot read an inline datum. A v1
   *   order anywhere after the v4 order would lock funds that nothing could
   *   spend, not even a cancel, so this throws instead.
   * - **Only v3 and stableswap older-pool orders.** An nft-check order is
   *   only scooped while it holds its condition NFT, which a chain does not
   *   forward, so it would never fill.
   * - **Each older-pool order's pool must hold what arrives.** Otherwise the
   *   order could never fill, and it would only be found after the orders
   *   before it had filled.
   * - **At most five orders.** Each order nests the next one's datum, and a
   *   long enough chain nests deeper than SundaeSwap's datum parsers read.
   * - **No two v4 orders in a row.** One v4 order already routes across any
   *   number of v4 pools, so a second one directly after it is never needed.
   * - **A later v4 order must be last.** A v4 order in the middle of a chain
   *   is not supported yet: the ADA it needs to arrive with has not been
   *   worked out.
   *
   * For the chains it places:
   *
   * - **Amounts.** Each older-pool order offers exactly the least the order
   *   before it can deliver: the v4 order's `minReceived`, or the previous
   *   older-pool order's minimum priced on its pool. If an order delivers
   *   more, the extra arrives in the next order unswapped and is passed on to
   *   that order's destination.
   * - **ADA.** The v4 order locks every later order's fee on top of its own
   *   budget and deposit, plus the larger deposit an order needs when it pays
   *   into another order. Fills pass ADA they don't spend through to their
   *   payout, so each order arrives already funded. `fees.scooperFee` reports
   *   the v4 budget plus that forwarded ADA.
   * - **Referrals.** Every order's referral fee is paid in one output of this
   *   transaction, so they must all name the same destination; if they don't,
   *   this throws. The label published is the first one in `legs` order.
   * - **Ownership.** `ownerAddress` owns every order, so the owner can cancel
   *   any order that cannot fill.
   */
  public async orderRouteSwap(
    args: IOrderRouteSwapV4Args,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const {
      ownerAddress,
      legs: [first, ...rest],
    } = args;

    if (args.legs.length > MAX_CHAIN_ORDERS) {
      throw new Error(
        `TxBuilderV4.orderRouteSwap places at most ${MAX_CHAIN_ORDERS} ` +
          `orders, not ${args.legs.length}: each order nests the next one's ` +
          "datum, and a longer chain nests deeper than SundaeSwap's datum " +
          "parsers read.",
      );
    }

    // What each later order is offered: the least the order before it can
    // deliver, since every datum is fixed before any order fills.
    const offeredTo: AssetAmount<IAssetAmountMetadata>[] = [];
    let arriving = first.minReceived;
    rest.forEach((leg, index) => {
      offeredTo.push(arriving);
      const isLast = index === rest.length - 1;
      if (isChainLegV4(leg)) {
        if (index === 0) {
          throw new Error(
            "TxBuilderV4.orderRouteSwap cannot place two v4 orders in a row: " +
              "one v4 order already routes across any number of v4 pools.",
          );
        }
        if (!isLast) {
          throw new Error(
            "TxBuilderV4.orderRouteSwap only places a later v4 order as the " +
              "last order of the chain.",
          );
        }
        return;
      }
      if (leg.pool.version === EContractVersion.V1) {
        throw new Error(
          "TxBuilderV4.orderRouteSwap cannot chain into v1: a v4 order " +
            "attaches its payout datum inline, and a v1 order (a Plutus V1 " +
            "script) cannot read an inline datum, so the funds could never " +
            "be spent or cancelled. Route through a v3 pool instead.",
        );
      }
      if (
        leg.pool.version !== EContractVersion.V3 &&
        leg.pool.version !== EContractVersion.Stableswaps
      ) {
        throw new Error(
          "TxBuilderV4.orderRouteSwap only chains into v3 and stableswap " +
            `orders, not ${leg.pool.version}: an nft-check order is only ` +
            "scooped while it holds its condition NFT, which a chain does " +
            "not forward.",
        );
      }
      if (
        ![leg.pool.assetA, leg.pool.assetB].some(({ assetId }) =>
          SundaeUtils.isAssetIdsEqual(assetId, arriving.metadata.assetId),
        )
      ) {
        throw new Error(
          `TxBuilderV4.orderRouteSwap: order ${index + 2} is on pool ` +
            `${leg.pool.ident}, which does not hold ` +
            `${arriving.metadata.assetId}, the asset the order before it ` +
            "delivers.",
        );
      }
      if (!isLast) {
        const { suppliedAsset, minReceivable } = new SwapConfig({
          ...leg,
          suppliedAsset: arriving,
          ownerAddress,
          orderAddresses: {
            DestinationAddress: {
              address: ownerAddress,
              datum: { type: EDatumType.NONE },
            },
          },
        }).buildArgs();
        arriving = legacyLegMinOutput(leg.pool, suppliedAsset, minReceivable);
      }
    });

    // Built last to first: each order's datum names the order it pays into,
    // so the next order has to exist before the one before it.
    let destination = args.destination;
    // ADA the v4 order locks on behalf of the orders after it.
    let forwarded = 0n;
    const referrals: (ITxBuilderReferralFee | undefined)[] = [];
    for (let index = rest.length - 1; index >= 0; index--) {
      const built = await buildChainLeg({
        blazeInstance: this.blaze,
        queryProvider: this.queryProvider,
        leg: rest[index],
        ownerAddress,
        destination,
        suppliedAsset: offeredTo[index],
      });
      forwarded += built.scooperFee;
      referrals[index] = built.referralFee;
      destination = {
        address: built.orderScriptAddress,
        datum: { type: EDatumType.INLINE, value: built.datum },
      };
    }
    // An order that pays into another order needs the larger routed deposit.
    // The v4 order's own deposit reaches the second order with the fill, and
    // each deposit passes on with the next fill, so the difference is added
    // once however long the chain is.
    if (rest.length > 1) {
      forwarded += ORDER_ROUTE_DEPOSIT_DEFAULT - ORDER_DEPOSIT_DEFAULT;
    }

    // Every order's referral fee is paid once, in this transaction, under the
    // first label in `legs` order. One output pays them all, so they must
    // share a destination.
    const paid = [first.referralFee, ...referrals].filter(
      (fee): fee is ITxBuilderReferralFee => fee !== undefined,
    );
    if (paid.some((fee) => fee.destination !== paid[0].destination)) {
      throw new Error(
        "TxBuilderV4.orderRouteSwap pays every leg's referral fee in one " +
          "output, so all legs' referral fees must name the same destination.",
      );
    }
    const referralFee = paid[0] && {
      ...paid[0],
      payment: BlazeHelper.mergeValues(...paid.map((fee) => fee.payment)),
    };

    const { offered, constraints, configToken } =
      await this.buildBasicPlacement({
        ...first,
        ownerAddress,
        type: EV4BasicConstraint.Swap,
        offered: [first.offered],
        minReceived: [first.minReceived],
      });
    const tx = this.newTxInstance();
    const { inline, deposit, budget } = await this.lockOrderIntoTx(
      tx,
      { ...first, ownerAddress, configToken, referralFee, destination },
      offered,
      constraints,
      forwarded,
    );

    return this.completeTx({
      tx,
      datum: inline,
      referralFee: referralFee?.payment,
      deposit,
      scooperFee: budget + forwarded,
    });
  }

  /**
   * Places a v4 basic order — `Deposit`, `Withdraw`, or `Claim` (per
   * `args.type`).
   *
   * A basic order carries exactly the constraint set its deployment's basic
   * `OrderConfig` requires — the basic-order payload plus deployment-defined
   * fillers (launch: the fee constraint; pre-audit: fairness). There is no
   * route constraint in either era.
   */
  public async basic(
    args: IBasicV4Args,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const { offered, constraints, configToken } =
      await this.buildBasicPlacement(args);
    return this.placeOrder({ ...args, configToken }, offered, constraints);
  }

  /**
   * Resolves a basic order's offered assets, constraint set, and `config_token`
   * — shared by {@link basic} and {@link update}. The set comes from the
   * deployment's basic `OrderConfig`; an unindexed config token falls back to
   * the package the deployed modules imply (fairness where it ships, the fee
   * constraint where it replaced fairness).
   */
  private async buildBasicPlacement(args: IBasicV4Args): Promise<{
    offered: AssetAmount<IAssetAmountMetadata>[];
    constraints: Array<[string, Core.PlutusData]>;
    configToken: string;
  }> {
    const basicData = this.datumBuilder.buildBasicConstraintData({
      type: args.type,
      offered: args.offered,
      minReceived: args.minReceived,
    });

    const [basicHash] = await this.getValidatorHashes([
      V4_VALIDATORS.basicConstraint,
    ]);

    const configToken =
      args.configToken ??
      (await this.getOrderConfigToken(V4_ORDER_CONFIG_LABEL.basic));

    return {
      offered: args.offered,
      constraints: await this.resolveOrderConstraints(
        configToken,
        [basicHash, basicData],
        [["fairnessConstraint", DatumBuilderV4.buildVoidData()]],
      ),
      configToken,
    };
  }

  /**
   * Places a v4 strategy order. The order locks the offered assets and names a
   * strategist (`authSigner`) authorized to sign the `StrategyExecution` the
   * scooper later fills. It carries exactly the constraint set the
   * deployment's strategy `OrderConfig` requires; an unindexed config token
   * falls back to the package the deployed modules imply.
   */
  public async strategy(
    args: IStrategyV4Args,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const auth =
      typeof args.authSigner === "string"
        ? this.datumBuilder.buildOwnerDatum(args.authSigner).schema
        : args.authSigner;
    const finalDestinations = (args.finalDestinations ?? []).map(
      (d) => this.datumBuilder.buildDestinationAddresses(d).schema,
    );
    const strategyData = this.datumBuilder.buildStrategyConstraintData({
      auth,
      finalDestinations,
    });

    const [strategyHash] = await this.getValidatorHashes([
      V4_VALIDATORS.strategyConstraint,
    ]);

    const configToken =
      args.configToken ??
      (await this.getOrderConfigToken(V4_ORDER_CONFIG_LABEL.strategy));

    return this.placeOrder(
      { ...args, configToken },
      args.offered,
      await this.resolveOrderConstraints(
        configToken,
        [strategyHash, strategyData],
        [
          ["routeConstraint", emptyListData()],
          ["fairnessConstraint", DatumBuilderV4.buildVoidData()],
        ],
      ),
    );
  }

  /** Resolves several validator hashes from the protocol params in one pass. */
  private async getValidatorHashes(names: string[]): Promise<string[]> {
    return Promise.all(
      names.map(async (name) => (await this.getValidatorScript(name)).hash),
    );
  }

  /** Deposit is a basic order whose min-received names the pool's LP asset. */
  public async deposit(
    args: Omit<IBasicV4Args, "type">,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    return this.basic({ ...args, type: EV4BasicConstraint.Deposit });
  }

  /** Withdraw is a basic order whose offered asset is the pool's LP asset. */
  public async withdraw(
    args: Omit<IBasicV4Args, "type">,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    return this.basic({ ...args, type: EV4BasicConstraint.Withdraw });
  }

  /**
   * Moves liquidity between pools in ONE order: burn `from` (one or more
   * pools' LP tokens, CIP-67 label `0014df10` + ident) and receive at least
   * `minReceived` of the target pools' LP. The scooper withdraws every burn
   * leg, routes assets the targets lack across pairs, deposits in proportion
   * and returns the surplus. Size the fee with the API's
   * `pools.quoteLiquidityOp`, which predicts the same fill. A same-pair
   * movement is a withdrawal whose payout is deposited into the target; a
   * cross-pair one adds a swap leg.
   */
  public async moveLiquidity(
    args: Omit<IBasicV4Args, "type" | "offered" | "minReceived"> & {
      /** The LP to burn, one entry per source pool. */
      from: AssetAmount<IAssetAmountMetadata>[];
      /** The least LP to mint, one entry per target pool (amount 1n for no floor). */
      minReceived: AssetAmount<IAssetAmountMetadata>[];
    },
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const { from, ...rest } = args;
    if (from.length === 0 || args.minReceived.length === 0) {
      throw new Error(
        "moveLiquidity: name at least one LP to burn and one to mint.",
      );
    }
    return this.basic({
      ...rest,
      offered: from,
      type: EV4BasicConstraint.Withdraw,
    });
  }

  /**
   * Claim is a basic order that collects a pool's accrued claimables (e.g. a
   * constant-sum pool's bounty) rather than trading against its reserves.
   */
  public async claim(
    args: Omit<IBasicV4Args, "type">,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    return this.basic({ ...args, type: EV4BasicConstraint.Claim });
  }

  /**
   * Places SEVERAL basic orders in one transaction.
   *
   * Some intents are irreducibly plural: covering a stretch of the price line
   * with concentrated liquidity means depositing into every pool whose range it
   * touches, and those are separate orders because they are separate pools. One
   * order per transaction would mean one wallet signature per pool, and a
   * partially-signed set leaves the position half-built.
   *
   * Every order is locked onto the same transaction, and the reported deposit
   * and scooper fee are the SUMS across them — each order reserves its own
   * budget, so a batch of five costs five budgets, not one.
   *
   * `datum` on the result is the first order's, since the shape carries a single
   * datum; the orders' own datums are each locked into their outputs. Referral
   * is taken once for the batch rather than per order — the per-order field is
   * ignored here, so a caller can't accidentally pay it N times.
   */
  public async batch(
    args: IBatchV4Args,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    if (!args.orders.length) {
      throw new Error("A batch needs at least one order.");
    }

    const tx = this.newTxInstance();
    let totalDeposit = 0n;
    let totalBudget = 0n;
    let firstDatum: string | undefined;

    // Sequential rather than concurrent: each call mutates the shared tx, and
    // the settings lookups behind them are cached after the first.
    for (const order of args.orders) {
      const { offered, constraints, configToken } =
        await this.buildBasicPlacement(order);
      const { inline, deposit, budget } = await this.lockOrderIntoTx(
        tx,
        { ...order, configToken, referralFee: undefined },
        offered,
        constraints,
      );
      firstDatum ??= inline;
      totalDeposit += deposit;
      totalBudget += budget;
    }

    this.payReferral(tx, args.referralFee);

    return this.completeTx({
      tx,
      datum: firstDatum as string,
      referralFee: args.referralFee?.payment,
      deposit: totalDeposit,
      scooperFee: totalBudget,
    });
  }

  /**
   * Shared placement primitive: assemble the `OrderDatum`, lock the offered
   * assets + the fee budget at the order script address, and complete. Exposed
   * (protected) so the datum/output assembly is unit-testable without a live
   * tx completion.
   */
  protected async placeOrder(
    args: IOrderV4Base & { configToken: string },
    offered: AssetAmount<IAssetAmountMetadata>[],
    constraints: Array<[string, Core.PlutusData]>,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const tx = this.newTxInstance();
    const { inline, deposit, budget } = await this.lockOrderIntoTx(
      tx,
      args,
      offered,
      constraints,
    );

    return this.completeTx({
      tx,
      datum: inline,
      referralFee: args.referralFee?.payment,
      deposit,
      scooperFee: budget,
    });
  }

  /**
   * The default per-scoop fee cap for an order — `baseFee + 2·feePerStep` from
   * the protocol's indexed `fee-settings` node (enough for a 2-pool route),
   * falling back to {@link DEFAULT_MAX_PER_EXECUTION} when the API isn't
   * serving settings. Callers can override per order via `maxPerExecution`.
   */
  private async getDefaultMaxPerExecution(): Promise<bigint> {
    const settings = await this.getSettings();
    const fees = settings.find((s) => s.label === "fee-settings")?.values;
    try {
      const baseFee = fees?.baseFee;
      const feePerStep = fees?.feePerStep;
      if (baseFee != null && feePerStep != null) {
        return (
          BigInt(baseFee as string | number) +
          2n * BigInt(feePerStep as string | number)
        );
      }
      return DEFAULT_MAX_PER_EXECUTION;
    } catch {
      return DEFAULT_MAX_PER_EXECUTION;
    }
  }

  /**
   * Assembles the `OrderDatum` and locks the offered assets + fee budget at the
   * order script address on the given transaction, returning the inline datum,
   * the ADA deposit, and the reserved `budget`. Shared by {@link placeOrder},
   * {@link orderRouteSwap} and {@link update} (which locks the replacement
   * order onto the same tx that cancels the old one).
   *
   * `forwardedLovelace` is extra ADA locked in the order that the fill does
   * not spend: it passes through to the order's payout, where it pays a
   * chained order's fee (see {@link orderRouteSwap}).
   */
  private async lockOrderIntoTx(
    tx: TBlazeTx,
    args: IOrderV4Base & { configToken: string },
    offered: AssetAmount<IAssetAmountMetadata>[],
    constraints: Array<[string, Core.PlutusData]>,
    forwardedLovelace = 0n,
  ): Promise<{ inline: string; deposit: bigint; budget: bigint }> {
    const destination: TDestinationAddress | "Self" = args.destination ?? {
      address: args.ownerAddress,
      datum: { type: EDatumType.NONE },
    };

    const budget = args.budget ?? DEFAULT_BUDGET;
    const maxPerExecution =
      args.maxPerExecution ?? (await this.getDefaultMaxPerExecution());

    const { inline } = this.datumBuilder.buildOrderDatum({
      owner: args.ownerAddress,
      destination,
      budget,
      maxPerExecution,
      configToken: args.configToken,
      constraints,
    });

    const orderDeposit = ORDER_DEPOSIT_DEFAULT;
    const payment = SundaeUtils.accumulateSuppliedAssets({
      suppliedAssets: offered,
      scooperFee: budget + forwardedLovelace,
      orderDeposit,
    });

    const orderScriptAddress = await this.getOrderScriptAddress(
      args.ownerAddress,
    );

    this.payReferral(tx, args.referralFee);

    tx.lockAssets(
      Core.addressFromBech32(orderScriptAddress),
      makeValue(
        payment.lovelace,
        ...Object.entries(payment).filter(([key]) => key !== "lovelace"),
      ),
      Core.PlutusData.fromCbor(Core.HexBlob(inline)),
    );

    return { inline, deposit: orderDeposit, budget };
  }

  // -- Cancel / Update ------------------------------------------------

  /**
   * Cancels an existing v4 order, returning its locked assets to the owner. The
   * order UTxO is spent through the order validator's `Cancel` path (redeemer
   * `Constr 0 []`), which only requires the datum `owner` multisig to be
   * satisfied — so the owner's key hash is added as a required signer.
   *
   * Note: order owners are keyed on the address's **stake** credential (see
   * {@link DatumBuilderV4.buildOwnerDatum}), so the resulting transaction must
   * carry a witness from the stake key. CIP-30 browser wallets provide this
   * automatically; a headless signer must opt in — e.g. blaze's
   * `HotWallet.signTransaction(tx, partialSign, signWithStakeKey=true)`.
   */
  public async cancel(
    args: ICancelConfigArgs,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const { utxo, referralFee } = new CancelConfig(args).buildArgs();

    const tx = this.newTxInstance();
    const spendingDatum = await this.addOrderCancellation(tx, utxo);

    this.payReferral(tx, referralFee);

    return this.completeTx({
      tx,
      datum: spendingDatum,
      deposit: 0n,
      referralFee: referralFee?.payment,
    });
  }

  /**
   * Spends a v4 order UTxO via the order validator's `Cancel` path, adding the
   * order reference script and the owner's required signer to `tx`. Returns the
   * spent order's inline datum (CBOR). Shared by {@link cancel} and
   * {@link update}.
   */
  private async addOrderCancellation(
    tx: TBlazeTx,
    utxo: TUTXO,
  ): Promise<string> {
    const [utxoToSpend] = await this.blaze.provider.resolveUnspentOutputs([
      new Core.TransactionInput(
        Core.TransactionId(utxo.hash),
        BigInt(utxo.index),
      ),
    ]);
    if (!utxoToSpend) {
      throw new Error(
        `Could not resolve the order UTxO to cancel: ${utxo.hash}#${utxo.index}.`,
      );
    }

    const inlineDatum = utxoToSpend.output().datum()?.asInlineData();
    if (!inlineDatum) {
      throw new Error(
        "Cannot cancel a v4 order whose UTxO carries no inline datum.",
      );
    }
    const spendingDatum = inlineDatum.toCbor();

    const orderRef = await this.getReferenceScript(V4_VALIDATORS.order);
    const [refUtxo] = await this.blaze.provider.resolveUnspentOutputs([
      new Core.TransactionInput(
        Core.TransactionId(orderRef.txIn.hash),
        BigInt(orderRef.txIn.index),
      ),
    ]);
    if (!refUtxo) {
      throw new Error(
        `Could not resolve the v4 order reference script UTxO: ` +
          `${orderRef.txIn.hash}#${orderRef.txIn.index}.`,
      );
    }

    // The order validator's `Cancel` redeemer is constructor 0 with no fields,
    // identical in shape to the canonical Void datum.
    tx.addInput(utxoToSpend, DatumBuilderV4.buildVoidData());
    tx.addReferenceInput(
      Core.TransactionUnspentOutput.fromCbor(refUtxo.toCbor()),
    );

    const signerKey = DatumBuilderV4.getSignerKeyFromDatum(spendingDatum);
    if (signerKey) {
      tx.addRequiredSigner(Core.Ed25519KeyHashHex(signerKey));
    }

    return spendingDatum;
  }

  /**
   * Updates an order in place: cancels the existing order UTxO and locks a
   * fresh swap/basic order in the same transaction. The replacement carries its
   * own constraint set and `config_token`; the returned assets from the cancel
   * fund the new order's deposit/budget/offer (Blaze balances the difference).
   *
   * Like {@link cancel}, this spends a stake-keyed order, so the transaction
   * needs the owner's stake-key witness. CIP-30 browser wallets supply it via
   * the composed `sign()`; a headless signer (e.g. blaze `HotWallet`) must sign
   * with the stake key explicitly.
   */
  public async update(
    args: IUpdateV4Args,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const tx = this.newTxInstance();
    await this.addOrderCancellation(tx, args.cancelUtxo);

    const { order } = args;
    const { offered, constraints, configToken } =
      await this.buildBasicPlacement(order);

    const { inline, deposit, budget } = await this.lockOrderIntoTx(
      tx,
      { ...order, configToken },
      offered,
      constraints,
    );

    return this.completeTx({
      tx,
      datum: inline,
      referralFee: order.referralFee?.payment,
      deposit,
      scooperFee: budget,
    });
  }

  /**
   * The address for a new pool's reference token. Refuses an address on
   * another network, a stake (reward) address, which cannot hold an output,
   * and any address whose payment credential is the pool script.
   */
  static referenceTokenAddressOf(
    bech32: string,
    networkId: number,
    poolScriptHash: string,
  ): Core.Address {
    const address = Core.Address.fromBech32(bech32.trim());
    if (address.getNetworkId() !== networkId) {
      throw new Error(
        `mintPool: referenceTokenAddress ${bech32} is on another network.`,
      );
    }
    if (address.asReward()) {
      throw new Error(
        `mintPool: referenceTokenAddress ${bech32} is a stake address; ` +
          "a stake address cannot hold an output.",
      );
    }
    const payment = address.getProps().paymentPart;
    if (!payment) {
      throw new Error(
        `mintPool: referenceTokenAddress ${bech32} has no payment credential.`,
      );
    }
    if (payment.hash === poolScriptHash) {
      throw new Error(
        "mintPool: referenceTokenAddress is a pool address; the reference " +
          "token could never move from it.",
      );
    }
    return address;
  }

  /**
   * Redeems LP directly against a pool through the pool validator's
   * `EscapeHatch` path. No order and no scooper are involved: the LP holder
   * spends the pool, burns `redeemedLp` and takes the pro-rata share of every
   * declared reserve, `floor(reserve * redeemedLp / total_lp)`. No module
   * runs on this path, so it also redeems the pool's whole circulating LP,
   * which a scooped withdraw cannot do on a concentrated-liquidity pool (the
   * ladder has no witness for empty reserves).
   *
   * The pool output keeps everything but the payout: the NFT, the preminted
   * LP, the lovelace surplus and any undeclared tokens, which the validator
   * requires. The output datum differs from the input only in `assets`,
   * `total_lp` and `circulating_lp`; every other field is copied from the
   * input datum unchanged. The payout and the change go to the wallet's
   * change address.
   */
  public async escapeHatch(
    args: IEscapeHatchV4Args,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const { ident, redeemedLp } = args;
    if (redeemedLp <= 0n) {
      throw new Error("escapeHatch: redeemedLp must be positive.");
    }

    const [pool, poolMint] = await Promise.all([
      this.getPoolByIdent(ident),
      this.getValidatorScript(V4_VALIDATORS.poolMint),
    ]);
    if (redeemedLp > pool.circulatingLp) {
      throw new Error(
        `escapeHatch: redeemedLp ${redeemedLp} exceeds the pool's ` +
          `circulating LP ${pool.circulatingLp}.`,
      );
    }

    const inputDatum = pool.utxo.output().datum()?.asInlineData();
    const fields = inputDatum?.asConstrPlutusData()?.getData();
    if (!inputDatum || !fields) {
      throw new Error(
        `escapeHatch: pool UTxO for ${ident} carries no PoolDatum.`,
      );
    }
    // The payout per reserve, in datum order, as the validator computes it.
    const payouts = pool.assets.map(({ assetId, quantity }) => ({
      assetId,
      payout: (quantity * redeemedLp) / pool.totalLp,
    }));

    // Rewrite fields 0-2 (assets, total_lp, circulating_lp) in the raw datum,
    // so every other field keeps its exact encoding.
    const oldAssets = fields.get(0).asList();
    if (!oldAssets || oldAssets.getLength() !== payouts.length) {
      throw new Error("escapeHatch: pool datum assets do not decode.");
    }
    const newAssets = new Core.PlutusList();
    for (let i = 0; i < oldAssets.getLength(); i++) {
      const pair = oldAssets.get(i).asList();
      if (!pair) {
        throw new Error("escapeHatch: pool datum asset entry does not decode.");
      }
      const newPair = new Core.PlutusList();
      newPair.add(pair.get(0));
      newPair.add(
        Core.PlutusData.newInteger(pool.assets[i].quantity - payouts[i].payout),
      );
      newAssets.add(Core.PlutusData.newList(newPair));
    }
    const newFields = new Core.PlutusList();
    newFields.add(Core.PlutusData.newList(newAssets));
    newFields.add(Core.PlutusData.newInteger(pool.totalLp - redeemedLp));
    newFields.add(Core.PlutusData.newInteger(pool.circulatingLp - redeemedLp));
    for (let i = 3; i < fields.getLength(); i++) newFields.add(fields.get(i));
    const outputDatum = Core.PlutusData.newConstrPlutusData(
      new Core.ConstrPlutusData(
        inputDatum.asConstrPlutusData()!.getAlternative(),
        newFields,
      ),
    );

    // The pool output's value: the input value less the payout.
    const inputValue = pool.utxo.output().amount();
    let lovelace = inputValue.coin();
    const multiasset = new Map(inputValue.multiasset() ?? []);
    for (const { assetId, payout } of payouts) {
      if (assetId === "ada.lovelace") {
        lovelace -= payout;
        continue;
      }
      const unit = Core.AssetId(assetId.replace(".", ""));
      const remaining = (multiasset.get(unit) ?? 0n) - payout;
      if (remaining > 0n) {
        multiasset.set(unit, remaining);
      } else {
        // A Value holds no zero quantity; the validator reads a missing
        // asset as 0.
        multiasset.delete(unit);
      }
    }
    const poolOutput = new Core.TransactionOutput(
      pool.utxo.output().address(),
      new Core.Value(lovelace, multiasset.size > 0 ? multiasset : undefined),
    );
    poolOutput.setDatum(Core.Datum.newInlineData(outputDatum));

    const [poolRefUtxo, poolMintRefUtxo] = await this.resolveRefUtxos([
      { key: V4_VALIDATORS.pool },
      { key: V4_VALIDATORS.poolMint },
    ]);

    const tx = this.newTxInstance();
    tx.addInput(pool.utxo, DatumBuilderV4.buildEscapeHatchRedeemer(redeemedLp));
    tx.addReferenceInput(poolRefUtxo);
    tx.addReferenceInput(poolMintRefUtxo);
    const { lp: lpName } = DatumBuilderV4.cip68Names(ident);
    tx.addMint(
      Core.PolicyId(poolMint.hash),
      new Map([[Core.AssetName(lpName), -redeemedLp]]),
      DatumBuilderV4.buildMintLpRedeemer([ident]),
    );
    tx.addOutput(poolOutput);

    return this.completeTx({
      tx,
      datum: outputDatum.toCbor(),
      deposit: 0n,
    });
  }

  /**
   * Creates (mints) a new v4 pool. Consumes a seed UTxO from the creator to
   * derive the pool `identifier`, mints the CIP-68 `100`/`222`/`333` tokens, and
   * writes the pool UTxO (reserves + NFT + the preminted LP buffer) with a
   * `PoolDatum` whose `actions` mirror the on-chain settings `PoolConfig`.
   *
   * Module handling is generic: it follows whatever the on-chain `PoolConfig`
   * references. The caller supplies only the curve config (fees/prices); every
   * other module's `Create` config is published in the settings
   * (`values.moduleConfigs`) and applied verbatim, and each module's reference
   * script is resolved by `hash → protocol-entry title → reference` — so a
   * different governance (or any) module hash on another network just works.
   * The circulating LP (issued to the creator via change) defaults to
   * `Σ price_i·reserve_i`; an equal amount is preminted into the pool.
   */
  public async mintPool(
    args: IMintPoolV4Args,
  ): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    const curveKind = args.curve.kind;
    if (curveKind !== "constantSum" && curveKind !== "concentratedLiquidity") {
      throw new Error(
        `mintPool: unsupported curve "${String(curveKind)}" (constantSum and concentratedLiquidity are wired).`,
      );
    }
    if (curveKind === "concentratedLiquidity" && args.assets.length !== 2) {
      throw new Error(
        "mintPool: a concentrated-liquidity pool holds exactly two assets.",
      );
    }
    if (args.assets.length < 2 || args.assets.length > 16) {
      throw new Error(
        "mintPool: a constant-sum pool supports 2 to 16 assets (got " +
          `${args.assets.length}).`,
      );
    }
    const assetIds = args.assets.map((a) => a.metadata.assetId);
    if (new Set(assetIds).size !== assetIds.length) {
      throw new Error(
        "mintPool: pool assets must be distinct — a duplicate asset id was " +
          "supplied (the contract rejects duplicate pool assets).",
      );
    }

    const networkId = this.network === "mainnet" ? 1 : 0;

    // The curve module (user-chosen) is resolved by title; the pool + pool-mint
    // scripts by title too. The auxiliary modules are resolved generically from
    // whatever hashes the on-chain PoolConfig references.
    const curveScriptLookup =
      curveKind === "constantSum"
        ? this.getValidatorScript(V4_VALIDATORS.constantSum)
        : this.getValidatorScript(V4_VALIDATORS.concentratedLiquidity).catch(
            () => this.getValidatorScript(LEGACY_CONCENTRATED_LIQUIDITY_TITLE),
          );
    const [poolMintScript, curveScript, poolScript] = await Promise.all([
      this.getValidatorScript(V4_VALIDATORS.poolMint),
      curveScriptLookup,
      this.getValidatorScript(V4_VALIDATORS.pool),
    ]);
    const wantOracle =
      args.curve.kind === "concentratedLiquidity" && !!args.curve.oracle;
    const oracleHash = wantOracle
      ? (await this.getValidatorScript(V4_VALIDATORS.oracle)).hash
      : undefined;

    // The on-chain PoolConfig (for this curve) dictates the pool datum's
    // actions exactly, and publishes each module's Create config.
    const { poolValidator, actions, settingsTxIn, minSurplus, moduleConfigs } =
      await this.resolvePoolConfig(curveScript.hash, oracleHash);
    if (poolValidator !== poolScript.hash) {
      throw new Error(
        `mintPool: settings pool_validator (${poolValidator}) does not match ` +
          `the deployed pool hash (${poolScript.hash}).`,
      );
    }
    // The trade action (action[0]) must lead with the requested curve module.
    if (actions[0]?.modules[0] !== curveScript.hash) {
      throw new Error(
        "mintPool: the settings PoolConfig's first action must lead with the " +
          `curve module (${curveScript.hash}).`,
      );
    }
    // A concentrated-liquidity pool's reserves are what the ladder holds at the launch price;
    // its counter is the pool's total_lp (spec V12), re-derived from the
    // floored reserves so it is the one the chain accepts.
    let assets = args.assets;
    let clCreate:
      | {
          ladder: ConcentratedLiquidityPool.TLadder;
          initialBand: bigint;
          counter: bigint;
        }
      | undefined;
    if (args.curve.kind === "concentratedLiquidity") {
      const { ladder, launchSqrtPrice } = args.curve;
      // sundae-v4 #229 (SV4-007): Create requires
      // total_lp >= 1000 * weight_total.
      const minCounter = ConcentratedLiquidityPool.minCreateCounter(ladder);
      const defaultCounter = 1_000_000_000n;
      const asked =
        args.curve.counter ??
        (defaultCounter > minCounter ? defaultCounter : minCounter);
      if (asked < minCounter) {
        throw new Error(
          `mintPool: the concentrated-liquidity counter ${asked} is too small; the chain requires at least ${minCounter} (1000 × weight_total ${ladder.weightTotal}).`,
        );
      }
      const first = ladder.bands[0]?.start;
      if (!first) {
        throw new Error("mintPool: the ladder has no bands.");
      }
      if (launchSqrtPrice.num <= 0n || launchSqrtPrice.den <= 0n) {
        throw new Error(
          "mintPool: the launch sqrt-price must be a positive fraction.",
        );
      }
      // The chain stores no launch price: Create checks the reserves
      // against the ladder at the initial band. A launch price at or under
      // the ladder starts the pool at its bottom edge, all in asset A; one at
      // or over the top starts it at the top edge, all in asset B. Either
      // pool comes into range when the market price reaches it. At an edge
      // every band is full of one asset, so the reserves are the bands'
      // saturated amounts, rounded up as the chain's bounds are. (Inside a
      // constant-sum band, interpolation leaves a floor's remainder on the
      // other side, which a one-asset creator cannot fund.)
      const { closing } = ladder;
      const edge: "bottom" | "top" | undefined =
        launchSqrtPrice.num * first.den <= first.num * launchSqrtPrice.den
          ? "bottom"
          : launchSqrtPrice.num * closing.den >=
              closing.num * launchSqrtPrice.den
            ? "top"
            : undefined;
      const launch =
        edge === "bottom" ? first : edge === "top" ? closing : launchSqrtPrice;
      const k0 = ConcentratedLiquidityPool.bandOf(ladder, launch);
      const saturated = (x: bigint, side: "A" | "B"): bigint =>
        ladder.bands.reduce(
          (sum, _, i) =>
            sum +
            (side === "A"
              ? ConcentratedLiquidityPool.aSat(ladder, x, i)
              : ConcentratedLiquidityPool.bSat(ladder, x, i)),
          0n,
        );
      const reservesFor = (x: bigint): { A: bigint; B: bigint } =>
        edge === "bottom"
          ? { A: saturated(x, "A"), B: 0n }
          : edge === "top"
            ? { A: 0n, B: saturated(x, "B") }
            : ConcentratedLiquidityPool.reservesAt(ladder, x, k0, launch);
      // The floored reserves can witness a counter a few below the one
      // asked for. Raise the ask by the shortfall until the witness is at
      // or above the minimum.
      let target = asked;
      let r: { A: bigint; B: bigint } | undefined;
      let w: ConcentratedLiquidityPool.TWitness | null = null;
      for (let attempt = 0; attempt < 32; attempt++) {
        r = reservesFor(target);
        w = ConcentratedLiquidityPool.findWitness(ladder, r.A, r.B);
        if (!w || w.x >= minCounter) break;
        target += minCounter - w.x;
      }
      if (!w || !r) {
        throw new Error(
          "mintPool: no witness for the derived reserves; the counter is too small for this ladder.",
        );
      }
      if (w.x < minCounter) {
        throw new Error(
          `mintPool: the derived reserves witness counter ${w.x}, below the chain's minimum ${minCounter} (1000 × weight_total ${ladder.weightTotal}); pass a larger counter.`,
        );
      }
      assets = [
        new AssetAmount(r.A, args.assets[0]!.metadata),
        new AssetAmount(r.B, args.assets[1]!.metadata),
      ];
      clCreate = { ladder, initialBand: BigInt(w.k), counter: w.x };
    }

    // Seed UTxO → pool identifier + CIP-68 asset names.
    const ownerUtxos = await this.blaze.provider.getUnspentOutputs(
      Core.addressFromBech32(args.ownerAddress),
    );
    const seed = ownerUtxos[0];
    if (!seed) {
      throw new Error(
        `mintPool: no UTxOs at ${args.ownerAddress} to seed the pool.`,
      );
    }
    const seedTxHash = seed.input().transactionId().toString();
    const seedIndex = Number(seed.input().index());
    const ident = DatumBuilderV4.computePoolIdent(seedTxHash, seedIndex);
    const {
      ref: refName,
      nft: nftName,
      lp: lpName,
    } = DatumBuilderV4.cip68Names(ident);

    // The curve module's config and Create redeemer come from the caller;
    // every other module's config is published verbatim in the settings
    // (values.moduleConfigs).
    let circulatingLp: bigint;
    let curveConfig: Core.PlutusData;
    let curveCreateRedeemer: Core.PlutusData;
    if (args.curve.kind === "constantSum") {
      // LP economics: circulating = Σ price·reserve (or override); premint equal.
      const prices = args.curve.prices ?? assets.map(() => 1n);
      if (prices.length !== assets.length) {
        throw new Error("mintPool: prices length must match assets length.");
      }
      if (prices.some((p) => p <= 0n)) {
        throw new Error("mintPool: every constant-sum price must be positive.");
      }
      // Fail fast on malformed rationals (the CS module requires den > 0, num >= 0).
      const isValidFraction = (f: IFractionV4) => f.den > 0n && f.num >= 0n;
      if (!isValidFraction(args.curve.fee)) {
        throw new Error(
          "mintPool: fee must be a non-negative fraction with a positive denominator.",
        );
      }
      if (args.curve.bountyK && !isValidFraction(args.curve.bountyK)) {
        throw new Error(
          "mintPool: bountyK must be a non-negative fraction with a positive denominator.",
        );
      }
      circulatingLp =
        args.totalLp ??
        assets.reduce((sum, a, i) => sum + a.amount * prices[i]!, 0n);
      const fee = args.curve.fee;
      const bountyK = args.curve.bountyK ?? { num: fee.num, den: fee.den * 2n };
      curveConfig = Core.PlutusData.fromCbor(
        Core.HexBlob(
          this.datumBuilder.buildConstantSumConfigDatum({
            prices,
            fee,
            bountyK,
            waiveFeeOnClaim: args.curve.waiveFeeOnClaim ?? false,
          }).inline,
        ),
      );
      // ConstantSumRedeemer.Create = [initial_state, pool_output_index].
      curveCreateRedeemer = DatumBuilderV4.buildModuleCreateRedeemer(
        curveConfig,
        [0n],
      );
    } else {
      // V12: a concentrated-liquidity pool's total_lp IS its ladder counter.
      const cl = clCreate!;
      if (args.totalLp !== undefined && args.totalLp !== cl.counter) {
        throw new Error(
          `mintPool: a concentrated-liquidity pool's total_lp is its ladder counter ${cl.counter}; drop totalLp.`,
        );
      }
      circulatingLp = cl.counter;
      curveConfig = Core.PlutusData.fromCbor(
        Core.HexBlob(
          this.datumBuilder.buildConcentratedLiquidityConfigDatum(cl.ladder)
            .inline,
        ),
      );
      curveCreateRedeemer = Core.PlutusData.fromCbor(
        Core.HexBlob(
          this.datumBuilder.buildConcentratedLiquidityCreateRedeemer({
            ladder: cl.ladder,
            poolOutputIndex: 0n,
            initialBand: cl.initialBand,
          }).inline,
        ),
      );
    }
    if (circulatingLp <= 0n) {
      throw new Error("mintPool: computed LP supply must be positive.");
    }
    const premintedLp = circulatingLp;
    const lpMinted = circulatingLp + premintedLp;

    // Every distinct module across all actions, in first-appearance order —
    // this is also the `module_state` order.
    const orderedModules: string[] = [];
    const seenModules = new Set<string>();
    for (const a of actions) {
      for (const m of a.modules) {
        if (!seenModules.has(m)) {
          seenModules.add(m);
          orderedModules.push(m);
        }
      }
    }

    // For each module: its Create config (curve from args, others from the
    // published moduleConfigs) and its reference script (resolved by
    // hash → protocol-entry title → reference, so any deployed module works).
    const params = await this.getProtocolParams();
    const validatorByHash = new Map(
      params.blueprint.validators.map((v) => [v.hash, v]),
    );
    const referenceByKey = new Map(params.references.map((r) => [r.key, r]));
    const moduleInfo = await Promise.all(
      orderedModules.map(async (hash) => {
        let config: Core.PlutusData | null;
        if (hash === curveScript.hash) {
          config = curveConfig;
        } else {
          const published = moduleConfigs?.[hash];
          if (published === undefined) {
            throw new Error(
              `mintPool: the settings PoolConfig references module ${hash}, but ` +
                "the protocol settings publish no Create config for it " +
                "(values.moduleConfigs). Publish its config, or extend the SDK.",
            );
          }
          config = published
            ? Core.PlutusData.fromCbor(Core.HexBlob(published))
            : null;
        }
        const validator = validatorByHash.get(hash);
        if (!validator) {
          throw new Error(
            `mintPool: module ${hash} is not in the protocol deployment ` +
              "(no validator entry) — cannot resolve its reference script.",
          );
        }
        const ref = referenceByKey.get(validator.title);
        if (!ref) {
          throw new Error(
            `mintPool: no reference UTxO for module ${validator.title} (${hash}).`,
          );
        }
        const [refUtxo] = await this.blaze.provider.resolveUnspentOutputs([
          new Core.TransactionInput(
            Core.TransactionId(ref.txIn.hash),
            BigInt(ref.txIn.index),
          ),
        ]);
        if (!refUtxo) {
          throw new Error(
            `mintPool: could not resolve the reference UTxO for ` +
              `${validator.title} (${ref.txIn.hash}#${ref.txIn.index}).`,
          );
        }
        return { hash, config, refUtxo, title: validator.title };
      }),
    );

    const moduleState: Array<[string, string]> = moduleInfo.map(
      ({ hash, config }) => [
        hash,
        config ? DatumBuilderV4.hashModuleConfig(config.toCbor()) : "80",
      ],
    );

    const { inline: poolDatumInline } = this.datumBuilder.buildPoolDatum({
      assets,
      totalLp: circulatingLp,
      circulatingLp,
      premintedLp,
      identifier: ident,
      actions: actions.map((a) => ({
        tag: BigInt(a.tag),
        enabled: a.enabled,
        modules: a.modules,
      })),
      moduleState,
      minSurplus,
    });

    // Reference inputs: the settings pool config, the pool-mint policy, and each
    // module's reference script.
    const [settingsRefUtxo, poolMintRefUtxo] = await this.resolveRefUtxos([
      { key: "settings pool config", txIn: settingsTxIn },
      { key: V4_VALIDATORS.poolMint },
    ]);
    const allRefs = [
      settingsRefUtxo,
      poolMintRefUtxo,
      ...moduleInfo.map((m) => m.refUtxo),
    ];

    // settings_ref_index = the settings UTxO's slot in the canonical
    // (txId, index)-sorted list of all reference inputs.
    const refSortKey = (u: Core.TransactionUnspentOutput) =>
      `${u.input().transactionId()}#${String(u.input().index()).padStart(20, "0")}`;
    const settingsRefIndex = [...allRefs]
      .sort((a, b) => refSortKey(a).localeCompare(refSortKey(b)))
      .findIndex((u) => refSortKey(u) === refSortKey(settingsRefUtxo));

    // ── Assemble the transaction ──────────────────────────────────────
    const tx = this.newTxInstance();
    this.payReferral(tx, args.referralFee);
    tx.addInput(seed);

    // Mint the CIP-68 100/222/333 tokens.
    const mintMap = new Map<Core.AssetName, bigint>();
    mintMap.set(Core.AssetName(nftName), 1n);
    mintMap.set(Core.AssetName(refName), 1n);
    mintMap.set(Core.AssetName(lpName), lpMinted);
    tx.addMint(
      Core.PolicyId(poolMintScript.hash),
      mintMap,
      DatumBuilderV4.buildCreatePoolMintRedeemer({
        seedTxHash,
        seedIndex,
        settingsRefIndex,
      }),
    );

    for (const r of allRefs) tx.addReferenceInput(r);

    // Pool output: reserves + NFT + preminted LP, at the pool script address,
    // with the stake credential the caller names.
    const poolAddr = Core.addressFromCredentials(
      networkId,
      Core.Credential.fromCore({
        hash: Core.Hash28ByteBase16(poolScript.hash),
        type: Core.CredentialType.ScriptHash,
      }),
      args.poolStakeAddress
        ? BlazeHelper.getStakeCredential(args.poolStakeAddress, networkId)
        : undefined,
    );
    tx.lockAssets(
      poolAddr,
      this.buildPoolValue(
        assets,
        poolMintScript.hash,
        nftName,
        lpName,
        premintedLp,
        minSurplus,
      ),
      Core.PlutusData.fromCbor(Core.HexBlob(poolDatumInline)),
    );

    // CIP-68 reference output: the 100 token goes to an address that can
    // spend it (see referenceTokenAddress), never to the pool's. It carries
    // an inline Void datum, so a Plutus V1/V2 script address can also spend
    // it: those scripts cannot spend an output that has no datum.
    const refOutput = new Core.TransactionOutput(
      TxBuilderV4.referenceTokenAddressOf(
        args.referenceTokenAddress ?? args.ownerAddress,
        networkId,
        poolScript.hash,
      ),
      makeValue(POOL_REF_MIN_ADA, [poolMintScript.hash + refName, 1n]),
    );
    refOutput.setDatum(Core.Datum.newInlineData(Void()));
    tx.addOutput(refOutput);

    // The circulating LP (333) lands in the creator's change automatically.

    // Module Create withdrawals (validate initial module_state commitments) —
    // one per module, with its Create config (or nullary for config-less ones).
    // fee_split and governance read the PoolConfig node at Create, so their
    // redeemers name the pool output and the settings reference input after
    // the config. fee_split also names the Approved Stake List reference
    // input; the chain reads it only for a protocol share below the high
    // floor, which this builder does not support, so it is 0.
    const poolOutputIndex = 0n;
    const createIndexes = (title: string): bigint[] => {
      if (title.startsWith("fee_split.")) {
        return [poolOutputIndex, BigInt(settingsRefIndex), 0n];
      }
      if (title.startsWith("governance.")) {
        return [poolOutputIndex, BigInt(settingsRefIndex)];
      }
      return [];
    };
    for (const { hash, config, title } of moduleInfo) {
      tx.addWithdrawal(
        Core.RewardAccount.fromCredential(
          {
            type: Core.CredentialType.ScriptHash,
            hash: Core.Hash28ByteBase16(hash),
          },
          networkId,
        ),
        0n,
        hash === curveScript.hash
          ? curveCreateRedeemer
          : DatumBuilderV4.buildModuleCreateRedeemer(
              config ?? undefined,
              createIndexes(title),
            ),
      );
    }

    return this.completeTx({
      tx,
      datum: poolDatumInline,
      referralFee: args.referralFee?.payment,
      deposit: 0n,
    });
  }

  /**
   * Resolves the on-chain `PoolConfig` for a given curve from the indexed
   * settings. There may be several `pool` entries (one per curve, e.g. constant
   * sum vs constant product); this picks the one whose trade action's curve
   * module matches `curveHash`. Its `txIn` is the create tx's settings ref.
   */
  private async resolvePoolConfig(
    curveHash: string,
    oracleHash?: string,
  ): Promise<{
    poolValidator: string;
    actions: V4Types.ActionEntry[];
    settingsTxIn: { hash: string; index: number };
    /** Lovelace surplus floor the pool datum must pin (ADR-0012). */
    minSurplus: bigint;
    /** Per-module Create config (CBOR, or `null` for config-less modules), keyed by module hash. */
    moduleConfigs: Record<string, string | null> | undefined;
  }> {
    const settings = await this.getSettings();
    if (oracleHash === undefined && this.oracleModuleHash === undefined) {
      // Know the oracle's hash so a config that runs it is not picked for a
      // pool that did not ask for it. A deployment without the module is fine.
      this.oracleModuleHash = await this.getValidatorScript(
        V4_VALIDATORS.oracle,
      )
        .then((v) => v.hash)
        .catch(() => null);
    }
    // PoolConfig entries are labeled per curve ("cs-pool", "cp-pool",
    // "cl-pool", "bcl-pool"); the bare "pool" label is accepted for older rows.
    const poolEntries = settings.filter(
      (s) => (s.label === "pool" || s.label?.endsWith("-pool")) && s.datum,
    );
    if (poolEntries.length === 0) {
      throw new Error(
        "mintPool: could not find a `pool` PoolConfig entry in the protocol " +
          "settings (needed to build a pool matching the on-chain config).",
      );
    }
    for (const entry of poolEntries) {
      const config = parse(
        V4Types.PoolConfig,
        Core.PlutusData.fromCbor(Core.HexBlob(entry.datum as string)),
      );
      // The trade action is action[0]; its first module is the curve module.
      // With several configs for one curve (preprod publishes a concentrated-liquidity one
      // with the oracle module and one without), the oracle decides.
      const runsOracle = (h: string) =>
        config.actions.some((a) => a.modules.includes(h));
      const oracleMatches =
        oracleHash === undefined
          ? !(this.oracleModuleHash && runsOracle(this.oracleModuleHash))
          : runsOracle(oracleHash);
      if (config.actions[0]?.modules[0] === curveHash && oracleMatches) {
        // values.moduleConfigs: { [moduleHash]: { configCbor: string | null } }.
        const raw = (entry.values?.moduleConfigs ?? undefined) as
          | Record<string, { configCbor: string | null }>
          | undefined;
        const moduleConfigs = raw
          ? Object.fromEntries(
              Object.entries(raw).map(([h, v]) => [h, v?.configCbor ?? null]),
            )
          : undefined;
        return {
          poolValidator: config.pool_validator,
          actions: config.actions,
          settingsTxIn: entry.txIn,
          minSurplus: config.min_surplus,
          moduleConfigs,
        };
      }
    }
    throw new Error(
      `mintPool: no settings PoolConfig has a curve module matching ${curveHash}. ` +
        "The protocol may not offer this pool kind yet.",
    );
  }

  /**
   * Resolves reference-script (or settings) UTxOs. An entry with a `txIn` is
   * resolved directly; an entry with only a `key` is resolved via the protocol
   * query's reference list.
   */
  private async resolveRefUtxos(
    entries: Array<{ key: string; txIn?: { hash: string; index: number } }>,
  ): Promise<Core.TransactionUnspentOutput[]> {
    return Promise.all(
      entries.map(async ({ key, txIn }) => {
        const ref = txIn ?? (await this.getReferenceScript(key)).txIn;
        const [utxo] = await this.blaze.provider.resolveUnspentOutputs([
          new Core.TransactionInput(
            Core.TransactionId(ref.hash),
            BigInt(ref.index),
          ),
        ]);
        if (!utxo) {
          throw new Error(
            `could not resolve reference UTxO for ${key} ` +
              `(${ref.hash}#${ref.index}).`,
          );
        }
        return utxo;
      }),
    );
  }

  /**
   * The pool output's value: the reserve assets (ADA folded into lovelace), the
   * pool NFT, and the preminted LP buffer. On top of any ADA reserve the
   * output holds the lovelace surplus that pool_mint's CreatePool requires
   * (`PoolConfig.min_surplus`, ADR-0012), and never less than the fixed
   * min-ADA overhead of a token-only pool.
   */
  private buildPoolValue(
    assets: AssetAmount<IAssetAmountMetadata>[],
    poolMintHash: string,
    nftName: string,
    lpName: string,
    premintedLp: bigint,
    minSurplus: bigint = 0n,
  ): Core.Value {
    let lovelace = 0n;
    const multiasset: Array<[string, bigint]> = [];
    for (const a of assets) {
      if (SundaeUtils.isAdaAsset(a.metadata)) {
        lovelace += a.amount;
      } else if (a.amount > 0n) {
        // A Value holds no zero quantity. A reserve of 0 (a concentrated-
        // liquidity pool born out of range) needs no entry: the chain checks
        // quantity_of(value, asset) >= the declared amount.
        multiasset.push([a.metadata.assetId.replace(".", ""), a.amount]);
      }
    }
    if (lovelace === 0n && minSurplus < POOL_MIN_ADA) {
      lovelace = POOL_MIN_ADA;
    } else {
      lovelace += minSurplus;
    }
    return makeValue(
      lovelace,
      [poolMintHash + nftName, 1n],
      [poolMintHash + lpName, premintedLp],
      ...multiasset,
    );
  }

  // -- Completion -----------------------------------------------------

  protected async completeTx({
    tx,
    datum,
    referralFee,
    deposit,
    scooperFee,
  }: {
    tx: TBlazeTx;
    datum: string;
    referralFee?: Core.Value;
    deposit?: bigint;
    /**
     * The max batcher fee (`budget`) the order reserves in its output — surfaced
     * so callers see the ADA actually locked. `0n`/omitted for transactions that
     * reserve no order budget (cancel, mintPool).
     */
    scooperFee?: bigint;
  }): Promise<IComposedTx<TBlazeTx, Core.Transaction>> {
    let finishedTx: Core.Transaction | undefined;
    const that = this;

    const baseFees: Omit<ITxBuilderFees, "cardanoTxFee"> = {
      deposit: new AssetAmount(deposit ?? ORDER_DEPOSIT_DEFAULT, ADA_METADATA),
      scooperFee: new AssetAmount(scooperFee ?? 0n, ADA_METADATA),
      referral: referralFee
        ? new AssetAmount(referralFee.coin() ?? 0n, ADA_METADATA)
        : undefined,
    };

    const thisTx: IComposedTx<TBlazeTx, Core.Transaction> = {
      tx,
      datum,
      fees: baseFees,
      async build() {
        if (!finishedTx) {
          finishedTx = await tx.complete();
          thisTx.fees.cardanoTxFee = new AssetAmount(
            BigInt(finishedTx?.body().fee()?.toString() ?? "0"),
            ADA_METADATA,
          );
        }

        return {
          cbor: finishedTx.toCbor(),
          builtTx: finishedTx,
          sign: async () => {
            const signedTx = await that.blaze.signTransaction(
              finishedTx as Core.Transaction,
            );
            return {
              cbor: signedTx.toCbor(),
              submit: async () => await that.blaze.submitTransaction(signedTx),
            };
          },
        };
      },
    };

    return thisTx;
  }
}

/** The empty-list constraint payload (`[]`, CBOR `80`) — the route constraint. */
const emptyListData = (): Core.PlutusData =>
  Core.PlutusData.newList(new Core.PlutusList());
