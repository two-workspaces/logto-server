#!/bin/sh
# Railway start for Logto: railway/prepare.mjs checks the variables, creates or upgrades the
# database and (in the Console service) the administrator, then Logto itself starts.
# prepare.mjs never returns when something is wrong: it serves a page that says what to fix.
set -eu
cd /etc/logto
node railway/prepare.mjs
cd packages/core
NODE_ENV=production exec node .
