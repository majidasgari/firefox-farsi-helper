#!/usr/bin/env python3
"""فارسی‌ساز برای Konqueror.

Konqueror has no extension API, so the Firefox content script is pushed into
every page over QtWebEngine's DevTools port (QTWEBENGINE_REMOTE_DEBUGGING).
Nothing is patched on disk; the script is the same file the extension ships.

usage:  farsi-bridge.py             # attach to every page, keep watching
        farsi-bridge.py --check     # attach once, report marker counts, exit
env:    KONQ_FH_PORT (default 9333)
"""

import asyncio
import json
import os
import sys
import urllib.request
from pathlib import Path

import websockets

PORT = int(os.environ.get('KONQ_FH_PORT', '9333'))
ROOT = Path(__file__).resolve().parent.parent / 'extension/content'
CONTENT = ROOT / 'content.js'
CSS = ROOT / 'content.css'

# Konqueror exposes no storage API, so the settings are simply "everything on":
# mode 'all' + DEFAULT_DEFAULTS. Wrapped in an IIFE so the content script's
# top-level consts never collide when it is evaluated twice in one document.
# The markers are inert without content.css, so the stylesheet goes in first.
BOOTSTRAP = (
    '(function () {\n'
    '  const css = ' + json.dumps(CSS.read_text(encoding='utf-8')) + ';\n'
    '  const put = () => {\n'
    '    if (document.getElementById("fh-marker-css")) return;\n'
    '    const s = document.createElement("style");\n'
    '    s.id = "fh-marker-css";\n'
    '    s.textContent = css;\n'
    '    (document.head || document.documentElement).appendChild(s);\n'
    '  };\n'
    '  put();\n'
    '  document.addEventListener("DOMContentLoaded", put, { once: true });\n'
    + CONTENT.read_text(encoding='utf-8')
    + """
  const run = () => {
    try {
      FarsiHelperCore.applyAll(document, FarsiHelperCore.resolveSettings({ mode: 'all' }, location.hostname));
    } catch (e) {}
  };
  if (document.body) run();
  else document.addEventListener('DOMContentLoaded', run, { once: true });
})();
"""
)

COUNTS = ("document.querySelectorAll('[data-fh-rtl-block]').length + ':'"
          " + document.querySelectorAll('[data-fh-rtl-text]').length + ':'"
          " + document.querySelectorAll('[data-fh-rtl-field]').length")

# Cross-site navigations land in a fresh renderer where QtWebEngine drops the
# addScriptToEvaluateOnNewDocument script, so each page is re-checked and
# re-seeded. Both operations are idempotent in the content script.
APPLIED = ("!!(document.getElementById('fh-marker-css')"
           " || typeof FarsiHelperCore !== 'undefined')")


def targets():
    with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/json/list', timeout=2) as r:
        return [t for t in json.load(r) if t.get('type') == 'page']


class Client:
    def __init__(self, ws):
        self.ws = ws
        self.next_id = 0

    async def call(self, method, **params):
        self.next_id += 1
        msg_id = self.next_id
        await self.ws.send(json.dumps({'id': msg_id, 'method': method, 'params': params}))
        while True:
            reply = json.loads(await self.ws.recv())
            if reply.get('id') == msg_id:
                if 'error' in reply:
                    raise RuntimeError(f"{method}: {reply['error']}")
                return reply.get('result', {})


async def attach(target, check=False):
    url = target['url']
    try:
        async with websockets.connect(target['webSocketDebuggerUrl'], max_size=16 << 20) as ws:
            c = Client(ws)
            await c.call('Page.enable')
            await c.call('Page.addScriptToEvaluateOnNewDocument', source=BOOTSTRAP)
            await seed(c, url)
            if check:
                r = await c.call('Runtime.evaluate', expression=COUNTS)
                return r.get('result', {}).get('value')
            while True:
                await asyncio.sleep(2)
                await seed(c, url)
    except Exception as e:  # target closed / renderer swapped / konqueror exited
        print(f'[farsi] detach {url.split("?")[0][:70]}: {type(e).__name__}', flush=True)
        return None


async def seed(c, url):
    """Apply the script to the live document once; cheap no-op if already there."""
    r = await c.call('Runtime.evaluate', expression=APPLIED)
    if r.get('result', {}).get('value'):
        return
    await c.call('Runtime.evaluate', expression=BOOTSTRAP)
    r = await c.call('Runtime.evaluate',
                     expression='JSON.stringify({u: location.href, c: ' + COUNTS + '})')
    info = json.loads(r.get('result', {}).get('value') or '{}')
    print(f'[farsi] {info.get("u", url).split("?")[0][:90]} → block:text:field = {info.get("c")}', flush=True)


async def watch():
    live = {}
    while True:
        try:
            pages = targets()
        except Exception:
            # konqueror creates its WebEngine (and the port) lazily, so an
            # unreachable port just means "idle" — never exit, or the launcher
            # would have to restart us for every tab.
            await asyncio.sleep(3)
            continue
        ids = {t['id'] for t in pages}
        for gone in [i for i in live if i not in ids]:
            live.pop(gone).cancel()
        for t in pages:
            if t['id'] not in live:
                task = asyncio.create_task(attach(t))
                live[t['id']] = task
                task.add_done_callback(lambda _, i=t['id']: live.pop(i, None))
        await asyncio.sleep(1)


async def check():
    pages = targets()
    results = await asyncio.gather(*(attach(t, check=True) for t in pages))
    total = sum(int(r.split(':')[0]) for r in results if r and ':' in r)
    print(f'[farsi] check: {len(pages)} page(s), {total} rtl block marker(s)')
    return 0 if total else 1


if __name__ == '__main__':
    if not CONTENT.exists():
        sys.exit(f'content script not found: {CONTENT}')
    try:
        sys.exit(asyncio.run(check() if '--check' in sys.argv else watch()))
    except KeyboardInterrupt:
        pass
