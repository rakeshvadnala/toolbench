/* =========================================================================
   TOOLBENCH: credential library (pure functions, no DOM)
   Shared by the browser tools in credential-tools.js and by the optional
   Node server and tests. Nothing here stores, logs or transmits a value.

   Sections:
     1. Encoding helpers
     2. Credential detection (registry: add a detector to support a new format)
     3. JWT parsing, time status and signature verification (WebCrypto)
     4. OpenAI project API key metadata: normalization and status
     5. Security analysis of key metadata
     6. Export helpers (CSV with formula-injection escaping, JSON)
   ========================================================================= */
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.Credentials = lib;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ----------------------------- 1. encoding ----------------------------- */
  function b64urlToBytes(s) {
    if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('not base64url');
    let b = s.replace(/-/g, '+').replace(/_/g, '/');
    if (b.length % 4 === 1) throw new Error('invalid base64url length');
    while (b.length % 4) b += '=';
    const bin = atob(b);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function b64urlToText(s) {
    return new TextDecoder('utf-8', { fatal: true }).decode(b64urlToBytes(s));
  }

  /** Mask a secret for display: keep a recognised prefix and the last 4 characters. */
  function maskSecret(value, prefix) {
    const v = String(value || '');
    if (!v) return '';
    const p = prefix && v.startsWith(prefix) ? prefix : '';
    if (v.length <= p.length + 8) return (p || v.slice(0, 2)) + '…';
    return p + '••••…' + v.slice(-4);
  }

  /** Shannon entropy estimate in bits (a format hint, not a strength guarantee). */
  function entropyBits(s) {
    if (!s) return 0;
    const freq = {};
    for (const c of s) freq[c] = (freq[c] || 0) + 1;
    let h = 0;
    for (const k in freq) { const p = freq[k] / s.length; h -= p * Math.log2(p); }
    return Math.round(h * s.length);
  }

  function charsetOf(s) {
    if (/^[0-9a-f]+$/i.test(s)) return 'Hexadecimal';
    if (/^[A-Za-z0-9]+$/.test(s)) return 'Alphanumeric';
    if (/^[A-Za-z0-9_-]+$/.test(s)) return 'Base64url alphabet';
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return 'Base64 alphabet';
    return 'Mixed / other characters';
  }

  /* ------------------------- 2. credential detection --------------------- */
  // Strip what people commonly paste around a credential. Returns the candidate plus notes.
  function normalizeInput(raw) {
    const notes = [];
    let s = String(raw == null ? '' : raw).trim();
    const bearer = /^(authorization:\s*)?bearer\s+/i;
    if (bearer.test(s)) { s = s.replace(bearer, ''); notes.push('Removed a leading "Bearer" scheme before detection.'); }
    const envAssign = /^(export\s+)?[A-Z][A-Z0-9_]*\s*=\s*/;
    if (envAssign.test(s)) { s = s.replace(envAssign, ''); notes.push('Removed an environment-variable assignment before detection.'); }
    if (/^(["'`]).*\1$/s.test(s) && s.length > 2) { s = s.slice(1, -1); notes.push('Removed surrounding quotes before detection.'); }
    return { value: s.trim(), notes };
  }

  const CLASS_SECRET = 'Secret credential';

  function openAIResult(type, prefix, extra) {
    return Object.assign({
      provider: 'OpenAI',
      credentialType: type,
      prefix,
      format: 'Opaque / Non-JWT',
      decodable: false,
      classification: CLASS_SECRET,
      metadataSource: 'openai-admin-api',
      explanation: [
        'OpenAI API keys are opaque random strings. The key text does not contain a creation date, an expiry, an owner or any other publicly decodable metadata, so it is not Base64 or JWT decoded here.',
        'Key metadata (created, expires, last used, owner, status) is held by OpenAI and is available to an organization administrator through the Admin API, looked up by key ID and project ID. The Admin API has no lookup that accepts a pasted secret, so this tool cannot tell you which inventory entry this key is.',
        'The prefix is a recognised pattern only. It does not prove the key is genuine, active or yours.'
      ]
    }, extra || {});
  }

  /*
   * Detector registry. Order matters: more specific prefixes first.
   * Each detector: { id, match(value) -> partial result | null }.
   * To support a new format, push a detector; the UI renders whatever fields it returns.
   */
  const DETECTORS = [
    {
      id: 'pem-certificate',
      match: (v) => /-----BEGIN CERTIFICATE-----/.test(v) ? {
        provider: 'X.509 / PKI', credentialType: 'PEM certificate', prefix: '-----BEGIN CERTIFICATE-----',
        format: 'PEM (Base64 DER)', decodable: true, classification: 'Public data (certificates are not secret)',
        routeTo: 'x509-tool', metadataSource: 'local',
        explanation: ['This is an X.509 certificate. Certificates are public; open it in the X.509 Certificate Decoder for subject, issuer, validity and fingerprints.']
      } : null
    },
    {
      id: 'pem-private-key',
      match: (v) => /-----BEGIN ([A-Z ]+ )?PRIVATE KEY-----/.test(v) ? {
        provider: 'PKI', credentialType: 'PEM private key', prefix: '-----BEGIN PRIVATE KEY-----',
        format: 'PEM', decodable: false, classification: 'Secret credential (private key)', metadataSource: 'none',
        explanation: ['This is a private key. It is not parsed here. Treat any private key pasted into a shared tool or chat as exposed and rotate it.']
      } : null
    },
    {
      id: 'jwe',
      match: (v) => {
        const p = v.split('.');
        if (p.length !== 5 || !/^eyJ/.test(v)) return null;
        let header = null; try { header = JSON.parse(b64urlToText(p[0])); } catch (e) { return null; }
        if (!header || !header.enc) return null;
        return {
          provider: 'JOSE', credentialType: 'Encrypted JWT (JWE)', prefix: 'eyJ', format: 'JWE compact serialization (5 parts)',
          decodable: false, classification: 'Bearer token (treat as secret)', metadataSource: 'none',
          headerPreview: { alg: header.alg, enc: header.enc, kid: header.kid },
          explanation: ['This token is encrypted. Only its header is readable; the claims need the recipient\'s decryption key and are not decrypted here.']
        };
      }
    },
    {
      id: 'jwt',
      match: (v) => {
        const p = v.split('.');
        if (p.length !== 3 || !/^eyJ/.test(v)) return null;
        let header = null; try { header = JSON.parse(b64urlToText(p[0])); } catch (e) { return null; }
        if (!header || typeof header !== 'object' || !header.alg) return null;
        return {
          provider: 'JOSE', credentialType: 'JSON Web Token (JWS)', prefix: 'eyJ', format: 'JWT (header.payload.signature)',
          decodable: true, classification: 'Bearer token (treat as secret)', routeTo: 'jwt-tool', metadataSource: 'local',
          headerPreview: { alg: header.alg, typ: header.typ, kid: header.kid },
          explanation: [
            'JWT header and payload are Base64url-encoded JSON and can be read locally by anyone holding the token.',
            'Reading a JWT is not the same as trusting it: the signature must be verified against the issuer\'s public key or JWKS. Use the JWT Decoder for both.'
          ]
        };
      }
    },
    {
      id: 'anthropic',
      match: (v) => /^sk-ant-/.test(v) ? {
        provider: 'Anthropic', credentialType: 'Anthropic API key (recognised prefix)', prefix: 'sk-ant-',
        format: 'Opaque / Non-JWT', decodable: false, classification: CLASS_SECRET, metadataSource: 'none',
        explanation: ['This prefix belongs to Anthropic, not OpenAI. It is opaque and carries no decodable metadata. No Anthropic metadata integration is included in this release.']
      } : null
    },
    {
      id: 'openai-admin',
      match: (v) => /^sk-admin-/.test(v) ? openAIResult('Admin API key (recognised prefix)', 'sk-admin-', {
        warning: 'Admin keys can manage an entire OpenAI organization. Never paste one into a browser tool; configure it only as a server environment variable.'
      }) : null
    },
    {
      id: 'openai-project',
      match: (v) => /^sk-proj-/.test(v) ? openAIResult('Project API key', 'sk-proj-') : null
    },
    {
      id: 'openai-service-account',
      match: (v) => /^sk-svcacct-/.test(v) ? openAIResult('Service account API key (recognised prefix)', 'sk-svcacct-') : null
    },
    {
      id: 'openai-legacy',
      match: (v) => /^sk-[A-Za-z0-9]/.test(v) && !/^sk-[a-z]+-/.test(v) ? openAIResult('Possible legacy user API key', 'sk-', {
        confidence: 'possible',
        explanation: [
          'A bare "sk-" prefix was used by older OpenAI user keys, but other vendors use "sk-" too. Treat this identification as a guess.',
          'If it is an OpenAI key, it is opaque: no creation date, expiry or owner can be decoded from the string. Metadata is only available through the Admin API by key ID.'
        ]
      }) : null
    }
  ];

  /**
   * Identify a credential locally. Never sends, stores or logs the value.
   * Returns { ok, status: 'recognized'|'unsupported'|'malformed'|'empty', ...fields, masked, length, notes[] }.
   */
  function detectCredential(raw) {
    const { value, notes } = normalizeInput(raw);
    if (!value) return { ok: false, status: 'empty', notes };
    const isPem = /-----BEGIN /.test(value);
    const base = { length: value.length, notes: notes.slice() };

    if (!isPem && /\s/.test(value)) {
      return Object.assign(base, {
        ok: false, status: 'malformed', credentialType: 'Malformed credential', provider: 'Unknown',
        masked: maskSecret(value.replace(/\s+/g, '')),
        explanation: ['The value contains spaces or line breaks in the middle. API keys and tokens are single unbroken strings; check that the paste was not wrapped or truncated.']
      });
    }
    for (const d of DETECTORS) {
      const r = d.match(value);
      if (r) {
        return Object.assign(base, {
          ok: true, status: 'recognized', detector: d.id, confidence: r.confidence || 'recognized',
          masked: isPem ? r.prefix : maskSecret(value, r.prefix)
        }, r);
      }
    }
    // Starts like a JWT but did not parse.
    if (/^eyJ/.test(value) && value.includes('.')) {
      return Object.assign(base, {
        ok: false, status: 'malformed', credentialType: 'Malformed JWT', provider: 'JOSE', masked: maskSecret(value, 'eyJ'),
        explanation: ['This looks like a JWT (it starts with "eyJ") but its header is not valid Base64url JSON or it does not have exactly three dot-separated parts.']
      });
    }
    if (value.length < 16) {
      return Object.assign(base, {
        ok: false, status: 'malformed', credentialType: 'Too short to identify', provider: 'Unknown', masked: maskSecret(value),
        explanation: ['Fewer than 16 characters. That is shorter than any API key format this tool knows; the paste may be truncated.']
      });
    }
    const body = value.replace(/^[A-Za-z]{2,8}[-_]/, '');
    return Object.assign(base, {
      ok: false, status: 'unsupported', credentialType: 'Unrecognised / opaque credential', provider: 'Unknown',
      prefix: body !== value ? value.slice(0, value.length - body.length) : '(none detected)',
      format: 'Opaque', decodable: false, classification: 'Treat as secret until known otherwise', metadataSource: 'none',
      charset: charsetOf(value), entropyBits: entropyBits(value), masked: maskSecret(value),
      explanation: [
        'No supported format matched. The value is treated as an opaque secret: no decoding was attempted.',
        'Supported in this release: JWT / JWE, OpenAI key prefixes, PEM certificates and private keys. The detector registry is built so more formats can be added.'
      ]
    });
  }

  /* ------------------------------ 3. JWT ---------------------------------- */
  const REGISTERED_CLAIMS = ['iss', 'sub', 'aud', 'exp', 'nbf', 'iat', 'jti'];
  const CLAIM_LABELS = { iss: 'Issuer', sub: 'Subject', aud: 'Audience', exp: 'Expiration', nbf: 'Not Before', iat: 'Issued At', jti: 'JWT ID', alg: 'Algorithm', typ: 'Token type', kid: 'Key ID', cty: 'Content type' };
  const SCOPE_CLAIMS = ['scope', 'scp', 'scopes', 'permissions', 'roles', 'groups', 'entitlements'];

  class JwtError extends Error { constructor(code, message) { super(message); this.code = code; } }

  /** Decode (not verify) a compact JWS. Throws JwtError with a user-safe message. */
  function parseJwt(token) {
    const t = String(token || '').trim().replace(/^bearer\s+/i, '');
    if (!t) throw new JwtError('EMPTY', 'Paste a token to decode it.');
    if (/\s/.test(t)) throw new JwtError('MALFORMED', 'The token contains spaces or line breaks. A JWT is one unbroken string.');
    const parts = t.split('.');
    if (parts.length === 5) throw new JwtError('ENCRYPTED', 'This is an encrypted JWT (JWE, five parts). Its claims cannot be read without the recipient\'s private key.');
    if (parts.length !== 3) throw new JwtError('MALFORMED', `Expected three dot-separated parts (header.payload.signature), found ${parts.length}.`);
    let header, payload;
    try { header = JSON.parse(b64urlToText(parts[0])); } catch (e) { throw new JwtError('BAD_HEADER', 'The header is not valid Base64url-encoded JSON.'); }
    if (!header || typeof header !== 'object' || Array.isArray(header)) throw new JwtError('BAD_HEADER', 'The header must be a JSON object.');
    try { payload = JSON.parse(b64urlToText(parts[1])); } catch (e) { throw new JwtError('BAD_PAYLOAD', 'The payload is not valid Base64url-encoded JSON.'); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new JwtError('BAD_PAYLOAD', 'The payload must be a JSON object.');
    if (!/^[A-Za-z0-9_-]*$/.test(parts[2])) throw new JwtError('BAD_SIGNATURE', 'The signature part contains characters outside the Base64url alphabet.');

    const custom = {};
    for (const k of Object.keys(payload)) if (!REGISTERED_CLAIMS.includes(k) && !SCOPE_CLAIMS.includes(k)) custom[k] = payload[k];
    const scopes = {};
    for (const k of SCOPE_CLAIMS) if (k in payload) scopes[k] = payload[k];
    return {
      header, payload, custom, scopes,
      signature: parts[2],
      signingInput: parts[0] + '.' + parts[1],
      alg: header.alg, typ: header.typ, kid: header.kid,
      unsigned: header.alg === 'none' || parts[2] === ''
    };
  }

  /** Flatten scope-like claims into a sorted list of strings. */
  function scopeList(scopes) {
    const out = new Set();
    for (const v of Object.values(scopes || {})) {
      if (typeof v === 'string') v.split(/[\s,]+/).filter(Boolean).forEach((s) => out.add(s));
      else if (Array.isArray(v)) v.forEach((s) => out.add(typeof s === 'string' ? s : JSON.stringify(s)));
    }
    return [...out];
  }

  /** Time status from exp / nbf. nowSec defaults to the current time. */
  function jwtTimeStatus(payload, nowSec) {
    const now = nowSec == null ? Math.floor(Date.now() / 1000) : nowSec;
    const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
    const exp = num(payload.exp), nbf = num(payload.nbf), iat = num(payload.iat);
    const warnings = [];
    if ('exp' in payload && exp === null) warnings.push('exp is present but is not a number of seconds.');
    if ('nbf' in payload && nbf === null) warnings.push('nbf is present but is not a number of seconds.');
    if (exp !== null && exp > 1e11) warnings.push('exp looks like milliseconds; JWT times are in seconds.');
    if (iat !== null && iat > now + 300) warnings.push('iat is in the future.');
    let state;
    if (nbf !== null && now < nbf) state = 'not-yet-valid';
    else if (exp !== null && now >= exp) state = 'expired';
    else if (exp === null) state = 'no-expiry';
    else state = 'active';
    return {
      state, now, exp, nbf, iat, warnings,
      remainingSec: exp !== null ? exp - now : null,
      startsInSec: nbf !== null && now < nbf ? nbf - now : null,
      lifetimeSec: exp !== null && iat !== null ? exp - iat : null
    };
  }

  function formatDuration(sec) {
    if (sec == null || !isFinite(sec)) return '';
    const neg = sec < 0; let s = Math.abs(Math.round(sec));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    const parts = [];
    if (d) { parts.push(d + 'd'); if (h && d < 7) parts.push(h + 'h'); }
    else if (h) { parts.push(h + 'h'); if (m) parts.push(m + 'm'); }
    else { if (m) parts.push(m + 'm'); if (s || !m) parts.push(s + 's'); }
    return (neg ? '-' : '') + parts.join(' ');
  }

  function formatTimestamp(sec) {
    if (typeof sec !== 'number' || !isFinite(sec)) return '';
    const d = new Date(sec * 1000);
    if (isNaN(d.getTime())) return '';
    return d.toISOString().replace('.000Z', 'Z');
  }

  /* --- signature verification --- */
  const ALGS = {
    RS256: { kty: 'RSA', imp: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } },
    RS384: { kty: 'RSA', imp: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-384' } },
    RS512: { kty: 'RSA', imp: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' } },
    PS256: { kty: 'RSA', imp: { name: 'RSA-PSS', hash: 'SHA-256' }, ver: { name: 'RSA-PSS', saltLength: 32 } },
    PS384: { kty: 'RSA', imp: { name: 'RSA-PSS', hash: 'SHA-384' }, ver: { name: 'RSA-PSS', saltLength: 48 } },
    PS512: { kty: 'RSA', imp: { name: 'RSA-PSS', hash: 'SHA-512' }, ver: { name: 'RSA-PSS', saltLength: 64 } },
    ES256: { kty: 'EC', crv: 'P-256', sigLen: 64, imp: { name: 'ECDSA', namedCurve: 'P-256' }, ver: { name: 'ECDSA', hash: 'SHA-256' } },
    ES384: { kty: 'EC', crv: 'P-384', sigLen: 96, imp: { name: 'ECDSA', namedCurve: 'P-384' }, ver: { name: 'ECDSA', hash: 'SHA-384' } },
    ES512: { kty: 'EC', crv: 'P-521', sigLen: 132, imp: { name: 'ECDSA', namedCurve: 'P-521' }, ver: { name: 'ECDSA', hash: 'SHA-512' } },
    EdDSA: { kty: 'OKP', crv: 'Ed25519', imp: { name: 'Ed25519' } },
    Ed25519: { kty: 'OKP', crv: 'Ed25519', imp: { name: 'Ed25519' } }
  };

  function pemToDer(pem) {
    const m = /-----BEGIN ([A-Z ]+)-----([\s\S]+?)-----END \1-----/.exec(pem);
    if (!m) throw new JwtError('BAD_KEY', 'Could not find a PEM block.');
    if (m[1] !== 'PUBLIC KEY') {
      if (/PRIVATE KEY/.test(m[1])) throw new JwtError('BAD_KEY', 'That is a private key. Verification needs only the public key; do not paste private keys here.');
      if (m[1] === 'CERTIFICATE') throw new JwtError('BAD_KEY', 'That is a certificate. Paste the issuer\'s public key ("-----BEGIN PUBLIC KEY-----") or a JWK / JWKS instead.');
      throw new JwtError('BAD_KEY', `Unsupported PEM type "${m[1]}". Use "-----BEGIN PUBLIC KEY-----" (SPKI).`);
    }
    const bin = atob(m[2].replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /**
   * Parse user key material. Accepts an SPKI PEM public key, a single JWK, or a JWKS ({keys:[...]}).
   * Returns { kind: 'pem'|'jwk'|'jwks', pem?, jwk?, keys? }.
   */
  function parseKeyMaterial(text) {
    const t = String(text || '').trim();
    if (!t) throw new JwtError('NO_KEY', 'Provide a public key, JWK or JWKS.');
    if (t.startsWith('-----BEGIN')) return { kind: 'pem', der: pemToDer(t) };
    let obj; try { obj = JSON.parse(t); } catch (e) { throw new JwtError('BAD_KEY', 'Key material must be a PEM public key or JSON (a JWK or a JWKS).'); }
    if (obj && Array.isArray(obj.keys)) return { kind: 'jwks', keys: obj.keys };
    if (obj && obj.kty) return { kind: 'jwk', jwk: obj };
    throw new JwtError('BAD_KEY', 'JSON key material must be a JWK (with "kty") or a JWKS (with "keys").');
  }

  function selectJwk(keys, header) {
    const def = ALGS[header.alg];
    let candidates = keys.filter((k) => k && (!k.use || k.use === 'sig'));
    if (header.kid != null) {
      const byKid = candidates.filter((k) => k.kid === header.kid);
      if (!byKid.length) throw new JwtError('KID_NOT_FOUND', `No key in the JWKS has kid "${header.kid}".`);
      candidates = byKid;
    }
    const algOk = (a) => !a || a === header.alg || (def && def.crv === 'Ed25519' && ALGS[a] && ALGS[a].crv === 'Ed25519');
    candidates = candidates.filter((k) => algOk(k.alg) && (!def || k.kty === def.kty));
    if (!candidates.length) throw new JwtError('NO_MATCHING_KEY', 'No key in the JWKS matches the token\'s algorithm and key type.');
    if (candidates.length > 1 && header.kid == null) throw new JwtError('AMBIGUOUS_KEY', 'The token has no kid and several keys match. Paste the specific key instead.');
    return candidates[0];
  }

  /**
   * Verify a JWS signature with a trusted public key. The algorithm comes from the token header but
   * must be an asymmetric algorithm that matches the key type; HMAC and "none" are refused.
   * Returns { valid, alg, kid, keySource, reason }.
   */
  async function verifyJwtSignature(token, keyText, cryptoImpl) {
    const subtle = (cryptoImpl || globalThis.crypto).subtle;
    const jwt = parseJwt(token);
    const alg = jwt.alg;
    if (jwt.unsigned || alg === 'none') return { valid: false, alg, reason: 'The token is unsigned (alg "none" or empty signature). It cannot be trusted.' };
    if (/^HS/.test(alg)) throw new JwtError('HMAC', `${alg} uses a shared secret, not a public key. Shared-secret verification is not offered here so secrets are not pasted into the browser.`);
    const def = ALGS[alg];
    if (!def) throw new JwtError('UNSUPPORTED_ALG', `Algorithm "${alg}" is not supported for verification.`);

    const material = parseKeyMaterial(keyText);
    let key, keySource;
    try {
      if (material.kind === 'pem') {
        key = await subtle.importKey('spki', material.der, def.imp, false, ['verify']);
        keySource = 'PEM public key';
      } else {
        const jwk = material.kind === 'jwks' ? selectJwk(material.keys, jwt.header) : material.jwk;
        if (jwk.d || jwk.k) throw new JwtError('BAD_KEY', 'That JWK contains private or symmetric key material. Use the public key only.');
        if (jwk.kty !== def.kty) throw new JwtError('KEY_MISMATCH', `The key type is ${jwk.kty} but ${alg} needs ${def.kty}.`);
        if (jwk.alg && jwk.alg !== alg && !(ALGS[jwk.alg] && ALGS[jwk.alg].crv === 'Ed25519' && def.crv === 'Ed25519')) throw new JwtError('KEY_MISMATCH', `The key is restricted to ${jwk.alg} but the token says ${alg}.`);
        if (def.crv && jwk.crv && jwk.crv !== def.crv) throw new JwtError('KEY_MISMATCH', `The key curve is ${jwk.crv} but ${alg} needs ${def.crv}.`);
        const pub = { kty: jwk.kty, n: jwk.n, e: jwk.e, crv: jwk.crv, x: jwk.x, y: jwk.y };
        Object.keys(pub).forEach((k) => pub[k] === undefined && delete pub[k]);
        key = await subtle.importKey('jwk', pub, def.imp, false, ['verify']);
        keySource = material.kind === 'jwks' ? `JWKS key${jwk.kid ? ' "' + jwk.kid + '"' : ''}` : 'JWK';
      }
    } catch (e) {
      if (e instanceof JwtError) throw e;
      throw new JwtError('KEY_IMPORT', `The key could not be used for ${alg}. Check that it is the right key type and curve.`);
    }
    const sig = b64urlToBytes(jwt.signature);
    if (def.sigLen && sig.length !== def.sigLen) return { valid: false, alg, kid: jwt.kid, keySource, reason: `Signature length is ${sig.length} bytes; ${alg} expects ${def.sigLen}.` };
    let ok;
    try { ok = await subtle.verify(def.ver || def.imp, key, sig, new TextEncoder().encode(jwt.signingInput)); }
    catch (e) { throw new JwtError('VERIFY_FAILED', 'The browser could not run the verification for this algorithm.'); }
    return { valid: !!ok, alg, kid: jwt.kid, keySource, reason: ok ? 'Signature matches the provided key.' : 'Signature does not match the provided key.' };
  }

  /* -------------------- 4. OpenAI key metadata model ---------------------- */
  const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
  const tsOrNull = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

  /**
   * Normalize an organization.project.api_key object. Fields OpenAI did not return are marked
   * as not reported, never invented. The full secret is never part of this object.
   */
  function normalizeOpenAIKey(raw, projectId, nowSec) {
    const now = nowSec == null ? Math.floor(Date.now() / 1000) : nowSec;
    const r = raw || {};
    const owner = r.owner || {};
    const ownerObj = owner.type === 'service_account' ? (owner.service_account || {}) : (owner.user || owner.service_account || {});
    const k = {
      id: String(r.id || ''),
      name: r.name == null ? '' : String(r.name),
      redactedValue: r.redacted_value == null ? '' : String(r.redacted_value),
      projectId: projectId || null,
      createdAt: tsOrNull(r.created_at),
      lastUsedAt: tsOrNull(r.last_used_at),
      expiresAt: tsOrNull(r.expires_at),
      expiresReported: has(r, 'expires_at'),
      deletedAt: tsOrNull(r.deleted_at),
      deletedReported: has(r, 'deleted_at'),
      apiStatus: r.status || null,
      ownerProjectAccess: r.owner_project_access || null,
      ownerType: owner.type || (owner.user ? 'user' : owner.service_account ? 'service_account' : null),
      ownerId: ownerObj.id || null,
      ownerName: ownerObj.name || null,
      ownerEmail: ownerObj.email || null,
      ownerRole: ownerObj.role || null,
      spendLimit: r.spend_limit || null
    };
    k.status = deriveKeyStatus(k, now);
    return k;
  }

  /**
   * Status from actual fields only:
   *   revoked: deleted_at is set
   *   expired: expires_at is in the past
   *   inactive: OpenAI reports status "inactive" (disabled, or similar) without a revocation or expiry time
   *   active: OpenAI reports status "active"
   *   unknown: no usable status field
   */
  function deriveKeyStatus(k, nowSec) {
    if (k.deletedAt != null) return 'revoked';
    if (k.expiresAt != null && k.expiresAt <= nowSec) return 'expired';
    if (k.apiStatus === 'inactive') return 'inactive';
    if (k.apiStatus === 'active') return 'active';
    return 'unknown';
  }

  const STATUS_LABELS = { active: 'Active', inactive: 'Inactive (disabled)', expired: 'Expired', revoked: 'Revoked', unknown: 'Not reported' };

  /* ---------------------- 5. security analysis ---------------------------- */
  const DAY = 86400;
  const DEFAULT_POLICY = { inactivityDays: 90, rotationDays: 90, retentionDays: 365 };

  /**
   * Findings for one key, from its metadata only. Severity: 'high' | 'medium' | 'low' | 'info'.
   * Nothing here says a key is compromised: age or format alone is not evidence of that.
   */
  function analyzeKey(k, policy, nowSec) {
    const p = Object.assign({}, DEFAULT_POLICY, policy || {});
    const now = nowSec == null ? Math.floor(Date.now() / 1000) : nowSec;
    const f = [];
    const days = (sec) => Math.floor(sec / DAY);
    const live = k.status === 'active';

    if (k.status === 'revoked') f.push({ code: 'revoked', severity: 'info', title: 'Revoked', detail: `Revoked ${formatTimestamp(k.deletedAt)}. It can no longer authenticate; keep for audit or remove from tracking.` });
    if (k.status === 'expired') f.push({ code: 'expired', severity: 'info', title: 'Expired', detail: `Expired ${formatTimestamp(k.expiresAt)}.` });
    if (k.status === 'inactive') f.push({ code: 'inactive', severity: 'info', title: 'Inactive', detail: 'OpenAI reports this key as inactive (for example disabled).' });

    if (live && k.expiresReported && k.expiresAt == null) f.push({ code: 'no-expiration', severity: 'medium', title: 'No expiration date', detail: 'This active key never expires. Set an expiry so a forgotten key cannot live forever.' });
    if (live && k.expiresAt != null && k.expiresAt - now < 14 * DAY) f.push({ code: 'expiring-soon', severity: 'low', title: 'Expires soon', detail: `Expires in ${formatDuration(k.expiresAt - now)}. Plan the replacement.` });

    if (live && k.ownerProjectAccess === 'inactive') f.push({ code: 'inactive-owner', severity: 'high', title: 'Owner no longer has project access', detail: 'The key is still active but its owner has lost access to the project. Reassign or revoke it.' });

    if (live) {
      const threshold = p.inactivityDays * DAY;
      if (k.lastUsedAt == null) {
        if (k.createdAt != null && now - k.createdAt > threshold) f.push({ code: 'unused', severity: 'medium', title: 'Never used', detail: `No recorded use since it was created ${days(now - k.createdAt)} days ago (threshold ${p.inactivityDays} days).` });
      } else if (now - k.lastUsedAt > threshold) {
        f.push({ code: 'unused', severity: 'medium', title: 'Not used recently', detail: `Last used ${days(now - k.lastUsedAt)} days ago (threshold ${p.inactivityDays} days).` });
      }
      if (k.createdAt != null && now - k.createdAt > p.rotationDays * DAY) f.push({ code: 'rotation-due', severity: 'medium', title: 'Rotation due', detail: `Created ${days(now - k.createdAt)} days ago; the rotation policy is ${p.rotationDays} days.` });
      if (k.createdAt != null && now - k.createdAt > p.retentionDays * DAY && (k.expiresAt == null)) f.push({ code: 'excessive-retention', severity: 'high', title: 'Long-lived credential', detail: `Active for ${days(now - k.createdAt)} days with no expiry (retention limit ${p.retentionDays} days).` });
    }
    if (!live && k.status !== 'unknown' && k.createdAt != null && now - k.createdAt > p.retentionDays * DAY) {
      f.push({ code: 'stale-record', severity: 'low', title: 'Old inactive record', detail: `An inactive key from ${days(now - k.createdAt)} days ago is still listed. Confirm it no longer needs to be retained.` });
    }
    return f;
  }

  /** Summary counts and per-key findings for an inventory. */
  function analyzeInventory(keys, policy, nowSec) {
    const now = nowSec == null ? Math.floor(Date.now() / 1000) : nowSec;
    const p = Object.assign({}, DEFAULT_POLICY, policy || {});
    const summary = { total: keys.length, active: 0, inactive: 0, expired: 0, revoked: 0, unknown: 0, noExpiration: 0, unused: 0 };
    const byCode = {};
    const findings = {};
    for (const k of keys) {
      summary[k.status] = (summary[k.status] || 0) + 1;
      const f = analyzeKey(k, p, now);
      findings[k.id] = f;
      for (const x of f) byCode[x.code] = (byCode[x.code] || 0) + 1;
      if (k.status === 'active' && k.expiresReported && k.expiresAt == null) summary.noExpiration++;
      if (f.some((x) => x.code === 'unused')) summary.unused++;
    }
    summary.inactiveAll = summary.inactive + summary.revoked;
    summary.needsRotation = (byCode['rotation-due'] || 0);
    return { summary, findings, byCode, policy: p };
  }

  /* --------------------------- 6. export ---------------------------------- */
  // Prefix cells that a spreadsheet would treat as a formula; key names are user-controlled.
  function csvCell(v) {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function keysToCsv(keys, findings) {
    const cols = ['name', 'id', 'redacted_value', 'owner_type', 'owner_name', 'owner_email', 'owner_role', 'owner_project_access', 'project_id', 'created_at', 'expires_at', 'last_used_at', 'revoked_at', 'status', 'findings'];
    const rows = keys.map((k) => [
      k.name, k.id, k.redactedValue, k.ownerType, k.ownerName, k.ownerEmail, k.ownerRole, k.ownerProjectAccess, k.projectId,
      formatTimestamp(k.createdAt), k.expiresAt != null ? formatTimestamp(k.expiresAt) : (k.expiresReported ? 'never' : 'not reported'),
      k.lastUsedAt != null ? formatTimestamp(k.lastUsedAt) : 'never', formatTimestamp(k.deletedAt), k.status,
      ((findings && findings[k.id]) || []).map((x) => x.code).join(' ')
    ]);
    return [cols, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  // Compares a secret with an Admin API redacted_value ("sk-abc...wxyz") in memory.
  // true means the visible characters agree, which is NOT proof of the same key;
  // false means it is definitely a different key; null means the value could not be read.
  function redactedValueConsistent(secret, redacted) {
    const m = /^(.*?)(?:\.{2,}|…|\*{2,})(.*)$/.exec(String(redacted || ''));
    if (!m || (!m[1] && !m[2]) || !secret) return null;
    return secret.startsWith(m[1]) && secret.endsWith(m[2]) && secret.length >= m[1].length + m[2].length;
  }

  return {
    b64urlToBytes, b64urlToText, maskSecret, entropyBits, normalizeInput,
    DETECTORS, detectCredential,
    JwtError, parseJwt, jwtTimeStatus, scopeList, formatDuration, formatTimestamp,
    parseKeyMaterial, verifyJwtSignature, REGISTERED_CLAIMS, CLAIM_LABELS, SCOPE_CLAIMS,
    normalizeOpenAIKey, deriveKeyStatus, STATUS_LABELS,
    DEFAULT_POLICY, analyzeKey, analyzeInventory,
    csvCell, keysToCsv, redactedValueConsistent
  };
});
