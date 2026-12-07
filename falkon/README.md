# فارسی‌ساز برای Falkon — یک افزونهٔ واقعی

همان `content.js` / `content.css` افزونهٔ فایرفاکس، اینبار به شکل **پلاگین QML فالکون**: در
`Preferences → Extensions` دیده می‌شود، تیک/بی‌تیک می‌شود و بعد از بستن فالکون هم می‌ماند.

## چرا حالا «افزونه» است

فالکون پلاگین‌های QML را از `<data>/falkon/plugins/<id>/` با `metadata.desktop`
(`X-Falkon-Type=Extension/Qml`) و `main.qml` می‌خواند و به آن‌ها `Tab.execJavaScript()` می‌دهد.
همین کافی است: متن `payload.js` در صفحهٔ فعال اجرا می‌شود و مارکر/استایل/فونت می‌نشیند.

سه نکتهٔ عملی که وقت گرفتند:

1. پلاگین‌ها پیش‌فرض بارگذاری نمی‌شوند؛ `settings.ini` پروفایل باید
   `[Plugin-Settings] AllowedPlugins=… , qml:farsi-max` داشته باشد (شناسه = `qml:<نام پوشه>`).
2. بدون `testPlugin: function () { return true }` پلاگین با «Failed to init» رد می‌شود.
3. API فالکون سیگنال «صفحه لود شد» ندارد و تب‌های پس‌زمینه تنبل بازیابی می‌شوند؛ پس تایمر ۷۰۰ms
   فقط تب فعال را چک می‌کند (وجود `data-fh-packed`) و در صورت نبود، دوباره تزریق می‌کند.

## ساخت و نصب

```sh
/usr/bin/python3 build-plugin.py        # → ~/.local/share/falkon/plugins/farsi-max/
```

سپس در `Preferences → Extensions` تیک «فارسی‌ساز» را بزن (یا `qml:farsi-max` را دستی به
`AllowedPlugins` اضافه کن) و فالکون را ری‌استارت کن.

## اندازه‌گیری (فالکون ۲۵.۱۲.۳ / QtWebEngine ۶.۱۰.۲)

- `en.wikipedia.org/wiki/Persian_language`: ۳۱ بلوک فارسی `direction: rtl`، ۱۲۴۶ بلوک انگلیسی دست‌نخورده، فونت وزیرمتن اعمال شد.
- صفحهٔ فارسی چت (deepseek): ۹۷ مارکر بلوکی + ۹۱ مارکر متنی.
- `github.com/login`: `data-fh-packed=1` و فونت اعمال شد، هیچ بلوک انگلیسی جابه‌جا نشد.

## محدودیت

- فونت در خودِ `payload.js` جاسازی می‌شود (به‌صورت `data:` URL)، چون پلاگین QML فالکون
  `runtime.getURL()` ندارد و مسیر نسبی به آدرسِ **هر سایتی** که باز شده وصل می‌شد
  (`https://<site>/fonts/Vazirmatn.woff2` → ۴۰۴ در کنسول و بدون وزیرمتن). به همین دلیل
  حجم payload حدود ۱۷۰KB است و با هر ناوبری دوباره تزریق می‌شود.
- تزریق با تایمر انجام می‌شود، پس روی تب تازه ممکن است تا ~۰٫۷ ثانیه بدون فونت دیده شود.
- `<style>` از طریق DOM تزریق می‌شود؛ روی سایت با CSP سخت (`style-src` بدون `unsafe-inline`) ممکن است
  استایل رد شود.
- نسخهٔ userscript (GreaseMonkey) هم ساخته می‌شد ولی با پلاگین جایگزین شد؛ اگر هر دو نصب باشند
  محتوا دو بار تزریق می‌شود — فقط یکی را نگه دار.
