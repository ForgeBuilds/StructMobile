import { useSyncExternalStore } from "react";
import en from "./locales/en.json";
import de from "./locales/de.json";
import es from "./locales/es.json";
import fr from "./locales/fr.json";
import hi from "./locales/hi.json";
import ja from "./locales/ja.json";
import ko from "./locales/ko.json";
import pt from "./locales/pt.json";
import ru from "./locales/ru.json";
import zh from "./locales/zh.json";

type Vars = Record<string, string | number>;
type Dictionary = Record<string, string>;

export const LANGUAGE_OPTIONS = [
  "English",
  "हिंदी",
  "中文",
  "Español",
  "Français",
  "Deutsch",
  "日本語",
  "한국어",
  "Português",
  "Русский",
] as const;

export const LANGUAGE_CODES: Record<(typeof LANGUAGE_OPTIONS)[number], string> = {
  English: "en",
  हिंदी: "hi",
  中文: "zh",
  Español: "es",
  Français: "fr",
  Deutsch: "de",
  日本語: "ja",
  한국어: "ko",
  Português: "pt",
  Русский: "ru",
};

const LOCALES: Record<string, Dictionary> = {
  English: en as Dictionary,
  हिंदी: hi as Dictionary,
  中文: zh as Dictionary,
  Español: es as Dictionary,
  Français: fr as Dictionary,
  Deutsch: de as Dictionary,
  日本語: ja as Dictionary,
  한국어: ko as Dictionary,
  Português: pt as Dictionary,
  Русский: ru as Dictionary,
};

const LANGUAGE_KEY = "struct-mobile.language.v1";

function savedLanguage(): string {
  try {
    const value = localStorage.getItem(LANGUAGE_KEY);
    return value && value in LOCALES ? value : "English";
  } catch {
    return "English";
  }
}

let activeLanguage = savedLanguage();
const listeners = new Set<() => void>();

if (typeof document !== "undefined") {
  document.documentElement.lang =
    LANGUAGE_CODES[activeLanguage as keyof typeof LANGUAGE_CODES] ?? "en";
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getActiveLanguage(): string {
  return activeLanguage;
}

export function setActiveLanguage(language: string): void {
  if (!(language in LOCALES) || language === activeLanguage) return;
  activeLanguage = language;
  try {
    localStorage.setItem(LANGUAGE_KEY, language);
  } catch {
    /* storage unavailable */
  }
  document.documentElement.lang =
    LANGUAGE_CODES[language as keyof typeof LANGUAGE_CODES] ?? "en";
  listeners.forEach((listener) => listener());
}

function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

/** Same API as the desktop hook, backed by the copied locale files. */
export function useTranslation(_enabled = true) {
  const language = useSyncExternalStore(subscribe, getActiveLanguage, getActiveLanguage);
  const t = (key: string, vars?: Vars): string =>
    interpolate((LOCALES[language] ?? en)[key] ?? (en as Dictionary)[key] ?? key, vars);
  return { t, language };
}

export function translate(key: string, vars?: Vars): string {
  return interpolate((LOCALES[activeLanguage] ?? en)[key] ?? (en as Dictionary)[key] ?? key, vars);
}

/** Fraction of English keys this locale provides (0..1). */
export function languageCoverage(language: string): number {
  const dictionary = LOCALES[language] ?? {};
  const total = Object.keys(en).length;
  if (!total) return 0;
  const translated = Object.keys(dictionary).filter(
    (key) => (en as Dictionary)[key] !== undefined,
  ).length;
  return translated / total;
}
