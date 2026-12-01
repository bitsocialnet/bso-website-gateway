// Prints the ENSIP-7 contenthash bytes for an IPFS CID, ready for the registry's setContenthash.
//   npm run contenthash -- <cid> [name.bso]
import { bytesToHex } from "viem";
import { namehash, normalize } from "viem/ens";
import { encodeIpfsContenthash } from "../contenthash.js";

const [cid, name] = process.argv.slice(2);
if (!cid) {
  console.error("usage: npm run contenthash -- <cid> [name.bso]");
  process.exit(1);
}

const hash = bytesToHex(encodeIpfsContenthash(cid));
console.log(`contenthash: ${hash}`);
if (name) {
  const normalized = normalize(name);
  console.log(`tokenId:     ${BigInt(namehash(normalized))}`);
  console.log(`call:        setContenthash(${BigInt(namehash(normalized))}, ${hash})`);
}
