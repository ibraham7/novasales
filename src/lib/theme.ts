/**
 * Light / night theme. The choice («light», «dark» or «system» = follow the device) is kept in the browser. A tiny script in the
 * page head applies it BEFORE the first paint, so the page never flashes the wrong colours. Default: light (the look that existed).
 */
export type ThemePreference = "light" | "dark" | "system";
export const THEME_KEY = "nova-theme";
export const THEME_ORDER: ThemePreference[] = ["light", "dark", "system"];

export const isPreference = (v: unknown): v is ThemePreference => v === "light" || v === "dark" || v === "system";

/** Light or dark for a preference, given whether the device is in night mode. */
export const resolveTheme = (pref: ThemePreference, systemDark: boolean): "light" | "dark" => (pref === "system" ? (systemDark ? "dark" : "light") : pref);

/** The next one when the button is pressed. */
export const nextPreference = (pref: ThemePreference): ThemePreference => THEME_ORDER[(THEME_ORDER.indexOf(pref) + 1) % THEME_ORDER.length]!;

/** Runs in the page head before anything is drawn (plain ES5, no imports). */
export const THEME_BOOT_SCRIPT = `(function(){try{var p=localStorage.getItem("${THEME_KEY}");if(p!=="dark"&&p!=="system")p="light";var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;if(d)r.classList.add("dark");r.style.colorScheme=d?"dark":"light"}catch(e){}})();`;
