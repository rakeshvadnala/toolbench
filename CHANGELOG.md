# Changelog

All notable changes to this project will be documented here.

## Unreleased

### Changed: Markdown Notes
- `html` code blocks have a Preview button (sandboxed frame).
- Sidebar, tag, outline and backlink controls are real buttons; view mode, favorite and pin show their pressed state.
- Preview text keeps a readable width; outline and backlinks stay compact and hide when empty.
- Fixed: on phones the notes sidebar stayed narrow instead of full width.
- Fixed: `[[links]]` inside code were shown as raw HTML. `<style>` tags in a note no longer restyle the app. Exported and printed notes no longer include the on-screen buttons.

### Added: HTML preview
- JS / CSS / HTML Beautifier: a Preview button (HTML mode) renders the input in a sandboxed frame. Scripts run, but cannot reach Toolbench data.

### Added: Security Utilities (JWT Decoder, API Key Inspector, OpenAI Key Inventory)
- New sidebar group. The X.509 Certificate Decoder moves into it; its parsing code is unchanged.
- JWT Decoder rebuilt (same tool id, so saved tabs reopen): registered, scope and custom claims with copy buttons, readable times, Active / Expired / Not yet valid with a live countdown, JSON export, and a separate signature check with a public key, JWK, JWKS or JWKS URL (WebCrypto; HMAC and `none` refused).
- API Key Inspector: local identification of JWT / JWE, OpenAI key prefixes, Anthropic keys, PEM certificates and private keys, with masking. Secrets are not stored, sent or logged and are cleared when the tab is left. For OpenAI keys it shows the Admin API metadata fields, loaded by key ID or found by comparing redacted values in the browser.
- OpenAI Key Inventory: read-only Admin API metadata through a new optional, dependency-free Node server (`server/`), with summary cards, search, filters, sort, pagination, CSV/JSON export and configurable security analysis.
- `credentials.js` holds the shared logic; `npm test` runs 19 tests with synthetic credentials.
- Shell: tools can return `onHide` from `mount()` to react when their tab is hidden.

### Added: YAML Beautifier
- Input and output side by side, updating as you type. Beautify or Compact (one line per document); output as YAML or JSON. Options: indent 2 or 4, quotes only when needed / single / double, sort keys, wrap long lines.
- Multi-document files (`---`) are kept as separate documents. Dates stay as written instead of becoming timestamps; merge keys (`<<`) are resolved.
- Errors give the exact line and column with Go to error. When the input has comments, a notice says they are not kept, since formatting rebuilds YAML from its data.

