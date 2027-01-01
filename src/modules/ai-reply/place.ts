/**
 * Two questions about a total that counts delivery: is this line a delivery price, and did the customer really name the place it is
 * for? People write one city in many ways (اسطنبول، استنبول، istanbul), and companies call delivery many things (توصيل، شحن، kargo). Pure.
 */

export const plain = (text: string) =>
  text.toLocaleLowerCase("tr").normalize("NFKD").replace(/[\u0300-\u036F\u064B-\u065F\u0640]/g, "").replace(/ı/g, "i").replace(/ى/g, "ي").replace(/ة/g, "ه");
// «بورصة» and «بورصا» are the same word: the last letter is written both ways.
export const wordsOf = (text: string) => plain(text).split(/[^\p{L}]+/u).filter((w) => w.length > 2).map((w) => w.replace(/ه$/, "ا"));

const COST = "(?:اجره|اجور|تكلفه|تكاليف|كلفه|رسوم|مصاريف)";
/**
 * «شحن» alone is also a top-up (بطاقة شحن، شحن رصيد، شحن ببجي), which is a product. It is delivery when it stands alone, after a word
 * for a fee, or before a word that says where to or how.
 */
const DELIVERY = new RegExp(
  [
    "توصيل(?!ه)", "د[ي]?ل[ي]?فري", "(?:خدمه|" + COST + ")\\s+(?:ال)?ايصال",
    `${COST}\\s+(?:ال)?شحن`,
    "^(?:(?:سعر|خدمه|قيمه)\\s+)?(?:ال)?شحن(?:ه)?\\s*(?:$|[(:،-]|(?:(?:الي|ل(?!عب|ودو|يرات)\\p{L}+|(?:ال)?(?:داخل|خارج|باقي|ضمن|بين|برا|محلي|دولي|داخلي|خارجي|سريع|عادي|بري|جوي|بحري|مدن|محافظات|ولايات|مناطق|تركيا|اسطنبول|استنبول))(?!\\p{L})))",
    "kargo", "teslimat", "gonderim", "nakliye ucreti", "kurye", "delivery", "shipping", "courier", "postage",
  ].join("|"),
  "u",
);
export const isDelivery = (name: unknown): boolean => DELIVERY.test(plain(String(name ?? "")).trim());

const SOUNDS: Record<string, string> = {
  ب: "b", پ: "b", p: "b", ت: "t", ط: "t", ث: "t", د: "d", ض: "d", ج: "g", غ: "g", c: "g", j: "g", ق: "k", ك: "k", q: "k",
  // «ş» has lost its mark by now, so all of these are one sound.
  س: "s", ص: "s", ش: "s", ز: "z", ذ: "z", ظ: "z", ر: "r", ل: "l", م: "m", ن: "n", ف: "f",
};
const SILENT = /[اوىيهةحخعءaeiouywvh]/;
const VOWEL = /[اوييهعaeiouy]/;

/** How a word sounds without its vowels, the same for Arabic and Latin letters: اسطنبول، استنبول، istanbul → «-stnbl». */
function soundOf(word: string): { key: string; size: number } {
  const w = word.replace(/sh/g, "s").replace(/kh/g, "").replace(/gh/g, "g");
  const inside = [...w].map((ch) => (SILENT.test(ch) ? "" : (SOUNDS[ch] ?? ch))).join("");
  // «اسطمبول»: m and n before b sound alike.
  return { key: (VOWEL.test(w[0] ?? "") ? "-" : "") + inside.replace(/mb/g, "nb") + (VOWEL.test(w.at(-1) ?? "") ? "-" : ""), size: inside.length };
}
const isArabic = (word: string) => /\p{Script=Arabic}/u.test(word);

/** A word of the customer, also without what Arabic glues to it: «لاسطنبول»، «بالفاتح»، «وببورصة». */
export function bare(word: string): string[] {
  const out = [word];
  for (const glued of [/^[وف]/, /^[بلعbl]/, /^ال/]) out.push(...out.filter((w) => glued.test(w) && w.length > 3).map((w) => w.replace(glued, "")));
  return out;
}

/** Words that are about places but name none. */
const NOT_A_NAME = /^(ال)?(باقي|خارج|داخل|ضمن|برا|مدينا|مدن|ولايا|ولايات|منطقا|مناطق|محافظا|محافظات|دولا|بلد|حي|شارع|غير|معروف|مذكور|محدد)$/;

