/**
 * Which language a customer writes, and whether an answer is in it. Seen with the real model: «How much for 2 oud to Ankara?» answered
 * in Turkish, and «toplam 400 ليرة تركية». Only what can be told for sure is judged; anything else gives null. Pure.
 */
import { plain } from "./place.ts";

export type Language = "ar" | "fa" | "tr" | "en" | "franco";

/** Arabic in Latin letters, with digits for the sounds Latin has no letter for: «mar7aba», «3oud». */
export const FRANCO = /[a-z][23579][a-z]|\b[23579][a-z]{2}/i;

// Words as `plain` leaves them (no marks: «için» → «icin»). None of them may be a word of the other list, or a common name.
const TURKISH = new Set(
  ("ne kadar kac para var mi mu yok bir ve icin ile merhaba selam istiyorum istiyoruz istiyorsunuz istersiniz miyim misiniz musunuz adet parfum parfumu kargo teslimat dahil haric " +
    "toplam tutar tutari fiyat fiyati ucret ucreti adiniz soyadiniz isim soyisim adresiniz adinizi siparis lirasi lirasidir liradir turk hangi nerede nasil evet hayir dogru tesekkurler lutfen sehir almak").split(" "),
);
const ENGLISH = new Set(
  ("how much many are for price prices to total with without delivery shipping your name full what which city would like want need you my please does deliver could and hello hi thank thanks " +
    "order have correct pieces where when perfume perfumes yes").split(" "),
);

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
const arabicIn = (text: string) => count(text, /\p{Script=Arabic}/gu);
const latinIn = (text: string) => count(text, /\p{Script=Latin}/gu);
function latinWords(text: string): { tr: number; en: number } {
  const words = plain(text).split(/[^\p{L}]+/u);
  return { tr: words.filter((w) => TURKISH.has(w)).length, en: words.filter((w) => ENGLISH.has(w)).length };
}

/** «3pcs» and «2adet» are not Arabic in Latin letters. */
const PIECES = /\b\d+\s?(pcs?|pieces?|adet|tane|ml|gr|kg|lt|cm|mm|tl|usd)\b/gi;

/**
 * The language of one message, or null when it does not show («Ankara», «Ahmet», «2»). One word alone is not sure: «ok thanks» is also
 * written by people who write Arabic.
 */
function languageOf(text: string): { language: Language; sure: boolean } | null {
  const [arabic, latin] = [arabicIn(text), latinIn(text)];
  const { tr, en } = latinWords(text);
  const more = tr > en ? "tr" : "en";
  if (arabic < latin && tr !== en && Math.max(tr, en) > 1) return { language: more, sure: true };
  // «چ» and «گ» are written in Iraq too.
  if (arabic) return { language: /[پژکی]/.test(text) ? "fa" : "ar", sure: true };
  if (FRANCO.test(text.replace(PIECES, " "))) return { language: "franco", sure: true };
  return tr !== en ? { language: more, sure: false } : null;
}

/** The language of the newest message that shows one: a bare name or city does not change the language of a chat. */
export function customerLanguage(newestLast: string[]): Language | null {
  const found = [...newestLast].reverse().map(languageOf);
  return (found.find((f) => f?.sure) ?? found.find((f) => f))?.language ?? null;
}

const NAMES: Record<Language, string> = { ar: "بالعربية", fa: "بالفارسية", tr: "بالتركية فقط (Türkçe)", en: "بالإنجليزية فقط (English only)", franco: "بالعربية وبحروف عربية" };
/** Said to the model beside the conversation: left to find out by itself, it took a Turkish city for a Turkish customer. */
export const answerIn = (language: Language | null | undefined) => (language ? `\nاكتب message كلها ${NAMES[language]}، ومعها جملة المجموع والعملة.` : "");

const DELIVERY: Record<"tr" | "en", [RegExp, string][]> = {
  tr: [[/بدون (ال)?توصيل/g, "kargo hariç"], [/مع (ال)?توصيل/g, "kargo dahil"]],
  en: [[/بدون (ال)?توصيل/g, "without delivery"], [/مع (ال)?توصيل/g, "with delivery"]],
};
const CURRENCY: [RegExp, string][] = [[/(?:ليرة|ليره|ليرات)(?:\s+تركي[ةه])?/g, "TL"], [/دولار(?:ات)?(?:\s+أمريكي)?/g, "USD"], [/يورو/g, "EUR"]];
/** «400 ليرة تركية بدون التوصيل» in a Turkish or English sentence. */
export function latinCurrency(text: string, language: Language | null | undefined): string {
  if ((language !== "tr" && language !== "en") || latinIn(text) <= arabicIn(text) / 2) return text;
  return [...CURRENCY, ...DELIVERY[language]].reduce((t, [word, latin]) => t.replace(word, latin), text);
}

/**
 * «other»: the customer would not understand it. «mixed»: understandable, with words of another language in it. The company's name is
 * kept as it is written, in quotes, in its instructions (`names`); an Arabic answer may also hold a link, or an address in Latin letters
 * that stands in the instructions or in the customer's words.
 */
export function wrongLanguage(message: string, language: Language | null | undefined, names = "", customer = ""): "other" | "mixed" | null {
  if (!language) return null;
  const quoted = [...names.matchAll(/[«"“]([^»"”\n]{2,60})[»"”]/g)].map((m) => m[1]!);
  const text = quoted.reduce((t, name) => t.split(name).join(" "), message.replace(/(https?:\/\/|www\.)\S+|\S+@\S+/gi, " "));
  const [arabic, latin] = [arabicIn(text), latinIn(text)];
  const { tr, en } = latinWords(text);
  if (language === "ar" || language === "fa" || language === "franco") {
    // Franco may be answered in kind.
    if (language === "franco" && !tr) return null;
    if (!arabic) return latin >= 15 || tr + en > 0 ? "other" : null;
    const known = new Set(plain(`${names} ${customer}`).split(/[^\p{L}]+/u));
    const own = plain(text).split(/[^\p{L}]+/u).filter((w) => !known.has(w)).join(" ");
    const strange = latinWords(own);
    if (latinIn(own) > arabic && (latinIn(own) >= 15 || strange.tr + strange.en > 0)) return "other";
    return strange.tr + strange.en > 0 ? "mixed" : null;
  }
  const [own, foreign] = language === "tr" ? [tr, en] : [en, tr];
  if (arabic > latin || foreign > own) return "other";
  // «is» and «for» are met in Turkish too; «toplam» is never English.
  return arabic > 0 || foreign > (language === "tr" ? 1 : 0) ? "mixed" : null;
}
