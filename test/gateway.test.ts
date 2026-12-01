import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { CID } from "multiformats/cid";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createGatewayHandler } from "../src/gateway.js";
import { ResolutionFailure, type Resolution } from "../src/resolver.js";

const CID_TEXT = "bafybeibj6lixxzqtsb45ysdjnupvqkufgdvzqbnvmhw2kf7cfkesy7r7d4";
const SITE_CID = CID.parse(CID_TEXT);
const NOW = 1_000_000_000_000;

interface Seen {
  host?: string;
  path?: string;
  method?: string;
  headers: IncomingHttpHeaders;
}

// Stands in for Kubo's gateway: answers by path, records what it was asked.
let kubo: Server;
let kuboUrl: URL;
let seen: Seen[] = [];
let kuboDelayMs = 0;

beforeAll(async () => {
  kubo = createServer((req, res) => {
    seen.push({ host: req.headers.host, path: req.url, method: req.method, headers: req.headers });
    const reply = () => {
      if (req.url === "/" || req.url === "/index.html") {
        res.writeHead(200, {
          "content-type": "text/html",
          "cache-control": "public, max-age=29030400, immutable",
          etag: `"${CID_TEXT}"`,
        });
        return res.end(req.method === "HEAD" ? undefined : "<h1>site</h1>");
      }
      if (req.url === "/dir") {
        res.writeHead(301, { location: "/dir/" });
        return res.end();
      }
      if (req.url === "/abs") {
        res.writeHead(301, { location: `http://${req.headers.host}:8080/abs/` });
        return res.end();
      }
      if (req.url === "/external") {
        res.writeHead(302, { location: "https://example.com/x" });
        return res.end();
      }
      const pathMode = /^(\/ipfs\/[a-z0-9]+)\/pathdir$/.exec(req.url ?? "");
      if (pathMode) {
        res.writeHead(301, { location: `${pathMode[1]}/pathdir/` });
        return res.end();
      }
      if (req.url === "/unavailable") {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        return res.end(
          `failed to resolve /ipfs/${CID_TEXT}/unavailable: block was not found locally (offline): ipld: could not find ${CID_TEXT}: retrieval: no providers found for the CID (phase: path resolution)`,
        );
      }
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end(`failed to resolve /ipfs/${CID_TEXT}${req.url}: no link named "missing" under ${CID_TEXT}`);
    };
    if (kuboDelayMs) setTimeout(reply, kuboDelayMs);
    else reply();
  });
  await new Promise<void>((resolve) => kubo.listen(0, "127.0.0.1", resolve));
  kuboUrl = new URL(`http://127.0.0.1:${(kubo.address() as AddressInfo).port}`);
});

afterAll(() => new Promise<void>((resolve) => kubo.close(() => resolve())));

let gateway: Server | undefined;
afterEach(async () => {
  seen = [];
  kuboDelayMs = 0;
  if (gateway) await new Promise<void>((resolve) => gateway!.close(() => resolve()));
  gateway = undefined;
});

type ResolveFn = (name: string) => Promise<Resolution>;

async function startGateway(resolve: ResolveFn, extra: { blockedNames?: string[]; blockedCids?: string[]; timeoutMs?: number } = {}) {
  const handler = createGatewayHandler({
    baseDomain: "bso.limo",
    resolver: { resolve },
    blocklist: {
      blocksName: (name) => extra.blockedNames?.includes(name) ?? false,
      blocksCid: (cid) => extra.blockedCids?.includes(cid.toString()) ?? false,
    },
    kuboGatewayUrl: kuboUrl,
    retrievalTimeoutMs: extra.timeoutMs ?? 5_000,
    maxConcurrentRetrievals: 10,
    now: () => NOW,
    log: () => {},
  });
  gateway = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => gateway!.listen(0, "127.0.0.1", r));
  return (gateway.address() as AddressInfo).port;
}

