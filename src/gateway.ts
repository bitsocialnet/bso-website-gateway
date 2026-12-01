import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import type { CID } from "multiformats/cid";
import { base32 } from "multiformats/bases/base32";
import type { Blocklist } from "./blocklist.js";
import { parseHost } from "./host.js";
import { errorPage, landingPage } from "./pages.js";
import { ResolutionFailure, type NameResolver } from "./resolver.js";

export interface GatewayOptions {
  baseDomain: string;
  resolver: Pick<NameResolver, "resolve">;
  blocklist: Pick<Blocklist, "blocksName" | "blocksCid">;
  /** Kubo HTTP gateway, e.g. http://127.0.0.1:8080. Its subdomain gateway on `localhost` is used. */
  kuboGatewayUrl: URL;
  /** How long to wait for Kubo's response headers before answering 504. */
  retrievalTimeoutMs: number;
  maxConcurrentRetrievals: number;
  abuseContact?: string;
  now?: () => number;
  log?: (message: string) => void;
}

// Request headers passed to Kubo. Everything else is dropped, including Accept, so a request
// cannot turn a page into a gateway API response (CAR, raw block, DAG-JSON, tar).
const FORWARDED_REQUEST_HEADERS = ["range", "if-range", "if-none-match", "if-modified-since"];

// Response headers never copied from Kubo: hop-by-hop headers, and caching headers we rewrite.
const DROPPED_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "cache-control",
  "expires",
  "date",
]);

const MAX_SUBDOMAIN_LABEL = 63;

