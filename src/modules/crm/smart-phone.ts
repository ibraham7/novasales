/**
 * Reads a phone number the way a person types or pastes it and returns the one form WhatsApp uses (country code + number,
 * digits only). Stray symbols (_ - . spaces, brackets, hidden direction marks), Arabic digits, «+», «00», the local leading
 * zero, a zero left after the country code and a repeated code are all forgiven. A number it cannot be sure of is never
 * completed by guessing: it comes back with what is wrong and the countries it would fit. Pure.
 */
export type Country = { iso: string; name: string; code: string; flag: string; lengths: number[]; starts: RegExp };

const c = (iso: string, flag: string, name: string, code: string, lengths: number[], starts: RegExp): Country => ({ iso, flag, name, code, lengths, starts });

/** `lengths` and `starts` describe the number after the country code, without the local leading zero. */
export const COUNTRIES: Country[] = [
  c("TR", "🇹🇷", "تركيا", "90", [10], /^[2-5]/),
  c("SY", "🇸🇾", "سوريا", "963", [8, 9], /^[1-9]/),
  c("SA", "🇸🇦", "السعودية", "966", [9], /^[15]/),
  c("AE", "🇦🇪", "الإمارات", "971", [8, 9], /^[2-79]/),
  c("IQ", "🇮🇶", "العراق", "964", [8, 9, 10], /^[1-7]/),
  c("JO", "🇯🇴", "الأردن", "962", [8, 9], /^[2-7]/),
  c("LB", "🇱🇧", "لبنان", "961", [7, 8], /^[1-9]/),
  c("EG", "🇪🇬", "مصر", "20", [9, 10], /^[1-9]/),
  c("QA", "🇶🇦", "قطر", "974", [8], /^[3-7]/),
  c("KW", "🇰🇼", "الكويت", "965", [8], /^[1-9]/),
  c("OM", "🇴🇲", "عُمان", "968", [8], /^[279]/),
  c("BH", "🇧🇭", "البحرين", "973", [8], /^[13]/),
  c("YE", "🇾🇪", "اليمن", "967", [7, 8, 9], /^[1-7]/),
  c("PS", "🇵🇸", "فلسطين", "970", [8, 9], /^[2-9]/),
  c("LY", "🇱🇾", "ليبيا", "218", [9], /^[29]/),
  c("MA", "🇲🇦", "المغرب", "212", [9], /^[5-8]/),
  c("DZ", "🇩🇿", "الجزائر", "213", [8, 9], /^[2-79]/),
  c("TN", "🇹🇳", "تونس", "216", [8], /^[2-9]/),
  c("SD", "🇸🇩", "السودان", "249", [9], /^[19]/),
  c("DE", "🇩🇪", "ألمانيا", "49", [10, 11], /^[1-9]/),
  c("GB", "🇬🇧", "بريطانيا", "44", [10], /^[1-9]/),
  c("FR", "🇫🇷", "فرنسا", "33", [9], /^[1-9]/),
  c("NL", "🇳🇱", "هولندا", "31", [9], /^[1-9]/),
  c("SE", "🇸🇪", "السويد", "46", [8, 9], /^[1-9]/),
  c("US", "🇺🇸", "أمريكا وكندا", "1", [10], /^[2-9]/),
];

export type PhoneRead =
  | { ok: true; digits: string; country: Country | null; display: string; note: string | null }
  | { ok: false; error: string; suggestions: Country[] };

const fits = (country: Country, national: string): boolean => country.lengths.includes(national.length) && country.starts.test(national);

export const countryByIso = (iso: string): Country => COUNTRIES.find((x) => x.iso === iso) ?? COUNTRIES[0]!;

/** Arabic and Persian digits become Latin ones; everything that is not a digit or «+» is dropped. */
export function tidyPhoneInput(raw: string): string {
  return String(raw ?? "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[^\d+]/g, "");
}

function done(country: Country | null, national: string, note: string | null): PhoneRead {
  const digits = (country?.code ?? "") + national;
  const grouped = national.replace(/(\d{3})(?=\d{3})/g, "$1 ");
  return { ok: true, digits, country, display: country ? `+${country.code} ${grouped}` : `+${digits}`, note };
}

/** The number read as «country code + rest», forgiving a zero or a second code left in between. */
function readInternational(digits: string): { country: Country; national: string; note: string | null } | null {
  for (const country of COUNTRIES) {
    if (!digits.startsWith(country.code)) continue;
    let rest = digits.slice(country.code.length);
    let note: string | null = null;
    if (rest.startsWith("0")) {
      rest = rest.replace(/^0+/, "");
      note = "حذفنا الصفر الزائد بعد رمز الدولة";
    }
    if (fits(country, rest)) return { country, national: rest, note };
    // The code twice (90 90 505…), or a second country's code typed after the picked one (90 966 5…).
    const inner = readInternational(rest);
    if (inner) return { ...inner, note: "كان في رمز دولة زائد وحذفناه" };
  }
  return null;
}

export function readPhone(raw: string, defaultIso = "TR"): PhoneRead {
  const tidy = tidyPhoneInput(raw);
  const plus = tidy.includes("+");
  let digits = tidy.replace(/\+/g, "");
  const fail = (error: string, suggestions: Country[] = []): PhoneRead => ({ ok: false, error, suggestions });
  if (!digits) return fail("اكتب الرقم");

  const home = countryByIso(defaultIso);
  const international = plus || digits.startsWith("00");
  digits = digits.replace(/^00+/, "");
  const local = digits.startsWith("0") ? digits.replace(/^0+/, "") : null;

  // A local number: «0505…», also when a «+» was put before it by mistake.
  if (local !== null) {
    if (fits(home, local)) return done(home, local, null);
    const others = COUNTRIES.filter((x) => x.iso !== home.iso && fits(x, local));
    return fail(lengthProblem(home, local), others.slice(0, 4));
  }

  const abroad = readInternational(digits);
  // Without «+» or «00», a number that is complete as a local one stays local (a Turkish 212… is not Morocco's code).
  if (!international && fits(home, digits)) return done(home, digits, `أضفنا رمز ${home.name}`);
  if (abroad) return done(abroad.country, abroad.national, abroad.note);
  // «+505 157 49 66»: the plus is there but the code was forgotten.
  if (international && fits(home, digits)) return done(home, digits, `أضفنا رمز ${home.name}`);

  const own = digits.startsWith(home.code) ? digits.slice(home.code.length) : digits;
  if (COUNTRIES.some((x) => digits.startsWith(x.code)) || !international) {
    const named = COUNTRIES.find((x) => digits.startsWith(x.code) && (international || digits.length > Math.max(...x.lengths)));
    return fail(named ? lengthProblem(named, digits.slice(named.code.length)) : lengthProblem(home, own));
  }
  // A country that is not in the list: accepted as typed, since the «+» says the code is there.
  if (digits.length >= 8 && digits.length <= 15) return done(null, digits, "رمز دولة غير معروف عندنا، تأكد منه");
  return fail("الرقم غير مكتمل");
}

function lengthProblem(country: Country, national: string): string {
  const min = Math.min(...country.lengths);
  const max = Math.max(...country.lengths);
  if (national.length < min) return `الرقم ناقص ${min - national.length} خانة (${country.name})`;
  if (national.length > max) return `الرقم فيه ${national.length - max} خانة زائدة (${country.name})`;
  return `الرقم لا يبدو رقمًا صحيحًا في ${country.name}`;
}
