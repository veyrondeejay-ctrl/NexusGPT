#!/bin/bash
set -euo pipefail
umask 077
pkg=$PWD
cd /root/nexus
backup=$(mktemp -d /root/nexus-admin-backup.XXXXXX)
echo "Backup $backup"
mkdir "$backup/original" "$backup/stage"
files=(index.html capital/index.html deriv/index.html js/vps-bridge.js js/landing-admin.js ops/runtime/http.mjs vps/control.js)
cp -a --parents "${files[@]}" "$backup/original/"
cp -a ops server vps js index.html capital deriv package.json "$backup/stage/"
cd "$backup/stage"
git apply --check "$pkg/admin.patch"
git apply "$pkg/admin.patch"
node "$PWD/tests/vps-access.mjs"
for f in js/vps-bridge.js js/landing-admin.js ops/runtime/http.mjs vps/control.js;do node --check "$f";done
cd /root/nexus
rollback(){
 trap - ERR
 for f in "${files[@]}";do cp -p "$backup/original/$f" "$f";done
 pm2 restart nexus >/dev/null
 echo 'Restored prior deployment';exit 1
}
trap rollback ERR
for f in "${files[@]}";do cp -p "$backup/stage/$f" "$f";done
pm2 restart nexus >/dev/null
base=http://127.0.0.1:3000
curl --retry 8 --retry-connrefused --retry-delay 1 -fsS "$base/" -o /dev/null
for url in /vps/ /vps/control.js /api/vps-page/ /api/vps-page/control.js;do
 test "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$base$url")" = 404
done
test "$(curl -sS -D "$backup/headers" -o /dev/null -w '%{http_code}' "$base/api/vps")" = 403
grep -i '^x-nexus-instance:' "$backup/headers"
trap - ERR
echo 'Local admin checks passed.'
