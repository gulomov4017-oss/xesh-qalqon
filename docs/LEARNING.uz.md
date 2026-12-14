# XeshQalqon: o'quv konspekti

Har bosqichning asosiy tushunchalari, oddiy tilda. Raqamlarning hammasi
haqiqiy o'lchovlardan olingan (`make bench`, `make check`).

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
