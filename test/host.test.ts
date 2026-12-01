import { describe, expect, it } from "vitest";
import { parseHost } from "../src/host.js";

const base = "bso.limo";

describe("parseHost", () => {
  it("maps names and subnames under the base domain", () => {
    expect(parseHost("5chan.bso.limo", base)).toEqual({ kind: "name", name: "5chan.bso" });
    expect(parseHost("docs.5chan.bso.limo", base)).toEqual({ kind: "name", name: "docs.5chan.bso" });
    expect(parseHost("5Chan.BSO.limo:443", base)).toEqual({ kind: "name", name: "5chan.bso" });
  });

  it("treats the base domain as the operator site", () => {
    expect(parseHost("bso.limo", base)).toEqual({ kind: "base" });
    expect(parseHost("bso.limo:8787", base)).toEqual({ kind: "base" });
  });

  it("rejects unrelated hosts and partial suffix matches", () => {
    expect(parseHost("5chan.eth.limo", base).kind).toBe("invalid");
    expect(parseHost("5chanbso.limo", base).kind).toBe("invalid");
    expect(parseHost("5chan.bso.limo.evil.com", base).kind).toBe("invalid");
    expect(parseHost("limo", base).kind).toBe("invalid");
    expect(parseHost(undefined, base).kind).toBe("invalid");
  });

  it("rejects names outside the gateway profile", () => {
    expect(parseHost(".bso.limo", base).kind).toBe("invalid");
    expect(parseHost("a..b.bso.limo", base).kind).toBe("invalid");
    expect(parseHost("-abc.bso.limo", base).kind).toBe("invalid");
    expect(parseHost("abc-.bso.limo", base).kind).toBe("invalid");
    expect(parseHost("a_b.bso.limo", base).kind).toBe("invalid");
    expect(parseHost("xn--nxasmq6b.bso.limo", base).kind).toBe("invalid");
    expect(parseHost(`${"a".repeat(64)}.bso.limo`, base).kind).toBe("invalid");
    expect(parseHost("5chan.bso.limo.", base).kind).toBe("invalid");
    expect(parseHost("user@5chan.bso.limo", base).kind).toBe("invalid");
    expect(parseHost("[::1]:80", base).kind).toBe("invalid");
  });

  it("rejects names ENSIP-15 refuses instead of resolving an approximation", () => {
    expect(parseHost("ab--cd.bso.limo", base).kind).toBe("invalid");
  });

  it("accepts a 63-byte label", () => {
    const label = "a".repeat(63);
    expect(parseHost(`${label}.bso.limo`, base)).toEqual({ kind: "name", name: `${label}.bso` });
  });
});
