import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';

/**
 * Servidor do dashboard (estáticos + snapshot + SSE de eventos).
 * Usado pelo dashboard.mjs (somente visualização) e pelo flow.mjs
 * (com onStop: botão "interromper tudo"). Porta avança em EADDRINUSE.
 */
export function startServer({ root, store, flow, projectDir, onStop = null, port = 4173, attempt = 0, openBrowser = true }) {
  const DIR = path.join(root, 'dashboard');
  const eventsFile = path.join(store.stateDir, 'events.jsonl');
  const state = { running: false };

  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

  const fileSize = () => {
    try {
      return fs.statSync(eventsFile).size;
    } catch {
      return 0;
    }
  };

  const tailEvents = (n) => {
    try {
      return fs
        .readFileSync(eventsFile, 'utf8')
        .trim()
        .split('\n')
        .slice(-n)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  };

  const handler = (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (file, mime) => {
      res.setHeader('content-type', mime);
      res.end(fs.readFileSync(path.join(DIR, file)));
    };

    if (url.pathname === '/' || url.pathname === '/index.html') return send('index.html', MIME['.html']);
    if (url.pathname === '/style.css') return send('style.css', MIME['.css']);
    if (url.pathname === '/app.js') return send('app.js', MIME['.js']);

    if (url.pathname === '/api/snapshot') {
      let entrega = null;
      try {
        entrega = fs.readFileSync(path.join(store.stateDir, 'entrega.md'), 'utf8');
      } catch {}
      res.setHeader('content-type', 'application/json');
      return res.end(
        JSON.stringify({
          flow,
          registry: store.registry(),
          project: projectDir,
          events: tailEvents(400),
          entrega,
          canStop: !!onStop,
          running: state.running,
        })
      );
    }

    if (url.pathname === '/api/stop' && req.method === 'POST' && onStop) {
      onStop();
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ ok: true }));
    }

    if (url.pathname === '/api/events') {
      res.setHeader('content-type', 'text/event-stream');
      res.setHeader('cache-control', 'no-store');
      res.write('retry: 1000\n\n');
      let offset = fileSize();
      const timer = setInterval(() => {
        const size = fileSize();
        if (size < offset) offset = 0; // arquivo arquivado (reset) ou recriado
        if (size > offset) {
          const fd = fs.openSync(eventsFile, 'r');
          const chunk = Buffer.alloc(size - offset);
          fs.readSync(fd, chunk, 0, chunk.length, offset);
          fs.closeSync(fd);
          offset = size;
          for (const line of chunk.toString('utf8').split('\n')) {
            if (line.trim()) {
              try {
                res.write(`data: ${line}\n\n`);
              } catch {}
            }
          }
        }
      }, 250);
      res.on('close', () => clearInterval(timer));
      return;
    }

    res.statusCode = 404;
    res.end('not found');
  };

  const server = http.createServer(handler);
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempt < 10) {
      startServer({ root, store, flow, projectDir, onStop, port: port + 1, attempt: attempt + 1, openBrowser }).then(resolveFn, rejectFn);
    } else rejectFn(err);
  });
  let resolveFn, rejectFn;
  const ready = new Promise((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  server.listen(port, () => {
    if (openBrowser) {
      const url = `http://localhost:${port}`;
      const cmd =
        process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
      try {
        exec(cmd, { windowsHide: true }, () => {});
      } catch {}
    }
    resolveFn({ port, server, state });
  });
  return ready;
}