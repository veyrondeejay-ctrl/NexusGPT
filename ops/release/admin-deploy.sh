#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
out=$(mktemp -d /tmp/nexus-admin.XXXXXX)
echo "Report $out/report.txt"
exec > >(tee "$out/report.txt") 2>&1
mkdir "$out/pkg"
cp ops/release/admin-install.sh "$out/pkg/"
git diff 93b56db HEAD -- index.html capital/index.html deriv/index.html js/vps-bridge.js js/landing-admin.js ops/runtime/http.mjs vps/control.js tests/vps-access.mjs > "$out/pkg/admin.patch"
test -s "$out/pkg/admin.patch"
COPYFILE_DISABLE=1 tar -C "$out/pkg" -czf - admin-install.sh admin.patch | ssh -o StrictHostKeyChecking=yes root@74.50.81.213 'set -e; cd "$(mktemp -d /root/nexus-admin-release.XXXXXX)"; tar -xzf -; bash admin-install.sh'
origin=https://74-50-81-213.sslip.io
instance(){ curl -sS --max-time 12 -D - -o /dev/null "$1/api/vps" | tr -d '\r' | awk 'tolower($1)=="x-nexus-instance:"{print $2}'; }
id=$(instance "$origin")
test -n "$id" || { echo 'Could not verify matching VPS and tunnel. Vercel unchanged.';exit 1; }
site="$out/site"
mkdir -p "$site/.vercel"
cp "$HOME/NexusGPT-deploy/.vercel/project.json" "$site/.vercel/"
grep -q 'prj_vGoEQ6hasBgORzMdWvKQP9huKJDM' "$site/.vercel/project.json"
git archive HEAD assets capital crypto css deriv js index.html manifest.webmanifest privacy.html terms.html vercel.json | tar -xf - -C "$site"
cd "$site"
vercel deploy --prod --yes --scope veyron-2
test "$id" = "$(instance https://nexusfinal-jet.vercel.app)"
test "$(curl -LsS -o /dev/null -w '%{http_code}' https://nexusfinal-jet.vercel.app/vps/)" = 404
echo "Both dashboards verified on VPS $id"
for route in / /deriv/ /capital/; do
 curl -fsSL --retry 3 --retry-all-errors "https://nexusfinal-jet.vercel.app$route" > "$out/home.html"
 if grep -qi 'VPS control' "$out/home.html"; then echo 'Stale public page';exit 1;fi
done
echo 'Public navigation verified.'
