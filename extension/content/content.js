/**
 * فارسی‌ساز — content script.
 *
 * Per-site font + RTL marking for arbitrary web pages. Ported from the proven
 * Hermes `vazirmatn-font` desktop plugin (see reference/hermes-vazirmatn-plugin.js):
 * only its Hermes-specific selectors are replaced by the generic ones below.
 *
 * This file is a classic (non-module) script. It must evaluate cleanly in a bare
 * jsdom window without a `browser` object, so every extension API use lives
 * inside init()/listeners and is guarded with `typeof browser !== 'undefined'`.
 */

const ATTR_BLOCK = 'data-fh-rtl-block';
const ATTR_CELL = 'data-fh-rtl-cell';
const ATTR_FIELD = 'data-fh-rtl-field';
const ATTR_TEXT = 'data-fh-rtl-text';
const ATTR_ROOT = 'data-fh-font';

const RTL_BLOCK_SELECTOR =
  'p, li, dt, dd, h1, h2, h3, h4, h5, h6, blockquote, figcaption, caption, summary, legend, label, address, cite';
const RTL_CELL_SELECTOR = 'td, th';
const FIELD_SELECTOR =
  "input[type='text'], input[type='search'], input[type='email'], input[type='url'], input[type='tel'], input:not([type]), textarea, [contenteditable=''], [contenteditable='true']";

/* Leaf text containers (TASK_SPEC_1.1): bare spans / inline chips / leaf divs
 * that hold Persian but are not themselves a block-level prose element. */
const TEXT_SELECTOR =
  'div, span, a, label, button, strong, em, b, i, small, u, s, mark, time, dt, dd, figcaption, summary';

/* Descendants that make an element NOT a leaf text container. */
const BLOCKY_SELECTOR =
  'div, p, ul, ol, li, h1, h2, h3, h4, h5, h6, table, thead, tbody, tr, td, th, section, article, header, footer, nav, aside, main, form, fieldset, pre, blockquote, figure, figcaption, details, summary, dl, dt, dd, hr';

/* Elements whose contents must never be block/cell-marked. `textarea` is listed
 * because its own field rule owns it — see isExcluded() below. */
const EXCLUDED_SELECTOR = 'pre, code, kbd, samp, svg, math, script, style, noscript, textarea, select, option';

const FONT_STYLE_ID = 'fh-font-css';

/* Inputs that are never Persian prose even when their value is. */
const NON_TEXT_INPUT_TYPES = {
  password: true,
  number: true,
  checkbox: true,
  radio: true,
  file: true,
  range: true,
  date: true,
  time: true,
  color: true,
  hidden: true,
  submit: true,
  button: true,
  reset: true,
  image: true
};

const DEFAULT_DEFAULTS = { font: true, rtl: true, fields: true, text: true };

/* ── Persian/Arabic detection (ported verbatim from the reference) ─────────── */

const ARABIC = /[\p{Script=Arabic}]/u;
const ARABIC_PUNCT = /[\u060C\u061B\u061F\u066A-\u066D]/;
const INVISIBLE = /[\p{Mn}\p{Cf}]/u;

/**
 * True when `text` carries at least one VISIBLE Persian/Arabic character.
 * Iterates code points (for..of), so astral chars and combining marks are read
 * as single units. Diacritics (Mn) and format chars (Cf: ZWNJ) never count.
 */
function needsRtl(text) {
  if (typeof text !== 'string' || !text) {
    return false;
  }

  for (const ch of text) {
    if ((ARABIC.test(ch) || ARABIC_PUNCT.test(ch)) && !INVISIBLE.test(ch)) {
      return true;
    }
  }

  return false;
}

/* ── Settings resolution ───────────────────────────────────────────────────── */

/**
 * Resolve the effective settings for `hostname` from the stored state.
 * Never throws: unknown/corrupt input degrades to the defaults (all off for a
 * per-site mode unknown host, toggles from defaults).
 */
