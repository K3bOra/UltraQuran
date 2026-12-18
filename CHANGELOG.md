# Ultra Quran — Version history
# الترا قرآن — سجل الإصدارات

The current version and download data are in [update.json](https://github.com/K3bOra/UltraQuran/releases/latest/download/update.json).

الإصدار الحالي وبيانات التحميل موجودين في [update.json](https://github.com/K3bOra/UltraQuran/releases/latest/download/update.json).

## V1.7.5

- Resume streamed recordings at their last playback position after a connection drop on Open Enigma2 and DreamOS.<br>استكمال السور والتسجيلات الصوتية من موضع التوقّف بعد انقطاع البث على Open وDreamOS.
- Synchronise Dawlat El Telawa episodes and highlights with the website catalogue.<br>مزامنة حلقات ومقتطفات دولة التلاوة من الفهرس اللي بيعرضه الموقع.

## V1.7.4

- Open Enigma2 and DreamOS can fetch new audio catalogue entries from the website and keep a local copy.<br>مزامنة إضافات الصوتيات من موقع ألترا قرآن في نسختَي Open وDreamOS، مع حفظ آخر فهرس على الجهاز.
- Audio recitations by Amer Al-Kazemi, Maytham Al-Tammar and Osama Al-Karbalai appear at the bottom of the last reciters page.<br>تلاوات عامر الكاظمي وميثم التمار وأسامة الكربلائي في الصف السفلي بآخر صفحة القرّاء.

[Release and downloads](https://github.com/K3bOra/UltraQuran/releases/tag/v1.7.4)

## V1.7.3

- Fixed the alignment of colour-key shortcuts in the footer on Open Enigma2 and DreamOS. Each colour now sits beside its label.<br>إصلاح محاذاة اختصارات الأزرار الملوّنة في الشريط السفلي لنسختَي Open وDreamOS. كل لون بقى جنب اسمه.

[Release and downloads](https://github.com/K3bOra/UltraQuran/releases/tag/v1.7.3)

## V1.7.2

- Improved navigation responsiveness in Open Enigma2 and DreamOS through lighter poster previews and cached artwork lookups.<br>تنقّل أخف في نسختَي Open وDreamOS، مع عرض البوسترات المصغّرة وتقليل البحث المتكرر عن الصور.
- DreamOS package metadata uses gzip for compatibility with receivers whose Python does not support XZ.<br>تحسين توافق تثبيت DreamOS مع الأجهزة اللي نسخة بايثون عندها ما بتدعمش XZ.
- The plugin fetches artwork packs automatically on supported writable storage and reuses verified packs already on disk.<br>حزم الصور بتتنزّل تلقائيًا على التخزين القابل للكتابة، والبلجن بيستخدم الحزم الموجودة بعد التحقق منها.

[Release and downloads](https://github.com/K3bOra/UltraQuran/releases/tag/v1.7.2)

## V1.7.0

- 101 Islamic and historical series with 3,451 episodes and a poster for each title.<br>101 مسلسل إسلامي وتاريخي بـ3,451 حلقة، مع بوستر لكل مسلسل وتحديث الأعداد على الرئيسية.
- Seven children’s sections with 25 animated series, 873 episodes and a 24-question quiz.<br>عالم الأطفال في 7 أقسام، فيه 25 مسلسل كارتون بـ873 حلقة ومسابقة من 24 سؤال.
- The Lite packages include compact poster previews. Full artwork downloads automatically when the plugin is opened with mounted writable storage, and previously downloaded art packs are reused.<br>حزم Lite أخف وفيها بوسترات مصغّرة. الصور الكاملة بتتنزّل تلقائيًا عند فتح البلجن مع وجود تخزين مركّب قابل للكتابة، والحزم القديمة المتنزّلة بتفضل قابلة لإعادة الاستخدام.

[Release and downloads](https://github.com/K3bOra/UltraQuran/releases/tag/v1.7.0)

## V1.1.0
### الجديد في V1.1.0

- The plugin version is now shown at the left end of the bottom bar on every screen.<br>رقم الإصدار بقى ظاهر على الشمال في آخر الشريط اللي تحت في كل الشاشات.
- 129 garbled titles fixed: Sheikh Nasr El-Din Tobar's 83 rare ibtihalat (already corrupted on the Internet Archive) are now numbered 01-83 with the Hijri year where known; Turkish file names for Tobar, El-Feshni and El-Bahtimi are written in Arabic; YouTube codes glued to El-Sayed Saeed's recitations and words stuck together for Abdul Basit, Khaled Al-Jalil and others are cleaned up.<br>إصلاح 129 اسم متلخبط: ابتهالات الشيخ نصر الدين طوبار النادرة (83 ابتهال) بقت مرقّمة من 01 لـ 83 ومعاها السنة الهجرية لو معروفة، والأسامي التركي عند طوبار والفشني والبهتيمي اتكتبت بالعربي، واتشالت أكواد يوتيوب من تلاوات السيد سعيد، واتصلحت كلمات لازقة في عبد الباسط وخالد الجليل وغيرهم.

[Release and downloads](https://github.com/K3bOra/UltraQuran/releases/tag/v1.1.0)<br>
[تفاصيل الإصدار والتحميل](https://github.com/K3bOra/UltraQuran/releases/tag/v1.1.0)

## V1.0.0
### الإصدار الأول V1.0.0

- The first official release of Ultra Quran on GitHub: one install command for OpenATV, OpenBH, OpenPLi and DreamOS that also installs Pillow and ffmpeg and restarts Enigma2, plus verified online updates from the red button.<br>أول إصدار رسمي للترا قرآن على جيت هب: أمر تثبيت واحد لـ OpenATV وOpenBH وOpenPLi والدريم، بيسطّب Pillow وffmpeg ويعيد تشغيل الواجهة لوحده، وتحديث أونلاين من الزرار الأحمر بحزم متأكد منها.
- A new online update window (red button) in the style of Ultra Audio: the full release notes, a download bar, and green Update / red Back keys.<br>نافذة تحديث جديدة (الزرار الأحمر) بنفس تصميم الترا أوديو: ملاحظات الإصدار كاملة، وشريط تحميل، والأخضر «تحديث» والأحمر «رجوع».
- New photos for six sheikhs, including Al-Husary, Mohamed Refaat, Al-Tablawi and Al-Banna.<br>صور جديدة لـ6 مشايخ، منهم الحصري ومحمد رفعت والطبلاوي ومحمود علي البنا.
- Ayah of the day: short ayat on one large line, longer ones on two balanced lines, always complete.<br>آية اليوم: الآية القصيرة في سطر واحد بخط كبير، والأطول على سطرين متوازنين، وكلها بتظهر كاملة.
- Mohamed Refaat now has 8 folders, and the legends (Abdul Basit, Al-Minshawi, Al-Husary, Mustafa Ismail, Al-Banna, Al-Tablawi, Naeena) gained thousands of rare recordings and live concerts.<br>الشيخ محمد رفعت بقى عنده 8 فولدرات، وأساطير التلاوة (عبد الباسط والمنشاوي والحصري ومصطفى إسماعيل والبنا والطبلاوي ونعينع) اتزود لهم آلاف التسجيلات النادرة والحفلات.
- 51 new QuranicAudio folders, every link re-checked, and complete biographies for 86 sheikhs.<br>51 فولدر جديد من QuranicAudio، وكل الروابط اتراجعت، وسِيَر كاملة لـ86 شيخ.
- Video player bar: the bars beside the poster now end level with the poster at the screen edge.<br>شريط مشغّل الفيديو: البارات اللي جنب البوستر بقت آخرها على نفس مستوى البوستر عند حافة الشاشة.

[Release and downloads](https://github.com/K3bOra/UltraQuran/releases/tag/v1.0.0)<br>
[تفاصيل الإصدار والتحميل](https://github.com/K3bOra/UltraQuran/releases/tag/v1.0.0)
