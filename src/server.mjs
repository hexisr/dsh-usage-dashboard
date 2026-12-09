import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PRICING, scanDshHome } from './scan.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const INDEX = join(HERE, '..', 'public', 'index.html');
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh');
const DISPLAY_HOME = DSH_HOME.startsWith(homedir()) ? '~' + DSH_HOME.slice(homedir().length) : DSH_HOME;
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3300);
const PRICING_FILE = process.env.PRICING_FILE || '';

function loadPricing() {
  if (!PRICING_FILE || !existsSync(PRICING_FILE)) return DEFAULT_PRICING;
  const user = JSON.parse(readFileSync(PRICING_FILE, 'utf8'));
  return {
    ...DEFAULT_PRICING,
    ...user,
    default: { ...DEFAULT_PRICING.default, ...(user.default || {}) },
    models: user.models || DEFAULT_PRICING.models,
  };
}

const pricing = loadPricing();
let cache = null;
let cacheAt = 0;

function getUsage(force = false) {
  const now = Date.now();
  if (!force && cache && now - cacheAt < 30_000) return cache;
  cache = scanDshHome(DSH_HOME, pricing, new Date());
  cacheAt = now;
  return cache;
}

const server = createServer((req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (url.pathname === '/api/usage') {
      const data = getUsage(url.searchParams.get('refresh') === '1');
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...data, dshHome: DISPLAY_HOME }));
      return;
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(readFileSync(INDEX));
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
  } catch (err) {
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[dsh-usage] http://${HOST}:${PORT}/`);
  console.log(`[dsh-usage] reading ${DSH_HOME}`);
});
