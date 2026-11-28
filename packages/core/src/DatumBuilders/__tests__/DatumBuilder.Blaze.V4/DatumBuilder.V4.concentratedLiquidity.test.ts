import { parse } from "@blaze-cardano/data";
import { Core } from "@blaze-cardano/sdk";
import { describe, expect, it } from "bun:test";
import { ConcentratedLiquidityPool } from "@sundaeswap/math";

import { V4Types } from "../../ContractTypes/index.js";
import { DatumBuilderV4 } from "../../DatumBuilder.V4.class.js";

/**
 * The concentrated-liquidity module's Create redeemer of preview pool
 * 489dbf42… (tx a9a96959…, 2026-11-27): an 8-band ladder from 0.95 to 1.05,
 * launched in band 3. It is the first pool created under the audited module
 * (sundae-v4 115f19d), whose config has five fields: the fifth, `ext`, is
 * Void. The chain accepted it, so its index and its shape are the ones the
 * chain pins. A redeemer of the four-field form does not decode on chain.
 */
const PREVIEW_CREATE_HEX = "d8799fd8799f9fd8799fd8799f1314ff0100d8799f031903e8ffd8799f031903e8ffffd8799fd8799f184d1850ff0100d8799f031903e8ffd8799f031903e8ffffd8799fd8799f18271828ff0100d8799f031903e8ffd8799f031903e8ffffd8799fd8799f184f1850ff0100d8799f031903e8ffd8799f031903e8ffffd8799fd8799f0101ff0100d8799f031903e8ffd8799f031903e8ffffd8799fd8799f18511850ff0100d8799f031903e8ffd8799f031903e8ffffd8799fd8799f18291828ff0100d8799f031903e8ffd8799f031903e8ffffd8799fd8799f18531850ff0100d8799f031903e8ffd8799f031903e8ffffff9f9f1b02c5439a0b150e6c00ff9f1b025825825825825b1b0066666666666667ff9f1b01edca9bda5930ed1b00ccccccccccccceff9f1b01861861861861881b0133333333333335ff9f1b0120f59d92bcba061b019999999999999cff9f1b00be4a55093799b91b0200000000000003ff9f1b005dffb4cd08f5931b026666666666666aff9f001b02ccccccccccccd1ffffd8799f1514ff08d87980ff0003ff";

describe("DatumBuilderV4 concentrated liquidity", () => {
  const builder = new DatumBuilderV4("preview");

  it("reproduces a chain-accepted Create redeemer from its ladder, index included", () => {
    const parsed = parse(
      V4Types.ConcentratedLiquidityCreate,
      Core.PlutusData.fromCbor(Core.HexBlob(PREVIEW_CREATE_HEX)),
    );
    expect(parsed.initial_band).toEqual(3n);
    expect(parsed.pool_output_index).toEqual(0n);
    expect(parsed.initial_state.bands.length).toEqual(8);
    expect(parsed.initial_state.index.length).toEqual(8);
    // The fifth field is Void: Constr 0 [].
    expect(parsed.initial_state.ext.toCbor()).toEqual("d87980");

    const ladder: ConcentratedLiquidityPool.TLadder = {
      bands: parsed.initial_state.bands.map((b) => ({
        start: { num: b.start.num, den: b.start.den },
        weight: b.weight,
        curve: b.curve === 1n ? 1 : 0,
        feeBuy: { num: b.fee_buy.num, den: b.fee_buy.den },
        feeSell: { num: b.fee_sell.num, den: b.fee_sell.den },
      })),
      closing: {
        num: parsed.initial_state.closing.num,
        den: parsed.initial_state.closing.den,
      },
      weightTotal: parsed.initial_state.weight_total,
    };
    expect(ladder.bands[0]!.start.num).toEqual(19n);

    // The index is derived, never copied: the rebuilt redeemer must be the
    // chain's bytes, so a wrong coefficient would show as a different hash.
    const rebuilt = builder.buildConcentratedLiquidityCreateRedeemer({
      ladder,
      poolOutputIndex: 0n,
      initialBand: 3n,
    });
    expect(rebuilt.inline).toEqual(PREVIEW_CREATE_HEX);

    // And the config datum alone hashes to what the pool's module_state pins.
    const config = builder.buildConcentratedLiquidityConfigDatum(ladder);
    expect(config.hash).toEqual(
      DatumBuilderV4.hashModuleConfig(config.inline),
    );
  });

  it("refuses a ladder whose weight total is not the sum of its weights", () => {
    const ladder = ConcentratedLiquidityPool.uniformLadder(
      4,
      { num: 1n, den: 2n },
      { num: 2n, den: 1n },
      { num: 3n, den: 1000n },
    );
    expect(() =>
      builder.buildConcentratedLiquidityConfigDatum({ ...ladder, weightTotal: 5n }),
    ).toThrow(/weightTotal/);
  });
});