function resolveSettings(state, hostname) {
  const safe = state && typeof state === 'object' ? state : null;
  const defaults = safe && safe.defaults && typeof safe.defaults === 'object' ? safe.defaults : {};
  const sites = safe && safe.sites && typeof safe.sites === 'object' ? safe.sites : {};
  const entry = hostname && typeof hostname === 'string' ? sites[hostname] : null;
  const entryObj = entry && typeof entry === 'object' ? entry : null;

  const enabled = entryObj ? entryObj.enabled === true : safe ? safe.mode === 'all' : false;

  const pick = key => {
    if (entryObj && typeof entryObj[key] === 'boolean') {
      return entryObj[key];
    }
    if (typeof defaults[key] === 'boolean') {
      return defaults[key];
    }
    return DEFAULT_DEFAULTS[key];
  };

  return {
    enabled: enabled === true,
    font: pick('font'),
    rtl: pick('rtl'),
    fields: pick('fields'),
    text: pick('text'),
    /* One font for every site: a per-site font name would mean resolving a
     * string fallback through `pick`, which only speaks booleans. */
    family: safe && typeof safe.fontFamily === 'string' ? safe.fontFamily : ''
  };
}

/* ── Exclusion / field guards ──────────────────────────────────────────────── */

/**
 * Guard predicate shared by every apply function. An element is excluded when
 * it — or an ancestor — is code/monospace/icon/non-content. A <textarea> is
 * allowed to be excluded from block marking but is itself a valid field, so it
 * only counts as excluded when nested inside another excluded element.
 */
function isExcluded(el) {
  if (!el || el.nodeType !== 1) {
    return true;
  }

  if (el.tagName === 'TEXTAREA') {
    return !!(el.parentElement && el.parentElement.closest(EXCLUDED_SELECTOR));
  }

  return !!el.closest(EXCLUDED_SELECTOR);
}

/** True when `el` is a text-like form field we are allowed to mark. */
function isTextField(el) {
  if (!el || el.nodeType !== 1) {
    return false;
  }

  const tag = el.tagName;

  if (tag === 'TEXTAREA') {
    return true;
  }

  if (tag === 'INPUT') {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES[type];
  }

  const editable = el.getAttribute('contenteditable');
  return editable === '' || editable === 'true' || el.isContentEditable === true;
}

/** True when the page already resolves this element as RTL on its own. */
function alreadyRtl(el) {
  try {
    const view = (el.ownerDocument && el.ownerDocument.defaultView) || globalThis;
    return view.getComputedStyle(el).direction === 'rtl';
  } catch (error) {
    return false;
  }
}

/* ── Apply functions (mark / un-mark) ──────────────────────────────────────── */

function applyBlock(el) {
  if (!el || el.nodeType !== 1 || isExcluded(el)) {
    if (el && el.removeAttribute) {
      el.removeAttribute(ATTR_BLOCK);
    }
    return;
  }

  if (!needsRtl(el.textContent)) {
    el.removeAttribute(ATTR_BLOCK);
    return;
  }

  if (el.hasAttribute(ATTR_BLOCK)) {
    return;
  }

  if (alreadyRtl(el)) {
    el.removeAttribute(ATTR_BLOCK);
    return;
  }

  el.setAttribute(ATTR_BLOCK, '1');
}

function applyCell(el) {
  if (!el || el.nodeType !== 1 || isExcluded(el)) {
    if (el && el.removeAttribute) {
      el.removeAttribute(ATTR_CELL);
    }
    return;
  }

  if (!needsRtl(el.textContent)) {
    el.removeAttribute(ATTR_CELL);
    return;
  }

  if (el.hasAttribute(ATTR_CELL)) {
    return;
  }

  if (alreadyRtl(el)) {
    el.removeAttribute(ATTR_CELL);
    return;
  }

  el.setAttribute(ATTR_CELL, '1');
}

function applyField(el) {
  if (!el || el.nodeType !== 1 || isExcluded(el) || !isTextField(el)) {
    if (el && el.removeAttribute) {
      el.removeAttribute(ATTR_FIELD);
    }
    return;
  }

  const value = 'value' in el ? el.value : el.textContent;

  if (needsRtl(value)) {
    el.setAttribute(ATTR_FIELD, '1');
  } else {
    el.removeAttribute(ATTR_FIELD);
  }
}

/**
 * Mark (or un-mark) one leaf text container (TASK_SPEC_1.1). An element from
 * TEXT_SELECTOR qualifies only when it carries Persian text AND contains no
 * block-level descendant (so a wrapper div is left alone while its inner leaf
 * div / bare span flips). Order: exclusion → text → leaf → already-RTL.
 */
