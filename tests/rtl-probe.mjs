/**
 * rtl-probe.mjs — independent verification of extension/content/content.js.
 *
 * Runs the REAL content script inside a jsdom window (no browser APIs), stubbing
 * `browser` the way Firefox would, and asserts the marking behaviour the spec
 * promises. Written against TASK_SPEC.md, not against the implementation.
 *
 * usage:  node tests/rtl-probe.mjs
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const CONTENT = join(root, 'extension/content/content.js')
/* jsdom is not vendored in this repo: point JSDOM_PATH at any node_modules
 * that has it (default = the Hermes install). */
const CORE_MODULE = process.env.JSDOM_PATH ?? '/home/maxv/.hermes/hermes-agent/node_modules/jsdom'

let JSDOM
try {
  const require = createRequire(join(CORE_MODULE, 'package.json'))
  ;({ JSDOM } = require(CORE_MODULE))
} catch (error) {
  console.error(`cannot load jsdom from ${CORE_MODULE}: ${error.message}`)
  process.exit(2)
}

const code = readFileSync(CONTENT, 'utf8')

let pass = 0
const failures = []

function ok(name, cond, extra = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${name}`)
  } else {
    failures.push(name + (extra ? ` — ${extra}` : ''))
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`)
  }
}

const FA_STATE = {
  mode: 'per-site',
  defaults: { font: true, rtl: true, fields: true },
  sites: { 'example.com': { enabled: true, font: true, rtl: true, fields: true } }
}

/** Boot a jsdom window with the content script evaluated inside it. */
function boot({ html, state = FA_STATE, hostname = 'example.com', withBrowser = true } = {}) {
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: 'outside-only', url: `https://${hostname}/x` })
  const { window } = dom
  window.browser = withBrowser
    ? {
        storage: {
          local: { get: async () => state, set: async () => {} },
          onChanged: { addListener: () => {} }
        },
        runtime: { getURL: p => `moz-extension://probe/${p}`, onMessage: { addListener: () => {} } },
        tabs: { sendMessage: async () => {}, query: async () => [] }
      }
    : undefined
  window.eval(code)
  return { dom, window, document: window.document }
}

const frame = window =>
  new Promise(resolve =>
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
  )

const PAGE = `<!doctype html><html><body>
  <p id="fa">سلام دنیا</p>
  <p id="en">hello world</p>
  <p id="trap">۳. namespace اش خالیه</p>
  <p id="zwnj">\u200C</p>
  <div id="wrap"><h2 id="h-fa">تیتر فارسی</h2><ul><li id="li-fa">آیتم فارسی</li><li id="li-en">english item</li></ul></div>
  <table><tr><td id="td-fa">نام محصول</td><td id="td-en">12:30</td></tr></table>
  <pre id="pre-fa">گیت‌هاب کد فارسی</pre>
  <p id="has-code">متن <code>code here</code></p>
  <textarea id="ta-en">english only</textarea>
  <input id="in-fa" type="text" value="متن فارسی">
  <input id="pw" type="password" value="سلام">
  <p id="already" style="direction: rtl">این هم فارسی است</p>
  <p id="punct">، ؛ ؟</p>
  <div class="ds-collapsible-text" id="wrap-outer" style="max-height:192px"><div id="wrap-inner"><span id="wrap-span">آیا صفحه نمایش lenovo thinkbook 16 g6 irl لمسی هست؟</span></div></div>
  <div id="leaf-div">پرسش فارسی داخل یک leaf div</div>
  <div id="blocky-div"><p id="blocky-p">متن فارسی</p><span id="blocky-en">english</span></div>
  <span id="en-span">english span</span>
  <a id="fa-link" href="#">پیوند فارسی</a>
</body></html>`

