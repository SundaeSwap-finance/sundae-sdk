import { hardCodedProtocolParams } from "@blaze-cardano/core";
import { Emulator } from "@blaze-cardano/emulator";
import { TxBuilder as BlazeTx, Core, makeValue } from "@blaze-cardano/sdk";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import {
  POOL_IDENT,
  POOL_MINT_HASH,
  POOL_MINT_REF_TX,
  POOL_MINT_REF_TX_HASH,
  POOL_SPEND_HASH,
  POOL_SPEND_REF_TX,
  POOL_SPEND_REF_TX_HASH,
  POOL_TX,
} from "../__data__/mockData.V4.escapeHatch.js";
import { TxBuilderV4, V4_VALIDATORS } from "../TxBuilder.V4.class.js";

/**
 * Runs `escapeHatch` against the real mainnet `pool.spend` and `pool.mint`
 * scripts and the live ADA/USDCx concentrated-liquidity pool, in the Blaze
 * emulator, which evaluates every script. The pool's whole circulating LP
 * has one holder; a scooped withdraw of it is refused, because the ladder has
 * no witness for empty reserves.
 */

const CIRCULATING_LP = 673_004_446_198n;
const PREMINTED_LP = 237_444_365_784n;
const ADA_RESERVE = 14_777_828_549n;
const USDCX_RESERVE = 1_470_786_156n;
const SURPLUS = 15_000_000n;
const USDCX = "1f3aec8bfe7ea4fe14c5f121e2a92e301afe414147860d557cac7e345553444378";
const LP_UNIT = `${POOL_MINT_HASH}0014df10${POOL_IDENT}`;
const NFT_UNIT = `${POOL_MINT_HASH}000de140${POOL_IDENT}`;

/** Output 0 of a fixture transaction, as a UTxO at its real reference. */
const outputZero = (txCbor: string, networkId: number) => {
  const tx = Core.Transaction.fromCbor(Core.TxCBOR(txCbor));
  const output = tx.body().outputs()[0];
  // The emulator is a testnet. A Plutus `Address` carries no network id, so
  // the validators see the same address either way.
  const props = output.address().getProps();
  const address = new Core.Address({ ...props, networkId });
  const moved = new Core.TransactionOutput(address, output.amount());
  const datum = output.datum();
  if (datum) moved.setDatum(datum);
  const scriptRef = output.scriptRef();
  if (scriptRef) moved.setScriptRef(scriptRef);
  return new Core.TransactionUnspentOutput(
    new Core.TransactionInput(tx.getId(), 0n),
    moved,
  );
};

describe("TxBuilderV4.escapeHatch() on the mainnet pool scripts", () => {
  let emulator: Emulator;
  let owner: Core.Address;

  beforeEach(async () => {
    emulator = new Emulator([], { params: hardCodedProtocolParams });
    owner = await emulator.register("Owner", makeValue(50_000_000n));
    const networkId = owner.getNetworkId();
    for (const tx of [POOL_TX, POOL_SPEND_REF_TX, POOL_MINT_REF_TX]) {
      emulator.addUtxo(outputZero(tx, networkId));
    }
    // The owner's LP, as it sits in the wallet after cancelling the order.
    emulator.addUtxo(
      new Core.TransactionUnspentOutput(
        new Core.TransactionInput(Core.TransactionId("5a".repeat(32)), 0n),
        new Core.TransactionOutput(
          owner,
          makeValue(3_000_000n, [LP_UNIT, CIRCULATING_LP]),
        ),
      ),
    );
  });

  const newBuilder = (blaze: ConstructorParameters<typeof TxBuilderV4>[0]) => {
    // The emulator is a testnet; the builder refuses an unnamed network.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (blaze.provider as any).networkName = "cardano-preview";
    const builder = new TxBuilderV4(blaze);
    builder.protocolParams = {
      blueprint: {
        validators: [
          { title: V4_VALIDATORS.pool, hash: POOL_SPEND_HASH, compiledCode: "" },
          { title: V4_VALIDATORS.poolMint, hash: POOL_MINT_HASH, compiledCode: "" },
        ],
      },
      references: [
        { key: V4_VALIDATORS.pool, txIn: { hash: POOL_SPEND_REF_TX_HASH, index: 0 } },
        { key: V4_VALIDATORS.poolMint, txIn: { hash: POOL_MINT_REF_TX_HASH, index: 0 } },
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
    return builder;
  };

  let addOutputSpy: ReturnType<typeof spyOn> | undefined;
  afterEach(() => {
    addOutputSpy?.mockRestore();
    addOutputSpy = undefined;
  });

  it("redeems the whole circulating LP and empties the reserves", async () => {
    await emulator.as("Owner", async (blaze) => {
      const composed = await newBuilder(blaze).escapeHatch({
        ident: POOL_IDENT,
        redeemedLp: CIRCULATING_LP,
      });
      await emulator.expectValidTransaction(blaze, composed.tx);
    });

    const utxos = emulator.utxos();
    const pools = utxos.filter(
      (u) => u.output().amount().multiasset()?.get(Core.AssetId(NFT_UNIT)) === 1n,
    );
    expect(pools.length).toEqual(1);
    const poolValue = pools[0].output().amount();
    expect(poolValue.coin()).toEqual(SURPLUS);
    expect(poolValue.multiasset()?.get(Core.AssetId(LP_UNIT))).toEqual(PREMINTED_LP);
    expect(poolValue.multiasset()?.has(Core.AssetId(USDCX))).toBe(false);

    let lovelace = 0n;
    let usdcx = 0n;
    let lp = 0n;
    const ownerUtxos = utxos.filter(
      (u) => u.output().address().toBech32() === owner.toBech32(),
    );
    for (const utxo of ownerUtxos) {
      lovelace += utxo.output().amount().coin();
      usdcx += utxo.output().amount().multiasset()?.get(Core.AssetId(USDCX)) ?? 0n;
      lp += utxo.output().amount().multiasset()?.get(Core.AssetId(LP_UNIT)) ?? 0n;
    }
    expect(usdcx).toEqual(USDCX_RESERVE);
    expect(lp).toEqual(0n);
    // The whole ADA reserve, less the network fee and collateral-free change.
    expect(lovelace).toBeGreaterThan(53_000_000n + ADA_RESERVE - 3_000_000n);
    expect(lovelace).toBeLessThan(53_000_000n + ADA_RESERVE);
  });

  it("is rejected by the pool script when the pool output keeps 1 ADA less surplus", async () => {
    const original = BlazeTx.prototype.addOutput;
    addOutputSpy = spyOn(BlazeTx.prototype, "addOutput").mockImplementation(
      function (this: BlazeTx, output: Core.TransactionOutput) {
        if (output.datum()?.asInlineData()) {
          const value = output.amount();
          value.setCoin(value.coin() - 1_000_000n);
          const stolen = new Core.TransactionOutput(output.address(), value);
          stolen.setDatum(output.datum()!);
          return original.call(this, stolen);
        }
        return original.call(this, output);
      },
    );

    await emulator.as("Owner", async (blaze) => {
      const composed = await newBuilder(blaze).escapeHatch({
        ident: POOL_IDENT,
        redeemedLp: CIRCULATING_LP,
      });
      // Spend[0] is the pool input: the pool spend validator refuses it.
      await emulator.expectScriptFailure(
        composed.tx,
        /failed script execution[\s\S]*Spend\[0\]/,
      );
    });
  });
});
