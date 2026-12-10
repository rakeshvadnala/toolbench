/* =========================================================================
   TOOLBENCH: Security Utilities
   JWT Decoder, API Key Inspector and OpenAI Key Inventory.
   Loaded after app.js (uses its registerTool, el, debounce, copyText, download, toast,
   openTool, STATE, openInstances) and credentials.js (window.Credentials).

   Secret handling rules for every tool in this file:
     - Untrusted values are rendered with textContent only, never innerHTML.
     - Nothing typed here is written to localStorage, sessionStorage, the URL or the console.
     - getState() for secret-bearing tools returns nothing, so duplicating a tab does not copy a secret.
     - Secret fields have spellcheck, autocorrect and autocomplete off so the browser does not
       send them to a spelling service or save them.
   ========================================================================= */
(function(){
  'use strict';
  const C = window.Credentials;
  const SECRET_ATTRS = {spellcheck:'false', autocomplete:'off', autocorrect:'off', autocapitalize:'off', 'data-gramm':'false', 'data-lt-active':'false'};

  /* ------------------------------ helpers -------------------------------- */
  function pill(text, kind){ return el('span',{class:'pill'+(kind?' '+kind:'')}, text); }
  function copyBtn(getText, label){
    const b = el('button',{type:'button', class:'icon-btn', title:'Copy '+label, 'aria-label':'Copy '+label}, '⧉');
    b.addEventListener('click', ()=>copyText(typeof getText==='function' ? getText() : getText, label+' copied'));
    return b;
  }
  function valueText(v){ return typeof v==='string' ? v : JSON.stringify(v); }
  function kvRow(label, value, opts={}){
    const valCell = el('td',{});
    valCell.appendChild(el('span',{class: opts.mono===false ? '' : 'cred-mono'}, value==null || value==='' ? (opts.empty || 'Not present') : String(value)));
    if (opts.hint) valCell.appendChild(el('div',{class:'cred-hint'}, opts.hint));
    const tr = el('tr',{}, el('td',{}, label), valCell);
    tr.appendChild(el('td',{class:'cred-copycell'}, opts.copy!=null ? copyBtn(opts.copy, label) : ''));
    return tr;
  }
  function section(title, ...kids){ return el('div',{class:'card'}, el('h4',{}, title), ...kids); }
  function fmtTs(sec, emptyText){
    if (sec==null) return emptyText || 'Not present';
    const iso = C.formatTimestamp(sec);
    return iso ? iso.replace('T',' ').replace('Z',' UTC') : String(sec);
  }
  function relative(sec, now){
    if (sec==null) return '';
    const d = sec - now;
    return d >= 0 ? 'in '+C.formatDuration(d) : C.formatDuration(-d)+' ago';
  }
  function setSecretAttrs(node){ for (const [k,v] of Object.entries(SECRET_ATTRS)) node.setAttribute(k,v); }
  // Send text to another tool's import hook (both tools run locally; nothing leaves the page).
  function sendToTool(toolId, text){
    openTool(toolId);
    const inst = openInstances[STATE.activeTabId];
    if (inst && inst.container._importText) inst.container._importText(text);
  }

  // Access token for this app's server, shared by the API Key Inspector and the OpenAI Key
  // Inventory. Page memory only: never stored, and gone when the page is closed or reloaded.
  const serverSession = {token:''};
  async function serverGet(path){
    let res;
    try{
      res = await fetch(path, {cache:'no-store', credentials:'same-origin', headers: serverSession.token ? {Authorization:'Bearer '+serverSession.token} : {}, signal: AbortSignal.timeout(30000)});
    }catch(e){
      throw {code: e && e.name==='TimeoutError' ? 'TIMEOUT' : 'NETWORK', message: e && e.name==='TimeoutError' ? 'The server did not answer in time.' : 'Could not reach this app\'s server.'};
    }
    let data = null; try { data = await res.json(); } catch(e){ /* non-JSON */ }
    if (!res.ok){
      const err = {code: data && data.error ? data.error.code : 'HTTP_'+res.status, message: data && data.error ? data.error.message : 'The server answered HTTP '+res.status+'.', status: res.status};
      if (err.code==='UNAUTHORIZED'){ serverSession.token = ''; err.message = 'The access token was not accepted.'; }
      throw err;
    }
    return data;
  }
  function getHealth(){
    return fetch('/api/health', {cache:'no-store', credentials:'same-origin'}).then(r=>r.ok ? r.json() : Promise.reject()).catch(()=>null);
  }

  /* =======================================================================
     TOOL: JWT Decoder (replaces the earlier basic decoder; same id so saved tabs reopen)
     ======================================================================= */
  registerTool({
    id:'jwt-tool', name:'JWT Decoder', category:'Security Utilities', icon:'⚿',
    mount(container, api){
      container.innerHTML = `
        <div class="tool-shell">
          <div class="tool-toolbar">
            <span class="cred-note">Decoding runs in this browser. Decoding shows what a token claims; it does not prove the token is genuine.</span>
            <span class="grow"></span>
            <button type="button" class="btn" data-act="export" disabled>Export JSON</button>
            <button type="button" class="btn ghost" data-act="clear">Clear</button>
          </div>
          <div class="cred-scroll">
            <div>
              <label class="cred-label" for="jwt-in">Token</label>
              <textarea class="plain-textarea cred-input" id="jwt-in" rows="4" placeholder="eyJhbGciOi... (header.payload.signature)"></textarea>
            </div>
            <div class="err-banner" id="jwt-err" role="alert"></div>
            <div id="jwt-out"></div>
          </div>
        </div>`;
      const input = container.querySelector('#jwt-in'); setSecretAttrs(input);
      const out = container.querySelector('#jwt-out');
      const bnr = container.querySelector('#jwt-err');
      const exportBtn = container.querySelector('[data-act="export"]');
      let current = null, verifyResult = null, timer = null, statusLine = null, keyMode = 'key';
      let keyText = '', jwksUrl = '';

      function showError(msg){ bnr.textContent = msg; bnr.classList.add('show'); }
      function clearError(){ bnr.classList.remove('show'); bnr.textContent=''; }

      function timePills(){
        const ts = C.jwtTimeStatus(current.payload);
        const wrap = el('div',{class:'cred-pills'});   // no aria-live: it re-renders every second
        const map = {active:['Active','ok'], expired:['Expired','err'], 'not-yet-valid':['Not yet valid','warn'], 'no-expiry':['No expiration claim','warn']};
        const [label, kind] = map[ts.state];
        wrap.appendChild(pill(label, kind));
        if (ts.state==='active') wrap.appendChild(el('span',{class:'cred-meta'}, 'Valid for '+C.formatDuration(ts.remainingSec)));
        if (ts.state==='expired') wrap.appendChild(el('span',{class:'cred-meta'}, 'Expired '+C.formatDuration(-ts.remainingSec)+' ago'));
        if (ts.state==='not-yet-valid') wrap.appendChild(el('span',{class:'cred-meta'}, 'Becomes valid in '+C.formatDuration(ts.startsInSec)));
        if (ts.lifetimeSec!=null) wrap.appendChild(el('span',{class:'cred-meta'}, 'Lifetime '+C.formatDuration(ts.lifetimeSec)));
        wrap.appendChild(el('span',{class:'cred-meta'}, 'alg '+(current.alg||'?')));
        if (current.typ) wrap.appendChild(el('span',{class:'cred-meta'}, 'typ '+current.typ));
        if (verifyResult) wrap.appendChild(pill(verifyResult.valid ? 'Signature verified' : 'Signature not valid', verifyResult.valid ? 'ok' : 'err'));
        else wrap.appendChild(pill(current.unsigned ? 'Unsigned token' : 'Signature not verified', current.unsigned ? 'err' : ''));
        return {wrap, ts};
      }
      let lastState = null;
      function refreshStatus(force){
        if (!current || !statusLine) return;
        const {wrap, ts} = timePills();
        statusLine.replaceWith(wrap); statusLine = wrap;
        // Only touch the status bar when the validity state changes, so "Signature verified" is not overwritten.
        if (!force && ts.state===lastState) return;
        lastState = ts.state;
        api.setStatus(ts.state==='expired' ? 'Token expired' : ts.state==='not-yet-valid' ? 'Token not yet valid' : 'Token decoded', ts.state==='active' || ts.state==='no-expiry' ? true : false);
      }

      function render(){
        out.innerHTML = '';
        if (!current) return;
        const now = Math.floor(Date.now()/1000);
        const {wrap, ts} = timePills(); statusLine = wrap;
        out.appendChild(wrap);
        if (ts.warnings.length) out.appendChild(el('div',{class:'err-banner is-warning show'}, ts.warnings.join(' ')));

        const grid = el('div',{class:'grid-2 cred-grid'});
        // Registered claims
        const reg = el('table',{class:'kv'});
        const h = current.header, p = current.payload;
        reg.appendChild(kvRow('alg: Algorithm', h.alg, {copy: h.alg!=null ? ()=>valueText(h.alg) : null}));
        reg.appendChild(kvRow('typ: Token type', h.typ, {copy: h.typ!=null ? ()=>valueText(h.typ) : null}));
        if (h.kid!=null) reg.appendChild(kvRow('kid: Key ID', h.kid, {copy: ()=>valueText(h.kid)}));
        for (const c of C.REGISTERED_CLAIMS){
          const v = p[c];
          const isTime = c==='exp' || c==='iat' || c==='nbf';
          const display = v===undefined ? null : isTime && typeof v==='number' ? fmtTs(v) : valueText(v);
          const hint = isTime && typeof v==='number' ? v+'  ('+relative(v, now)+')' : null;
          reg.appendChild(kvRow(c+': '+C.CLAIM_LABELS[c], display, {copy: v!==undefined ? ()=>valueText(v) : null, hint}));
        }
        grid.appendChild(section('Registered claims', reg));

        // Scopes and custom claims
        const right = el('div',{class:'card'});
        right.appendChild(el('h4',{}, 'Scopes and permissions'));
        const scopes = C.scopeList(current.scopes);
        if (scopes.length){
          const list = el('div',{class:'chip-list cred-chips'});
          scopes.forEach(s=>list.appendChild(el('span',{class:'chip'}, s)));
          right.appendChild(list);
          right.appendChild(el('div',{class:'cred-hint'}, 'From claims: '+Object.keys(current.scopes).join(', ')));
        } else right.appendChild(el('p',{class:'cred-empty'}, 'No scope, scp, permissions, roles or groups claim.'));
        right.appendChild(el('h4',{class:'cred-h4-gap'}, 'Custom claims'));
        const customKeys = Object.keys(current.custom);
        if (customKeys.length){
          const t = el('table',{class:'kv'});
          customKeys.forEach(k=>t.appendChild(kvRow(k, valueText(current.custom[k]), {copy: ()=>valueText(current.custom[k])})));
          right.appendChild(t);
        } else right.appendChild(el('p',{class:'cred-empty'}, 'No claims beyond the registered and scope claims.'));
        grid.appendChild(right);

        const hdrJson = JSON.stringify(h, null, 2), plJson = JSON.stringify(p, null, 2);
        const jsonCard = (title, json)=>el('div',{class:'card'}, el('div',{class:'cred-cardhead'}, el('h4',{}, title), copyBtn(json, title+' JSON')), el('pre',{class:'mono-block cred-pre'}, json));
        grid.appendChild(jsonCard('Header', hdrJson));
        grid.appendChild(jsonCard('Payload', plJson));
        grid.appendChild(section('Signature (encoded)',
          el('pre',{class:'mono-block cred-pre'}, current.signature || '(empty)'),
          el('p',{class:'cred-hint'}, 'Shown as Base64url only. Whether it is valid is checked under "Verify signature".')));
        grid.appendChild(verifyCard());
        out.appendChild(grid);
      }

      function verifyCard(){
        const card = el('div',{class:'card'}, el('h4',{}, 'Verify signature'));
        card.appendChild(el('p',{class:'cred-hint'}, 'Checks the signature against a public key you trust. The token is not sent anywhere; a JWKS URL is fetched by this browser without the token.'));
        const seg = el('div',{class:'segmented', role:'radiogroup', 'aria-label':'Key source'});
        const mk = (id, label)=>{ const b = el('button',{type:'button', role:'radio', 'aria-checked':String(keyMode===id)}, label); b.addEventListener('click', ()=>{ keyMode=id; render(); }); return b; };
        seg.appendChild(mk('key','Public key, JWK or JWKS')); seg.appendChild(mk('url','JWKS URL'));
        card.appendChild(el('div',{class:'cred-row'}, seg));
        let field;
        if (keyMode==='key'){
          field = el('textarea',{class:'plain-textarea cred-input cred-keyarea', id:'jwt-key-'+uid(), rows:'5', placeholder:'-----BEGIN PUBLIC KEY-----  or  {"kty":"RSA",...}  or  {"keys":[...]}'});
          field.value = keyText; field.addEventListener('input', ()=>{ keyText = field.value; });
          card.appendChild(el('label',{class:'cred-label', for:field.id}, 'Trusted public key'));
        } else {
          field = el('input',{class:'mini cred-wide', id:'jwt-url-'+uid(), type:'url', placeholder:'https://issuer.example.com/.well-known/jwks.json'});
          field.value = jwksUrl; field.addEventListener('input', ()=>{ jwksUrl = field.value; });
          card.appendChild(el('label',{class:'cred-label', for:field.id}, 'JWKS endpoint (HTTPS)'));
        }
        setSecretAttrs(field);
        card.appendChild(field);
        const result = el('div',{class:'cred-verify-result', role:'status'});
        if (verifyResult) result.appendChild(el('div',{class:'err-banner show '+(verifyResult.valid?'is-ok':'')}, (verifyResult.valid?'Valid: ':'Not valid: ')+verifyResult.reason+(verifyResult.keySource?' ('+verifyResult.keySource+', '+verifyResult.alg+')':'')));
        const btn = el('button',{type:'button', class:'btn primary'}, 'Verify signature');
        btn.addEventListener('click', ()=>runVerify(btn, result));
        card.appendChild(el('div',{class:'cred-row'}, btn));
        card.appendChild(result);
        return card;
      }

      async function fetchJwks(url){
        let u;
        try { u = new URL(url); } catch(e){ throw new Error('Enter a full JWKS URL.'); }
        const local = ['localhost','127.0.0.1','[::1]'].includes(u.hostname);
        if (u.protocol!=='https:' && !(local && u.protocol==='http:')) throw new Error('JWKS URLs must use HTTPS.');
        if (u.username || u.password) throw new Error('Remove credentials from the URL.');
        let res;
        try { res = await fetch(u, {credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'follow', signal: AbortSignal.timeout(10000)}); }
        catch(e){ throw new Error('Could not fetch the JWKS (network error, timeout or the server does not allow browser requests). Paste the JWKS JSON instead.'); }
        if (!res.ok) throw new Error('The JWKS endpoint answered HTTP '+res.status+'.');
        const text = await res.text();
        if (text.length > 1024*1024) throw new Error('The JWKS response is too large.');
        return text;
      }

      async function runVerify(btn, result){
        if (!current) return;
        btn.disabled = true; btn.textContent = 'Verifying…';
        result.textContent = '';
        try{
          const material = keyMode==='url' ? await fetchJwks(jwksUrl.trim()) : keyText;
          verifyResult = await C.verifyJwtSignature(input.value, material);
        }catch(e){
          verifyResult = null;
          btn.disabled = false; btn.textContent = 'Verify signature';
          result.appendChild(el('div',{class:'err-banner show'}, e.message || 'Verification failed.'));
          api.setStatus('Signature check failed', false);
          return;
        }
        render();
        api.setStatus(verifyResult.valid ? 'Signature verified' : 'Signature not valid', verifyResult.valid);
      }

      function decode(){
        const raw = input.value;
        verifyResult = null;
        if (!raw.trim()){ current = null; out.innerHTML=''; clearError(); exportBtn.disabled = true; api.setStatus('Ready'); return; }
        try{
          current = C.parseJwt(raw);
          clearError(); exportBtn.disabled = false;
          render(); refreshStatus(true);
        }catch(e){
          current = null; out.innerHTML=''; exportBtn.disabled = true;
          showError(e instanceof C.JwtError ? e.message : 'Could not decode this token.');
          api.setStatus(e.code==='ENCRYPTED' ? 'Encrypted token' : 'Invalid JWT', false);
        }
      }

      input.addEventListener('input', debounce(decode, 150));
      container.querySelector('[data-act="clear"]').addEventListener('click', ()=>{ input.value=''; keyText=''; jwksUrl=''; decode(); input.focus(); });
      exportBtn.addEventListener('click', ()=>{
        if (!current) return;
        const ts = C.jwtTimeStatus(current.payload);
        const data = {
          header: current.header, payload: current.payload, signature_encoded: current.signature,
          algorithm: current.alg || null, token_type: current.typ || null,
          time_status: {state: ts.state, checked_at: C.formatTimestamp(ts.now), expires_at: ts.exp!=null ? C.formatTimestamp(ts.exp) : null, not_before: ts.nbf!=null ? C.formatTimestamp(ts.nbf) : null, issued_at: ts.iat!=null ? C.formatTimestamp(ts.iat) : null, remaining_seconds: ts.remainingSec},
          scopes: C.scopeList(current.scopes), custom_claims: current.custom,
          signature_verification: verifyResult ? {valid: verifyResult.valid, key_source: verifyResult.keySource, reason: verifyResult.reason} : 'not verified'
        };
        download('jwt-decoded.json', JSON.stringify(data, null, 2), 'application/json');
      });
      timer = setInterval(()=>{ if (current && container.classList.contains('active')) refreshStatus(); }, 1000);
      container._importText = (text)=>{ input.value = text.trim(); decode(); };
      return {
        cleanup: ()=>{ clearInterval(timer); input.value=''; current=null; keyText=''; },
        getState: ()=>({token: input.value}),
        setState: (s)=>{ input.value = s.token||''; decode(); }
      };
    }
  });

  /* =======================================================================
     TOOL: API Key Inspector (local format identification only)
     ======================================================================= */
  registerTool({
    id:'apikey-inspector', name:'API Key Inspector', category:'Security Utilities', icon:'⚇',
    mount(container, api){
      container.innerHTML = `
        <div class="tool-shell">
          <div class="tool-toolbar"><span class="cred-note">Identification runs in this browser. The value is not sent, stored or logged, and it is cleared when you leave this tab.</span></div>
          <div class="cred-scroll">
            <div>
              <label class="cred-label" for="aki-in">Credential</label>
              <textarea class="plain-textarea cred-input cred-secret masked" id="aki-in" rows="3" placeholder="Paste an API key or token"></textarea>
            </div>
            <div class="cred-row">
              <button type="button" class="btn primary" data-act="detect">Detect credential</button>
              <button type="button" class="btn ghost" data-act="clear">Clear</button>
              <label class="toggle-row"><input type="checkbox" data-act="show"> Show value</label>
            </div>
            <div id="aki-out" aria-live="polite"></div>
          </div>
        </div>`;
      const input = container.querySelector('#aki-in'); setSecretAttrs(input);
      const out = container.querySelector('#aki-out');
      const showCb = container.querySelector('[data-act="show"]');

      function emptyState(){
        out.innerHTML = '';
        out.appendChild(el('div',{class:'cred-empty-state'},
          el('p',{}, 'Paste a credential to see what it is: provider, type, prefix, and whether anything in it can be decoded.'),
          el('p',{class:'cred-hint'}, 'Recognised in this release: JWT and JWE, OpenAI key prefixes (sk-proj-, sk-svcacct-, sk-admin-, legacy sk-), PEM certificates and private keys.')));
      }

      function metadataCard(r){
        const card = el('div',{class:'card'}, el('h4',{}, 'Metadata integration'));
        if (r.metadataSource==='openai-admin-api') return keyMetadataCard(card);
        if (r.routeTo){
          const name = r.routeTo==='jwt-tool' ? 'JWT Decoder' : 'X.509 Certificate Decoder';
          card.appendChild(el('p',{class:'cred-p'}, 'Everything readable in this format is decoded locally. No external lookup is needed.'));
          const btn = el('button',{type:'button', class:'btn'}, 'Open in '+name);
          btn.addEventListener('click', ()=>{ const v = C.normalizeInput(input.value).value; clearAll(); sendToTool(r.routeTo, v); });
          card.appendChild(el('div',{class:'cred-row'}, btn));
        } else {
          card.appendChild(el('p',{class:'cred-p'}, 'No metadata integration exists for this format in this release.'));
        }
        return card;
      }

      /* Key metadata: fetched from the Admin API by key ID through this app's server.
         The pasted secret never leaves the page; it is only compared in memory with the
         redacted value OpenAI returns. */
      const lookupForm = {project:'', keyId:''};
      let meta = null;      // {loading} | {error} | {candidates, projectId} | {key, fetchedAt}
      let metaCard = null;
      const FIELDS = [
        ['Key ID', true, k=>k.id],
        ['Key name', true, k=>k.name || '(unnamed)'],
        ['Created date', true, k=>fmtTs(k.createdAt, 'Not reported')],
        ['Expiration date', true, k=>k.expiresAt!=null ? fmtTs(k.expiresAt) : (k.expiresReported ? 'Never (no expiration set)' : 'Not reported')],
        ['Last used date', true, k=>fmtTs(k.lastUsedAt, 'No recorded use')],
        ['Current status', true, k=>C.STATUS_LABELS[k.status]+(k.apiStatus ? ' (OpenAI status: '+k.apiStatus+')' : '')],
        ['Owner type', true, k=>k.ownerType==='service_account' ? 'Service account' : k.ownerType==='user' ? 'User' : 'Not reported'],
        ['Redacted key', true, k=>k.redactedValue || 'Not reported'],
        ['Original secret', false, ()=>'Never returned. OpenAI shows a secret only once, when the key is created.']
      ];
      function pastedSecret(){ return C.normalizeInput(input.value).value; }
      function rerenderMeta(){ const old = metaCard; if (old && old.isConnected) old.replaceWith(keyMetadataCard(el('div',{class:'card'}, el('h4',{}, '')))); }

      async function loadMeta(){
        const pid = lookupForm.project.trim(), id = lookupForm.keyId.trim();
        const q = pid ? '?project_id='+encodeURIComponent(pid) : '';
        if (/^sk-/.test(id)){ meta = {error:'Key ID expects an ID such as key_abc123, not a secret. Nothing was sent.'}; rerenderMeta(); return; }
        meta = {loading: id ? 'Loading '+id+'…' : 'Listing keys to compare redacted values…'}; rerenderMeta();
        try{
          if (id){
            const d = await serverGet('/api/openai/keys/'+encodeURIComponent(id)+q);
            meta = {key: C.normalizeOpenAIKey(d.key, d.projectId), fetchedAt: d.fetchedAt};
          } else {
            const d = await serverGet('/api/openai/keys'+q);
            const secret = pastedSecret();
            const keys = d.keys.map(k=>C.normalizeOpenAIKey(k, d.projectId));
            meta = {projectId: d.projectId, total: keys.length, candidates: keys.filter(k=>C.redactedValueConsistent(secret, k.redactedValue)===true)};
          }
        }catch(e){ meta = {error: e.message}; }
        rerenderMeta();
      }

      function keyMetadataCard(card){
        card.querySelector('h4').textContent = 'Key metadata (OpenAI Admin API)';
        card.appendChild(el('p',{class:'cred-p'}, 'These fields come from the OpenAI Admin API through this app\'s server. The pasted key is never sent: enter the key\'s ID (key_...), or leave Key ID empty to list keys in the project whose redacted value shows the same characters as the pasted key. That comparison runs in this browser.'));

        const f = el('form',{class:'cred-row cred-filters'});
        const tokIn = el('input',{class:'mini', id:'aki-token', type:'password', autocomplete:'off', placeholder: serverSession.token ? 'Token set for this page' : 'TOOLBENCH_ACCESS_TOKEN'});
        const projIn = el('input',{class:'mini', id:'aki-project', placeholder:'proj_... (server default if empty)', autocomplete:'off', spellcheck:'false', value: lookupForm.project});
        const idIn = el('input',{class:'mini', id:'aki-keyid', placeholder:'key_... (optional)', autocomplete:'off', spellcheck:'false', value: lookupForm.keyId});
        const pair = (id, label, inp)=>el('span',{class:'cred-pair'}, el('label',{for:id}, label), inp);
        f.append(pair('aki-token','Access token',tokIn), pair('aki-project','Project ID',projIn), pair('aki-keyid','Key ID',idIn),
          el('button',{type:'submit', class:'btn primary'}, 'Load metadata'));
        f.addEventListener('submit', e=>{
          e.preventDefault();
          const typed = tokIn.value.trim(); tokIn.value = '';
          if (typed) serverSession.token = typed;
          lookupForm.project = projIn.value; lookupForm.keyId = idIn.value;
          if (!serverSession.token){ meta = {error:'Enter the server access token (TOOLBENCH_ACCESS_TOKEN) first.'}; rerenderMeta(); return; }
          loadMeta();
        });
        card.appendChild(f);
        const st = el('span',{class:'cred-meta'}, 'Checking server…');
        const inv = el('button',{type:'button', class:'btn ghost'}, 'Open OpenAI Key Inventory');
        inv.addEventListener('click', ()=>openTool('openai-inventory'));
        card.appendChild(el('div',{class:'cred-row'}, st, inv));
        getHealth().then(h=>{ st.textContent = !h ? 'Server integration: not available (the app is running without its server)' : h.openaiConfigured && h.accessControlConfigured ? 'Server integration: configured' : 'Server integration: reachable, not fully configured'; });

        if (meta && meta.loading) card.appendChild(el('p',{class:'cred-meta', role:'status'}, meta.loading));
        if (meta && meta.error) card.appendChild(el('div',{class:'err-banner show', role:'alert'}, meta.error));
        if (meta && meta.candidates){
          if (!meta.candidates.length){
            card.appendChild(el('p',{class:'cred-empty'}, 'None of the '+meta.total+' keys in '+meta.projectId+' has a redacted value consistent with the pasted key. It may belong to another project, or it may have been deleted.'));
          } else {
            card.appendChild(el('p',{class:'cred-p'}, (meta.candidates.length===1 ? '1 key in '+meta.projectId+' shows' : meta.candidates.length+' keys in '+meta.projectId+' show')+' the same visible characters. Pick one to load its fields.'));
            const ul = el('ul',{class:'cred-findings'});
            meta.candidates.slice(0, 20).forEach(k=>{
              const b = el('button',{type:'button', class:'btn ghost cred-linkbtn', 'aria-label':'Load '+(k.name||k.id)}, 'Load');
              b.addEventListener('click', ()=>{ lookupForm.keyId = k.id; loadMeta(); });
              ul.appendChild(el('li',{}, el('span',{}, (k.name||'(unnamed)')+' · ', el('span',{class:'cred-mono'}, k.id+' · '+k.redactedValue)), b));
            });
            card.appendChild(ul);
          }
        }

        const k = meta && meta.key;
        const t = el('table',{class:'cred-table cred-fields'});
        t.appendChild(el('thead',{}, el('tr',{}, ...['Field','Available from API','Value'].map(h=>el('th',{scope:'col'}, h)))));
        const tb = el('tbody',{});
        FIELDS.forEach(([label, avail, val])=>{
          const v = !avail ? val() : k ? val(k) : 'Not loaded';
          tb.appendChild(el('tr',{}, el('td',{}, label), el('td',{}, avail ? 'Yes' : 'No'),
            el('td',{class: (!k && avail) ? 'cred-dim' : (label==='Key ID' || label==='Redacted key') ? 'cred-mono' : ''}, v)));
        });
        t.appendChild(tb);
        card.appendChild(el('div',{class:'cred-tablewrap'}, t));
        if (k){
          const c = C.redactedValueConsistent(pastedSecret(), k.redactedValue);
          const msg = c===true ? 'The pasted key shows the same visible characters as this key\'s redacted value. That is consistent, not proof: the Admin API cannot confirm which key a secret belongs to.'
            : c===false ? 'The pasted key does not match this key\'s redacted value, so it is a different key.'
            : 'The redacted value could not be compared with the pasted key.';
          card.appendChild(el('div',{class:'err-banner show '+(c===false ? 'is-warning' : 'is-ok')}, msg));
          card.appendChild(el('p',{class:'cred-hint'}, 'Fetched '+fmtTs(meta.fetchedAt)+' with include_disabled=true. Owner, findings and more are in the OpenAI Key Inventory.'));
        }
        metaCard = card;
        return card;
      }

      let lastValue = '';
      function detect(){
        if (input.value!==lastValue){ meta = null; lastValue = input.value; }
        const r = C.detectCredential(input.value);
        out.innerHTML = '';
        if (r.status==='empty'){ emptyState(); api.setStatus('Ready'); return; }
        const statusPill = r.status==='recognized' ? pill(r.confidence==='possible' ? 'Possible match' : 'Recognised format', r.confidence==='possible' ? 'warn' : 'ok')
          : r.status==='malformed' ? pill('Malformed', 'err') : pill('Unsupported format', 'warn');
        const t = el('table',{class:'kv'});
        t.appendChild(kvRow('Provider', r.provider, {mono:false}));
        t.appendChild(kvRow('Credential type', r.credentialType, {mono:false}));
        if (r.prefix) t.appendChild(kvRow('Prefix', r.prefix));
        if (r.format) t.appendChild(kvRow('Format', r.format, {mono:false}));
        if (r.decodable!=null) t.appendChild(kvRow('Decodable', r.decodable ? 'Yes' : 'No', {mono:false}));
        if (r.classification) t.appendChild(kvRow('Security classification', r.classification, {mono:false}));
        t.appendChild(kvRow('Masked value', r.masked));
        t.appendChild(kvRow('Length', r.length+' characters', {mono:false}));
        if (r.headerPreview) t.appendChild(kvRow('Header', JSON.stringify(r.headerPreview)));
        if (r.charset) t.appendChild(kvRow('Character set', r.charset, {mono:false}));
        if (r.entropyBits!=null) t.appendChild(kvRow('Entropy estimate', '~'+r.entropyBits+' bits', {mono:false, hint:'Character-frequency estimate. A hint about randomness, not a strength rating.'}));
        const idCard = el('div',{class:'card'},
          el('div',{class:'cred-row cred-titlerow'}, el('span',{class:'cred-type'}, r.credentialType), statusPill), t);
        out.appendChild(idCard);
        if (r.warning) out.appendChild(el('div',{class:'err-banner is-warning show', role:'alert'}, r.warning));
        const ex = el('div',{class:'card'}, el('h4',{}, 'What this means'));
        (r.explanation||[]).forEach(p=>ex.appendChild(el('p',{class:'cred-p'}, p)));
        (r.notes||[]).forEach(p=>ex.appendChild(el('p',{class:'cred-hint'}, p)));
        out.appendChild(ex);
        if (r.status==='recognized' || r.status==='unsupported') out.appendChild(metadataCard(r));
        api.setStatus(r.status==='recognized' ? r.credentialType : r.status==='malformed' ? 'Malformed credential' : 'Unsupported format', r.status==='recognized' ? true : r.status==='malformed' ? false : null);
      }
      function clearAll(){ input.value=''; lastValue=''; meta=null; lookupForm.keyId=''; emptyState(); api.setStatus('Ready'); }

      input.addEventListener('input', debounce(detect, 200));
      container.querySelector('[data-act="detect"]').addEventListener('click', detect);
      container.querySelector('[data-act="clear"]').addEventListener('click', ()=>{ clearAll(); input.focus(); });
      showCb.addEventListener('change', ()=>input.classList.toggle('masked', !showCb.checked));
      const onPageHide = ()=>clearAll();
      window.addEventListener('pagehide', onPageHide);
      container._importText = (text)=>{ input.value = text.trim(); detect(); };
      emptyState();
      return {
        cleanup: ()=>{ clearAll(); window.removeEventListener('pagehide', onPageHide); },
        onHide: clearAll,
        getState: ()=>({}),
        setState: ()=>{}
      };
    }
  });

  /* =======================================================================
     TOOL: OpenAI Key Inventory (read-only Admin API metadata via this app's server)
     ======================================================================= */
  const PAGE_SIZE = 25;
  registerTool({
    id:'openai-inventory', name:'OpenAI Key Inventory', category:'Security Utilities', icon:'☷',
    mount(container, api){
      container.innerHTML = `
        <div class="tool-shell">
          <div class="tool-toolbar">
            <span class="cred-note">Read-only key metadata from the OpenAI Admin API, fetched by this app's server. The Admin key never reaches the browser.</span>
            <span class="grow"></span>
            <button type="button" class="btn" data-act="refresh" disabled>Refresh</button>
            <button type="button" class="btn" data-act="csv" disabled>Export CSV</button>
            <button type="button" class="btn" data-act="json" disabled>Export JSON</button>
          </div>
          <form class="field-row cred-connect" data-act="connect">
            <label for="oi-token">Access token</label>
            <input class="mini" id="oi-token" type="password" placeholder="TOOLBENCH_ACCESS_TOKEN" autocomplete="off">
            <label for="oi-project">Project ID</label>
            <input class="mini" id="oi-project" placeholder="proj_... (server default if empty)" autocomplete="off" spellcheck="false">
            <button type="submit" class="btn primary">Load inventory</button>
          </form>
          <div class="cred-scroll" id="oi-body"></div>
        </div>`;
      const body = container.querySelector('#oi-body');
      const tokenIn = container.querySelector('#oi-token');
      const projIn = container.querySelector('#oi-project');
      const btns = {refresh: container.querySelector('[data-act="refresh"]'), csv: container.querySelector('[data-act="csv"]'), json: container.querySelector('[data-act="json"]')};
      let inv = null;           // {projectId, fetchedAt, keys:[normalized], truncated}
      let health = null;
      let detail = null;        // {key, findings} or {error}
      const view = {q:'', status:'all', owner:'all', sort:'created-desc', page:0, inactivityDays:90, rotationDays:90, retentionDays:365};

      function setBusy(text){
        body.innerHTML = '';
        body.appendChild(el('div',{class:'cred-empty-state', role:'status'}, el('p',{}, text)));
      }
      function setupState(){
        body.innerHTML = '';
        const box = el('div',{class:'cred-empty-state'});
        if (!health){
          box.appendChild(el('h3',{}, 'This tool needs the Toolbench server'));
          box.appendChild(el('p',{}, 'The page is running as static files, so there is nowhere safe to keep an OpenAI Admin key. Run the bundled server with the key in its environment:'));
          box.appendChild(el('pre',{class:'mono-block cred-pre'}, 'OPENAI_ADMIN_KEY=...  OPENAI_PROJECT_ID=proj_...  TOOLBENCH_ACCESS_TOKEN=...  node server/server.js'));
          box.appendChild(el('p',{class:'cred-hint'}, 'Then open http://127.0.0.1:8787 and enter the access token here. See README, "OpenAI Key Inventory".'));
        } else if (!health.openaiConfigured || !health.accessControlConfigured){
          box.appendChild(el('h3',{}, 'The server is running but not configured'));
          const missing = [!health.openaiConfigured && 'OPENAI_ADMIN_KEY', !health.accessControlConfigured && 'TOOLBENCH_ACCESS_TOKEN'].filter(Boolean).join(' and ');
          box.appendChild(el('p',{}, 'Set '+missing+' in the server environment and restart it.'));
        } else {
          box.appendChild(el('h3',{}, 'Enter the access token to load keys'));
          box.appendChild(el('p',{}, 'The token is kept in this page\'s memory only and is shared with the API Key Inspector. Leave Project ID empty to use the server\'s default project.'));
        }
        body.appendChild(box);
      }
      function errorState(e){
        body.innerHTML = '';
        body.appendChild(el('div',{class:'err-banner show', role:'alert'}, e.message));
        if (e.code==='UNAUTHORIZED'){ tokenIn.value=''; tokenIn.placeholder='TOOLBENCH_ACCESS_TOKEN'; tokenIn.focus(); }
        api.setStatus('Inventory not loaded', false);
      }

      async function load(){
        btns.refresh.disabled = true;
        setBusy('Loading keys from OpenAI…');
        const pid = projIn.value.trim();
        try{
          const data = await serverGet('/api/openai/keys'+(pid ? '?project_id='+encodeURIComponent(pid) : ''));
          inv = {projectId: data.projectId, fetchedAt: data.fetchedAt, truncated: data.truncated, keys: data.keys.map(k=>C.normalizeOpenAIKey(k, data.projectId))};
          view.page = 0; detail = null;
          renderInventory();
          api.setStatus('Loaded '+inv.keys.length+' keys', true);
        }catch(e){ inv = null; errorState(e); }
        btns.refresh.disabled = !serverSession.token;
        btns.csv.disabled = btns.json.disabled = !inv;
      }

      async function lookup(keyId){
        const id = String(keyId||'').trim();
        if (!id) return;
        if (/^sk-/.test(id)){ detail = {error: 'That looks like a secret key, not a key ID. Look keys up by their ID (key_...). The secret was not sent.'}; renderInventory(); return; }
        detail = {loading: id}; renderInventory();
        const pid = (inv && inv.projectId) || projIn.value.trim();
        try{
          const data = await serverGet('/api/openai/keys/'+encodeURIComponent(id)+(pid ? '?project_id='+encodeURIComponent(pid) : ''));
          const key = C.normalizeOpenAIKey(data.key, data.projectId);
          detail = {key, fetchedAt: data.fetchedAt};
        }catch(e){ detail = {error: e.message}; }
        renderInventory();
      }

      function filtered(){
        const q = view.q.toLowerCase();
        let ks = inv.keys.filter(k=>
          (!q || k.name.toLowerCase().includes(q) || k.id.toLowerCase().includes(q) || (k.redactedValue||'').toLowerCase().includes(q)) &&
          (view.status==='all' || k.status===view.status || (view.status==='inactive-any' && k.status!=='active')) &&
          (view.owner==='all' || k.ownerType===view.owner));
        const by = {
          'created-desc': (a,b)=>(b.createdAt||0)-(a.createdAt||0),
          'created-asc': (a,b)=>(a.createdAt||0)-(b.createdAt||0),
          'expires-asc': (a,b)=>(a.expiresAt==null?Infinity:a.expiresAt)-(b.expiresAt==null?Infinity:b.expiresAt),
          'expires-desc': (a,b)=>(b.expiresAt==null?-Infinity:b.expiresAt)-(a.expiresAt==null?-Infinity:a.expiresAt)
        }[view.sort];
        ks = ks.slice().sort(by);
        if (view.finding){
          const a = currentAnalysis();
          ks = ks.filter(k=>(a.findings[k.id]||[]).some(f=>f.code===view.finding));
        }
        return ks;
      }
      function policy(){ return {inactivityDays:+view.inactivityDays, rotationDays:+view.rotationDays, retentionDays:+view.retentionDays}; }
      function currentAnalysis(){ return C.analyzeInventory(inv.keys, policy()); }

      function select(id, label, value, options, onChange){
        const s = el('select',{class:'mini', id});
        options.forEach(([v,t])=>{ const o = el('option',{value:v}, t); if (String(v)===String(value)) o.selected = true; s.appendChild(o); });
        s.addEventListener('change', ()=>onChange(s.value));
        return [el('label',{for:id}, label), s];
      }

      function statusPill(k){
        const kind = {active:'ok', expired:'err', revoked:'err', inactive:'warn', unknown:''}[k.status];
        return pill(C.STATUS_LABELS[k.status], kind);
      }
      function dateCell(sec, now, empty){
        if (sec==null) return el('td',{class:'cred-dim'}, empty);
        return el('td',{title: C.formatTimestamp(sec)}, C.formatTimestamp(sec).slice(0,10), el('div',{class:'cred-hint'}, relative(sec, now)));
      }

      function renderInventory(){
        if (!inv){ setupState(); return; }
        const now = Math.floor(Date.now()/1000);
        const analysis = C.analyzeInventory(inv.keys, {inactivityDays:+view.inactivityDays, rotationDays:+view.rotationDays, retentionDays:+view.retentionDays}, now);
        const s = analysis.summary;
        body.innerHTML = '';

        body.appendChild(el('div',{class:'cred-meta'}, 'Project '+inv.projectId+' · fetched '+fmtTs(inv.fetchedAt)+(inv.truncated ? ' · stopped after 5000 keys' : '')));
        const cards = el('div',{class:'cred-sum'});
        [['Total keys', s.total], ['Active', s.active], ['Inactive or revoked', s.inactiveAll], ['Expired', s.expired], ['Without expiration', s.noExpiration], ['Unused ('+view.inactivityDays+' days)', s.unused]]
          .forEach(([l,n])=>cards.appendChild(el('div',{class:'cred-sumcard'}, el('div',{class:'n'}, String(n)), el('div',{class:'l'}, l))));
        body.appendChild(cards);

        // Policy + findings
        const pol = el('div',{class:'cred-row'});
        pol.append(...select('oi-inact','Inactivity threshold', view.inactivityDays, [[30,'30 days'],[60,'60 days'],[90,'90 days']], v=>{view.inactivityDays=+v; renderInventory();}));
        pol.append(...select('oi-rot','Rotation policy', view.rotationDays, [[90,'90 days'],[180,'180 days'],[365,'365 days']], v=>{view.rotationDays=+v; renderInventory();}));
        pol.append(...select('oi-ret','Retention limit', view.retentionDays, [[180,'180 days'],[365,'365 days'],[730,'730 days']], v=>{view.retentionDays=+v; renderInventory();}));
        const findingsCard = el('div',{class:'card'}, el('h4',{}, 'Security analysis'), pol);
        const LABELS = {'inactive-owner':'active keys whose owner lost project access', 'excessive-retention':'long-lived keys with no expiry', 'no-expiration':'active keys with no expiration date', 'unused':'active keys unused past the threshold', 'rotation-due':'active keys older than the rotation policy', 'expiring-soon':'keys expiring within 14 days', 'expired':'expired keys', 'revoked':'revoked keys', 'inactive':'inactive (disabled) keys', 'stale-record':'old inactive records still listed'};
        const order = ['inactive-owner','excessive-retention','no-expiration','unused','rotation-due','expiring-soon','expired','revoked','inactive','stale-record'];
        const ul = el('ul',{class:'cred-findings'});
        order.filter(c=>analysis.byCode[c]).forEach(c=>{
          const n = analysis.byCode[c];
          const li = el('li',{}, el('b',{}, String(n)), ' '+(n===1 ? LABELS[c].replace(/\bkeys\b/,'key').replace(/\brecords\b/,'record') : LABELS[c]));
          const b = el('button',{type:'button', class:'btn ghost cred-linkbtn', 'aria-label':'Show '+LABELS[c]}, 'Show');
          b.addEventListener('click', ()=>{ view.finding = c; view.page = 0; renderInventory(); });
          li.appendChild(b); ul.appendChild(li);
        });
        if (!ul.children.length) findingsCard.appendChild(el('p',{class:'cred-empty'}, 'No findings for the current thresholds.'));
        else findingsCard.appendChild(ul);
        findingsCard.appendChild(el('p',{class:'cred-hint'}, 'Findings come from OpenAI\'s metadata only. Age or inactivity is a reason to review a key, not evidence that it was compromised.'));
        body.appendChild(findingsCard);

        // Filters
        const fr = el('div',{class:'cred-row cred-filters'});
        const search = el('input',{class:'mini', id:'oi-q', type:'search', placeholder:'Name, key ID or last characters', value:view.q, autocomplete:'off', spellcheck:'false'});
        search.addEventListener('input', debounce(()=>{ view.q = search.value; view.page = 0; renderInventory(); const n = container.querySelector('#oi-q'); if (n){ n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 200));
        fr.append(el('label',{for:'oi-q'}, 'Search'), search);
        fr.append(...select('oi-status','Status', view.status, [['all','All'],['active','Active'],['inactive-any','Not active (any)'],['inactive','Inactive (disabled)'],['expired','Expired'],['revoked','Revoked'],['unknown','Not reported']], v=>{view.status=v; view.page=0; renderInventory();}));
        fr.append(...select('oi-owner','Owner type', view.owner, [['all','All'],['user','User'],['service_account','Service account']], v=>{view.owner=v; view.page=0; renderInventory();}));
        fr.append(...select('oi-sort','Sort', view.sort, [['created-desc','Created, newest first'],['created-asc','Created, oldest first'],['expires-asc','Expires, soonest first'],['expires-desc','Expires, latest first']], v=>{view.sort=v; renderInventory();}));
        body.appendChild(fr);
        if (view.finding){
          const clear = el('button',{type:'button', class:'btn ghost'}, 'Show all keys');
          clear.addEventListener('click', ()=>{ view.finding=null; renderInventory(); });
          body.appendChild(el('div',{class:'cred-row'}, el('span',{class:'cred-meta'}, 'Filtered to: '+LABELS[view.finding]), clear));
        }

        const rows = filtered();
        const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
        view.page = Math.min(view.page, pages-1);
        const pageRows = rows.slice(view.page*PAGE_SIZE, (view.page+1)*PAGE_SIZE);

        const table = el('table',{class:'cred-table'});
        table.appendChild(el('thead',{}, el('tr',{}, ...['Key name','Key ID','Owner','Project','Created','Expires','Last used','Status','Actions'].map(h=>el('th',{scope:'col'}, h)))));
        const tb = el('tbody',{});
        pageRows.forEach(k=>{
          const owner = el('td',{}, k.ownerName || k.ownerId || 'Not reported', el('div',{class:'cred-hint'}, (k.ownerType==='service_account' ? 'Service account' : k.ownerType==='user' ? 'User' : '')+(k.ownerProjectAccess==='inactive' ? ' · no project access' : '')));
          const act = el('button',{type:'button', class:'btn'}, 'Details');
          act.setAttribute('aria-label','Details for '+(k.name||k.id));
          act.addEventListener('click', ()=>lookup(k.id));
          const nf = (analysis.findings[k.id]||[]).filter(f=>f.severity!=='info').length;
          tb.appendChild(el('tr',{},
            el('td',{}, k.name || '(unnamed)', el('div',{class:'cred-hint cred-mono'}, k.redactedValue)),
            el('td',{class:'cred-mono'}, k.id),
            owner,
            el('td',{class:'cred-mono'}, k.projectId),
            dateCell(k.createdAt, now, 'Not reported'),
            dateCell(k.expiresAt, now, k.expiresReported ? 'Never' : 'Not reported'),
            dateCell(k.lastUsedAt, now, 'Never'),
            el('td',{}, statusPill(k), nf ? el('div',{class:'cred-hint'}, nf+(nf===1?' finding':' findings')) : ''),
            el('td',{}, act)));
        });
        table.appendChild(tb);
        if (!rows.length) body.appendChild(el('p',{class:'cred-empty'}, inv.keys.length ? 'No keys match these filters.' : 'This project has no API keys.'));
        else body.appendChild(el('div',{class:'cred-tablewrap'}, table));

        const pager = el('div',{class:'cred-row'});
        const prev = el('button',{type:'button', class:'btn'}, 'Previous'); prev.disabled = view.page===0;
        const next = el('button',{type:'button', class:'btn'}, 'Next'); next.disabled = view.page>=pages-1;
        prev.addEventListener('click', ()=>{ view.page--; renderInventory(); });
        next.addEventListener('click', ()=>{ view.page++; renderInventory(); });
        pager.append(prev, el('span',{class:'cred-meta'}, 'Page '+(view.page+1)+' of '+pages+' · '+rows.length+' keys'), next);
        body.appendChild(pager);

        // Lookup by key ID + detail
        const lk = el('form',{class:'cred-row'});
        const lkIn = el('input',{class:'mini', id:'oi-keyid', placeholder:'key_...', autocomplete:'off', spellcheck:'false'});
        lk.append(el('label',{for:'oi-keyid'}, 'Look up a key by ID'), lkIn, el('button',{type:'submit', class:'btn'}, 'Look up'));
        lk.addEventListener('submit', e=>{ e.preventDefault(); lookup(lkIn.value); });
        body.appendChild(lk);
        if (detail) body.appendChild(detailCard(now));
      }

      function detailCard(now){
        const card = el('div',{class:'card', id:'oi-detail'}, el('h4',{}, 'Key details'));
        if (detail.loading){ card.appendChild(el('p',{role:'status'}, 'Loading '+detail.loading+'…')); return card; }
        if (detail.error){ card.appendChild(el('div',{class:'err-banner show', role:'alert'}, detail.error)); return card; }
        const k = detail.key;
        const t = el('table',{class:'kv'});
        const ts = (sec, empty)=> sec==null ? empty : fmtTs(sec)+'  ('+relative(sec, now)+')';
        t.appendChild(kvRow('API key ID', k.id, {copy: k.id}));
        t.appendChild(kvRow('API key name', k.name, {mono:false}));
        t.appendChild(kvRow('Redacted key', k.redactedValue));
        t.appendChild(kvRow('Created', ts(k.createdAt, 'Not reported'), {mono:false}));
        t.appendChild(kvRow('Expires', k.expiresAt!=null ? ts(k.expiresAt) : (k.expiresReported ? 'Never (no expiration set)' : 'Not reported by OpenAI'), {mono:false}));
        t.appendChild(kvRow('Last used', ts(k.lastUsedAt, 'No recorded use'), {mono:false}));
        t.appendChild(kvRow('Revoked', k.deletedAt!=null ? ts(k.deletedAt) : (k.deletedReported ? 'No' : 'Not reported'), {mono:false}));
        t.appendChild(kvRow('Status', C.STATUS_LABELS[k.status]+(k.apiStatus ? ' (OpenAI status: '+k.apiStatus+')' : ''), {mono:false}));
        t.appendChild(kvRow('Owner type', k.ownerType==='service_account' ? 'Service account' : k.ownerType==='user' ? 'User' : null, {mono:false, empty:'Not reported'}));
        t.appendChild(kvRow('Owner name', k.ownerName, {mono:false, empty:'Not reported'}));
        t.appendChild(kvRow('Owner email', k.ownerEmail, {mono:false, empty:'Not reported'}));
        t.appendChild(kvRow('Owner role', k.ownerRole, {mono:false, empty:'Not reported'}));
        t.appendChild(kvRow('Owner project access', k.ownerProjectAccess, {mono:false, empty:'Not reported'}));
        t.appendChild(kvRow('Project', k.projectId));
        card.appendChild(t);
        const f = C.analyzeKey(k, {inactivityDays:view.inactivityDays, rotationDays:view.rotationDays, retentionDays:view.retentionDays}, now);
        if (f.length){
          const ul = el('ul',{class:'cred-findings'});
          f.forEach(x=>ul.appendChild(el('li',{}, pill(x.severity==='high'?'High':x.severity==='medium'?'Review':'Note', x.severity==='high'?'err':x.severity==='medium'?'warn':''), el('span',{}, el('b',{}, x.title), ': '+x.detail))));
          card.appendChild(ul);
        }
        card.appendChild(el('p',{class:'cred-hint'}, 'Fetched '+fmtTs(detail.fetchedAt)+' with include_disabled=true, so disabled and revoked keys are returned when OpenAI still retains them.'));
        return card;
      }

      container.querySelector('[data-act="connect"]').addEventListener('submit', e=>{
        e.preventDefault();
        const typed = tokenIn.value.trim();
        if (typed) serverSession.token = typed;   // an empty field keeps the token already set
        tokenIn.value = '';         // keep the token out of the DOM once read
        tokenIn.placeholder = serverSession.token ? 'Token set for this page' : 'TOOLBENCH_ACCESS_TOKEN';
        if (!serverSession.token){ tokenIn.focus(); return; }
        load();
      });
      btns.refresh.addEventListener('click', load);
      btns.csv.addEventListener('click', ()=>{
        if (!inv) return;
        const a = currentAnalysis();
        download('openai-keys-'+inv.projectId+'.csv', C.keysToCsv(filtered(), a.findings), 'text/csv');
      });
      btns.json.addEventListener('click', ()=>{
        if (!inv) return;
        const a = currentAnalysis();
        download('openai-keys-'+inv.projectId+'.json', JSON.stringify({project_id: inv.projectId, fetched_at: C.formatTimestamp(inv.fetchedAt), policy: a.policy, summary: a.summary, keys: filtered().map(k=>Object.assign({}, k, {findings: a.findings[k.id]}))}, null, 2), 'application/json');
      });

      setBusy('Checking for the Toolbench server…');
      fetch('/api/health', {cache:'no-store', credentials:'same-origin'})
        .then(r=>r.ok ? r.json() : Promise.reject()).then(h=>{ health = h; })
        .catch(()=>{ health = null; })
        .then(()=>{ if (!inv) setupState(); });
      return {
        cleanup: ()=>{ inv=null; detail=null; },
        getState: ()=>({}),
        setState: ()=>{}
      };
    }
  });
})();
