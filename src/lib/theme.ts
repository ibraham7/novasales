/**
 * Light / night theme. The choice («light», «dark» or «system» = follow the device) is kept in the browser. A tiny script in the
 * page head applies it BEFORE the first paint, so the page never flashes the wrong colours. Default: light (the look that existed).
 */
export type ThemePreference = "light" | "dark" | "system";
export const THEME_KEY = "nova-theme";
export const THEME_ORDER: ThemePreference[] = ["light", "dark", "system"];

export const isPreference = (v: unknown): v is ThemePreference => v === "light" || v === "dark" || v === "system";

/** The colour family of the whole system, separate from light / night. «green» is the original look. */
export type Palette = "green" | "blue" | "pink" | "purple" | "orange";
export const PALETTE_KEY = "nova-palette";
export const PALETTES: { value: Palette; label: string; hint: string; swatch: string }[] = [
  { value: "green", label: "أخضر", hint: "الأصلي، مثل واتساب", swatch: "oklch(0.62 0.14 165)" },
  { value: "blue", label: "أزرق", hint: "مثل تيليغرام", swatch: "oklch(0.62 0.15 240)" },
  { value: "pink", label: "زهري", hint: "مثل إنستغرام", swatch: "oklch(0.62 0.18 355)" },
  { value: "purple", label: "بنفسجي", hint: "مثل ديسكورد", swatch: "oklch(0.62 0.17 280)" },
  { value: "orange", label: "برتقالي", hint: "دافئ", swatch: "oklch(0.62 0.16 50)" },
];
export const isPalette = (v: unknown): v is Palette => PALETTES.some((p) => p.value === v);

/** Light or dark for a preference, given whether the device is in night mode. */
export const resolveTheme = (pref: ThemePreference, systemDark: boolean): "light" | "dark" => (pref === "system" ? (systemDark ? "dark" : "light") : pref);

/** The next one when the button is pressed. */
export const nextPreference = (pref: ThemePreference): ThemePreference => THEME_ORDER[(THEME_ORDER.indexOf(pref) + 1) % THEME_ORDER.length]!;

/** Runs in the page head before anything is drawn (plain ES5, no imports). */
export const THEME_BOOT_SCRIPT = `(function(){try{var p=localStorage.getItem("${THEME_KEY}");if(p!=="dark"&&p!=="system")p="light";var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;if(d)r.classList.add("dark");r.style.colorScheme=d?"dark":"light"}catch(e){}try{var c=localStorage.getItem("${PALETTE_KEY}");if(c==="blue"||c==="pink"||c==="purple"||c==="orange")document.documentElement.setAttribute("data-palette",c)}catch(e){}})();`;
