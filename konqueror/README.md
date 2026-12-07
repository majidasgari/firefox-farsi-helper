# فارسی‌ساز برای Konqueror

همان `content.js` / `content.css` افزونهٔ فایرفاکس، تزریق‌شده به همهٔ صفحه‌های کوئنکورر.
هیچ فایلی از کوئنکورر پچ نمی‌شود و موتور هم عوض نمی‌شود.

## چرا «افزونه» نیست

کوئنکورر API افزونه ندارد (`UserScript`/`GreaseMonkey` در `libkwebenginepart.so` وجود ندارد).
تنها راه تزریق، پورت اشکال‌زدایی خود QtWebEngine است: کوئنکورر با
`QTWEBENGINE_REMOTE_DEBUGGING` بالا می‌آید و `farsi-bridge.py` روی CDP به هر تب وصل می‌شود و
`Page.addScriptToEvaluateOnNewDocument` می‌گذارد — یعنی اسکریپت پیش از رندر، مثل `run_at: document_start`.
نتیجه: همان رفتار افزونه، بدون افزونه.

## نصب (چیزی که روی این ماشین انجام شده)

| فایل | نقش |
|---|---|
| `konqueror/farsi-bridge.py` | دیمن CDP؛ هر تب را می‌گیرد و اسکریپت + CSS را تزریق می‌کند |
| `~/.local/bin/konqueror-farsi` | پورت را ست می‌کند، bridge را بالا می‌آورد، بعد کوئنکورر را اجرا می‌کند |
| `~/.local/share/applications/konqbrowser.desktop` | ورودی منو را به wrapper وصل می‌کند (`Exec=… %U`) |
| `~/.config/autostart/konqy_preload.desktop` | preload کوئنکورر را هم از داخل wrapper بالا می‌آورد تا پورت داشته باشد |

پیش‌نیاز: `python3-websockets` (روی این ماشین: `/usr/bin/python3` نسخهٔ ۱۵ دارد).
فونت: وزیرمتن باید سیستمی نصب باشد؛ `@font-face` افزونه به `fonts/Vazirmatn.woff2` اشاره می‌کند که
از صفحهٔ وب قابل بارگذاری نیست، پس زنجیرهٔ فونت به `Vazirmatn` نصب‌شده می‌افتد.

## بررسی و عیب‌یابی

```sh
/usr/bin/python3 /data/Codes/firefox-farsi-helper/konqueror/farsi-bridge.py --check   # شمارش مارکرها در تب‌های باز
curl -s http://127.0.0.1:9333/json/list                                               # تب‌های دیده‌شده
tail -f ~/.cache/farsi-bridge.log                                                     # یک خط به‌ازای هر سند
```

## اندازه‌گیری واقعی (کوچ‌آزمون همین ماشین، کوئنکورر ۲۵.۱۲.۳ / QtWebEngine ۶.۱۰.۲)

- `en.wikipedia.org/wiki/Persian_language` (صفحهٔ انگلیسی با نقل‌قول فارسی): ۳۱ بلوک فارسی راست‌چین، ۲۵ سلول،
  هیچ‌یک از ۱۲۴۰ بلوک انگلیسی جابه‌جا نشد، فونت وزیرمتن اعمال شد.
- `fa.wikipedia.org` (سایت خودش RTL): ۱۱۰ بلوک و ۷۴ مارکر متنی، بدون آسیب به چیدمان.
- صفحهٔ آزمایشی محلی: `p` فارسی و `p` انگلیسی‌اول-فارسی‌دار → RTL؛ `p` انگلیسی خالص، `pre` و `code` → LTR؛
  `span` برگ و `td` و `input` → درست علامت خوردند.

## محدودیت‌ها (عمداً پیاده نشده)

- تنظیم per-site و کلید `Alt+Shift+V` و پنجرهٔ popup: کوئنکورر storage و runtime messaging ندارد،
  پس همه‌جا روشن است. اگر لازم شد، یک فایل JSON در `~/.config` و خواندنش در bootstrap کافی است.
- تب تازه ممکن است یک لحظه (≤۱ ثانیه، تا اتصال bridge) بدون فونت دیده شود؛ ناوبری داخل همان تب
  از `addScriptToEvaluateOnNewDocument` استفاده می‌کند و تأخیر ندارد.
- پورت ۹۳۳۳ فقط روی loopback باز است، ولی هر برنامه‌ای روی همین ماشین با آن می‌تواند صفحه‌ها را
  بخواند/کنترل کند. برای همین روی پورت غیرمتعارف است و با `KONQ_FH_PORT` قابل تغییر است.
- اگر کوئنکوررِ از قبل باز (preload قدیمی) پورت نداشته باشد، wrapper با `notify-send` خبر می‌دهد؛
  یک‌بار بستن و باز کردن از منو کافی است.
