# TASK_SPEC.md — «فارسی‌ساز» / Farsi Helper (Firefox extension)

Self-contained spec. Implement EXACTLY what is written here — file paths, ids, attribute
names, storage keys and behaviour are contract, not suggestions. No build step, no bundler,
no npm dependencies, no frameworks: plain scripts loaded by the manifest.

## 1. Goal

A Firefox WebExtension that does to a *website*, when the user activates it there, what the
Hermes desktop plugin `vazirmatn-font` already does to the Hermes UI:

1. **Font** — the whole page renders in **Vazirmatn** (bundled with the extension), except
   code/monospace blocks and icon fonts, which must keep their own families.
2. **RTL text** — any block that holds even ONE visible Persian character (paragraph, heading,
   list item, table cell, blockquote, caption, …) is pinned `direction: rtl` + right aligned,
   because a paragraph whose first strong character is Latin (e.g. it opens with a Persian
   digit ۳, which is bidi class EN = weak) otherwise renders left-to-right.
3. **RTL form fields** — an `<input>` / `<textarea>` / `contenteditable` whose content is
   Persian turns RTL (mirrors the VSCode composer fix).

Activation is **per site** (default: OFF everywhere). The user turns it on from the toolbar
popup or with a keyboard shortcut; the choice is remembered for that host.

## 2. Reference implementation — READ THIS FILE FIRST

`reference/hermes-vazirmatn-plugin.js` (a copy of the Hermes desktop plugin; the original
lives at `/home/maxv/.hermes/desktop-plugins/vazirmatn-font/plugin.js`, outside this project
so the CLI cannot read it — that is why the copy exists).

It is the proven source of the detection logic, the attribute-marking pass and the
rAF batching. Port its *semantics* (only its selectors are Hermes-specific and must be
replaced by the generic ones in §5). Do not re-invent detection.

## 3. Deliverables — exact file list (create nothing else inside `extension/`)

```
extension/manifest.json
extension/background.js
extension/content/content.js
extension/content/content.css
extension/popup/popup.html
extension/popup/popup.css
extension/popup/popup.js
```
Already present, do not touch: `extension/fonts/Vazirmatn.woff2` (variable woff2, weights
100–900), `extension/fonts/OFL.txt`, `extension/icons/icon-{16,32,48,96,128}.png`.

## 4. `manifest.json` (Firefox, MV3)

```json
{
  "manifest_version": 3,
  "name": "فارسی‌ساز — وزیرمتن و راست‌چین",
  "version": "1.0.0",
  "description": "فونت وزیرمتن + راست‌چین‌سازی خودکار متن فارسی، به‌صورت انتخابی روی هر سایت.",
  "browser_specific_settings": { "gecko": { "id": "farsi-helper@maxv.local", "strict_min_version": "115.0" } },
  "icons": { "16": "icons/icon-16.png", "32": "icons/icon-32.png", "48": "icons/icon-48.png", "96": "icons/icon-96.png", "128": "icons/icon-128.png" },
  "permissions": ["storage", "tabs", "activeTab"],
  "host_permissions": ["<all_urls>"],
  "action": {
    "default_popup": "popup/popup.html",
    "default_title": "فارسی‌ساز",
    "default_icon": { "16": "icons/icon-16.png", "32": "icons/icon-32.png", "48": "icons/icon-48.png" }
  },
  "background": { "scripts": ["background.js"] },
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content/content.js"],
      "css": ["content/content.css"],
      "run_at": "document_start",
      "all_frames": false
    }
  ],
  "web_accessible_resources": [
    { "resources": ["fonts/Vazirmatn.woff2"], "matches": ["<all_urls>"] }
  ],
  "commands": {
    "toggle-site": {
      "suggested_key": { "default": "Alt+Shift+V" },
      "description": "روشن/خاموش کردن فارسی‌ساز روی این سایت"
    }
  }
}
```

