// Unit tests for credentials.js. Synthetic credentials only. Run: node --test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const C = require('../credentials.js');

const b64u = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const NOW = 1_800_000_000;
function unsignedJwt(payload, header = { alg: 'RS256', typ: 'JWT' }) {
  return `${b64u(header)}.${b64u(payload)}.${Buffer.from('fake-signature').toString('base64url')}`;
}
async function signedJwt(alg, payload, header = {}) {
  const params = {
    RS256: [{ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, { name: 'RSASSA-PKCS1-v1_5' }],
    PS256: [{ name: 'RSA-PSS', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, { name: 'RSA-PSS', saltLength: 32 }],
    ES256: [{ name: 'ECDSA', namedCurve: 'P-256' }, { name: 'ECDSA', hash: 'SHA-256' }],
    EdDSA: [{ name: 'Ed25519' }, { name: 'Ed25519' }]
  }[alg];
  const kp = await webcrypto.subtle.generateKey(params[0], true, ['sign', 'verify']);
  const input = `${b64u(Object.assign({ alg, typ: 'JWT' }, header))}.${b64u(payload)}`;
  const sig = Buffer.from(await webcrypto.subtle.sign(params[1], kp.privateKey, new TextEncoder().encode(input))).toString('base64url');
  const spki = Buffer.from(await webcrypto.subtle.exportKey('spki', kp.publicKey)).toString('base64');
  const pem = `-----BEGIN PUBLIC KEY-----\n${spki.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
  const jwk = await webcrypto.subtle.exportKey('jwk', kp.publicKey);
  return { token: `${input}.${sig}`, pem, jwk };
}

/* 1. Valid JWT */
test('valid JWT decodes with registered claims and active status', () => {
  const t = unsignedJwt({ iss: 'https://issuer.test', sub: 'user-1', aud: ['api'], iat: NOW - 60, nbf: NOW - 60, exp: NOW + 3600, jti: 'abc' });
  const j = C.parseJwt(t);
  assert.equal(j.alg, 'RS256'); assert.equal(j.typ, 'JWT');
  assert.equal(j.payload.iss, 'https://issuer.test');
  const ts = C.jwtTimeStatus(j.payload, NOW);
  assert.equal(ts.state, 'active'); assert.equal(ts.remainingSec, 3600);
  assert.equal(C.formatDuration(3600), '1h');
  assert.equal(C.formatTimestamp(0), '1970-01-01T00:00:00Z');
});

/* 2. Expired JWT, and not-yet-valid */
test('expired and not-yet-valid JWTs', () => {
  assert.equal(C.jwtTimeStatus({ exp: NOW - 1 }, NOW).state, 'expired');
  assert.equal(C.jwtTimeStatus({ nbf: NOW + 100, exp: NOW + 200 }, NOW).state, 'not-yet-valid');
  assert.equal(C.jwtTimeStatus({ sub: 'x' }, NOW).state, 'no-expiry');
  assert.match(C.jwtTimeStatus({ exp: NOW * 1000 }, NOW).warnings[0], /milliseconds/);
});

/* 3. Custom claims and scopes */
test('custom claims and scopes are separated', () => {
  const j = C.parseJwt(unsignedJwt({ sub: 's', scope: 'read write', scp: ['admin'], tenant: 't1', 'https://x.test/role': 'r' }));
  assert.deepEqual(Object.keys(j.custom).sort(), ['https://x.test/role', 'tenant']);
  assert.deepEqual(C.scopeList(j.scopes).sort(), ['admin', 'read', 'write']);
});

/* 4. Malformed JWT */
test('malformed JWTs give user-safe errors', () => {
  const codes = (t) => { try { C.parseJwt(t); return 'ok'; } catch (e) { return e.code; } };
  assert.equal(codes('abc.def'), 'MALFORMED');
  assert.equal(codes('eyJhbGciOiJIUzI1NiJ9.###.x'), 'BAD_PAYLOAD');
  assert.equal(codes('bm90LWpzb24.e30.x'), 'BAD_HEADER');
  assert.equal(codes('a.b.c.d.e'), 'ENCRYPTED');
  assert.equal(codes('eyJ hbGc.e30.x'), 'MALFORMED');
  assert.equal(codes(''), 'EMPTY');
});

test('signature verification: RS256, PS256, ES256, EdDSA with PEM, JWK and JWKS', async () => {
  for (const alg of ['RS256', 'PS256', 'ES256', 'EdDSA']) {
    const { token, pem, jwk } = await signedJwt(alg, { sub: alg }, { kid: 'k1' });
    assert.equal((await C.verifyJwtSignature(token, pem)).valid, true, alg + ' pem');
    assert.equal((await C.verifyJwtSignature(token, JSON.stringify(jwk))).valid, true, alg + ' jwk');
    assert.equal((await C.verifyJwtSignature(token, JSON.stringify({ keys: [Object.assign({ kid: 'k1' }, jwk)] }))).valid, true, alg + ' jwks');
    // Tampered payload fails
    const parts = token.split('.'); parts[1] = b64u({ sub: 'attacker' });
    assert.equal((await C.verifyJwtSignature(parts.join('.'), pem)).valid, false, alg + ' tamper');
  }
});

test('verification refuses HMAC, none, wrong key type and private keys', async () => {
  const hs = unsignedJwt({}, { alg: 'HS256' });
  await assert.rejects(C.verifyJwtSignature(hs, '{"kty":"oct","k":"c2VjcmV0"}'), { code: 'HMAC' });
  const none = `${b64u({ alg: 'none' })}.${b64u({})}.`;
  assert.equal((await C.verifyJwtSignature(none, 'x')).valid, false);
  const { token } = await signedJwt('RS256', {});
  const { jwk: ecJwk } = await signedJwt('ES256', {});
  await assert.rejects(C.verifyJwtSignature(token, JSON.stringify(ecJwk)), { code: 'KEY_MISMATCH' });
  await assert.rejects(C.verifyJwtSignature(token, '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----'), { code: 'BAD_KEY' });
  const { token: kidTok, jwk } = await signedJwt('RS256', {}, { kid: 'nope' });
  await assert.rejects(C.verifyJwtSignature(kidTok, JSON.stringify({ keys: [Object.assign({ kid: 'other' }, jwk)] })), { code: 'KID_NOT_FOUND' });
});

/* 5. OpenAI project key prefix + other OpenAI prefixes */
test('OpenAI key prefixes are identified as opaque, non-decodable secrets', () => {
  const fake = 'sk-proj-' + 'A1b2C3d4'.repeat(12);
  const r = C.detectCredential(fake);
  assert.equal(r.status, 'recognized'); assert.equal(r.provider, 'OpenAI');
  assert.equal(r.credentialType, 'Project API key'); assert.equal(r.prefix, 'sk-proj-');
  assert.equal(r.format, 'Opaque / Non-JWT'); assert.equal(r.decodable, false);
  assert.equal(r.classification, 'Secret credential');
  assert.ok(!r.createdAt && !r.expiresAt, 'no metadata invented from the key string');
  assert.equal(C.detectCredential('sk-svcacct-' + 'x'.repeat(40)).detector, 'openai-service-account');
  assert.equal(C.detectCredential('sk-admin-' + 'x'.repeat(40)).detector, 'openai-admin');
  const legacy = C.detectCredential('sk-' + 'Z9'.repeat(24));
  assert.equal(legacy.detector, 'openai-legacy'); assert.equal(legacy.confidence, 'possible');
  assert.equal(C.detectCredential('sk-ant-api03-' + 'x'.repeat(40)).provider, 'Anthropic');
  assert.equal(C.detectCredential('Bearer ' + fake).credentialType, 'Project API key');
  assert.equal(C.detectCredential('OPENAI_API_KEY="' + fake + '"').prefix, 'sk-proj-');
});

/* 6. Generic opaque key */
test('unknown opaque keys are unsupported, not guessed', () => {
  const r = C.detectCredential('9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08');
  assert.equal(r.status, 'unsupported'); assert.equal(r.decodable, false);
  assert.equal(r.charset, 'Hexadecimal'); assert.ok(r.entropyBits > 100);
  assert.equal(C.detectCredential('short').status, 'malformed');
  assert.equal(C.detectCredential('sk-proj-abc def').status, 'malformed');
  assert.equal(C.detectCredential('eyJub3QganNvbg.x.y').credentialType, 'Malformed JWT');
  const jwt = C.detectCredential(unsignedJwt({ sub: 'x' }));
  assert.equal(jwt.routeTo, 'jwt-tool'); assert.equal(jwt.decodable, true);
  assert.equal(C.detectCredential('-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----').routeTo, 'x509-tool');
});

/* 14. Secret masking */
test('masking keeps only the prefix and last four characters', () => {
  const fake = 'sk-proj-' + 'Q'.repeat(40) + 'WXYZ';
  const m = C.maskSecret(fake, 'sk-proj-');
  assert.equal(m, 'sk-proj-••••…WXYZ');
  assert.ok(!m.includes('QQQQ'));
  assert.equal(C.detectCredential(fake).masked, m);
  assert.equal(C.maskSecret('abcdef'), 'ab…');
  const res = C.detectCredential(fake);
  assert.ok(!JSON.stringify(res).includes('Q'.repeat(10)), 'detection result never carries the raw secret');
});

/* 8-11. Key metadata status */
const DAY = 86400;
const rawKey = (o) => Object.assign({
  object: 'organization.project.api_key', id: 'key_a', name: 'svc', redacted_value: 'sk-abc...def',
  created_at: NOW - 10 * DAY, last_used_at: NOW - DAY, status: 'active', owner_project_access: 'active',
  expires_at: NOW + 30 * DAY, deleted_at: null,
  owner: { type: 'user', user: { id: 'user_1', name: 'Ada', email: 'ada@example.test', role: 'owner', created_at: NOW - 100 * DAY } }
}, o);

test('metadata status derives only from returned fields', () => {
  const st = (o) => C.normalizeOpenAIKey(rawKey(o), 'proj_x', NOW).status;
  assert.equal(st({}), 'active');
  assert.equal(st({ expires_at: NOW - 1, status: 'inactive' }), 'expired');
  assert.equal(st({ deleted_at: NOW - DAY, status: 'inactive' }), 'revoked');
  assert.equal(st({ status: 'inactive' }), 'inactive');
  assert.equal(st({ status: undefined }), 'unknown');
  const k = C.normalizeOpenAIKey(rawKey({ expires_at: null }), 'proj_x', NOW);
  assert.equal(k.expiresAt, null); assert.equal(k.expiresReported, true);
  const missing = rawKey({}); delete missing.expires_at;
  assert.equal(C.normalizeOpenAIKey(missing, 'proj_x', NOW).expiresReported, false);
  assert.equal(k.ownerEmail, 'ada@example.test'); assert.equal(k.ownerRole, 'owner');
  const sa = C.normalizeOpenAIKey(rawKey({ owner: { type: 'service_account', service_account: { id: 'svc_1', name: 'bot', role: 'member' } } }), 'p', NOW);
  assert.equal(sa.ownerType, 'service_account'); assert.equal(sa.ownerName, 'bot'); assert.equal(sa.ownerEmail, null);
});

test('security analysis uses thresholds and never says compromised', () => {
  const keys = [
    rawKey({ id: 'key_noexp', expires_at: null }),
    rawKey({ id: 'key_unused', last_used_at: NOW - 70 * DAY }),
    rawKey({ id: 'key_never', last_used_at: null, created_at: NOW - 40 * DAY }),
    rawKey({ id: 'key_owner', owner_project_access: 'inactive' }),
    rawKey({ id: 'key_old', created_at: NOW - 400 * DAY, expires_at: null }),
    rawKey({ id: 'key_exp', expires_at: NOW - DAY, status: 'inactive' }),
    rawKey({ id: 'key_rev', deleted_at: NOW - DAY, status: 'inactive' })
  ].map((r) => C.normalizeOpenAIKey(r, 'proj_x', NOW));
  const a60 = C.analyzeInventory(keys, { inactivityDays: 60 }, NOW);
  const codes = (id, a) => a.findings[id].map((f) => f.code);
  assert.ok(codes('key_noexp', a60).includes('no-expiration'));
  assert.ok(codes('key_unused', a60).includes('unused'));
  assert.ok(!codes('key_never', a60).includes('unused'), '40 days < 60 day threshold');
  const a30 = C.analyzeInventory(keys, { inactivityDays: 30 }, NOW);
  assert.ok(codes('key_never', a30).includes('unused'));
  assert.ok(codes('key_owner', a60).includes('inactive-owner'));
  assert.ok(codes('key_old', a60).includes('rotation-due'));
  assert.ok(codes('key_old', a60).includes('excessive-retention'));
  assert.ok(codes('key_exp', a60).includes('expired'));
  assert.ok(codes('key_rev', a60).includes('revoked'));
  assert.equal(a60.summary.total, 7); assert.equal(a60.summary.expired, 1); assert.equal(a60.summary.revoked, 1);
  assert.equal(a60.summary.noExpiration, 2);
  assert.ok(!JSON.stringify(a60).toLowerCase().includes('compromis'));
});

test('CSV export escapes formula injection and quotes', () => {
  assert.equal(C.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(C.csvCell('+1'), "'+1");
  assert.equal(C.csvCell('a,b'), '"a,b"');
  const k = C.normalizeOpenAIKey(rawKey({ name: '@evil' }), 'proj_x', NOW);
  const csv = C.keysToCsv([k], {});
  assert.match(csv, /^name,id,/); assert.match(csv, /'@evil/);
});

test('redacted value comparison is local and never claims a match', () => {
  const secret = 'sk-proj-SYNTHETICabcdefghijklmnopqrstuvWXYZ';
  assert.equal(C.redactedValueConsistent(secret, 'sk-proj-SYN...WXYZ'), true);
  assert.equal(C.redactedValueConsistent(secret, 'sk-proj-SYN...AAAA'), false);
  assert.equal(C.redactedValueConsistent(secret, 'sk-svcacct-...WXYZ'), false);
  assert.equal(C.redactedValueConsistent(secret, 'sk-proj-SYN**********WXYZ'), true);
  assert.equal(C.redactedValueConsistent(secret, ''), null);
  assert.equal(C.redactedValueConsistent(secret, 'no-separator'), null);
  assert.equal(C.redactedValueConsistent('', 'sk-...WXYZ'), null);
});
