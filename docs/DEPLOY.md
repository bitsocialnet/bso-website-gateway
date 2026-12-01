# Deploying bso.limo

bso.limo runs on the Forge RPC host (`ssh forge-rpc`, Debian 13) as its own compose project in
`/opt/bso-website-gateway`, separate from `/opt/forge-rpc`. Three containers:

- `gateway`: this repo, built on the host. Published on `127.0.0.1:8787` for local checks only.
- `kubo`: its own Kubo 0.43.1 and volume, swarm on port 4501 (Forge's Kubo has 4001). Its gateway
  and API ports are not published. `deploy/kubo-init.sh` sets the `localhost` subdomain gateway,
  public DHT plus the Bitsocial HTTP routers, and the swarm port on every start.
- `cloudflared`: the Cloudflare Tunnel that carries `bso.limo` and `*.bso.limo` to `gateway:8787`.
  The host opens no web port.

Docker publishes 4501 itself, so ufw rules do not gate it.

## Files on the host

`/opt/bso-website-gateway/.env` (never commit or print):

```
BASE_DOMAIN=bso.limo
RPC_URLS=https://ethereum-rpc.publicnode.com,https://eth.drpc.org
ABUSE_CONTACT=abuse@bitsocialforge.com
COMPOSE_PROFILES=tunnel
```

`tunnel.env` holds `TUNNEL_TOKEN=<token>` for the tunnel named `bso-website-gateway`. Without
`COMPOSE_PROFILES=tunnel`, cloudflared is not started.

`blocklist.txt` lists refused names and CIDs (see `.env.example`). After editing it:

```bash
docker compose kill -s HUP gateway
```

## Deploy

From a checkout, with the change committed:

```bash
deploy/deploy.sh root@159.195.210.230
```

The host gets `git archive HEAD`, builds the image and runs `docker compose up -d`. A failed build
leaves the running containers alone. Roll back by deploying the previous commit.

## Cloudflare

- Zone `bso.limo` (Free plan). Universal SSL covers `bso.limo` and `*.bso.limo` only, so subnames
  such as `docs.5chan.bso.limo` fail TLS at the edge until deeper certificates are added.
- Tunnel `bso-website-gateway` (ID `648aa839-9468-46e9-a9b4-531270fecb19`), created in the
  dashboard. Its ingress is local, in `deploy/cloudflared.yml` (`bso.limo` and `*.bso.limo` to
  `http://gateway:8787`); the tunnel has no public hostnames in the dashboard, and adding any there
  would replace the local rules. The tunnel keeps the visitor's Host header, which is all the
  gateway routes on.
- DNS: proxied CNAMEs `bso.limo` and `*.bso.limo` to `648aa839-9468-46e9-a9b4-531270fecb19.cfargotunnel.com`.
- Redirect rule "bso.limo: HTTP to HTTPS": `(not ssl)` → 301 to `https://` + host + path, query kept.
- Browser Cache TTL must stay "Respect existing headers": the gateway's `max-age` is the name's
  remaining cache time (at most 300 s, BSIP-21).

## Checks

```bash
curl -s -H 'Host: bso.limo' http://127.0.0.1:8787/health
```

```bash
docker compose ps
```

```bash
curl -sI https://bso.limo/
```

## Pinning a site

Sites are only as available as their blocks. To keep one served from this host:

```bash
docker compose exec kubo ipfs pin add --progress <cid>
```
