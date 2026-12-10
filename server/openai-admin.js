/* OpenAI Admin API client: read-only project API key metadata.
   The Admin key is passed in by the caller (from the environment) and is only ever placed in the
   Authorization header of HTTPS requests to OpenAI. It is never logged or returned. */
'use strict';

const ID_PROJECT = /^proj_[A-Za-z0-9_-]{1,128}$/;
const ID_KEY = /^key_[A-Za-z0-9_-]{1,128}$/;
const MAX_PAGES = 50;          // 50 x 100 = 5000 keys
const PAGE_LIMIT = 100;

class AdminApiError extends Error {
  constructor(code, status, message, extra) { super(message); this.code = code; this.status = status; Object.assign(this, extra || {}); }
}

// User-facing messages: no upstream bodies, no credentials, no implementation details.
const MESSAGES = {
  INVALID_ADMIN_CREDENTIALS: 'OpenAI rejected the server\'s Admin API key. Check OPENAI_ADMIN_KEY on the server.',
  INSUFFICIENT_PERMISSIONS: 'The Admin API key does not have permission to read API keys for this project.',
  PROJECT_NOT_FOUND: 'OpenAI could not find that project. Check the project ID.',
  KEY_NOT_FOUND: 'OpenAI has no key with that ID in this project, or no longer retains its metadata.',
  UPSTREAM_RATE_LIMITED: 'OpenAI is rate limiting requests. Wait a moment and refresh.',
  OPENAI_UNAVAILABLE: 'The OpenAI API is unavailable right now. Try again later.',
  TIMEOUT: 'The request to OpenAI timed out.',
  NETWORK_ERROR: 'The server could not reach the OpenAI API.',
  BAD_RESPONSE: 'OpenAI returned a response the server could not read.',
  INVALID_PROJECT_ID: 'That is not a valid OpenAI project ID (expected proj_...).',
  INVALID_KEY_ID: 'That is not a valid OpenAI API key ID (expected key_...). Use the key ID, not the secret.',
  NOT_CONFIGURED: 'The OpenAI integration is not configured on the server.'
};
function err(code, status, extra) { return new AdminApiError(code, status, MESSAGES[code], extra); }

function createAdminClient({ adminKey, baseUrl = 'https://api.openai.com/v1', timeoutMs = 15000, fetchImpl = globalThis.fetch }) {
  const base = new URL(baseUrl);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !isLocal) throw new Error('OPENAI_BASE_URL must use HTTPS');
  const basePath = base.pathname.replace(/\/$/, '');

  async function call(path, query, notFoundCode) {
    if (!adminKey) throw err('NOT_CONFIGURED', 503);
    const url = new URL(base.origin + basePath + path);
    for (const [k, v] of Object.entries(query || {})) if (v != null) url.searchParams.set(k, String(v));
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + adminKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error'
      });
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw err('TIMEOUT', 504);
      throw err('NETWORK_ERROR', 502);
    }
    if (res.status === 401) throw err('INVALID_ADMIN_CREDENTIALS', 502);
    if (res.status === 403) throw err('INSUFFICIENT_PERMISSIONS', 403);
    if (res.status === 404) throw err(notFoundCode, 404);
    if (res.status === 429) {
      const ra = parseInt(res.headers.get('retry-after') || '', 10);
      throw err('UPSTREAM_RATE_LIMITED', 429, { retryAfter: isFinite(ra) ? ra : null });
    }
    if (res.status >= 500) throw err('OPENAI_UNAVAILABLE', 503);
    if (!res.ok) throw err('BAD_RESPONSE', 502);
    try { return await res.json(); } catch (e) { throw err('BAD_RESPONSE', 502); }
  }

  /** All keys in a project (active and inactive), following cursor pagination. */
  async function listProjectKeys(projectId) {
    if (!ID_PROJECT.test(projectId || '')) throw err('INVALID_PROJECT_ID', 400);
    const all = []; let after = null; let pages = 0; let truncated = false;
    for (;;) {
      const page = await call(`/organization/projects/${encodeURIComponent(projectId)}/api_keys`,
        { limit: PAGE_LIMIT, after, status: 'all', owner_project_access: 'any' }, 'PROJECT_NOT_FOUND');
      if (!page || !Array.isArray(page.data)) throw err('BAD_RESPONSE', 502);
      all.push(...page.data); pages++;
      const next = page.last_id || (page.data.length ? page.data[page.data.length - 1].id : null);
      if (!page.has_more || !next || next === after) break;
      if (pages >= MAX_PAGES) { truncated = true; break; }
      after = next;
    }
    return { keys: all.map(stripSecrets), pages, truncated };
  }

  /** One key by ID, including disabled / revoked keys. */
  async function getProjectKey(projectId, keyId) {
    if (!ID_PROJECT.test(projectId || '')) throw err('INVALID_PROJECT_ID', 400);
    if (!ID_KEY.test(keyId || '')) throw err('INVALID_KEY_ID', 400);
    const k = await call(`/organization/projects/${encodeURIComponent(projectId)}/api_keys/${encodeURIComponent(keyId)}`,
      { include_disabled: 'true' }, 'KEY_NOT_FOUND');
    if (!k || typeof k !== 'object' || !k.id) throw err('BAD_RESPONSE', 502);
    return stripSecrets(k);
  }

  return { listProjectKeys, getProjectKey };
}

// Pass through only documented metadata fields; anything else (including any value field) is dropped.
const ALLOWED = ['object', 'id', 'name', 'redacted_value', 'created_at', 'last_used_at', 'expires_at', 'deleted_at', 'status', 'owner_project_access', 'spend_limit'];
function stripSecrets(k) {
  const out = {};
  for (const f of ALLOWED) if (Object.prototype.hasOwnProperty.call(k, f)) out[f] = k[f];
  if (k.owner && typeof k.owner === 'object') {
    const o = { type: k.owner.type };
    const pick = (x) => x && typeof x === 'object' ? { id: x.id, name: x.name, email: x.email, role: x.role, created_at: x.created_at } : undefined;
    if (k.owner.user) o.user = pick(k.owner.user);
    if (k.owner.service_account) o.service_account = pick(k.owner.service_account);
    out.owner = o;
  }
  return out;
}

module.exports = { createAdminClient, AdminApiError, ID_PROJECT, ID_KEY, MESSAGES, stripSecrets };
