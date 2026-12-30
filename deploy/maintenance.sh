#!/bin/bash
# Run through the Compose ops profile. No database credentials cross the host shell.
set +x
set -euo pipefail
umask 077
trap 'exit 1' HUP INT TERM
export PGUSER=orbit PGDATABASE=orbit PGCONNECT_TIMEOUT=5
files=/var/lib/orbit/files
keys=/run/orbit
data=/var/lib/postgresql

fail() { echo "$*" >&2; exit 1; }

check_keys() {
  grep -Eq '^[0-9a-f]{64}$' "$1/database" &&
    grep -Eq '^[A-Za-z0-9+/]{43}=$' "$1/mfa" &&
    grep -Eq '^[A-Za-z0-9+/]{43}=$' "$1/pi" &&
    ! cmp -s "$1/mfa" "$1/pi" || fail 'Orbit 密钥卷缺失或无效。'
}

# A restored version may reuse a blob. Include each referenced file once and
# check the actual bytes against the database, including previous versions.
check_files() {
  psql -XAtq -v ON_ERROR_STOP=1 -c \
    "SELECT DISTINCT CASE WHEN digest ~ '^[0-9a-f]{64}$' THEN digest || '  ' || storage ELSE 'invalid' END FROM file_versions ORDER BY 1" > "$1"
  if [[ -s $1 ]]; then
    (cd "$files" && sha256sum --status --strict -c "$1" 2>/dev/null) || fail '文件版本缺失或内容校验失败。'
  fi
}

case $1 in
backup)
  [[ $# == 1 ]] || fail '用法：docker compose run --rm backup'
  if RES_OPTIONS='attempts:1 timeout:1' getent ahosts app >/dev/null; then
    fail '请先执行 docker compose stop app，保持 db 运行。'
  fi
  check_keys "$keys/keys"
  export PGHOST=db
  PGPASSWORD=$(<"$keys/keys/database")
  export PGPASSWORD
  stage=$(mktemp -d /backups/.pending.XXXXXXXX)
  export stage
  trap 'rm -rf -- "$stage"' EXIT
  # Keep writes blocked even if another operator starts the app mid-backup.
  # SHARE is compatible with pg_dump and ordinary reads.
  psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SELECT format('LOCK TABLE public.%I IN SHARE MODE NOWAIT', tablename)
  FROM pg_tables WHERE schemaname='public' ORDER BY tablename \gexec
\! /bin/bash /maintenance.sh snapshot
ROLLBACK;
SQL
  [[ -f $stage/SHA256SUMS ]] || fail '备份未完成，请检查数据库、文件卷和剩余空间。'
  name="orbit-$(date -u +%Y%m%dT%H%M%SZ)-${stage##*.}"
  [[ ! -e /backups/$name ]] || fail '备份目录已存在。'
  mv -T "$stage" "/backups/$name"
  trap - EXIT
  echo "备份完成：.local/backups/$name（含密钥，请加密保管）"
  ;;

snapshot)
  cd "$stage"
  # Preserve issued grants, but never reactivate a pending device approval.
  pg_dump --lock-wait-timeout=10s --exclude-table-data=public.device_authorizations -Fc -f orbit.dump
  pg_restore --list orbit.dump >/dev/null
  check_files "$stage/versions"
  cut -c67- versions | tar -cf files.tar -C "$files" --verbatim-files-from -T -
  rm versions
  tar -cf keys.tar -C "$keys" keys
  sha256sum orbit.dump keys.tar files.tar > checksums
  mv checksums SHA256SUMS
  ;;

restore)
  [[ $# == 2 && $2 =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ ]] || fail '用法：docker compose run --rm restore 备份目录名'
  for volume in "$data" "$keys" "$files"; do
    first=$(find "$volume" -mindepth 1 -maxdepth 1 -print -quit)
    [[ -z $first ]] || fail '恢复仅限全新的空卷。已有数据，未执行恢复。'
  done
  cd "/backups/$2" || fail '找不到备份目录。'
  sha256sum orbit.dump keys.tar files.tar | cmp -s - SHA256SUMS || fail '备份不完整或校验不符。'
  pg_restore --list orbit.dump >/dev/null

  # init.sh refuses to generate keys on non-empty data. Publish keys last so
  # a failed or interrupted restore can never start as a working installation.
  mkdir "$data/.restoring"
  mkdir "$keys/.restoring"
  tar -xkf keys.tar -C "$keys/.restoring"
  check_keys "$keys/.restoring/keys"
  tar -xkf files.tar -C "$files"
  chown 1000:1000 "$files"

  export POSTGRES_USER=orbit POSTGRES_DB=orbit POSTGRES_PASSWORD_FILE="$keys/.restoring/keys/database"
  # The official image drops privileges. Leave PGDATA's parent traversable
  # by postgres and start away from the root-only backup directory.
  (cd / && umask 022 && exec docker-entrypoint.sh postgres -c listen_addresses=127.0.0.1) >/tmp/postgres.log 2>&1 &
  server=$!
  trap 'kill -INT "$server" 2>/dev/null || true; wait "$server" || true' EXIT
  # The entrypoint's transient initdb server listens only on a Unix socket.
  for ((i=0; i<120; i++)); do
    kill -0 "$server" 2>/dev/null || fail '临时数据库启动失败。'
    if pg_isready -h 127.0.0.1 -q; then break; fi
    sleep 1
  done
  ((i < 120)) || fail '临时数据库启动超时。'
  pg_restore --single-transaction -d orbit orbit.dump 2>/tmp/restore.log || fail '数据库恢复失败，请核对备份版本和磁盘空间。'
  check_files /tmp/versions
  gosu postgres pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null
  wait "$server"
  trap - EXIT
  rmdir "$data/.restoring"
  mv -T "$keys/.restoring/keys" "$keys/keys"
  rmdir "$keys/.restoring"
  echo '恢复完成，请执行 docker compose up -d --wait。'
  ;;
*) fail '请选择 backup 或 restore。' ;;
esac