function applyText(el) {
  if (!el || el.nodeType !== 1 || isExcluded(el)) {
    if (el && el.removeAttribute) {
      el.removeAttribute(ATTR_TEXT);
    }
    return;
  }

  if (!needsRtl(el.textContent)) {
    el.removeAttribute(ATTR_TEXT);
    return;
  }

  if (typeof el.querySelector === 'function' && el.querySelector(BLOCKY_SELECTOR) !== null) {
    el.removeAttribute(ATTR_TEXT);
    return;
  }

  if (el.hasAttribute(ATTR_TEXT)) {
    return;
  }

  if (alreadyRtl(el)) {
    el.removeAttribute(ATTR_TEXT);
    return;
  }

  el.setAttribute(ATTR_TEXT, '1');
}

/* ── Font stylesheet ───────────────────────────────────────────────────────── */

function fontUrl() {
  /* Host builds without an extension runtime (the Falkon payload / userscript)
   * set this to the font as a data: URL. A bare relative path must never be the
   * fallback: it resolves against the *page* URL, so every site is asked for
   * `<host>/fonts/Vazirmatn.woff2`, which no site ships → a 404 in the console
   * on every navigation (and no Vazirmatn at all). */
  const injected = globalThis.__FH_FONT_URL__;

  if (typeof injected === 'string' && injected) {
    return injected;
  }

  if (typeof browser !== 'undefined' && browser.runtime && typeof browser.runtime.getURL === 'function') {
    return browser.runtime.getURL('fonts/Vazirmatn.woff2');
  }
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
    return chrome.runtime.getURL('fonts/Vazirmatn.woff2');
  }
  return '';
}

/**
 * The user's own font name goes inside a CSS string, so anything that could
 * close it and start a new rule is dropped. Local font access cannot be
 * enumerated from an extension, hence free text instead of a picker.
 */
