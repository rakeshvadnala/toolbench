# Toolbench

A modern, offline-first developer utility toolkit that runs entirely in the browser, with no build step. One optional tool, the OpenAI Key Inventory, needs the small bundled Node server; everything else works as plain static files. Built with vanilla HTML, CSS, and JavaScript, styled like a lightweight desktop IDE (VS Code / DevToys inspired).

## Features

**Shell**
- Collapsible sidebar with search/filter, favorites, and categorized tools
- Tabbed workspace — open multiple tools at once, close/reopen freely
- **Duplicate any tab** to work on a second, fully independent instance of the same tool (state — content, queries, selections — carries over into the clone; editing one never affects the other); double-click a tab to rename it
- Command palette (`Ctrl/Cmd + K`) to jump to any tool or command
- Light and dark themes (neutral grays, one blue accent); follows the system setting until you pick one
- Settings panel (font size, indent size, tab restore)
- Workspace auto-saved to `localStorage` — reload and pick up where you left off
- Drag a file onto **Import** to route it straight into the matching tool

**Core Tools**
- **JSON Path Finder**: click any node in the tree to get its JSONPath or JavaScript path; type a JSONPath to highlight matches; beautify/minify, live validation and bracket matching
- **JSON Beautifier**: input and output side by side; beautify or minify with 2/3/4-space or tab indent, sort keys, code or tree output, exact line and column for errors, and Repair for near-JSON (comments, single quotes, unquoted keys, trailing commas)
- **XML Path Finder**: click any element, attribute or text node to get its XPath (indexed or generic, namespace-aware); type an XPath to highlight matches; beautify/minify and live validation
- **XML Beautifier**: input and output side by side; beautify or minify with 2/3/4-space or tab indent, self-closing empty elements, keep or drop comments, code or tree output (click a node for its XPath), exact line and column for errors. Escaping, comments, CDATA, processing instructions, DOCTYPE and the XML declaration are preserved; mixed content and xml:space="preserve" are left exactly as written
- **YAML Beautifier**: input and output side by side; beautify or compact, output as YAML or JSON, indent, quote style, sort keys and line wrapping; multi-document files; exact line and column for errors. Dates stay as written and merge keys (`<<`) are resolved. Comments are not kept (the output is rebuilt from the data), and the tool says so when the input has any
- **SQL Formatter**: input and output side by side, live; tokenizer-based formatting that keeps strings and comments intact; dialect, indent and keyword-case options; minify
- **Text / JSON Diff** — line-level diff, JSON-aware comparison (key sorting), ignore-whitespace mode
- **Data Converter** — JSON ⇄ YAML ⇄ CSV ⇄ XML
- **CSV ⇄ JSON** — a dedicated, richer converter: header detection, dot-path nesting (`address.city` ⇄ nested objects), table preview, file import/export
- **Cron Builder** — visual field-by-field builder, manual editor with validation, common presets, human-readable translation in both directions, and a next-5-runs calculator (standard 5-field Unix cron, plus a basic 6-field seconds variant — no `L`/`W`/`#` Quartz tokens)

**Notes Workspace**
- **Markdown Notes** — a local, offline notes app in the Obsidian/Typora mould:
  - Nested folders, favorites, pinning, full-text + tag search
  - CodeMirror editor with Editor / Split / Preview modes
  - GFM preview (tables, task lists, code fences) via `marked` + `DOMPurify`, syntax-highlighted code blocks, one-click copy; `html` code blocks have a **Preview** button that renders them in a sandboxed frame (`<style>` tags outside code blocks are removed so a note cannot restyle the app)
  - Mermaid diagrams and KaTeX math, rendered live
  - `[[Wikilinks]]` with autocomplete-as-you-type and an automatic backlinks panel
  - Tags with color coding, inline find & replace, word count / reading time / cursor position
  - 12 built-in templates (README, meeting notes, bug report, ADR, sprint planning, and more)
  - Export a note as `.md`, `.html`, or `.txt`, or straight to print/PDF
  - Export/import the whole notes workspace as JSON
  - Paste or drag an image straight into a note (embedded as a data URL)

