import { hexToBytes, bytesToHex } from "viem";
import { describe, expect, it } from "vitest";
import { decodeContenthash, encodeIpfsContenthash } from "../src/contenthash.js";

// ENSIP-7 test vector, quoted in BSIP-21.
const CID_V0 = "QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4";
const VECTOR = "0xe3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f";

describe("contenthash", () => {
  it("encodes the ENSIP-7 vector from a CIDv0", () => {
    expect(bytesToHex(encodeIpfsContenthash(CID_V0))).toBe(VECTOR);
  });

  it("decodes the ENSIP-7 vector", () => {
    const decoded = decodeContenthash(hexToBytes(VECTOR));
    expect(decoded.kind).toBe("ipfs");
    if (decoded.kind === "ipfs") {
      expect(decoded.cid.toString()).toBe("bafybeibj6lixxzqtsb45ysdjnupvqkufgdvzqbnvmhw2kf7cfkesy7r7d4");
    }
  });

  it("treats empty bytes as no website", () => {
    expect(decodeContenthash(new Uint8Array())).toEqual({ kind: "empty" });
  });

  it("rejects trailing bytes, truncation and a CIDv0 payload as malformed", () => {
    expect(decodeContenthash(hexToBytes(`${VECTOR}00`)).kind).toBe("malformed");
    expect(decodeContenthash(hexToBytes(VECTOR).subarray(0, 20)).kind).toBe("malformed");
    expect(decodeContenthash(hexToBytes("0xe301122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f")).kind).toBe(
      "malformed",
    );
    expect(decodeContenthash(hexToBytes("0xe3")).kind).toBe("malformed");
    expect(decodeContenthash(hexToBytes("0xff")).kind).toBe("malformed");
  });

  it("rejects non-minimal varints", () => {
    // 0x70 codec written as 0xf0 0x00.
    const nonMinimal = "0xe30101f000122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f";
    expect(decodeContenthash(hexToBytes(nonMinimal)).kind).toBe("malformed");
    expect(decodeContenthash(hexToBytes("0xe381000170")).kind).toBe("malformed");
  });

  it("reports other protocols, codecs and hashes as unsupported", () => {
    // ipns-ns (0xe5) and swarm-ns (0xe4) are well-formed but outside the profile.
    expect(decodeContenthash(hexToBytes("0xe5010172002408011220aa")).kind).toBe("unsupported");
    expect(decodeContenthash(hexToBytes("0xe40101fa011b20aa")).kind).toBe("unsupported");
    // dag-cbor root
    const dagCbor = "0xe3010171122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f";
    expect(decodeContenthash(hexToBytes(dagCbor)).kind).toBe("unsupported");
    // identity multihash
    expect(decodeContenthash(hexToBytes("0xe30101550003616263")).kind).toBe("unsupported");
  });
});
