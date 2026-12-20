// Local test web server. Serves the same routes on 127.0.0.1 and on localhost, which Chrome
// treats as two different sites: the test extension has access to the first one only.
import { createServer } from 'node:http';

/** @param {Map<string, {type: string, body: Buffer | string, headers?: Record<string,string>}>} routes */
export function startServer(routes) {
  /** @type {string[]} */
  const hits = [];
  /** @type {string[]} Cookie header of each /needs-cookie.png request */
  const cookies = [];
  let port = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    hits.push(url.pathname + url.search);
    if (url.pathname === '/redirect') { res.writeHead(302, { location: '/half.png' }); res.end(); return; }
    if (url.pathname === '/xredirect') { res.writeHead(302, { location: `http://localhost:${port}/cors-half.png` }); res.end(); return; }
    if (url.pathname === '/too-large') {
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(200 * 1024 * 1024) });
      res.write(Buffer.alloc(1024));
      setTimeout(() => res.destroy(), 2000);
      return;
    }
    if (url.pathname === '/needs-cookie.png') {
      cookies.push(req.headers.cookie ?? '');
      const ok = /(?:^|; )session=yes(?:;|$)/.test(req.headers.cookie ?? '');
      const r = routes.get('/half.png');
      if (!ok || !r) { res.writeHead(403); res.end('no cookie'); return; }
      res.writeHead(200, { 'content-type': 'image/png' }); res.end(r.body); return;
    }
    const r = routes.get(url.pathname);
    if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': r.type, ...(r.headers ?? {}) });
    res.end(r.body);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, port, hits, cookies, close: () => new Promise((r) => server.close(() => r(undefined))) });
    });
  });
}
