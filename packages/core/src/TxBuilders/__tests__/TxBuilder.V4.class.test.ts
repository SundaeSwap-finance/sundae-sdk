import { parse, serialize } from "@blaze-cardano/data";
import { TxBuilder as BlazeTx, Core, makeValue } from "@blaze-cardano/sdk";
import { AssetAmount } from "@sundaeswap/asset";
import { ConcentratedLiquidityPool } from "@sundaeswap/math";
import { afterAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";

import { Blaze, Provider, Wallet } from "@blaze-cardano/sdk";

import { EContractVersion } from "../../@types/index.js";
import { EDatumType } from "../../@types/datumbuilder.js";
import { ADA_METADATA } from "../../constants.js";
import { V4Types } from "../../DatumBuilders/ContractTypes/index.js";
import {
  DatumBuilderV4,
  EV4BasicConstraint,
} from "../../DatumBuilders/DatumBuilder.V4.class.js";
import { QueryProviderSundaeSwap } from "../../QueryProviders/QueryProviderSundaeSwap.js";
import { SundaeSDK } from "../../SundaeSDK.class.js";
import { setupBlaze } from "../../TestUtilities/setupBlaze.js";
import {
  IBasicV4Args,
  TxBuilderV4,
  V4_VALIDATORS,
} from "../TxBuilder.V4.class.js";

const OWNER =
  "addr1qxt2wmg0z7djtl6aypp4auynxcd8he3u55ztr930su3awsv9fw8fnewskjvp0hg0yk89g5gq4c57nlz3tktjxy3avezqejdfyn";
const ORDER_HASH = "11".repeat(28);
const SWAP_HASH = "22".repeat(28);
const BASIC_HASH = "33".repeat(28);
const ROUTE_HASH = "44".repeat(28);
const FAIRNESS_HASH = "55".repeat(28);
const STRATEGY_HASH = "56".repeat(28);
const FEE_HASH = "57".repeat(28);
// Pool-creation module hashes.
const POOL_HASH = "66".repeat(28);
const POOL_MINT_HASH = "77".repeat(28);
const CS_HASH = "88".repeat(28);
const FEESPLIT_HASH = "99".repeat(28);
const FAIRNESS_MOD_HASH = "aa".repeat(28);
const CL_HASH = "ac".repeat(28);
const ORACLE_HASH = "ad".repeat(28);

// A 32-byte tx id for the order UTxO being cancelled, and one for the order
// reference-script UTxO cancel/update read from.
const ORDER_UTXO_HASH = "ab".repeat(32);
const ORDER_REF_HASH = "cd".repeat(32);

const TOKEN = new AssetAmount(1_000_000n, {
  assetId:
    "9a9693a9a37912a5097918f97918d15240c92ab729a0b7c4aa144d77.534e454b",
  decimals: 0,
});
const ADA = new AssetAmount(2_000_000n, ADA_METADATA);

let builder: TxBuilderV4;
let blazeInstance: Blaze<Provider, Wallet>;

// Resolve deployment hashes without a live protocol query.
spyOn(TxBuilderV4.prototype, "getValidatorScript").mockImplementation(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (async (name: string) => {
    const hash = {
      [V4_VALIDATORS.order]: ORDER_HASH,
      [V4_VALIDATORS.swapConstraint]: SWAP_HASH,
      [V4_VALIDATORS.basicConstraint]: BASIC_HASH,
      [V4_VALIDATORS.routeConstraint]: ROUTE_HASH,
      [V4_VALIDATORS.fairnessConstraint]: FAIRNESS_HASH,
      [V4_VALIDATORS.feeConstraint]: FEE_HASH,
      [V4_VALIDATORS.strategyConstraint]: STRATEGY_HASH,
      [V4_VALIDATORS.pool]: POOL_HASH,
      [V4_VALIDATORS.poolMint]: POOL_MINT_HASH,
      [V4_VALIDATORS.constantSum]: CS_HASH,
      [V4_VALIDATORS.feeSplit]: FEESPLIT_HASH,
      [V4_VALIDATORS.fairnessModule]: FAIRNESS_MOD_HASH,
      [V4_VALIDATORS.concentratedLiquidity]: CL_HASH,
      [V4_VALIDATORS.oracle]: ORACLE_HASH,
    }[name];
    return { hash, title: name, compiledCode: "" };
  }) as any,
);

// A PoolConfig datum for a constant-sum pool: {tag 3, [cs, fee-split, fairness]}.
const CS_POOL_CONFIG_DATUM = serialize(V4Types.PoolConfig, {
  pool_validator: POOL_HASH,
  actions: [
    {
      tag: 3n,
      enabled: true,
      modules: [CS_HASH, FEESPLIT_HASH, FAIRNESS_MOD_HASH],
    },
  ],
  module_params: [],
  // None — permissionless CreatePool.
  mint_permission: Core.PlutusData.newConstrPlutusData(
    new Core.ConstrPlutusData(1n, new Core.PlutusList()),
  ),
  min_surplus: 5_000_000n,
  extension: Core.PlutusData.newConstrPlutusData(
    new Core.ConstrPlutusData(0n, new Core.PlutusList()),
  ),
}).toCbor();

// Concentrated-liquidity PoolConfigs: one without the oracle, one with it (preprod's
// "bcl-pool" and "bcl-oracle-pool").
const clPoolConfig = (withOracle: boolean) =>
  serialize(V4Types.PoolConfig, {
    pool_validator: POOL_HASH,
    actions: [
      {
        tag: 3n,
        enabled: true,
        modules: [
          CL_HASH,
          FEESPLIT_HASH,
          FAIRNESS_MOD_HASH,
          ...(withOracle ? [ORACLE_HASH] : []),
        ],
      },
    ],
    module_params: [],
    mint_permission: Core.PlutusData.newConstrPlutusData(
      new Core.ConstrPlutusData(1n, new Core.PlutusList()),
    ),
    min_surplus: 5_000_000n,
    extension: Core.PlutusData.newConstrPlutusData(
      new Core.ConstrPlutusData(0n, new Core.PlutusList()),
    ),
  }).toCbor();
const CL_POOL_CONFIG_DATUM = clPoolConfig(false);
const CL_ORACLE_POOL_CONFIG_DATUM = clPoolConfig(true);

// Published Create configs for the non-curve modules (curve config comes from
// the caller). Fairness is config-less (null).
const POOL_MODULE_CONFIGS = {
  [FEESPLIT_HASH]: { configCbor: "d87980" },
  [FAIRNESS_MOD_HASH]: { configCbor: null },
  [ORACLE_HASH]: { configCbor: null },
};

// Protocol validators + references, keyed so mintPool can resolve modules by
// hash → title → reference.
const MODULE_HASHES: Record<string, string> = {
  pool: POOL_HASH,
  poolMint: POOL_MINT_HASH,
  constantSum: CS_HASH,
  feeSplit: FEESPLIT_HASH,
  fairness: FAIRNESS_MOD_HASH,
  concentrated_liquidity: CL_HASH,
  oracle: ORACLE_HASH,
};
const refHashFor = (key: string) =>
  Buffer.from(`ref-${key}`.padEnd(32, "_")).toString("hex").slice(0, 64);
spyOn(TxBuilderV4.prototype, "getProtocolParams").mockResolvedValue({
  blueprint: {
    validators: Object.entries(MODULE_HASHES).map(([title, hash]) => ({
      title,
      hash,
      compiledCode: "",
    })),
  },
  references: Object.keys(MODULE_HASHES).map((key) => ({
    key,
    txIn: { hash: refHashFor(key), index: 0 },
  })),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any);

// Resolve reference scripts without a live protocol query — a distinct ref
// UTxO per module key (matching how each module deploys its own reference).
spyOn(TxBuilderV4.prototype, "getReferenceScript").mockImplementation(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (async (key: string) => {
    const hash =
      key === V4_VALIDATORS.order
        ? ORDER_REF_HASH
        : Buffer.from(key.padEnd(32, "_")).toString("hex").slice(0, 64);
    return { key, txIn: { hash, index: 0 } };
  }) as any,
);

const SWAP_CONFIG_TOKEN = "000d039b";
const BASIC_CONFIG_TOKEN = "00073714";

// On-chain OrderConfig datums for the constraint-resolution path: the entries
// carry the era's packages (basic+fairness, strategy+route+fairness).
const BASIC_ORDER_CONFIG_DATUM = serialize(V4Types.OrderConfig, {
  label: "6261736963",
  required_constraints: [BASIC_HASH, FAIRNESS_HASH],
}).toCbor();
const STRATEGY_ORDER_CONFIG_DATUM = serialize(V4Types.OrderConfig, {
  label: "7374726174",
  required_constraints: [STRATEGY_HASH, ROUTE_HASH, FAIRNESS_HASH],
}).toCbor();
const SWAP_ORDER_CONFIG_DATUM = serialize(V4Types.OrderConfig, {
  label: "73776170",
  required_constraints: [SWAP_HASH, ROUTE_HASH, FAIRNESS_HASH],
}).toCbor();

// Resolve indexed settings without a live protocol query.
spyOn(
  QueryProviderSundaeSwap.prototype,
  "getProtocolSettings",
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
).mockResolvedValue([
  { label: "settings", txIn: { hash: "aa", index: 0 }, datum: "d8", values: null },
  { label: "fee-settings", txIn: { hash: "af", index: 0 }, datum: "d8", values: { baseFee: "1000000", feePerStep: "500000" } },
  { label: "swap-order", txIn: { hash: "bb", index: 0 }, datum: SWAP_ORDER_CONFIG_DATUM, values: { token: SWAP_CONFIG_TOKEN, requiredConstraints: [] } },
  { label: "basic-order", txIn: { hash: "cc", index: 0 }, datum: BASIC_ORDER_CONFIG_DATUM, values: { token: BASIC_CONFIG_TOKEN, requiredConstraints: [] } },
  { label: "strategy-order", txIn: { hash: "ce", index: 0 }, datum: STRATEGY_ORDER_CONFIG_DATUM, values: { token: "00d5ea9b", requiredConstraints: [] } },
  { label: "pool", txIn: { hash: "dd".repeat(32), index: 0 }, datum: CS_POOL_CONFIG_DATUM, values: { moduleConfigs: POOL_MODULE_CONFIGS } },
  { label: "bcl-pool", txIn: { hash: "de".repeat(32), index: 0 }, datum: CL_POOL_CONFIG_DATUM, values: { moduleConfigs: POOL_MODULE_CONFIGS } },
  { label: "bcl-oracle-pool", txIn: { hash: "df".repeat(32), index: 0 }, datum: CL_ORACLE_POOL_CONFIG_DATUM, values: { moduleConfigs: POOL_MODULE_CONFIGS } },
] as any);

const { getUtxosByOutRefMock, getUtxosMock } = setupBlaze(
  async (blaze) => {
    blazeInstance = blaze;
    builder = new TxBuilderV4(blaze);
  },
  { network: Core.NetworkId.Mainnet, walletAddress: OWNER },
);

afterAll(() => {
  mock.restore();
});

const datumOf = async (
  composed: Awaited<ReturnType<TxBuilderV4["swapIntent"]>>,
): Promise<V4Types.OrderDatum> =>
  parse(
    V4Types.OrderDatum,
    Core.PlutusData.fromCbor(Core.HexBlob(composed.datum as string)),
  );

const REFERRAL_LABEL = "Test Referral";
const referralWithLabel = {
  destination:
    "addr1qyh6eumj4qnjcu8grfj5p685h0dcj8erx4hj6dfst9vp03xeju03vcyu4zeemm6v9q38zth2wp6pnuma4pnl7axhj42szaqkjk",
  payment: new Core.Value(1_000_000n),
  feeLabel: REFERRAL_LABEL,
};

/**
 * The 674 label `run` attaches to its transaction. Read where it is set,
 * because cancel and mintPool can't be serialized without the real scripts.
 */
const labelAttachedBy = async (run: () => Promise<unknown>) => {
  const attach = spyOn(BlazeTx.prototype, "setAuxiliaryData");
  try {
    await run();
    const [data] = attach.mock.calls.at(-1) ?? [];
    return data?.metadata()?.metadata()?.get(674n)?.asText();
  } finally {
    attach.mockRestore();
  }
};

describe("TxBuilderV4", () => {
  beforeEach(() => {
    builder.protocolParams = undefined;
    builder.settings = undefined;
  });

  describe("SundaeSDK facade", () => {
    it("exposes the V4 builder via sdk.builder(EContractVersion.V4)", () => {
      const sdk = SundaeSDK.new({ blazeInstance });
      expect(sdk.builder(EContractVersion.V4)).toBeInstanceOf(TxBuilderV4);
    });
  });

  describe("getSettings()", () => {
    it("does not cache an undefined (transient) result — retries on the next call", async () => {
      // Queue one transient miss; subsequent calls fall back to the module-level
      // mock (the real settings). Don't restore — that would drop the shared mock.
      spyOn(
        QueryProviderSundaeSwap.prototype,
        "getProtocolSettings",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValueOnce(undefined as any);

      const first = await builder.getSettings();
      expect(first).toEqual([]); // transient miss returns [] …
      expect(builder.settings).toBeUndefined(); // … but is not cached
      const second = await builder.getSettings();
      expect(second.length).toBeGreaterThan(0); // next call retries and succeeds
    });
  });

  describe("getOrderScriptAddress()", () => {
    it("derives a script address carrying the owner's stake credential", async () => {
      const addr = await builder.getOrderScriptAddress(OWNER);
      const parsed = Core.addressFromBech32(addr);
      // payment credential is the order validator script hash
      expect(String(parsed.asBase()!.getPaymentCredential().hash)).toEqual(
        ORDER_HASH,
      );
      // stake credential comes from the owner
      expect(String(parsed.asBase()!.getStakeCredential().hash)).toEqual(
        String(Core.addressFromBech32(OWNER).asBase()!.getStakeCredential().hash),
      );
    });
  });

  describe("swap()", () => {
    it("refuses to build a route order, and says what to use instead", async () => {
      // The route constraint is outside the audited launch surface, so the
      // builder will not construct one. The method survives because it is what
      // an integrator reaches for first — failing loudly with a pointer beats a
      // missing method, which reads as "v4 cannot swap".
      const attempt = builder.swap({
        ownerAddress: OWNER,
        offered: TOKEN,
        minReceived: ADA,
      });

      await expect(attempt).rejects.toThrow(/swapIntent/);
    });
  });

  describe("swapIntent()", () => {
    it("places the swap as a basic order [basic(Constr2), fairness(Void)] — NO route constraint — so the scooper can split it across pools", async () => {
      const composed = await builder.swapIntent({
        ownerAddress: OWNER,
        offered: TOKEN,
        minReceived: ADA,
        configToken: "aabb",
      });
      const datum = await datumOf(composed);

      // Only [basic, fairness] — the absent route constraint is the whole point:
      // it would force serial routing and forbid a parallel same-pair split.
      expect(datum.constraints.map((c) => c[0])).toEqual([
        BASIC_HASH,
        FAIRNESS_HASH,
      ]);
      // basic-order payload uses constructor index 2 (Swap).
      expect(datum.constraints[0][1].toCbor().startsWith("d87b")).toBe(true);
      expect(datum.constraints[1][1].toCbor()).toEqual(Core.HexBlob("d87980"));
    });

    it("resolves the basic config_token (not the swap one) and settles to a Fixed destination", async () => {
      const composed = await builder.swapIntent({
        ownerAddress: OWNER,
        offered: TOKEN,
        minReceived: ADA,
      });
      const datum = await datumOf(composed);
      expect(datum.config_token).toEqual(BASIC_CONFIG_TOKEN);
      // Basic orders settle single-shot to a Fixed destination (no partial fill).
      expect(datum.destination).toHaveProperty("Fixed");
    });

    it("accepts a single minReceived (non-array) like swap()", async () => {
      const composed = await builder.swapIntent({
        ownerAddress: OWNER,
        offered: TOKEN,
        minReceived: ADA,
        configToken: "aabb",
      });
      const datum = await datumOf(composed);
      expect(datum.constraints[0][1].toCbor().startsWith("d87b")).toBe(true);
    });
  });

  describe("basic() / deposit() / withdraw()", () => {
    it("deposit emits [basic(Constr0), fairness(Void)] — no route constraint — and resolves the basic config_token", async () => {
      const composed = await builder.deposit({
        ownerAddress: OWNER,
        offered: [TOKEN],
        minReceived: [ADA],
      });
      const datum = await datumOf(composed);
      expect(datum.constraints.map((c) => c[0])).toEqual([
        BASIC_HASH,
        FAIRNESS_HASH,
      ]);
      expect(datum.constraints[0][1].toCbor().startsWith("d879")).toBe(true);
      expect(datum.constraints[1][1].toCbor()).toEqual(Core.HexBlob("d87980"));
      // config_token resolved from the "basic-order" settings entry
      expect(datum.config_token).toEqual(BASIC_CONFIG_TOKEN);
    });

    it("withdraw uses a Constr-1 basic constraint", async () => {
      const composed = await builder.withdraw({
        ownerAddress: OWNER,
        offered: [TOKEN],
        minReceived: [ADA],
        configToken: "aabb",
      });
      const datum = await datumOf(composed);
      expect(datum.constraints[0][1].toCbor().startsWith("d87a")).toBe(true);
    });

    it("basic(Claim) uses a Constr-3 basic constraint", async () => {
      const composed = await builder.basic({
        type: EV4BasicConstraint.Claim,
        ownerAddress: OWNER,
        offered: [TOKEN],
        minReceived: [ADA],
        configToken: "aabb",
      });
      const datum = await datumOf(composed);
      expect(datum.constraints[0][1].toCbor().startsWith("d87c")).toBe(true);
    });

    it("claim() is basic(Claim) and resolves the basic config_token", async () => {
      const composed = await builder.claim({
        ownerAddress: OWNER,
        offered: [TOKEN],
        minReceived: [ADA],
      });
      const datum = await datumOf(composed);
      expect(datum.constraints.map((c) => c[0])).toEqual([
        BASIC_HASH,
        FAIRNESS_HASH,
      ]);
      expect(datum.constraints[0][1].toCbor().startsWith("d87c")).toBe(true);
      expect(datum.config_token).toEqual(BASIC_CONFIG_TOKEN);
    });
  });

  describe("moveLiquidity()", () => {
    it("is one Withdraw-shaped basic order burning the source LP for the target LP", async () => {
      const lpFrom = new AssetAmount(100_000n, {
        assetId: `${POOL_MINT_HASH}.0014df10${"01".repeat(28)}`,
        decimals: 0,
      });
      const lpTo = new AssetAmount(1n, {
        assetId: `${POOL_MINT_HASH}.0014df10${"02".repeat(28)}`,
        decimals: 0,
      });
      const composed = await builder.moveLiquidity({
        ownerAddress: OWNER,
        from: [lpFrom],
        minReceived: [lpTo],
      });
      const datum = await datumOf(composed);
      expect(datum.constraints.map((c) => c[0])).toEqual([
        BASIC_HASH,
        FAIRNESS_HASH,
      ]);
      // Constr 1 = Withdraw: the offered list carries the LP to burn, the
      // min-received list the LP to mint.
      expect(datum.constraints[0][1].toCbor().startsWith("d87a")).toBe(true);
    });

    it("needs at least one LP on each side", async () => {
      await expect(
        builder.moveLiquidity({ ownerAddress: OWNER, from: [], minReceived: [] }),
      ).rejects.toThrow(/at least one LP/);
    });
  });

  describe("strategy()", () => {
    it("emits [strategy, route([]), fairness(Void)] and resolves the strategy config_token", async () => {
      const composed = await builder.strategy({
        ownerAddress: OWNER,
        offered: [TOKEN],
        authSigner: OWNER,
      });
      const datum = await datumOf(composed);
      expect(datum.constraints.map((c) => c[0])).toEqual([
        STRATEGY_HASH,
        ROUTE_HASH,
        FAIRNESS_HASH,
      ]);
      // strategy constraint = Constr 0 [auth, final_destinations].
      expect(datum.constraints[0][1].toCbor().startsWith("d8799f")).toBe(true);
      expect(datum.constraints[1][1].toCbor()).toEqual(Core.HexBlob("80"));
      expect(datum.constraints[2][1].toCbor()).toEqual(Core.HexBlob("d87980"));
      // config_token resolved from the "strategy-order" settings entry.
      expect(datum.config_token).toEqual("00d5ea9b");
    });

    it("carries the strategist auth + final destinations in the constraint", async () => {
      const composed = await builder.strategy({
        ownerAddress: OWNER,
        offered: [TOKEN],
        authSigner: OWNER,
        finalDestinations: [
          { address: OWNER, datum: { type: EDatumType.NONE } },
        ],
        configToken: "aabb",
      });
      const datum = await datumOf(composed);
      const strat = parse(
        V4Types.StrategyConstraints,
        datum.constraints[0][1],
      );
      expect(strat.auth).toHaveProperty("Signature");
      expect(strat.final_destinations.length).toEqual(1);
    });
  });

  describe("getPoolByIdent()", () => {
    it("decodes a pool UTxO into reserves + LP/NFT asset ids", async () => {
      const ident = "ab".repeat(14); // 28-byte ident
      const { nft, lp } = DatumBuilderV4.cip68Names(ident);
      const poolDatum = builder.datumBuilder.buildPoolDatum({
        assets: [TOKEN, TOKEN],
        totalLp: 2_000_000n,
        circulatingLp: 2_000_000n,
        premintedLp: 2_000_000n,
        identifier: ident,
        actions: [{ tag: 3n, enabled: true, modules: [CS_HASH] }],
        moduleState: [[CS_HASH, "80"]],
        minSurplus: 5_000_000n,
      });
      const poolUtxo = Core.TransactionUnspentOutput.fromCore([
        new Core.TransactionInput(
          Core.TransactionId("fa".repeat(32)),
          0n,
        ).toCore(),
        Core.TransactionOutput.fromCore({
          address: Core.getPaymentAddress(Core.addressFromBech32(OWNER)),
          value: makeValue(3_000_000n, [POOL_MINT_HASH + nft, 1n]).toCore(),
          datum: Core.PlutusData.fromCbor(
            Core.HexBlob(poolDatum.inline),
          ).toCore(),
        }).toCore(),
      ]);
      const nftSpy = spyOn(
        blazeInstance.provider,
        "getUnspentOutputByNFT",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue(poolUtxo as any);

      const pool = await builder.getPoolByIdent(ident);
      expect(pool.ident).toEqual(ident);
      expect(pool.assets.length).toEqual(2);
      expect(pool.totalLp).toEqual(2_000_000n);
      expect(pool.lpAssetId).toEqual(`${POOL_MINT_HASH}.${lp}`);
      expect(pool.nftAssetId).toEqual(`${POOL_MINT_HASH}.${nft}`);
      nftSpy.mockRestore();
    });
  });

  /**
   * Builds an order UTxO carrying `orderDatumCbor` at the order script address,
   * and wires `resolveUnspentOutputs` to return it for the order input and a
   * bare reference UTxO for the order reference-script input.
   */
  const mockOrderAndRefUtxos = async (orderDatumCbor: string) => {
    const orderScriptAddr = await builder.getOrderScriptAddress();
    const orderUtxo = Core.TransactionUnspentOutput.fromCore([
      new Core.TransactionInput(
        Core.TransactionId(ORDER_UTXO_HASH),
        0n,
      ).toCore(),
      Core.TransactionOutput.fromCore({
        address: Core.PaymentAddress(orderScriptAddr),
        value: makeValue(5_000_000n, [
          TOKEN.metadata.assetId,
          TOKEN.amount,
        ]).toCore(),
        datum: Core.PlutusData.fromCbor(Core.HexBlob(orderDatumCbor)).toCore(),
      }).toCore(),
    ]);
    const refUtxo = Core.TransactionUnspentOutput.fromCore([
      new Core.TransactionInput(Core.TransactionId(ORDER_REF_HASH), 0n).toCore(),
      Core.TransactionOutput.fromCore({
        address: Core.getPaymentAddress(Core.addressFromBech32(OWNER)),
        value: makeValue(5_000_000n).toCore(),
      }).toCore(),
    ]);

    getUtxosByOutRefMock.mockImplementation(async (inputs) => {
      const id = String(inputs[0].transactionId());
      if (id === ORDER_UTXO_HASH) return [orderUtxo];
      if (id === ORDER_REF_HASH) return [refUtxo];
      return [];
    });

    return orderScriptAddr;
  };

  describe("getSignerKeyFromDatum()", () => {
    it("extracts the owner's key hash from a v4 order datum", async () => {
      const composed = await builder.swapIntent({
        ownerAddress: OWNER,
        offered: TOKEN,
        minReceived: ADA,
        configToken: "aabb",
      });
      const expected = String(
        Core.addressFromBech32(OWNER).asBase()!.getStakeCredential().hash,
      );
      expect(
        DatumBuilderV4.getSignerKeyFromDatum(composed.datum as string),
      ).toEqual(expected);
    });
  });

  describe("resolveOrderConstraints() — launch packages", () => {
    it("builds [basic, fee(Void)] when the OrderConfig requires the fee constraint", async () => {
      const FEE_CONFIG_TOKEN = "00feefee";
      const feeConfigDatum = serialize(V4Types.OrderConfig, {
        label: "6261736963",
        required_constraints: [BASIC_HASH, FEE_HASH],
      }).toCbor();
      spyOn(
        QueryProviderSundaeSwap.prototype,
        "getProtocolSettings",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValueOnce([
        { label: "basic-order", txIn: { hash: "cc", index: 0 }, datum: feeConfigDatum, values: { token: FEE_CONFIG_TOKEN } },
      ] as any);
      builder.settings = undefined;
      const composed = await builder.deposit({
        ownerAddress: OWNER,
        offered: [TOKEN],
        minReceived: [ADA],
        configToken: FEE_CONFIG_TOKEN,
      });
      const datum = await datumOf(composed);
      expect(datum.constraints.map((c) => c[0])).toEqual([
        BASIC_HASH,
        FEE_HASH,
      ]);
      // the fee constraint's payload is Void
      expect(datum.constraints[1][1].toCbor()).toEqual(Core.HexBlob("d87980"));
      builder.settings = undefined;
    });

    it("unindexed token, launch-shaped deployment: fallback substitutes fee for the absent fairness", async () => {
      // Audit-final deployments do not ship fairness_order/route_order — the
      // fee constraint replaced fairness. The global mock resolves every
      // validator, so shadow it with a launch-shaped OWN property (a bun
      // instance spy's mockRestore would clobber the prototype mock).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (builder as any).getValidatorScript = async (name: string) => {
        const hash = {
          [V4_VALIDATORS.order]: ORDER_HASH,
          [V4_VALIDATORS.basicConstraint]: BASIC_HASH,
          [V4_VALIDATORS.strategyConstraint]: STRATEGY_HASH,
          [V4_VALIDATORS.feeConstraint]: FEE_HASH,
        }[name];
        if (!hash) {
          throw new Error(`Could not find a validator that matched the key: ${name}`);
        }
        return { hash, title: name, compiledCode: "" };
      };
      spyOn(
        QueryProviderSundaeSwap.prototype,
        "getProtocolSettings",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValueOnce([] as any);
      builder.settings = undefined;
      try {
        const composed = await builder.deposit({
          ownerAddress: OWNER,
          offered: [TOKEN],
          minReceived: [ADA],
          configToken: "00c0ffee",
        });
        const datum = await datumOf(composed);
        expect(datum.constraints.map((c) => c[0])).toEqual([
          BASIC_HASH,
          FEE_HASH,
        ]);
        expect(datum.constraints[1][1].toCbor()).toEqual(
          Core.HexBlob("d87980"),
        );
      } finally {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        delete (builder as any).getValidatorScript;
        builder.settings = undefined;
      }
    });
  });

  describe("cancel()", () => {
    it("spends the order UTxO with the Cancel redeemer and adds the owner signer", async () => {
      const order = await builder.swapIntent({
        ownerAddress: OWNER,
        offered: TOKEN,
        minReceived: ADA,
        configToken: "aabb",
      });
      const orderDatumCbor = order.datum as string;
      await mockOrderAndRefUtxos(orderDatumCbor);

      const signerSpy = spyOn(DatumBuilderV4, "getSignerKeyFromDatum");

      const composed = await builder.cancel({
        utxo: { hash: ORDER_UTXO_HASH, index: 0 },
      });

      // The returned datum is the spent order's datum, and no deposit is taken.
      expect(composed.datum).toEqual(orderDatumCbor);
      expect(composed.fees.deposit.amount).toEqual(0n);
      expect(composed.fees.scooperFee.amount).toEqual(0n);
      expect(signerSpy).toHaveReturnedTimes(1);
      expect(signerSpy.mock.results[0]?.value).toEqual(
        String(Core.addressFromBech32(OWNER).asBase()!.getStakeCredential().hash),
      );

      signerSpy.mockRestore();
    });
  });

  describe("batch()", () => {
    // A distinct destination for the referral, so counting outputs to it can't
    // be confused with change flowing back to the owner.
    const REFERRAL_DEST =
      "addr1qyh6eumj4qnjcu8grfj5p685h0dcj8erx4hj6dfst9vp03xeju03vcyu4zeemm6v9q38zth2wp6pnuma4pnl7axhj42szaqkjk";

    // These are the only v4 tests that BUILD the tx — everything else stops at
    // the datum — so the wallet must actually be able to fund them: seed
    // generous ADA-only UTxOs at the owner (the emulator's stock fixtures live
    // at a different address), and offer ADA rather than TOKEN, which the
    // fixture wallet does not hold.
    beforeEach(() => {
      getUtxosMock.mockResolvedValue(
        [0, 1].map((i) =>
          Core.TransactionUnspentOutput.fromCore([
            new Core.TransactionInput(
              Core.TransactionId("ab".repeat(32)),
              BigInt(i),
            ).toCore(),
            Core.TransactionOutput.fromCore({
              address: Core.getPaymentAddress(Core.addressFromBech32(OWNER)),
              value: makeValue(100_000_000n).toCore(),
            }).toCore(),
          ]),
        ),
      );
    });

    const depositOrder = (configToken?: string): IBasicV4Args => ({
      type: EV4BasicConstraint.Deposit,
      ownerAddress: OWNER,
      offered: [ADA],
      minReceived: [ADA],
      ...(configToken ? { configToken } : {}),
    });

    it("refuses an empty batch", async () => {
      await expect(builder.batch({ orders: [] })).rejects.toThrow(
        /at least one order/,
      );
    });

    it("locks one order output per order, and the composed datum is the FIRST order's", async () => {
      const composed = await builder.batch({
        orders: [depositOrder("aabb"), depositOrder("ccdd")],
      });

      // The composed shape carries a single datum; it must be order #0's, and
      // each order's own datum still travels inline on its output.
      const datum = await datumOf(
        composed as Awaited<ReturnType<TxBuilderV4["swapIntent"]>>,
      );
      expect(datum.config_token).toEqual("aabb");

      const { builtTx } = await composed.build();
      const orderAddress = await builder.getOrderScriptAddress(OWNER);
      const outputs = [...Array(builtTx.body().outputs().length).keys()].map(
        (i) => builtTx.body().outputs()[i],
      );
      const orderOutputs = outputs.filter(
        (o) => o.address().toBech32() === orderAddress,
      );
      expect(orderOutputs.length).toEqual(2);
      // Both order outputs carry an inline datum — neither order lost its own.
      expect(orderOutputs.every((o) => o.datum() !== undefined)).toBe(true);
    });

    it("reports the SUMS of deposit and scooper fee — a batch of two costs two budgets", async () => {
      const single = await builder.swapIntent({
        ownerAddress: OWNER,
        offered: TOKEN,
        minReceived: ADA,
      });
      const pair = await builder.batch({
        orders: [depositOrder(), depositOrder()],
      });

      expect(pair.fees.scooperFee.amount).toEqual(
        single.fees.scooperFee.amount * 2n,
      );
      expect(pair.fees.deposit.amount).toEqual(single.fees.deposit.amount * 2n);
    });

    it("pays the referral ONCE for the batch, ignoring per-order referral fees", async () => {
      const payment = new Core.Value(2_000_000n);
      const composed = await builder.batch({
        orders: [
          // Per-order referral fields must be ignored — honouring them would
          // pay the referral N times for one signature.
          {
            ...depositOrder(),
            referralFee: { destination: REFERRAL_DEST, payment },
          },
          {
            ...depositOrder(),
            referralFee: { destination: REFERRAL_DEST, payment },
          },
        ],
        referralFee: { destination: REFERRAL_DEST, payment },
      });

      const { builtTx } = await composed.build();
      const outputs = [...Array(builtTx.body().outputs().length).keys()].map(
        (i) => builtTx.body().outputs()[i],
      );
      const referralOutputs = outputs.filter(
        (o) => o.address().toBech32() === REFERRAL_DEST,
      );
      expect(referralOutputs.length).toEqual(1);
      expect(referralOutputs[0].amount().coin()).toEqual(2_000_000n);
    });
  });

  describe("update()", () => {
    it("supports replacing with a basic order", async () => {
      // Any existing order works as the thing being replaced; what is under
      // test is the cancel-and-re-place, not what was there before.
      const old = await builder.swapIntent({
        ownerAddress: OWNER,
        offered: TOKEN,
        minReceived: ADA,
        configToken: "aabb",
      });
      await mockOrderAndRefUtxos(old.datum as string);

      const composed = await builder.update({
        cancelUtxo: { hash: ORDER_UTXO_HASH, index: 0 },
        order: {
          kind: "basic",
          type: EV4BasicConstraint.Deposit,
          ownerAddress: OWNER,
          offered: [TOKEN],
          minReceived: [ADA],
          configToken: "ccdd",
        },
      });

      const datum = await datumOf(composed);
      expect(datum.constraints.map((c) => c[0])).toEqual([
        BASIC_HASH,
        FAIRNESS_HASH,
      ]);
    });
  });

  describe("escapeHatch()", () => {
    const IDENT = "03".repeat(28);
    const { nft: NFT_NAME, lp: LP_NAME } = DatumBuilderV4.cip68Names(IDENT);
    const NFT_UNIT = POOL_MINT_HASH + NFT_NAME;
    const LP_UNIT = POOL_MINT_HASH + LP_NAME;
    const ADA_RESERVE = 14_777_828_549n;
    const TOKEN_RESERVE = 1_470_786_156n;
    const TOTAL_LP = 673_004_446_198n;
    const PREMINTED = 237_444_365_784n;
    const SURPLUS = 15_000_000n;
    // Undeclared, so the pool output must carry it through unchanged.
    const STRAY_UNIT = "ee".repeat(28) + "4a554e4b";

    const poolAddress = Core.addressFromCredentials(
      Core.NetworkId.Mainnet,
      Core.Credential.fromCore({
        hash: Core.Hash28ByteBase16(POOL_HASH),
        type: Core.CredentialType.ScriptHash,
      }),
    );

    const poolDatumInline = () =>
      builder.datumBuilder.buildPoolDatum({
        assets: [
          new AssetAmount(ADA_RESERVE, ADA_METADATA),
          new AssetAmount(TOKEN_RESERVE, TOKEN.metadata),
        ],
        totalLp: TOTAL_LP,
        circulatingLp: TOTAL_LP,
        premintedLp: PREMINTED,
        identifier: IDENT,
        actions: [{ tag: 100n, enabled: true, modules: [CL_HASH] }],
        moduleState: [[CL_HASH, "12".repeat(32)]],
        minSurplus: SURPLUS,
      }).inline;

    const wirePool = () => {
      const poolUtxo = Core.TransactionUnspentOutput.fromCore([
        new Core.TransactionInput(Core.TransactionId("fa".repeat(32)), 0n).toCore(),
        Core.TransactionOutput.fromCore({
          address: Core.PaymentAddress(poolAddress.toBech32()),
          value: makeValue(
            ADA_RESERVE + SURPLUS,
            [TOKEN.metadata.assetId.replace(".", ""), TOKEN_RESERVE],
            [NFT_UNIT, 1n],
            [LP_UNIT, PREMINTED],
            [STRAY_UNIT, 7n],
          ).toCore(),
          datum: Core.PlutusData.fromCbor(
            Core.HexBlob(poolDatumInline()),
          ).toCore(),
        }).toCore(),
      ]);
      const nftSpy = spyOn(
        blazeInstance.provider,
        "getUnspentOutputByNFT",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue(poolUtxo as any);
      getUtxosByOutRefMock.mockImplementation(async (inputs) => [
        Core.TransactionUnspentOutput.fromCore([
          new Core.TransactionInput(
            inputs[0].transactionId(),
            inputs[0].index(),
          ).toCore(),
          Core.TransactionOutput.fromCore({
            address: Core.getPaymentAddress(Core.addressFromBech32(OWNER)),
            value: makeValue(5_000_000n).toCore(),
          }).toCore(),
        ]),
      ]);
      return { poolUtxo, nftSpy };
    };

    const run = async (redeemedLp: bigint) => {
      const { poolUtxo, nftSpy } = wirePool();
      const addInput = spyOn(BlazeTx.prototype, "addInput");
      const addMint = spyOn(BlazeTx.prototype, "addMint");
      const addOutput = spyOn(BlazeTx.prototype, "addOutput");
      try {
        const composed = await builder.escapeHatch({ ident: IDENT, redeemedLp });
        const [input, inputRedeemer] = addInput.mock.calls.at(-1)!;
        const [policy, minted, mintRedeemer] = addMint.mock.calls.at(-1)!;
        const [output] = addOutput.mock.calls.at(-1)!;
        return {
          composed,
          poolUtxo,
          input,
          inputRedeemer: inputRedeemer as Core.PlutusData,
          policy,
          minted,
          mintRedeemer: mintRedeemer as Core.PlutusData,
          output,
        };
      } finally {
        addInput.mockRestore();
        addMint.mockRestore();
        addOutput.mockRestore();
        nftSpy.mockRestore();
      }
    };

    it("redeems the whole circulating LP, emptying the reserves", async () => {
      const r = await run(TOTAL_LP);

      expect(r.input).toBe(r.poolUtxo);
      expect(r.inputRedeemer.toCbor()).toEqual(
        DatumBuilderV4.buildEscapeHatchRedeemer(TOTAL_LP).toCbor(),
      );
      // Constr 0 [redeemed_lp].
      expect(r.inputRedeemer.asConstrPlutusData()!.getAlternative()).toEqual(0n);

      expect(String(r.policy)).toEqual(POOL_MINT_HASH);
      expect([...r.minted.entries()]).toEqual([[LP_NAME, -TOTAL_LP]]);
      // MintLP is Constr 1 [[ident]].
      const mintFields = r.mintRedeemer.asConstrPlutusData()!;
      expect(mintFields.getAlternative()).toEqual(1n);
      expect(
        Buffer.from(
          mintFields.getData().get(0).asList()!.get(0).asBoundedBytes()!,
        ).toString("hex"),
      ).toEqual(IDENT);

      // The continuing output: same address, NFT, preminted LP, surplus and
      // the undeclared token; no reserves.
      expect(r.output.address().toBech32()).toEqual(poolAddress.toBech32());
      const value = r.output.amount();
      expect(value.coin()).toEqual(SURPLUS);
      const ma = value.multiasset()!;
      expect(ma.get(Core.AssetId(NFT_UNIT))).toEqual(1n);
      expect(ma.get(Core.AssetId(LP_UNIT))).toEqual(PREMINTED);
      expect(ma.get(Core.AssetId(STRAY_UNIT))).toEqual(7n);
      expect(ma.has(Core.AssetId(TOKEN.metadata.assetId.replace(".", "")))).toBe(
        false,
      );
      expect(r.output.scriptRef()).toBeUndefined();

      const out = parse(V4Types.PoolDatum, r.output.datum()!.asInlineData()!);
      expect(out.assets.map(([, q]) => q)).toEqual([0n, 0n]);
      expect(out.total_lp).toEqual(0n);
      expect(out.circulating_lp).toEqual(0n);
      expect(out.preminted_lp).toEqual(PREMINTED);
      expect(r.composed.datum).toEqual(r.output.datum()!.asInlineData()!.toCbor());
      expect(r.composed.fees.deposit.amount).toEqual(0n);
    });

    it("copies every datum field but assets, total_lp and circulating_lp byte for byte", async () => {
      const r = await run(TOTAL_LP / 3n);
      const inFields = Core.PlutusData.fromCbor(Core.HexBlob(poolDatumInline()))
        .asConstrPlutusData()!
        .getData();
      const outFields = r.output.datum()!.asInlineData()!.asConstrPlutusData()!.getData();
      expect(outFields.getLength()).toEqual(inFields.getLength());
      for (let i = 3; i < inFields.getLength(); i++) {
        expect(outFields.get(i).toCbor()).toEqual(inFields.get(i).toCbor());
      }
    });

    it("pays each reserve floor(reserve * redeemed / total_lp) on a partial redemption", async () => {
      const redeemed = 100_000_000_001n;
      const r = await run(redeemed);
      const adaPayout = (ADA_RESERVE * redeemed) / TOTAL_LP;
      const tokenPayout = (TOKEN_RESERVE * redeemed) / TOTAL_LP;

      const out = parse(V4Types.PoolDatum, r.output.datum()!.asInlineData()!);
      expect(out.assets.map(([, q]) => q)).toEqual([
        ADA_RESERVE - adaPayout,
        TOKEN_RESERVE - tokenPayout,
      ]);
      expect(out.total_lp).toEqual(TOTAL_LP - redeemed);
      expect(out.circulating_lp).toEqual(TOTAL_LP - redeemed);
      expect(r.output.amount().coin()).toEqual(ADA_RESERVE - adaPayout + SURPLUS);
      expect(
        r.output
          .amount()
          .multiasset()!
          .get(Core.AssetId(TOKEN.metadata.assetId.replace(".", ""))),
      ).toEqual(TOKEN_RESERVE - tokenPayout);
      expect([...r.minted.entries()]).toEqual([[LP_NAME, -redeemed]]);
    });

    it("refuses more LP than circulates, and a non-positive amount", async () => {
      const { nftSpy } = wirePool();
      try {
        await expect(
          builder.escapeHatch({ ident: IDENT, redeemedLp: TOTAL_LP + 1n }),
        ).rejects.toThrow("exceeds the pool's circulating LP");
        await expect(
          builder.escapeHatch({ ident: IDENT, redeemedLp: 0n }),
        ).rejects.toThrow("must be positive");
      } finally {
        nftSpy.mockRestore();
      }
    });
  });

  describe("mintPool()", () => {
    const SEED_TX = "ef".repeat(32);
    const TOKEN_B = new AssetAmount(1_000_000n, {
      assetId: `${"cc".repeat(28)}.744f4b454e42`,
      decimals: 0,
    });

    const dummyUtxo = (txHash: string, index: number) =>
      Core.TransactionUnspentOutput.fromCore([
        new Core.TransactionInput(
          Core.TransactionId(txHash),
          BigInt(index),
        ).toCore(),
        Core.TransactionOutput.fromCore({
          address: Core.getPaymentAddress(Core.addressFromBech32(OWNER)),
          value: makeValue(5_000_000n).toCore(),
        }).toCore(),
      ]);

    const wireMints = () => {
      // Seed UTxO for the pool ident.
      getUtxosMock.mockResolvedValue([dummyUtxo(SEED_TX, 0)]);
      // Every reference-input lookup resolves to a bare UTxO echoing its txid.
      getUtxosByOutRefMock.mockImplementation(async (inputs) => [
        dummyUtxo(String(inputs[0].transactionId()), Number(inputs[0].index())),
      ]);
    };

    it("supports a multi-asset (3-asset) constant-sum pool", async () => {
      wireMints();
      const TOKEN_C = new AssetAmount(1_000_000n, {
        assetId: `${"ee".repeat(28)}.744f4b454e43`,
        decimals: 0,
      });
      const composed = await builder.mintPool({
        assets: [TOKEN, TOKEN_B, TOKEN_C],
        curve: { kind: "constantSum", fee: { num: 1n, den: 1000n } },
        ownerAddress: OWNER,
      });
      const datum = parse(
        V4Types.PoolDatum,
        Core.PlutusData.fromCbor(Core.HexBlob(composed.datum as string)),
      );
      expect(datum.assets.length).toEqual(3);
      // Σ price·reserve with default prices [1,1,1] = 3 * 1e6.
      expect(datum.total_lp).toEqual(3_000_000n);
    });

    it("builds a constant-sum PoolDatum mirroring the settings config", async () => {
      wireMints();
      const composed = await builder.mintPool({
        assets: [TOKEN, TOKEN_B],
        curve: { kind: "constantSum", fee: { num: 1n, den: 1000n } },
        ownerAddress: OWNER,
      });

      const datum = parse(
        V4Types.PoolDatum,
        Core.PlutusData.fromCbor(Core.HexBlob(composed.datum as string)),
      );

      // LP: Σ price·reserve = 1e6 + 1e6 (prices default 1); premint equal.
      expect(datum.total_lp).toEqual(2_000_000n);
      expect(datum.circulating_lp).toEqual(2_000_000n);
      expect(datum.preminted_lp).toEqual(2_000_000n);
      // identifier is 28 bytes (56 hex).
      expect(datum.identifier.length).toEqual(56);
      // actions mirror the settings PoolConfig exactly.
      expect(datum.actions.length).toEqual(1);
      expect(datum.actions[0].tag).toEqual(3n);
      expect(datum.actions[0].modules).toEqual([
        CS_HASH,
        FEESPLIT_HASH,
        FAIRNESS_MOD_HASH,
      ]);
      // module_state: cs + fee-split committed, fairness = "80".
      expect(datum.module_state.map((m) => m[0])).toEqual([
        CS_HASH,
        FEESPLIT_HASH,
        FAIRNESS_MOD_HASH,
      ]);
      expect(datum.module_state[2][1]).toEqual("80");
      expect(datum.module_state[0][1].length).toEqual(64); // blake2b-256 hex
    });

    it("builds a concentrated-liquidity pool: reserves from the ladder at the launch price, total_lp its counter", async () => {
      wireMints();
      const ladder = ConcentratedLiquidityPool.uniformLadder(
        8,
        { num: 95n, den: 100n },
        { num: 105n, den: 100n },
        { num: 3n, den: 1000n },
      );
      const composed = await builder.mintPool({
        assets: [TOKEN, TOKEN_B],
        curve: {
          kind: "concentratedLiquidity",
          ladder,
          launchSqrtPrice: { num: 1n, den: 1n },
          counter: 1_000_000_000n,
        },
        ownerAddress: OWNER,
      });
      const datum = parse(
        V4Types.PoolDatum,
        Core.PlutusData.fromCbor(Core.HexBlob(composed.datum as string)),
      );
      // The reserves are what the ladder holds at the launch price, and the
      // pool witnesses them at its own counter.
      const [a, b] = datum.assets.map((x) => x[1]);
      const w = ConcentratedLiquidityPool.findWitness(ladder, a, b)!;
      expect(w).not.toBeNull();
      expect(datum.total_lp).toEqual(w.x);
      expect(datum.circulating_lp).toEqual(w.x);
      expect(datum.preminted_lp).toEqual(w.x);
      // The plain concentrated-liquidity PoolConfig, not the oracle one.
      expect(datum.actions[0].modules).toEqual([
        CL_HASH,
        FEESPLIT_HASH,
        FAIRNESS_MOD_HASH,
      ]);
      // module_state commits to the ladder config, index included.
      const config = builder.datumBuilder.buildConcentratedLiquidityConfigDatum(ladder);
      expect(datum.module_state[0]).toEqual([CL_HASH, config.hash]);
    });

    it("builds a concentrated-liquidity pool against the oracle PoolConfig when asked", async () => {
      wireMints();
      const ladder = ConcentratedLiquidityPool.uniformLadder(
        4,
        { num: 95n, den: 100n },
        { num: 105n, den: 100n },
        { num: 3n, den: 1000n },
      );
      const composed = await builder.mintPool({
        assets: [TOKEN, TOKEN_B],
        curve: {
          kind: "concentratedLiquidity",
          ladder,
          launchSqrtPrice: { num: 1n, den: 1n },
          oracle: true,
        },
        ownerAddress: OWNER,
      });
      const datum = parse(
        V4Types.PoolDatum,
        Core.PlutusData.fromCbor(Core.HexBlob(composed.datum as string)),
      );
      expect(datum.actions[0].modules).toEqual([
        CL_HASH,
        FEESPLIT_HASH,
        FAIRNESS_MOD_HASH,
        ORACLE_HASH,
      ]);
      // The oracle's slot starts as the config-less sentinel; its first
      // spend writes the accumulators.
      expect(datum.module_state[3]).toEqual([ORACLE_HASH, "80"]);
    });

    // sundae-v4 #229 (SV4-007): Create requires
    // total_lp >= min_counter_per_weight * weight_total, with
    // min_counter_per_weight = 1000.
    const datumOf = (composed: { datum?: unknown }) =>
      parse(
        V4Types.PoolDatum,
        Core.PlutusData.fromCbor(Core.HexBlob(composed.datum as string)),
      );
    const scaledLadder = (
      ladder: ConcentratedLiquidityPool.TLadder,
      scale: bigint,
    ): ConcentratedLiquidityPool.TLadder => ({
      ...ladder,
      bands: ladder.bands.map((b) => ({ ...b, weight: b.weight * scale })),
      weightTotal: ladder.weightTotal * scale,
    });

    it("falls back to the module title an older protocol row uses", async () => {
      wireMints();
      const lookup = builder.getValidatorScript.bind(builder);
      const asked: string[] = [];
      builder.getValidatorScript = (async (name: string) => {
        asked.push(name);
        if (name === V4_VALIDATORS.concentratedLiquidity) {
          throw new Error(
            `Could not find a validator that matched the key: ${name}`,
          );
        }
        if (name === "banded_concentrated_liquidity.withdraw") {
          return { hash: CL_HASH, title: name, compiledCode: "" };
        }
        return lookup(name);
      }) as typeof builder.getValidatorScript;
      const composed = await builder.mintPool({
        assets: [TOKEN, TOKEN_B],
        curve: {
          kind: "concentratedLiquidity",
          ladder: ConcentratedLiquidityPool.uniformLadder(
            4,
            { num: 95n, den: 100n },
            { num: 105n, den: 100n },
            { num: 3n, den: 1000n },
          ),
          launchSqrtPrice: { num: 1n, den: 1n },
        },
        ownerAddress: OWNER,
      });
      expect(asked).toContain("banded_concentrated_liquidity.withdraw");
      expect(datumOf(composed).actions[0].modules[0]).toEqual(CL_HASH);
    });

    it("refuses a concentrated-liquidity counter below 1000 × weight_total", async () => {
      const ladder = ConcentratedLiquidityPool.uniformLadder(
        8,
        { num: 95n, den: 100n },
        { num: 105n, den: 100n },
        { num: 3n, den: 1000n },
      );
      await expect(
        builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          curve: {
            kind: "concentratedLiquidity",
            ladder,
            launchSqrtPrice: { num: 1n, den: 1n },
            counter: 7_999n,
          },
          ownerAddress: OWNER,
        }),
      ).rejects.toThrow(/at least 8000 \(1000 × weight_total 8\)/);
    });

    it("defaults the concentrated-liquidity counter to at least 1000 × weight_total", async () => {
      wireMints();
      // weight_total 8e6: the minimum counter 8e9 is above the 1e9 default.
      const ladder = scaledLadder(
        ConcentratedLiquidityPool.uniformLadder(
          8,
          { num: 95n, den: 100n },
          { num: 105n, den: 100n },
          { num: 3n, den: 1000n },
        ),
        1_000_000n,
      );
      const datum = datumOf(
        await builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          curve: {
            kind: "concentratedLiquidity",
            ladder,
            launchSqrtPrice: { num: 1n, den: 1n },
          },
          ownerAddress: OWNER,
        }),
      );
      expect(datum.total_lp >= 8_000_000_000n).toBe(true);
      const [a, b] = datum.assets.map((x) => x[1]);
      expect(
        ConcentratedLiquidityPool.findWitness(ladder, a, b)!.x,
      ).toEqual(datum.total_lp);
    });

    it("raises a counter whose derived witness falls below 1000 × weight_total", async () => {
      wireMints();
      // At counter 186000 = 1000 × 186 and this launch price, the floored
      // reserves witness X = 185999, one below the minimum.
      const ladder = ConcentratedLiquidityPool.shapedLadder(
        8,
        { num: 95n, den: 100n },
        { num: 105n, den: 100n },
        { num: 3n, den: 1000n },
        { shape: "concentrated" },
      );
      expect(ladder.weightTotal).toEqual(186n);
      const datum = datumOf(
        await builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          curve: {
            kind: "concentratedLiquidity",
            ladder,
            launchSqrtPrice: { num: 1043n, den: 1000n },
            counter: 186_000n,
          },
          ownerAddress: OWNER,
        }),
      );
      expect(datum.total_lp >= 186_000n).toBe(true);
      const [a, b] = datum.assets.map((x) => x[1]);
      expect(
        ConcentratedLiquidityPool.findWitness(ladder, a, b)!.x,
      ).toEqual(datum.total_lp);
    });

    // sundae-v4 #227 (SV4-005): at Create the pool output may hold only
    // lovelace, the declared reserve assets and tokens under the pool
    // policy.
    it.each([
      ["a concentrated-liquidity pool", "concentratedLiquidity"],
      ["a constant-sum pool", "constantSum"],
    ])(
      "puts no undeclared token in the pool output of %s",
      async (_name, kind) => {
        wireMints();
        const composed = await builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          curve:
            kind === "concentratedLiquidity"
              ? {
                  kind: "concentratedLiquidity",
                  ladder: ConcentratedLiquidityPool.uniformLadder(
                    4,
                    { num: 95n, den: 100n },
                    { num: 105n, den: 100n },
                    { num: 3n, den: 1000n },
                  ),
                  launchSqrtPrice: { num: 1n, den: 1n },
                }
              : { kind: "constantSum", fee: { num: 1n, den: 1000n } },
          ownerAddress: OWNER,
        });
        const datum = datumOf(composed);
        const declared = new Set(
          datum.assets.map(([c]) => c.policy + c.name),
        );
        // The blaze builder keeps its body private; read it to see the
        // pool output before balancing.
        const body = (
          composed.tx as unknown as { body: Core.TransactionBody }
        ).body;
        // The pool output is the one that carries the pool datum; the
        // reference output carries a Void datum.
        const poolOutputs = body
          .outputs()
          .filter(
            (o) => o.datum()?.asInlineData()?.toCbor() === composed.datum,
          );
        expect(poolOutputs.length).toEqual(1);
        const units = [
          ...(poolOutputs[0]!.amount().multiasset()?.keys() ?? []),
        ].map(String);
        expect(units.length).toBeGreaterThan(0);
        for (const unit of units) {
          expect(
            unit.startsWith(POOL_MINT_HASH) || declared.has(unit),
          ).toBe(true);
        }
        for (const d of declared) expect(units).toContain(d);
      },
    );

    describe("pool stake credential and reference token", () => {
      const ladder = () =>
        ConcentratedLiquidityPool.uniformLadder(
          4,
          { num: 95n, den: 100n },
          { num: 105n, den: 100n },
          { num: 3n, den: 1000n },
        );
      const clArgs = {
        assets: [TOKEN, TOKEN_B],
        curve: {
          kind: "concentratedLiquidity" as const,
          ladder: ladder(),
          launchSqrtPrice: { num: 1n, den: 1n },
        },
        ownerAddress: OWNER,
      };
      // The v3 pools' stake address on mainnet: a script credential.
      const STAKE =
        "stake179penqfa4kgmk799avtuyml4ppftcawnlfakaxhgwgevesggrke2g";
      const STAKE_HASH =
        "4399813dad91bb78a5eb17c26ff50852bc75d3fa7b6e9ae87232ccc1";
      const REF =
        "addr1q9nh34ra6rm5wc8nsjseekknvxy6dv0neyqu7n5z7ayr6wcp8plfds3j3vct3gwp287u4wk4jtr4632d2gmdm96gp4jqe0354u";
      const outputsOf = (composed: { tx: unknown }) =>
        (
          composed.tx as unknown as { body: Core.TransactionBody }
        ).body.outputs();
      const poolOutputOf = (composed: { tx: unknown; datum?: unknown }) =>
        outputsOf(composed).find(
          (o) => o.datum()?.asInlineData()?.toCbor() === composed.datum,
        )!;
      const refOutputOf = (composed: { tx: unknown }) =>
        outputsOf(composed).find((o) =>
          [...(o.amount().multiasset()?.keys() ?? [])].some((unit) =>
            String(unit).startsWith(POOL_MINT_HASH + "000643b0"),
          ),
        )!;

      it("gives the pool address the stake credential it is asked for", async () => {
        wireMints();
        const composed = await builder.mintPool({
          ...clArgs,
          poolStakeAddress: STAKE,
        });
        const stake = poolOutputOf(composed)
          .address()
          .getProps().delegationPart;
        expect(stake?.type).toEqual(Core.CredentialType.ScriptHash);
        expect(stake?.hash).toEqual(STAKE_HASH);
      });

      it("leaves the pool address without a stake credential when none is asked for", async () => {
        wireMints();
        const composed = await builder.mintPool(clArgs);
        expect(
          poolOutputOf(composed).address().getProps().delegationPart,
        ).toBeUndefined();
      });

      it("sends the reference token to the creator by default, never to the pool", async () => {
        wireMints();
        const composed = await builder.mintPool(clArgs);
        const ref = refOutputOf(composed);
        expect(ref.address().toBech32()).toEqual(OWNER);
        expect(ref.address().toBech32()).not.toEqual(
          poolOutputOf(composed).address().toBech32(),
        );
      });

      it("sends the reference token to the address it is asked for", async () => {
        wireMints();
        const composed = await builder.mintPool({
          ...clArgs,
          referenceTokenAddress: REF,
        });
        expect(refOutputOf(composed).address().toBech32()).toEqual(REF);
      });

      it("refuses a stake address that is not one, or is on another network", async () => {
        wireMints();
        await expect(
          builder.mintPool({ ...clArgs, poolStakeAddress: OWNER }),
        ).rejects.toThrow("is not a stake address");
        await expect(
          builder.mintPool({
            ...clArgs,
            poolStakeAddress:
              "stake_test17rphkx6acpnf78fuvxn0mkew3l0fd058hzquvz7w36x4gtcljw6kf",
          }),
        ).rejects.toThrow("on another network");
      });

      it("gives the reference output an inline Void datum", async () => {
        wireMints();
        const ref = refOutputOf(
          await builder.mintPool({ ...clArgs, referenceTokenAddress: REF }),
        );
        expect(ref.datum()?.asInlineData()?.toCbor()).toEqual("d87980");
      });

      it("refuses a stake address for the reference token", async () => {
        wireMints();
        await expect(
          builder.mintPool({ ...clArgs, referenceTokenAddress: STAKE }),
        ).rejects.toThrow("is a stake address");
      });

      it("refuses a pool address for the reference token", async () => {
        wireMints();
        const pool = poolOutputOf(await builder.mintPool(clArgs))
          .address()
          .toBech32();
        wireMints();
        await expect(
          builder.mintPool({ ...clArgs, referenceTokenAddress: pool }),
        ).rejects.toThrow("is a pool address");
      });
    });

    describe("a concentrated-liquidity launch price outside the ladder", () => {
      const ladder = ConcentratedLiquidityPool.uniformLadder(
        4,
        { num: 95n, den: 100n },
        { num: 105n, den: 100n },
        { num: 3n, den: 1000n },
      );
      const created = async (launchSqrtPrice: { num: bigint; den: bigint }) => {
        wireMints();
        const composed = await builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          curve: { kind: "concentratedLiquidity", ladder, launchSqrtPrice },
          ownerAddress: OWNER,
        });
        const datum = parse(
          V4Types.PoolDatum,
          Core.PlutusData.fromCbor(Core.HexBlob(composed.datum as string)),
        );
        const [a, b] = datum.assets.map((x) => x[1]);
        return { a: a!, b: b!, totalLp: datum.total_lp };
      };
      // The chain's Create check: the reserves pass the band proof at the
      // pool's counter in the band the witness names.
      const proven = (a: bigint, b: bigint, totalLp: bigint) => {
        const w = ConcentratedLiquidityPool.findWitness(ladder, a, b)!;
        expect(w).not.toBeNull();
        expect(w.x).toEqual(totalLp);
        expect(
          ConcentratedLiquidityPool.bandProof(
            ConcentratedLiquidityPool.indexLadder(ladder),
            a,
            b,
            w.x,
            w.k,
          ),
        ).toBe(true);
        return w;
      };

      it("starts the pool at the top edge, all in asset B, when the price is over the ladder", async () => {
        const { a, b, totalLp } = await created({ num: 2n, den: 1n });
        expect(a).toEqual(0n);
        expect(b > 0n).toBe(true);
        expect(proven(a, b, totalLp).k).toEqual(ladder.bands.length - 1);
      });

      it("starts the pool at the top edge when the price is exactly the top edge", async () => {
        const top = await created(ladder.closing);
        const over = await created({ num: 2n, den: 1n });
        expect(top).toEqual(over);
      });

      it("refuses a launch sqrt-price that is not a positive fraction", async () => {
        for (const launchSqrtPrice of [
          { num: 1n, den: 0n },
          { num: 0n, den: 0n },
          { num: 0n, den: 1n },
          { num: -1n, den: 1n },
          { num: 1n, den: -1n },
        ]) {
          await expect(created(launchSqrtPrice)).rejects.toThrow(
            "must be a positive fraction",
          );
        }
      });

      it("starts a pool whose top band is constant-sum at the top edge with no asset A", async () => {
        // A floored interpolation inside a constant-sum band left about
        // 3,200,000 of A here.
        const csLadder = ConcentratedLiquidityPool.uniformLadder(
          2,
          { num: 1n, den: 3000n },
          { num: 1n, den: 2000n },
          { num: 3n, den: 1000n },
          [1, 1],
        );
        wireMints();
        const composed = await builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          curve: {
            kind: "concentratedLiquidity",
            ladder: csLadder,
            launchSqrtPrice: { num: 1n, den: 1n },
          },
          ownerAddress: OWNER,
        });
        const datum = parse(
          V4Types.PoolDatum,
          Core.PlutusData.fromCbor(Core.HexBlob(composed.datum as string)),
        );
        const [a, b] = datum.assets.map((x) => x[1]);
        expect(a).toEqual(0n);
        expect(b! > 0n).toBe(true);
        const w = ConcentratedLiquidityPool.findWitness(csLadder, a!, b!)!;
        expect(w.k).toEqual(1);
        expect(w.x).toEqual(datum.total_lp);
        expect(
          ConcentratedLiquidityPool.bandProof(
            ConcentratedLiquidityPool.indexLadder(csLadder),
            a!,
            b!,
            w.x,
            w.k,
          ),
        ).toBe(true);
      });

      it("starts the pool at the bottom edge, all in asset A, when the price is under the ladder", async () => {
        const { a, b, totalLp } = await created({ num: 1n, den: 2n });
        expect(b).toEqual(0n);
        expect(a > 0n).toBe(true);
        expect(proven(a, b, totalLp).k).toEqual(0);
      });
    });

    it("rejects a non-constant-sum curve", async () => {
      await expect(
        builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          // @ts-expect-error — constantProduct is not wired
          curve: { kind: "constantProduct", fee: { num: 1n, den: 1000n } },
          ownerAddress: OWNER,
        }),
      ).rejects.toThrow(/unsupported curve "constantProduct"/);
    });

    it("rejects duplicate pool assets", async () => {
      await expect(
        builder.mintPool({
          assets: [TOKEN, TOKEN],
          curve: { kind: "constantSum", fee: { num: 1n, den: 1000n } },
          ownerAddress: OWNER,
        }),
      ).rejects.toThrow(/must be distinct/);
    });

    it("rejects a malformed fee (zero denominator)", async () => {
      await expect(
        builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          curve: { kind: "constantSum", fee: { num: 1n, den: 0n } },
          ownerAddress: OWNER,
        }),
      ).rejects.toThrow(/fee must be a non-negative fraction/);
    });

    it("errors when the settings PoolConfig references an unknown module", async () => {
      const GOV_HASH = "bb".repeat(28);
      const configWithGov = serialize(V4Types.PoolConfig, {
        pool_validator: POOL_HASH,
        actions: [
          { tag: 3n, enabled: true, modules: [CS_HASH, FEESPLIT_HASH, FAIRNESS_MOD_HASH] },
          { tag: 1n, enabled: true, modules: [GOV_HASH] },
        ],
        module_params: [],
        mint_permission: Core.PlutusData.newConstrPlutusData(
          new Core.ConstrPlutusData(1n, new Core.PlutusList()),
        ),
        min_surplus: 5_000_000n,
        extension: Core.PlutusData.newConstrPlutusData(
          new Core.ConstrPlutusData(0n, new Core.PlutusList()),
        ),
      }).toCbor();

      spyOn(
        QueryProviderSundaeSwap.prototype,
        "getProtocolSettings",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValueOnce([
        { label: "pool", txIn: { hash: "dd".repeat(32), index: 0 }, datum: configWithGov, values: { moduleConfigs: POOL_MODULE_CONFIGS } },
      ] as any);
      wireMints();

      await expect(
        builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          curve: { kind: "constantSum", fee: { num: 1n, den: 1000n } },
          ownerAddress: OWNER,
        }),
      ).rejects.toThrow(new RegExp(GOV_HASH));
    });

    it("publishes the referral fee's label under metadata key 674", async () => {
      wireMints();
      const label = await labelAttachedBy(() =>
        builder.mintPool({
          assets: [TOKEN, TOKEN_B],
          curve: { kind: "constantSum", fee: { num: 1n, den: 1000n } },
          ownerAddress: OWNER,
          referralFee: referralWithLabel,
        }),
      );
      expect(label).toEqual(REFERRAL_LABEL);
    });
  });

  describe("referral label", () => {
    it("an order publishes the referral fee's label under metadata key 674", async () => {
      const label = await labelAttachedBy(() =>
        builder.swapIntent({
          ownerAddress: OWNER,
          offered: TOKEN,
          minReceived: ADA,
          referralFee: referralWithLabel,
        }),
      );
      expect(label).toEqual(REFERRAL_LABEL);
    });

    it("a batch publishes the batch referral fee's label", async () => {
      const label = await labelAttachedBy(() =>
        builder.batch({
          orders: [
            {
              type: EV4BasicConstraint.Deposit,
              ownerAddress: OWNER,
              offered: [TOKEN],
              minReceived: [ADA],
            },
          ],
          referralFee: referralWithLabel,
        }),
      );
      expect(label).toEqual(REFERRAL_LABEL);
    });

    it("a cancel publishes the referral fee's label", async () => {
      const order = await builder.swapIntent({
        ownerAddress: OWNER,
        offered: TOKEN,
        minReceived: ADA,
        configToken: "aabb",
      });
      await mockOrderAndRefUtxos(order.datum as string);
      const label = await labelAttachedBy(() =>
        builder.cancel({
          utxo: { hash: ORDER_UTXO_HASH, index: 0 },
          referralFee: referralWithLabel,
        }),
      );
      expect(label).toEqual(REFERRAL_LABEL);
    });

    it("a referral fee without a label attaches no metadata", async () => {
      const label = await labelAttachedBy(() =>
        builder.swapIntent({
          ownerAddress: OWNER,
          offered: TOKEN,
          minReceived: ADA,
          referralFee: { ...referralWithLabel, feeLabel: undefined },
        }),
      );
      expect(label).toBeUndefined();
    });
  });
});
