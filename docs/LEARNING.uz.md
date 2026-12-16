# XeshQalqon: o'quv konspekti

Har bosqichning asosiy tushunchalari, oddiy tilda. Raqamlarning hammasi
haqiqiy o'lchovlardan olingan (`make bench`, `make bench-web`,
`npm run e2e:bench`, `make check`, `docs/performance.md`).

Har bosqich oxirida himoya savollari bor (jami 57 ta). Vaqt kam bo'lsa,
eng oxiridagi "eng ehtimolli 15 savol" jadvalidan boshlang.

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

---

## 3-bosqich: Baza quvuri (DB pipeline)

### 1. Quvur: zavod konveyeri

Baza bitta buyruq bilan emas, konveyerdagi kabi bosqichma-bosqich yasaladi:
manba → o'qish (parse) → takrorlarni birlashtirish → o'lcham byudjeti →
yozish → qayta o'qib tekshirish → darvoza (gate) → nashr. Har bosqich faqat
bitta ishni qiladi va oldingisining natijasiga ishonmaydi. Kod:
`tools/db/xqdb/`, faqat Python standart kutubxonasi.

### 2. Litsenziya: kutubxona kitobi

Kutubxona kitobini o'qish mumkin, lekin nusxa ko'paytirib tarqatish mumkin
emas. abuse.ch shartlari ham shunday: notijorat foydalanish bepul, lekin
ulardan olingan ma'lumotdan yasalgan narsani (derivative work) **roziliksiz
nashr qilib bo'lmaydi** (§7.3). Shuning uchun:

- quvur haqiqiy bazani har kuni yasaydi va tekshiradi, lekin nashr qilmaydi;
- nashr faqat `XQ_PUBLISH_REAL_DB = true` bo'lganda ishlaydi. Bu o'zgaruvchi
  "eshik qulfi": uni rozilik xati kelgandan keyingina ochasiz;
- sayt hozircha **namuna bazani** ko'rsatadi va "SAMPLE" deb aniq yozadi.

Boshqa manbalar ham tekshirildi. YARAify CC0, lekin ommaviy eksporti yo'q.
Feodo/SSLBL'da fayl xeshlari yo'q. SOREL qayta tarqatishni taqiqlaydi.
EMBER2024 esa Apache-2.0, lekin 2024-yil dekabrda to'xtagan "surat".

### 3. Maxfiy kalit: uy kaliti

Auth-Key uy kalitiga o'xshaydi: uni hech kimga ko'rsatmaysiz, devorga ham
osib qo'ymaysiz. Kalit faqat `ABUSE_CH_AUTH_KEY` muhit o'zgaruvchisidan
o'qiladi va faqat bitta URL ichiga qo'yiladi. U hech qachon chop etilmaydi,
keshga yozilmaydi va xato xabariga tushmaydi.

Test qiziq xatoni topdi. Yuklab olish xatosida Python'ning `HTTPError`
obyekti URL'ni (demak kalitni ham) eslab qoladi. Obyekt yopilmasa, Python
keyinroq `ResourceWarning` chiqaradi va o'sha URL ekranga tushadi. Bu
kiyimni kimyoviy tozalashga berib, cho'ntakda kalitni unutib qoldirishga
o'xshaydi. Endi xato obyekti darhol yopiladi, xabar esa `except` blokidan
tashqarida yangidan yaratiladi (traceback'da eski xato qolmaydi). Testlar
stdout, stderr, traceback va kesh fayllarida kalit yo'qligini tekshiradi.
Ataylab "sizdiruvchi" kod qo'yib ko'rilganda testlar yiqildi.

### 4. Tezlik chegarasi va kesh: quduqdan kuniga bir chelak

abuse.ch so'raydi: "recent" ro'yxatni 5 daqiqada bir martadan, to'liq
dumpni soatiga bir martadan ko'p olmang. Bizning quvur yanada qattiqroq:
kuniga bir marta. Bundan tez-tez so'ralsa, keshdagi nusxa ishlatiladi (u
SHA-256 bilan tekshiriladi). Provayder qo'ygan minimumdan pastga hatto
`--max-age-hours 0` bilan ham tushib bo'lmaydi.

### 5. O'lcham byudjeti: chamadonga sig'dirish

SHA-256 xeshlar tasodifiy baytlarga o'xshaydi, shuning uchun gzip ularni
deyarli siqmaydi (14,98 MB → 14,54 MB). Shu sabab byudjet xom hajmga
qo'llanadi: 15 MB ≈ 416 000 ta yozuv. Hammasi sig'masa, chamadonga eng yangi
kiyimlarni solgandek, **eng oxirgi N kunni** olamiz. N ikkilik qidiruv
(binary search) bilan topiladi: N oshgani sari hajm kamaymaydi. Hisobot
variantlarni ham ko'rsatadi: 7, 30, 90, 180, 365, 730 kun.

### 6. Darvoza (gate): ikki xil kassir

