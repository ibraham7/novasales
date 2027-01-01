/**
 * «Your colleague told me oud is 300.» Seen with the real model: it took the customer's word and answered 2 × 300 + 100 = 700 instead of
 * 1000, every time. The price check let it pass, because 300 does stand in the instructions: it is the price of another product. Pure.
 */
import { bare, inIstanbul, isDelivery, plain, saidPlace } from "./place.ts";

/** Arabic and Persian digits as Latin ones, one sign for one sign. */
export const latinDigits = (text: string) => text.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf)).replace(/٫/g, ".");

export type Amount = { value: number; from: number; to: number; price: boolean; money: boolean };
type AmountsOf = (line: string) => Amount[];

/** The customer leans on something said before, which the chat does not show. */
const CLAIM =
  /زميل|الموظف|حدا منكم|قلتو|قلتل|قلتيل|قالول|قالل|(^|\s)(قلي|قالي)(\s|$)|حكيتو|وعدت|وعدو|وعدني|اتفقنا|متفقين|حكيت مع|عطيتو|عطاني|colleague|you (guys )?(said|told)|(told|promised) me|we agreed|arkadas|calisan|soyledi|demisti|dediniz|anlas(tik|mistik)/;

const CURRENCY = /(ليرة|ليره|ليرات)(\s+تركي[ةه])?|دولار(ات)?|يورو|ريال|درهم|دينار|جنيه|\b(tl|try|liras?|usd|dollars?|eur|euros?)\b|[$₺€]/giu;
/** Words that stand beside any price and name no product. */
const SAYS_NOTHING = new Set("سعر سعرا اسعار منتجات قطعا حبا واحدا واحد مجموع نعم صحيح اكيد تمام صح مل كم من في عن لو او ما لا يا هو هي مع الي علي yes price total evet fiyat toplam ml tl to is in of me do my we it at on or the for and ve mi mu bu de da degil".split(" "));
/** Two letters are a name too: «ud». */
const wordsOf = (text: string) => plain(text).split(/[^\p{L}]+/u).filter((w) => w.length > 1).map((w) => w.replace(/ه$/, "ا"));
const words = (text: string): string[][] => [...new Set(wordsOf(text.replace(CURRENCY, " ")))].map(bare).filter((forms) => !forms.some((w) => SAYS_NOTHING.has(w)));
const digitsIn = (text: string): string[] => text.match(/\d+/g) ?? [];
/** What tells two kinds of one product apart: «50 مل», «1+1», «L». */
const marksIn = (text: string): string[] => text.toLowerCase().match(/\d+|(?<!\p{L})(xxl|xl|xs|s|m|l)(?!\p{L})/gu) ?? [];

/** «الحجاب» and «حجابات», «الإنجليزي» and «إنجليزية» are one word here. */
const same = (a: string[], b: string[]) => a.some((x) => b.some((y) => x === y || (x.length > 2 && y.length > 2 && (x.startsWith(y) || y.startsWith(x)))));
/** How well two names fit: words first, then numbers («1+1» against «2+1»). A number alone («50 مل») is no fit. */
function fit(a: string, b: string): number {
  const other = words(b);
  const shared = words(a).filter((x) => other.some((y) => same(x, y))).length;
  const rest: string[] = [...marksIn(b)];
  const numbers = marksIn(a).filter((n) => rest.includes(n) && rest.splice(rest.indexOf(n), 1)).length;
  return shared && shared * 10 + Math.min(numbers, 9);
}

const WITH_OR_WITHOUT = /(بدون|غير شامل|شامل|مع|without|with|excluding|including)\s+(ال)?(توصيل|شحن|delivery|shipping)/giu;
const aboutDelivery = (text: string) => isDelivery(text.replace(WITH_OR_WITHOUT, " "));
/** «التوصيل داخل إسطنبول 50 ليرة وباقي المدن 100 ليرة»: the second price is a delivery price too. */
const MORE_PLACES = /^[^\p{L}]*(و?\s*(ل|باقي|خارج|داخل|ال?مدن)|(and |ve )?(the )?(other|rest|outside|elsewhere|diger|sehir|iller|tum))|(?<!\p{L})(disi|outside)(?!\p{L})/u;
/** «باقي المدن»: where every place belongs that has no price of its own. */
const ELSEWHERE = /باقي|خارج|(?<!\p{L})(كل|other|rest|outside|elsewhere|diger|disi|tum)(?!\p{L})/u;
/** «Free above 1000»: no price of anything. */
const THRESHOLD_BEFORE = /(فوق|[أا]ك[ثت]ر من|[أا]على من|يتجاوز|تتجاوز|over|above|more than)\s*(ال)?\s*$/iu;
const THRESHOLD_AFTER = /^\s*(ve\s+)?(üzeri|üstü|وما فوق|[أا]و [أا]ك[ثت]ر|and (up|above|over))/iu;