### Changed: JS / CSS / HTML Beautifier (was JS / CSS Beautifier & Minifier)
- Same layout as the other beautifiers: live output, indent 2/4/tab, Keep comments, Copy and Download for the output, Load sample, Clear. Moved to Core Tools beside the other formatters.
- HTML added (beautify and minify). Minify collapses whitespace but leaves `<pre>`, `<textarea>`, `<script>` and `<style>` exactly as written.
- JavaScript syntax errors show the exact line and column (from Terser's parser) while the beautified output is still shown; ES modules (`import`/`export`) are accepted.
- CSS minify no longer touches the inside of strings (for example `content: " ; "`); unbalanced braces are reported with line and column.
- CSS and HTML syntax coloring in the editors.
- Tabs saved with the old tool open with their code and language intact.

### Changed: lighter block highlight in JSON Path Finder
- With the cursor inside an array or object, its lines get one light, even soft-amber tint with a thin amber edge, instead of patchy gray boxes behind each word. The matching brackets get a soft amber tint instead of an outlined box. Amber keeps it distinct from the blue used for selection. Blocks on a single line are tinted inline.

### Added: XML Beautifier
- Input and output side by side, updating as you type. Beautify or Minify, indent 2/3/4 spaces or tab, Self-close empty elements, Keep comments. Output as code or as a collapsible tree (click a node for its XPath, Copy XPath, Copy value).
- Errors give the exact line and column, highlight the line and offer Go to error; the last good output stays visible, dimmed.
- Output header shows element count, depth and size.

### Fixed: XML Path Finder Beautify and Minify
- Beautify wrote text and attribute values back unescaped (`&amp;` became `&`, so the result was no longer valid XML) and dropped comments, CDATA, processing instructions and the XML declaration. Both tools now share one formatter that keeps all of these, leaves mixed content and `xml:space="preserve"` untouched, and gives the same result when run twice.
- Minify no longer strips whitespace inside mixed content.
- Parse errors show "Line N, column M" in a consistent format.

### Changed: blue app icon
- The app icon, Apple touch icon and favicons (PNG and ICO) are recolored to match the theme: the same bracket mark in white on a blue tile.

### Changed: clean neutral theme with a blue accent
- Replaced the five warm "workshop" themes with two neutral ones, Light and Dark, sharing one blue accent. With no saved choice the app follows the system light/dark setting; earlier saved themes map to the matching new one.
- Code colors (editors, trees, notes, diagrams) come from one set of tokens and read the same in every tool.
- Removed the ruler strip under the top bar and the Fraunces display font; everything uses IBM Plex Sans and Mono.

### Added: JSON Beautifier
- Input and output side by side, updating as you type. Beautify or Minify, indent 2/3/4 spaces or tab, Sort keys. Output as code or as a collapsible tree (click a node for its path, Copy path, Copy value).
- Errors give the exact line and column with what was expected, highlight the line, and offer Go to error and Repair. Repair fixes comments, single quotes, unquoted keys, trailing commas, NaN/undefined and Python True/False/None.
- Output header shows key count, depth and size.

### Fixed
- JSON Path Finder no longer shows an empty match badge before a path is entered.

### Changed: SQL Formatter has input and output side by side
- Input on the left, formatted output on the right with a draggable divider, so your original SQL is never overwritten. Output updates as you type (Live, on by default) and whenever an option changes.
- Options: dialect (Standard SQL, MySQL, PostgreSQL, SQL Server, Oracle, SQLite), indent (2 spaces, 4 spaces, tab) and keyword case (UPPERCASE, lowercase, as typed). Copy and Download take the output.
- New formatter built on a tokenizer: strings, quoted identifiers and comments are left exactly as written (keywords inside `'quotes'` are no longer uppercased, comments are no longer dropped). Each clause starts a line with its contents indented, list commas break lines, subqueries and CASE blocks indent, and function calls, `IN (...)` lists and `OVER (...)` windows stay on one line. Handles CTEs, set operations, `JOIN ... USING`, `CREATE TABLE` column lists, MySQL `ON DUPLICATE KEY UPDATE` and `#` comments, PostgreSQL `::` casts and `$$` strings, and SQL Server `[brackets]`. Formatting already formatted SQL gives the same result.
- Minify keeps comments (line comments become `/* */` so nothing after them is lost).
- Unclosed strings, comments and parentheses show a warning instead of silently producing odd output.

### Changed: XML Path Finder works like JSON Path Finder
- Same layout: XML on the left, a clickable tree on the right, one XPath bar on top. Click any element, attribute, text or comment to get its XPath, with Copy path and a preview of the selected value (Copy value).
- Two path styles: Indexed (`/store/book[2]/title`) points at that one node; Generic (`/store/book/title`) matches every node like it. Prefixed namespaces (`dc:title`) and default namespaces (`*[local-name()='title']`) produce paths that evaluate correctly.
- Typing an XPath highlights the matched nodes in the tree and lists them in a Matches pane with a draggable divider. Functions such as `count(//book)` show their result; a syntax error says so instead of failing silently. Parse errors show the actual message without the browser's page boilerplate.

### Fixed: large documents in both path finders
- Long child lists render 500 at a time with a Show more button, so a 20,000-item array or element list opens in under a second. Matched and selected nodes always render, even deep in a long list.

### Changed: JSON Path Finder works like a path finder
- Click any node in the tree to get its path in the new path bar at the top, with Copy path and a preview of the selected value (Copy value). Paths come out as JSONPath (`$.store.book[0].title`) or as a JavaScript accessor (`x.store.book[0].title`); keys that need quoting use brackets (`$["next page"]`).
- The tree shows one node per row with item counts on arrays and objects, indent guides, Expand all and Collapse all, and full keyboard control (arrows, Home, End, Enter). Large documents open two levels deep and render deeper levels on demand.
- Typing a JSONPath highlights exactly the matched nodes (not every node with an equal value) and lists them in a Matches pane. The pane only shows when a query matches several nodes or none, and its divider can be dragged, moved with Up/Down, or double-clicked to reset.

### Fixed: code editors fill their pane
- Editors in JSON Path Finder, XML Path Finder, SQL Formatter, Markdown Notes and the JS/CSS Beautifier stopped at 300px and left an empty block below. They now fill the pane at any window height.

### Changed: no blue or purple anywhere
- Replaced the Blueprint theme with Ember. Code and tree syntax colors, note code blocks, diagram colors, exported HTML, link colors and the color-tool defaults now use warm hues only. The app icons and favicons are redrawn in brass on graphite (same bracket mark). Blue-tinted emoji icons were replaced with plain glyphs.

### Added: five themes
- Graphite (brass, default), Ember (coral) and Solder (lime) for dark; Paper (brass) and Sage (green) for light. Pick one in Settings, from the command palette ("Theme: ..."), or click the theme button to step to the next. Saved dark/light choices carry over as Graphite/Paper.

### Changed: workshop rebrand
- New visual system in `styles.css` (moved out of `index.html`): warm graphite and paper neutrals, one brass accent, IBM Plex Sans/Mono, Fraunces for the wordmark. Direction is recorded in `DESIGN.md`.
- Removed the blue-to-purple gradient, glow, glass blur and ambient background. Radii are small and consistent, shadows only on floating layers.
- Text wordmark replaces the old logo image in the topbar (no new logo chosen yet).
- Page title, meta description and empty state rewritten. Added the missing `site.webmanifest`; dropped the dead `logo.svg` link.
- Em dashes removed from interface text.

### Fixed: accessibility and mobile
- Sidebar entries, tabs, favorites, duplicate and close are real buttons, reachable and operable from the keyboard. F2 renames the focused tab.
- Labels, landmarks, ARIA names on icon buttons, one visible focus style, pointer cursors, 44px touch targets on small screens.
- Side-by-side panes and the Notes layout stack on narrow screens instead of overflowing.
- Scripts load with `defer`. Filter and command palette show a message when nothing matches.

## v1.6.2 (2026-07-22)

### Fixed

- The vertical divider between side-by-side panes (e.g. Raw/Encoded in URL Encoder, the two sides of Text/JSON Diff, Data Converter, etc.) was nearly invisible in dark theme. Root cause: it used the same subtle `--glass-border` token designed for glass chrome elements sitting over a blurred/ambient backdrop — but pane dividers sit between two opaque solid-color panels with no blur behind them, so that subtlety just read as invisible. Switched to the more visible `--border` token. Since this is a shared style, the fix applies consistently to every tool with side-by-side panes, not just URL Encoder/Decoder.

## v1.6.1 (2026-07-22)

### Fixed — URL Encoder / Decoder

- Root cause of "decoding doesn't work": neither field updated live — both Encode and Decode only ran on an explicit button click, so typing into the Encoded field did nothing until you clicked. The underlying `decodeURIComponent` logic itself was already correct (verified separately). Both fields now update instantly as you type, matching the encoder's expected behavior.
- Malformed percent-encoded input (a stray `%`, `%zz`, a truncated UTF-8 sequence) now shows a clear, specific error message instead of failing silently — previously the only feedback was a small status-bar label that was easy to miss
- Toggling "Component encode" now live-recomputes the encoded output instead of requiring a manual re-click

### Testing

- Verified with 25 targeted test cases covering: standard percent-encoded characters (`%20`, `%3A`, `%2F`, `%40`, `%25`, etc.), UTF-8/Unicode decoding (accented Latin, CJK, and 4-byte emoji sequences), malformed-input handling and recovery, live real-time behavior in both directions, encode↔decode round-trip consistency, and non-component mode (`encodeURI`/`decodeURI`)

## v1.6.0 (2026-07-22)

### Changed — Design system refresh

- Refined the visual language toward something more restrained and premium: dialed back glow to a few signature accents (primary buttons, active tab, command palette) instead of applying it everywhere; clearer depth hierarchy between surface levels
- Fixed icon inconsistency: 3 tools used full-color emoji (🔑🔒🖼) mixed with plain glyphs of different visual weight — swapped for monochrome symbols so the sidebar reads as one coherent icon system, and forced text-style (non-emoji) rendering everywhere icons appear
- Added a subject-appropriate signature detail: sidebar category labels now render `// Core Tools` style, like code comments — fitting for a developer tool rather than generic decorative styling
- Added motion tokens with full `prefers-reduced-motion` support across the app

### Added — Cross-cutting UX

- **Fullscreen toggle** in the topbar (and browser's native F11)
- **Global drag-and-drop**: drop a file anywhere in the window and it routes to the matching tool, same as the Import button — extended the file→tool mapping to cover Markdown, JS/CSS, and PEM certificates too
- **Responsive drawer sidebar** for tablet and mobile: hamburger toggle, slide-in drawer with backdrop, auto-closes after selecting a tool

### Fixed

- The Image Editor and Notes tool already had their own drag-and-drop handlers; adding the new global one would have caused both to fire on the same drop. Fixed by scoping the existing handlers with `stopPropagation()` — verified a dropped image opens in exactly one place, not two

### Known limitations

- No full custom SVG icon library yet — icons are now consistent monochrome glyphs, not a bespoke icon set
- Complex multi-pane tools (Notes' three-pane view, side-by-side editor+preview tools) use the drawer sidebar and responsive toolbar wrapping at small widths, but don't yet have bespoke mobile-specific layouts — some remain tightest to use on a phone

## v1.5.0 (2026-07-22)

### Changed — Visual redesign

- Dark glassmorphism treatment across the app shell: frosted-glass topbar, sidebar, tab bar, cards, command palette, settings modal, and toasts (semi-transparent backgrounds + backdrop blur)
- Ambient neon gradient glow (indigo → violet → cyan) behind the layout, visible through the translucent chrome
- Glowing accents: neon gradient primary buttons and status bar, glowing active-tab indicator, glow-on-focus for inputs and cards
- Light theme gets a matching frosted-glass treatment without the neon glow (glow doesn't read well on a white background), so toggling themes doesn't feel inconsistent
- Deliberately *not* applied to code editors, textareas, or other dense-text panels — blurring a code editor would hurt readability, so those keep their original solid, high-contrast backgrounds

## v1.4.1 (2026-07-22)

### Added — JSON Path Finder

- Live bracket matching: as the cursor moves through the JSON, the innermost enclosing `{}`/`[]` pair is highlighted (bold accent outline on both brackets) with a subtle background tint over the whole block, similar to VS Code / IntelliJ
- JSON-aware: brackets that appear inside string values (e.g. `"note": "see { this }"`) are correctly ignored when computing matches — verified with escaped-quote and nested-structure test cases before wiring into the editor

## v1.4.0 (2026-07-22)

### Added — Timestamp Converter

- Date & time picker (`datetime-local`) — pick a date visually and every format updates instantly, no page refresh
- **LDAP Generalized Time** support (RFC 4517), e.g. `20260722103045Z`, including fractional seconds and `+HHMM`/`-HHMM` offsets
- **LDAP/AD Windows FileTime** support (100-nanosecond intervals since 1601-01-01 UTC), using `BigInt` arithmetic since real FileTime values exceed `Number.MAX_SAFE_INTEGER`. Verified against the well-known epoch constant (`116444736000000000` = 1970-01-01) and round-tripped through the actual UI, not just unit-tested in isolation.
- Per-field inline validation — each of the 5 formats (Unix seconds, Unix ms, LDAP Generalized Time, LDAP/AD FileTime, ISO 8601) shows its own clear error message on invalid input without clobbering the other fields' last-valid values
- Copy button on every field
- All 5 formats plus the date picker are simultaneously live inputs and outputs — edit any one and the rest update immediately

## v1.3.1 (2026-07-22)

### Fixed

- **QR Code Generator** wasn't generating at all — it referenced `qrcode@1.5.3`, a version that doesn't exist on cdnjs (only up to 1.4.4 is published), so the library 404'd silently. Now generates live as you type, with no need to click Download first; Download just saves whatever's already on screen.
- **JS / CSS Beautifier & Minifier** wasn't working for the same class of reason — `js-beautify@1.15.1` doesn't exist on cdnjs (starts at 1.15.4), and `jsQR`/`Terser` were never actually hosted at the cdnjs paths used. `jsQR` and `Terser` now load from jsdelivr, `qrcode` and `js-beautify` use their real cdnjs versions. All four verified to resolve before shipping.
- Added visible error banners everywhere a lazy-loaded library is fetched, so a future CDN hiccup shows a clear message instead of failing silently
- Added explicit input validation: invalid JS gets a real syntax-error message (via a parse check), invalid CSS gets a brace-mismatch message — previously bad input just produced confusing or silent output
- **Image Editor crop** had no visual feedback while dragging — the overlay-drawing function was an empty stub. Rewritten with a real selection box: dimmed surround, accent border, 8 draggable resize handles, drag-to-move, and explicit Apply/Cancel actions
- Fixed a memory leak introduced during the crop rewrite (document-level drag listeners weren't cleaned up when the tool's tab closed)

## v1.3.0 (2026-07-21)

### Added

- **X.509 Certificate Decoder** — hand-written DER/ASN.1 parser (no external ASN.1 library); subject, issuer, validity, serial number, signature algorithm, SAN, extensions, SHA-1/SHA-256 fingerprints; supports pasting a multi-certificate chain. Verified field-for-field against real openssl-generated certificates, including an expired cert and a leaf+root chain.
- **QR Code Generator & Reader** — generate from text/URL/email/Wi-Fi/vCard, decode from an uploaded image or live webcam scan, download as PNG
- **JS / CSS Beautifier & Minifier** — beautify via `js-beautify`; minify JS via `Terser` (a real minifier — verified the minified output still executes correctly, not just that it looks smaller) and CSS via a safe regex pass
- **Image Editor** — resize (aspect-locked), crop, rotate (90° steps), flip, JPEG compression with live size estimate; pure `<canvas>`, nothing uploaded anywhere

### Fixed

- Cron Builder: "every 5 minutes" (and similar) no longer incorrectly appended a full list of all 12 months to the human-readable description
- QR Generator: Wi-Fi payload had a spurious extra semicolon that would have broken real Wi-Fi QR scanning
- Image Editor: aspect-ratio lock did nothing on a freshly loaded image (only worked after a manual resize)

### Known limitations

- X.509 decoder checks well-formedness and date validity only — it does not verify signatures or check revocation
- QR reader's webcam scanning needs camera permission and HTTPS (or localhost)
- Image Editor: 90°-step rotation only, no arbitrary angle; crop is a simple drag-rectangle, not a resizable crop box
- Not yet built: EXIF viewer, a standalone Base64⇄image utility, full ASCII/Unicode/emoji explorer

## v1.2.0 (2026-07-21)

### Added

- **Tab duplication/cloning** — duplicate any open tab into a fully independent instance with the same content, queries, and selections; rename any tab by double-clicking it
- CSV ⇄ JSON — dedicated converter with dot-path nesting, table preview, and file import/export
- Cron Builder — visual field builder, manual editor with validation, presets, bidirectional human-readable translation, and a next-5-runs calculator
- Number Base Converter (binary/octal/decimal/hex, arbitrary precision)
- Text Case Converter (9 case styles, one-click copy)
- Random Generator (passwords, strings, hex tokens, PINs, live entropy estimate)
- HTTP Status Code Reference (searchable, categorized)
- Color Picker & Converter (HEX/RGB/RGBA/HSL, palette generator, WCAG contrast checker)
- Markdown Table Generator (visual grid editor)

### Known limitations

- Cron Builder: standard 5-field Unix cron + basic 6-field seconds variant only; no Quartz `L`/`W`/`#`/`?` tokens; human → cron only covers common phrasings

## v1.1.0 (2026-07-21)

### Added

- Markdown Notes — an offline notes workspace alongside the developer tools:
  - Nested folders, favorites, pinning, full-text and tag search
  - Editor / Split / Preview modes over a CodeMirror markdown editor
  - GFM preview (tables, task lists, fenced code) with syntax highlighting and one-click copy
  - Mermaid diagrams and KaTeX math rendering
  - `[[Wikilinks]]` with type-ahead autocomplete and an automatic backlinks panel
  - Color-coded tags, inline find & replace, word count / reading time / cursor position
  - 11 built-in note templates, plus export to `.md` / `.html` / `.txt` / print
  - Whole-workspace export/import as JSON
  - Paste/drag-to-insert images (embedded as data URLs)
- Favicon and app icon set (SVG source, `.ico`, PNG sizes, web manifest)

### Known limitations

- Notes are stored in `localStorage`, not IndexedDB or the File System Access API
- No drag-to-reorder folders/notes, no version history beyond editor undo
- Pasted images are embedded as data URLs rather than managed as separate assets

## v1.0.0 (2026-07-21)

### Added

- App shell: sidebar, tabbed workspace, command palette, settings, dark/light theme
- Plugin-style tool registry with `localStorage` workspace persistence
- JSON Path Finder — beautify, minify, tree view, JSONPath evaluator
- XML Path Finder — beautify, minify, native XPath evaluation
- SQL Formatter — beautify, minify, keyword case conversion
- Text / JSON Diff — line diff, JSON-aware comparison
- Data Converter — JSON ⇄ YAML ⇄ CSV ⇄ XML
- JWT Decoder
- Base64 Utility (text + file)
- URL Encoder/Decoder with query builder
- Regex Tester
- UUID Generator (v4 / v7 / v1-style)
- Hash Generator (MD5 / SHA-1 / SHA-256 / SHA-512)
- Timestamp Converter
- File import routing (drop a file, opens the matching tool)

### Known limitations

- CodeMirror 5 used in place of Monaco
- No web worker / virtual scrolling for very large files
- No drag-to-reorder tabs or split-pane view
- JSONPath/XPath cover common syntax, not the full spec
- Requires internet on first load (CDN-hosted editor/parsing libraries)