Notes that are contract:
- MV3 with `background.scripts` (an event page — Firefox supports this; do NOT use
  `service_worker`).
- The content script runs at `document_start` on every page and does nothing until it reads
  the settings; it must survive `document.body === null` at that moment (§6).
- `content/content.css` is a STATIC file (see §7) — the font `@font-face` is NOT in it.

## 5. Storage schema (browser.storage.local) — contract

One key: `fh-state`.

```json
{
  "mode": "per-site",
  "defaults": { "font": true, "rtl": true, "fields": true },
  "sites": {
    "example.com": { "enabled": true, "font": true, "rtl": true, "fields": true }
  }
}
```

- `mode`: `"per-site"` (default) or `"all"`.
- A host key is the **hostname** (lowercase, no port, no `www.` stripping — keep it verbatim
  from `location.hostname`).
- Resolution for a host — `resolveSettings(state, hostname)`:
  - `entry = state.sites[hostname]`
  - if `entry` exists → `enabled = entry.enabled`, and each toggle from the entry.
  - else → `enabled = (state.mode === "all")`, toggles from `state.defaults`.
  - Missing/undefined fields fall back to `state.defaults`.
- Unknown/corrupt state (missing keys, wrong types, JSON not an object) must degrade to the
  defaults above — never throw.

## 6. `content/content.js` — contract

Plain (non-module) script. **Testability requirement:** it must define, at top level,

```js
globalThis.FarsiHelperCore = {
  needsRtl,            // (text:string) => boolean
  resolveSettings,     // (state, hostname) => {enabled, font, rtl, fields}
  RTL_BLOCK_SELECTOR,  // string, see §5/§7
  RTL_CELL_SELECTOR,   // string
  FIELD_SELECTOR,      // string
  ATTR_BLOCK, ATTR_CELL, ATTR_FIELD, ATTR_ROOT,  // the attribute names below
  applyAll,            // (doc, opts) => void   — mark/unmark everything already in the DOM
  clearAll             // (doc) => void         — remove every marker + injected styles
};
```

…and it must be loadable in a bare jsdom window **without a `browser` object**: every use of
`browser`/`chrome` APIs happens inside `init()` / listeners, guarded with
`typeof browser !== 'undefined'`, never at import time. Evaluating the file must not throw
when `globalThis.browser` is undefined.

Behaviour:

1. `init()` on load: wait until `document.body` exists (document_start) — use
   `DOMContentLoaded` or a short `requestAnimationFrame`/`setTimeout` retry loop; never
   assume body exists.
2. Read `fh-state`, resolve for `location.hostname`.
3. **If `enabled` is false** — make sure everything is torn down (no injected styles, no
   attributes left on the page) and stay idle; keep the storage listener alive so enabling
   from the popup applies on the spot without a reload.
4. **If `enabled` is true**:
   - `font` on → inject `<style id="fh-font-css">` (§7 A) with the `@font-face` for the
     bundled font resolved through `browser.runtime.getURL('fonts/Vazirmatn.woff2')`, and set
     `data-fh-font="1"` on `document.documentElement`. `font` off → remove both.
   - `rtl` on → run the marking pass (§8) and keep the MutationObserver alive.
     `rtl` off → stop the observer and `clearAll` the markers.
   - `fields` on → install the capture-phase `input`/`focusin` listener that marks text fields
     whose value/content is Persian.
5. Listen to `browser.storage.onChanged` for `fh-state` → re-resolve and re-apply (activate or
   tear down) immediately.
6. Listen to `browser.runtime.onMessage` for `{ type: 'fh:refresh' }` → same re-apply, then
   `sendResponse({ ok: true, applied: <bool> })`.
7. Idempotent: calling the apply path twice must not create duplicate `<style>` elements,
   duplicate observers or duplicate listeners. Hot toggling on/off/on must leave exactly one of
   each. Track live state in one module-level record, and always tear down before re-installing.

