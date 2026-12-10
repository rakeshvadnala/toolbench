// Integration tests for server/server.js against a local fake of the OpenAI Admin API.
// Synthetic credentials only; no request leaves 127.0.0.1. Run: node --test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server/server.js');

const ADMIN_KEY = 'sk-admin-TESTONLY-' + 'a'.repeat(32);
const ACCESS = 'test-access-token-123';
const PROJECT = 'proj_test123';
const NOW = Math.floor(Date.now() / 1000);

function mkKey(i, extra) {
  return Object.assign({
    object: 'organization.project.api_key', id: 'key_' + i, name: 'key ' + i, redacted_value: 'sk-proj-...' + String(i).padStart(4, '0'),
    created_at: NOW - i * 86400, last_used_at: null, status: 'active', owner_project_access: 'active', expires_at: null, deleted_at: null,
    owner: { type: 'user', user: { id: 'user_' + i, name: 'User ' + i, email: 'u' + i + '@example.test', role: 'member', created_at: NOW } },
    secret_value_should_never_pass: 'LEAK'
  }, extra);
}
const ALL = Array.from({ length: 230 }, (_, i) => mkKey(i + 1));

function listen(server) { return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))); }

let upstream, upstreamPort, mode = 'ok', seen = [];
test.before(async () => {
  upstream = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    seen.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), auth: req.headers.authorization });
    const json = (s, b, h) => { res.writeHead(s, Object.assign({ 'Content-Type': 'application/json' }, h)); res.end(JSON.stringify(b)); };
    if (req.headers.authorization !== 'Bearer ' + ADMIN_KEY || mode === '401') return json(401, { error: { message: 'Incorrect API key provided: ' + req.headers.authorization } });
    if (mode === '403') return json(403, { error: { message: 'insufficient permissions' } });
    if (mode === '429') return json(429, { error: { message: 'slow down' } }, { 'Retry-After': '7' });
    if (mode === '500') return json(500, { error: { message: 'boom' } });
    if (mode === 'timeout') return; // never answer
    const m = /^\/v1\/organization\/projects\/([^/]+)\/api_keys(?:\/([^/]+))?$/.exec(u.pathname);
    if (!m || m[1] !== PROJECT) return json(404, { error: { message: 'No such project' } });
    if (m[2]) {
      const k = ALL.find((x) => x.id === m[2]) || (m[2] === 'key_revoked' && u.searchParams.get('include_disabled') === 'true' ? mkKey(999, { id: 'key_revoked', status: 'inactive', deleted_at: NOW - 100 }) : null);
      return k ? json(200, k) : json(404, { error: { message: 'No such key' } });
    }
    const limit = +u.searchParams.get('limit') || 20;
    const after = u.searchParams.get('after');
    const start = after ? ALL.findIndex((x) => x.id === after) + 1 : 0;
    const data = ALL.slice(start, start + limit);
    json(200, { object: 'list', data, first_id: data[0] && data[0].id, last_id: data[data.length - 1] && data[data.length - 1].id, has_more: start + limit < ALL.length });
  });
  upstreamPort = await listen(upstream);
});
test.after(() => upstream.close());

async function withApp(env, fn) {
  const logs = [];
  const app = createServer({ env: Object.assign({ OPENAI_BASE_URL: `http://127.0.0.1:${upstreamPort}/v1`, TOOLBENCH_RATE_LIMIT: '1000' }, env), log: (l) => logs.push(l), timeoutMs: 300 });
  const port = await listen(app);
  const get = async (path, headers = {}, method = 'GET') => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers });
    const text = await r.text(); let body; try { body = JSON.parse(text); } catch (e) { body = text; }
    return { status: r.status, body, headers: r.headers };
  };
  try { await fn(get, logs); } finally { app.close(); }
}
const FULL = { OPENAI_ADMIN_KEY: ADMIN_KEY, OPENAI_PROJECT_ID: PROJECT, TOOLBENCH_ACCESS_TOKEN: ACCESS };
const AUTH = { Authorization: 'Bearer ' + ACCESS };

/* 7 + 13. Metadata integration and pagination */
test('lists every key across pages with status=all and owner_project_access=any', async () => {
  mode = 'ok'; seen = [];
  await withApp(FULL, async (get) => {
    const r = await get('/api/openai/keys', AUTH);
    assert.equal(r.status, 200);
    assert.equal(r.body.keys.length, 230); assert.equal(r.body.pages, 3); assert.equal(r.body.projectId, PROJECT);
    assert.equal(seen[0].query.status, 'all'); assert.equal(seen[0].query.owner_project_access, 'any'); assert.equal(seen[0].query.limit, '100');
    assert.equal(seen[1].query.after, 'key_100');
    assert.equal(seen[0].auth, 'Bearer ' + ADMIN_KEY, 'admin key goes upstream only');
    assert.ok(!JSON.stringify(r.body).includes(ADMIN_KEY), 'admin key never returned');
    assert.ok(!JSON.stringify(r.body).includes('LEAK'), 'unknown fields are stripped');
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });
});