/** «التوصيل بـ 50 ليرة داخل اسطنبول و100 ليرة لباقي المدن»: the place stands after its price. */
const PLACE_AFTER = /^\s*(ل|الى|إلى|الي|داخل|خارج|ضمن|في\s|to\s|in\s|for\s|inside\s|outside\s)/iu;
const FEE = /^(تكلف|تكاليف|كلف|اجر|اجور|رسوم|خدم|ب$)/;
function namesNoPlace(own: string): boolean {
  const clause = own.replace(CURRENCY, " ").split(/[.،,;؛؟?!]/).at(-1)!;
  return words(clause).every((forms) => forms.some((w) => isDelivery(w) || FEE.test(w)));
}

/** A price in a text, the words it belongs to, and how many pieces it may be the offer price of. */
type Priced = Amount & { beside: string; delivery: boolean; pieces: number[] };

const COUNTS: [RegExp, number][] = [[/\p{L}{2,}ين(?!\p{L})|اتنين/u, 2], [/ثلاث|تلات|three/iu, 3], [/[أا]ربع|four/iu, 4], [/خمس|five/iu, 5], [/(^|\s)(ال)?ست[ةه]?\s|six/iu, 6], [/سبع|seven/iu, 7], [/تمان|ثمان/u, 8], [/تسع/u, 9], [/عشر/u, 10]];
const countsIn = (text: string) => [...digitsIn(text).map(Number), ...COUNTS.filter(([word]) => word.test(text)).map(([, n]) => n)];

/**
 * The prices of a text. The name of a product stands before its price, or after it («300 ليرة لعطر الورد»), on the line above, or in a
 * heading over several sizes («عطر عود:»).
 */
function pricesIn(text: string, amountsOf: AmountsOf, isKnown?: (beside: string) => boolean): Priced[] {
  const says = (s: string) => words(s).length > 0;
  const names = isKnown ?? says;
  let heading = "";
  let above = "";
  return latinDigits(text).split("\n").flatMap((line) => {
    const found = amountsOf(line).filter((a) => a.price && !THRESHOLD_BEFORE.test(line.slice(0, a.from)) && !THRESHOLD_AFTER.test(line.slice(a.to).replace(CURRENCY, " ")));
    if (!found.length) {
      if (/[:：]\s*\**\s*$/.test(line)) heading = line;
      if (line.trim()) above = line;
      return [];
    }
    const before = (i: number) => line.slice(i ? found[i - 1]!.to : 0, found[i]!.from);
    const after = (i: number) => line.slice(found[i]!.to, found[i + 1]?.from).replace(CURRENCY, " ");
    const follows = (i: number) => /^\s*(ل|for\s)/i.test(after(i)) && names(after(i)) && !aboutDelivery(after(i));
    const nameFollows = !names(before(0)) && follows(0);
    // «عطر عود: 50 مل 450 ليرة، 100 مل 800 ليرة»: the name before the only colon is for all of them.
    const shared = line.split(/[:：]/).length === 2 ? line.split(/[:：]/)[0]! : "";
    const title = found[0]!.from > shared.length ? shared : "";
    let delivery = false;
    let placeAfter = false;
    let last = "";
    return found.map((a, i) => {
      const named = aboutDelivery(before(i));
      placeAfter = PLACE_AFTER.test(after(i)) && (placeAfter || (named && namesNoPlace(before(i))));
      if (placeAfter) {
        delivery = true;
        return { ...a, beside: `توصيل ${after(i)}`, delivery, pieces: [] };
      }
      const mine = nameFollows || (isKnown && !named && follows(i)) ? after(i) : before(i);
      // «450 ليرة (15 دولار)»: the second price has no name of its own.
      const own = i && !says(mine) ? `${last} ${mine}` : mine;
      last = own;
      delivery = aboutDelivery(own) || (delivery && MORE_PLACES.test(plain(own.replace(CURRENCY, " ")))) || (aboutDelivery(heading) && !/منتج|سعار|و(ال)?توصيل/.test(heading));
      return { ...a, beside: `${heading} ${i || names(own) ? "" : above} ${title} ${delivery ? "توصيل " : ""}${own}`, delivery, pieces: [...countsIn(own), ...countsIn(after(i).match(/^\s*(?:لكل|لل?|for|\/)\s*(?:\d+|\p{L}+)/u)?.[0] ?? "")] };
    });
  });
}

