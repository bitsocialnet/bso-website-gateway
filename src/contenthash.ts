import { CID } from "multiformats/cid";

/** ENSIP-7 protocol code for IPFS (`ipfs-ns`). */
export const IPFS_NS = 0xe3;

const DAG_PB = 0x70;
const RAW = 0x55;

/** Multihash codes Kubo can verify, with the digest length BSIP-21 websites are expected to use. */
const SUPPORTED_HASHES = new Map<number, number>([
  [0x12, 32], // sha2-256
  [0x13, 64], // sha2-512
  [0x1e, 32], // blake3
  [0xb220, 32], // blake2b-256
]);

export type DecodedContenthash =
  | { kind: "empty" }
  | { kind: "ipfs"; cid: CID }
  | { kind: "unsupported"; reason: string }
  | { kind: "malformed"; reason: string };

/** Reads a minimal unsigned varint. Returns undefined on truncated, overlong or non-minimal input. */
function readVarint(bytes: Uint8Array, offset: number): { value: number; length: number } | undefined {
  let value = 0;
  for (let i = 0; i < 8; i++) {
    const byte = bytes[offset + i];
    if (byte === undefined) return undefined;
    value += (byte & 0x7f) * 2 ** (7 * i);
    if ((byte & 0x80) === 0) {
      if (i > 0 && byte === 0) return undefined;
      return { value, length: i + 1 };
    }
  }
  return undefined;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Decodes the raw `contenthash(bytes32)` record as BSIP-21 requires. */
export function decodeContenthash(bytes: Uint8Array): DecodedContenthash {
  if (bytes.length === 0) return { kind: "empty" };

  const protocol = readVarint(bytes, 0);
  if (!protocol) return { kind: "malformed", reason: "invalid protocol varint" };
  if (protocol.value !== IPFS_NS) {
    return { kind: "unsupported", reason: `content protocol 0x${protocol.value.toString(16)}` };
  }

  const cidBytes = bytes.subarray(protocol.length);
  if (cidBytes[0] !== 0x01) return { kind: "malformed", reason: "IPFS contenthash is not a binary CIDv1" };

  let cid: CID;
  try {
    const [decoded, remainder] = CID.decodeFirst(cidBytes);
    if (remainder.length > 0) return { kind: "malformed", reason: "trailing bytes after CID" };
    cid = decoded as CID;
  } catch {
    return { kind: "malformed", reason: "invalid CID" };
  }
  // Re-encoding catches non-minimal varints inside the CID.
  if (!equalBytes(cid.bytes, cidBytes)) return { kind: "malformed", reason: "non-canonical CID encoding" };

  if (cid.code !== DAG_PB && cid.code !== RAW) {
    return { kind: "unsupported", reason: `CID codec 0x${cid.code.toString(16)}` };
  }
  const digestLength = SUPPORTED_HASHES.get(cid.multihash.code);
  if (digestLength === undefined || cid.multihash.size !== digestLength) {
    return { kind: "unsupported", reason: `multihash 0x${cid.multihash.code.toString(16)}` };
  }
  return { kind: "ipfs", cid };
}

/** Encodes an IPFS CID (v0 or v1 text) as ENSIP-7 contenthash bytes, for `setContenthash`. */
export function encodeIpfsContenthash(cidText: string): Uint8Array {
  const cid = CID.parse(cidText).toV1();
  const out = new Uint8Array(2 + cid.bytes.length);
  out[0] = 0xe3;
  out[1] = 0x01; // varint(0xe3) is e3 01
  out.set(cid.bytes, 2);
  return out;
}
