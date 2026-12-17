import { de } from "./de";
import { es } from "./es";
import { fr } from "./fr";
import { en, type MessageKey, type Messages, sv, zhHans } from "./messages";
import { pl } from "./pl";
import { uk } from "./uk";

export type { MessageKey } from "./messages";

export type Locale = "en" | "sv" | "zh-Hans" | "es" | "de" | "fr" | "pl" | "uk";

/** Menu-language choices, each named in its own language. */
export const LOCALES: { value: Locale; label: string }[] = [
  { value: "en", label: "English" },
  { value: "sv", label: "Svenska" },
  { value: "zh-Hans", label: "简体中文" },
  { value: "es", label: "Español" },
  { value: "de", label: "Deutsch" },
  { value: "fr", label: "Français" },
  { value: "pl", label: "Polski" },
  { value: "uk", label: "Українська" },
];

const MESSAGES: Record<Locale, Messages> = { en, sv, "zh-Hans": zhHans, es, de, fr, pl, uk };

let current: Locale = "en";

export function setLocale(locale: Locale): void {
  current = locale;
}

export function locale(): Locale {
  return current;
}

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((l) => l.value === value);
}

/** The chosen menu language; English until one is chosen. */
export function menuLocale(menuLanguage: string | undefined): Locale {
  return isLocale(menuLanguage) ? menuLanguage : "en";
}

export function t(key: MessageKey, params: Record<string, string | number> = {}): string {
  return MESSAGES[current][key].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

interface DateWords {
  days: string[];
  months: string[];
  /** Puts the parts together, when not as "Sun 10 Jan". */
  format?: (day: string, dayName: string, month: string) => string;
}

const DATE_WORDS: Record<Locale, DateWords> = {
  en: {
    days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  },
  sv: {
    days: ["sön", "mån", "tis", "ons", "tor", "fre", "lör"],
    months: ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"],
  },
  "zh-Hans": {
    days: ["周日", "周一", "周二", "周三", "周四", "周五", "周六"],
    months: ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"],
    format: (day, dayName, month) => `${month}${day}日 ${dayName}`,
  },
  es: {
    days: ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"],
    months: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
  },
  de: {
    days: ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"],
    months: ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"],
    format: (day, dayName, month) => `${dayName} ${day}. ${month}`,
  },
  fr: {
    days: ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"],
    months: ["janv", "févr", "mars", "avr", "mai", "juin", "juil", "août", "sept", "oct", "nov", "déc"],
  },
  pl: {
    days: ["nie", "pon", "wto", "śro", "czw", "pią", "sob"],
    months: ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"],
  },
  uk: {
    days: ["нд", "пн", "вт", "ср", "чт", "пт", "сб"],
    months: ["січ", "лют", "бер", "квіт", "трав", "черв", "лип", "серп", "вер", "жовт", "лист", "груд"],
  },
};

const two = (n: number) => String(n).padStart(2, "0");
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A day as in "Sun 10 Jan", "Mo 10. Jan" or "1月10日 周日". */
function dayLabel(date: Date, padDay: boolean): string {
  const words = DATE_WORDS[current];
  const day = padDay ? two(date.getDate()) : String(date.getDate());
  const dayName = words.days[date.getDay()];
  const month = words.months[date.getMonth()];
  return words.format ? words.format(day, dayName, month) : `${dayName} ${day} ${month}`;
}

/** "today 19:30", "tomorrow 19:30" or "Sun 10 Jan 19:30", in the TV's time zone. */
export function formatAirTime(when: Date, now: Date = new Date()): string {
  const time = `${two(when.getHours())}:${two(when.getMinutes())}`;
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(when) - midnight(now)) / 86_400_000);
  if (days === 0) return t("today", { time });
  if (days === 1) return t("tomorrow", { time });
  return `${dayLabel(when, false)} ${time}`;
}

export function formatDuration(seconds: number | null): string {
  if (!seconds || seconds <= 0) return "";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("minutes", { m: minutes });
  return t("hoursMinutes", { h: Math.floor(minutes / 60), m: minutes % 60 });
}

/** A language's name in the menu language, e.g. "英语" for English in Chinese menus. */
export function languageName(code: string, fallback: string): string {
  try {
    const names = new Intl.DisplayNames([current], { type: "language" });
    return names.of(code) ?? fallback;
  } catch {
    return fallback;
  }
}

/** The Text-TV header clock, as in "Fri 04 Dec 12:06:36". */
export function teletextClock(date: Date): string {
  const time = `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
  return `${capitalise(dayLabel(date, true))} ${time}`;
}