/* 8 + 10. Retrieve one key including disabled / revoked */
test('retrieves a single key with include_disabled=true', async () => {
  mode = 'ok'; seen = [];
  await withApp(FULL, async (get) => {
    const r = await get('/api/openai/keys/key_revoked', AUTH);
    assert.equal(r.status, 200); assert.equal(r.body.key.status, 'inactive'); assert.ok(r.body.key.deleted_at);
    assert.equal(seen[0].query.include_disabled, 'true');
    const nf = await get('/api/openai/keys/key_missing', AUTH);
    assert.equal(nf.status, 404); assert.equal(nf.body.error.code, 'KEY_NOT_FOUND');
    const bad = await get('/api/openai/keys/' + encodeURIComponent('sk-proj-SECRET'), AUTH);
    assert.equal(bad.status, 400); assert.equal(bad.body.error.code, 'INVALID_KEY_ID');
    const proj = await get('/api/openai/keys?project_id=proj_other', AUTH);
    assert.equal(proj.status, 404); assert.equal(proj.body.error.code, 'PROJECT_NOT_FOUND');
    const badProj = await get('/api/openai/keys?project_id=../../x', AUTH);
    assert.equal(badProj.body.error.code, 'INVALID_PROJECT_ID');
    const pct = await get('/api/openai/keys/key_%E0%A4%A', AUTH);
    assert.equal(pct.status, 400); assert.equal(pct.body.error.code, 'INVALID_KEY_ID');
  });
  await withApp(Object.assign({}, FULL, { OPENAI_ALLOWED_PROJECT_IDS: PROJECT }), async (get) => {
    assert.equal((await get('/api/openai/keys', AUTH)).status, 200);
    const r = await get('/api/openai/keys?project_id=proj_other', AUTH);
    assert.equal(r.status, 403); assert.equal(r.body.error.code, 'PROJECT_NOT_ALLOWED');
  });
});

/* 12. Upstream failures map to safe messages */
test('upstream errors are mapped without leaking details', async () => {
  const cases = [['401', 502, 'INVALID_ADMIN_CREDENTIALS'], ['403', 403, 'INSUFFICIENT_PERMISSIONS'], ['429', 429, 'UPSTREAM_RATE_LIMITED'], ['500', 503, 'OPENAI_UNAVAILABLE'], ['timeout', 504, 'TIMEOUT']];
  await withApp(FULL, async (get) => {
    for (const [m, status, code] of cases) {
      mode = m;
      const r = await get('/api/openai/keys', AUTH);
      assert.equal(r.status, status, m); assert.equal(r.body.error.code, code, m);
      assert.ok(!JSON.stringify(r.body).includes(ADMIN_KEY) && !JSON.stringify(r.body).includes('Incorrect API key'), m + ' no leak');
      if (m === '429') assert.equal(r.headers.get('retry-after'), '7');
    }
    mode = 'ok';
  });
  await withApp({ OPENAI_ADMIN_KEY: 'sk-admin-wrong', TOOLBENCH_ACCESS_TOKEN: ACCESS, OPENAI_PROJECT_ID: PROJECT }, async (get) => {
    const r = await get('/api/openai/keys', AUTH);
    assert.equal(r.body.error.code, 'INVALID_ADMIN_CREDENTIALS');
  });
});

test('network failure is reported as such', async () => {
  const app = createServer({ env: Object.assign({}, FULL, { OPENAI_BASE_URL: 'http://127.0.0.1:1/v1' }), log: () => {} });
  const port = await listen(app);
  const r = await fetch(`http://127.0.0.1:${port}/api/openai/keys`, { headers: AUTH });
  assert.equal((await r.json()).error.code, 'NETWORK_ERROR');
  app.close();
});

test('access control: token required, fails closed, same-origin, read-only, rate limited', async () => {
  mode = 'ok';
  await withApp(FULL, async (get) => {
    assert.equal((await get('/api/openai/keys')).status, 401);
    assert.equal((await get('/api/openai/keys', { Authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await get('/api/openai/keys', Object.assign({ Origin: 'https://evil.test' }, AUTH))).status, 403);
    assert.equal((await get('/api/openai/keys', AUTH, 'DELETE')).status, 405);
    const h = await get('/api/health');
    assert.deepEqual(h.body, { ok: true, openaiConfigured: true, accessControlConfigured: true });
  });
  await withApp({ OPENAI_ADMIN_KEY: ADMIN_KEY, OPENAI_PROJECT_ID: PROJECT }, async (get) => {
    const r = await get('/api/openai/keys', AUTH);
    assert.equal(r.status, 503); assert.equal(r.body.error.code, 'ACCESS_NOT_CONFIGURED');
  });
  await withApp({ TOOLBENCH_ACCESS_TOKEN: ACCESS, OPENAI_PROJECT_ID: PROJECT }, async (get) => {
    assert.equal((await get('/api/openai/keys', AUTH)).body.error.code, 'NOT_CONFIGURED');
  });
  await withApp(Object.assign({}, FULL, { TOOLBENCH_RATE_LIMIT: '3' }), async (get) => {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await get('/api/health')).status);
    assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  });
});

test('static files: app files only, no traversal or private folders', async () => {
  await withApp(FULL, async (get) => {
    assert.equal((await get('/')).status, 200);
    assert.equal((await get('/credentials.js')).status, 200);
    for (const p of ['/server/server.js', '/../package.json', '/.git/config', '/test/server.test.js', '/%2e%2e/x', '/package.json', '/.env'])
      assert.equal((await get(p)).status, 404, p);
  });
});

/* 15. No raw credentials in logs */
test('logs contain method, path and status only', async () => {
  mode = 'ok';
  await withApp(FULL, async (get, logs) => {
    await get('/api/openai/keys?project_id=' + PROJECT, AUTH);
    await get('/api/openai/keys', { Authorization: 'Bearer ' + 'sk-proj-PASTEDSECRET' });
    mode = '401'; await get('/api/openai/keys', AUTH); mode = 'ok';
    const all = logs.join('\n');
    assert.ok(logs.length >= 3);
    for (const bad of [ADMIN_KEY, ACCESS, 'PASTEDSECRET', 'project_id=', 'Bearer']) assert.ok(!all.includes(bad), 'log leaked ' + bad);
  });
});
