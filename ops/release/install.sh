#!/bin/bash
set -euo pipefail
umask 077
pkg=$PWD
cd /root/nexus
node -e 'if(!require("node:module").registerHooks || !globalThis.WebSocket)process.exit(1)'
test "$(df -Pk . | awk 'END{print $4}')" -gt 150000 || { echo 'Insufficient free space';exit 1; }
pm2 jlist |node -e 'const jobs=JSON.parse(require("fs").readFileSync(0,"utf8"));const web=jobs.filter(p=>p.name==="nexus");if(web.length!==1||web[0].pm2_env.pm_cwd!=="/root/nexus"||jobs.some(p=>p.name==="nexus-worker"&&p.pm2_env.status==="online"))throw Error("Check active PM2 jobs before installing")'
backup=$(mktemp -d /root/nexus-backup.XXXXXX)
echo "Backup $backup"
mkdir "$backup/original" "$backup/stage"
cp -a tools js capital server tests package.json deriv index.html "$backup/stage/"
cd "$backup/stage"
git apply --check "$pkg/update.patch"
git apply "$pkg/update.patch"
node "$pkg/adapt.cjs"
for f in ops/runtime/*.mjs js/{app,shared,pages,vps-bridge,ws}.js capital/js/{app,capi}.js server/_lib/{account,capital}.js vps/control.js tools/devserver.mjs;do node --check "$f";done
node tests/recovery.test.mjs
node tests/runtime-smoke.mjs capital
node tests/runtime-smoke.mjs binary
node tests/vps.test.mjs
cd /root/nexus
files=(tools/devserver.mjs js/landing-admin.js js/app.js js/pages.js js/shared.js js/ws.js capital/js/app.js capital/js/capi.js index.html deriv/index.html capital/index.html server/_lib/account.js server/_lib/capital.js)
added=(ops/runtime vps js/vps-bridge.js)
for f in "${added[@]}";do test ! -e "$f" || { echo "Existing $f - stopping before overwrite";exit 1; };done
cp -ap --parents "${files[@]}" "$backup/original/"
mkdir -p ops
rollback(){
 trap - ERR
 echo "Restoring $backup"
 for f in "${files[@]}";do cp -p "$backup/original/$f" "$f";done
 for f in "${added[@]}";do if test -e "$f";then mv "$f" "$backup/$(basename "$f").failed"; fi;done
 pm2 restart nexus >/dev/null
 exit 1
}
trap rollback ERR
for f in "${added[@]}" "${files[@]}";do cp -a "$backup/stage/$f" "$f";done
NEXUS_VPS=1 NEXUS_WORKER_STATUS_FILE=/var/lib/nexus/controllers/binary-health.json pm2 restart nexus --update-env >/dev/null
base=http://127.0.0.1:3000
curl --retry 8 --retry-connrefused --retry-delay 1 --max-time 5 -fsS "$base/capital/" -o /dev/null
curl -fsS --max-time 8 "$base/deriv/" -o /dev/null
test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/vps/")" = 404
test "$(curl -sS -D "$backup/headers" --max-time 8 -o /dev/null -w '%{http_code}' "$base/api/vps")" = 403
grep -iq '^x-nexus-instance:' "$backup/headers"
trap - ERR
if pm2 jlist|node -e 'const p=JSON.parse(require("fs").readFileSync(0,"utf8")).find(x=>x.name==="nexus-worker");process.exit(p?.pm2_env.status==="errored"&&JSON.stringify(p.pm2_env.args).includes("/root/nexus/server/deriv/worker.js")?0:1)';then pm2 delete nexus-worker >/dev/null;fi
pm2 save >/dev/null
systemctl is-enabled pm2-root || echo 'Check PM2 startup unit'
grep -i '^x-nexus-instance:' "$backup/headers"
echo 'Nexus VPS installed. No trading session started.'
