import { useCallback, useEffect, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PALETTES, PALETTE_KEY, THEME_KEY, isPalette, isPreference, nextPreference, resolveTheme, type Palette, type ThemePreference } from "@/lib/theme";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function readPreference(): ThemePreference {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return isPreference(v) ? v : "light";
  } catch {
    return "light";
  }
}

function apply(pref: ThemePreference) {
  const dark = resolveTheme(pref, window.matchMedia("(prefers-color-scheme: dark)").matches) === "dark";
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

/** The saved theme preference, the theme actually shown, and a way to change it. Shared by every button on the page. */
export function useTheme() {
  const preference = useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    readPreference,
    () => "light" as ThemePreference,
  );
  const set = useCallback((next: ThemePreference) => {
    try { localStorage.setItem(THEME_KEY, next); } catch { /* private window: the choice lasts until the page closes */ }
    apply(next);
    emit();
  }, []);
  // «Follow the device»: react when the device switches between day and night.
  useEffect(() => {
    if (preference !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => apply("system");
    media.addEventListener("change", on);
    return () => media.removeEventListener("change", on);
  }, [preference]);
  return { preference, set };
}

function readPalette(): Palette {
  try {
    const v = localStorage.getItem(PALETTE_KEY);
    return isPalette(v) ? v : "green";
  } catch {
    return "green";
  }
}

/** The colour family chosen on this device (green, blue, pink, purple or orange) and a way to change it. */
export function usePalette() {
  const palette = useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    readPalette,
    () => "green" as Palette,
  );
  const set = useCallback((next: Palette) => {
    try { localStorage.setItem(PALETTE_KEY, next); } catch { /* private window */ }
    if (next === "green") document.documentElement.removeAttribute("data-palette");
    else document.documentElement.setAttribute("data-palette", next);
    emit();
  }, []);
  return { palette, set };
}

const LABEL: Record<ThemePreference, string> = { light: "المظهر: فاتح", dark: "المظهر: ليلي", system: "المظهر: تلقائي (حسب الجهاز)" };

/** One button that cycles light → night → follow the device. */
export function ThemeToggle({ className, showLabel = false }: { className?: string; showLabel?: boolean }) {
  const { preference, set } = useTheme();
  const Icon = preference === "dark" ? Moon : preference === "system" ? Monitor : Sun;
  return (
    <Button type="button" variant="ghost" size={showLabel ? "sm" : "icon"} onClick={() => set(nextPreference(preference))} title={LABEL[preference]} aria-label={LABEL[preference]} className={className}>
      <Icon className="h-4 w-4" />
      {showLabel && <span>{preference === "dark" ? "ليلي" : preference === "system" ? "تلقائي" : "فاتح"}</span>}
    </Button>
  );
}

const CHOICES: { value: ThemePreference; label: string; hint: string; icon: typeof Sun }[] = [
  { value: "light", label: "فاتح", hint: "الألوان الفاتحة المعتادة", icon: Sun },
  { value: "dark", label: "ليلي", hint: "أسود، مريح للعين ليلاً", icon: Moon },
  { value: "system", label: "تلقائي", hint: "يتبع إعداد جهازك (ليلاً ونهاراً)", icon: Monitor },
];

/** The appearance setting for the whole system, for the Settings page: light / night, then the colour. Remembered on this device. */
export function ThemeChoice() {
  const { preference, set } = useTheme();
  const { palette, set: setPalette } = usePalette();
  return (
    <div className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="مظهر النظام">
      {CHOICES.map((c) => {
        const on = preference === c.value;
        const Icon = c.icon;
        return (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => set(c.value)}
            className={`flex items-center gap-3 rounded-xl border p-4 text-right transition-colors ${on ? "border-primary bg-primary/10" : "hover:bg-accent"}`}
          >
            <Icon className={`h-5 w-5 shrink-0 ${on ? "text-primary" : "text-muted-foreground"}`} />
            <span>
              <span className="block text-sm font-semibold">{c.label}</span>
              <span className="block text-xs text-muted-foreground">{c.hint}</span>
            </span>
          </button>
        );
      })}
    </div>
    <div>
      <p className="mb-2 text-sm font-semibold">اللون</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5" role="radiogroup" aria-label="لون النظام">
        {PALETTES.map((p) => {
          const on = palette === p.value;
          return (
            <button
              key={p.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPalette(p.value)}
              className={`flex items-center gap-2.5 rounded-xl border p-3 text-right transition-colors ${on ? "border-primary bg-primary/10" : "hover:bg-accent"}`}
            >
              <span className="h-6 w-6 shrink-0 rounded-full ring-2 ring-background" style={{ background: p.swatch }} />
              <span>
                <span className="block text-sm font-semibold">{p.label}</span>
                <span className="block text-[11px] text-muted-foreground">{p.hint}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
    </div>
  );
}
