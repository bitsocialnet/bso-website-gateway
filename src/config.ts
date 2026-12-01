import { isAddress, type Address } from "viem";
import { MAINNET_CHAIN_ID, MAINNET_REGISTRY } from "./registry.js";
import { MAX_NAME_CACHE_MS } from "./resolver.js";

export interface Config {
  host: string;
  port: number;
  baseDomain: string;
  rpcUrls: string[];
  chainId: number;
  registryAddress: Address;
  kuboGatewayUrl: URL;
  nameCacheMs: number;
  rpcTimeoutMs: number;
  retrievalTimeoutMs: number;
  maxConcurrentRetrievals: number;
  blocklistFile?: string;
  abuseContact?: string;
}

// Public fallbacks for local runs. Production should list its own node or provider first.
const DEFAULT_RPC_URLS = ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"];

function int(env: NodeJS.ProcessEnv, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const rpcUrls = (env.RPC_URLS ?? "").split(",").map((url) => url.trim()).filter(Boolean);
  const registryAddress = env.REGISTRY_ADDRESS || MAINNET_REGISTRY;
  if (!isAddress(registryAddress)) throw new Error("REGISTRY_ADDRESS is not an address");

  const baseDomain = (env.BASE_DOMAIN || "bso.limo").toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(baseDomain) || baseDomain.startsWith(".") || baseDomain.endsWith(".")) {
    throw new Error("BASE_DOMAIN must be a plain DNS name such as bso.limo");
  }

  return {
    host: env.HOST || "127.0.0.1",
    port: int(env, "PORT", 8787, 1, 65535),
    baseDomain,
    rpcUrls: rpcUrls.length > 0 ? rpcUrls : DEFAULT_RPC_URLS,
    chainId: int(env, "CHAIN_ID", MAINNET_CHAIN_ID, 1, Number.MAX_SAFE_INTEGER),
    registryAddress,
    kuboGatewayUrl: new URL(env.KUBO_GATEWAY_URL || "http://127.0.0.1:8080"),
    nameCacheMs: int(env, "NAME_CACHE_SECONDS", MAX_NAME_CACHE_MS / 1000, 0, MAX_NAME_CACHE_MS / 1000) * 1000,
    rpcTimeoutMs: int(env, "RPC_TIMEOUT_MS", 5_000, 100, 60_000),
    retrievalTimeoutMs: int(env, "RETRIEVAL_TIMEOUT_MS", 60_000, 1_000, 600_000),
    maxConcurrentRetrievals: int(env, "MAX_CONCURRENT_RETRIEVALS", 256, 1, 100_000),
    blocklistFile: env.BLOCKLIST_FILE || undefined,
    abuseContact: env.ABUSE_CONTACT || undefined,
  };
}
