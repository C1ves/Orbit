#!/bin/sh
# One-shot job in the PostgreSQL image. The app and database mount the result read-only.
set -eu
umask 077
cd /run/orbit

if [ -d keys ]; then
  for name in database mfa pi; do
    if [ ! -s "keys/$name" ]; then
      echo "Orbit 密钥卷不完整，请从同一份备份恢复 keys 卷。" >&2
      exit 1
    fi
  done
  exit 0
fi
# A missing volume during an upgrade must never silently replace encryption keys.
if [ -n "$(ls -A /var/lib/postgresql)" ]; then
  echo "发现已有数据库，请先恢复原有 keys 卷。未生成新密钥。" >&2
  exit 1
fi

temp=$(mktemp -d .init.XXXXXXXX)
trap 'rm -f "$temp/database" "$temp/mfa" "$temp/pi"; rmdir "$temp" 2>/dev/null || true' EXIT
openssl rand -hex 32 > "$temp/database"
openssl rand -base64 32 > "$temp/mfa"
openssl rand -base64 32 > "$temp/pi"
# UID 1000 is the unprivileged node account. The official PostgreSQL entrypoint
# reads POSTGRES_PASSWORD_FILE before switching to the postgres account.
chown -R 1000:1000 "$temp"
mv -T "$temp" keys
trap - EXIT
