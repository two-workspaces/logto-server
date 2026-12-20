// A plain page on $PORT that says what is wrong, instead of a crash loop.
// final: true  -> 200 on every path, so Railway keeps the deploy and the page stays readable.
// final: false -> "starting": 503 on the health path, so Railway waits for Logto itself.
import http from 'node:http';

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const serve = (port, healthPath, { title, lines, final }) => {
  const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">${final ? '' : '<meta http-equiv="refresh" content="10">'}
<title>${escape(title)}</title>
<style>
body{font:16px/1.55 system-ui,sans-serif;margin:0;background:#f6f5fb;color:#1c1a29}
main{max-width:640px;margin:12vh auto;padding:0 24px}
h1{font-size:22px;margin:0 0 16px}
p{margin:0 0 12px;white-space:pre-wrap;word-break:break-word}
small{color:#6b6880}
</style></head>
<body><main><h1>${escape(title)}</h1>
${lines.map((l) => `<p>${escape(l)}</p>`).join('\n')}
<p><small>Logto on Railway. Details are in this service's deploy logs.</small></p>
</main></body></html>`;
  const server = http.createServer((req, res) => {
    const path = (req.url || '/').split('?')[0];
    const status = !final && path === healthPath ? 503 : 200;
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
    res.end(req.method === 'HEAD' ? undefined : page);
  });
  server.keepAliveTimeout = 5000;
  server.on('error', (error) => console.log('[railway] notice page:', error.message));
  server.listen(port);
  return server;
};
