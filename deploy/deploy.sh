#!/usr/bin/env bash
# Deploys this repo's committed HEAD to the bso.limo host (docs/DEPLOY.md). The host builds the
# gateway image and restarts the stack; the running stack keeps serving if the build fails.
#
# Usage: deploy/deploy.sh root@<host>
set -euo pipefail

target=${1:?usage: deploy/deploy.sh user@host}
repo=$(cd "$(dirname "$0")/.." && pwd)
remote=/opt/bso-website-gateway

if [ -n "$(git -C "$repo" status --porcelain)" ]; then
  echo "Deploying committed HEAD only; these uncommitted changes are left out:" >&2
  git -C "$repo" status --short >&2
fi
echo "Deploying bso-website-gateway $(git -C "$repo" rev-parse --short HEAD) to $target"

ssh "$target" "test -f $remote/.env || { echo 'Create $remote/.env first (docs/DEPLOY.md).' >&2; exit 1; }
rm -rf $remote/src.next && mkdir -p $remote/src.next"
git -C "$repo" archive HEAD | ssh "$target" "tar -x -C $remote/src.next"
ssh "$target" "set -e
cd $remote
touch blocklist.txt tunnel.env
# kubo-init.sh is bind-mounted, so compose does not see it change; Kubo runs it on start.
init_changed=1
cmp -s src/deploy/kubo-init.sh src.next/deploy/kubo-init.sh && init_changed=0
rm -rf src && mv src.next src
cp src/deploy/compose.yml compose.yml
docker compose build
docker compose up -d
if [ \$init_changed = 1 ]; then docker compose restart kubo; fi
docker image prune -f >/dev/null
docker compose ps"
