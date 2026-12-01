import { createPublicClient, defineChain, fallback, hexToBytes, http, parseAbi, type Address } from "viem";
import { namehash } from "viem/ens";

/** BSIP-13 registry on Ethereum mainnet. */
export const MAINNET_REGISTRY: Address = "0x85085e9074542F7608D6B54F1151448f0f54b011";
export const MAINNET_CHAIN_ID = 1;

// Only the bytes32 overload: the contract also has contenthash(uint256) with another selector.
const REGISTRY_ABI = parseAbi([
  "function contenthash(bytes32 node) view returns (bytes)",
  "function expiresAt(uint256 tokenId) view returns (uint256)",
  "function supportsInterface(bytes4 interfaceId) view returns (bool)",
]);

const CONTENTHASH_INTERFACE = "0xbc1c58d1";

export interface WebsiteRecord {
  /** Raw contenthash bytes; empty when unset or the name is inactive. */
  contenthash: Uint8Array;
  /** Unix seconds after which the top-level name stops resolving; 0 if it has no record. */
  topLevelExpiresAt: number;
}

export interface RegistryReader {
  read(name: string): Promise<WebsiteRecord>;
}

export interface RegistryOptions {
  rpcUrls: string[];
  chainId: number;
  registryAddress: Address;
  timeoutMs: number;
}

/** `a.b.5chan.bso` -> `5chan.bso`: subnames are active only while their top-level ancestor is. */
export function topLevelName(name: string): string {
  const labels = name.split(".");
  return labels.slice(-2).join(".");
}

export function createRegistryReader(options: RegistryOptions) {
  const chain = defineChain({
    id: options.chainId,
    name: `chain ${options.chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: options.rpcUrls } },
  });
  const transports = options.rpcUrls.map((url) => http(url, { timeout: options.timeoutMs, retryCount: 0 }));
  const client = createPublicClient({ chain, transport: fallback(transports) });

  const reader: RegistryReader = {
    async read(name) {
      const node = namehash(name);
      const topLevelId = BigInt(namehash(topLevelName(name)));
      const [contenthash, expiresAt] = await Promise.all([
        client.readContract({
          address: options.registryAddress,
          abi: REGISTRY_ABI,
          functionName: "contenthash",
          args: [node],
        }),
        client.readContract({
          address: options.registryAddress,
          abi: REGISTRY_ABI,
          functionName: "expiresAt",
          args: [topLevelId],
        }),
      ]);
      return { contenthash: hexToBytes(contenthash), topLevelExpiresAt: Number(expiresAt) };
    },
  };

  /**
   * Fails if any RPC serves another chain, if none answers, or if the address is not a
   * contenthash resolver. An unreachable RPC only warns: the fallback skips it while it is down.
   */
  async function verify(warn: (message: string) => void = console.warn): Promise<void> {
    let reachable = 0;
    for (const url of options.rpcUrls) {
      const single = createPublicClient({ chain, transport: http(url, { timeout: options.timeoutMs, retryCount: 0 }) });
      let chainId: number;
      try {
        chainId = await single.getChainId();
      } catch (error) {
        warn(`RPC ${url} is unreachable: ${(error as Error).message.split("\n")[0]}`);
        continue;
      }
      if (chainId !== options.chainId) {
        throw new Error(`RPC ${url} serves chain ${chainId}, expected ${options.chainId}`);
      }
      reachable++;
    }
    if (reachable === 0) throw new Error("no configured RPC is reachable");
    const supported = await client.readContract({
      address: options.registryAddress,
      abi: REGISTRY_ABI,
      functionName: "supportsInterface",
      args: [CONTENTHASH_INTERFACE],
    });
    if (!supported) throw new Error(`${options.registryAddress} does not implement contenthash(bytes32)`);
  }

  return { reader, verify };
}