export function createGatewayHandler(options: GatewayOptions) {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((message: string) => console.error(message));
  const landing = landingPage(options.baseDomain, options.abuseContact);
  let activeRetrievals = 0;

  function sendPage(
    req: IncomingMessage,
    res: ServerResponse,
    status: number,
    body: string,
    headers: Record<string, string> = {},
  ) {
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "content-length": Buffer.byteLength(body),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers,
    });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  function sendError(req: IncomingMessage, res: ServerResponse, status: number, title: string, detail: string) {
    sendPage(req, res, status, errorPage(status, title, detail));
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = parseHost(req.headers.host, options.baseDomain);
    if (host.kind === "invalid") return sendError(req, res, 400, "Bad Request", `Invalid host: ${host.reason}.`);

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("allow", "GET, HEAD");
      return sendError(req, res, 405, "Method Not Allowed", "Only GET and HEAD are supported.");
    }

    // Origin-form only: an absolute-form request target must not choose another host.
    if (!req.url || !req.url.startsWith("/")) return sendError(req, res, 400, "Bad Request", "Invalid request target.");
    // URL parsing removes dot segments (including %2e forms) without decoding anything else.
    const target = new URL(req.url, "http://gateway.invalid");

    if (host.kind === "base") {
      if (target.pathname === "/") return sendPage(req, res, 200, landing, { "cache-control": "public, max-age=300" });
      if (target.pathname === "/health") {
        return sendPage(req, res, 200, "ok", { "content-type": "text/plain; charset=utf-8" });
      }
      return sendError(req, res, 404, "Not Found", "Nothing here.");
    }

    const { name } = host;
    if (options.blocklist.blocksName(name)) {
      return sendError(req, res, 451, "Unavailable For Legal Reasons", `This gateway does not serve ${name}. The name itself is unaffected.`);
    }

    let resolution;
    try {
      resolution = await options.resolver.resolve(name);
    } catch (error) {
      if (!(error instanceof ResolutionFailure)) throw error;
      log(`${error.message}: ${String((error.cause as Error)?.message ?? error.cause)}`);
      return sendError(req, res, 503, "Service Unavailable", "The .bso registry could not be reached. Try again shortly.");
    }

    switch (resolution.kind) {
      case "none":
        return sendError(req, res, 404, "Not Found", `${name} has no website record.`);
      case "malformed":
        return sendError(req, res, 502, "Bad Gateway", `${name} has a malformed website record (${resolution.reason}).`);
      case "unsupported":
        return sendError(req, res, 501, "Not Implemented", `${name} points to content this gateway does not support (${resolution.reason}).`);
    }

    if (options.blocklist.blocksCid(resolution.cid)) {
      return sendError(req, res, 451, "Unavailable For Legal Reasons", `This gateway does not serve the content ${name} points to.`);
    }

    if (activeRetrievals >= options.maxConcurrentRetrievals) {
      res.setHeader("retry-after", "5");
      return sendError(req, res, 503, "Service Unavailable", "The gateway is busy. Try again shortly.");
    }

    const ttlSeconds = Math.max(0, Math.floor((resolution.validUntil - now()) / 1000));
    activeRetrievals++;
    res.once("close", () => activeRetrievals--);
    proxyToKubo(req, res, resolution.cid, target, ttlSeconds);
  };

  function proxyToKubo(req: IncomingMessage, res: ServerResponse, cid: CID, target: URL, ttlSeconds: number) {
    const cidText = cid.toV1().toString(base32);
    const upstream = options.kuboGatewayUrl;
    // Subdomain mode gives Kubo an isolated root, so it applies the site's _redirects file and
    // keeps every path, including /ipfs/..., inside that root. CIDs too long for a DNS label fall
    // back to a path request under the same root.
    const subdomain = cidText.length <= MAX_SUBDOMAIN_LABEL;
    const upstreamHost = subdomain ? `${cidText}.ipfs.localhost` : upstream.host;
    const rootPrefix = subdomain ? "" : `/ipfs/${cidText}`;

    const headers: Record<string, string> = { host: upstreamHost };
    for (const key of FORWARDED_REQUEST_HEADERS) {
      const value = req.headers[key];
      if (typeof value === "string") headers[key] = value;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.retrievalTimeoutMs);
    const upstreamReq = httpRequest({
      protocol: upstream.protocol,
      hostname: upstream.hostname,
      port: upstream.port,
      method: req.method,
      // The query belongs to the website and is never sent to Kubo, which reads ?format= and others.
      path: rootPrefix + target.pathname,
      headers,
      signal: controller.signal,
    });

    upstreamReq.on("response", (upstreamRes) => {
      clearTimeout(timer);
      const status = upstreamRes.statusCode ?? 502;

      // Kubo reports unretrievable blocks as 404 with a plain-text diagnostic. That is a retrieval
      // failure, not a missing file, so it must not reach the visitor as 404.
      if (status === 404 && String(upstreamRes.headers["content-type"]).startsWith("text/plain")) {
        readSmallBody(upstreamRes, 8192).then((body) => {
          if (body === undefined) return sendError(req, res, 404, "Not Found", "Not found.");
          if (isRetrievalFailure(body)) {
            return sendError(req, res, 504, "Gateway Timeout", "The website's content could not be retrieved from IPFS.");
          }
          const headers = copyResponseHeaders(upstreamRes.headers);
          delete headers["content-length"];
          res.writeHead(404, { ...headers, "content-length": Buffer.byteLength(body), "cache-control": "no-store" });
          res.end(req.method === "HEAD" ? undefined : body);
        });
        return;
      }
      const outHeaders = copyResponseHeaders(upstreamRes.headers);
      outHeaders["cache-control"] =
        status < 400 ? `public, max-age=${ttlSeconds}` : "no-store";

      const location = upstreamRes.headers.location;
      if (status >= 300 && status < 400 && location) {
        outHeaders.location = rewriteLocation(location, upstreamHost, rootPrefix, target.search);
      }

      res.writeHead(status, outHeaders);
      upstreamRes.pipe(res);
      res.once("close", () => upstreamRes.destroy());
    });

    upstreamReq.on("error", (error) => {
      clearTimeout(timer);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (controller.signal.aborted) {
        sendError(req, res, 504, "Gateway Timeout", "The website's content could not be retrieved from IPFS in time.");
      } else {
        log(`Kubo request failed: ${error.message}`);
        sendError(req, res, 502, "Bad Gateway", "The gateway's IPFS node is unavailable.");
      }
    });

    res.once("close", () => {
      clearTimeout(timer);
      if (!upstreamReq.destroyed) upstreamReq.destroy();
    });
    upstreamReq.end();
  }
}

/** True for Kubo's "block not found / no providers" diagnostics; false for "no link named" (missing file). */
export function isRetrievalFailure(kuboErrorBody: string): boolean {
  if (kuboErrorBody.includes("no link named")) return false;
  return /retrieval:|could not find|not found locally|no providers/i.test(kuboErrorBody);
}

function readSmallBody(stream: IncomingMessage, limit: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        stream.destroy();
        resolve(undefined);
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    stream.on("error", () => resolve(undefined));
  });
}

function copyResponseHeaders(headers: IncomingHttpHeaders): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || DROPPED_RESPONSE_HEADERS.has(key)) continue;
    out[key] = value;
  }
  return out;
}

/**
 * Keeps Kubo's own redirects on the requested origin, and carries the visitor's query string
 * through redirects that don't set one. Redirects to other sites, published by the website in
 * _redirects, are left alone.
 */
export function rewriteLocation(location: string, upstreamHost: string, rootPrefix: string, search: string): string {
  const upstream = new URL(`http://${upstreamHost}`);
  const resolved = new URL(location, upstream);
  // Kubo may add its own port to an absolute redirect, so compare hostnames.
  if (resolved.hostname !== upstream.hostname) return location;
  let path = resolved.pathname;
  if (rootPrefix && (path === rootPrefix || path.startsWith(`${rootPrefix}/`))) {
    path = path.slice(rootPrefix.length) || "/";
  }
  return path + (resolved.search || search) + resolved.hash;
}