**Security Utilities**
- **X.509 Certificate Decoder** (see below; unchanged)
- **JWT Decoder**: header, payload and encoded signature; registered claims (`alg`, `typ`, `iss`, `sub`, `aud`, `iat`, `exp`, `nbf`, `jti`) with readable UTC times, Active / Expired / Not yet valid status and a live remaining-validity countdown; scopes and permissions (`scope`, `scp`, `permissions`, `roles`, `groups`); custom claims; copy any claim; export the decoded token as JSON. Decoding is never shown as verification: a separate **Verify signature** step checks RS/PS/ES 256-512 and EdDSA signatures with WebCrypto against a public key (PEM), JWK, pasted JWKS or a JWKS URL. HMAC (`HS*`) and `alg: none` are refused rather than "verified"
- **API Key Inspector**: paste a credential and get local format identification (provider, type, prefix, format, whether it is decodable, security classification, masked value). Recognises JWT and JWE, OpenAI prefixes (`sk-proj-`, `sk-svcacct-`, `sk-admin-`, legacy `sk-` as a possible match), Anthropic `sk-ant-` (so it is not mistaken for OpenAI), PEM certificates and private keys; anything else is reported as unsupported. OpenAI keys are opaque: the tool says so and never pretends to read a date or owner from the string. The value is not sent, stored or logged, is masked on screen by default, and is cleared when you leave the tab. For OpenAI keys, with the server running, a Key metadata table shows each field and whether the Admin API returns it (key ID, name, created, expiration, last used, status, owner type, redacted key; never the original secret). Load it by key ID, or leave the ID empty to list keys whose redacted value has the same visible characters as the pasted key. That comparison runs in the browser and is reported as consistent, not as a match
- **OpenAI Key Inventory** (needs the server, see below): read-only metadata for a project's API keys from the OpenAI Admin API. Summary cards (total, active, inactive or revoked, expired, without expiration, unused), search by name / key ID / last characters, filter by status and owner type, sort by created or expiry date, pagination, CSV and JSON export, refresh, and per-key details by key ID (with `include_disabled=true`, so disabled and revoked keys are shown while OpenAI retains them). Security analysis with configurable thresholds (inactivity 30/60/90 days, rotation 90/180/365, retention 180/365/730): no expiration, expired, unused, revoked or disabled, owner lost project access, rotation due, long-lived. Findings are review prompts; nothing is ever labelled compromised

**Developer Utilities**
- Base64 Utility (text and file encoding, UTF-8 safe)
- URL Encoder/Decoder with a live query-parameter builder
- Regex Tester (live matches, capture groups, common pattern presets)
- UUID Generator (v4, v7, v1-style; single or batch)
- Hash Generator (MD5, SHA-1, SHA-256, SHA-512)
- Timestamp Converter (Unix seconds/ms, ISO 8601, local/UTC, relative time, live clock)
- Number Base Converter (binary/octal/decimal/hex, live, arbitrary-precision via `BigInt`)
- Text Case Converter (camelCase, PascalCase, snake_case, kebab-case, CONSTANT_CASE, Title/Sentence/upper/lower)
- Random Generator (passwords, random strings, hex tokens, PINs — configurable charset, live entropy estimate)
- HTTP Status Code Reference (searchable, categorized 1xx–5xx)
- Color Picker & Converter (HEX/RGB/RGBA/HSL, complementary/analogous/monochrome palettes, WCAG contrast checker)
- Markdown Table Generator (visual spreadsheet-style grid with per-column alignment)
- **X.509 Certificate Decoder** (listed under Security Utilities) — subject/issuer/validity/serial/signature algorithm/SAN/fingerprints, hand-written DER parser (no ASN.1 library), verified against real openssl-generated certificates including an expired cert and a leaf+root chain
- **QR Code Generator & Reader** — text/URL/email/Wi-Fi/vCard generation, decode from an uploaded image or a live webcam scan, download as PNG
- **JS / CSS / HTML Beautifier**: input and output side by side, live; beautify with `js-beautify`, minify JavaScript with `Terser` (a real minifier) and CSS/HTML with small tokenizers that leave strings, `<pre>`, `<textarea>`, `<script>` and `<style>` alone; JavaScript syntax errors and unbalanced CSS braces are reported with line and column. In HTML mode, **Preview** renders the page in a sandboxed frame
- **Image Editor** — resize (aspect-locked), crop, rotate, flip, JPEG compression with live size estimate, all on `<canvas>`, nothing uploaded anywhere

