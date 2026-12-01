# bso-website-gateway

HTTPS gateway for `.bso` websites, implementing the gateway profile of
[BSIP-21](https://bsips.bitsocial.net/bsip-21). `https://5chan.bso.limo/` serves the IPFS site that
`5chan.bso`'s contenthash record points to in the [BSIP-13](https://bsips.bitsocial.net/bsip-13)
registry on Ethereum mainnet.

The gateway reads the record; it has no say over names or content. Anyone can run another one, and a
browser with native `.bso` support loads the same site without any gateway.

**Status:** live at https://bso.limo since 2026-12-01, on the Forge RPC host behind a Cloudflare
Tunnel ([docs/DEPLOY.md](docs/DEPLOY.md)). Names one level deep only: `docs.5chan.bso.limo` has no
certificate yet.

## How a request is served

1. The `Host` header `docs.5chan.bso.limo` becomes the name `docs.5chan.bso`. Only lowercase ASCII
   letters, digits and interior hyphens are accepted; `xn--` labels are refused (BSIP-21 defines
   no IDNA mapping). The base domain itself serves a short operator page and `/health`.
2. The name is ENS-normalized and namehashed, and `contenthash(bytes32)` is read from the registry,
   with `expiresAt` of the top-level name. Results, including empty ones, are cached for at most
   300 seconds and never past the name's expiry. A failed refresh drops the old mapping.
3. The ENSIP-7 record is decoded strictly: only `ipfs-ns` with a canonical binary CIDv1, dag-pb or
   raw codec and a hash Kubo verifies.
4. The request goes to Kubo's subdomain gateway as `<cid>.ipfs.localhost`, which keeps every path
   inside the site root and applies the site's `_redirects` file (SPA routing included). The query
   string and `Accept` header are not forwarded, so `?format=car` and friends stay inert.
5. Kubo's `Cache-Control: immutable` is replaced with `max-age` = the name's remaining cache time.
   Kubo's redirects stay on the visitor's origin and keep the query string.

| Outcome | Status |
| --- | --- |
| Invalid or unrelated host, name outside the profile | 400 |
| No website record (unset, expired, reclaimed) or missing file | 404 |
| Malformed contenthash | 502 |
| Other protocol (IPNS, Swarm, ...), codec or hash | 501 |
| Registry RPC unavailable | 503 |
| Content not retrievable from IPFS in time | 504 |
| Blocked by this operator | 451 |

## Run locally

Requires Node 22.9+ and [Kubo](https://docs.ipfs.tech/install/command-line/). Kubo's implicit
`localhost` subdomain gateway answers only trustless requests, so enable full responses once:

```bash
ipfs config --json Gateway.PublicGateways '{"localhost":{"Paths":["/ipfs"],"UseSubdomains":true,"DeserializedResponses":true}}'
```

```bash
ipfs daemon
```

```bash
npm install
```

```bash
cp .env.example .env && npm start
```

Then request a site by Host header:

```bash
curl -i -H 'Host: 5chan.bso.limo' http://127.0.0.1:8787/
```

The gateway listens on plain HTTP. In production it sits behind TLS termination (Cloudflare or a
reverse proxy) with a wildcard certificate for `*.bso.limo`. A wildcard does not cover
`docs.5chan.bso.limo`; subnames need their own certificate coverage.

At startup every reachable RPC must report `CHAIN_ID` and the registry must implement
`contenthash`, or the process exits. Unreachable RPCs are skipped with a warning.

## Publishing a site

Add the build to IPFS, keep it pinned, then set the record from the name's owner wallet:

```bash
npm run contenthash -- <cid> 5chan.bso
```

It prints the token ID and bytes for `setContenthash(uint256 tokenId, bytes hash)` on
[`0x85085e9074542F7608D6B54F1151448f0f54b011`](https://etherscan.io/address/0x85085e9074542F7608D6B54F1151448f0f54b011).
Empty bytes clear the record. Setting the record does not pin anything: the gateway can only serve
blocks someone keeps available.

## Testing against a mainnet fork

```bash
anvil --fork-url https://ethereum-rpc.publicnode.com --port 8545
```

Impersonate the owner of a name with `cast rpc anvil_impersonateAccount <owner>`, call
`setContenthash` with `cast send --unlocked`, and start the gateway with
`RPC_URLS=http://127.0.0.1:8545`.

## Operator notes

- `BLOCKLIST_FILE` lists names and CIDs to refuse, reloaded on `SIGHUP`. A refusal is a 451, never
  reported as a missing record.
- BSIP-21 recommends a Public Suffix List entry for `bso.limo` so sites can't share cookies across
  names. Sites must still treat subnames under them as other parties.
- Keep administrative services off `bso.limo`.

## License

GPL-3.0-or-later