console.log('\n1) detection (needsRtl)')
{
  const { window } = boot({ html: PAGE })
  const { needsRtl } = window.FarsiHelperCore
  ok('Persian text → true', needsRtl('سلام دنیا') === true)
  ok('English text → false', needsRtl('hello world') === false)
  ok('Persian digit + Latin first-strong trap → true', needsRtl('۳. namespace اش خالیه') === true)
  ok('Persian digits → true', needsRtl('۱۲۳') === true)
  ok('Arabic punctuation only → true', needsRtl('،') === true)
  ok('ZWNJ only → false', needsRtl('\u200C') === false)
  ok('ASCII time → false', needsRtl('12:30 N/A n=17') === false)

  console.log('\n2) settings resolution')
  const { resolveSettings } = window.FarsiHelperCore
  const s = resolveSettings(FA_STATE, 'example.com')
  ok('per-site enabled entry applies', s.enabled === true && s.rtl === true)
  const other = resolveSettings(FA_STATE, 'other.com')
  ok('unknown host stays disabled in per-site mode', other.enabled === false)
  const allMode = resolveSettings({ ...FA_STATE, mode: 'all' }, 'other.com')
  ok('mode=all enables unknown host', allMode.enabled === true && allMode.font === true)
  const explicitOff = resolveSettings(
    { mode: 'all', defaults: { font: true, rtl: true, fields: true }, sites: { 'ex.com': { enabled: false } } },
    'ex.com'
  )
  ok('explicit site disable beats mode=all', explicitOff.enabled === false)
  const broken = resolveSettings(null, 'example.com')
  ok('corrupt state degrades to disabled', broken.enabled === false)
  const textFlag = resolveSettings(
    { mode: 'per-site', defaults: { text: false }, sites: { 'x.com': { enabled: true } } },
    'x.com'
  )
  ok('text flag resolves from defaults', textFlag.text === false)
  ok('text defaults to ON when unset', resolveSettings({ sites: {} }, 'y.com').text === true)
}

console.log('\n3) marking pass')
{
  const { window, document } = boot({ html: PAGE })
  const core = window.FarsiHelperCore
  core.applyAll(document, { enabled: true, rtl: true, font: true, fields: true })
  const has = (id, attr) => document.getElementById(id).hasAttribute(attr)

  ok('Persian paragraph marked', has('fa', core.ATTR_BLOCK))
  ok('English paragraph NOT marked', !has('en', core.ATTR_BLOCK))
  ok('paragraph opening with a Persian digit + Latin marked', has('trap', core.ATTR_BLOCK))
  ok('ZWNJ-only paragraph NOT marked', !has('zwnj', core.ATTR_BLOCK))
  ok('Persian heading marked', has('h-fa', core.ATTR_BLOCK))
  ok('Persian list item marked', has('li-fa', core.ATTR_BLOCK))
  ok('English list item NOT marked', !has('li-en', core.ATTR_BLOCK))
  ok('Persian table cell marked', has('td-fa', core.ATTR_CELL))
  ok('ASCII table cell NOT marked', !has('td-en', core.ATTR_CELL))
  ok('inside <pre> NOT marked', !has('pre-fa', core.ATTR_BLOCK))
  ok('paragraph containing inline <code> still marked', has('has-code', core.ATTR_BLOCK))
  ok('Persian input marked', has('in-fa', core.ATTR_FIELD))
  ok('password input NOT marked', !has('pw', core.ATTR_FIELD))
  ok('punctuation-only paragraph marked', has('punct', core.ATTR_BLOCK))

  console.log('\n3b) leaf text containers (span / leaf div)')
  ok('DeepSeek wrapper with a block child NOT marked', !has('wrap-outer', 'data-fh-rtl-text'))
  ok('inner leaf div marked', has('wrap-inner', 'data-fh-rtl-text'))
  ok('bare Persian span marked', has('wrap-span', 'data-fh-rtl-text'))
  ok('leaf div with Persian marked', has('leaf-div', 'data-fh-rtl-text'))
  ok('container holding a <p> NOT marked', !has('blocky-div', 'data-fh-rtl-text'))
  ok('English span NOT marked', !has('en-span', 'data-fh-rtl-text'))
  ok('Persian link marked', has('fa-link', 'data-fh-rtl-text'))
  core.applyAll(document, { enabled: true, rtl: true, font: true, fields: true, text: false })
  ok('text:false clears the leaf markers', !has('wrap-span', 'data-fh-rtl-text'))
  ok('text:false keeps block markers', has('fa', core.ATTR_BLOCK))
  core.applyAll(document, { enabled: true, rtl: true, font: true, fields: true, text: true })
  ok('text:true restores them', has('wrap-span', 'data-fh-rtl-text'))

  console.log('\n4) already-RTL element is left alone (site design respected)')
  if (window.getComputedStyle(document.getElementById('already')).direction === 'rtl') {
    ok('pre-existing direction:rtl not re-marked', !has('already', core.ATTR_BLOCK))
  } else {
    console.log('  – jsdom does not resolve computed direction; check in a real browser instead')
  }

  console.log('\n5) streaming / unmarking')
  const p = document.getElementById('en')
  p.textContent = 'متن تازه رسید'
  await frame(window)
  ok('streamed Persian flips the element', p.hasAttribute(core.ATTR_BLOCK))
  p.textContent = 'now plain english'
  await frame(window)
  ok('reverting to English unmarks it', !p.hasAttribute(core.ATTR_BLOCK))

  console.log('\n6) teardown')
  core.clearAll(document)
  const leftovers = document.querySelectorAll(
    `[${core.ATTR_BLOCK}], [${core.ATTR_CELL}], [${core.ATTR_FIELD}], [${core.ATTR_ROOT}], [data-fh-rtl-text]`
  )
  ok('clearAll removes every marker', leftovers.length === 0, `${leftovers.length} left`)
}