function cleanFamily(name) {
  if (typeof name !== 'string') {
    return '';
  }
  return name.replace(/['"\\{};<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 64);
}

function buildFontCss(url, familyName) {
  /* No URL → no @font-face and no 'Vazirmatn FH' in the stack: an empty url()
   * would resolve to the document itself, and naming a family that was never
   * registered only hides the locally installed Vazirmatn behind a miss. */
  const face = url
    ? [
        '@font-face {',
        "  font-family: 'Vazirmatn FH';",
        `  src: url("${url}") format('woff2-variations'),`,
        `       url("${url}") format('woff2');`,
        '  font-weight: 100 900;',
        '  font-style: normal;',
        '  font-display: swap;',
        '}'
      ]
    : [];
  /* Google Sans ships with the add-on too (OFL, arabic + latin subsets), so picking
   * it works on a machine that has never had the font installed. */
  const dir = url ? url.replace(/[^/]*$/, '') : '';
  const google = url
    ? [
        '@font-face {',
        "  font-family: 'Google Sans';",
        `  src: url("${dir}GoogleSans-arabic.woff2") format('woff2');`,
        '  font-weight: 400 700;',
        '  font-style: normal;',
        '  font-display: swap;',
        '  unicode-range: U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF,',
        '                 U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FEFC;',
        '}',
        '@font-face {',
        "  font-family: 'Google Sans';",
        `  src: url("${dir}GoogleSans-latin.woff2") format('woff2');`,
        '  font-weight: 400 700;',
        '  font-style: normal;',
        '  font-display: swap;',
        '}'
      ]
    : [];
  const vazir = url ? "'Vazirmatn FH', Vazirmatn" : 'Vazirmatn';
  /* The chosen system font goes first, Vazirmatn stays behind it so missing
   * glyphs still fall back to a font that is actually shipped. */
  const chosen = cleanFamily(familyName);
  const family = chosen ? `'${chosen}', ${vazir}` : vazir;

  return [
    ...face,
    ...google,
    'html[data-fh-font="1"],',
    'html[data-fh-font="1"] body,',
    'html[data-fh-font="1"] body :not(pre):not(code):not(kbd):not(samp):not(tt):not(svg):not(svg *):not(math):not(.fa):not(.fas):not(.far):not(.fab):not(.fad):not([class*="fa-"]):not([class*="-icon"]):not([class*="icon-"]):not([class*="iconfont"]):not([class*="material-icons"]):not([class*="material-symbols"]):not([class*="glyphicon"]):not([class*="mdi"]):not([class*="codicon"]):not([class*="monaco"]):not([class*="CodeMirror"]):not([class*="cm-"]):not([class*="octicon"]):not([class*="bi-"]) {',
    `  font-family: ${family}, 'Vazirmatn UI', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif !important;`,
    '}',
    'html[data-fh-font="1"] pre,',
    'html[data-fh-font="1"] pre *,',
    'html[data-fh-font="1"] code,',
    'html[data-fh-font="1"] code *,',
    'html[data-fh-font="1"] kbd,',
    'html[data-fh-font="1"] samp,',
    'html[data-fh-font="1"] [class*="monaco"],',
    'html[data-fh-font="1"] [class*="CodeMirror"] {',
    "  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace !important;",
    '}'
  ].join('\n');
}

function injectFont(doc, familyName) {
  let style = doc.getElementById(FONT_STYLE_ID);

  if (!style) {
    style = doc.createElement('style');
    style.id = FONT_STYLE_ID;
    (doc.head || doc.documentElement).appendChild(style);
  }

  style.textContent = buildFontCss(fontUrl(), familyName);
  doc.documentElement.setAttribute(ATTR_ROOT, '1');
}

function removeFont(doc) {
  const style = doc.getElementById(FONT_STYLE_ID);

  if (style) {
    style.remove();
  }

  doc.documentElement.removeAttribute(ATTR_ROOT);
}

/* ── Live state ────────────────────────────────────────────────────────────── */

const live = {
  doc: null,
  settings: null,
  observer: null,
  scheduled: false,
  frameId: 0,
  full: false,
  blocks: new Set(),
  cells: new Set(),
  fields: new Set(),
  texts: new Set(),
  inputBound: false,
  inputHandler: null,
  storageBound: false,
  messageBound: false
};

function raf(fn) {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return globalThis.requestAnimationFrame(fn);
  }
  return globalThis.setTimeout(fn, 16);
}

function caf(id) {
  if (typeof globalThis.cancelAnimationFrame === 'function') {
    globalThis.cancelAnimationFrame(id);
  } else {
    globalThis.clearTimeout(id);
  }
}

function scheduleFrame() {
  if (live.scheduled) {
    return;
  }
  live.scheduled = true;
  live.frameId = raf(flush);
}

function flush() {
  live.scheduled = false;
  live.frameId = 0;

  const doc = live.doc || document;
  const sweepEverything = live.full;
  const cells = [...live.cells];
  const blocks = [...live.blocks];
  const fields = [...live.fields];
  const texts = [...live.texts];

  live.cells.clear();
  live.blocks.clear();
  live.fields.clear();
  live.texts.clear();
  live.full = false;

  if (sweepEverything) {
    doc.querySelectorAll(RTL_CELL_SELECTOR).forEach(applyCell);
    doc.querySelectorAll(RTL_BLOCK_SELECTOR).forEach(applyBlock);

    if (live.settings && live.settings.text) {
      doc.querySelectorAll(TEXT_SELECTOR).forEach(applyText);
    }

    if (live.settings && live.settings.fields) {
      doc.querySelectorAll(FIELD_SELECTOR).forEach(applyField);
    }

    return;
  }

  for (const cell of cells) {
    if (cell.isConnected) {
      applyCell(cell);
    }
  }

  for (const block of blocks) {
    if (block.isConnected) {
      applyBlock(block);
    }
  }

  for (const text of texts) {
    if (text.isConnected) {
      applyText(text);
    }
  }

  for (const field of fields) {
    if (field.isConnected) {
      applyField(field);
    }
  }
}

/** Collect every element matching `selector` touched by a mutation. */
function collect(el, selector, target, sweepDescendants) {
  let found = false;

  if (typeof el.closest === 'function') {
    const owner = el.closest(selector);

    if (owner) {
      target.add(owner);
      found = true;
    }
  }

  if (sweepDescendants && typeof el.querySelectorAll === 'function') {
    for (const node of el.querySelectorAll(selector)) {
      target.add(node);
      found = true;
    }
  }

  return found;
}

/**
 * rAF-batched, targeted mutation handling (same design as the reference):
 *   • mutation inside a block/cell/field -> re-check THAT element
 *   • mutation that added nodes          -> also collect descendants
 *   • mutation that touches a table      -> one full sweep
 *   • anything else                      -> ignored
 */
function schedule(node, addedSubtrees) {
  const el = !node ? null : node.nodeType === 1 ? node : node.parentElement;

  if (!el || typeof el.querySelector !== 'function') {
    return;
  }

  let needsFrame = false;

  if (collect(el, RTL_BLOCK_SELECTOR, live.blocks, addedSubtrees)) {
    needsFrame = true;
  }

  const cell = el.closest(RTL_CELL_SELECTOR);

  if (cell) {
    live.cells.add(cell);
    needsFrame = true;
  } else if (el.closest('table') || el.querySelector('table, td, th')) {
    live.full = true;
    needsFrame = true;
  }

  if (live.settings && live.settings.fields) {
    if (collect(el, FIELD_SELECTOR, live.fields, addedSubtrees)) {
      needsFrame = true;
    }
  }

  if (live.settings && live.settings.text) {
    if (collect(el, TEXT_SELECTOR, live.texts, addedSubtrees)) {
      needsFrame = true;
    }
  }

  if (needsFrame) {
    scheduleFrame();
  }
}

function startObserver(doc) {
  if (live.observer || !doc.body) {
    return;
  }

  live.observer = new MutationObserver(records => {
    for (const record of records) {
      schedule(record.target, record.type === 'childList' && record.addedNodes.length > 0);
    }
  });

  live.observer.observe(doc.body, { childList: true, characterData: true, subtree: true });
}

function stopObserver() {
  if (live.observer) {
    try {
      live.observer.disconnect();
    } catch (error) {
      /* never fatal */
    }
    live.observer = null;
  }

  if (live.scheduled) {
    try {
      caf(live.frameId);
    } catch (error) {
      /* never fatal */
    }
  }

  live.scheduled = false;
  live.frameId = 0;
  live.full = false;
  live.blocks.clear();
  live.cells.clear();
  live.fields.clear();
  live.texts.clear();
}

/* ── Field input listener ──────────────────────────────────────────────────── */

function bindFieldEvents(doc) {
  if (live.inputBound) {
    return;
  }

  live.inputBound = true;
  live.inputHandler = event => {
    const el = event.target;

    if (!el || el.nodeType !== 1 || !live.settings || !live.settings.fields) {
      return;
    }

    let matches = false;

    try {
      matches = el.matches(FIELD_SELECTOR) && isTextField(el);
    } catch (error) {
      matches = false;
    }

    if (!matches) {
      return;
    }

    live.fields.add(el);
    scheduleFrame();
  };

  doc.addEventListener('input', live.inputHandler, true);
  doc.addEventListener('focusin', live.inputHandler, true);
}

function unbindFieldEvents() {
  if (!live.inputBound) {
    return;
  }

  const doc = live.doc || document;

  if (live.inputHandler) {
    doc.removeEventListener('input', live.inputHandler, true);
    doc.removeEventListener('focusin', live.inputHandler, true);
  }

  live.inputBound = false;
  live.inputHandler = null;
}

/* ── Apply / clear ─────────────────────────────────────────────────────────── */

function clearMarkers(doc, attrs) {
  for (const attr of attrs) {
    doc.querySelectorAll('[' + attr + ']').forEach(el => el.removeAttribute(attr));
  }
}

/**
 * Mark/unmark everything already in the DOM for the given resolved settings.
 * Idempotent: repeated calls never duplicate the stylesheet, observer or
 * listeners. `opts.enabled === false` tears the page back down.
 */
function applyAll(doc, opts) {
  doc = doc || document;
  opts = opts || {};

  live.doc = doc;

  if (opts.enabled === false) {
    clearAll(doc);
    return;
  }

  const font = opts.font !== false;
  const rtl = opts.rtl !== false;
  const fields = opts.fields !== false;
  const text = opts.text !== false;
  const family = typeof opts.family === 'string' ? opts.family : '';

  live.settings = { enabled: true, font, rtl, fields, text, family };

  if (font) {
    injectFont(doc, family);
  } else {
    removeFont(doc);
  }

  if (rtl) {
    doc.querySelectorAll(RTL_CELL_SELECTOR).forEach(applyCell);
    doc.querySelectorAll(RTL_BLOCK_SELECTOR).forEach(applyBlock);

    if (text) {
      doc.querySelectorAll(TEXT_SELECTOR).forEach(applyText);
    } else {
      clearMarkers(doc, [ATTR_TEXT]);
    }

    startObserver(doc);
  } else {
    stopObserver();
    clearMarkers(doc, [ATTR_BLOCK, ATTR_CELL, ATTR_TEXT]);
  }

  if (fields) {
    bindFieldEvents(doc);
    doc.querySelectorAll(FIELD_SELECTOR).forEach(applyField);
  } else {
    unbindFieldEvents();
    clearMarkers(doc, [ATTR_FIELD]);
  }
}

/** Remove every marker + injected style. Used for rtl-off and site-disabled. */
function clearAll(doc) {
  doc = doc || document;

  stopObserver();
  unbindFieldEvents();
  removeFont(doc);
  clearMarkers(doc, [ATTR_BLOCK, ATTR_CELL, ATTR_FIELD, ATTR_TEXT, ATTR_ROOT]);

  live.settings = null;
}

/* ── Extension wiring ──────────────────────────────────────────────────────── */

function stateFrom(result) {
  if (!result || typeof result !== 'object') {
    return undefined;
  }
  if ('fh-state' in result) {
    return result['fh-state'];
  }
  if ('mode' in result || 'defaults' in result || 'sites' in result) {
    return result;
  }
  return undefined;
}

function loadAndApply() {
  if (typeof browser === 'undefined' || !browser.storage || !browser.storage.local) {
    return Promise.resolve();
  }

  return Promise.resolve(browser.storage.local.get('fh-state'))
    .then(result => {
      const state = stateFrom(result);
      applyAll(document, resolveSettings(state, location.hostname));
    })
    .catch(() => {});
}

function bindStorage() {
  if (
    live.storageBound ||
    typeof browser === 'undefined' ||
    !browser.storage ||
    !browser.storage.onChanged
  ) {
    return;
  }

  live.storageBound = true;

  browser.storage.onChanged.addListener((changes, area) => {
    if (area && area !== 'local') {
      return;
    }

    const change = changes && changes['fh-state'];

    if (!change) {
      return;
    }

    applyAll(document, resolveSettings(change.newValue, location.hostname));
  });
}

function bindMessages() {
  if (live.messageBound || typeof browser === 'undefined' || !browser.runtime || !browser.runtime.onMessage) {
    return;
  }

  live.messageBound = true;

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== 'fh:refresh') {
      return undefined;
    }

    loadAndApply().then(() => {
      sendResponse({ ok: true, applied: !!(live.settings && live.settings.enabled) });
    });

    return true;
  });
}

function whenBodyReady(callback) {
  let done = false;

  const run = () => {
    if (done) {
      return;
    }
    done = true;
    callback();
  };

  if (document.body) {
    run();
    return;
  }

  document.addEventListener('DOMContentLoaded', run, { once: true });

  const tick = () => {
    if (done) {
      return;
    }
    if (document.body) {
      run();
      return;
    }
    globalThis.setTimeout(tick, 30);
  };

  globalThis.setTimeout(tick, 30);
}

function init() {
  if (typeof document === 'undefined') {
    return;
  }

  whenBodyReady(() => {
    loadAndApply();
    bindStorage();
    bindMessages();
  });
}

globalThis.FarsiHelperCore = {
  needsRtl,
  resolveSettings,
  RTL_BLOCK_SELECTOR,
  RTL_CELL_SELECTOR,
  FIELD_SELECTOR,
  TEXT_SELECTOR,
  BLOCKY_SELECTOR,
  ATTR_BLOCK,
  ATTR_CELL,
  ATTR_FIELD,
  ATTR_TEXT,
  ATTR_ROOT,
  applyAll,
  clearAll
};

if (typeof document !== 'undefined') {
  init();
}
