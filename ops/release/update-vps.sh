#!/bin/bash
set -euo pipefail
umask 077
base=/root/nexus-updates
app=/root/nexus
branch=arena/623ca354-nexusgpt
mkdir -p "$base"
exec 9>"$base/lock"
flock -n 9
cd "$base"
test -d source.git || git init -q --bare source.git
repo(){ git --git-dir="$base/source.git" "$@"; }
export GIT_TERMINAL_PROMPT=0
repo fetch -q --no-tags https://github.com/veyrondeejay-ctrl/NexusGPT.git "refs/heads/$branch:refs/heads/release"
next=$(repo rev-parse refs/heads/release)
if [[ -n ${1:-} && $next != "$1" ]]; then echo 'Unexpected GitHub revision'; exit 1; fi
old=
if test -f revision; then old=$(cat revision); fi
if test -n "$old"; then repo merge-base --is-ancestor "$old" "$next"; fi
[[ "$old" != "$next" ]] || exit 0
idle(){
 if compgen -G '/var/lib/nexus/controllers/*.sealed' >/dev/null; then
  echo 'Update deferred. Stop both sessions in admin before updating.'
  exit 75
 fi
}
if [[ -z ${1:-} ]]; then idle; fi
test "$(df -Pk . | awk 'END{print $4}')" -gt 180000
work=$(mktemp -d "$base/stage.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
if test -z "$old"; then
 test "$next" = "${1:-}"
 cp "$base/initial.patch" "$work/update"
else
repo diff --binary --no-renames "$old" "$next" -- js capital deriv crypto css assets ops/runtime vps server tools index.html privacy.html terms.html manifest.webmanifest > "$work/update"
repo diff --exit-code --quiet "$old" "$next" -- package.json package-lock.json || { echo 'Dependency change needs review'; exit 1; }
fi
mkdir "$work/app"
cd "$app"
for path in js capital deriv crypto css assets ops server vps tools package.json index.html privacy.html terms.html manifest.webmanifest; do
 if test -e "$path"; then cp -a "$path" "$work/app/"; fi
done
cd "$work/app"
# These paths predate the VPS install and may already include upstream fixes.
if test -z "$old"; then
 baseline=6a15dab8d57e73b23620c22b429d68aea0d45a0e
 mkdir -p "$work/a" "$work/b"
 for f in js/gate.js server/_lib/store.js server/_lib/sync.js; do
  test -f "$f" && test ! -L "$f" || exit 1
  mkdir -p "$work/a/${f%/*}" "$work/b/${f%/*}"
  cp -p "$f" "$work/a/$f"
  cp -p "$f" "$work/b/$f"
  repo show "$baseline:$f" > "$work/base"
  repo show "$next:$f" > "$work/incoming"
  if cmp -s "$f" "$work/incoming"; then
   echo "Already current: $f"
  elif git merge-file -p "$f" "$work/base" "$work/incoming" > "$work/merged"; then
   cat "$work/merged" > "$work/b/$f"
   echo "Merged: $f"
  else
   rc=$?
   if ((rc>127)); then exit "$rc"; fi
   echo "Conflicting VPS customizations retained: $f (review required)"
   echo "$f" >> "$work/retained"
  fi
 done
 # Only regenerate these three hunks. Other paths must still apply cleanly.
 awk '/^diff --git /{skip=($3=="a/js/gate.js" || $3=="a/server/_lib/store.js" || $3=="a/server/_lib/sync.js")} !skip' "$work/update" > "$work/adjusted"
 (cd "$work"; git diff --no-index --no-prefix --binary a b >> adjusted || test "$?" = 1)
 mv "$work/adjusted" "$work/update"
fi
if test -s "$work/update"; then git apply --check "$work/update"; git apply "$work/update"; fi
repo archive "$next" tests tools/devserver.mjs | tar -xf -
find js capital/js ops/runtime server vps -type f \( -name '*.js' -o -name '*.mjs' \) -print0 | xargs -0 -n1 node --check
node --test tests/{vps-access,remote-status,recovery.test,vps.test,shared.lease.test,devserver.resilience.test,sync.api.test,deriv.socket.test}.mjs
cd "$app"
repo archive "$next" ops/release/feed-check.mjs | tar -xf - -C "$work/app"
timeout 30 node "$work/app/ops/release/feed-check.mjs" || echo 'Feed check unavailable'
if [[ -n ${1:-} ]]; then
 for ((i=0;i<90;i++)); do
  compgen -G '/var/lib/nexus/controllers/*.sealed' >/dev/null || break
  if ((i%6==0)); then
   echo 'Waiting for Stop in the admin dashboard. Paused sessions still manage positions.'
   for p in binary capital; do
    if test -f "/var/lib/nexus/controllers/$p.sealed"; then echo "Saved session: $p"; fi
   done
  fi
  sleep 10
 done
fi
idle
if test -s "$work/update"; then
 git apply --check "$work/update"
 cp "$work/update" "$base/last.patch"
 git apply "$work/update"
 rollback(){
  trap - ERR
  git apply -R "$base/last.patch"
  pm2 restart nexus >/dev/null
  echo 'Rolled back';exit 1
 }
 trap rollback ERR
 pm2 restart nexus >/dev/null
 url=http://127.0.0.1:3000
 curl --retry 10 --retry-delay 1 --retry-connrefused --max-time 10 -fsS "$url/" -o /dev/null
 test "$(curl -sS -D "$work/headers" -o /dev/null -w '%{http_code}' "$url/api/vps")" = 403
 grep -i '^x-nexus-instance:' "$work/headers"
 test "$(curl -sS -o /dev/null -w '%{http_code}' "$url/api/vps-page/index.html")" = 404
 trap - ERR
fi
if test -s "$work/retained"; then
 cp "$work/retained" "$base/retained-files"
 echo 'VPS-specific files kept unchanged. See /root/nexus-updates/retained-files'
fi
echo "$next" > "$base/revision.tmp"
mv "$base/revision.tmp" "$base/revision"
echo "Installed $next"