## 7. Selectors, attributes, CSS

Attribute names (contract):

| attribute | written on | meaning |
|---|---|---|
| `data-fh-rtl-block` | paragraph-like blocks | pin `direction: rtl` + right align |
| `data-fh-rtl-cell` | `td` / `th` | same, per cell |
| `data-fh-rtl-field` | `input` / `textarea` / `[contenteditable]` | Persian form field |
| `data-fh-font` | `<html>` | the font stylesheet is active |

```
RTL_BLOCK_SELECTOR = "p, li, dt, dd, h1, h2, h3, h4, h5, h6, blockquote, figcaption, caption, summary, legend, label, address, cite"
RTL_CELL_SELECTOR  = "td, th"
FIELD_SELECTOR     = "input[type='text'], input[type='search'], input[type='email'], input[type='url'], input[type='tel'], input:not([type]), textarea, [contenteditable=''], [contenteditable='true']"
```

Never mark anything inside `pre`, `code`, `kbd`, `samp`, `svg`, `math`, `script`, `style`,
`noscript`, `textarea` (its own field rule handles it), `select`, `option`. Implement this as
one guard predicate `isExcluded(el)` used by every apply function.

Skip rules (both are contract):
- If `getComputedStyle(el).direction === 'rtl'` already → remove any marker (the page already
  handles RTL; do not fight the design) — but ONLY for the block/cell markers, not for fields.
- Unmarking matters as much as marking: streaming text or a re-render can drop the Persian.

### A) Font CSS — injected by JS as `<style id="fh-font-css">` (only when font is on)

```css
@font-face {
  font-family: 'Vazirmatn FH';
  src: url("<runtime URL>") format('woff2-variations'),
       url("<runtime URL>") format('woff2');
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}
html[data-fh-font="1"],
html[data-fh-font="1"] body,
html[data-fh-font="1"] body :not(pre):not(code):not(kbd):not(samp):not(tt):not(svg):not(svg *):not(math):not(.fa):not(.fas):not(.far):not(.fab):not(.fad):not([class*="fa-"]):not([class*="-icon"]):not([class*="icon-"]):not([class*="iconfont"]):not([class*="material-icons"]):not([class*="material-symbols"]):not([class*="glyphicon"]):not([class*="mdi"]):not([class*="codicon"]):not([class*="monaco"]):not([class*="CodeMirror"]):not([class*="cm-"]):not([class*="octicon"]):not([class*="bi-"]) {
  font-family: 'Vazirmatn FH', Vazirmatn, 'Vazirmatn UI', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif !important;
}
html[data-fh-font="1"] pre,
html[data-fh-font="1"] pre *,
html[data-fh-font="1"] code,
html[data-fh-font="1"] code *,
html[data-fh-font="1"] kbd,
html[data-fh-font="1"] samp,
html[data-fh-font="1"] [class*="monaco"],
html[data-fh-font="1"] [class*="CodeMirror"] {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace !important;
}
```
(The icon-font exclusions are load-bearing: without them sites that ship glyphs in `Font
Awesome`/`Material Icons`/`codicon` render empty boxes.)

### B) `content/content.css` — the STATIC stylesheet (loaded by the manifest)

Only the RTL rules. Nothing here may depend on the font being on:

```css
[data-fh-rtl-block],
[data-fh-rtl-cell] {
  direction: rtl !important;
  text-align: right !important;
  unicode-bidi: isolate !important;
}
[data-fh-rtl-field] {
  direction: rtl !important;
  text-align: right !important;
}
```
`unicode-bidi: isolate` is load-bearing (a page's own `unicode-bidi: plaintext` would
otherwise keep resolving the base direction from the first STRONG character).

## 8. The marking pass (port from the reference plugin)