/** Whether the place the model names stands in the customer's own words, however it is spelled. */
export function saidPlace(place: unknown, customer: string): boolean {
  const names = wordsOf(typeof place === "string" ? place : "").filter((w) => !NOT_A_NAME.test(w));
  const said = wordsOf(customer);
  const alone = said.flatMap(bare);
  // Three letters are found inside too many words («بكر» of «ديار بكر» in «بكرا»): those have to stand alone.
  if (names.map((n) => n.replace(/^ال(?=.{3})/, "")).some((n) => (n.length > 3 ? said.some((s) => s.includes(n)) : alone.includes(n)))) return true;
  // «غازي عنتاب» and «gaziantep»: two words here, one there.
  const heard = [...alone, ...said.slice(1).map((w, i) => said[i]! + w)];
  return [...names, ...(names.length > 1 ? [names.join("")] : [])].some((n) => {
    const name = soundOf(n);
    // A short name sounds like ordinary words (Kayseri «قصيرة», Sakarya «شكرا»): only one that starts with a vowel, across the two alphabets.
    return heard.some((s) => (name.size >= 4 || (name.size === 3 && name.key.startsWith("-") && isArabic(n) !== isArabic(s))) && soundOf(s).key === name.key);
  });
}

/**
 * The districts of Istanbul, as `plain` leaves them: a customer names his district, the instructions name the city. Left out: Aksaray, which is
 * also a province, and Eyüp alone, which is a man's name.
 */
const ISTANBUL = new RegExp(
  "(?<!\\p{L})(?:[وبل]?ل?(?:ال)?)(?:" +
    ("adalar|arnavutkoy|atasehir|avcilar|bagcilar|bahcelievler|bakirkoy|basaksehir|bayrampasa|besiktas|beykoz|beylikduzu|beyoglu|buyukcekmece|catalca|cekmekoy|esenler|esenyurt|eyup ?sultan|fatih|" +
      "gaziosmanpasa|gungoren|kadikoy|kagithane|kartal|kucukcekmece|maltepe|pendik|sancaktepe|sariyer|silivri|sultanbeyli|sultangazi|sile|sisli|tuzla|umraniye|uskudar|zeytinburnu|taksim|" +
      "ارناؤوط كوي|ارناووط كوي|ارنؤوط كوي|اتا ?شهير|افجلار|افجيلار|باغجلار|باغجيلار|بهجه ?لي ?ايفلر|بهتشلي ?ايفلر|بكركوي|باكركوي|باشاك ?شهير|بيرم ?باشا|بشكتاش|بيشكتاش|بيكوز|بيليك ?دوزو|بي?لي?كدوزو|بيوغلو|بي ?اوغلو|" +
      "بيوك ?شكمجه|بيوك ?جكمجه|شاتالجا|جاتالجا|شكمه ?كوي|جكمه ?كوي|اسنلر|ايسنلر|اسنيورت|ايسنيورت|اسن ?يورت|ايوب ?سلطان|فاتح|غازي ?عثمان ?باشا|غونغوران|كونغورين|كاديكوي|كاضي ?كوي|قاضي ?كوي|كاغيت ?هانه|كاغت ?هانه|كارتال|" +
      "كوتشوك ?شكمجه|كوجك ?شكمجه|كوجوك ?جكمجه|مالتيبه|مالتبه|بنديك|بينديك|سنجق ?تبه|ساريير|صاريير|سيليفري|سلطان ?بيلي|سلطان ?غازي|شيله|شيشلي|توزلا|عمرانيه|اوسكودار|اسكودار|زيتون ?بورنو|تقسيم") +
    ")(?!\\p{L})",
  "u",
);
export const inIstanbul = (text: string): boolean => ISTANBUL.test(plain(text));

// Whole words, with what Arabic puts before them and Turkish after them: «لأنقرة», «Ankara'ya». «سامسونج» and «Samsung» are no city.
const CITY = new RegExp(
  "(?<!\\p{L})[وف]?[بلع]?(?:ال)?(اسطنبول|استنبول|اسطمبول|انقر[اه]|ازمير|بورص[اه]|انطاليا|اضن[اه]|(?:غازي ?)?عنتاب|قوني[اه]|مرسين|هاتاي|انطاكيا|كلس|اورفا|مرعش|ديار ?بكر|قيصري|اسكي ?شهير|كوجالي|ازميت|سكاريا|طرابزون|سامسون|ماردين|ملاطيا)(?!\\p{L})|" +
    "(?<!\\p{L})(istanbul|ankara|izmir|bursa|antalya|adana|gaziantep|konya|mersin|hatay|antakya|kilis|urfa|sanliurfa|maras|kahramanmaras|diyarbakir|kayseri|eskisehir|kocaeli|izmit|sakarya|trabzon|samsun|mardin|malatya)(?:['’]\\p{L}+|y?[ae]|[dt][ae]n?|n?[iu]n)?(?!\\p{L})",
  "gu",
);
/** The well-known cities a text names, each once. */
export const citiesIn = (text: string): string[] => [...new Set([...plain(text).matchAll(CITY)].map((m) => (m[1] ?? m[2])!))];