console.log('\n7) full init path through a stubbed browser (enabled site)')
{
  const { window, document } = boot({ html: PAGE, hostname: 'example.com' })
  await frame(window)
  await new Promise(r => setTimeout(r, 50))
  const core = window.FarsiHelperCore
  ok('Persian paragraph marked after init', document.getElementById('fa').hasAttribute(core.ATTR_BLOCK))
  const fontStyles = document.querySelectorAll('#fh-font-css')
  ok('exactly one font stylesheet injected', fontStyles.length === 1, `${fontStyles.length} found`)
  ok('font stylesheet points at the bundled font', /Vazirmatn\.woff2/.test(document.getElementById('fh-font-css')?.textContent ?? ''))
  ok('html carries the font marker', document.documentElement.hasAttribute(core.ATTR_ROOT))
  core.applyAll(document, { enabled: true, rtl: true, font: true, fields: true })
  ok('second apply does not duplicate the stylesheet', document.querySelectorAll('#fh-font-css').length === 1)
}

console.log('\n8) disabled site stays untouched')
{
  const { window, document } = boot({
    html: PAGE,
    state: { mode: 'per-site', defaults: {}, sites: {} },
    hostname: 'off.example'
  })
  await frame(window)
  await new Promise(r => setTimeout(r, 50))
  const core = window.FarsiHelperCore
  ok('nothing marked when the site is off', document.querySelectorAll(`[${core.ATTR_BLOCK}]`).length === 0)
  ok('no stylesheet injected when the site is off', document.querySelectorAll('#fh-font-css').length === 0)
  ok('html not marked when the site is off', !document.documentElement.hasAttribute(core.ATTR_ROOT))
}

console.log('\n9) the content script loads without a browser object (jsdom contract)')
{
  let threw = null
  try {
    boot({ html: PAGE, withBrowser: false })
  } catch (error) {
    threw = error
  }
  ok('evaluating content.js does not throw without `browser`', threw === null, threw?.message ?? '')
}

console.log('\n10) system font choice')
{
  const { window, document } = boot({ html: PAGE, state: { ...FA_STATE, fontFamily: 'IRANSans' } })
  await frame(window)
  await new Promise(r => setTimeout(r, 50))
  const css = document.getElementById('fh-font-css')?.textContent ?? ''
  ok(
    'chosen system font leads the stack',
    /font-family: 'IRANSans', 'Vazirmatn FH', Vazirmatn/.test(css),
    css.split('\n').find(l => l.includes("'IRANSans'")) ?? 'no line'
  )
  ok('bundled font stays behind it as fallback', /Vazirmatn\.woff2/.test(css))
}
{
  const { window, document } = boot({ html: PAGE })
  const core = window.FarsiHelperCore
  core.applyAll(document, { enabled: true, font: true, family: 'Google Sans' })
  const css = document.getElementById('fh-font-css').textContent
  ok('bundled Google Sans ships both subsets', /GoogleSans-arabic\.woff2/.test(css) && /GoogleSans-latin\.woff2/.test(css))
  ok('chosen family leads the stack', /font-family: 'Google Sans', 'Vazirmatn FH'/.test(css))
}
{
  const { window, document } = boot({ html: PAGE })
  const core = window.FarsiHelperCore
  core.applyAll(document, { enabled: true, font: true, family: "x'; } body{display:none}" })
  const line = document
    .getElementById('fh-font-css')
    .textContent.split('\n')
    .find(l => l.includes('ui-sans-serif'))
  ok('quote/brace injection is stripped from the font name', line.includes("'x bodydisplay:none', 'Vazirmatn FH'"), line.slice(0, 90))
}

console.log(`\n${pass} passed, ${failures.length} failed`)
if (failures.length) {
  console.log('\nFAILURES:')
  for (const f of failures) console.log(` - ${f}`)
  process.exit(1)
}
