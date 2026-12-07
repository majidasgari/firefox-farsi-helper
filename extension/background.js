/**
 * فارسی‌ساز — background event page.
 *
 * No DOM here. Owns the default state, the keyboard command, and the per-tab
 * badge. Uses `browser` with a `chrome` fallback.
 */

const api = globalThis.browser ?? globalThis.chrome;

const STATE_KEY = 'fh-state';
const DEFAULT_DEFAULTS = { font: true, rtl: true, fields: true, text: true };
const DEFAULT_STATE = { mode: 'per-site', defaults: { ...DEFAULT_DEFAULTS }, sites: {} };
const BADGE_COLOR = '#0f766e';

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') {
    return { mode: 'per-site', defaults: { ...DEFAULT_DEFAULTS }, sites: {} };
  }

  const defaults = raw.defaults && typeof raw.defaults === 'object' ? raw.defaults : {};
  const sites = raw.sites && typeof raw.sites === 'object' ? raw.sites : {};

  return {
    mode: raw.mode === 'all' ? 'all' : 'per-site',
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
    text: pick('text')
  };
}

function hostOf(url) {
  try {
    return new URL(url).hostname || null;
  } catch (error) {
    return null;
  }
}

async function toggleSite(hostname) {
  const state = await readState();
  const resolved = resolveSettings(state, hostname);
  const existing = state.sites[hostname] && typeof state.sites[hostname] === 'object' ? state.sites[hostname] : {};

  state.sites[hostname] = {
    enabled: !resolved.enabled,
    font: typeof existing.font === 'boolean' ? existing.font : resolved.font,
    rtl: typeof existing.rtl === 'boolean' ? existing.rtl : resolved.rtl,
    fields: typeof existing.fields === 'boolean' ? existing.fields : resolved.fields,
    text: typeof existing.text === 'boolean' ? existing.text : resolved.text
  };

  await api.storage.local.set({ [STATE_KEY]: state });

  return state.sites[hostname].enabled;
}

async function updateBadge(tabId, url) {
  const hostname = hostOf(url);

  if (tabId == null || !hostname) {
    if (tabId != null) {
      try {
        await api.action.setBadgeText({ tabId, text: '' });
      } catch (error) {
        /* tab gone */
      }
    }
    return;
  }

  const state = await readState();
  const resolved = resolveSettings(state, hostname);

  try {
    if (resolved.enabled) {
      await api.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR });
      await api.action.setBadgeText({ tabId, text: 'ON' });
    } else {
      await api.action.setBadgeText({ tabId, text: '' });
    }
  } catch (error) {
    /* tab gone */
  }
}

async function refreshAllBadges() {
  try {
    const tabs = await api.tabs.query({});
    for (const tab of tabs) {
      if (tab.id != null) {
        updateBadge(tab.id, tab.url || tab.pendingUrl || '');
      }
    }
  } catch (error) {
    /* ignore */
  }
}

api.runtime.onInstalled.addListener(async () => {
  try {
    const result = await api.storage.local.get(STATE_KEY);

    if (!result || result[STATE_KEY] === undefined) {
      await api.storage.local.set({ [STATE_KEY]: DEFAULT_STATE });
    }
  } catch (error) {
    /* ignore */
  }

  refreshAllBadges();
});

api.commands.onCommand.addListener(async command => {
  if (command !== 'toggle-site') {
    return;
  }

  try {
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];

    if (!tab || tab.id == null) {
      return;
    }

    const url = tab.url || tab.pendingUrl || '';
    const hostname = hostOf(url);

    if (!hostname) {
      return;
    }

    await toggleSite(hostname);

    try {
      await api.tabs.sendMessage(tab.id, { type: 'fh:refresh' });
    } catch (error) {
      /* no receiving end */
    }

    await updateBadge(tab.id, url);
  } catch (error) {
    /* ignore */
  }
});

api.tabs.onActivated.addListener(async info => {
  try {
    const tab = await api.tabs.get(info.tabId);
    await updateBadge(info.tabId, (tab && (tab.url || tab.pendingUrl)) || '');
  } catch (error) {
    /* ignore */
  }
});

api.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo && changeInfo.status === 'complete') {
    updateBadge(tabId, (tab && (tab.url || tab.pendingUrl)) || '');
  }
});

api.storage.onChanged.addListener((changes, area) => {
  if (area && area !== 'local') {
    return;
  }

  if (changes && changes[STATE_KEY]) {
    refreshAllBadges();
  }
});
