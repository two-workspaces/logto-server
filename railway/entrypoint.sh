#!/bin/sh
# Railway start for Logto: railway/prepare.mjs checks the variables, creates or upgrades the
# database and (in the Console service) the administrator, then Logto itself starts.
# prepare.mjs never returns when something is wrong: it serves a page that says what to fix.
#
# Logto 1.47 exits when Postgres closes its connections (an unhandled 'error' on an idle pool
# client), which happens at every Postgres redeploy or restart. Instead of leaving that to
# Railway's restart policy (10 tries, then the service stays down), this loop waits for Postgres
# with the "starting" page and starts Logto again.
set -u
cd /etc/logto

child=
stop() {
  [ -n "$child" ] && kill -TERM "$child" 2>/dev/null && wait "$child"
  exit 0
}
trap stop TERM INT

# LOGTO_MEMORY_LOG_SECONDS=60 prints the container's memory every minute: what Logto itself holds
# (anon), the file cache Railway's graph also counts, and how often the container reached its
# limit. Railway slows a full container down (memory.high, 7/8 of the limit) before it kills a process.
if [ -n "${LOGTO_MEMORY_LOG_SECONDS:-}" ] && [ -r /sys/fs/cgroup/memory.stat ]; then
  (while sleep "$LOGTO_MEMORY_LOG_SECONDS"; do
    awk -v cur="$(cat /sys/fs/cgroup/memory.current)" -v peak="$(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0)" \
        -v ev="$(tr '\n' ' ' < /sys/fs/cgroup/memory.events)" \
      '$1=="anon"{a=$2} $1=="file"{f=$2} END{printf "[railway] memory MB: current %d, peak %d, anon %d, file cache %d; events: %s\n", cur/1048576, peak/1048576, a/1048576, f/1048576, ev}' \
      /sys/fs/cgroup/memory.stat
  done) &
fi

# Node sizes its heap by the machine, not by what Logto needs, and collects garbage late. The
# JavaScript heap is held to 45% of the service's memory (192 MB to 1 GB; 512 MB with no limit),
# which leaves room for the rest of the process at 0.5 GB. LOGTO_HEAP_MB sets it by hand.
# railway/wasm-gc.cjs frees the memory of password checks, which Node doesn't count (see there).
heap=${LOGTO_HEAP_MB:-}
if [ -z "$heap" ]; then
  limit=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo max)
  case "$limit" in
    ''|max) heap=512 ;;
    *) heap=$(( limit / 1048576 * 9 / 20 )); [ "$heap" -lt 192 ] && heap=192; [ "$heap" -gt 1024 ] && heap=1024 ;;
  esac
fi
logto_node_options="--require /etc/logto/railway/wasm-gc.cjs --max-old-space-size=$heap ${NODE_OPTIONS:-}"
[ -n "${LOGTO_MEMORY_LOG_SECONDS:-}" ] && logto_node_options="--require /etc/logto/railway/memlog.cjs $logto_node_options"
echo "[railway] Logto heap limit ${heap} MB"

pause=2
while :; do
  node railway/prepare.mjs &
  child=$!
  wait "$child" || exit 1
  started=$(date +%s)
  (cd packages/core && NODE_ENV=production NODE_OPTIONS="$logto_node_options" exec node .) &
  child=$!
  wait "$child"
  code=$?
  child=
  # Quick repeated exits back off up to a minute; a run of 10 minutes or more resets the pause.
  if [ $(( $(date +%s) - started )) -ge 600 ]; then pause=2; else pause=$(( pause * 2 > 60 ? 60 : pause * 2 )); fi
  echo "[railway] Logto exited with code $code; checking the database and starting it again in ${pause}s"
  sleep "$pause"
done
