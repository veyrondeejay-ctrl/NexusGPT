#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
out=$(mktemp -d /tmp/nexus-notice.XXXXXX)
echo "Report $out/report.txt"
exec > >(tee "$out/report.txt") 2>&1
git diff 93b56db HEAD -- js/shared.js > "$out/notice.patch"
ssh -o StrictHostKeyChecking=yes root@74.50.81.213 'set -e; umask 077; d=$(mktemp -d /root/nexus-notice.XXXXXX); cat > "$d/notice.patch"; cd /root/nexus; git apply --check "$d/notice.patch"; cp -p js/shared.js "$d/shared.js"; git apply "$d/notice.patch"; node --check js/shared.js; pm2 restart nexus >/dev/null; curl --retry 8 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:3000/ -o /dev/null; echo "Notice updated; backup $d"' < "$out/notice.patch"
