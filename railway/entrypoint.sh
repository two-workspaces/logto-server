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

pause=2
while :; do
  node railway/prepare.mjs &
  child=$!
  wait "$child" || exit 1
  started=$(date +%s)
  (cd packages/core && NODE_ENV=production exec node .) &
  child=$!
  wait "$child"
  code=$?
  child=
  # Quick repeated exits back off up to a minute; a run of 10 minutes or more resets the pause.
  if [ $(( $(date +%s) - started )) -ge 600 ]; then pause=2; else pause=$(( pause * 2 > 60 ? 60 : pause * 2 )); fi
  echo "[railway] Logto exited with code $code; checking the database and starting it again in ${pause}s"
  sleep "$pause"
done
