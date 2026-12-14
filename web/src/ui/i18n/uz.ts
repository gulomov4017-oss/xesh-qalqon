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
} as const;

type Shape<T> = {
  readonly [K in keyof T]: T[K] extends (...args: infer A) => string ? (...args: A) => string : string;
};

/** Every language provides exactly these keys, with the same parameters. */
export type Catalog = Shape<typeof uz>;
