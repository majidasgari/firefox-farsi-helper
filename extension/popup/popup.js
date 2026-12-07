/**
 * فارسی‌ساز — popup UI.
 *
 * Reads `fh-state` + the active tab's hostname, renders the controls, and on
 * every change writes the state and asks the tab's content script to re-apply
 * immediately (no reload). Uses `browser` with a `chrome` fallback.
 */

const api = globalThis.browser ?? globalThis.chrome;

const STATE_KEY = 'fh-state';
const DEFAULT_DEFAULTS = { font: true, rtl: true, fields: true, text: true };

let host = null;
let state = null;
let tabId = null;

function el(id) {
  return document.getElementById(id);
}

/**
 * The same family list the page gets: the chosen font first, Vazirmatn behind it.
 * A name that has no Persian glyphs therefore renders as "nothing changed" right
 * under the field, instead of silently falling back everywhere else.
 */
function previewStack(name) {
  const clean = String(name || '').replace(/['"\\{};<>]/g, '').trim();
  return (clean ? `'${clean}', ` : '') + "'Vazirmatn FH', Vazirmatn, sans-serif";
}

/**
 * Three outcomes, measured instead of guessed: a canvas wider than both fallbacks in
 * Latin means the name resolved; wider in Persian too means the font really carries
 * Persian glyphs. Without this the only symptom of a wrong name is "nothing changed".
 */
function fontVerdict(name) {
  const clean = String(name || '').replace(/['"\\{};<>]/g, '').trim();
  if (!clean) {
    return { state: '', text: '' };
  }
  const ctx = document.createElement('canvas').getContext('2d');
  const width = (font, text) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  /* Compare against the *same* base family, never a generic one: `monospace` and
   * `sans-serif` fall back to different Persian fonts themselves, which would look
   * like the name matched when it did not. */
  const differs = (text) => width(`16px '${clean}'`, text) !== width('16px sans-serif', text);
  const latin = differs('WWWWmmmm 1234');
  const persian = differs('فونت فارسی ۱۲۳');

  if (!latin) {
    return { state: 'warn', text: 'این نام روی سیستم پیدا نشد — نام دقیق فونت را از تنظیمات فونت بردار.' };
  }
  if (!persian) {
    return { state: 'warn', text: 'نصب است، ولی حروف فارسی ندارد؛ متن فارسی روی وزیرمتن می‌ماند.' };
  }
  return { state: 'ok', text: 'فونت فارسی دارد و روی صفحه اعمال می‌شود.' };
}

/* The sample needs the bundled font; the popup is not a page the content script styles. */
function loadBundledFont() {
  let dir = 'fonts/';
  try {
    dir = api.runtime.getURL('fonts/');
  } catch (error) {
    /* no runtime (harness): relative paths still let the sample try */
  }
  const style = document.createElement('style');
  style.textContent = [
    `@font-face{font-family:'Vazirmatn FH';src:url('${dir}Vazirmatn.woff2') format('woff2');font-weight:100 900;font-display:swap}`,
    `@font-face{font-family:'Google Sans';src:url('${dir}GoogleSans-arabic.woff2') format('woff2');font-weight:400 700;font-display:swap;unicode-range:U+0600-06FF,U+0750-077F,U+08E3-08FF,U+200C-200E,U+FB50-FDFF,U+FE70-FEFC}`,
    `@font-face{font-family:'Google Sans';src:url('${dir}GoogleSans-latin.woff2') format('woff2');font-weight:400 700;font-display:swap}`
  ].join('');
  document.head.appendChild(style);

  /* Measure only after the faces exist, or the verdict reports a font that is
     sitting right there as "not found". */
  const load = (font) =>
    document.fonts && document.fonts.load ? document.fonts.load(font).catch(() => {}) : Promise.resolve();
  return Promise.all([load("16px 'Vazirmatn FH'"), load("16px 'Google Sans'")]);
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') {
    return { mode: 'per-site', fontFamily: '', defaults: { ...DEFAULT_DEFAULTS }, sites: {} };
  }

  const defaults = raw.defaults && typeof raw.defaults === 'object' ? raw.defaults : {};
  const sites = raw.sites && typeof raw.sites === 'object' ? raw.sites : {};

  return {
    mode: raw.mode === 'all' ? 'all' : 'per-site',
    fontFamily: typeof raw.fontFamily === 'string' ? raw.fontFamily : '',
    defaults: {
      font: typeof defaults.font === 'boolean' ? defaults.font : DEFAULT_DEFAULTS.font,
      rtl: typeof defaults.rtl === 'boolean' ? defaults.rtl : DEFAULT_DEFAULTS.rtl,
      fields: typeof defaults.fields === 'boolean' ? defaults.fields : DEFAULT_DEFAULTS.fields,
      text: typeof defaults.text === 'boolean' ? defaults.text : DEFAULT_DEFAULTS.text
    },
    sites
  };
}

async function readState() {
  const result = await api.storage.local.get(STATE_KEY);
  let raw = result && result[STATE_KEY];

  if (raw === undefined && result && (result.mode || result.defaults || result.sites)) {
    raw = result;
  }

  return normalizeState(raw);
}

function resolveSettings(input, hostname) {
  const safe = input && typeof input === 'object' ? input : null;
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
    text: pick('text')
  };
}

function ensureEntry() {
  if (!host) {
    return null;
  }

  const resolved = resolveSettings(state, host);

  if (!state.sites[host] || typeof state.sites[host] !== 'object') {
    state.sites[host] = {
      enabled: resolved.enabled,
      font: resolved.font,
      rtl: resolved.rtl,
      fields: resolved.fields,
      text: resolved.text
    };
  }

  return state.sites[host];
}

function render() {
  const resolved = resolveSettings(state, host);

  el('host').textContent = host || '—';
  el('master').checked = resolved.enabled;
  el('opt-font').checked = resolved.font;
  el('opt-rtl').checked = resolved.rtl;
  el('opt-fields').checked = resolved.fields;
  el('opt-text').checked = resolved.text;

  /* Only assign when it differs: re-assigning .value mid-typing moves the caret
   * to the end, and render() runs on every keystroke. */
  const fontInput = el('font-family');
  if (fontInput.value !== state.fontFamily) {
    fontInput.value = state.fontFamily;
  }
  fontInput.disabled = !resolved.enabled;
  el('font-preview').style.fontFamily = previewStack(state.fontFamily);
  const verdict = fontVerdict(state.fontFamily);
  el('font-verdict').textContent = verdict.text;
  el('font-verdict').dataset.state = verdict.state;

  for (const id of ['opt-font', 'opt-rtl', 'opt-fields', 'opt-text']) {
    el(id).disabled = !resolved.enabled;
  }

  el('subs').classList.toggle('disabled', !resolved.enabled);

  const radio = document.querySelector(`input[name="mode"][value="${state.mode}"]`);
  if (radio) {
    radio.checked = true;
  }
}

async function persist() {
  await api.storage.local.set({ [STATE_KEY]: state });
  render();
  await refreshTab();
}

async function refreshTab() {
  if (tabId == null) {
    return;
  }

  try {
    await api.tabs.sendMessage(tabId, { type: 'fh:refresh' });
  } catch (error) {
    /* no receiving end — ignore */
  }
}

function wireEvents() {
  el('master').addEventListener('change', async () => {
    const entry = ensureEntry();
    if (!entry) {
      return;
    }
    entry.enabled = el('master').checked;
    await persist();
  });

  for (const [id, key] of [
    ['opt-font', 'font'],
    ['opt-rtl', 'rtl'],
    ['opt-fields', 'fields'],
    ['opt-text', 'text']
  ]) {
    el(id).addEventListener('change', async () => {
      const entry = ensureEntry();
      if (!entry) {
        return;
      }
      entry[key] = el(id).checked;
      await persist();
    });
  }

  el('font-family').addEventListener('input', async () => {
    state.fontFamily = el('font-family').value;
    await persist();
  });

  for (const radio of document.querySelectorAll('input[name="mode"]')) {
    radio.addEventListener('change', async () => {
      if (!radio.checked) {
        return;
      }
      state.mode = radio.value === 'all' ? 'all' : 'per-site';
      await persist();
    });
  }

  el('reset').addEventListener('click', async () => {
    if (host && state.sites[host]) {
      delete state.sites[host];
    }
    await persist();
  });
}

async function init() {
  try {
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];

    if (tab && tab.id != null) {
      tabId = tab.id;
      const url = tab.url || tab.pendingUrl || '';
      try {
        host = new URL(url).hostname || null;
      } catch (error) {
        host = null;
      }
    }
  } catch (error) {
    host = null;
  }

  state = await readState();
  await loadBundledFont();
  render();
  wireEvents();
}

init();
