import { factorOf, isTimeKey, mergeTerms, Term, TIME, Unit, unitKey } from "./units";

export type TokenType = "num" | "ident" | "op" | "pct" | "lparen" | "rparen" | "comma";

export interface Token {
  type: TokenType;
  text: string;
  /** For "num": in SI base units (200ml is 0.0002); a time of day is seconds since midnight. */
  value?: number;
  /** The units written with the number: 200ml, $24.50/h, 1h30m */
  unit?: Unit;
  /** Set when the number is a time of day, e.g. 7am or 18:30. */
  clock?: boolean;
  start: number;
  end: number;
}

export class CalcError extends Error {}

const CURRENCY = /[$€£¥]/;
const OPS = "+-*/^×÷";
const NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)/;
// Times of day: 7am · 7 am · 6:30pm · 6.30pm · 18:30
const CLOCK_12 = /^(\d{1,2})(?:[:.]([0-5]\d))?\s*([ap])\.?m\.?(?![A-Za-z0-9_])/i;
const CLOCK_24 = /^(\d{1,2}):([0-5]\d)(?![0-9])/;
/** A word that might be a unit, with an optional power: kg · m² · s^2 */
const WORD = /^([A-Za-zµ]+[23²³]?)(?:\^(-?\d+))?/;
const IDENT_START = /[A-Za-z_µ]/;
const IDENT_CHAR = /[A-Za-z0-9_²³µ]/;

/** Reads a time of day at the start of `rest`; returns seconds since midnight and its length. */
function readClock(rest: string): { seconds: number; length: number } | null {
  let m = CLOCK_12.exec(rest);
  if (m) {
    const h = Number(m[1]);
    if (h < 1 || h > 12) throw new CalcError(`"${m[0].trim()}" isn't a time of day`);
    const pm = m[3].toLowerCase() === "p";
    return { seconds: ((h % 12) + (pm ? 12 : 0)) * 3600 + Number(m[2] ?? 0) * 60, length: m[0].length };
  }
  m = CLOCK_24.exec(rest);
  if (m) {
    const h = Number(m[1]);
    if (h > 24) throw new CalcError(`"${m[0]}" isn't a time of day`);
    return { seconds: (h % 24) * 3600 + Number(m[2]) * 60, length: m[0].length };
  }
  return null;
}

/**
 * A unit word at the start of `rest` (after optional spaces): its key, power and length.
 * A word followed by "(" is a function, as in min(a, b), not minutes.
 */