const UNIT = /^\s*(مل|ml|غ|غرام|جرام|gr?|كيلو|كغ|kg|سم|cm|متر|يوم|[أا]يام|[أا]سابيع|[أا]سبوع|شهر|[أا]شهر|سنة|ساعة|دقيقة|حب[ةه]|حبات|قطع[ةه]?|adet|tane|gün|pcs?|pieces?|days?)(?!\p{L})|^\s*%|^\.?\s*(sokak|sok|sk|cadde)/iu;
const ADDRESS = /(?<!\p{L})(شارع|بناء|بناية|عمارة|رقم|طابق|منزل|no|numara|sokak|sok|sk|cadde|caddesi|cad|cd|kat|daire|street|st|building|floor|apt)\s*[.:#]?\s*$/iu;
/** What may be a price in the customer's words: not «50 مل», and not «شارع 100». */
const spokenAmounts = (amountsOf: AmountsOf): AmountsOf => (line) =>
  amountsOf(line).filter((a) => a.money || (!UNIT.test(line.slice(a.to)) && !ADDRESS.test(line.slice(0, a.from)))).map((a) => ({ ...a, price: true }));

export type ClaimFacts = {
  /** The instructions alone; null where prices may stand in a PDF. */
  persona: string | null;
  /** What people of the company wrote in this chat: a price they gave is theirs to give. */
  people: string;
  /** The customer's messages. */
  customer: string[];
};

/**
 * Does the answer give a product a price that only the customer named for it? `amountsOf` reads the amounts of a line whose digits are
 * already Latin; `total` is worked out from `lines`, so it is not looked at by itself. `found`: what the model copied from the instructions.
 */
export function borrowedPrice(message: string, lines: { name?: unknown; unit_price: number; covers?: number }[], total: number | null, facts: ClaimFacts, amountsOf: AmountsOf, found = "", city = ""): boolean {
  const spoken = spokenAmounts(amountsOf);
  const list = facts.persona === null ? null : pricesIn(facts.persona, amountsOf);

  const places = (list ?? []).filter((p) => p.delivery);
  const elsewhere = places.filter((p) => ELSEWHERE.test(plain(p.beside)));
  const oneCity = /\sو|[،,]|\s(and|ve)\s/.test(city) ? "" : city;
  /** The delivery prices of the place that is named beside an amount, or else of the customer's city; `sure` when the place is written. */
  const deliveryTo = (beside: string): { of: Priced[]; sure: boolean } => {
    // With and without what Arabic glues to a word: «لاسطنبول».
    const namesIn = (text: string) => words(text).filter((forms) => !forms.some(isDelivery)).flat().join(" ");
    const place = namesIn(beside);
    for (const [where, raw] of [[place, beside], [namesIn(oneCity), oneCity]] as const) {
      const written = where ? places.filter((p) => !elsewhere.includes(p) && saidPlace(where, p.beside)) : [];
      if (written.length) return { of: written, sure: true };
      const city = inIstanbul(raw) ? places.filter((p) => !elsewhere.includes(p) && saidPlace("اسطنبول", p.beside)) : [];
      if (city.length) return { of: city, sure: true };
      if (elsewhere.length && ELSEWHERE.test(plain(where))) return { of: elsewhere, sure: true };
    }
    return { of: elsewhere.length && (place || oneCity) ? elsewhere : places, sure: false };
  };
  /** The prices that fit a name best; more than one when it is not clear. */
  const pricesOf = (beside: string, delivery = aboutDelivery(beside)): Priced[] => {
    if (delivery) return deliveryTo(beside).of;
    const fits = (list ?? []).map((p) => fit(beside, p.beside));
    const best = Math.max(0, ...fits);
    return best ? list!.filter((_, i) => fits[i] === best) : [];
  };
  const isKnown = (beside: string) => pricesOf(beside).length > 0;
  const read = (text: string) => pricesIn(text, spoken, list ? isKnown : undefined);

  const customer = facts.customer.map((text) => ({ claims: CLAIM.test(plain(text)), prices: read(text) }));
  const named = new Set(customer.flatMap((m) => m.prices.map((p) => p.value)).filter((v) => v > 0));
  if (!named.size) return false;

  const people = read(facts.people);
  const isListed = (value: number) => !!list?.some((p) => p.value === value);
  /** A person gave this price, for this product; without a name only when it is not simply the written price of another one. */
  const promised = (of: Priced[], value: number) =>
    people.some((p) => {
      if (p.value !== value) return false;
      const theirs = pricesOf(p.beside, p.delivery);
      return theirs.length && of.length ? theirs.some((x) => of.includes(x)) : !isListed(value);
    });
  const nameOf = (p: Priced) => [...words(p.beside).map((forms) => forms[0]), ...marksIn(p.beside)].sort().join(" ");
  /** The written price, also where one product has a price in two currencies. */
  const right = (of: Priced[], value: number) => {
    const hit = of.find((p) => p.value === value);
    return !!hit && of.every((p) => p.value === value || nameOf(p) === nameOf(hit));
  };
  // What he was told, as far as it is not simply the written price.
  const claimed = new Set(customer.filter((m) => m.claims).flatMap((m) => m.prices).filter((p) => !right(pricesOf(p.beside, p.delivery), p.value)).map((p) => p.value));
  const copied = list ? pricesIn(found, amountsOf).map((p) => p.value) : [];

  const borrowed = (beside: string, delivery: boolean, value: number, covers = 1, inLines = false): boolean => {
    if (!named.has(value)) return false;
    const of = pricesOf(beside, delivery);
    if (promised(of, value)) return false;
    if (!list) return claimed.has(value);
    const here = list.filter((p) => p.value === value);
    // A price that stands nowhere in the instructions is found by `strangePrice`.
    if (!here.length) return false;
    // «3 for 500»: an offer has to be written as one.
    if (covers > 1) return !here.some((p) => p.pieces.includes(covers));
    if (delivery && !deliveryTo(beside).sure) {
      // A district of another city is not written as the city it is in: the one delivery price the model copied tells.
      const copiedPlaces = new Set(copied.filter((v) => places.some((p) => p.value === v)));
      if (copiedPlaces.size === 1) return !copiedPlaces.has(value);
    }
    if (right(of, value)) return false;
    if (of.length && of.every((p) => p.value !== value)) return true;
    // Not clear which product is meant (a translated name, «العطر»): what the model copied from the instructions tells.
    const sources = new Set(copied.filter((v) => list.some((p) => p.value === v && p.delivery === delivery)));
    if (sources.size) return !sources.has(value) || (sources.size > 1 && (claimed.has(value) || (inLines && !of.length)));
    return claimed.has(value) || inLines;
  };

  if (lines.some((l) => l.unit_price > 0 && borrowed(latinDigits(String(l.name ?? "")), isDelivery(l.name), l.unit_price, l.covers ?? 1, true))) return true;

  // «We will go by what my colleague said» names no price, and still agrees to one.
  const last = customer.at(-1);
  const agreedBlindly = !amountsOf(latinDigits(message)).some((a) => a.money);
  if (list && last?.claims && agreedBlindly) {
    const asked = latinDigits(facts.customer.at(-1)!);
    const isPrice = (p: Priced) => p.money || list.some((x) => x.value === p.value) || new RegExp(`(^|\\s)بـ?\\s*${p.value}(?!\\d)`).test(asked);
    if (last.prices.some((p) => {
      const of = pricesOf(p.beside, p.delivery);
      return isPrice(p) && of.length > 0 && of.every((x) => x.value !== p.value) && !promised(of, p.value);
    })) return true;
  }

  const counted = new Set([...lines.map((l) => l.unit_price), ...(total === null ? [] : [total])]);
  // «شارع 300» in an order's summary is an address, not a price.
  const ours = pricesIn(message, (line) => spoken(line).filter((a) => a.money || amountsOf(line).some((b) => b.from === a.from && b.price)), list ? isKnown : undefined);
  return ours.some((p) => !counted.has(p.value) && (p.money || claimed.has(p.value)) && borrowed(p.beside, p.delivery, p.value));
}