Bank pulni ikki kassirga alohida sanatadi. Baza ham nashrdan oldin ikki
mustaqil dasturdan o'tadi: Python o'quvchisi va C++ yuklovchi (`xqdbcheck`,
sanitizer bilan; brauzerda ishlaydigan kodning o'zi). Ikkalasi ham faylni
qabul qilishi va manifest bilan kelishishi kerak. Qo'shimcha shartlar: baza
bo'sh emas, namuna emas, oldingisining kamida 50 % hajmida (yarmiga tushib
qolsa, upstream eksporti buzilgan bo'lishi mumkin). Biror qadam yiqilsa,
hech narsa nashr qilinmaydi va eski baza joyida qoladi.

**Differensial test:** 159 ta fayl (to'g'ri fayllar, bit almashtirishlar,
qayta muhrlangan buzilishlar, yolg'on sanoqlar, kesilgan fayllar) ikkala
dasturga beriladi. Ikkalasi bir xil hukm chiqarishi shart: bir xil xato kodi
yoki "ok". 11 xil xato kodi qamrab olindi.

### 7. Oltin fayl: metr etaloni

Parijda "metr" etaloni saqlanadi va hamma o'lchagichlar u bilan
solishtiriladi. `testdata/db-v1-golden.json` ham shunday etalon: kirill,
xitoy, emoji va `<img …>` ko'rinishidagi oila nomlari, 64 baytlik nom, "noma'lum"
qiymatlar. Python va TypeScript yozuvchilari undan **bayt-baytigacha bir xil**
fayl chiqarishi kerak, C++ yuklovchi esa har qiymatni qaytarib o'qishi kerak.
Uch til, bitta haqiqat.

### 8. Manifest: yuk xati

Do'konga tovar kelganda yuk xati (nakladnoy) bilan solishtiriladi: soni,
og'irligi, muhri. `manifest.json` ham shunday. Brauzer avval manifestni
o'qiydi va har maydonini tekshiradi (fayl nomida `/` va `..` bo'lmasin,
URL faqat `https:` bo'lsin, sonlar JavaScript aniq ifodalay oladigan
chegarada bo'lsin). Keyin `.bin` faylni faqat o'z saytidan oladi: cookie'siz,
yo'naltirishsiz (redirect), e'lon qilingan hajmdan ortiq o'qimasdan. Fayl
sarlavhasi manifestga mos kelishi kerak, yuklovchi esa butun faylning
muhrini tekshiradi. Mos kelmasa, eski baza joyida qoladi va sababi
ko'rsatiladi. Manifest qoidalari uchun test holatlari Python va TypeScript
o'rtasida umumiy fayldan olinadi: `testdata/manifest-v1-cases.json`.

### 9. Namuna baza: o't o'chirish mashqi

Haqiqiy yong'insiz mashq qilinadi. Namuna bazada EICAR test faylining
xeshi bor (faylning o'zi repoda yo'q), 16 ta "sintetik test fayli" bor
(`XeshQalqon synthetic test file #1` qatori va hokazo, istalgan odam
yaratishi mumkin) va 20 000 ta to'ldiruvchi xesh. Baza har safar bir xil
baytlardan iborat chiqadi, ya'ni deterministik (SHA-256 testda qotirilgan).
E2e testi uni saytda avtomatik yuklaydi va sintetik faylni "Known malicious"
deb topadi.

### 10. Release va qotirilgan xesh: ombordagi quti va daftardagi barmoq izi

11 MB'lik baza git tarixiga kiritilmaydi, u GitHub Release'da turadi.
Release ombor javoniga o'xshaydi: kaliti bor odam qutini olib, o'rniga
boshqasini xuddi shu nom bilan qo'yib ketishi mumkin. Shuning uchun nomga
(URL'ga) ishonmaymiz. Har bir faylning hajmi va "barmoq izi" (SHA-256)
repodagi `deploy/db-release.json` fayliga yozib qo'yilgan. Bunga
**pin qilish** (qotirib qo'yish) deyiladi. Bu daftar faqat commit orqali
o'zgaradi, har bir commit esa tarixda ko'rinib turadi.

Deploy har bir faylni yuklab oladi va barmoq izini daftardagisi bilan
solishtiradi. Bitta bayt farq qilsa, fayl yetishmasa yoki 404 kelsa, deploy
to'xtaydi va hech narsa yozmaydi. Fayllar avval vaqtinchalik papkaga
tushadi va hammasi mos kelgandagina joyiga ko'chiriladi. Keyin baza yana
darvozadan o'tadi. Sayt yig'ilgandan keyin `web/dist/db` ham daftar bilan
yana bir bor solishtiriladi.

### Himoya savollari (3-bosqich)

16. **Nega MalwareBazaar bazasi hozir saytda yo'q?**
    Shartlarning §7.3 bandi hosila ishni roziliksiz nashr qilishni
    taqiqlaydi. Quvur tayyor va har kuni tekshiriladi, nashr esa bitta
    o'zgaruvchi bilan rozilik kelgandan keyin yoqiladi.
17. **Kalit sizib chiqmasligini qanday isbotlaysiz?**
    Kalit faqat muhit o'zgaruvchisidan o'qiladi. Xatolar yangidan yaratiladi,
    `HTTPError` darhol yopiladi, CLI traceback chiqarmaydi. Testlar soxta
    kalit bilan barcha chiqishlarni tekshiradi, ataylab qo'yilgan
    "sizdiruvchi" mutant esa ushlandi.
18. **Nega byudjet gzip emas, xom hajmga qo'llanadi?**
    Xeshlar siqilmaydi (3 % atrofida), Pages esa `.bin` faylni siqmasdan
    yuborishi mumkin. Foydalanuvchi eng yomon holatda xom hajmni yuklaydi.
19. **Upstream format o'zgarsa nima bo'ladi?**
    Ustunlar nomi bo'yicha topiladi. `sha256_hash` sarlavhasi yo'q bo'lsa
    yoki qatorlarning 1 % dan ko'pi buzuq bo'lsa, quvur to'xtaydi. Buzuq
    baza nashr qilinmaydi, eski baza qoladi.
20. **Python o'quvchisi C++ yuklovchi bilan bir xil ishlashini qanday
    bilasiz?** Differensial test: 159 fayl, ikkalasining hukmi taqqoslanadi.
    Ikkalasi ham bir xil tartibda tekshiradi, shuning uchun xato kodlari ham
    mos tushadi.
21. **Brauzer yolg'on manifestdan qanday himoyalanadi?**
    Har maydon tekshiriladi, fayl faqat o'sha saytdan olinadi va e'lon
    qilingan hajmdan ortiq o'qilmaydi. Sarlavha manifestga solishtiriladi,
    butun fayl muhri esa C++ yuklovchida tekshiriladi.
22. **15 MB baza brauzerda qancha vaqtda yuklanadi?**
    415 567 yozuvli fayl WASM'da sovuq holda 177 ms, iliq holda ~140 ms'da
    yuklanadi. Qidiruv: topilganda 154 ns, topilmaganda 98 ns.
23. **Kimdir Release'dagi faylni almashtirib qo'ysa nima bo'ladi?**
    Deploy faylni yuklab oladi va SHA-256'ni `deploy/db-release.json` bilan
    solishtiradi. Mos kelmasa, deploy to'xtaydi. Bazani o'zgartirishning
    yagona yo'li pin faylini o'zgartiradigan commit, u esa tarixda
    ko'rinadi.
24. **Nega bazani repoga commit qilmadingiz?**
    To'plam statik, hajmi 11 MB. Har safar qayta yig'ilganda git tarixi
    yana 11 MB ga o'sardi, tarixdan esa fayl o'chmaydi. Release va pin
    repoda faqat kichik JSON faylni saqlaydi. Bazani almashtirishdan himoya
    ikkala holatda bir xil: baza faqat commit orqali o'zgaradi.

---

## 4-bosqich: Interfeys (Skaner va Xesh qidirish)

### 1. Dizayn qarori va ADR: qaror daftari

Ikkita maket (A "Asbob" va B "Qalqon") ko'rsatildi, A tanlandi va B'dan
ikki narsa olindi: zararli qatorni ochganda oddiy tilda tushuntirish va bo'sh
tashlash maydonidagi bir qatorli yo'riqnoma. Bu `docs/adr/0009` da yozilgan.
ADR qaror daftariga o'xshaydi: bir yildan keyin "nega jadval, nega kartalar
emas?" deb so'rashsa, javob o'sha yerda turadi.

### 2. Uchta natija: termometr "sog'lom" demaydi

Termometr faqat haroratni ko'rsatadi, "siz sog'lomsiz" demaydi. Bizning
natijalar ham shunday: "Maʼlum zararli", "Zararlilar roʻyxatida yoʻq",
"Tekshirib boʻlmadi". "Xato" so'zi olib tashlandi: u fayl haqida hukmga
o'xshab qolardi, aslida esa fayl bilan nima bo'lgani (o'qib bo'lmadi, bekor
qilindi, baza yo'q) aytiladi. Holat nomlari rasmiy belgilar bilan yozilgan:
ʻ (U+02BB) va ʼ (U+02BC). Unit test o'zbekcha matnda oddiy `'` belgisini
topsa, yiqiladi.

### 3. Ishonchsiz matn: konvertdagi xat

Fayl nomi va oila nomi begona odam yozgan matn. Uni pochta konvertidagi
xatdek o'qiymiz: ichida "eshikni och" deb yozilgan bo'lsa ham, xat faqat
o'qiladi, buyruq bajarilmaydi. Kodda buning yagona yo'li `el()` yordamchisi:
matn har doim `Text` tuguniga aylanadi (`innerHTML` ishlatilmaydi), `on…`
va `style` atributlari rad etiladi, havolalar faqat `https:`, `#`, `./`, `db/`,
`blob:` bo'lishi mumkin. E2E test `<img src=x onerror=alert(1)>.txt` nomli
fayl va `<b onmouseover=…>` oilali baza bilan buni tekshiradi: hech qanday
element paydo bo'lmaydi, dialog ochilmaydi.

Oila nomi uzun bo'lsa, u nuqtadan keyin bo'linadi (`XeshQalqon.` |
`SyntheticTest`). Buning uchun matnga `<wbr>` elementlari qo'shiladi.
Ular ham `createElement` bilan yasaladi, HTML sifatida o'qilmaydi.

### 4. CSP va uslublar: eshikdan chiqishdan oldin kiyinish

CSP sahifa ichidagi `<style>` va `style="…"` ni taqiqlaydi. Shuning uchun:

- CSS alohida fayl (`app.css`) va `index.html` da `<link>` orqali ulanadi.
  JS'dan import qilinsa, Vite dev rejimida `<style>` qo'shardi va CSP uni
  to'sardi.
- Mavzu (qorong'i/yorug') `localStorage` da saqlanadi. Uni sahifa
  chizilishidan **oldin** qo'llash kerak, aks holda sahifa bir lahza
  boshqa rangda "yaltirab" ketadi. Buni ko'chaga chiqqandan keyin emas,
  eshikdan chiqishdan oldin kiyinishga o'xshatish mumkin. Bu ishni
  `prefs-init.js` qiladi: oddiy (modul emas) skript, `<head>` da, 681 bayt.
  Inline skript CSP'da taqiqlangan, shuning uchun u alohida fayl.
- Cookie yo'q, analitika yo'q: tanlov faqat shu qurilmada qoladi.

### 5. Xesh marshrutlar: kitobdagi xatcho'p

`#/` va `#/lookup` manzillari kitobdagi xatcho'pga o'xshaydi: boshqa
sahifaga o'tganda kitob yopilmaydi. Sahifa qayta yuklanmaydi, shuning uchun
WASM dvigatel, 11 MB baza va skaner natijalari xotirada qoladi. GitHub Pages
uchun qo'shimcha sozlash kerak emas. Sahifa almashganda fokus sarlavhaga
(`h1`) o'tadi: ekran o'quvchi (screen reader) foydalanuvchisi yangi sahifa
ochilganini eshitadi.

### 6. Holat (state) DOM'dan tashqarida: ombor daftari

Qaysi fayl qanday natija bergani `ScanSession` da turadi (DOM'siz klass).
Bu ombor daftariga o'xshaydi: vitrinani (sahifani) istalgan payt qayta
terish mumkin, daftar o'zgarmaydi. Shuning uchun til almashganda butun
interfeys qayta chiziladi, natijalar esa yo'qolmaydi. `ScanSession`
soxta skaner bilan unit testlarda tekshiriladi: natija, bekor qilish,
ishchi yiqilishi, tozalash.

Progress xabarlari sekundiga ko'p marta keladi. Har biri uchun jadvalni
qayta chizish o'rniga, ular `requestAnimationFrame` bilan yig'iladi va
ekran yangilanishida bir marta chiziladi. Bu avtobusga o'xshaydi: har bir
yo'lovchi uchun alohida avtobus yuborilmaydi, bekatdagilar yig'ilib bir
reysda ketadi.

### 7. Klaviatura va ekran o'quvchi: vokzal diktori

- "Maʼlum zararli" belgisi tugma (`button`), `aria-expanded` bilan. Enter
  yoki Space tushuntirishni ochadi va yopadi, fokus tugmada qoladi.
- "Asosiy qismga o'tish" havolasi menyuni chetlab o'tadi.
- Qisqa xabarlar ("Nusxa olindi", "Tekshiruv tugadi: …") `aria-live`
  hududi orqali o'qiladi. Bu vokzal diktoriga o'xshaydi: hamma narsani
  emas, faqat muhim e'lonlarni aytadi. Progress har 100 ms'da e'lon
  qilinmaydi.
- Har natijaning o'z shakli bor (sakkizburchak, doira, uchburchak), rang
  ko'rmaydigan odam ham farqlaydi. Barcha matn/fon juftlarining kontrasti
  kamida 5,48:1 (WCAG AA talabi 4,5:1); bu haqiqiy CSS ranglaridan
  hisoblangan.
- `prefers-reduced-motion` yoqilgan bo'lsa, animatsiyalar o'chadi.

### 8. Moslashuvchan jadval: xona emas, javon o'lchami

Skaner jadvali kamida ~940 px joy so'raydi (o'lchangan, ikkala tilda).
Undan tor joyda har bir natija yorliqli blokka aylanadi. Bu yerda oyna
kengligi emas, **container query** ishlatilgan: savol "xona qanchalik
katta?" emas, "kitob qo'yiladigan javon qanchalik keng?". Yon panel 236 px
olgani uchun, 1280 px oynada jadval sig'adi, 1024 px oynada esa bloklarga
o'tadi. 360 px telefonda ham gorizontal aylantirish yo'q (e2e test buni
o'lchaydi), menyu tugmasi yon panelni ochadi, Escape yopadi.

### 9. Hisobot va CSV in'ektsiyasi: chek ustidagi "nusxa" muhri

JSON va CSV hisobot brauzerning o'zida yasaladi va `blob:` havola orqali
saqlanadi, hech narsa yuborilmaydi. Excel `=`, `+`, `-`, `@` bilan
boshlangan katakni formula deb bajarishi mumkin. Fayl nomi
`=HYPERLINK(…)` bo'lsa, bu xavfli. Shuning uchun bunday katak oldiga `'`
qo'yiladi: bu chek ustidagi "nusxa" muhriga o'xshaydi, kassir uni pul deb
qabul qilmaydi. CSV boshida UTF-8 BOM bor: Excel o'zbekcha harflarni
(ʻ, ʼ) to'g'ri o'qiydi. JSON'da izoh bor: `not_in_list` "xavfsiz"
degani emas.

### 10. Ikki tilli lug'at: bir xil sahifa raqamlari

Barcha matnlar `uz.ts` va `en.ts` katalogida. `en` ning turi `uz` dan
olinadi, shuning uchun inglizcha matn tushib qolsa, loyiha yig'ilmaydi
(kompilyator xatosi). Bu ikki tilli lug'atga o'xshaydi: har bir so'zning
ikkala tilda ham bir xil sahifa raqami bor. Raqamlar ham tilga qarab
yoziladi: `20 017` va `11,2 MB` (o'zbekcha), `20,017` va `11.2 MB`
(inglizcha). Bu qoidalar `Intl` ga emas, o'zimizning kichik funksiyalarga
yozilgan: brauzerlar o'zbekcha uchun turlicha ma'lumot beradi.

O'lchovlar: boshlang'ich JS 18,1 KB gzip (`prefs-init.js` bilan; byudjet 150 KB), CSS 3,8 KB
gzip, hech qanday kutubxona qo'shilmadi. Testlar: 217 unit, 16 e2e (7 tasi
yangi sayt uchun).

### Himoya savollari (4-bosqich)

25. **Nega natija "xavfsiz" emas, "Zararlilar roʻyxatida yoʻq"?**
    Xesh faqat ma'lum fayllarni taniydi: bitta bayt o'zgarsa, xesh boshqacha
    bo'ladi. "Ro'yxatda yo'q" faktni aytadi, "xavfsiz" esa biz bilmaydigan
    narsani va'da qilardi. Testlar statuslarda "safe/xavfsiz/toza" so'zi
    yo'qligini tekshiradi.
26. **Fayl nomi `<script>` bo'lsa nima bo'ladi?**
    U matn sifatida ko'rinadi. DOM faqat `el()` orqali quriladi, matn
    `Text` tuguniga aylanadi, `innerHTML` ishlatilmaydi. Hatto shunday
    xato bo'lsa ham, CSP inline skript va `on…` hodisalarini bloklaydi. E2E
    testlar CSP buzilishlari soni 0 ekanini tekshiradi.
27. **Mavzu nega `prefs-init.js` da, asosiy JS'da emas?**
    Asosiy JS modul, u sahifa chizilgandan keyin ishlaydi. Mavzu esa birinchi
    chizishdan oldin kerak, aks holda sahifa yaltiraydi. Inline skript CSP'da
    taqiqlangan, shuning uchun u alohida, bloklovchi kichik fayl.
28. **Tushuntirishni klaviatura bilan qanday ochasiz?**
    Belgi `button`, `aria-expanded` va `aria-controls` bilan. Tab bilan
    kelib Enter yoki Space bosiladi. Qayta chizilgandan keyin fokus yana
    o'sha tugmaga qaytariladi (`data-focus` kaliti orqali).
29. **Nega oyna kengligi emas, container query?**
    Jadvalga yon panelsiz joy kerak. Oyna 1100 px bo'lsa ham, jadvalga
    ~800 px qoladi. Container query aynan jadval turgan joyning kengligini
    o'lchaydi.
30. **CSV in'ektsiyasi nima va qanday to'sildi?**
    Elektron jadval `=`, `+`, `-`, `@` bilan boshlangan katakni formula deb
    bajaradi. Bunday matnli katak oldiga `'` qo'shiladi, keyin u oddiy matn
    bo'lib qoladi. Unit test `=HYPERLINK(…)` va `=cmd|…` misollarini
    tekshiradi.
31. **Boshqa sahifaga o'tsam, skaner natijalari yo'qoladimi?**
    Yo'q. Marshrut `#` dan keyin o'zgaradi, sahifa qayta yuklanmaydi.
    Natijalar `ScanSession` da, qidiruv natijalari esa modul holatida
    turadi. E2E test sahifalar orasida borib kelib tekshiradi.

## 5-bosqich: Tushuntiruvchi sahifalar (Baza, Qanday ishlaydi, Laboratoriya, Haqida)

### 1. Chelak, zanjir va α: pochtadagi abonent qutilari

Pochtada har bir abonentning raqamli qutisi bor. Xat kelganda pochtachi
raqamga qarab uni bitta qutiga soladi va hamma qutini titkilamaydi. Xesh
jadval ham shunday ishlaydi. SHA-256 ning birinchi 8 bayti son sifatida
olinadi, chelaklar soniga bo'linadi va qoldiq chelak raqami bo'ladi. Bitta
qutiga tushgan xatlar ustma-ust turadi: bu zanjir.

α (yuklanish koeffitsiyenti) = xatlar soni / qutilar soni. EMBER2024
bazasida 309 316 ta xesh va 309 317 ta chelak bor, demak α = 1,000. "Baza"
sahifasidagi raqamlar chizilgan rasm emas: ular hozir brauzerda ishlayotgan
C++ jadvaldan olingan.

### 2. Puasson taqsimoti: plitkalarga tushgan yomg'ir tomchilari

Yomg'ir tasodifiy yog'sa, ba'zi plitkalarga tomchi tushmaydi, ba'zilariga
bitta, ba'zilariga ikkita tushadi. Nechta plitkaga k ta tomchi tushishini
formula oldindan aytib beradi: m · e^(−α) · αᵏ / k!. Xesh yaxshi bo'lsa,
chelaklar ham xuddi shunday to'ladi.

"Zanjir uzunliklari" jadvalida ikki ustun bor: haqiqiy son (C++ hisoblagan
`chain_histogram`) va nazariya (formula). Ular deyarli bir xil chiqadi:
113 821 ga qarshi 113 792. Demak SHA-256 ning boshi chelaklarni tekis
to'ldiradi. Shu sababli o'rtacha qidiruv 1 + α/2 ≈ 1,5 taqqoslash bo'ladi.

### 3. Rehash: mehmon ko'paysa, kattaroq zal

To'yga necha kishi kelishi oldindan ma'lum bo'lsa, zal bir marta, kerakli
kattalikda olinadi. Baza yuklovchisi ham shunday qiladi: fayl sarlavhasida
yozuvlar soni bor, shuning uchun jadval bir marta tayyorlanadi va
"Rehash soni" 0 bo'ladi.

"Qanday ishlaydi" sahifasidagi telefon daftari esa 7 ta chelakdan
boshlanadi. 8-ism kelganda α birdan oshadi. Jadval 2·7+1 = 15 dan katta
yoki teng birinchi tub songa, ya'ni 17 ga o'sadi va hamma yozuvni qaytadan
joylaydi. Bu xuddi mehmonlar ko'payganda hammani kattaroq zalga
ko'chirishga o'xshaydi. Daftardagi jadval ham haqiqiy C++ `SignatureTable`
(`build_demo`).

### 4. Ko'chki effekti: barmoq izidagi bitta chiziq

Barmoq izida bitta chiziq boshqacha bo'lsa, u endi boshqa odamning izi.
SHA-256 da esa bundan ham kuchliroq: bitta bayt o'zgarsa, 256 bitning
taxminan yarmi (~128 tasi) o'zgaradi. Laboratoriyada "XeshQalqon" va
"XeshQalqom" ni solishtirsangiz, 64 belgidan 60 dan ortig'i farq qiladi.

Bu skaner uchun cheklov hamdir. Zararli faylga bitta bayt qo'shilsa yoki
o'zgartirilsa, u ro'yxatda topilmaydi. Shuning uchun natija hech qachon
"xavfsiz" demaydi.

### 5. Xotiradagi nusxa: sahifalar ro'yxati, kitob emas

Kitobning bitta harfini o'zgartirib ko'rish uchun butun kitobni qayta
yozish shart emas. "1–17-betlar, keyin mana bu yangi varaq, keyin 19-betdan
oxirigacha" degan ro'yxat yetarli. `new Blob([file.slice(0, i), byte,
file.slice(i + 1)])` ham aynan shunday ro'yxat. U asl faylga havola
qiladi, faqat bitta yangi bayt xotirada turadi. Shu sababli 4 GB fayl bilan
ham xotira to'lmaydi, asl fayl esa o'zgarmaydi va hech qayerga ketmaydi.

### 6. HashDoS: hamma xaridorni bitta kassaga yuborish

XeshJadval `h = h·31 + c` formulasidan foydalanardi:

- "Aa": 65·31 + 97 = 2112.
- "BB": 66·31 + 66 = 2112.

Bundan tashqari, h(XY) = h(X)·31^|Y| + h(Y). Demak "Aa" va "BB"
bo'laklaridan tuzilgan har qanday satrning xeshi bir xil. 12 bo'lakdan
2¹² = 4096 ta satr chiqadi va hammasi bitta chelakka tushadi.

Bu supermarketda 4096 xaridorni bitta kassaga yuborishga o'xshaydi: qolgan
kassalar bo'sh turadi, navbat esa cho'ziladi. Laboratoriyadagi jadval
farqni ko'rsatadi:

- polinom xesh bilan eng uzun zanjir 4096, taqqoslashlar 8 390 656 ta;
- SHA-256 kaliti bilan eng uzun zanjir 6 ga yaqin, taqqoslashlar ~6 000.

Ish taxminan 1 370 marta ko'p.

### 7. Maxfiy tuz (SipHash): kassani qur'a bilan tanlash

Hujumchi kalitlarni o'zi yubora oladigan dasturlar (masalan, veb-server)
xeshga tasodifiy maxfiy "tuz" qo'shadi. SipHash shunday ishlaydi. Bu kassa
raqamini har kuni yashirin qur'a bilan tanlashga o'xshaydi: hujumchi
hammani bitta kassaga yo'naltira olmaydi.

Bizning jadvalda bunga ehtiyoj yo'q. Kalitlarni hujumchi emas, biz
qo'shamiz (tekshirilgan ma'lumotlar to'plamidan). Laboratoriyadagi halol
izoh ham shuni aytadi: SHA-256 ham ochiq algoritm, uni "himoya" deb
oshirib aytmaymiz.

### 8. EICAR: o't o'chirish mashqidagi soxta tutun

Mashqda haqiqiy olov yoqilmaydi: zararsiz tutun signalizatsiya ishlashini
tekshiradi. EICAR fayli ham shunday. U zararsiz, lekin antiviruslar uni
ataylab "zararli" deb taniydi.

Biz uni saytga qo'ymaymiz, aks holda antivirus saytning o'zini bloklashi
mumkin. Laboratoriyada faqat quyidagilar bor:

- eicar.org dagi rasmiy sahifaga havola;
- kutilgan SHA-256;
- yuklangan bazada shu xesh bor-yo'qligini jonli tekshirish.

### 9. Chamadon qoidasi: `limits.ts`

Bitta paypoq uchun butun shkafni chamadonga solmaymiz. Asosiy sahifa
`engine.ts` dan dvigatelni ishga tushiradigan biror narsani (masalan,
`loadEngine`) import qilsa, WASM yuklovchi kodi birinchi yuklanishga
qo'shilib qoladi. Sinab ko'rdik: asosiy JS 31,8 KB dan 43,1 KB gzip'ga
o'sdi.

Oddiy konstanta bugun bunday qilmaydi: bundler ishlatilmagan kodni
tashlab yuboradi (tree-shaking). Lekin biz bunga tayanmaymiz. Umumiy
chegaralar (64 ta ism, 16 bo'lak va hokazo) hech narsa import qilmaydigan
kichik `limits.ts` faylida turadi.

Har bir build'dan keyin `npm run size` ikki narsani tekshiradi:

- asosiy JS'da `WebAssembly.instantiate` va `xq-core` yo'q;
- worker'da bu belgilar bor. Aks holda tekshiruv yo'q narsani qidirib,
  doim "toza" deb aytgan bo'lardi.

`createXqCore` nomi belgi bo'la olmaydi, chunki minifikatsiya uni qayta
nomlaydi. Bu tekshiruvning o'zi ham sinaldi: `loadEngine` ataylab asosiy
sahifaga import qilinganda u yiqildi.

### 10. Nanosekundni o'lchash: start chizig'idan sekundomer

Yuguruvchining tezligini o'lchaganda, uning stadionga yetib kelish vaqti
hisobga olinmaydi. Qidiruv tezligi ham WASM ichida o'lchanadi: million
marta tasodifiy xesh qidiriladi, JavaScript chaqiruvi va xabar yuborish
vaqti kirmaydi. Ishlab chiqish noutbukida natija topilganda 84 ns,
topilmaganda 60 ns chiqdi; maqsad 1 µs dan kam edi.

### 11. Ro'yxatli lug'at: bandlar soni teng

Cheklovlar, maxfiylik va EICAR qadamlari endi lug'atda ro'yxat
(`readonly string[]`) bo'lib turadi. `Catalog` turi inglizchada ham ro'yxat
bo'lishini talab qiladi. Unit test esa ikki tildagi bandlar soni teng
ekanini tekshiradi: o'zbekchada 6 ta cheklov bo'lsa, inglizchada ham 6 ta.

### Himoya savollari (5-bosqich)

32. **"Baza" sahifasida α = 1,000 va "Rehash soni" 0. Bu nimani anglatadi?**
    Yozuvlar soni chelaklar soniga teng. Yuklovchi yozuvlar sonini fayl
    sarlavhasidan oldindan biladi va jadvalni bir martada yetarli
    kattalikda yasaydi, shuning uchun qayta joylash kerak bo'lmaydi. Rehash
    qanday bo'lishini telefon daftari ko'rsatadi: 7 → 17.
33. **"Nazariya" ustuni qayerdan keladi va nega haqiqiy son bilan deyarli bir xil?**
    U Puasson formulasi m·e^(−α)·αᵏ/k! bo'yicha JavaScript'da hisoblanadi.
    Haqiqiy son C++ `chain_histogram` dan keladi. Ular bir xil chiqishi
    SHA-256 ning boshi chelaklarni tasodifiydek tekis taqsimlashini
    ko'rsatadi. E2E test histogrammadagi chelaklar yig'indisi m ga teng
    ekanini tekshiradi.
34. **Bitta bayt o'zgarsa, nega ~128 bit farq qiladi va bu nega cheklov?**
    SHA-256 ko'chki effektiga ega: har bir kirish biti natijadagi hamma
    bitlarga ta'sir qiladi. Shu sababli o'zgartirilgan zararli nusxa
    ro'yxatda topilmaydi. Laboratoriyada sintetik fayl asli "Maʼlum
    zararli", bitta bayti o'zgargan nusxasi esa "Zararlilar roʻyxatida
    yoʻq" chiqadi.
35. **"Aa" va "BB" nega to'qnashadi va nega hamma birikmalar ham to'qnashadi?**
    65·31 + 97 = 66·31 + 66 = 2112. h(XY) = h(X)·31^|Y| + h(Y) bo'lgani
    uchun, bir xil uzunlikdagi bo'laklar xeshi teng bo'lsa, ularning
    birikmalari xeshi ham teng. C++ testi 12 bo'lakda polinom xesh bilan
    eng uzun zanjir 4096, SHA-256 kaliti bilan esa ≤ 8 ekanini tekshiradi.
36. **Nega laboratoriya va daftar JavaScript'da emas, C++da?**
    Loyiha qoidasi bor: xesh va jadval bizning C++ kodimiz. Sahifa
    dvigatelning modelini emas, dvigatelning o'zini ko'rsatishi kerak.
    JS faqat taqqoslash formulalarini (Puasson, 1 + α/2), farq qiluvchi
    bitlar sonini va formatlashni hisoblaydi (ADR 0010).
37. **Laboratoriyada fayl nusxasi qanday yasaladi? 4 GB faylda nima bo'ladi?**
    `Blob` uch bo'lakdan yasaladi: asl faylning boshi, bitta yangi bayt va
    asl faylning qolgani. Bo'laklar faylga havola, nusxa emas. Ikkala
    variant skanerning o'zi kabi 4 MiB bo'laklarda xeshlanadi. Xotira
    to'lmaydi, asl fayl o'zgarmaydi.
38. **Nega EICAR faylini saytga qo'ymadik?**
    Antiviruslar uni zararli deb taniydi va saytning o'zini bloklashi
    mumkin. Loyiha qoidasi ham zararli yoki test zararli faylni saqlamaslikni
    talab qiladi. Saytda faqat uning xeshi va eicar.org ga havola bor.
39. **84 ns qanday o'lchandi va nega JavaScript'dan o'lchanmadi?**
    `timeLookups` C++ ichida million marta topiladigan va million marta
    topilmaydigan xeshlarni qidiradi. JavaScript'dan WASM'ga har bir
    chaqiruvning o'z narxi bor va u jadvalning tezligini yashirib qo'yardi.
40. **Asosiy sahifa `engine.ts` dan biror narsa import qilsa nima bo'ladi?**
    Agar u dvigatelga yetib boradigan narsa bo'lsa (masalan, `loadEngine`),
    WASM yuklovchisi asosiy JS'ga tushadi va birinchi yuklanish
    og'irlashadi. Sinovda 31,8 KB 43,1 KB ga aylandi. Oddiy konstantani
    bugun tree-shaking qutqaradi, lekin biz bunga tayanmaymiz: umumiy
    chegaralar `limits.ts` da turadi. `npm run size` esa asosiy JS'da WASM
    yuklovchisining belgilari yo'qligini har safar tekshiradi.

## 6-bosqich: Mustahkamlash (oflayn, Trusted Types, o'lchovlar)

### 1. Service worker: do'kon yonidagi ombor

Mahalla do'konini tasavvur qiling. Yo'l ochiq bo'lsa, mol shahardan
keladi. Yo'l yopilsa, do'konchi yonidagi omboridan sotadi. Service worker
(SW) shu omborchi: sahifa bilan internet orasida turadi. U har bir
so'rovni ko'radi va javobni o'z javonidan (Cache Storage) berishi mumkin.

Bizning SW kichik va o'zimiz yozgan (`src/sw/sw.ts`). Workbox kabi tayyor
kutubxonani qo'shmadik: loyiha qoidasi begona kodni imkon qadar kam
olishni talab qiladi.

Birinchi tashrifdan keyin SW saytning barcha fayllarini va tekshirilgan
bazani saqlab qo'yadi. Internet o'chsa ham sahifa ochiladi, skanerlash
ishlaydi. Yangi varaqda ham.

### 2. Fayllar ro'yxati va versiya: ko'chish qutilari ro'yxati

Ko'chayotganda har bir qutiga raqam yozib, ro'yxat tuzasiz. Bizning Vite
plagini (`build-plugins/service-worker.ts`) ham build tugagach saytning
barcha fayllari ro'yxatini tuzadi va uni `sw.js` ichiga yozadi.

Versiya — butun ro'yxatning "barmoq izi": SW kodi va hamma fayllarning
SHA-256 xeshidan olingan 16 belgi. Bitta harf o'zgarsa, versiya ham
o'zgaradi. Brauzer `sw.js` o'zgarganini ko'rib, yangi versiyani o'rnatadi.

### 3. Baza juftligi: avval mol, keyin narx yorlig'i

Do'konda avval yangi mol javonga qo'yiladi, keyin yorliq almashtiriladi.
Shunda xaridor javonda yo'q molning yorlig'ini hech qachon ko'rmaydi.

Baza ham ikki qismdan iborat: `manifest.json` (yorliq) va
`signatures.bin` (mol). Worker mos kelmaydigan juftlikni rad etadi, va
unda sayt bazasiz qolardi. Shuning uchun SW (`src/sw/db-cache.ts`):

1. yangi faylni yuklab, hajmini, sarlavhasini va butun SHA-256'ini
   tekshiradi;
2. faylni o'z xeshi yozilgan kalit ostida saqlaydi:
   `signatures.bin?xq-sha256=…`;
3. shundan keyingina manifestni bitta `put()` bilan almashtiradi. Bu —
   almashtirish nuqtasi;
4. eski faylni o'chiradi.

Yuklash buzilsa yoki fayl mos kelmasa, eski juftlik joyida qoladi.
Buzilgan baza ishlayotganining o'rnini hech qachon egallamaydi.

### 4. Yangilanish taklif qilinadi, majburlanmaydi: telefon yangilanishi

Telefon "Yangilanish tayyor. Hozir o'rnatilsinmi?" deb so'raydi va siz
xabar yozib turganingizda o'zi qayta yonmaydi. Bizda ham shunday:

- **Yangi baza.** SW uni fonda yuklab, tekshiradi va sahifaga xabar
  beradi. Ekranning yuqorisida yozuv chiqadi: "Bazaning yangi versiyasi
  yuklab olindi va tekshirildi: …" va "Yangi bazaga oʻtish" tugmasi.
- **Saytning yangi versiyasi.** U o'rnatiladi, lekin kutib turadi.
  "Saytning yangi versiyasi tayyor." va "Yangilash" tugmasi chiqadi.
  Tugma bosilgandagina yangi versiya ishga tushadi va sahifa qayta
  yuklanadi.

Nega? Skanerlash o'rtasida sahifa o'zi qayta yuklansa, natijalar yo'qolardi.

### 5. `Vary: Origin`: kutubxonachining ortiqcha sinchkovligi

Kutubxonachi kitobni "qaysi eshikdan kirdingiz?" savoliga qarab bersa,
boshqa eshikdan kirgan o'quvchi "bunday kitob yo'q" degan javob oladi.
Vaholanki, kitob bitta.

Server `Vary: Origin` sarlavhasini yuboradi: "javob so'rovdagi `Origin`
ga qarab farq qilishi mumkin". Biz fayllarni `Origin` siz so'rov bilan
saqlagandik. Sahifa esa modul skriptni `Origin` bilan so'raydi. Natijada
kesh "bu boshqa so'rov" deb javob bermadi, va internetsiz sahifa
skriptlarsiz qoldi.

Yechim: `ignoreVary: true`. Bizning statik fayllarimiz hamma uchun bir
xil. Bu xatoni internetsiz qayta yuklash e2e testi topdi. Onlayn holatda
xato ko'rinmasdi, chunki fayl tarmoqdan kelib qolardi.

### 6. Birinchi tashrif: bitta gazetani ikki marta sotib olmaslik

Ikki kishi bir vaqtda kioskka borib, bir xil gazetani alohida sotib olsa,
pul ikki marta ketadi. To'g'risi: biri sotib oladi, ikkinchisi "yangisi
chiqdimi?" deb so'raydi va "yo'q, o'sha" (`304 Not Modified`) degan javob
oladi.

Avval SW sahifa bilan bir vaqtda ishga tushib, 11 MB lik bazani ikkinchi
marta yuklardi. Buni kichik proksi bilan o'lchab ko'rdik. Endi sahifa SW
ni bazani yuklab bo'lgandan keyin ro'yxatdan o'tkazadi. SW so'roviga
brauzerning HTTP keshidan `304, 0 bayt` javobi keladi.

Shaxsiy (incognito) oynada HTTP keshi xotirada turadi va 11 MB unga
sig'maydi. U yerda fayl hali ham ikki marta yuklanishi mumkin. Bu
hujjatda yozib qo'yilgan.

### 7. Qayta yuklash qoidasi: qorovul almashinuvi

Birinchi qoida: "sahifa ochilganda qorovul (controller) bo'lgan bo'lsa,
qorovul almashganda qayta yuklan". Lekin birinchi tashrifda sahifa
qorovulsiz ochiladi va qorovul keyin keladi. Bunday sahifa yangilanish
tugmasi bosilganda hech narsa qilmasdi.

Yangi qoida: "bir qorovul boshqasini almashtirsa, qayta yuklan". Birinchi
qorovulning kelishi almashtirish emas, shuning uchun bu holatda qayta
yuklanmaydi. Xatoni haqiqiy yangilanish e2e testi topdi.

### 8. Trusted Types: bank faqat muhrlangan chekni qabul qiladi

Kassir oddiy qog'ozga yozilgan chekni qabul qilmaydi, faqat bankning
muhri bosilganini oladi. Muhr esa bitta va kassada turadi.

CSP'ga ikki qoida qo'shdik:

```
require-trusted-types-for 'script'; trusted-types xq-script-url
```

Endi brauzer `innerHTML`, `insertAdjacentHTML`, `script.src`,
`new Worker(url)` kabi joylarga oddiy satrni (string) qabul qilmaydi va
`TypeError` beradi.

- Bizda bitta "muhr" (siyosat) bor: `xq-script-url`. U faqat shu
  saytning http(s) skript manzilini tasdiqlaydi.
- HTML yasaydigan muhr umuman yo'q.
- Ikkinchi `xq-script-url` yoki boshqa nomli muhr yasashga urinish ham
  rad etiladi.

Oldingi himoyalar (`textContent`, lint, CSP) kod ko'rib chiqishga
tayanadi. Bu himoyani esa brauzerning o'zi qo'llaydi.

### 9. Lug'atdagi "constructor": bo'sh daftar va tayyor lug'at

Oddiy JavaScript obyekti bo'sh daftar emas, ichida tayyor so'zlari bor
lug'at: `constructor`, `toString`, `__proto__`. Biz litsenziya faylini
bazadagi manba nomi bo'yicha `LICENCE_FILES[info.source]` deb
qidirardik. Manba nomi "constructor" bo'lsa, `undefined` o'rniga funksiya
qaytardi.

Endi bu `Map`, ya'ni haqiqatan bo'sh daftar: `licenceFiles()` va unit
test.

### 10. O'lchovlar: texnik ko'rik

Mashina texnik ko'rikdan o'tganda raqamlar yoziladi, "yaxshi yuradi"
deyilmaydi. Natijalar `docs/performance.md` da:

| Maqsad | Natija |
|---|---|
| Baza yuklanishi < 2 s | 0,47–1,06 s (EMBER2024, 309 316 xesh, 11,2 MB); keyingi tashriflarda 0,38–0,40 s |
| Qidiruv < 1 µs | brauzerda topilganda ~0,2 µs, topilmaganda ~80 ns |
| Xeshlash tezligi | 88–95 MB/s (birinchi o'tish), 106–112 MB/s (keyingi o'tish) |
| Boshlang'ich JS < 150 KB | 35,9 KB gzip |
| Lighthouse | Performance 97–100, Accessibility 100, Best Practices 100 |

5-bosqichdagi 84 ns kichik namuna baza (20 017 xesh) bilan o'lchangan
edi. Bunday jadval protsessor keshiga sig'adi. EMBER2024 jadvali ancha
katta, shuning uchun topilgan xesh uchun xotiraga ko'proq borishga to'g'ri
keladi. Baribir maqsaddan (1 µs) 4–5 marta tez.

SEO 91 chiqdi. Sabab: lokal server `robots.txt` o'rniga sahifaning
o'zini qaytaradi. GitHub Pages'dagi loyiha sayti esa o'z `robots.txt`
iga ega bo'lolmaydi, chunki u domen ildizida turadi.

### 11. Testni sinash: signalizatsiyani tekshirish

Signalizatsiya ishlashini bilish uchun eshikni ataylab ochib ko'rasiz.
SW kodidan SHA-256 tekshiruvini vaqtincha olib tashladik. "Mos kelmagan
fayl eski nusxani almashtirmaydi" testi yiqildi. Kod qaytarilgach, yana
o'tdi. Demak test haqiqatan shu tekshiruvni qo'riqlaydi.

### Himoya savollari (6-bosqich)

41. **Service worker nima va u bizda nimani saqlaydi?**
    Sahifa bilan tarmoq orasidagi skript. U so'rovlarga keshdan javob bera
    oladi. U ikki keshni boshqaradi:
    - `xq-shell-<versiya>`: sahifa, skriptlar, CSS, `.wasm`, ikonkalar;
    - `xq-db`: bitta tekshirilgan baza juftligi.
    `harness.html` va boshqa saytlarga tegmaydi.
42. **Nega manifest va baza fayli bitta kalit ostida saqlanmaydi?**
    Fayl kaliti uning SHA-256 xeshini o'z ichiga oladi. Avval fayl, keyin
    manifest yoziladi. Manifest faqat u nomlagan fayl keshda bo'lsa
    beriladi. Shuning uchun eski fayl yangi manifest bilan hech qachon
    birga chiqmaydi.
43. **Saytning yangi versiyasi qachon ishga tushadi?**
    Foydalanuvchi "Yangilash" ni bosganda. SW o'rnatilishda
    `skipWaiting()` chaqirmaydi. Tugma `xq-skip-waiting` xabarini
    yuboradi. Bir controller boshqasini almashtirganda har bir ochiq
    sahifa qayta yuklanadi va ikki build fayllari aralashmaydi.
44. **Internetsiz qayta yuklash testida qanday xato topildi?**
    Server `Vary: Origin` yuboradi. Modul skript so'rovida `Origin` bor,
    saqlangan so'rovda esa yo'q edi. `cache.match` mos topmadi va
    internetsiz skriptlar yuklanmadi. Yechim — `ignoreVary: true`.
    Onlayn holatda xato yashirin edi, chunki fayl tarmoqdan kelardi.
45. **Birinchi tashrifda baza nega ikki marta yuklanardi va bu qanday tuzatildi?**
    SW sahifa bilan bir vaqtda o'rnatilib, bazani o'zi ham yuklardi. Endi
    SW sahifa bazani yuklab bo'lgach ro'yxatdan o'tadi. Uning so'roviga
    HTTP keshdan `304` keladi (o'lchandi: 0 bayt).
46. **Trusted Types CSP'dan nimasi bilan farq qiladi?**
    CSP qaysi manzildan kod yuklash mumkinligini cheklaydi. Trusted Types
    esa DOM'dagi xavfli joylarga (`innerHTML`, `script.src`,
    `new Worker`) oddiy satr berishni taqiqlaydi. Bizda faqat bitta
    siyosat bor va u faqat shu saytning skript manzillarini tasdiqlaydi.
    HTML yasaydigan siyosat yo'q.
47. **Nega e2e testda `eval` ni sinamadik?**
    Playwright `page.evaluate` orqali yuborgan kod DevTools kodi
    hisoblanadi va sahifaning CSP'si unga qo'llanmaydi. Shuning uchun
    `eval` "ruxsat" bo'lib ko'rinardi. Uning o'rniga
    `test/unit/csp.test.ts` CSP matnini tekshiradi: `'unsafe-eval'` yo'q,
    inline skript va uslub yo'q.
48. **Nega worker `?worker&url` orqali yaratiladi?**
    Vite workerni faqat `new Worker(new URL('…', import.meta.url))`
    shaklida taniydi. Uni siyosat chaqiruviga o'rasak, Vite uni
    tanimaydi. `?worker&url` build qilingan worker manzilini beradi, biz
    esa uni `trustedScriptUrl` orqali o'tkazamiz.
49. **`LICENCE_FILES[info.source]` da qanday xavf bor edi?**
    Manba nomi bazadan keladi, ya'ni ishonchsiz. Oddiy obyektda
    `constructor`, `toString`, `__proto__` kabi meros kalitlar bor, va
    `"constructor"` funksiya qaytarardi. `Map` da bunday kalitlar yo'q.
50. **Brauzer SW'ning yangi versiyasini qanday biladi va buni qanday sinadik?**
    `updateViaCache: 'none'` bilan brauzer `sw.js` ni HTTP keshni
    chetlab tekshiradi. Bayt o'zgarsa, yangi SW o'rnatiladi. Playwright
    bu tekshiruvni ushlay olmaydi, shuning uchun kichik test serveri
    (`scripts/e2e-update-server.mjs`) buyruq bilan `sw.js` versiyasini
    almashtiradi. Test esa panel → tugma → qayta yuklanish → eski kesh
    o'chirilishini tekshiradi.

## 7-bosqich: CI/CD, hujjatlar va deploy

### 1. CI: zavoddagi sifat nazorati

Zavodda har bir mahsulot konveyerdan tushgach tekshiruvdan o'tadi. Nuqsonli
mahsulot omborga bormaydi. CI (Continuous Integration — uzluksiz
integratsiya) ham shunday: har bir push va pull request'da GitHub Actions
`ci.yml` ni ishga tushiradi. Uch ish (job) parallel yuradi:

- **secrets:** sirlar skaneri (butun git tarixi bilan) va workflow
  qoidalari;
- **native:** C++ testlari ASan/UBSan bilan, `sha256sum` bilan
  solishtirish, mutatsiya tekshiruvi, baza yasovchi testlari;
- **web:** WASM build, tiplar, lint, unit testlar, 4 GiB test, build,
  hajm byudjeti, Playwright e2e.

Har bir ishga vaqt chegarasi qo'yildi (10/30/45 daqiqa): osilib qolgan test
soatlab resurs yemaydi. E2e yiqilsa, Playwright izlari (trace) artefakt
sifatida 7 kun saqlanadi. Bu samolyotning "qora qutisi"ga o'xshaydi: nima
bo'lganini keyin qadam-baqadam ko'rish mumkin.

### 2. CD: imtihondan o'tgan talaba diplom oladi

CD (Continuous Deployment — uzluksiz yetkazib berish) saytni avtomatik
e'lon qiladi. Lekin faqat imtihondan o'tgan kod e'lon qilinadi:
`deploy.yml` endi `workflow_run` bilan ishga tushadi, ya'ni "CI
workflow'i `main` dagi push uchun **muvaffaqiyatli** tugaganda". Qizil CI —
deploy yo'q.

Deploy to'rt qadamdan iborat:

1. **decide** — qaysi commit chiqadi.
2. **build** — qotirilgan baza bilan build.
3. **deploy** — GitHub Pages'ga e'lon qilish.
4. **verify** — jonli saytni tekshirish.

### 3. "Faqat main'ning uchi": eng so'nggi gazeta soni

Kecha va bugungi gazeta bir vaqtda bosmaxonaga berildi, deylik. Kechagisi
kechroq chiqsa, do'konda bugungisining o'rnini egallamasligi kerak.

Ikki push ketma-ket bo'lsa, ikkala CI ham ishlaydi va eskisi kechroq
tugashi mumkin. Shuning uchun `decide` qadami GitHub API'dan `main` ning
hozirgi uchini so'raydi. Agar CI tekshirgan commit endi uch bo'lmasa,
deploy qilinmaydi: yangi commit o'z navbatida o'zi chiqadi.

### 4. Deploy'dan keyingi tekshiruv: posilkani ochib ko'rish

Posilkani olganda ochib, ichidagi narsa buyurtma bilan bir xilligini
tekshirasiz. `tools/ci/check_site.py` ham deploy'dan keyin jonli saytdagi
**har bir faylni** yuklab oladi va build artefakti bilan bayt-bayt
solishtiradi:

- SHA-256 bir xil bo'lishi kerak;
- to'g'ri Content-Type bo'lishi kerak (`.wasm` uchun `application/wasm`:
  busiz brauzer WASM'ni yuklanish paytida kompilyatsiya qila olmaydi);
- sayt ildizi `index.html` ni berishi kerak.

GitHub Pages bir necha daqiqa eski fayllarni berib turishi mumkin.
Shuning uchun skript 10 daqiqagacha qayta-qayta urinadi. Skriptning 10 ta
testi bor: ular lokal HTTP server bilan ishlaydi.

### 5. Action'ni SHA bilan qotirish: ko'cha belgisi va barmoq izi

Teg (`v7`) — ko'cha belgisiga o'xshaydi: uni kimdir kechasi boshqa uyga
burib qo'yishi mumkin. Commit SHA esa barmoq izi: o'zgarmaydi. Shuning
uchun har bir `uses:` 40 belgili SHA bilan yoziladi.

`tools/ci/test_workflows.py` buni har CI'da tekshiradi:

- har bir action SHA bilan qotirilgan va versiya izohi bor;
- standart ruxsat `contents: read`;
- `pull_request_target` yo'q (u fork'dagi begona kodni yozish huquqi
  bilan ishlatadi);
- har bir `checkout` tokenni saqlab qolmaydi (`persist-credentials:
  false`).

Test birinchi yozilganda o'z izohimdagi "pull_request_target" so'zini
ham ushladi. Shuning uchun u endi izoh qatorlarini o'qimaydi.

### 6. Eng kam huquq: mehmonxona kartasi

Mehmonxona kartasi faqat o'z xonangizni ochadi, butun binoni emas.
Workflow'larda ham standart huquq faqat o'qish. Yozish huquqi
(`pages: write`, `id-token: write`) faqat deploy qiladigan ishda beriladi.

### 7. Dependabot: dorilarning yaroqlilik muddatini kuzatuvchi

Dependabot har hafta npm paketlari va action'lar uchun yangi versiya
chiqqanmi, deb qaraydi va pull request ochadi. U o'zi hech narsani
o'rnatmaydi: har bir yangilanish CI'dan o'tishi va siz tasdiqlashingiz
kerak.

### 8. CSS ustuvorligi (specificity): kim kattaroq lavozimda

Ikki rahbar qarama-qarshi buyruq bersa, lavozimi kattarog'iniki bajariladi.
CSS'da ham `table.results td { display: block }` (bitta klass, ikki teg)
`td.na { display: none }` (bitta klass, bitta teg) dan "kattaroq". Shuning
uchun telefonda bo'sh "Oila" va "Birinchi ko'rilgan" kataklari yorliqsiz
"—" bo'lib ko'rinib qolgan edi.

Buni README uchun skrinshot olayotganda payqadim. Qoida
`table.results td.na` qilindi va 360 px e2e testiga tekshiruv qo'shildi.
Test tuzatishsiz yiqiladi, tuzatish bilan o'tadi.

### 9. Tahdid modeli: qaysi eshiklarni qulflaymiz

Uyni qo'riqlashdan oldin nima qimmatli, kim kirmoqchi va qaysi eshiklar
borligini yozib chiqasiz. `docs/threat-model.md` ham shunday tuzilgan:

- aktivlar: fayllar, natijaning to'g'riligi, sayt kodi, kalit;
- hujumchilar: fayl muallifi, baza muallifi, tarmoq, ta'minot zanjiri;
- chegaralar va har bir tahdidga qarshi chora.

U nimani **qilmasligimizni** ham ochiq aytadi:

- noma'lum zararli dasturni aniqlamaymiz;
- buzilgan qurilmani himoya qilmaymiz;
- repoga yozish huquqi bor odamdan himoya yo'q;
- clickjacking'dan himoya yo'q: `<meta>` CSP'da `frame-ancestors`
  ishlamaydi.

Halol cheklov — yaxshi xavfsizlik hujjatining belgisi.

### Himoya savollari (7-bosqich)

51. **Kod qanday qilib saytga chiqadi?**
    Push → `ci.yml` (uch ish). Agar `main` da yashil bo'lsa →
    `deploy.yml`:
    1. `decide`: commit hali `main` ning uchimi?
    2. `build`: qotirilgan EMBER2024 bazasi va darvoza bilan.
    3. `deploy`: GitHub Pages.
    4. `verify`: har bir faylni jonli saytdan solishtirish.

    Qizil CI yoki eski commit deploy qilinmaydi.
52. **Nega deploy `push` da emas, `workflow_run` da ishga tushadi?**
    `push` da u CI bilan parallel ishlardi va testlari yiqilgan kod ham
    chiqib ketishi mumkin edi. `workflow_run` CI tugashini kutadi,
    `conclusion == 'success'`, `event == 'push'` va shu repozitoriy
    ekanini tekshiradi.
53. **Deploy muvaffaqiyatli bo'lgani saytning to'g'ri ishlashini isbotlaydimi?**
    Yo'q, shuning uchun `verify` ishi bor: u jonli saytdagi har bir
    faylni artefakt bilan SHA-256 bo'yicha solishtiradi va `.wasm`,
    `.js`, `.html` turlarini tekshiradi. Pages kechiksa, 10 daqiqagacha
    kutadi.
54. **Action'ni teg bilan emas, SHA bilan yozish nega muhim?**
    Teg ko'chirilishi mumkin: action egasining akkaunti buzilsa, `v7`
    boshqa kodga ishora qiladi va u bizning tokenimiz bilan ishlaydi.
    SHA o'zgarmaydi. `test_workflows.py` har CI'da buni tekshiradi.
55. **Dependabot xavfsizlikni qanday oshiradi va qanday xavf tug'diradi?**
    Eski, zaif versiyalarda qolib ketmaymiz. Lekin yangi versiya ham
    buzilgan bo'lishi mumkin. Shuning uchun u faqat PR ochadi: CI to'liq
    o'tishi va inson tasdiqlashi kerak. Paketlar faqat build vositasi,
    saytga tashrif buyuruvchining brauzerida npm kodi ishlamaydi.
56. **Tahdid modelida nimani himoya qilmasligingizni nega yozdingiz?**
    Foydalanuvchi va baholovchi chegaralarni bilishi kerak. Yashirilgan
    cheklov soxta ishonch beradi. Masalan, `frame-ancestors` `<meta>`
    CSP'da ishlamaydi, shuning uchun saytni boshqa sayt ramkaga solishi
    mumkin. Lekin bunda o'g'irlanadigan narsa yo'q: akkaunt yo'q, server
    yo'q, fayllar qurilmadan chiqmaydi.
57. **Skrinshot olayotganda topilgan xato nimani o'rgatdi?**
    Testlar tekshirmagan joyni ko'z bilan ko'rish ham kerak. CSS
    ustuvorligi tufayli bo'sh kataklar yashirilmagan edi. Tuzatishdan
    keyin xuddi shu holat uchun e2e tekshiruv yozildi va uning xatoni
    ushlashi tuzatishni vaqtincha olib tashlab sinaldi.

## Himoyaga tayyorgarlik: eng ehtimolli 15 savol

Vaqt kam bo'lsa, avval shularni takrorlang (raqam — yuqoridagi savol):

| # | Savol | Asosiy fikr |
|---:|---|---|
| 1 | Nega SHA-256'ni kutubxonadan olmadingiz? | O'zimiz yozdik, NIST vektorlari va `sha256sum` bilan isbotladik |
| 2 | Nega bu yerda xesh funksiya kerak emas? | SHA-256 allaqachon tekis: birinchi 8 bayt mod tub son |
| 3 | HashDoS nima va sizda xavfi bormi? | `h·31 + c` da "Aa"="BB"; bizda kalitni foydalanuvchi bermaydi |
| 4 | Nega ko'rsatkich o'rniga indeks? | Bitta pul (pool), 32-bit indekslar, kam xotira va kam ajratish |
| 6 | Testlaringiz ishlashini qanday bilasiz? | Mutatsiya tekshiruvi: 12 ta ataylab xato, hammasi ushlandi |
| 8 | Nega JavaScript emas, WebAssembly? | Bir xil C++ kod native va brauzerda, tez, loyiha qoidasi |
| 9 | Nega Web Worker? | Xeshlash sahifani muzlatmaydi, bekor qilish mumkin |
| 16 | Nega MalwareBazaar bazasi hozir saytda yo'q? | abuse.ch roziligi kerak; hozircha EMBER2024 |
| 25 | Nega natija "xavfsiz" emas? | Faqat ma'lum fayllar topiladi; 1 bayt o'zgarsa topilmaydi |
| 26 | Fayl nomi `<script>` bo'lsa nima bo'ladi? | Faqat `textContent`, Trusted Types, e2e test |
| 32 | α = 1,000 va rehash 0 nimani anglatadi? | Yuklovchi hajmni sarlavhadan oldindan biladi |
| 34 | Bitta bayt o'zgarsa nega ~128 bit farq qiladi? | Ko'chki effekti, shu sabab o'zgartirilgan nusxa topilmaydi |
| 41 | Service worker nima saqlaydi? | Sayt fayllari va bitta tekshirilgan baza juftligi |
| 46 | Trusted Types CSP'dan nimasi bilan farq qiladi? | Xavfli DOM joylariga oddiy satrni brauzer taqiqlaydi |
| 51 | Kod qanday qilib saytga chiqadi? | CI yashil → decide → build → deploy → verify |
