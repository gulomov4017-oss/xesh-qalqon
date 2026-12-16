# XeshQalqon

**Brauzer uchun maxfiylikni birinchi oʻringa qoʻyadigan zararli fayl
skaneri.** Fayl yoki papkalarni tashlang. Sayt har bir faylning SHA-256
xeshini kompyuteringizning oʻzida hisoblaydi va uni maʼlum zararli fayllar
xeshlari bazasidan qidiradi. **Fayllaringiz kompyuteringizdan chiqmaydi:**
xeshlash ham, qidiruv ham toʻliq brauzeringizda, WebAssemblyʼga
kompilyatsiya qilingan oʻzimizning C++ dvigatelimizda bajariladi.

**Sayt:** <https://gulomov4017-oss.github.io/xesh-qalqon/> ·
**English:** [README.md](README.md)

![Skaner sahifasi: beshta fayl EMBER2024 bazasi boʻyicha tekshirilgan](docs/screenshots/scanner.png)

## Nima qiladi

- **Skaner.** Fayllarni yoki butun papkani tashlang yoki tanlang. Har bir
  fayl uchun bitta qator chiqadi:
  - natija;
  - nusxa olish tugmasi bilan SHA-256;
  - fayl maʼlum boʻlsa, oilasi va birinchi koʻrilgan sanasi;
  - MalwareBazaar va VirusTotal qidiruv havolalari (faqat siz bossangiz
    ochiladi; ularga faqat xesh boradi).

  Har qanday hajmdagi fayl boʻlaklab oʻqiladi: jarayon, tezlik va bekor
  qilish tugmasi bor. Hisobotni JSON yoki CSV qilib saqlash mumkin.
- **Xesh qidirish.** SHA-256 xeshlar roʻyxatini qoʻying (IOC roʻyxati,
  `sha256sum` natijasi, CSV). Har bir qator tekshiriladi. MD5 yoki SHA-1
  qatorlari jimgina tashlab yuborilmaydi: nega mos emasligi tushuntiriladi.
- **Baza.** Bazaning manbasi, sanasi, hajmi va muhri, hamda C++ xesh
  jadvalining jonli statistikasi:
  - chelaklar va yuklanish koeffitsiyenti;
  - Puasson modeli bilan solishtirilgan zanjir uzunliklari;
  - qidiruv vaqti.
- **Qanday ishlaydi.** Fayl → SHA-256 → chelak → zanjir yoʻli haqiqiy
  qiymatlar bilan, hamda oʻzingiz toʻldiradigan va oʻsishini (rehash)
  kuzatadigan kichik jadval.
- **Laboratoriya.** Uchta tajriba:
  - bitta bayt oʻzgarsa, xesh butunlay boshqacha boʻladi;
  - HashDoS: polinom xesh `h·31 + c` va digest boʻyicha chelaklash;
  - EICAR bilan oʻz-oʻzini tekshirish.
- **Haqida va cheklovlar.** Sayt nimani qilmasligi, maxfiylik, tahdid
  modeli, litsenziyalar.

Sayt oʻzbek (asosiy) va ingliz tillarida, qorongʻi va yorugʻ mavzuda
ishlaydi. Klaviatura va ekran oʻquvchi bilan, 360 px kenglikdagi ekranda
ham, birinchi tashrifdan keyin esa internetsiz ham ishlaydi.

## Natijalar halol

Natija faqat uch xil boʻladi:

| Natija | Maʼnosi |
|---|---|
| Maʼlum zararli | Aynan shu fayl bazada bor. |
| Zararlilar roʻyxatida yoʻq | Bazada yoʻq. Bu **xavfsiz degani emas**. |
| Tekshirib boʻlmadi | Faylni oʻqib boʻlmadi, tekshiruv bekor qilindi yoki baza yuklanmagan. |

Xesh boʻyicha qidiruv faqat **oldindan maʼlum** fayllarni taniydi. Faylning
bitta bayti oʻzgarsa, SHA-256 butunlay boshqacha boʻladi, shuning uchun
oʻzgartirilgan zararli nusxa topilmaydi. Bu antivirus oʻrnini bosmaydi:
real vaqtdagi himoya ham, xatti-harakat tahlili ham yoʻq.

