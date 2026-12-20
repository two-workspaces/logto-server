// Loaded into Logto with --require. Logto checks passwords with hash-wasm's argon2Verify, which
// creates a fresh WebAssembly memory of about 8 MB for every check. Node frees those only in a full
// garbage collection, and it doesn't count them when deciding to collect, so under sign-in traffic
// they pile up: about 8 MB per sign-in, 250 MB within two minutes at one sign-in a second, until a
// 0.5 GB service hit its limit and stalled. This runs a full collection once the process has grown
// by LOGTO_GC_STEP_MB (64) since the last one, which frees them.
const step = Number(process.env.LOGTO_GC_STEP_MB || 64) * 1048576;
if (step > 0 && require('node:worker_threads').isMainThread) {
  require('node:v8').setFlagsFromString('--expose-gc');
  const gc = require('node:vm').runInNewContext('gc');
  let base = process.memoryUsage.rss();
  setInterval(() => {
    const rss = process.memoryUsage.rss();
    if (rss > base + step) {
      gc();
      base = process.memoryUsage.rss();
    } else if (rss < base) {
      base = rss;
    }
  }, 1000).unref();
}
