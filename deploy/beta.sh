#!/usr/bin/env bash
# Dedicated VPS only. Run from the unpacked release as root.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
base=/opt/sout
envfile=/etc/sout/production.env
action=${1:-deploy}
[[ $EUID = 0 && ( $action = deploy || $action = rollback || $action = check ) ]] || exit 2
for tool in systemctl curl flock npm pg_dump pg_restore caddy; do command -v "$tool" >/dev/null; done
[[ $(stat -c '%u:%a' "$envfile") = 0:600 ]] || { echo 'Require root:root 0600 production.env'; exit 1; }
exec 9>/run/sout-release.lock
flock -n 9
install -d -m 755 "$base" "$base/releases"
install -d -m 700 "$base/backups"
tmp=$(mktemp -d)
trap 'rm -f "$tmp/Caddyfile"; rmdir "$tmp"' EXIT
/usr/bin/node deploy/preflight.js "$envfile" "$tmp/Caddyfile"
caddy validate --config "$tmp/Caddyfile" --adapter caddyfile
[[ $action != check ]] || exit 0
id -u sout >/dev/null 2>&1 || useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin sout
stamp=$(date -u +%Y%m%dT%H%M%SZ)-$$
old=$(readlink -e "$base/current" || true)
if [[ $action = rollback ]]; then
  target=$(readlink -e "$base/previous")
  [[ $target == "$base/releases/"* && -f $target/index.js ]]
else
  target="$base/releases/$stamp"
  mkdir "$target"
  cp -R src migrations public deploy index.js package.json package-lock.json "$target/"
  [[ ! -e $target/.env && -z $(find "$target" -type l -print -quit) ]]
  (cd "$target"; npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
  chmod -R u=rwX,go=rX "$target"
fi
# Read public hostnames only. Never source the secrets file in a shell.
studio=$(sed -n 's/^PUBLIC_ORIGIN=//p' "$envfile")
hooks=$(sed -n 's/^WEBHOOK_PUBLIC_ORIGIN=//p' "$envfile")
probe() {
  local url=$1 host=${1#https://}
  shift
  curl -s --max-time 6 --resolve "${host%%/*}:443:127.0.0.1" -o /dev/null -w '%{http_code}' "$@" "$url"
}
activate() {
  local release=$1
  /usr/bin/node "$release/deploy/preflight.js" "$envfile" "$tmp/Caddyfile" || return 1
  caddy validate --config "$tmp/Caddyfile" --adapter caddyfile || return 1
  ln -sfn "$release" "$base/current" || return 1
  install -m 644 "$release/deploy/sout.service" /etc/systemd/system/sout.service || return 1
  install -m 644 "$tmp/Caddyfile" /etc/caddy/Caddyfile || return 1
  systemctl daemon-reload || return 1
  systemctl reset-failed sout.service 2>/dev/null || true
  systemctl enable sout.service caddy.service || return 1
  systemctl start sout.service || return 1
  systemctl restart caddy.service || return 1
  for _ in {1..45}; do
    if [[ $(probe "$studio/readyz") = 200 && $(probe "$hooks/readyz") = 404 &&
      $(probe "$hooks/webhooks/ba9chich/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" -X POST) = 415 ]]; then
      return 0
    fi
    sleep 2
  done
  return 1
}
if [[ -n $old && -f $old/index.js ]]; then
  systemctl stop sout.service
  backup="$base/backups/$stamp.dump"
  if ! /usr/bin/node deploy/backup.js "$backup" || ! pg_restore --list "$backup" >/dev/null; then
    systemctl start sout.service
    exit 1
  fi
fi
if ! activate "$target"; then
  echo 'Release failed readiness. Stopping the failed worker.'
  systemctl stop sout.service || true
  if [[ -n $old && -f $old/index.js ]]; then activate "$old" || echo 'Recovery failed. Check the last known good environment.'; fi
  exit 1
fi
if [[ -n $old && -f $old/index.js && $old != "$target" ]]; then ln -sfn "$old" "$base/previous"; fi
echo 'Sout ready. Both HTTPS routes passed.'
