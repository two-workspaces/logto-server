# Logto from its official image, pinned, with a thin start script for Railway.
# Bump the tag to upgrade: database alterations run on the next boot (railway/prepare.mjs).

# Only for its node binary, see below. Keep it on the Alpine release of Logto's image.
FROM node:26.15.1-alpine3.25 AS node

FROM svhd/logto:1.47.0

# Logto 1.47.0 ships Node 26.14.0. In every Node 26 before 26.15.1 a JSON body can corrupt the
# server's memory and run code (CVE-2026-143945), and Logto reads JSON from people who haven't
# signed in, so the official 26.15.1 binary replaces it. Drop this step and the node stage above
# once Logto's own image has Node 26.15.1 or newer (`node --version` in it).
COPY --from=node /usr/local/bin/node /usr/local/bin/node
ENV NODE_VERSION=26.15.1
RUN test "$(node --version)" = "v$NODE_VERSION"

COPY railway/ /etc/logto/railway/

# prepare.mjs uses the Postgres driver and Argon2 library that ship with Logto. Link them where
# Node finds them; the build fails here if an upgrade moves them.
RUN mkdir -p /etc/logto/railway/node_modules && cd /etc/logto/railway/node_modules && \
    ln -s "$(ls -d /etc/logto/node_modules/.pnpm/pg@*/node_modules/pg | sort -V | tail -1)" pg && \
    ln -s "$(ls -d /etc/logto/node_modules/.pnpm/hash-wasm@*/node_modules/hash-wasm | sort -V | tail -1)" hash-wasm && \
    cd /etc/logto/railway && node --input-type=module -e "await import('pg'); await import('hash-wasm')" && \
    chmod 0755 /etc/logto/railway/entrypoint.sh && \
    test -f /etc/logto/packages/cli/bin/logto.js && test -f /etc/logto/packages/core/build/index.js

# Settings that are the same for every deploy; the template's variables hold the rest.
#   TRUST_PROXY_HEADER       Railway's edge terminates https and sets X-Forwarded-Host/Proto
#   ADMIN_DISABLE_LOCALHOST  no second listener on 3002 and no localhost redirect URIs for the
#                            Console; each service listens on $PORT, and Logto tells the Console
#                            from the apps' endpoint by the host name
#   DATABASE_POOL_SIZE       Logto opens up to three pools of this size per service (shared,
#                            default tenant, admin tenant); 2 services x 3 x 10 stays under
#                            Postgres's 100 connections
ENV TRUST_PROXY_HEADER=1 \
    ADMIN_DISABLE_LOCALHOST=1 \
    DATABASE_POOL_SIZE=10 \
    NODE_ENV=production

ENTRYPOINT ["/etc/logto/railway/entrypoint.sh"]
CMD []