- `needsRtl(text)` — true iff `text` holds at least one VISIBLE Persian/Arabic character:
  - `\p{Script=Arabic}` per code point (covers پ چ ژ گ ک ی, both digit sets ۰-۹ / ٠-٩)
  - plus the Arabic block's Script=Common punctuation `[\u060C\u061B\u061F\u066A-\u066D]`
  - exclude `\p{Mn}` / `\p{Cf}` (diacritics, ZWNJ) so they can never trigger marking alone
- Marking is **per element**: a `<td>` of pure Persian flips while its ASCII sibling cells in
  the same row stay LTR; one page can mix both.
- MutationObserver on `document.body` (`childList`, `characterData`, `subtree`), **rAF-batched**
  with the SAME targeted design as the reference:
  - mutation inside a block/cell → re-check THAT element only
  - mutation that adds nodes → also collect matching descendants inside the added subtree
  - anything else → no full sweep
  - guard the scheduled frame with a BOOLEAN flag, never the returned frame id
- Initial pass marks everything already in the DOM.
- `clearAll(doc)` removes `data-fh-rtl-block` / `data-fh-rtl-cell` / `data-fh-rtl-field` /
  `data-fh-font` and removes the injected style elements — used both for "rtl toggle off" and
  for "site disabled".
- Fields: on `input` (capture) and `focusin`, for `FIELD_SELECTOR` targets, when `fields` is on:
  mark iff the value (`el.value`, or `el.textContent` for contenteditable) `needsRtl`, else
  unmark. Batch through the same rAF flag. Never touch `type=password`, `type=number`,
  `type=checkbox`, `type=radio`, `type=file`, `type=range`, `type=date`, `type=time`,
  `type=color`.

## 9. `background.js`

- `runtime.onInstalled` → write the default `fh-state` if the key is absent (never overwrite).
- `commands.onCommand` with `toggle-site` → read the active tab, flip its `enabled` entry in
  `fh-state`, then message that tab `{ type: 'fh:refresh' }` and update the badge.
- Badge: per-tab text `ON` (accent color `#0f766e`) when the host resolves to enabled, nothing
  when not. Refresh on `tabs.onActivated`, `tabs.onUpdated` (status complete), and on
  `storage.onChanged`.
- No DOM work here; no `document` access.

## 10. `popup/` — Persian, RTL UI

`popup.html` (with `dir="rtl"`, `lang="fa"`):
- header: app name + the current hostname in a muted line
- a big master switch: **«فعال روی این سایت»** (checkbox/switch)
- three sub-options, each a label+checkbox, indented, only relevant while the master is on:
  - **فونت وزیرمتن روی کل صفحه**
  - **راست‌چین‌سازی متن فارسی**
  - **راست‌چین‌سازی فیلدهای متنی**
- a divider and a mode line: two radio buttons **«فقط سایت‌های انتخابی»** / **«همهٔ سایت‌ها»**
  (mode = per-site / all)
- a footer with a small "reset this site" text button (**«بازنشانی این سایت»**) that deletes the
  site's entry
- a hint line with the shortcut: «میان‌بر: Alt+Shift+V»

`popup.js`: read `fh-state` + the active tab's hostname → render → on every change write the
new state to `storage.local` and immediately `browser.tabs.sendMessage(tabId, {type:'fh:refresh'})`
(ignore the "no receiving end" rejection). Popup must be fully usable with the keyboard and must
not require a page reload for the toggle to take effect.

Use `browser` with `chrome` fallback: `const api = globalThis.browser ?? globalThis.chrome`.

## 11. Constraints / definition of done

- Every `.js` file passes `node --check`.
- Every `.json` file parses.
- No `eval`, no remote resource, no analytics, no network request at runtime — the font is
  bundled and the extension works fully offline.
- Persian strings in the UI; code comments in English.
- No `import`/`export` in content or background scripts (they are classic scripts).
- Don't touch `fonts/`, `icons/`, `TASK_SPEC.md`, `tests/`, `tools/`, `README.md`.

Report at the end: the files you wrote and anything you deliberately deviated on.
