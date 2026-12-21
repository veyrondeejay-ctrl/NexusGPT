#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
out=$(mktemp -d /tmp/nexus-deploy.XXXXXX)
echo "Report $out/report.txt"
exec > >(tee "$out/report.txt") 2>&1
mkdir "$out/pkg"
cp ops/release/{install.sh,adapt.cjs} "$out/pkg/"
git diff 6a15dab HEAD -- js/{landing-admin,app,pages,shared,vps-bridge,ws}.js capital/js/{app,capi}.js server/_lib/{account,capital}.js index.html deriv/index.html capital/index.html ops/runtime vps tests/{vps.test,vps-fixture,runtime-smoke,recovery.test}.mjs > "$out/pkg/update.patch"
test -s "$out/pkg/update.patch"
echo 'Checking and deploying Nexus. Tests take about 90 seconds.'
COPYFILE_DISABLE=1 tar -C "$out/pkg" -czf - install.sh adapt.cjs update.patch | ssh -o StrictHostKeyChecking=yes -o ServerAliveInterval=20 root@74.50.81.213 'set -e; cd "$(mktemp -d /root/nexus-release.XXXXXX)"; tar -xzf -; bash install.sh'
origin=https://74-50-81-213.sslip.io
instance(){ curl -sS --max-time 12 -D - -o /dev/null "$1/api/vps" | tr -d '\r' | awk 'tolower($1)=="x-nexus-instance:"{print $2}'; }
id=$(instance "$origin")
test -n "$id" && test "$id" = "$(instance http://localhost:3000)" || { echo 'Could not verify matching VPS and tunnel. Vercel unchanged.';exit 1; }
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
