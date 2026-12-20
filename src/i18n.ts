import en from "./locales/en.json";

type Vars = Record<string, string | number>;

function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

const strings = en as Record<string, string>;

/** Minimal English-only i18n shim with the same API as the desktop app. */
export function useTranslation(_enabled = true) {
  const t = (key: string, vars?: Vars): string => interpolate(strings[key] ?? key, vars);
  return { t, language: "English" as const };
}

export function translate(key: string, vars?: Vars): string {
  return interpolate(strings[key] ?? key, vars);
}
