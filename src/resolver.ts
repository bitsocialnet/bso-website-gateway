import type { CID } from "multiformats/cid";
import { decodeContenthash } from "./contenthash.js";
import type { RegistryReader } from "./registry.js";

/** BSIP-21: name-to-contenthash results are revalidated at least every 300 seconds. */
export const MAX_NAME_CACHE_MS = 300_000;

export type Resolution = (
  | { kind: "ipfs"; cid: CID }
  | { kind: "none" }
  | { kind: "malformed"; reason: string }
  | { kind: "unsupported"; reason: string }
) & {
  /** Epoch milliseconds until which this mapping may be served without revalidation. */
  validUntil: number;
};

export class ResolutionFailure extends Error {
  constructor(name: string, cause: unknown) {
    super(`registry lookup for ${name} failed`, { cause });
    this.name = "ResolutionFailure";
  }
}

export interface ResolverOptions {
  reader: RegistryReader;
  cacheMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/**
 * Resolves names to website records with a bounded cache. A mapping is never served past its
 * revalidation time or past the top-level name's expiry, and a failed lookup drops the old
 * mapping instead of extending it.
 */
export class NameResolver {
  private readonly reader: RegistryReader;
  private readonly cacheMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, Resolution>();
  private readonly inflight = new Map<string, Promise<Resolution>>();

  constructor(options: ResolverOptions) {
    this.reader = options.reader;
    this.cacheMs = Math.min(options.cacheMs ?? MAX_NAME_CACHE_MS, MAX_NAME_CACHE_MS);
    this.maxEntries = options.maxEntries ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  async resolve(name: string): Promise<Resolution> {
    const cached = this.cache.get(name);
    if (cached && this.now() < cached.validUntil) return cached;
    this.cache.delete(name);

    let pending = this.inflight.get(name);
    if (!pending) {
      pending = this.lookup(name).finally(() => this.inflight.delete(name));
      this.inflight.set(name, pending);
    }
    return pending;
  }

  private async lookup(name: string): Promise<Resolution> {
    const started = this.now();
    let record;
    try {
      record = await this.reader.read(name);
    } catch (error) {
      throw new ResolutionFailure(name, error);
    }

    let validUntil = started + this.cacheMs;
    if (record.topLevelExpiresAt > 0) {
      // The registry treats a name as active while block.timestamp <= expiresAt.
      validUntil = Math.min(validUntil, (record.topLevelExpiresAt + 1) * 1000);
    }

    const decoded = decodeContenthash(record.contenthash);
    const resolution: Resolution =
      decoded.kind === "empty" ? { kind: "none", validUntil } : { ...decoded, validUntil };

    if (validUntil > this.now()) this.remember(name, resolution);
    return resolution;
  }

  private remember(name: string, resolution: Resolution) {
    this.cache.set(name, resolution);
    if (this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }
}