Everything runs client-side. Nothing you paste into Toolbench leaves your browser, with one thing to know: an HTML preview loads whatever the HTML references, and its scripts can make network requests (they cannot read Toolbench's saved data), so preview only HTML you trust. The only network calls added for security tools are a JWKS URL you choose to fetch (the token is not sent) and the OpenAI Key Inventory's calls to this app's own server.

## Getting started

No install, no build:

```bash
git clone https://github.com/rakeshvadnala/toolbench.git
cd toolbench
```

Then just open `index.html` in a browser — or serve it locally if you prefer:

```bash
npx serve .
```

## OpenAI Key Inventory (optional server)

The OpenAI Admin API key must never reach a browser, so the inventory talks to a small server that ships with the repo (Node 20+, no dependencies):

```bash
OPENAI_ADMIN_KEY=...            # an OpenAI Admin API key, kept only in the server environment
OPENAI_PROJECT_ID=proj_...      # default project; the UI can override it
TOOLBENCH_ACCESS_TOKEN=...      # a long random string people must enter to read metadata
npm start                       # serves the app and the API on http://127.0.0.1:8787
```

- Read-only: only `GET /v1/organization/projects/{project_id}/api_keys` (with `status=all&owner_project_access=any`, following `has_more` / `after`) and `GET .../api_keys/{api_key_id}?include_disabled=true`. No revoke or update calls exist.
- Every metadata request needs `Authorization: Bearer <TOOLBENCH_ACCESS_TOKEN>`; without that variable the API refuses all metadata requests. Same-origin only, rate limited per client (`TOOLBENCH_RATE_LIMIT`, default 30/min), 15 s upstream timeout, HTTPS to OpenAI.
- Logs hold method, path, status and duration only: no headers, query strings or keys. Responses pass through only documented metadata fields.
- Errors are mapped to plain messages (bad Admin key, missing permission, unknown project or key ID, rate limited, timeout, OpenAI unavailable) without upstream details.
- `OPENAI_ALLOWED_PROJECT_IDS` (optional, comma-separated) limits which projects token holders may query.
- Binds to 127.0.0.1 by default. To expose it beyond your machine, put it behind HTTPS and your own sign-in, and set `HOST`.
- The Admin API cannot look a key up by its secret. The inventory finds keys by ID, name or the last characters of the redacted value; it never claims a pasted key matches an entry.

Tests (synthetic credentials and a local fake of the Admin API, nothing leaves 127.0.0.1): `npm test`.

## Project structure

```
toolbench/
├── index.html           # app shell markup
├── styles.css
├── app.js               # shell logic (tabs, sidebar, palette, persistence)
│                        # + one registerTool({...}) block per tool
├── credentials.js       # pure credential library: detection registry, JWT decode/verify,
│                        # key metadata model, security analysis, CSV export (browser + Node)
├── credential-tools.js  # JWT Decoder, API Key Inspector, OpenAI Key Inventory
├── server/              # optional Node server for the inventory (not served to browsers)
└── test/                # node --test suites
```
- New credential formats: push a detector onto `DETECTORS` in `credentials.js`; the inspector renders whatever fields it returns.

- Toolbench uses a small plugin registry: every tool is a single object pushed into a `TOOLS` array with a `mount(container, api)` function. The shell has no knowledge of what any individual tool does — adding tool #26 means writing one new `registerTool({...})` block and nothing else.
- For tab cloning to carry a tool's live state, `mount()` can return `{cleanup, getState, setState}` instead of a bare cleanup function — `getState()` snapshots the tool's current fields, `setState(snapshot)` restores them into a new tab. This is optional; a tool that skips it still works, its clones just open at defaults.
- The Markdown Notes tool lazy-loads its own dependencies (`marked`, `DOMPurify`, `highlight.js`, `Mermaid`, `KaTeX`) the first time it's opened, so the rest of the app doesn't pay for them.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl/Cmd + K` | Open command palette |
| `Ctrl/Cmd + Shift + P` | Open command palette |
| `Ctrl/Cmd + W` | Close active tab |
| `Esc` | Close palette / settings |

## Known limitations

Toolbench is an actively-developed MVP, not a finished product. Current gaps, tracked for future releases:

- Editors use CodeMirror 5 rather than Monaco
- No web worker / virtual scrolling pipeline yet — large files (tens of MB+) will be slow
- No drag-to-reorder tabs or split-pane view
- JSONPath and XPath support the common real-world syntax, not the full spec
- CodeMirror, js-yaml, and PapaParse load from a CDN, so first load needs an internet connection
- Markdown Notes stores everything in `localStorage` (not IndexedDB / File System Access API) — fine for personal note-taking, not built for thousands of notes; no drag-to-reorder in the folder tree; no version history beyond the editor's own undo stack; pasted images are embedded as data URLs rather than managed as separate assets
- Cron Builder supports standard 5-field Unix cron plus a basic 6-field seconds variant; Quartz-only tokens (`L`, `W`, `#`, `?`) aren't supported, and the human → cron translator only recognizes common phrasings, not free-form English
- X.509 decoder shows subject/issuer/validity/SAN/extensions/fingerprints but doesn't verify signatures or check revocation (no network calls happen at all — that's by design, but it means "valid" only means "well-formed and within its date range," not "trusted")
- QR reader's webcam scanning needs camera permission and HTTPS (or localhost) to work in most browsers
- Image Editor supports 90°-step rotation only (no arbitrary-angle rotation), and crop is a simple drag-rectangle rather than a resizable/draggable crop box
- Not yet built: EXIF viewer, Base64⇄image utility as its own tool (Image Editor covers export, but not raw Base64 round-tripping), and a full ASCII/Unicode/emoji explorer

See [CHANGELOG.md](CHANGELOG.md) for release history and [CONTRIBUTING.md](CONTRIBUTING.md) if you'd like to help close these gaps.

## License

[MIT](LICENSE)
