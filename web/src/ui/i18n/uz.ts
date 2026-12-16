// Uzbek (default) interface text. Official spelling: ʻ (U+02BB) in oʻ/gʻ,
// ʼ (U+02BC) for the tutuq belgisi; test/unit/i18n.test.ts rejects ASCII
// apostrophes here. Every key must also exist in en.ts (the Catalog type).

import { formatInteger, monthName, parseIsoDay } from '../format';

const n = (value: number): string => formatInteger(value, 'uz');

export const uz = {
  langName: 'Oʻzbekcha',
  skipToContent: 'Asosiy qismga oʻtish',
  menuOpen: 'Menyuni ochish',
  navLabel: 'Boʻlimlar',
  navScanner: 'Skaner',
  navLookup: 'Xesh qidirish',
  pageTitle: (page: string) => `${page} — XeshQalqon`,

  dbLoading: 'Baza yuklanmoqda…',
  dbSource: (source: string) => `Baza: ${source}`,
  dbSnapshot: (isoDay: string) => {
    const day = parseIsoDay(isoDay);
    return day === null
      ? `Statik toʻplam, ${isoDay} gacha`
      : `Statik toʻplam, ${String(day.year)}-yil ${monthName(day.month, 'uz')}gacha`;
  },
  dbBuilt: (isoDay: string) => `Yangilangan: ${isoDay}`,
  dbFromFile: 'Siz tanlagan fayldan yuklangan',
  dbSample: 'Namuna baza: sinov maʼlumotlari, haqiqiy zararli xeshlar emas',
  dbEntries: 'Xeshlar',
  dbSize: 'Hajmi',
  dbLoadTime: 'Yuklash vaqti',
  dbFailed: 'Baza yuklanmadi: fayllarni tekshirib boʻlmaydi.',
  dbReason: (code: string) => `Sabab: ${code}`,
  dbOwnRejected: (code: string) => `Siz tanlagan baza qabul qilinmadi (${code}). Oldingi baza ishlashda davom etadi.`,
  dbLoadOwn: 'Oʻz bazangizni yuklash…',
  dbNotice: 'NOTICE',
  dbLicence: 'Litsenziya',

  langGroup: 'Til',
  themeGroup: 'Mavzu',
  themeDark: 'Qorongʻi',
  themeLight: 'Yorugʻ',

  scannerTitle: 'Skaner',
  dropTitle: 'Fayl yoki papkalarni shu yerga tashlang',
  dropHintEmpty: 'Fayllaringiz kompyuteringizdan chiqmaydi — tekshiruv shu brauzerda boʻladi.',
  dropHintMore: 'Yana fayl qoʻshish mumkin. Fayllar kompyuteringizdan chiqmaydi.',
  dropActive: 'Qoʻyib yuboring: tekshiruv shu brauzerda boʻladi',
  pickFiles: 'Fayllarni tanlash',
  pickFolder: 'Papkani tanlash',
  progressLabel: 'Tekshiruv jarayoni',
  progressFiles: (done: number, total: number) => `${n(done)} / ${n(total)} fayl`,
  progressCurrent: (name: string) => `Tekshirilmoqda: ${name}`,
  cancel: 'Bekor qilish',
  clearResults: 'Natijalarni tozalash',
  collectTruncated: (count: number) => `Fayllar juda koʻp: faqat birinchi ${n(count)} tasi olindi.`,
  collectUnreadable: (count: number) => `${n(count)} ta elementni brauzer ocha olmadi.`,
  announceDone: (files: number, known: number) =>
    `Tekshiruv tugadi: ${n(files)} ta fayl, ${n(known)} tasi maʼlum zararli.`,
  announceCancelled: 'Tekshiruv bekor qilindi.',

  statusKnownMalicious: 'Maʼlum zararli',
  statusNotInList: 'Zararlilar roʻyxatida yoʻq',
  statusCouldNotCheck: 'Tekshirib boʻlmadi',
  statusQueued: 'Navbatda',
  statusScanning: 'Tekshirilmoqda',
  reasonReadFailed: 'Faylni oʻqib boʻlmadi: ruxsat yoʻq yoki fayl oʻqish paytida oʻzgardi',
  reasonCancelled: 'Bekor qilindi',
  reasonNoDatabase: 'Baza yuklanmagan',
  reasonEngineFailed: 'Dvigatel xatosi',

  filterGroup: 'Natijalarni saralash',
  filterAll: 'Hammasi',
  exportGroup: 'Hisobotni yuklab olish',
  resultsCaption: 'Tekshiruv natijalari',
  colStatus: 'Holat',
  colFile: 'Fayl',
  colSize: 'Hajmi',
  colFamily: 'Oila',
  colFirstSeen: 'Birinchi koʻrilgan',
  colSearch: 'Qidirish',
  copyHash: 'SHA-256 nusxasini olish',
  copied: 'Nusxa olindi',
  copyFailed: 'Nusxa olib boʻlmadi',
  searchLinkTitle: 'Yangi oynada ochiladi. Oʻsha saytga faqat xesh yuboriladi, fayl emas.',
  showMore: (count: number) => `Yana ${n(count)} tasini koʻrsatish`,
  shownOf: (shown: number, total: number) => `${n(total)} tadan ${n(shown)} tasi koʻrsatilmoqda`,
  noRowsForFilter: 'Bu saralashda natija yoʻq.',
  limitsNote:
    '«Zararlilar roʻyxatida yoʻq» fayl xavfsiz degani emas: faqat maʼlum zararli fayllar topiladi, ' +
    'faylda 1 bayt oʻzgarsa ham xesh butunlay boshqacha boʻladi. Bu antivirus oʻrnini bosmaydi.',

  explainOpen: (name: string) => `${name}: tushuntirishni ochish`,
  explainFoundTitle: 'Nima topildi',
  explainFoundFile:
    'Bu fayl maʼlum zararli fayl bilan bayt-baytigacha bir xil: uning SHA-256 xeshi zararli fayllar roʻyxatida bor.',
  explainFoundHash: 'Bu xesh maʼlum zararli faylga tegishli: u zararli fayllar roʻyxatida bor.',
  explainFamily: (family: string) =>
    `Oilasi: ${family}. Bu antivirus kompaniyalari shu turdagi zararli dasturlarga bergan nom.`,
  explainFamilyUnknown: 'Oilasi nomaʼlum: bazada uning nomi yoʻq.',
  explainFirstSeen: (day: string) => `Birinchi marta ${day} kuni koʻrilgan.`,
  explainEicar:
    'Bu EICAR antivirus test fayli. U zararsiz, lekin antiviruslar uni ataylab zararli deb taniydi: ' +
    'u tekshiruv ishlayotganini koʻrsatadi.',
  explainTodoTitle: 'Nima qilish kerak',
  explainTodoFile:
    'Uni ochmang va oʻchirib tashlang. Agar allaqachon ochgan boʻlsangiz, kompyuteringizni antivirus bilan toʻliq tekshiring.',
  explainTodoHash: 'Shu xeshli fayl kompyuteringizda boʻlsa, uni ochmang va oʻchirib tashlang.',
  explainMore: 'Batafsil (oʻsha saytga faqat xesh yuboriladi):',

  lookupTitle: 'Xesh qidirish',
  lookupIntro:
    'SHA-256 xeshlarni joylang, har qatorga bittadan. sha256sum chiqishi va vergul bilan ajratilgan roʻyxat ham boʻladi.',
  lookupLabel: 'SHA-256 xeshlar',
  lookupCheck: 'Tekshirish',
  lookupClear: 'Tozalash',
  lookupShortcut: 'Ctrl + Enter: tekshirish',
  lookupWaiting: 'Baza yuklanishini kutyapmiz…',
  lookupEmpty: 'Matnda birorta ham SHA-256 topilmadi.',
  lookupTooLarge: 'Matn juda katta: uni qismlarga boʻlib tekshiring.',
  lookupTruncated: (max: number) => `Bir martada koʻpi bilan ${n(max)} ta xesh tekshiriladi, qolganlari olinmadi.`,
  lookupDuplicates: (count: number) => `${n(count)} ta takror bir marta hisoblandi.`,
  lookupChecked: (count: number) => `${n(count)} ta xesh tekshirildi.`,
  lookupInvalidTitle: (count: number) => `${n(count)} ta qatorda SHA-256 yoʻq`,
  lookupLine: (line: number) => `${n(line)}-qator`,
  lookupFailed: (code: string) => `Qidirib boʻlmadi (${code}).`,
  invalidNotSha256: 'SHA-256 emas: 64 ta oʻn oltilik belgi kerak',
  invalidMd5: 'MD5 ga oʻxshaydi: baza faqat SHA-256 bilan ishlaydi',
  invalidSha1: 'SHA-1 ga oʻxshaydi: baza faqat SHA-256 bilan ishlaydi',
  invalidSha512: 'SHA-512 ga oʻxshaydi: baza faqat SHA-256 bilan ishlaydi',
  lookupResultsCaption: 'Qidiruv natijalari',
  limitsLink: 'Batafsil: cheklovlar',

  // --- phase 5: Database, How it works, Lab, About ---
  navDatabase: 'Baza',
  navHow: 'Qanday ishlaydi',
  navLab: 'Laboratoriya',
  navAbout: 'Haqida va cheklovlar',
  working: 'Hisoblanmoqda…',
  needsDatabase: 'Buning uchun baza yuklangan boʻlishi kerak.',
  actionFailed: (code: string) => `Bajarib boʻlmadi (${code}).`,

  dbTitle: 'Baza',
  dbIntro:
    'Skaner faqat shu roʻyxatdagi xeshlarni taniydi. Bu sahifada roʻyxat qayerdan kelgani va C++ xesh jadvali ' +
    'uni qanday saqlayotgani koʻrinadi.',
  dbListTitle: 'Roʻyxat',
  dbSourceLabel: 'Manba',
  dbKind: 'Turi',
  dbKindWindow: (days: number) => `Oxirgi ${n(days)} kun`,
  dbKindSample: 'Sinov maʼlumotlari (namuna)',
  dbKindFile: 'Siz tanlagan fayl',
  dbFirstSeenRange: 'Birinchi koʻrilgan',
  dbGenerated: 'Yaratilgan (UTC)',
  dbFamilies: 'Oilalar',
  dbFormat: 'Format versiyasi',
  dbFileSha: 'Fayl SHA-256',
  dbSeal: 'Yaxlitlik muhri',
  dbSealNote:
    'Muhr fayl sarlavhasida turadi. C++ yuklovchi uni butun fayl boʻyicha qayta hisoblaydi: bitta bayt ' +
    'oʻzgarsa ham baza qabul qilinmaydi.',
  dbVerify:
    'Oʻzingiz tekshiring: signatures.bin faylini yuklab oling, sha256sum natijasi yuqoridagi “Fayl SHA-256” ' +
    'bilan bir xil boʻlishi kerak.',
  dbFiles: 'Fayllar',
  dbNoManifest: 'Bu baza siz tanlagan fayldan yuklangan: manifest yoʻq, shuning uchun fayl hajmi va xeshi koʻrsatilmaydi.',
  dbTableTitle: 'Xesh jadval (C++ SignatureTable, jonli)',
  dbTableIntro:
    'Bu raqamlar hozir shu brauzerda ishlayotgan jadvaldan olingan. Har bir xesh birinchi 8 bayti boʻyicha ' +
    'chelakka tushadi, bir chelakka tushganlar zanjir hosil qiladi.',
  statBuckets: 'Chelaklar (m)',
  statEntries: 'Yozuvlar (n)',
  statLoad: 'Yuklanish koeffitsiyenti α = n / m',
  statEmpty: 'Boʻsh chelaklar',
  statEmptyValue: (count: string, percent: string, theory: string) => `${count} (${percent} %; nazariya: ${theory} %)`,
  statLongest: 'Eng uzun zanjir',
  statAverageChain: 'Oʻrtacha zanjir (band chelaklarda)',
  statProbes: 'Oʻrtacha taqqoslash (topilganda)',
  statProbesValue: (value: string, theory: string) => `${value} (nazariya: 1 + α/2 = ${theory})`,
  statRehash: 'Rehash soni',
  statRehashNote:
    'Yuklovchi yozuvlar sonini oldindan biladi va chelaklarni bir martada tayyorlaydi, shuning uchun bu yerda ' +
    'rehash boʻlmaydi. Jadval qanday oʻsishini “Qanday ishlaydi” sahifasidagi kichik jadvalda koʻrish mumkin.',
  statMemory: 'Xotira (jadval)',
  histTitle: 'Zanjir uzunliklari',
  histIntro:
    'Nechta chelakda nechta yozuv bor. Xeshlar tasodifiy boʻlgani uchun bu Puasson taqsimotiga juda yaqin: ' +
    'm · e^(−α) · αᵏ / k!',
  histLength: 'Zanjir uzunligi',
  histActual: 'Chelaklar',
  histTheory: 'Nazariya',
  histLast: (length: number) => `${n(length)} va undan koʻp`,
  speedTitle: 'Qidiruv tezligi',
  speedIntro:
    'WASM ichida tasodifiy xeshlarni million marta qidiradi (JavaScript chaqiruvi hisobga kirmaydi). ' +
    'Maqsad: bitta qidiruv 1 µs dan kam.',
  speedRun: 'Oʻlchash',
  speedResult: (hit: string, miss: string, iterations: number) =>
    `Topilganda: ${hit} ns · topilmaganda: ${miss} ns (${n(iterations)} martadan).`,
  ownTitle: 'Oʻz bazangiz',
  ownText:
    'MalwareBazaar (abuse.ch) maʼlumotlaridan yasalgan bazani ularning roziligisiz eʼlon qila olmaymiz. Oʻz bepul ' +
    'kalitingiz bilan bazani kompyuteringizda yasab, shu yerda yuklashingiz mumkin. U ham faqat shu brauzerda ' +
    'qoladi va sahifa yangilanganda unutiladi.',
  ownHow: 'Bazani qanday yasash mumkin (GitHub)',

  howTitle: 'Qanday ishlaydi',
  howIntro:
    'Fayl kompyuteringizdan chiqmaydi. Brauzer uni boʻlaklab oʻqiydi, C++ da yozilgan SHA-256 undan 64 belgili ' +
    '“barmoq izi”ni hisoblaydi, keyin shu iz maʼlum zararli fayllar jadvalidan qidiriladi.',
  journeyTitle: 'Faylning yoʻli',
  step1Title: 'Fayl',
  step1: 'Brauzer faylni 4 MiB boʻlaklarda oʻqiydi, katta fayl ham xotirani toʻldirmaydi. Tarmoqqa hech narsa yuborilmaydi.',
  step2Title: 'SHA-256',
  step2: 'Alohida oqimda (Web Worker) C++ kodi har bir boʻlakni SHA-256 ga beradi. Natija 32 bayt: 64 ta oʻn oltilik belgi.',
  step3Title: 'Chelak',
  step3: 'Xeshning birinchi 8 bayti (16 belgi) son sifatida olinadi va chelaklar soniga boʻlinadi. Qoldiq chelak raqami boʻladi.',
  step4Title: 'Moslik',
  step4:
    'Faqat oʻsha chelakdagi zanjir tekshiriladi, odatda 1–2 ta taqqoslash. 32 bayt toʻliq mos kelsa, ' +
    'natija “Maʼlum zararli” boʻladi.',
  tryTitle: 'Oʻzingiz sinab koʻring',
  tryIntro: 'Matn yozing yoki fayl tanlang: toʻrt qadam haqiqiy qiymatlar bilan koʻrsatiladi.',
  tryTextLabel: 'Matn',
  tryDefault: 'Salom, dunyo!',
  tryRunText: 'Matnning yoʻlini koʻrsatish',
  tryPickFile: 'Fayl tanlash',
  tryInput: 'Kirish',
  tryInputText: (bytes: number) => `Matn, ${n(bytes)} bayt (UTF-8)`,
  tryKey: 'Chelak kaliti (birinchi 8 bayt)',
  tryBucket: 'Chelak',
  tryBucketValue: (key: string, buckets: string, bucket: string) => `${key} mod ${buckets} = ${bucket}`,
  tryChain: 'Zanjir',
  tryChainEmpty: 'Bu chelak boʻsh: birorta ham taqqoslash kerak emas.',
  tryChainCount: (count: number, comparisons: number) =>
    `Chelakda ${n(count)} ta xesh, ${n(comparisons)} ta taqqoslash qilindi.`,
  tryChainMore: 'Zanjir bundan uzun, faqat boshi koʻrsatildi.',
  tryResult: 'Natija',
  tryNoDatabase: 'Baza yuklanmagan: xesh hisoblandi, lekin qidirib boʻlmaydi.',
  demoTitle: 'Kichik jadval: telefon daftari',
  demoIntro:
    'Bu ham haqiqiy C++ SignatureTable, faqat 7 ta chelak bilan boshlanadi. Ism qoʻshing: uning SHA-256 xeshi ' +
    'hisoblanadi va chelagi topiladi. α = n / m birdan oshsa, jadval kamida ikki barobar katta tub songa oʻsadi ' +
    'va hamma yozuv qayta joylanadi (rehash).',
  demoLabel: 'Ism',
  demoAdd: 'Qoʻshish',
  demoAddMany: (count: number) => `Yana ${n(count)} ta ism`,
  demoClear: 'Tozalash',
  demoEmpty: 'Jadval boʻsh. Ism qoʻshing.',
  demoSummary: (entries: string, buckets: string, alpha: string, longest: string, rehashes: string) =>
    `n = ${entries} · m = ${buckets} · α = ${alpha} · eng uzun zanjir = ${longest} · rehash = ${rehashes}`,
  demoStep: (word: string, prefix: string, buckets: string, bucket: string) =>
    `“${word}” → SHA-256 ${prefix}… → kalit mod ${buckets} = ${bucket}`,
  demoDuplicate: (word: string) => `“${word}” jadvalda bor: ikkinchi marta qoʻshilmaydi.`,
  demoRehash: (from: string, to: string) =>
    `α birdan oshdi: jadval ${from} ta chelakdan ${to} taga oʻsdi, hamma yozuv qayta joylandi.`,
  demoFull: (max: number) => `Koʻpi bilan ${n(max)} ta ism.`,
  demoBucketsLabel: 'Chelaklar va zanjirlar',
  demoBucket: (index: number) => `${n(index)}-chelak`,
  whyTitle: 'Nega SHA-256 ning oʻzi kalit boʻla oladi?',
  whyText:
    'Oddiy xesh jadvalda kalitni (masalan, ismni) avval songa aylantirib aralashtirish kerak: XeshJadval ' +
    'h = h·31 + c formulasidan foydalanardi. SHA-256 esa allaqachon tekis taqsimlangan son: uning birinchi 8 bayti ' +
    'chelakni tanlash uchun yetarli. Bu yana bir xavfni ham yopadi, uni Laboratoriyadagi HashDoS tajribasi koʻrsatadi.',
  whyLink: 'HashDoS tajribasi',

  labTitle: 'Laboratoriya',
  labIntro:
    'Bu tajribalar xesh boʻyicha qidirishning kuchli va zaif tomonlarini koʻrsatadi. Hammasi shu brauzerda, ' +
    'C++ (WebAssembly) kodida bajariladi.',
  byteTitle: '1 bayt oʻzgarsa',
  byteIntro:
    'Xesh faylning barmoq izi. Bitta bayt oʻzgarsa ham iz butunlay boshqacha boʻladi. Shuning uchun biroz ' +
    'oʻzgartirilgan zararli fayl roʻyxatda topilmaydi.',
  byteOriginal: 'Asl matn',
  byteChanged: 'Oʻzgartirilgan matn',
  byteFlip: 'Bitta harfni oʻzgartirish',
  byteCompare: 'Xeshlarni solishtirish',
  byteDiff: (chars: number, bits: number) => `64 belgidan ${n(chars)} tasi, 256 bitdan ${n(bits)} tasi farq qiladi.`,
  byteSame: 'Matnlar bir xil, shuning uchun xeshlar ham bir xil.',
  byteFileTitle: 'Oʻz faylingiz bilan',
  byteFileIntro:
    'Fayl tanlang: sahifa uning nusxasida, xotirada, bitta baytni oʻzgartiradi va ikkalasini tekshiradi. ' +
    'Faylingiz oʻzgarmaydi va hech qayerga yuborilmaydi. EICAR test faylini tanlasangiz, asli “Maʼlum zararli”, ' +
    'nusxasi esa “Zararlilar roʻyxatida yoʻq” boʻladi.',
  byteFilePick: 'Fayl tanlash',
  byteFileOriginal: 'Asl fayl',
  byteFileChanged: (offset: number, before: string, after: string) => `Nusxa: ${n(offset)}-bayt ${before} → ${after}`,
  byteFileEmpty: 'Fayl boʻsh: oʻzgartiradigan bayt yoʻq.',
  dosTitle: 'HashDoS: ataylab toʻqnashtirish',
  dosIntro:
    'XeshJadval h = h·31 + c formulasidan foydalanardi. “Aa” va “BB” ning xeshi bir xil: 65·31 + 97 = 66·31 + 66 = 2112. ' +
    'Shu ikki boʻlakdan tuzilgan har qanday satrning xeshi ham bir xil, demak hammasi bitta chelakka tushadi va ' +
    'qidiruv zanjir boʻylab sekin yuradi. Buni ataylab qilish HashDoS hujumi deyiladi.',
  dosBlocks: 'Satrlar soni',
  dosRun: 'Ishga tushirish',
  dosSample: (hash: string) => `Birinchi satrlar. Hammasining polinom xeshi ${hash}:`,
  dosMetric: 'Koʻrsatkich',
  dosPoly: 'Polinom h·31 + c',
  dosDigest: 'SHA-256 kaliti',
  dosKeys: 'Satrlar',
  dosBuckets: 'Chelaklar',
  dosUsed: 'Band chelaklar',
  dosLongest: 'Eng uzun zanjir',
  dosComparisons: 'Hammasini bir martadan topish uchun taqqoslashlar',
  dosRatio: (ratio: string) => `Polinom xesh bilan ${ratio} marta koʻp ish.`,
  dosNote:
    'Halol izoh: SHA-256 ham ochiq algoritm. Chelaklar soni maʼlum boʻlsa, koʻp urinish bilan bitta chelakka ' +
    'tushadigan kirishlarni topish mumkin. Lekin XeshQalqon jadvaliga kalitlarni hujumchi emas, biz qoʻshamiz ' +
    '(tekshirilgan maʼlumotlar toʻplamidan), shuning uchun bu yerda bunday xavf yoʻq. Internetdan kalit qabul ' +
    'qiladigan dasturlar esa tasodifiy kalitli xeshlardan (masalan, SipHash) foydalanadi.',
  eicarTitle: 'EICAR bilan oʻz-oʻzini tekshirish',
  eicarIntro:
    'EICAR antivirus kompaniyalari kelishib olgan zararsiz test fayli: antiviruslar uni ataylab “zararli” deb ' +
    'taniydi. Biz uni saytga joylamaymiz, aks holda antivirus saytning oʻzini bloklashi mumkin. Bazada faqat ' +
    'uning SHA-256 xeshi bor.',
  eicarSteps: [
    'eicar.org saytidan test faylini yuklab oling (havola pastda). Antivirusingiz uni darhol oʻchirsa yoki ' +
      'ogohlantirsa, bu normal: demak antivirus ishlayapti.',
    'Faylni “Skaner” sahifasiga tashlang.',
    'Kutilgan natija: “Maʼlum zararli”, oilasi EICAR-Test-File.',
    'Tekshiruvdan keyin faylni oʻchirib tashlang.',
  ],
  eicarLink: 'EICAR test faylini yuklab olish sahifasi (eicar.org)',
  eicarHash: 'Kutilgan SHA-256',
  eicarInDb: 'Yuklangan bazada EICAR xeshi bor: test ishlaydi.',
  eicarNotInDb: 'Yuklangan bazada EICAR xeshi yoʻq: bu baza bilan test oʻtmaydi.',
  eicarScanner: 'Skanerga oʻtish',

  aboutTitle: 'Haqida va cheklovlar',
  aboutIntro:
    'XeshQalqon fayllarni maʼlum zararli fayllar roʻyxati bilan solishtiradigan ochiq kodli loyiha. SHA-256 va ' +
    'xesh jadval C++ da yozilgan va brauzerda WebAssembly sifatida ishlaydi.',
  limitsTitle: 'Cheklovlar',
  limitsList: [
    'Faqat maʼlum fayllar topiladi. Yangi yoki hali roʻyxatga tushmagan zararli dastur topilmaydi.',
    'Faylda bitta bayt oʻzgarsa, xesh butunlay boshqacha boʻladi: oʻzgartirilgan, qayta yigʻilgan yoki ' +
      'shifrlangan nusxa topilmaydi.',
    'Arxiv ochilmaydi: ZIP faylning oʻz xeshi tekshiriladi, ichidagi fayllar emas.',
    'Baza maʼlum bir kungacha toʻplangan: undan keyin paydo boʻlgan zararli fayllar unda yoʻq. Sanasi “Baza” ' +
      'sahifasida.',
    'Nom ahamiyatsiz: nomi oʻzgartirilgan zararli fayl baribir topiladi.',
    '“Zararlilar roʻyxatida yoʻq” fayl xavfsiz degani emas. Bu antivirus oʻrnini bosmaydi: real vaqtdagi ' +
      'himoya va xatti-harakat tahlili yoʻq.',
  ],
  privacyTitle: 'Maxfiylik',
  privacyList: [
    'Fayllaringiz hech qayerga yuborilmaydi: xeshlash va qidiruv shu brauzerda bajariladi.',
    'Analitika, reklama va cookie yoʻq. Begona skript, shrift yoki CDN yoʻq.',
    'Sayt faqat oʻz fayllarini yuklaydi: sahifa, C++ dvigatel (WebAssembly) va baza.',
    'Til va mavzu tanlovi shu qurilmaning localStorage xotirasida saqlanadi. Sayt internetsiz ham ishlashi uchun ' +
      'brauzer sayt va bazaning nusxasini ham saqlaydi (hajmi «Baza» sahifasida). Fayllaringiz va natijalar ' +
      'saqlanmaydi.',
    'MalwareBazaar va VirusTotal havolalari faqat siz bossangiz ochiladi. Ularga faqat xesh boradi, qaysi ' +
      'sahifadan kelganingiz (referrer) yuborilmaydi.',
    'JSON va CSV hisobotlar shu brauzerda yasaladi va faqat siz saqlasangiz saqlanadi.',
  ],
  threatTitle: 'Tahdid modeli (qisqacha)',
  threatProtectsTitle: 'Nimadan himoya qiladi',
  threatProtects: [
    'Fayl mazmuni sizdan chiqib ketishidan: tekshiruv uchun hech narsa yuklanmaydi.',
    'Zararli fayl nomlari sahifada kod boʻlib ishlashidan: nomlar faqat matn sifatida koʻrsatiladi, qatʼiy CSP ' +
      'esa begona skriptni toʻsadi.',
    'Bazani yashirincha almashtirishdan: deploy faqat repoda qotirilgan SHA-256 ga mos faylni oladi, brauzer esa ' +
      'manifest va muhrni tekshiradi.',
  ],
  threatLimitsTitle: 'Nimadan himoya qilmaydi',
  threatLimits: [
    'Kompyuteringizdagi zararli dastur yoki brauzer kengaytmasi sahifani va fayllarni koʻra oladi.',
    'GitHub hisobi buzilsa, saytning oʻzi oʻzgartirilishi mumkin.',
    'Natija baza qadar toʻgʻri: bazadagi xato yoki eskirgan maʼlumot natijaga ham taʼsir qiladi.',
  ],
  dataTitle: 'Maʼlumotlar va litsenziyalar',
  dataEmber: 'Ochiq baza EMBER2024 maʼlumotlar toʻplamidan yasalgan (Joyce va boshq., 2025), Apache 2.0 litsenziyasi.',
  dataEmberLink: 'EMBER2024 (GitHub)',
  dataBazaar:
    'MalwareBazaar (abuse.ch) maʼlumotlarini eʼlon qilish uchun ruxsat soʻralgan. Ruxsat boʻlmaguncha ular saytda ' +
    'eʼlon qilinmaydi, lekin oʻz kalitingiz bilan bazani oʻzingiz yasashingiz mumkin.',
  dataCode: 'Kod MIT litsenziyasi ostida.',
  sourceTitle: 'Ochiq kod',
  authorLabel: 'Muallif',

  // --- phase 6: offline ---
  offlineReady: 'Internetsiz ham ishlaydi',
  offlineNow: 'Internet yoʻq: saqlangan nusxa ishlayapti',
  appUpdateText: 'Saytning yangi versiyasi tayyor.',
  appUpdateApply: 'Yangilash',
  dbUpdateText: (day: string, entries: number) =>
    `Bazaning yangi versiyasi yuklab olindi va tekshirildi: ${day}, ${n(entries)} ta xesh.`,
  dbUpdateApply: 'Yangi bazaga oʻtish',
  authorTitle: 'Muallif',
  authorText: 'XeshQalqonni yaratgan va qoʻllab-quvvatlaydi:',
  authorGithubTitle: 'Muallifning GitHub sahifasi (yangi oynada)',
  sourceText: 'Kodning hammasi, bazani yasash quvuri va testlar GitHubda. Xato topsangiz, u yerda xabar qoldiring (issue).',
} as const;

type Shape<T> = {
  readonly [K in keyof T]: T[K] extends (...args: infer A) => string
    ? (...args: A) => string
    : T[K] extends readonly string[]
      ? readonly string[]
      : string;
};

/** Every language provides exactly these keys, with the same parameters. */
export type Catalog = Shape<typeof uz>;
