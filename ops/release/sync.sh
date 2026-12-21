#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
out=$(mktemp -d /tmp/nexus-sync.XXXXXX)
echo "Report $out/report.txt"
exec > >(tee "$out/report.txt") 2>&1
branch=arena/623ca354-nexusgpt
test "$(git branch --show-current)" = "$branch"
test -z "$(git status --porcelain)"
url=https://github.com/veyrondeejay-ctrl/NexusGPT.git
git fetch "$url" "$branch"
if git diff --quiet FETCH_HEAD HEAD; then
 rev=$(git rev-parse FETCH_HEAD)
else
 if git merge-base --is-ancestor FETCH_HEAD HEAD; then
  rev=$(git rev-parse HEAD)
 elif test "$(git rev-parse FETCH_HEAD)" = "f190d145dbf77767a1b6572aa3c44796bc76b564"; then
  rev=$(git -c user.name=Codex -c user.email=codex@localhost commit-tree HEAD^{tree} -p FETCH_HEAD -m 'Integrate VPS dashboard and trading recovery with lease updates')
 else
  echo 'GitHub changed. No overwrite.'; exit 1
 fi
 git push "$url" "$rev:refs/heads/$branch"
fi
git diff --binary c7f9c44 HEAD -- js capital ops/runtime vps server > "$out/initial.patch"
cp ops/release/update-vps.sh "$out/update"
cat > "$out/install" <<'REMOTE'
set -euo pipefail
umask 077
mkdir -p /root/nexus-updates
cd /root/nexus-updates
bash -n update
cat >/etc/systemd/system/nexus-update.service <<UNIT
[Unit]
Description=Check Nexus release branch
After=network-online.target
[Service]
Type=oneshot
Environment=PATH=$PATH
ExecStart=/bin/bash /root/nexus-updates/update
SuccessExitStatus=75
TimeoutStartSec=360
UNIT
cat >/etc/systemd/system/nexus-update.timer <<'UNIT'
[Unit]
Description=Check Nexus updates every five minutes
[Timer]
OnBootSec=3min
OnUnitInactiveSec=5min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
bash update "$1"
systemctl enable --now nexus-update.timer
systemctl is-active nexus-update.timer
pm2 save >/dev/null
systemctl is-enabled pm2-root
REMOTE
COPYFILE_DISABLE=1 tar -C "$out" -czf - update install initial.patch | ssh -o StrictHostKeyChecking=yes -o ServerAliveInterval=20 root@74.50.81.213 "set -e; umask 077; mkdir -p /root/nexus-updates; cd /root/nexus-updates; tar -xzf -; bash install $rev"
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
