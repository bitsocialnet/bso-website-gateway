import { hexToBytes } from "viem";
import { describe, expect, it, vi } from "vitest";
import type { RegistryReader, WebsiteRecord } from "../src/registry.js";
import { NameResolver, ResolutionFailure } from "../src/resolver.js";

const VECTOR = hexToBytes("0xe3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f");
const FAR_FUTURE = 4_000_000_000;

function setup(records: Array<WebsiteRecord | Error>) {
  let clock = 1_000_000_000_000;
  const read = vi.fn(async () => {
    const next = records.shift();
    if (!next) throw new Error("no more records");
    if (next instanceof Error) throw next;
    return next;
  });
  const reader: RegistryReader = { read };
  const resolver = new NameResolver({ reader, now: () => clock });
  return { resolver, read, advance: (ms: number) => (clock += ms), now: () => clock };
}

describe("NameResolver", () => {
  it("caches a mapping for at most 300 seconds", async () => {
    const { resolver, read, advance } = setup([
      { contenthash: VECTOR, topLevelExpiresAt: FAR_FUTURE },
      { contenthash: new Uint8Array(), topLevelExpiresAt: FAR_FUTURE },
    ]);
    expect((await resolver.resolve("a.bso")).kind).toBe("ipfs");
    advance(299_999);
    expect((await resolver.resolve("a.bso")).kind).toBe("ipfs");
    expect(read).toHaveBeenCalledTimes(1);
    advance(1);
    expect((await resolver.resolve("a.bso")).kind).toBe("none");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("caches empty results too", async () => {
    const { resolver, read } = setup([{ contenthash: new Uint8Array(), topLevelExpiresAt: 0 }]);
    await resolver.resolve("a.bso");
    await resolver.resolve("a.bso");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("never serves a mapping past the top-level name's expiry", async () => {
    // The test clock starts at 1_000_000_000 seconds.
    const expiresAt = 1_000_000_010;
    const { resolver, read, advance } = setup([
      { contenthash: VECTOR, topLevelExpiresAt: expiresAt },
      { contenthash: new Uint8Array(), topLevelExpiresAt: expiresAt },
    ]);
    const first = await resolver.resolve("docs.a.bso");
    expect(first.validUntil).toBe((expiresAt + 1) * 1000);
    advance(11_000);
    expect((await resolver.resolve("docs.a.bso")).kind).toBe("none");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("drops the old mapping when revalidation fails", async () => {
    const { resolver, advance } = setup([
      { contenthash: VECTOR, topLevelExpiresAt: FAR_FUTURE },
      new Error("rpc down"),
      { contenthash: VECTOR, topLevelExpiresAt: FAR_FUTURE },
    ]);
    await resolver.resolve("a.bso");
    advance(300_000);
    await expect(resolver.resolve("a.bso")).rejects.toBeInstanceOf(ResolutionFailure);
    expect((await resolver.resolve("a.bso")).kind).toBe("ipfs");
  });

  it("shares one lookup between concurrent requests", async () => {
    const { resolver, read } = setup([{ contenthash: VECTOR, topLevelExpiresAt: FAR_FUTURE }]);
    await Promise.all([resolver.resolve("a.bso"), resolver.resolve("a.bso"), resolver.resolve("a.bso")]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reports malformed and unsupported records", async () => {
    const { resolver } = setup([
      { contenthash: hexToBytes("0xe301"), topLevelExpiresAt: FAR_FUTURE },
      { contenthash: hexToBytes("0xe5010172"), topLevelExpiresAt: FAR_FUTURE },
    ]);
    expect((await resolver.resolve("a.bso")).kind).toBe("malformed");
    expect((await resolver.resolve("b.bso")).kind).toBe("unsupported");
  });
});