function unitAt(rest: string, minutesToo = false): { key: string; pow: number; length: number } | null {
  const space = /^\s*/.exec(rest)![0].length;
  const m = WORD.exec(rest.slice(space));
  if (!m) return null;
  // "m2" is square metres, but in "1h30m" the h is followed by the next part.
  const word = unitKey(m[1]) ? m[1] : m[1].replace(/[23²³]$/, "");
  const key = minutesToo && word === "m" ? "min" : unitKey(word);
  if (!key) return null;
  const length = word === m[1] ? m[0].length : word.length;
  const after = rest.slice(space + length);
  if (/^\s*\(/.test(after) || /^[A-Za-z_µ]/.test(after)) return null;
  const pow = word === m[1] && m[2] ? Number(m[2]) : 1;
  return { key, pow, length: space + length };
}

/**
 * A time such as "1h30m", "1h 30m", "2m30s" or "90 min" starting at `j`: seconds and end.
 * In these compounds a lower-case m straight after hours (or before seconds) is minutes.
 */
function readTime(src: string, value: number, j: number): { seconds: number; end: number } | null {
  const first = unitAt(src.slice(j));
  const minutesFirst = /^\s*m(?=\s*\d+(?:\.\d+)?\s*s(?![A-Za-z]))/.test(src.slice(j)); // 2m30s
  const key = minutesFirst ? "min" : first?.key;
  if (!key || !isTimeKey(key) || (first && first.pow !== 1)) return null;
  // "8h/day" or "5 s/m" is a rate, not a time: leave it to readUnits.
  const length = minutesFirst ? /^\s*m/.exec(src.slice(j))![0].length : first!.length;
  if (src[j + length] === "/") return null;
  let seconds = value * factorOf([{ key, pow: 1 }]);
  j += length;
  for (;;) {
    const rest = src.slice(j);
    const space = /^\s*/.exec(rest)![0].length;
    const n = NUMBER.exec(rest.slice(space));
    if (!n) break;
    const unit = unitAt(rest.slice(space + n[0].length), true);
    if (!unit || !isTimeKey(unit.key) || unit.pow !== 1) break;
    seconds += Number(n[0]) * factorOf([{ key: unit.key, pow: 1 }]);
    j += space + n[0].length + unit.length;
  }
  return { seconds, end: j };
}

/**
 * Units after a number: "kg", "g/L", "km/h", "m/s^2", "/h", " per hour", " an hour".
 * A "/" only joins a unit when nothing separates them ("$100/h"), so "$100 / h" still
 * divides by a variable called h.
 */
function readUnits(src: string, j: number): { terms: Term[]; end: number } | null {
  const terms: Term[] = [];
  const first = unitAt(src.slice(j));
  if (first) {
    terms.push({ key: first.key, pow: first.pow });
    j += first.length;
  }
  for (;;) {
    const sep = /^(\/|\s*per\s+|\s+an?\s+)/.exec(src.slice(j));
    if (!sep) break;
    const unit = unitAt(src.slice(j + sep[0].length));
    if (!unit) break;
    if (/an?\s/.test(sep[0]) && !isTimeKey(unit.key)) break; // "$5 a day", not "5 a g"
    terms.push({ key: unit.key, pow: -unit.pow });
    j += sep[0].length + unit.length;
  }
  return terms.length ? { terms, end: j } : null;
}

/** Splits one line of input into tokens. Positions are offsets into `src`. */
export function lex(src: string, offset = 0): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let cur: { symbol: string; at: number } | null = null; // a $ waiting for its number
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (CURRENCY.test(c)) {
      cur = { symbol: c, at: i };
      i++;
      continue;
    }
    const pending = cur;
    cur = null;
    const start = pending && /[0-9.]/.test(c) ? pending.at : i;
    const clock = /[0-9]/.test(c) ? readClock(src.slice(i)) : null;
    if (clock) {
      const end = i + clock.length;
      tokens.push({ type: "num", text: src.slice(i, end), value: clock.seconds, clock: true, start: start + offset, end: end + offset });
      i = end;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      // 1,200.50 · .5 · 2.5k · 1.2M · 1e3 · 1h30m · 200ml · $24.50/h
      let j = i;
      while (j < src.length) {
        if (/[0-9]/.test(src[j])) j++;
        // A comma counts as a thousands separator only before exactly 3 digits,
        // so max(1,2) still reads as two arguments.
        else if (src[j] === "," && j > i && /^[0-9]{3}(?![0-9])/.test(src.slice(j + 1))) j++;
        else break;
      }
      if (src[j] === ".") {
        j++;
        while (j < src.length && /[0-9]/.test(src[j])) j++;
      }
      if (/[eE]/.test(src[j] ?? "") && /[0-9]/.test(src[j + 1] ?? "")) {
        j++;
        while (j < src.length && /[0-9]/.test(src[j])) j++;
      }
      const raw = src.slice(i, j).replace(/,/g, "");
      if (raw === "." || raw === "") throw new CalcError(`Unexpected "${c}"`);
      let value = Number(raw);
      if (Number.isNaN(value)) throw new CalcError(`Bad number "${src.slice(i, j)}"`);
      const terms: Term[] = pending ? [{ key: pending.symbol, pow: 1 }] : [];
      const time = readTime(src, value, j);
      if (time) {
        value = time.seconds;
        terms.push({ key: TIME, pow: 1 });
        j = time.end;
      } else {
        const suffix = src[j];
        if (suffix && /[kKM]/.test(suffix) && !/[A-Za-z0-9_]/.test(src[j + 1] ?? "")) {
          value *= suffix === "M" ? 1e6 : 1e3;
          j++;
        }
      }
      // More units: 200ml, 3 g/L, $24.50/h, 8h/day
      const more = readUnits(src, j);
      if (more) {
        value *= factorOf(more.terms);
        terms.push(...more.terms);
        j = more.end;
      }
      tokens.push({ type: "num", text: src.slice(start, j), value, unit: mergeTerms(terms), start: start + offset, end: j + offset });
      i = j;
      continue;
    }
    if (IDENT_START.test(c)) {
      let j = i + 1;
      while (j < src.length && IDENT_CHAR.test(src[j])) j++;
      tokens.push({ type: "ident", text: src.slice(i, j), start: start + offset, end: j + offset });
      i = j;
      continue;
    }
    if (OPS.includes(c)) {
      const op = c === "×" ? "*" : c === "÷" ? "/" : c;
      tokens.push({ type: "op", text: op, start: start + offset, end: i + 1 + offset });
      i++;
      continue;
    }
    const simple: Record<string, TokenType> = { "%": "pct", "(": "lparen", ")": "rparen", ",": "comma" };
    if (simple[c]) {
      tokens.push({ type: simple[c], text: c, start: start + offset, end: i + 1 + offset });
      i++;
      continue;
    }
    throw new CalcError(`Unexpected "${c}"`);
  }
  return tokens;
}
