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
# Keep the release reference outside the synced OneDrive checkout.
mirror="$out/release.git"
git init --bare -q "$mirror"
git --git-dir="$mirror" fetch --no-tags "$url" "refs/heads/$branch:refs/heads/release"
rev=$(git --git-dir="$mirror" rev-parse --verify 'refs/heads/release^{commit}')
remote_tree=$(git --git-dir="$mirror" rev-parse --verify "$rev^{tree}")
local_tree=$(git rev-parse --verify 'HEAD^{tree}')
if [[ "$remote_tree" != "$local_tree" ]]; then
 echo "GitHub $rev differs from the local release. No deployment or overwrite."
 exit 1
fi
echo "Verified GitHub release $rev"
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
COPYFILE_DISABLE=1 tar --no-xattrs -C "$out" -czf - update install initial.patch | ssh -o StrictHostKeyChecking=yes -o ServerAliveInterval=20 root@74.50.81.213 "set -e; umask 077; mkdir -p /root/nexus-updates; cd /root/nexus-updates; tar -xzf -; bash install $rev"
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
