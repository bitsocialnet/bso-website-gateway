import { createServer } from "node:http";
import { Blocklist } from "./blocklist.js";
import { loadConfig } from "./config.js";
import { createGatewayHandler } from "./gateway.js";
import { errorPage } from "./pages.js";
import { createRegistryReader } from "./registry.js";
import { NameResolver } from "./resolver.js";

const config = loadConfig();

const registry = createRegistryReader({
  rpcUrls: config.rpcUrls,
  chainId: config.chainId,
  registryAddress: config.registryAddress,
  timeoutMs: config.rpcTimeoutMs,
});
await registry.verify();

const blocklist = new Blocklist(config.blocklistFile);
const handler = createGatewayHandler({
  baseDomain: config.baseDomain,
  resolver: new NameResolver({ reader: registry.reader, cacheMs: config.nameCacheMs }),
  blocklist,
  kuboGatewayUrl: config.kuboGatewayUrl,
  retrievalTimeoutMs: config.retrievalTimeoutMs,
  maxConcurrentRetrievals: config.maxConcurrentRetrievals,
  abuseContact: config.abuseContact,
});

const server = createServer((req, res) => {
  handler(req, res).catch((error) => {
    console.error(error);
    if (res.headersSent) return res.destroy();
    const body = errorPage(500, "Internal Server Error", "Unexpected gateway error.");
    res.writeHead(500, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(body);
  });
});

server.listen(config.port, config.host, () => {
  console.log(
    `bso-website-gateway on http://${config.host}:${config.port} for *.${config.baseDomain}, ` +
      `registry ${config.registryAddress} on chain ${config.chainId}, Kubo ${config.kuboGatewayUrl.origin}`,
  );
});

process.on("SIGHUP", () => {
  try {
    const counts = blocklist.reload();
    console.log(`blocklist reloaded: ${counts.names} names, ${counts.cids} CIDs`);
  } catch (error) {
    console.error(`blocklist reload failed, keeping the previous list: ${(error as Error).message}`);
  }
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}
