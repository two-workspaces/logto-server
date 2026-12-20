// Runs before Logto on every start, in both services of the template:
//   LOGTO_ROLE=core     the service people's apps talk to (ENDPOINT)
//   LOGTO_ROLE=console  the Admin Console (ADMIN_ENDPOINT)
// It checks the variables, creates or upgrades the database (one service at a time), and in the
// Console service creates the administrator from ADMIN_USERNAME / ADMIN_PASSWORD before anyone
// can reach the Console. Exits 0 when Logto may start. When something is wrong it serves a page
// that says what to fix instead of letting the service crash in a loop, and never returns.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import pg from 'pg';
import { argon2i, argon2Verify } from 'hash-wasm';

import { serve } from './notice.mjs';

const env = process.env;
const role = (env.LOGTO_ROLE || '').trim();
const port = Number(env.PORT || 3001);
const healthPath = '/oidc/.well-known/openid-configuration';
const cli = ['/etc/logto/packages/cli/bin/logto.js'];
const LOCK = 7_210_431_847; // pg_advisory_lock key: database setup, one service at a time

const log = (...a) => console.log('[railway]', ...a);
class Stop extends Error {
  constructor(title, lines) {
    super(title);
    this.lines = lines;
  }
}
// Thrown, so that locks are released and connections closed before the notice page takes over.
const stop = (title, ...lines) => {
  throw new Stop(title, lines);
};
let starting; // the "starting" page, while waiting for Postgres
let db;
const noticeInstead = async (error) => {
  const stopError = error instanceof Stop ? error : new Stop('Logto could not start', ['Something unexpected went wrong before Logto started. The deploy logs show what; a redeploy tries again.']);
  if (!(error instanceof Stop)) console.error(error);
  log(`${stopError.message}: ${stopError.lines.join(' ')}`);
  await db?.end().catch(() => {});
  if (starting) await new Promise((resolve) => starting.close(resolve));
  serve(port, healthPath, { title: stopError.message, lines: stopError.lines, final: true });
  await new Promise(() => {}); // serve until a redeploy
};


