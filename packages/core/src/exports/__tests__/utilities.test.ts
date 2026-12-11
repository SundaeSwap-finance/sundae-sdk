import { describe, expect, it } from "bun:test";
import path from "path";

/**
 * `@sundaeswap/core/utilities` is the light entry: apps load it on first
 * paint. A runtime import of the Blaze transaction stack there adds about
 * 280 KB (brotli) to every such app (core 3.7.0 did this).
 */
describe("the utilities entry", () => {
  it("does not import Blaze at runtime", async () => {
    const result = await Bun.build({
      entrypoints: [path.resolve(import.meta.dir, "../utilities.ts")],
      packages: "external",
      target: "browser",
    });
    expect(result.success).toBe(true);
    const code = await result.outputs[0]!.text();
    const packages = [...code.matchAll(/from\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(packages.length).toBeGreaterThan(0);
    expect(packages.filter((p) => p!.startsWith("@blaze-cardano/"))).toEqual(
      [],
    );
  });
});
