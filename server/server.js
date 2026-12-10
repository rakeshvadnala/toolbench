#!/usr/bin/env node
/* Toolbench optional server.
   Serves the static app and a small, read-only API for the OpenAI Key Inventory.
   The static app works without it; only the inventory needs it.

   Environment:
     OPENAI_ADMIN_KEY         OpenAI Admin API key (required for the inventory). Never sent to the browser.
     OPENAI_PROJECT_ID        Default project ID (proj_...). The UI may override it per request.
     TOOLBENCH_ACCESS_TOKEN   Token the browser must send (Authorization: Bearer ...) to read metadata.
                              Without it the API refuses every metadata request (fails closed).
     HOST / PORT              Bind address, default 127.0.0.1:8787.
     OPENAI_BASE_URL          Override for tests only (must be HTTPS unless localhost).
     TOOLBENCH_RATE_LIMIT     API requests per minute per client, default 30.
     OPENAI_ALLOWED_PROJECT_IDS  Optional comma-separated allowlist of projects the UI may query.

   No dependencies: Node 18+ built-ins only. */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createAdminClient, AdminApiError, MESSAGES } = require('./openai-admin');

const ROOT = path.resolve(__dirname, '..');
const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json'
};

function createRateLimiter(perMinute) {
  const buckets = new Map();
  return function allow(id, now = Date.now()) {
    let b = buckets.get(id);
    if (!b || now - b.start >= 60000) { b = { start: now, count: 0 }; buckets.set(id, b); }
    b.count++;
    if (buckets.size > 10000) for (const [k, v] of buckets) if (now - v.start >= 60000) buckets.delete(k);
    return b.count <= perMinute ? { ok: true } : { ok: false, retryAfter: Math.ceil((b.start + 60000 - now) / 1000) };
  };
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function createServer(opts = {}) {
  const env = Object.assign({}, process.env, opts.env || {});
  const accessToken = env.TOOLBENCH_ACCESS_TOKEN || '';
  const defaultProject = env.OPENAI_PROJECT_ID || '';
  const adminKey = env.OPENAI_ADMIN_KEY || '';
  // Optional authorization scope: which projects token holders may read. Default: the default project plus any the UI names.
  const allowedProjects = (env.OPENAI_ALLOWED_PROJECT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const client = createAdminClient({ adminKey, baseUrl: env.OPENAI_BASE_URL || undefined, fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs });
  const allow = createRateLimiter(parseInt(env.TOOLBENCH_RATE_LIMIT || '30', 10) || 30);
  const log = opts.log || ((line) => process.stdout.write(line + '\n'));

  function send(res, status, body, headers) {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, Object.assign({
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY'
    }, headers || {}));
    res.end(data);
  }
  function fail(res, status, code, message, headers) { send(res, status, { error: { code, message } }, headers); }

  async function handleApi(req, res, url) {
    if (req.method !== 'GET') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'Only read-only requests are supported.', { Allow: 'GET' });
    // Same-origin only: browsers send Origin on cross-site fetches; reject any that is not this host.
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) return fail(res, 403, 'CROSS_ORIGIN', 'Cross-origin requests are not allowed.');
    const rl = allow(req.socket.remoteAddress || 'unknown');
    if (!rl.ok) return fail(res, 429, 'RATE_LIMITED', 'Too many requests. Wait a moment and try again.', { 'Retry-After': String(rl.retryAfter) });

    if (url.pathname === '/api/health') {
      return send(res, 200, { ok: true, openaiConfigured: !!adminKey, accessControlConfigured: !!accessToken });
    }
    if (!accessToken) return fail(res, 503, 'ACCESS_NOT_CONFIGURED', 'The server has no TOOLBENCH_ACCESS_TOKEN set, so metadata access is disabled.');
    const auth = req.headers.authorization || '';
    const m = /^Bearer\s+(.+)$/i.exec(auth);
    if (!m || !safeEqual(m[1].trim(), accessToken)) return fail(res, 401, 'UNAUTHORIZED', 'Missing or wrong access token.', { 'WWW-Authenticate': 'Bearer' });
    if (!adminKey) return fail(res, 503, 'NOT_CONFIGURED', MESSAGES.NOT_CONFIGURED);

    if (url.pathname === '/api/openai/config') return send(res, 200, { projectId: defaultProject || null });
    const projectId = url.searchParams.get('project_id') || defaultProject;
    if (!projectId) return fail(res, 400, 'PROJECT_REQUIRED', 'No project ID given and OPENAI_PROJECT_ID is not set on the server.');
    if (allowedProjects.length && !allowedProjects.includes(projectId)) return fail(res, 403, 'PROJECT_NOT_ALLOWED', 'This server is not configured to show keys for that project.');
    if (url.pathname === '/api/openai/keys') {
      const r = await client.listProjectKeys(projectId);
      return send(res, 200, { projectId, fetchedAt: Math.floor(Date.now() / 1000), pages: r.pages, truncated: r.truncated, keys: r.keys });
    }
    const km = /^\/api\/openai\/keys\/([^/]+)$/.exec(url.pathname);
    if (km) {
      let keyId;
      try { keyId = decodeURIComponent(km[1]); } catch (e) { return fail(res, 400, 'INVALID_KEY_ID', MESSAGES.INVALID_KEY_ID); }
      const key = await client.getProjectKey(projectId, keyId);
      return send(res, 200, { projectId, fetchedAt: Math.floor(Date.now() / 1000), key });
    }
    return fail(res, 404, 'NOT_FOUND', 'Unknown API route.');
  }

  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
    let rel = url.pathname === '/' ? '/index.html' : url.pathname;
    // Only top-level app files: no dotfiles, no subfolders (server code, tests, .git stay private).
    if (!/^\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(rel)) { res.writeHead(404); return res.end('Not found'); }
    const type = STATIC_TYPES[path.extname(rel).toLowerCase()];
    if (!type) { res.writeHead(404); return res.end('Not found'); }
    const file = path.join(ROOT, rel);
    fs.readFile(file, (e, buf) => {
      if (e) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
  }

  return http.createServer(async (req, res) => {
    const started = Date.now();
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); return res.end(); }
    res.on('finish', () => {
      // Path only: query strings and headers are never logged.
      if (url.pathname.startsWith('/api/')) log(`${new Date().toISOString()} ${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`);
    });
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
    try { await handleApi(req, res, url); }
    catch (e) {
      if (e instanceof AdminApiError) {
        const h = e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : undefined;
        return fail(res, e.status, e.code, e.message, h);
      }
      log(`${new Date().toISOString()} internal error on ${url.pathname}: ${e && e.name}`);
      return fail(res, 500, 'INTERNAL', 'Something went wrong on the server.');
    }
  });
}

if (require.main === module) {
  const host = process.env.HOST || '127.0.0.1';
  const port = parseInt(process.env.PORT || '8787', 10);
  const srv = createServer();
  srv.listen(port, host, () => {
    const s = (v) => (v ? 'set' : 'NOT SET');
    process.stdout.write(`Toolbench on http://${host}:${port}\n` +
      `  OPENAI_ADMIN_KEY: ${s(process.env.OPENAI_ADMIN_KEY)}  OPENAI_PROJECT_ID: ${process.env.OPENAI_PROJECT_ID || 'NOT SET'}  TOOLBENCH_ACCESS_TOKEN: ${s(process.env.TOOLBENCH_ACCESS_TOKEN)}\n`);
  });
}

module.exports = { createServer, createRateLimiter };