## Maxfiylik

- Hech narsa yuklanmaydi. Fayllarni brauzer oʻqiydi va Web Worker ichida
  xeshlaydi. Tarmoqqa faqat saytning oʻz fayllari va bazasi uchun soʻrov
  boradi.
- Analitika, reklama, cookie yoʻq. Begona skript, shrift yoki CDN yoʻq.
  Content-Security-Policy faqat shu saytga ruxsat beradi, boshqa narsa
  yuklana olmaydi.
- Qurilmangizda saqlanadi: til va mavzu tanlovi. Internetsiz ishlash
  uchun sayt va bazaning nusxasi ham saqlanadi. Natijalar saqlanmaydi.
- Fayl va bazadagi matn hech qachon HTML sifatida oʻqilmaydi. Buni
  brauzerning oʻzi taʼminlaydi (Trusted Types).

Batafsil (inglizcha): [docs/threat-model.md](docs/threat-model.md).

## Skrinshotlar

| | |
|---|---|
| ![Xesh qidirish, inglizcha, yorugʻ mavzu: EICAR test xeshi topilgan, MD5 qatori tushuntirilgan](docs/screenshots/lookup.png) | ![Baza sahifasi: 309 316 yozuvli xesh jadvalining jonli statistikasi, zanjir uzunliklari Puasson modeli bilan](docs/screenshots/database.png) |
| ![Qanday ishlaydi: “abc” matni SHA-256, chelak kaliti va chelak orqali](docs/screenshots/how-it-works.png) | ![Laboratoriya: 4 096 ta toʻqnashuvchi satr polinom xeshda bitta chelakda, SHA-256 da esa bir chelakda koʻpi bilan 6 ta](docs/screenshots/lab-hashdos.png) |

<img src="docs/screenshots/mobile.png" width="260" alt="Telefondagi Skaner: natijalar kartochka koʻrinishida">

## Qanday ishlaydi

1. Brauzer har bir faylni 4 MiB lik boʻlaklarda oʻqiydi va ularni Web
   Worker ichida WebAssembly boʻlib ishlayotgan C++ `Sha256` ga beradi.
   `Sha256` ni FIPS 180-4 standarti boʻyicha oʻzimiz yozganmiz.
2. 32 baytlik xesh C++ `SignatureTable` dan qidiriladi:
   - xeshning birinchi 8 bayti, tub songa boʻlingandagi qoldigʻi chelakni
     tanlaydi (SHA-256 allaqachon tekis taqsimlangan, boshqa xesh
     funksiyasi kerak emas);
   - chelakdagi yozuvlar bilan toʻliq solishtiriladi.
3. Baza — saralangan xeshlardan iborat, SHA-256 bilan muhrlangan binar
   fayl. U `manifest.json` bilan solishtiriladi va jadval qurilishidan
   oldin C++ yuklovchisi tomonidan yana tekshiriladi.

Batafsil: [docs/architecture.md](docs/architecture.md). Oʻlchovlar:
[docs/performance.md](docs/performance.md).
- Baza 0,5–1 s da yuklanadi.
- Qidiruv ~0,2 µs.
- Xeshlash ~100 MB/s.
- Boshlangʻich JS 36 KB.
- Lighthouse 97–100.

Loyihaning har bir bosqichi oddiy oʻzbek tilida, himoya savollari va
javoblari bilan: [docs/LEARNING.uz.md](docs/LEARNING.uz.md).

## Maʼlumotlar

