import { createServer } from 'node:http';
import { hash } from './auth.js';
import { check, Problem } from './config.js';
import { path, receive, PaymentValidationError } from './ba9chich.js';

const maxBody = 16 * 1024;
async function body(req) {
  check(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '') &&
    !req.headers['content-encoding'], 'JSON required', 415);
  check(!(Number(req.headers['content-length']) > maxBody), 'Body too large', 413);
  const chunks = [];
  let size = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length;
    check(size <= maxBody, 'Body too large', 413);
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

// Dedicated loopback server. No Express fallback, redirects, cookies, static files or Socket.IO.
export function receiver(db, cfg, notify) {
  let reset = 0, requests = 0;
  const counts = new Map();
  const server = createServer({ requestTimeout: 10000, headersTimeout: 8000, maxHeaderSize: 16384 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      if (Date.now() >= reset) {
        counts.clear();
        requests = 0;
        reset = Date.now() + 60000;
      }
      check(++requests <= 600, 'Rate limited', 429);
      const route = cfg.hosted ? req.url : req.url.split('?', 1)[0];
      const token = route.slice(path.length);
      check(req.method === 'POST' && route.startsWith(path) && /^[\w-]{43}$/.test(token), 'Unavailable', 404);
      const digest = hash(token);
      const count = (counts.get(digest) || 0) + 1;
      counts.set(digest, count);
      check(count <= 90, 'Rate limited', 429);
      const raw = await body(req);
      const owner = await receive(db, { token, raw, rawHeaders: req.rawHeaders }, cfg);
      res.writeHead(200).end();
      notify(owner);
    } catch (error) {
      if (res.headersSent) return;
      req.resume();
      const http = error instanceof Problem ? error.status : 503;
      res.writeHead(http, { Connection: 'close' }).end();
      // Never log a request, error message, stack, input value or URL.
      if (error instanceof PaymentValidationError || http === 413 || http === 415) {
        const detail = error instanceof PaymentValidationError ? error.diagnostic :
          { field: 'body', expected: http === 413 ? 'at most 16 KiB' : 'unencoded application/json' };
        console.warn(JSON.stringify({ event: 'ba9chich_validation_failed', http, ...detail }));
      }
    }
  });
  server.on('upgrade', (_, socket) => socket.destroy());
  server.on('connect', (_, socket) => socket.destroy());
  return server;
}
