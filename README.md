# نصب

## الف) نصب موقت (بدون امضا — برای همین حالا)

فایرفاکس روی نسخهٔ پایدار فقط اکستنشن **امضاشده** را دائمی نصب می‌کند؛ ولی «افزودنی موقت»
بدون امضا هم کار می‌کند (فقط با هر بار ری‌استارت فایرفاکس پاک می‌شود):

1. `about:debugging#/runtime/this-firefox` را باز کن.
2. **Load Temporary Add-on…** را بزن.
3. فایل `dist/farsi-helper-<ver>.xpi` را انتخاب کن (یا `extension/manifest.json` را).

## ب) نصب دائمی (روش این ریپو)

فایرفاکس نسخهٔ داخل اسنپ هم `release` است، پس افزودنی **باید امضاشده باشد**. امضا با
اسکریپت خودِ ریپو انجام می‌شود — نه با `web-ext`، چون از این شبکه رجیستری npm بسته است:

```bash
# ۱) کلیدهای API از https://addons.mozilla.org/developers/addon/api/key/
#    خط ۱ = JWT issuer ، خط ۲ = JWT secret
#    نسخهٔ این افزونه در گنجینه به‌صورت متن ساده نگه داشته می‌شود:
#    «/رمزها/ابزار و خدمات آنلاین/Mozilla/AMO API — firefox-farsi-helper.md»
printf '%s\n%s\n' "<JWT_ISSUER>" "<JWT_SECRET>" > .amo-keys && chmod 600 .amo-keys

# ۲) (اختیاری) فقط لینت/اعتبارسنجی بدون ساخت نسخه
tools/amo-sign.py --lint-only

# ۳) امضا + دانلود فایل امضاشده
tools/amo-sign.py            # → dist/signed/farsi-helper-<ver>-signed.xpi
```

سپس در فایرفاکس: `about:addons` → چرخ‌دنده → **Install Add-on From File…** → همان فایل
امضاشده. از این به بعد با هر ری‌استارت باقی می‌ماند.

برای نسخهٔ بعد: `version` را در `extension/manifest.json` بالا ببر، `tools/build.sh` و بعد
`tools/amo-sign.py` (AMO برای هر شمارهٔ نسخه یک آپلود تازه می‌خواهد).

# ساختار

```
extension/manifest.json      مانیفست (MV3، فایرفاکس)
extension/background.js      نشان (badge) تب + میان‌بر Alt+Shift+V
extension/content/content.js  تشخیص متن فارسی + مارک‌کردن (rAF-batched) + فیلدها
extension/content/content.css استایل ثابت راست‌چین (اتریبیوت‌محور)
extension/popup/*             پاپ‌آپ فارسی: کلید هر سایت + گزینه‌های فرعی + نام فونت
extension/fonts/              Vazirmatn.woff2 (variable، weight 100–900) + مجوز OFL
extension/icons/              آیکون‌ها
```

# منطق

هر متن (پاراگراف، تیتر، آیتم لیست، سلول جدول، و — از ۱.۱.۰ — عناصر داخلی مثل `span`
و `div` برگ) که حتی **یک** حرف فارسی داشته باشد، `direction: rtl` + `unicode-bidi: isolate`
و راست‌چین می‌شود. گزینهٔ چهارم پاپ‌آپ همین لایهٔ عناصر داخلی را خاموش/روشن می‌کند.

عناصر «برگ» یعنی آن‌هایی که هیچ فرزند بلوکی ندارند (`querySelector(BLOCKY)` تهی باشد) —
پس یک `span` فارسی یا `div`ی که فقط `span`/متن دارد راست‌چین می‌شود، ولی کانتینری که
داخلش `p`/`div`/جدول دارد دست‌نخورده می‌ماند تا چیدمان کل صفحه برنگردد. این عمداً به‌جای
`unicode-bidi: plaintext` است: رقم‌های فارسی ۰-۹ از نظر bidi کلاس **EN** (ضعیف) هستند، پس
پاراگرافی که با «۳.» شروع شود اولین کاراکتر قوی‌اش لاتین حساب می‌شود و کلاً چپ‌چین رندر می‌شد.

عناصر داخل `pre`/`code`/`kbd`/`samp` هرگز مارک نمی‌شوند؛ اگر صفحه از قبل RTL باشد
(`direction: rtl` محاسبه‌شده) دست نمی‌زنیم؛ آیکون‌فونت‌ها (Font Awesome، Material، codicon، …)
از تغییر فونت مستثنا هستند تا گلیف‌ها خالی نشوند.

# فونت

پیش‌فرض وزیرمتن است (همان woff2 داخل افزونه). اگر در کادر پاپ‌آپ نام یک فونت نصب‌شده روی
سیستم نوشته شود (مثلاً `IRANSans` یا `B Nazanin`)، همان فونت جلوی استک می‌نشیند و وزیرمتن
پشتش می‌ماند تا گلیف‌های ناقص همیشه جایی برای افتادن داشته باشند. نام فونت در CSS داخل یک
رشته می‌رود، پس کوتیشن/آکولاد/سمی‌کالن از آن حذف می‌شود؛ فهرست فونت‌های نصب‌شده را
افزونه‌های فایرفاکس نمی‌توانند بخوانند و کادر متن آزاد است (با datalist برای نام‌های رایج).

# توسعه

```bash
tools/build.sh                       # می‌سازد: dist/farsi-helper-<ver>.xpi
JSDOM_PATH=<node_modules دارای jsdom> node tests/rtl-probe.mjs   # تست روی jsdom
```