Ommaviy baza [EMBER2024](https://github.com/FutureComputing4AI/EMBER2024)
toʻplamidan (Apache License 2.0) qurilgan: 2024-12-14 gacha birinchi marta
koʻrilgan zararli fayllarning 309 316 ta xeshi.

- Bu **statik toʻplam**: undan keyin chiqqan zararli dasturlar unda yoʻq.
- Uning litsenziyasi va NOTICE fayli baza yonida eʼlon qilingan
  ([ADR 0007](docs/adr/0007-ember2024-public-source.md)).
- Baza fayllari GitHubʼdagi `db-ember2024` releaseʼida turadi. Deploy
  ularni yuklab oladi va biror fayl
  [`deploy/db-release.json`](deploy/db-release.json) da qotirilgan
  SHA-256 dan farq qilsa, toʻxtaydi
  ([ADR 0008](docs/adr/0008-pinned-database-release.md)).

Kundalik manba sifatida abuse.chʼning
[MalwareBazaar](https://bazaar.abuse.ch/) bazasi rejalashtirilgan. Uning
foydalanish shartlari undan olingan maʼlumotni eʼlon qilishdan oldin
abuse.ch roziligini talab qiladi va muallif bu rozilikni soʻragan. Ungacha
MalwareBazaar bazasini oʻzingizning bepul abuse.ch kalitingiz bilan
yasab, brauzeringizda yuklashingiz mumkin ("Oʻz bazangizni yuklash"):

```bash
read -rs ABUSE_CH_AUTH_KEY && export ABUSE_CH_AUTH_KEY   # never in a file or the command line
python3 -I tools/db/build_db.py malwarebazaar --out ~/xq-db
```

Testlar va lokal ishlab chiqishda **namuna baza** ishlatiladi: EICAR test
faylining xeshi va aniq belgilangan sintetik test maʼlumotlari
(`make sample-db`). Batafsil: [docs/db-pipeline.md](docs/db-pipeline.md).

## Oʻz kompyuteringizda ishga tushirish

Kerak boʻladi:

- `g++` (C++17), `make`, Python ≥ 3.10, coreutils;
- Node ≥ 22.12 (versiyasi [web/.nvmrc](web/.nvmrc) da);
- Emscripten (versiyasi [.emsdk-version](.emsdk-version) da).

```bash
source ~/emsdk/emsdk_env.sh   # wherever Emscripten is installed
make wasm sample-db           # the engine as WebAssembly + the sample database
cd web && npm ci && npm run dev   # http://localhost:5173
```

Testlar:

```bash
make check-native   # secret scan + CI tool tests + C++ tests (ASan/UBSan)
                    # + SHA-256 cross-check vs. sha256sum + mutation check
                    # + database builder tests (Python vs. C++ loader)
make web-check      # WebAssembly build, type check, lint, unit tests,
                    # production build, size budget
make web-slow       # hash 4 GiB + 3 bytes through WebAssembly
make e2e            # Playwright tests of the production build
make check          # all of the above
```

Service worker (internetsiz ishlash) faqat production buildʼda ishlaydi:
`npm run build && npm run preview`.

## Repozitoriy tuzilishi

| Papka | Ichida |
|---|---|
| `core/` | C++17 dvigatel, tashqi kutubxonasiz: `Sha256`, `SignatureTable`, `SignatureDb` (yuklovchi), `xq::lab`; testlar, solishtirish, mutatsiya tekshiruvi, benchmark |
| `core/bindings/` | WebAssembly build uchun embind bogʻlamalari |
| `web/` | TypeScript (strict), Vite, UI freymvorksiz: sahifalar, skan worker, service worker, unit va end-to-end testlar |
| `tools/db/` | Baza yasovchi va eʼlon qilish darvozasi (Python, faqat standart kutubxona) |
| `tools/ci/` | Sirlar skaneri, deploy tekshiruvi, workflow qoidalari |
| `deploy/db-release.json` | Deploy yuklaydigan har bir baza faylining hajmi va SHA-256 xeshi |
| `.github/workflows/` | `ci.yml`, `deploy.yml` (`main` da CI yashil boʻlgach), `update-db.yml` (har kuni) |
| `docs/` | Arxitektura, tahdid modeli, baza formati va quvuri, oʻlchovlar, qarorlar (ADR) va `LEARNING.uz.md` |

## Muallif va litsenziya

Muallif: [Ozodbek Gʻulomov](https://github.com/gulomov4017-oss).

Kod: [MIT](LICENSE). Maʼlumotlar: manbasining shartlari asosida.

- EMBER2024: Apache License 2.0. Litsenziya va NOTICE baza bilan birga
  eʼlon qilingan.
- MalwareBazaar: abuse.ch foydalanish shartlari.