const main = async () => {
  // ---- 1. variables -------------------------------------------------------------------------------
  const httpsUrl = (name) => {
    const raw = (env[name] || '').trim();
    if (!raw) return [null, `${name} is empty.`];
    if (raw.includes('${{')) return [null, `${name} still holds a Railway reference that didn't resolve: ${raw}`];
    let u;
    try {
      u = new URL(raw);
    } catch {
      return [null, `${name} is not a URL: "${raw}". Use https://your-host, without a path.`];
    }
    if (!['https:', 'http:'].includes(u.protocol) || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash)
      return [null, `${name} must be https://your-host with no path: "${raw}".`];
    if (u.host.endsWith('.up.railway.app') && u.protocol !== 'https:')
      return [null, `${name} must start with https:// on Railway: "${raw}".`];
    return [u, null];
  };

  const problems = [];
  if (!['core', 'console'].includes(role)) problems.push(`LOGTO_ROLE must be core or console, not "${role}".`);
  const [endpoint, e1] = httpsUrl('ENDPOINT');
  const [adminEndpoint, e2] = httpsUrl('ADMIN_ENDPOINT');
  for (const e of [e1, e2]) if (e) problems.push(e);
  if (endpoint && adminEndpoint && endpoint.host === adminEndpoint.host)
    problems.push('ENDPOINT and ADMIN_ENDPOINT must be two different hosts: Logto tells the Console from your apps by the host name.');

  let dbUrl;
  try {
    dbUrl = new URL(env.DB_URL || '');
    if (!/^postgres(ql)?:$/.test(dbUrl.protocol)) throw new Error();
  } catch {
    problems.push('DB_URL is not a postgres:// URL. Set it to ${{Postgres.DATABASE_URL}}.');
  }

  if (env.SECRET_VAULT_KEK && Buffer.from(env.SECRET_VAULT_KEK, 'base64').length !== 32)
    problems.push('SECRET_VAULT_KEK must be 32 bytes in base64 (43 letters and digits work). Restore the generated value.');

  const pool = Number(env.DATABASE_POOL_SIZE || 10);
  if (!Number.isInteger(pool) || pool < 2 || pool > 40) problems.push(`DATABASE_POOL_SIZE must be a whole number from 2 to 40, not "${env.DATABASE_POOL_SIZE}".`);

  const username = (env.ADMIN_USERNAME || '').trim();
  const password = env.ADMIN_PASSWORD || '';
  if (role === 'console') {
    if (!/^[A-Z_a-z]\w*$/.test(username) || username.length > 128)
      problems.push(`ADMIN_USERNAME may hold only letters, digits and _, and must not start with a digit: "${username}".`);
    if (password.length < 8 || password.length > 256) problems.push('ADMIN_PASSWORD must be 8 to 256 characters long.');
  }

  const memoryMax = (() => {
    const raw = (() => { try { return fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim(); } catch { return 'max'; } })();
    return raw === 'max' ? Infinity : Number(raw);
  })();
  const floorMb = Number(env.LOGTO_MIN_MEMORY_MB || 400);
  if (memoryMax < floorMb * 1024 * 1024)
    problems.push(`This service has ${Math.round(memoryMax / 1048576)} MB of memory; Logto needs at least ${floorMb} MB. Raise the service's memory limit in its Settings.`);

  if (problems.length > 0) stop('Logto is not configured correctly', ...problems, 'Fix the variable in Railway; the service redeploys by itself.');

  // ---- 2. database ---------------------------------------------------------------------------------
  // While Postgres starts (first deploy, or a Postgres redeploy), answer with a "starting" page:
  // 503 on the health path, so Railway doesn't call this deploy healthy before Logto runs.
  starting = serve(port, healthPath, { title: 'Logto is starting', lines: ['Waiting for the database. This page refreshes by itself.'], final: false });

  const connect = async () => {
    const client = new pg.Client({ connectionString: env.DB_URL, connectionTimeoutMillis: 10_000 });
    client.on('error', (e) => log('database connection error:', e.message));
    await client.connect();
    return client;
  };

  for (let i = 0; ; i++) {
    try {
      db = await connect();
      break;
    } catch (error) {
      if (['28P01', '28000'].includes(error.code))
        stop('Logto cannot sign in to Postgres', `Postgres refused the user or password in DB_URL (${error.message}).`,
          'DB_URL should be ${{Postgres.DATABASE_URL}}. The database keeps the password it was created with, so a changed POSTGRES_PASSWORD on the Postgres service has to be changed back.');
      if (error.code === '3D000')
        stop('Logto cannot find its database', `${error.message}. Check the database name at the end of DB_URL.`);
      if (i === 0 || i % 6 === 0) log('waiting for Postgres:', error.code || '', error.message);
      if (i >= 60) stop('Logto cannot reach Postgres', `No answer from ${dbUrl.host} for 10 minutes (${error.message}).`, 'Check that the Postgres service is running and that DB_URL points to it.');
      await sleep(10_000);
    }
  }

  const run = (args, extraEnv = {}) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, args, { cwd: '/etc/logto', env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      const keep = (d) => { process.stdout.write(d); out = (out + d).slice(-4000); };
      child.stdout.on('data', keep);
      child.stderr.on('data', keep);
      child.on('close', (code) => resolve({ code, out }));
    });

  // Both services start together on a fresh deploy; seeding and upgrades must not run twice at once.
  await db.query('select pg_advisory_lock($1)', [LOCK]);
  try {
    const fresh = (await db.query("select to_regclass('public.logto_configs') is null as fresh")).rows[0].fresh;
    if (fresh) {
      log('empty database: creating Logto\'s tables');
      const seed = await run([...cli, 'db', 'seed', '--swe']);
      if (seed.code !== 0)
        stop('Logto could not create its database', 'The first setup failed and changed nothing (it runs in one transaction). The deploy logs show why; a redeploy tries again.');
      // Upstream lets anyone register in the default tenant until you change it. Here only the
      // administrator decides that: Console > Sign-in experience > Sign-up and sign-in.
      await db.query("update sign_in_experiences set sign_in_mode = 'SignIn' where tenant_id = 'default' and sign_in_mode = 'SignInAndRegister'");
      log('sign-up closed in the default tenant; open it in the Console when your app needs it');
    }
    const alter = await run([...cli, 'db', 'alteration', 'deploy', 'latest']);
    if (alter.code !== 0)
      stop('Logto could not upgrade its database', 'An alteration script failed. The ones before it are kept; the failed one rolled back unless its output says otherwise.',
        'The deploy logs show which one and why.',
        'To go back, redeploy the previous version of this template from its Deployments tab.');
    await db.query('create schema if not exists railway; create table if not exists railway.install (key text primary key, value text not null, updated_at timestamptz not null default now())');
  } finally {
    await db.query('select pg_advisory_unlock($1)', [LOCK]).catch(() => {});
  }

  // ---- 3. administrator (Console service only) ------------------------------------------------------
  const remember = (key, value) =>
    db.query('insert into railway.install (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()', [key, value]);
  const remembered = async (key) => (await db.query('select value from railway.install where key = $1', [key])).rows[0]?.value;
  const hash = (pw) => argon2i({ password: pw, salt: crypto.randomBytes(16), iterations: 8, parallelism: 1, memorySize: 8 * 1024, hashLength: 32, outputType: 'encoded' });

  // Upstream's own sign-up, done here against a Logto that listens on a port Railway doesn't route to,
  // so the Console never shows its "create the first account" page to anyone.
  const createFirstAdmin = async () => {
    const privatePort = port === 3190 ? 3191 : 3190;
    const base = `http://127.0.0.1:${privatePort}`;
    const child = spawn(process.execPath, ['.'], {
      cwd: '/etc/logto/packages/core',
      env: { ...env, NODE_ENV: 'production', PORT: String(privatePort), ADMIN_DISABLE_LOCALHOST: '1' },
      stdio: 'inherit',
    });
    let exited = false;
    child.on('exit', () => { exited = true; });
    try {
      for (let i = 0; ; i++) {
        if (exited) return 'Logto stopped while starting; see the deploy logs.';
        const ok = await fetch(`${base}/api/status`).then((r) => r.status === 204, () => false);
        if (ok) break;
        if (i > 180) return 'Logto did not start within 3 minutes.';
        await sleep(1000);
      }
      const jar = new Map();
      const call = async (method, path, body) => {
        const res = await fetch(base + path, {
          method,
          redirect: 'manual',
          headers: {
            'x-forwarded-host': adminEndpoint.host,
            'x-forwarded-proto': adminEndpoint.protocol.replace(':', ''),
            cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
            ...(body && { 'content-type': 'application/json' }),
          },
          body: body && JSON.stringify(body),
        });
        for (const c of res.headers.getSetCookie()) {
          const [kv] = c.split(';');
          const i = kv.indexOf('=');
          jar.set(kv.slice(0, i), kv.slice(i + 1));
        }
        const text = await res.text();
        let json;
        try { json = JSON.parse(text); } catch {}
        if (res.status >= 400) throw Object.assign(new Error(`${method} ${path}: ${res.status} ${json?.message || text.slice(0, 200)}`), { json });
        return json;
      };
      const verifier = crypto.randomBytes(32).toString('base64url');
      const query = new URLSearchParams({
        client_id: 'admin-console',
        redirect_uri: new URL('/console/callback', adminEndpoint).href,
        response_type: 'code',
        scope: 'openid offline_access profile',
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        state: crypto.randomBytes(12).toString('hex'),
      });
      let last;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          jar.clear();
          await call('GET', `/oidc/auth?${query}`);
          await call('PUT', '/api/experience', { interactionEvent: 'Register' });
          const { verificationId } = await call('POST', '/api/experience/verification/new-password-identity', {
            identifier: { type: 'username', value: username },
            password,
          });
          await call('POST', '/api/experience/identification', { verificationId });
          await call('POST', '/api/experience/submit');
          return null;
        } catch (error) {
          last = error;
          log(`creating the administrator, try ${attempt}:`, error.message);
          // A password Logto's policy refuses won't pass on a second try.
          if (error.json?.code?.startsWith('password.')) break;
          await sleep(5000);
        }
      }
      const detail = last.json?.code?.startsWith('password.')
        ? `Logto refused ADMIN_PASSWORD: ${last.json.message} Choose another one (at least 8 characters, not a known leaked password).`
        : `Logto answered: ${last.message}`;
      return detail;
    } finally {
      if (!exited) {
        child.kill('SIGTERM');
        for (let i = 0; i < 30 && !exited; i++) await sleep(500);
        if (!exited) child.kill('SIGKILL');
      }
    }
  };

  if (role === 'console') {
    await db.query('select pg_advisory_lock($1)', [LOCK]);
    try {
      const admins = Number((await db.query("select count(*) from users where tenant_id = 'admin' and is_suspended = false")).rows[0].count);
      if (admins === 0) {
        log(`creating the administrator "${username}"`);
        const failed = await createFirstAdmin();
        if (failed) stop('Logto could not create your administrator', failed, 'Nobody can sign in to the Console until this works; it is not open to strangers meanwhile.');
        await remember('admin_password', await hash(password));
        log('administrator created; the Console is sign-in only from now on');
      } else {
        // Upstream closes the Console's sign-up right after it creates the first account. Make
        // sure that happened, also when a redeploy cut the first start short at that moment.
        await db.query("update sign_in_experiences set sign_in_mode = 'SignIn' where tenant_id = 'admin' and sign_in_mode <> 'SignIn'");
        // A new ADMIN_PASSWORD in Railway resets the administrator's password at this start. A
        // password changed in the Console stays, as long as ADMIN_PASSWORD stays the same.
        const applied = await remembered('admin_password');
        const same = applied && (await argon2Verify({ password, hash: applied }).catch(() => false));
        if (!applied) {
          await remember('admin_password', await hash(password));
        } else if (!same) {
          const { rowCount } = await db.query(
            "update users set password_encrypted = $1, password_encryption_method = 'Argon2i', password_updated_at = now(), is_password_expired = false, updated_at = now() where tenant_id = 'admin' and username = $2",
            [await hash(password), username]
          );
          if (rowCount === 1) {
            // Also lift a lock-out from failed sign-ins in the Console.
            await db.query("delete from sentinel_activities where tenant_id = 'admin'");
            await remember('admin_password', await hash(password));
            log(`new ADMIN_PASSWORD applied to "${username}"`);
          } else {
            log(`ADMIN_PASSWORD changed, but the Console has no user named "${username}"; nothing reset. Set ADMIN_USERNAME to the administrator's current username.`);
          }
        }
      }
    } finally {
      await db.query('select pg_advisory_unlock($1)', [LOCK]).catch(() => {});
    }
  }

  await db.end();
  await new Promise((resolve) => starting.close(resolve));
  starting = undefined;
  log(`starting Logto (${role})`);
};

main().then(() => process.exit(0), noticeInstead);
