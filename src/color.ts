/** Small color system so custom backgrounds always stay readable. */

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function normalizeHex(hex: string): string {
  const value = hex.trim().replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((char) => char + char)
          .join("")
      : value;
  return `#${full.slice(0, 6)}`;
}

export function isValidHex(hex: string | null | undefined): hex is string {
  return !!hex && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex.trim());
}

function toRgb(hex: string): [number, number, number] {
  const value = normalizeHex(hex).slice(1);
  const number = parseInt(value, 16);
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => clampByte(v).toString(16).padStart(2, "0")).join("")}`;
}

/** Mix toward white (amount > 0) or black (amount < 0); amount in [-1, 1]. */
export function shade(hex: string, amount: number): string {
  const [r, g, b] = toRgb(hex);
  const target = amount >= 0 ? 255 : 0;
  const t = Math.abs(amount);
  return toHex(r + (target - r) * t, g + (target - g) * t, b + (target - b) * t);
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = toRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** WCAG relative luminance (0 = black, 1 = white). */
export function luminance(hex: string): number {
  const linear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = toRgb(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export function isDarkColor(hex: string): boolean {
  return luminance(hex) < 0.35;
}

const DARK_INK = { primary: "#ededed", secondary: "#b4b4b4", muted: "#8a8a8a", faint: "#6b6b6b" };
const LIGHT_INK = { primary: "#191919", secondary: "#4d4d4d", muted: "#707070", faint: "#626262" };

/** Nudge ink away from the background until it meets a contrast target. */
function ensureContrast(ink: string, bg: string, target: number): string {
  let color = ink;
  const bgLum = luminance(bg);
  for (let i = 0; i < 24 && contrastRatio(color, bg) < target; i += 1) {
    color = shade(color, 0.05 * (luminance(color) > bgLum ? 1 : -1));
  }
  return color;
}

export interface Palette {  base: string;
  panel: string;
  elevated: string;
  active: string;
  input: string;
  ink: string;
  secondary: string;
  muted: string;
  faint: string;
  border: string;
  borderStrong: string;
  isDark: boolean;
}

/** Full surface + ink system derived from any base color. */
export function derivePalette(base: string): Palette {
  const color = normalizeHex(base);
  const dark = isDarkColor(color);
  const dir = dark ? 1 : -1;
  const ink = dark ? DARK_INK : LIGHT_INK;
  return {
    base: color,
    panel: shade(color, 0.04 * dir),
    elevated: shade(color, 0.07 * dir),
    active: shade(color, 0.11 * dir),
    input: shade(color, 0.055 * dir),
    ink: ensureContrast(ink.primary, color, 7),
    secondary: ensureContrast(ink.secondary, color, 4.5),
    muted: ensureContrast(ink.muted, color, 4.5),
    faint: ensureContrast(ink.faint, color, 4.5),
    border: dark ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.1)",
    borderStrong: dark ? "rgba(255,255,255,0.18)" : "rgba(0,0,0,0.18)",
    isDark: dark,
  };
}

/** Nudge an accent until it is readable on `bg`, preserving its hue. */
export function harmonizeAccent(accent: string, bg: string, target = 3): string {
  let color = normalizeHex(accent);
  const bgLum = luminance(bg);
  for (let i = 0; i < 32 && contrastRatio(color, bg) < target; i += 1) {
    color = shade(color, 0.05 * (luminance(color) > bgLum ? 1 : -1));
  }
  return color;
}
