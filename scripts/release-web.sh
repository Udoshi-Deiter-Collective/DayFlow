#!/usr/bin/env bash
# Puts a finished build of the web app, and the server that hands it out, into the folder of the
# live site. A build in a checkout never changes the live site; only this does.
#
#   scripts/release-web.sh            shows what would change
#   scripts/release-web.sh --go       backs up, copies, restarts and checks
#
# Run it in the checkout or worktree whose `pnpm build` should go live.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
live=${DAYFLOW_WEB_LIVE:-/srv/dayflow-web}
backup=${DAYFLOW_WEB_BACKUPS:-$HOME/backups/dayflow-web}/$(date +%Y-%m-%d-%H%M%S)
port=${DAYFLOW_WEB_PORT:-4180}

cd "$root"
bundle() {
  pnpm --filter @dayflow/web exec vite build --config server.bundle.config.ts --logLevel warn \
    --outDir "$root/apps/web/.server-dist" --emptyOutDir
  cp apps/web/.server-dist/server.mjs "$1"
}

if [ "${1:-}" != --go ]; then
  node scripts/deploy-web-dist.mjs --from apps/web/dist --to "$live/dist" --backup "$backup/dist"
  bundle /dev/null
  cmp -s apps/web/.server-dist/server.mjs "$live/server/apps/web/server.mjs" ||
    echo 'The web server changes too.'
  exit 0
fi

mkdir -p "$backup"
cp -a "$live/server" "$backup/server"
node scripts/deploy-web-dist.mjs --from apps/web/dist --to "$live/dist" --backup "$backup/dist" --go

# One file with everything in it, so it needs no node_modules beside it.
bundle "$live/server/apps/web/.server.new.mjs"
mv "$live/server/apps/web/.server.new.mjs" "$live/server/apps/web/server.mjs"

sudo -A systemctl restart dayflow-web
wanted=$(cat apps/web/dist/version.json)
for _ in $(seq 10); do
  sleep 1
  [ "$(curl -fsS "http://127.0.0.1:$port/version.json" 2>/dev/null)" = "$wanted" ] && {
    echo "Live: $wanted. The old version is in $backup"
    exit 0
  }
done
echo "FAIL: the site does not answer with $wanted. The old version is in $backup" >&2
exit 1
