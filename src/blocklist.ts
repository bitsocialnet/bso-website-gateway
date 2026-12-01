import { readFileSync } from "node:fs";
import { CID } from "multiformats/cid";

/**
 * Operator policy: names and CIDs this gateway refuses to serve. One entry per line, `#` starts a
 * comment. Entries ending in `.bso` are names (a blocked name also blocks its subnames); anything
 * else must parse as a CID. Refusals are reported as policy (451), never as resolution results.
 */
export class Blocklist {
  private names = new Set<string>();
  private cids = new Set<string>();

  constructor(private readonly file?: string) {
    this.reload();
  }

  reload(): { names: number; cids: number } {
    const names = new Set<string>();
    const cids = new Set<string>();
    if (this.file) {
      const lines = readFileSync(this.file, "utf8").split("\n");
      lines.forEach((raw, index) => {
        const entry = raw.replace(/#.*/, "").trim().toLowerCase();
        if (!entry) return;
        if (entry.endsWith(".bso")) {
          names.add(entry);
          return;
        }
        try {
          cids.add(CID.parse(raw.replace(/#.*/, "").trim()).toV1().toString());
        } catch {
          throw new Error(`${this.file}:${index + 1}: not a .bso name or CID: ${entry}`);
        }
      });
    }
    this.names = names;
    this.cids = cids;
    return { names: names.size, cids: cids.size };
  }

  blocksName(name: string): boolean {
    const labels = name.split(".");
    for (let i = 0; i < labels.length - 1; i++) {
      if (this.names.has(labels.slice(i).join("."))) return true;
    }
    return false;
  }

  blocksCid(cid: CID): boolean {
    return this.cids.has(cid.toV1().toString());
  }
}
