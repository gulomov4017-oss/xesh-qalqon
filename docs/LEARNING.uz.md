# XeshQalqon: o'quv konspekti

Har bosqichning asosiy tushunchalari, oddiy tilda. Raqamlarning hammasi
haqiqiy o'lchovlardan olingan (`make bench`, `make bench-web`,
`npm run e2e:bench`, `make check`).

---

## 1-bosqich: C++ yadrosi

### 1. SHA-256: faylning barmoq izi

SHA-256 har qanday faylni (1 bayt bo'ladimi yoki 10 GB) **32 baytli** "barmoq
izi"ga aylantiradi. Uning uchta xossasi bor:

- bir xil fayl doim bir xil izni beradi;
- faylda **1 bit** o'zgarsa, iz butunlay boshqacha bo'lib qoladi;
- izdan faylni qayta tiklab bo'lmaydi.

**Oqimli hisoblash (streaming).** Faylni 4 MiB'lik bo'laklarda `update()` ga
beramiz. *Analogiya:* uzun kitobni bir o'tirishda emas, bob-bob o'qish. Kitob
butunligicha stolda turishi shart emas. Brauzerdagi Web Crypto bunday
qila olmaydi: u butun faylni bitta bufer sifatida talab qiladi. 8 GB'lik fayl
uchun bu 8 GB xotira degani. Shuning uchun SHA-256'ni o'zimiz yozdik.

**To'ldirish (padding).** Oxirgi blokka `0x80` bayti, keyin nollar, oxirida
esa xabar uzunligi **bitlarda** yoziladi. 55 bayt bitta blokka sig'adi, 56
bayt esa yana bitta blok talab qiladi. Testlar aynan shu chegaralarni
tekshiradi.

**Uzunlik hisoblagichi 64 bitli.** XeshJadval'dagi saboq qaytdi: wasm32'da
`size_t` 32 bitli. Hisoblagich 32 bitli bo'lsa, 4 GB'dan katta har bir fayl
**jimgina noto'g'ri** xesh olardi. Kodda bunga qarshi `static_assert`
qo'yilgan, mutant testi esa uning ishlashini isbotlaydi.

### 2. Xesh funksiyasiz chelak indeksi

XeshJadval'da ismlar tasodifiy emas edi, shuning uchun `h*31 + c` kerak bo'ldi.
SHA-256 chiqishi esa **allaqachon tasodifiy**: har bir bit adolatli tanga
tashlashga o'xshaydi. Shuning uchun:

```
chelak = (digestning birinchi 8 bayti, uint64) % m
```

O'lchov natijasi (1.2M kalit, α = 1.0): bo'sh chelaklar **36.8%**. Ideal
tasodifiy xesh uchun nazariya ham e⁻¹ = **36.8%** beradi. O'rtacha qidiruv
**1.50** ta taqqoslash (nazariya: 1 + α/2 = 1.5).

XeshJadval'dagi 992 va 997 tajribasi digest'lar uchun **farq bermadi**:
992, 997, 1000 va 1024 hammasi ~37% bo'sh chelak berdi. Tub son "sug'urta"
edi; tasodifiy kalitlarga u kerak emas.

### 3. HashDoS

*Analogiya:* do'konda 100 ta kassa bor, lekin kimdir hamma xaridorlarni
bitta kassaga yo'naltirib qo'yadi.

`h*31 + c` oldindan hisoblanadi: `"Aa"` = 65·31 + 97 = **2112** = 66·31 + 66 =
`"BB"`. Hujumchi minglab to'qnashuvchi kalit yasab, hammasini bitta zanjirga
tushiradi. Natijada O(1) amal O(n) ga aylanadi.

Bizda esa hujumchi o'zi xohlagan SHA-256 izini "buyurtma qila" olmaydi.
Bundan tashqari, foydalanuvchi fayllari jadvalga **qo'shilmaydi**, faqat
qidiriladi (ADR 0002).

### 4. Indeksli pool va "Rule of Zero"

*Analogiya:* har bir mehmonga alohida uy qurish (`new Node`) o'rniga bitta
mehmonxona quramiz va har kimga xona raqamini beramiz. Ko'rsatkich bu uyning
manzili, indeks esa xona raqami.

- 1.2M yozuv uchun **4 ta** xotira ajratish (1.2M emas), jami **52.8 MB**.
- XeshJadval'da xom ko'rsatkichlar bo'lgani uchun nusxalashni taqiqlashga
  to'g'ri kelgan edi (Rule of Three). Bu yerda hamma narsa `std::vector`
  ichida, shuning uchun destruktor yozish shart emas va double free bo'lishi
  mumkin emas. Bu **Rule of Zero**.

### 5. Rehash va xotira saboqi

α > 1.0 bo'lganda chelaklar soni ~2 baravar oshadi (keyingi tub songacha).
1.2M yozuv uchun bu 17 ta rehash, ular yuklashga atigi ~10 ms qo'shadi.

**Kutilmagan topilma:** "o'suvchi" rejim avval **90.5 MB** xotira olgan edi.
Sababi rehash emas, `std::vector::push_back` edi: u joy yetmaganda sig'imni
2 baravar oshiradi, shuning uchun 1.2M yozuv uchun 2.1M joy ajratilgan.
Yozuvlar soni fayl sarlavhasida oldindan ma'lum bo'lgani uchun joyni bir
marta ajratdik. Natija: **54.6 MB**. Saboq: taxmin qilmasdan o'lchash kerak.

### 6. Ishonchsiz fayl formati

*Analogiyalar:* "magic" baytlari pasport muqovasidagi gerbga o'xshaydi,
butunlik xeshi esa konvertdagi muhrga.

Loader quyidagi tartibda ishlaydi:

1. **Hajmlarni xotira ajratishdan OLDIN tekshiradi.** Sarlavha "4 milliard
   yozuv" deb yolg'on gapirsa, 137 GB ajratishga urinmaymiz.
2. **Muhrni tekshiradi** (SHA-256). U yarim yuklangan faylni ham, qasddan
   o'zgartirilgan faylni ham ushlaydi.
3. **Oila nomlarini tekshiradi.** `textContent` HTML injeksiyani to'xtatadi,
   lekin matnni aldashni (spoofing) to'xtatmaydi. Masalan, U+202E belgisi
   (o'ngdan chapga yozish) `exe.txt` ni `txt.exe` qilib ko'rsatishi mumkin.
   Shuning uchun bunday ko'rinmas yoki yo'nalishni o'zgartiruvchi belgilar
   rad etiladi.

### 7. Testlar o'zini qanday isbotlaydi

- **Mustaqil manbalar.** NIST vektorlari va SHA-256 konstantalari Python'da
  aniq arifmetika bilan qayta hisoblandi. 215 ta tasodifiy fayl
  `sha256sum` bilan solishtirildi. Hash table esa binary search bilan
  tekshirildi.
- **Sanitizer'lar.** ASan xotiradan tashqariga chiqishni, UBSan aniqlanmagan
  xatti-harakatni ushlaydi.
- **Fuzz-ish.** 20 000 ta tasodifiy buzilgan fayl: loader crash bermasligi
  shart.
- **Mutation testing.** Kodga ataylab 9 ta xato kiritildi va testlar
  **9 tasini ham** ushladi. "Testlar o'tdi" degan gap faqat testlar xatoni
  ushlay olsagina ma'noga ega.

### 8. Sirlar va git tarixi

Git'ga bir marta commit qilingan kalit keyin o'chirilsa ham tarixda qoladi.
Shuning uchun CI butun tarixni tekshiradi va topilgan qiymatni **logga
chiqarmaydi**. Kalit faqat muhit o'zgaruvchisidan (`ABUSE_CH_AUTH_KEY`)
o'qiladi, `.env` fayllari esa `.gitignore` da.

### Himoya savollari (1-bosqich)

1. **Nega SHA-256'ni kutubxonadan olmadingiz?**
   Web Crypto oqimli ishlay olmaydi, ko'p GB'lik fayl esa xotiraga sig'maydi.
   Bundan tashqari, loyiha talabi shu edi: mantiq bizning C++ kodimizda
   bo'lishi kerak. To'g'riligi NIST vektorlari va `sha256sum` bilan isbotlangan.
2. **Nega bu yerda xesh funksiya kerak emas?**
   SHA-256 chiqishi bir tekis taqsimlangan. O'lchovda bo'sh chelaklar 36.8%
   chiqdi, bu e⁻¹ bilan aynan bir xil.
3. **HashDoS nima va sizda xavfi bormi?**
   Hujumchi kalitlarni bitta chelakka yig'adi. Bizda hujumchi SHA-256 izini
   tanlay olmaydi, foydalanuvchi fayllari jadvalga qo'shilmaydi va eng uzun
   zanjir ochiq ko'rsatiladi.
4. **Nega ko'rsatkich o'rniga indeks?**
   4 ta xotira ajratish 1.2M o'rniga, kam xotira, rehash'da faqat bog'lanishlar
   o'zgaradi, Rule of Zero ishlaydi.
5. **Sarlavha yolg'on gapirsa nima bo'ladi?**
   Hajm fayl uzunligi bilan xotira ajratishdan oldin solishtiriladi, keyin
   muhr tekshiriladi. Xatoda baza umuman yuklanmaydi.
6. **Testlaringiz ishlashini qanday bilasiz?**
   9 ta mutant kiritildi va 9 tasi ham ushlandi. Natijalar mustaqil manbalar
   bilan solishtirildi.
7. **Nega binary search emas?**
   Bazada ham saralangan massiv bor. Lekin o'lchovda binary search 450 ns,
   hash table esa 90 ns ko'rsatdi. Binary search testlarda hakam vazifasini
   bajaradi.

---

## 2-bosqich: WebAssembly va Worker

### 1. WebAssembly: C++ kodi brauzerda

Brauzer C++ kodini to'g'ridan-to'g'ri bajara olmaydi. **Emscripten** uni
**WebAssembly** (WASM) ga kompilyatsiya qiladi. WASM brauzer
ishonchli va tez bajaradigan ixcham "mashina tili".
*Analogiya:* o'zbekcha yozilgan retseptni har qanday oshxona tushunadigan
xalqaro belgilarga o'girish. Retsept esa o'sha-o'sha qoladi.

Muhimi: brauzerda **1-bosqichda testlangan aynan o'sha C++ kod** ishlaydi.
Uning ustidan alohida JavaScript nusxasi yozilmagan.

| | Native | WASM (Node) | WASM (Chrome) |
|---|---:|---:|---:|
| SHA-256 | 300 MB/s | 142 MB/s | 113–120 MB/s |
| 1.2M bazani yuklash | 216 ms | 548 ms (birinchi marta) | — |
| Qidiruv | 90 ns | 188 ns | — |

WASM native'dan taxminan 2 barobar sekin, lekin barcha maqsadlar bajarildi:
yuklash 2 s'dan, qidiruv 1 µs'dan past.

**Embind** — C++ klasslarini JavaScript'ga ko'rsatadigan "ko'prik". Biz uni
`core/bindings/` papkasida alohida saqlaymiz. Yadroning o'zi toza C++
bo'lib qoladi.

### 2. Chiziqli xotira va "deraza" (memory view)

WASM'ning butun xotirasi bitta uzun bayt massivi. JavaScript C++'ga
ko'rsatkich bera olmaydi. Buning o'rniga C++ xotirasining bir qismiga
**deraza** ochadi (`Uint8Array` view). JS faylning bo'lagini shu derazadan
ichkariga qo'yadi, keyin C++'ga "shuncha bayt qo'ydim" deydi.
*Analogiya:* omborxonaga kira olmaysiz, lekin javon qarshisidagi derazadan
quti uzata olasiz.

**Tuzoq:** ombor kengaysa (memory growth), eski derazalar **yopilib qoladi**
(detached). Shuning uchun o'rama kod har bo'lakdan oldin yangi deraza
so'raydi va eskisini saqlab qo'ymaydi. Unit test ikki bo'lak orasida
xotirani ataylab kengaytirib, buni tekshiradi.

### 3. Web Worker: alohida "oshpaz"

*Analogiya:* restoranda ofitsiant (sahifa) va oshpaz (worker) bor. Ofitsiant
o'zi ovqat pishirishga ketib qolsa, zalda hech kim buyurtma olmaydi. 4 GB'lik
faylni xeshlash og'ir "pishiriq", shuning uchun u **worker** ichida
bajariladi. Sahifa esa bu vaqtda ham tugmalarga javob beradi, jumladan
"Bekor qilish" tugmasiga.

Ular o'zaro **xabarlar** bilan gaplashadi (`postMessage`), ya'ni buyurtma
qog'ozlari orqali. Worker har bir qog'ozni tekshiradi (`parseRequest`): turi
noma'lum, ID manfiy yoki hash 128 belgidan uzun bo'lsa, `bad-request`
qaytaradi va qulamaydi.

### 4. Bo'laklab o'qish va oldindan o'qish

Fayl 4 MiB'lik bo'laklarda o'qiladi. Brauzer **keyingi** bo'lakni o'qiyotgan
paytda C++ joriy bo'lakni xeshlaydi (read-ahead).
*Analogiya:* kitobning keyingi sahifasini o'girayotib, hozirgisini o'qib
tugatish. Shu sababli xotirada bir vaqtda 2 ta bo'lakdan ko'p bo'lmaydi
(8 MiB), fayl 100 GB bo'lsa ham.

Nega aynan 4 MiB? Brauzerda o'lchadik: 64 KiB'da 98 MB/s, 4 MiB'da
120 MB/s, 16 MiB'da 121 MB/s. 4 MiB "plato"ning boshida turibdi: tezlik
deyarli maksimal, xotira esa 16 MiB'dagiga qaraganda 4 barobar kam
(ADR 0005).

### 5. Event loop: "bekor qilish" nega yetib kelmadi

Testda haqiqiy xato topildi. Xotiradagi faylni o'qish "**shoshilinch
navbat**" (microtask) orqali tugaydi. "Bekor qil" xabari esa **oddiy
navbat**da (task) turadi.
*Analogiya:* kassir faqat "shoshilinch" belgili mijozlarga xizmat qilib tursa,
oddiy navbatdagi odam hech qachon kassaga yetib kelmaydi.

Yechim: har ~10 ms'da `MessageChannel` orqali oddiy navbatga ataylab yo'l
beramiz. Bu bo'laklar orasida ham, fayllar orasida ham bo'ladi, chunki
papkada minglab mayda fayl bo'lishi mumkin. `setTimeout(0)` ishlatmadik,
chunki u kamida 4 ms kutadi. Tekshirish: bu yo'l berish o'chirilsa, ikkala
test ham yiqiladi (biri katta fayl uchun, biri 3000 ta mayda fayl uchun).
Bu o'ziga xos mutant.

### 6. JIT: "sovuq" va "iliq" kod

V8 WASM kodini avval tez kompilyatsiya qiladi, lekin bu kod sekinroq
ishlaydi (Liftoff). Ko'p ishlatiladigan funksiyalarni esa keyinroq
optimallashtiradi (TurboFan).
*Analogiya:* yangi ishchi birinchi kuni sekin ishlaydi, bir necha soatdan
keyin qo'li kelishib qoladi.

Benchmark avvaliga "oldindan o'lchamlangan jadval sekinroq" degan natija
berdi (637 va 477 ms). Tartibni almashtirsak, natija ham almashdi: aslida
**qaysi birinchi ishga tushgan bo'lsa**, o'sha sekin edi. Saboq: o'lchovda
tartib va "qizdirish" (warm-up) muhim. Har bir natijani shubha bilan tekshirish
kerak.

### 7. CSP va `eval`

CSP sahifaga qaysi kodni bajarishga ruxsat borligini aytadi: faqat o'z
saytimizdan kelgan skriptlar, `eval` esa yo'q.
*Analogiya:* qo'riqchidagi ro'yxat: "faqat o'z xodimlarimiz kiradi". `eval`
esa ko'chadan kelgan yozuvni xodim sifatida ichkariga kiritish degani.

Emscripten'ning embind qismi odatda `new Function` ishlatadi, bu esa
`eval`ning o'zi. Biz uni `-sDYNAMIC_EXECUTION=0` bilan o'chirdik va test
qo'ydik: generatsiya qilingan kodda `eval`/`new Function` paydo bo'lsa, test
yiqiladi. ESLint ham `innerHTML`, `eval` va `Function` ishlatishni taqiqlaydi.

E'tibor bering: GitHub Pages'dagi worker sahifadagi `<meta>` CSP'ni **meros
qilib olmaydi**. Bu masala 6-bosqichdagi tahdid modeliga yozildi.

### 8. Halol xatolar

- Baza yuklanmagan bo'lsa, natija "Not in known-malware list" **emas**,
  balki "Error (no-database)". Hech narsa bilan solishtirilmagan faylni "topilmadi"
  deyish yolg'on bo'lardi.
- Fayl o'qish paytida o'zgarsa yoki brauzer uni o'qiy olmasa, natija
  "Error (read-failed)" bo'ladi. Noto'g'ri xesh hech qachon chiqmaydi.
- Haqiqiy topilma: Chrome xotiradagi Blob'larni cheklangan omborda saqlaydi.
  Benchmark har safar yangi 256 MiB Blob yaratgani uchun ~2 GiB'dan keyin
  `NotReadableError` paydo bo'ldi. Bizning kod buni to'g'ri ko'rsatdi.
  Diskdan tanlangan fayllar bu omborni egallamaydi.

### Himoya savollari (2-bosqich)

8. **Nega JavaScript emas, WebAssembly?**
   Loyiha talabi bo'yicha mantiq bizning C++ kodimizda bo'lishi kerak. Natijada
   1-bosqichda sanitizer'lar, mutantlar va NIST vektorlari bilan sinalgan
   kod brauzerda o'zgarmasdan ishlaydi. Tezlik ham yetarli: 113–120 MB/s.
9. **Nega Web Worker?**
   Uzoq hisoblash asosiy oqimni bloklaydi va sahifa "qotib" qoladi. Worker'da
   sahifa javob berishda davom etadi va bekor qilish ishlaydi.
10. **Nega `.wasm` alohida fayl, `SINGLE_FILE` emas?**
    Base64 33% kattaroq, yuklanayotganda kompilyatsiya qilib bo'lmaydi, CSP
    uchun `data:` URL'ga ruxsat kerak bo'ladi. Alohida fayl esa keshlanadi va
    `'self'` qoidasiga mos keladi.
11. **4 GB'dan katta fayl xeshi to'g'ri ekanini qanday isbotladingiz?**
    4 294 967 299 nol baytni WASM orqali o'tkazdik. Natija `sha256sum` va
    Python bilan bir xil chiqdi, hisoblagich esa aynan 2³² + 3 ni ko'rsatdi.
12. **Nega 4 MiB bo'lak?**
    Brauzerda o'lchandi: tezlik platoda (120 MB/s), xotira 8 MiB'dan oshmaydi,
    progress silliq, bekor qilish ~35 ms ichida ishlaydi.
13. **Bekor qilish qanday ishlaydi va unda qanday xato topildi?**
    Bayroq har bo'lakdan keyin tekshiriladi. Microtask'lar event loop'ni band
    qilib qo'ygani uchun "cancel" xabari yetib kelmay qolardi. Endi har 10 ms'da
    task navbatiga yo'l beriladi va buni test isbotlaydi.
14. **Baza yuklanmagan bo'lsa nima ko'rsatiladi va nega?**
    "Error (no-database)" ko'rsatiladi, lekin xesh baribir chiqadi. Halollik
    qoidasi: solishtirmasdan turib "topilmadi" deyish mumkin emas.
15. **WASM kodi CSP'ni buzmasligini qanday bilasiz?**
    Build `DYNAMIC_EXECUTION=0` bilan qilinadi, glue'da `eval` yo'qligini unit
    test tekshiradi. E2e testi esa haqiqiy Chrome'da CSP buzilishlari 0 ta
    ekanini tasdiqlaydi.
