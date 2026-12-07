# TASK_SPEC 1.1 — addendum: RTL for inline / leaf text containers (spans & divs)

Read `TASK_SPEC.md` first (it is still the contract for everything it covers). This addendum
extends the marking pass, because on real sites Persian text often lives in a bare `<span>`
or a leaf `<div>` and is currently left untouched — the reported case:

```html
<div class="ds-collapsible-text" style="max-height:192px">
  <div><span>آیا صفحه نمایش lenovo thinkbook 16 g6 irl لمسی هست؟</span></div>
</div>
```
(DeepSeek chat: the outer wrapper must stay alone, the inner `<div>` and the `<span>` must
be right-aligned/RTL.)

## 1. New setting: `text`

- Every place that carries the three existing booleans (`font`, `rtl`, `fields`) now also
  carries `text`, default `true`:
  - `resolveSettings()` returns `{ enabled, font, rtl, fields, text }`, with the same
    fallback order (entry → defaults → built-in default `true`).
  - `DEFAULT_DEFAULTS` / the background + popup normalizers gain `text: true`.
  - `applyAll(doc, opts)` reads `opts.text` (treated as ON unless explicitly `false`) and
    stores it in the live settings.
- `text: false` ⇒ remove every `data-fh-rtl-text` marker and stop collecting them
  (block/cell/field behaviour unchanged).
- Popup: a fourth sub-option `opt-text` — label «راست‌چین‌سازی عناصر داخلی (span/div)» —
  same wiring as the other three (disabled while the master switch is off, persisted into the
  site entry, triggers the same `fh:refresh` message).

## 2. New tier: leaf text containers

New attribute `data-fh-rtl-text` and new selector:

```
TEXT_SELECTOR = "div, span, a, label, button, strong, em, b, i, small, u, s, mark, time, dt, dd, figcaption, summary"
```

An element from `TEXT_SELECTOR` is marked **iff all** of these hold — evaluate them in
exactly this order (cheapest first, the pass runs on every streaming page):

1. `!isExcluded(el)` (§7 of the base spec: never pre/code/kbd/samp/svg/math/textarea/select/…)
2. `needsRtl(el.textContent)`
3. it is a **leaf text container** — `el.querySelector(BLOCKY_SELECTOR) === null`, where
   ```
   BLOCKY_SELECTOR = "div, p, ul, ol, li, h1, h2, h3, h4, h5, h6, table, thead, tbody, tr, td, th,
                      section, article, header, footer, nav, aside, main, form, fieldset, pre,
                      blockquote, figure, figcaption, details, summary, dl, dt, dd, hr"
   ```
   (Note what this does to the reported case: the outer `.ds-collapsible-text` contains a
   `<div>` ⇒ NOT marked; the inner `<div>` contains only a `<span>` ⇒ marked; the bare
   `<span>` ⇒ marked.)
4. `!alreadyRtl(el)` — a leaf container the page already renders RTL is left alone.

Marking is idempotent, and UN-marking matters exactly as before (Persian can disappear from
an element on a re-render).

CSS to add to the static `extension/content/content.css`:

```css
[data-fh-rtl-text] {
  direction: rtl !important;
  unicode-bidi: isolate !important;
  text-align: right !important;
}
```

(`text-align` is inert on a real inline box and does the work on the leaf `<div>` /
`inline-block` chips. `direction: rtl` also mirrors a leaf flex row — icon moves to the right
of its Persian label — which is the desired Persian layout and is intentional.)

## 3. Pass wiring (same rAF-batched design, no new observers)

- Add `texts: new Set()` to the live state next to `blocks` / `cells` / `fields`.
- `clearAll` / "rtl off" / "text off" clear `data-fh-rtl-text` too; `stopObserver` clears the set.
- Targeted collection, same rules as the existing tiers: on a mutation, re-check the element a
  record touched (ancestor `closest(TEXT_SELECTOR)`) and, when the record actually ADDED nodes,
  the matching descendants of the added subtree. A mutation inside a table still triggers one
  full sweep — and that sweep now also runs `TEXT_SELECTOR` (only when `text` is on).
- The initial sweep (once the body exists) runs `TEXT_SELECTOR` after the block/cell sweep.
- Guard against re-work: skip elements already carrying `data-fh-rtl-text` whose text has not
  changed (the existing `hasAttribute` fast path is enough).

## 4. Version + definition of done

- `extension/manifest.json`: bump `version` to `1.1.0` (nothing else in the manifest changes).
- `node --check` clean on all three scripts, `python3 -m json.tool` clean on the manifest.
- `web-ext lint --source-dir extension --output json` → **0 errors, 0 warnings**.
- Do not touch: `fonts/`, `icons/`, `reference/`, `tests/`, `tools/`, `README.md`,
  `TASK_SPEC.md`, `TASK_SPEC_1.1.md`.
- Report: files changed + any deviation.
