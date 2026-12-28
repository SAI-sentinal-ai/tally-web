import { factorOf, hasUnit, leadingCurrency, TIME, Unit, unitText } from "./units";

/**
 * num: a number, in SI base units when it has a unit (200ml is 0.0002 m³, shown as 200 ml)
 * pct: a percentage, stored as a fraction (15% -> 0.15)
 * clock: a time of day, in seconds since midnight (7am -> 25200)
 */
export type Kind = "num" | "pct" | "clock";
export type Value = { kind: Kind; v: number; unit?: Unit };

export const num = (v: number, unit?: Unit): Value => (hasUnit(unit) ? { kind: "num", v, unit } : { kind: "num", v });
export const pct = (v: number): Value => ({ kind: "pct", v });
/** A duration in seconds, shown as 1h 30min. */
export const time = (seconds: number): Value => num(seconds, [{ key: TIME, pow: 1 }]);
/** A time of day, wrapped into one day: 11pm + 2h is 1am. */
export const clock = (v: number): Value => ({ kind: "clock", v: ((v % 86400) + 86400) % 86400 });

/** Shown as a compound time (1h 30min) rather than a number and a unit. */
export const isPlainTime = (val: Value) => val.kind === "num" && val.unit?.length === 1 && val.unit[0].key === TIME && val.unit[0].pow === 1;

const LOCALE = "en-NZ";

/**
 * Whole numbers show no decimals; anything else shows 2 decimals, or up to 4 if
 * needed. `precise` (solved answers) also allows 4 below 10, so a markup of
 * 1.4493 isn't shown as 1.45.
 */
function decimalsFor(v: number, precise = false): { min: number; max: number } {
  if (Math.abs(v - Math.round(v)) < 1e-9) return { min: 0, max: 0 };
  return { min: 2, max: Math.abs(v) < (precise ? 10 : 1) ? 4 : 2 };
}

function formatNumber(v: number, precise = false): string {
  if (!Number.isFinite(v)) return v > 0 ? "∞" : v < 0 ? "-∞" : "NaN";
  if (Math.abs(v) >= 1e15) return v.toExponential(4);
  const { min, max } = decimalsFor(v, precise);
  return v.toLocaleString(LOCALE, { minimumFractionDigits: min, maximumFractionDigits: max });
}

/** 5400 -> "1h 30min" · 60 -> "1min" · 2.5 -> "2.5s". Seconds are rounded once over a minute. */
function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return formatNumber(seconds);
  const sign = seconds < 0 ? "-" : "";
  let s = Math.round(Math.abs(seconds) * 100) / 100;
  if (s < 60) return `${sign}${s.toLocaleString(LOCALE, { maximumFractionDigits: 2 })}s`;
  s = Math.round(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const parts = [h && `${h.toLocaleString(LOCALE)}h`, m && `${m}min`, r && `${r}s`].filter(Boolean);
  return sign + parts.join(" ");
}

/** 25200 -> "7am" · 66600 -> "6:30pm" · 0 -> "12am" */
function formatClock(seconds: number): string {
  const mins = Math.round(seconds / 60) % 1440;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
}

/** The number as it's shown: in the value's own units (200 for 200ml). */
// Rounded to 12 digits so unit conversions don't show float noise (199.99999999999997 ml).
const shownNumber = (val: Value) => +(val.v / factorOf(val.unit)).toPrecision(12);

/** 4,000 g · 50 g/L · $24.50/h · 60/h · $171.50 · -$5 */
function withUnit(val: Value, precise: boolean): string {
  const n = shownNumber(val);
  if (!hasUnit(val.unit)) return formatNumber(n, precise);
  const cur = leadingCurrency(val.unit);
  const rest = unitText(val.unit, true);
  const sign = n < 0 ? "-" : "";
  const body = formatNumber(Math.abs(n), precise);
  if (cur) return `${sign}${cur}${body}${rest ? (rest.startsWith("/") ? rest : ` ${rest}`) : ""}`;
  return rest.startsWith("/") ? `${sign}${body}${rest}` : `${sign}${body} ${rest}`;
}

export function formatValue(val: Value, precise = false): string {
  if (val.kind === "clock") return formatClock(val.v);
  if (val.kind === "pct") return (val.v * 100).toLocaleString(LOCALE, { maximumFractionDigits: 2 }) + "%";
  if (isPlainTime(val)) return formatTime(val.v);
  return withUnit(val, precise);
}

/**
 * Plain text for the clipboard: the number without thousands separators or units, so it
 * pastes cleanly into other apps ($1,200.50 copies as 1200.50, 4,000 g as 4000).
 */
export function copyText(val: Value, precise = false): string {
  if (val.kind === "pct") return `${+(val.v * 100).toFixed(4)}%`;
  if (val.kind === "clock") return formatClock(val.v);
  if (isPlainTime(val)) return formatTime(val.v).replace(/,/g, "");
  const v = shownNumber(val);
  const { min, max } = decimalsFor(v, precise);
  let s = v.toFixed(max);
  // Trim zeros past the minimum: 0.5000 -> 0.50, but keep 256.20.
  if (max > min) s = s.replace(new RegExp(`(\\.\\d{${min}}\\d*?)0+$`), "$1");
  return s;
}
