#!/bin/sh
# Runs inside the Kubo container before every daemon start (the image runs /container-init.d/*.sh).
set -e

# The gateway asks for <cid>.ipfs.localhost. Kubo's implicit localhost gateway answers only
# trustless requests (406), so declare it with full responses. Kubo's ports are never published;
# only the gateway container reaches them.
ipfs config --json Gateway.PublicGateways '{"localhost":{"Paths":["/ipfs"],"UseSubdomains":true,"DeserializedResponses":true}}'
ipfs config --json Gateway.NoDNSLink true
# Subdomain hosts already keep /routing/v1 inside the site; nothing here needs the API at all.
ipfs config --json Gateway.ExposeRoutingAPI false
# Cloudflare turns range requests on files over 5 GiB into full downloads.
ipfs config Gateway.MaxRangeRequestFileSize 5GiB

# Websites may be announced on the public DHT (ordinary IPFS publishers) or only to the Bitsocial
# HTTP routers (Bitsocial nodes), so use both. The router list matches pkc-js's defaults and
# forge-rpc-server's deploy/preview/kubo-routing.sh.
ipfs config Routing.Type auto
ipfs config --json Routing.DelegatedRouters '[
  "auto",
  "https://bsotracker.online",
  "https://peers.forumindex.com",
  "https://peers.pleb.bot",
  "https://peers.plebpubsub.xyz",
  "https://routerofbitsocial.xyz",
  "https://routing.lol"
]'

# Forge's Kubo already uses 4001 on this host.
ipfs config --json Addresses.Swarm '[
  "/ip4/0.0.0.0/tcp/4501",
  "/ip6/::/tcp/4501",
  "/ip4/0.0.0.0/udp/4501/quic-v1",
  "/ip4/0.0.0.0/udp/4501/quic-v1/webtransport",
  "/ip6/::/udp/4501/quic-v1",
  "/ip6/::/udp/4501/quic-v1/webtransport"
]'
