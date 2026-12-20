// Loaded into Logto with --require when LOGTO_MEMORY_LOG_SECONDS is set: prints how Node's memory
// splits (JavaScript heap, buffers, the rest) next to the container figures from entrypoint.sh.
const seconds = Number(process.env.LOGTO_MEMORY_LOG_SECONDS);
if (seconds > 0 && require('node:worker_threads').isMainThread) {
  const mb = (n) => Math.round(n / 1048576);
  const read = (f) => { try { return require('node:fs').readFileSync(f, 'utf8').trim(); } catch { return '?'; } };
  console.log(`[railway] kernel ${read('/proc/sys/kernel/osrelease')}, transparent huge pages: ${read('/sys/kernel/mm/transparent_hugepage/enabled')}, defrag: ${read('/sys/kernel/mm/transparent_hugepage/defrag')}`);
  setInterval(() => {
    const r = read('/proc/self/smaps_rollup').split('\n').filter((l) => /^(Rss|Anonymous|AnonHugePages|Private_Dirty|Swap):/.test(l)).map((l) => l.replace(/\s+/g, ' ').replace(' kB', 'k')).join(', ');
    console.log(`[railway] smaps: ${r}`);
  }, seconds * 1000).unref();
  setInterval(() => {
    const m = process.memoryUsage();
    const h = require('node:v8').getHeapStatistics();
    console.log(`[railway] node MB: rss ${mb(m.rss)}, heap used ${mb(m.heapUsed)} of ${mb(m.heapTotal)} (limit ${mb(h.heap_size_limit)}), external ${mb(m.external)}, array buffers ${mb(m.arrayBuffers)}, handles ${process._getActiveHandles().length}, threads ${require('node:fs').readdirSync('/proc/self/task').length}, cpus ${require('node:os').availableParallelism()}`);
  }, seconds * 1000).unref();
}
