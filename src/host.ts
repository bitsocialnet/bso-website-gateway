import { normalize } from "viem/ens";

export type HostMatch =
  | { kind: "base" }
  | { kind: "name"; name: string }
  | { kind: "invalid"; reason: string };

const LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const AUTHORITY = /^([^:[\]@/\s]+)(?::(\d{1,5}))?$/;

/**
 * Maps an HTTP Host header to a .bso name under the BSIP-21 gateway profile.
 * `5chan.bso.limo` with base domain `bso.limo` becomes `5chan.bso`; the base domain itself is the
 * operator's own site. Only the Host header is used: forwarded-host headers are never trusted.
 */
export function parseHost(hostHeader: string | undefined, baseDomain: string): HostMatch {
  if (!hostHeader) return { kind: "invalid", reason: "missing Host header" };

  const authority = AUTHORITY.exec(hostHeader);
  if (!authority) return { kind: "invalid", reason: "malformed Host header" };

  const host = authority[1].toLowerCase();
  const base = baseDomain.toLowerCase();
  if (host.length > 253) return { kind: "invalid", reason: "hostname too long" };
  if (host === base) return { kind: "base" };

  const suffix = `.${base}`;
  if (!host.endsWith(suffix)) return { kind: "invalid", reason: "unrelated host" };

  const labels = host.slice(0, -suffix.length).split(".");
  for (const label of labels) {
    if (label.length === 0 || label.length > 63 || !LABEL.test(label)) {
      return { kind: "invalid", reason: "name outside the gateway profile" };
    }
    // BSIP-21 defines no IDNA <-> ENS Unicode mapping, so punycode labels are refused.
    if (label.startsWith("xn--")) {
      return { kind: "invalid", reason: "punycode labels are not supported" };
    }
  }

  const name = `${labels.join(".")}.bso`;
  let normalized: string;
  try {
    normalized = normalize(name);
  } catch {
    return { kind: "invalid", reason: "name is not ENS-normalized" };
  }
  // Never resolve an approximate spelling.
  if (normalized !== name) return { kind: "invalid", reason: "name is not ENS-normalized" };

  return { kind: "name", name };
}