function get(port: number, path: string, host: string, method = "GET", headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { host, ...headers } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

const site: ResolveFn = async () => ({ kind: "ipfs", cid: SITE_CID, validUntil: NOW + 120_000 });

describe("gateway", () => {
  it("serves the site through Kubo's subdomain gateway with the name's cache lifetime", async () => {
    const port = await startGateway(site);
    const res = await get(port, "/?uri=ipfs://other&format=car", "5chan.bso.limo", "GET", {
      accept: "application/vnd.ipld.car",
      "x-forwarded-host": "evil.bso.limo",
    });
    expect(res.status).toBe(200);
    expect(res.body).toBe("<h1>site</h1>");
    expect(res.headers["cache-control"]).toBe("public, max-age=120");
    expect(res.headers.etag).toBe(`"${CID_TEXT}"`);
    expect(seen[0].host).toBe(`${CID_TEXT}.ipfs.localhost`);
    // Query and Accept never reach Kubo.
    expect(seen[0].path).toBe("/");
    expect(seen[0].headers.accept).toBeUndefined();
  });

  it("supports HEAD and forwards conditional and range headers", async () => {
    const port = await startGateway(site);
    const res = await get(port, "/", "5chan.bso.limo", "HEAD", { "if-none-match": '"x"', range: "bytes=0-1" });
    expect(res.status).toBe(200);
    expect(res.body).toBe("");
    expect(seen[0].method).toBe("HEAD");
    expect(seen[0].headers["if-none-match"]).toBe('"x"');
    expect(seen[0].headers.range).toBe("bytes=0-1");
  });

  it("keeps paths inside the site root", async () => {
    const port = await startGateway(site);
    await get(port, "/a/../../%2e%2e/ipfs/other/x", "5chan.bso.limo");
    expect(seen[0].path).toBe("/ipfs/other/x");
    expect(seen[0].host).toBe(`${CID_TEXT}.ipfs.localhost`);
  });

  it("refuses absolute-form request targets", async () => {
    const port = await startGateway(site);
    const res = await get(port, "http://evil.example/", "5chan.bso.limo");
    expect(res.status).toBe(400);
    expect(seen).toHaveLength(0);
  });

  it("preserves the query through Kubo's redirects and keeps them on the origin", async () => {
    const port = await startGateway(site);
    const relative = await get(port, "/dir?page=2", "5chan.bso.limo");
    expect(relative.status).toBe(301);
    expect(relative.headers.location).toBe("/dir/?page=2");

    const absolute = await get(port, "/abs", "5chan.bso.limo");
    expect(absolute.headers.location).toBe("/abs/");

    const external = await get(port, "/external?q=1", "5chan.bso.limo");
    expect(external.headers.location).toBe("https://example.com/x");
  });

  it("passes Kubo's 404 for a missing path without caching it", async () => {
    const port = await startGateway(site);
    const res = await get(port, "/missing", "5chan.bso.limo");
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toContain("no link named");
  });

  it("reports Kubo's unretrievable-content 404 as 504", async () => {
    const port = await startGateway(site);
    const res = await get(port, "/unavailable", "5chan.bso.limo");
    expect(res.status).toBe(504);
  });

  it("maps resolution outcomes to BSIP-21 status codes", async () => {
    const outcomes: Record<string, Resolution | Error> = {
      "none.bso": { kind: "none", validUntil: NOW + 1 },
      "malformed.bso": { kind: "malformed", reason: "x", validUntil: NOW + 1 },
      "unsupported.bso": { kind: "unsupported", reason: "x", validUntil: NOW + 1 },
      "down.bso": new ResolutionFailure("down.bso", new Error("rpc")),
    };
    const port = await startGateway(async (name) => {
      const outcome = outcomes[name];
      if (outcome instanceof Error) throw outcome;
      return outcome;
    });
    expect((await get(port, "/", "none.bso.limo")).status).toBe(404);
    expect((await get(port, "/", "malformed.bso.limo")).status).toBe(502);
    expect((await get(port, "/", "unsupported.bso.limo")).status).toBe(501);
    expect((await get(port, "/", "down.bso.limo")).status).toBe(503);
    expect((await get(port, "/", "bad_name.bso.limo")).status).toBe(400);
    expect((await get(port, "/", "5chan.eth.limo")).status).toBe(400);
    expect(seen).toHaveLength(0);
  });

  it("answers 504 when Kubo does not respond in time", async () => {
    kuboDelayMs = 500;
    const port = await startGateway(site, { timeoutMs: 100 });
    const res = await get(port, "/", "5chan.bso.limo");
    expect(res.status).toBe(504);
  });

  it("reports operator blocks as 451, separately from resolution", async () => {
    const port = await startGateway(site, { blockedNames: ["bad.bso"], blockedCids: [CID_TEXT] });
    expect((await get(port, "/", "bad.bso.limo")).status).toBe(451);
    expect((await get(port, "/", "good.bso.limo")).status).toBe(451);
    expect(seen).toHaveLength(0);
  });

  it("only allows GET and HEAD", async () => {
    const port = await startGateway(site);
    const res = await get(port, "/", "5chan.bso.limo", "POST");
    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe("GET, HEAD");
  });

  it("serves the operator page on the base domain", async () => {
    const port = await startGateway(async () => {
      throw new Error("base domain must not resolve a name");
    });
    const res = await get(port, "/", "bso.limo");
    expect(res.status).toBe(200);
    expect(res.body).toContain("BSIP-21");
    expect((await get(port, "/health", "bso.limo")).body).toBe("ok");
  });

  it("falls back to a path request for CIDs too long for a DNS label", async () => {
    const longCid = CID.parse(
      "bafkrgqhhyivzstcz3hhswshfjgy6ertgmnqeleynhwt4dlfsthi4hn7zgh4uvlsb5xncykzapi3ocd4lzogukir6ksdy6wzrnz6ohnv4aglcs",
    );
    const port = await startGateway(async () => ({ kind: "ipfs", cid: longCid, validUntil: NOW + 1000 }));
    const res = await get(port, "/pathdir?x=1", "5chan.bso.limo");
    expect(seen[0].path).toBe(`/ipfs/${longCid.toString()}/pathdir`);
    expect(seen[0].host).toBe(kuboUrl.host);
    expect(res.headers.location).toBe("/pathdir/?x=1");
  });
});
