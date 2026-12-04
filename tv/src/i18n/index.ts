import { en, type MessageKey, type Messages, sv, zhHans } from "./messages";

export type { MessageKey } from "./messages";

export type Locale = "en" | "sv" | "zh-Hans";

/** Menu-language choices, each named in its own language. */
export const LOCALES: { value: Locale; label: string }[] = [
  { value: "en", label: "English" },
  { value: "sv", label: "Svenska" },
  { value: "zh-Hans", label: "简体中文" },
];

const MESSAGES: Record<Locale, Messages> = { en, sv, "zh-Hans": zhHans };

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

/** The menu language to use when none is chosen: the subtitle language if the menus have it. */
export function localeFor(menuLanguage: string | undefined, subtitleLanguage: string): Locale {
  if (isLocale(menuLanguage)) return menuLanguage;
  return isLocale(subtitleLanguage) ? subtitleLanguage : "en";
}

export function t(key: MessageKey, params: Record<string, string | number> = {}): string {
  return MESSAGES[current][key].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

interface DateWords {
  days: string[];
  months: string[];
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
    months: [],
  },
};

const two = (n: number) => String(n).padStart(2, "0");
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A day as in "Sun 10 Jan", "sön 10 jan" or "1月10日 周日". */
function dayLabel(date: Date, padDay: boolean): string {
  const words = DATE_WORDS[current];
  const day = padDay ? two(date.getDate()) : String(date.getDate());
  if (current === "zh-Hans") return `${date.getMonth() + 1}月${day}日 ${words.days[date.getDay()]}`;
  return `${words.days[date.getDay()]} ${day} ${words.months[date.getMonth()]}`;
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
