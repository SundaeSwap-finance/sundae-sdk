import { Core } from "@blaze-cardano/sdk";
import { describe, expect, it } from "bun:test";

import { BlazeHelper } from "../BlazeHelper.class.js";

const TOKEN_A = Core.AssetId(`${"aa".repeat(28)}01`);
const TOKEN_B = Core.AssetId(`${"aa".repeat(28)}02`);

describe("BlazeHelper.mergeValues", () => {
  it("sums tokens across every token-bearing value, skipping undefined", () => {
    const merged = BlazeHelper.mergeValues(
      new Core.Value(1n, new Map([[TOKEN_A, 5n]])),
      undefined,
      new Core.Value(2n, new Map([[TOKEN_A, 7n], [TOKEN_B, 3n]])),
      new Core.Value(4n),
    );

    expect(merged.coin()).toEqual(7n);
    expect(merged.multiasset()).toEqual(
      new Map([
        [TOKEN_A, 12n],
        [TOKEN_B, 3n],
      ]),
    );
  });

  it("returns an ADA-only value when no input carries tokens", () => {
    const merged = BlazeHelper.mergeValues(new Core.Value(1n), undefined);
    expect(merged.coin()).toEqual(1n);
    expect(merged.multiasset()).toBeUndefined();
  });
});

describe("BlazeHelper.getStakeCredential", () => {
  it("returns the script credential of a mainnet stake address", () => {
    const credential = BlazeHelper.getStakeCredential(
      "stake179penqfa4kgmk799avtuyml4ppftcawnlfakaxhgwgevesggrke2g",
      1,
    );
    expect(credential.toCore().type).toEqual(Core.CredentialType.ScriptHash);
    expect(credential.toCore().hash).toEqual(
      "4399813dad91bb78a5eb17c26ff50852bc75d3fa7b6e9ae87232ccc1",
    );
  });

  it("refuses a stake address on another network", () => {
    expect(() =>
      BlazeHelper.getStakeCredential(
        "stake179penqfa4kgmk799avtuyml4ppftcawnlfakaxhgwgevesggrke2g",
        0,
      ),
    ).toThrow("on another network");
  });

  it("refuses an address that is not a stake address", () => {
    expect(() =>
      BlazeHelper.getStakeCredential(
        "addr1q9nh34ra6rm5wc8nsjseekknvxy6dv0neyqu7n5z7ayr6wcp8plfds3j3vct3gwp287u4wk4jtr4632d2gmdm96gp4jqe0354u",
        1,
      ),
    ).toThrow("is not a stake address");
  });
});
