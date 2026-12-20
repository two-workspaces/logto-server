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
