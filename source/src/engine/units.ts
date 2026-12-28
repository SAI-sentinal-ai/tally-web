/**
 * Units: lengths, areas, volumes, masses, times and money, with their size in SI base units
 * (metre, kilogram, second; litres are 0.001 m³). A value keeps the units it was written in
 * (`terms`) so 200ml shows as 200 ml, and is converted only when asked: 4kg in g.
 */

/** Powers of the base dimensions: L length, M mass, T time, and one per currency symbol. */
export type Dims = Record<string, number>;

interface UnitDef {
  /** How it's shown: "kg", "m²", "min" */
  label: string;
  dims: Dims;
  /** Size in SI base units */
  factor: number;
}

/** One unit in a value's unit, raised to a power: g/L is [g^1, L^-1]. */
export interface Term {
  key: string;
  pow: number;
}
export type Unit = Term[];

/** A time written as 1h30m, 90min or 7am to 6pm: shown as "1h 30min", and per hour in rates. */
export const TIME = "time";

const L = { L: 1 };
const L2 = { L: 2 };
const L3 = { L: 3 };
const M = { M: 1 };
const T = { T: 1 };

const DEFS: Record<string, UnitDef> = {
  // Length
  um: { label: "µm", dims: L, factor: 1e-6 },
  mm: { label: "mm", dims: L, factor: 1e-3 },
  cm: { label: "cm", dims: L, factor: 1e-2 },
  m: { label: "m", dims: L, factor: 1 },
  km: { label: "km", dims: L, factor: 1e3 },
  inch: { label: "inch", dims: L, factor: 0.0254 },
  ft: { label: "ft", dims: L, factor: 0.3048 },
  yd: { label: "yd", dims: L, factor: 0.9144 },
  mi: { label: "mi", dims: L, factor: 1609.344 },
  // Area
  mm2: { label: "mm²", dims: L2, factor: 1e-6 },
  cm2: { label: "cm²", dims: L2, factor: 1e-4 },
  m2: { label: "m²", dims: L2, factor: 1 },
  km2: { label: "km²", dims: L2, factor: 1e6 },
  ha: { label: "ha", dims: L2, factor: 1e4 },
  acre: { label: "acre", dims: L2, factor: 4046.8564224 },
  // Volume
  ml: { label: "ml", dims: L3, factor: 1e-6 },
  cl: { label: "cl", dims: L3, factor: 1e-5 },
  L: { label: "L", dims: L3, factor: 1e-3 },
  cm3: { label: "cm³", dims: L3, factor: 1e-6 },
  m3: { label: "m³", dims: L3, factor: 1 },
  tsp: { label: "tsp", dims: L3, factor: 5e-6 },
  tbsp: { label: "tbsp", dims: L3, factor: 15e-6 },
  cup: { label: "cup", dims: L3, factor: 250e-6 },
  // Mass
  mg: { label: "mg", dims: M, factor: 1e-6 },
  g: { label: "g", dims: M, factor: 1e-3 },
  kg: { label: "kg", dims: M, factor: 1 },
  tonne: { label: "tonne", dims: M, factor: 1e3 },
  oz: { label: "oz", dims: M, factor: 0.028349523125 },
  lb: { label: "lb", dims: M, factor: 0.45359237 },
  // Time
  s: { label: "s", dims: T, factor: 1 },
  min: { label: "min", dims: T, factor: 60 },
  h: { label: "h", dims: T, factor: 3600 },
  d: { label: "d", dims: T, factor: 86400 },
  wk: { label: "wk", dims: T, factor: 604800 },
  [TIME]: { label: "h", dims: T, factor: 3600 },
  // Money: each currency is its own dimension, so $ and € never mix
  $: { label: "$", dims: { $: 1 }, factor: 1 },
  "€": { label: "€", dims: { "€": 1 }, factor: 1 },
  "£": { label: "£", dims: { "£": 1 }, factor: 1 },
  "¥": { label: "¥", dims: { "¥": 1 }, factor: 1 },
};

/** Written forms. Lower-case m is metres; minutes are min (or m straight after hours: 1h30m). */
const ALIASES: Record<string, string> = {
  µm: "um", um: "um", micron: "um", microns: "um",
  mm: "mm", millimetre: "mm", millimetres: "mm", millimeter: "mm", millimeters: "mm",
  cm: "cm", centimetre: "cm", centimetres: "cm", centimeter: "cm", centimeters: "cm",
  m: "m", metre: "m", metres: "m", meter: "m", meters: "m",
  km: "km", kilometre: "km", kilometres: "km", kilometer: "km", kilometers: "km",
  inch: "inch", inches: "inch", ft: "ft", foot: "ft", feet: "ft", yd: "yd", yard: "yd", yards: "yd",
  mi: "mi", mile: "mi", miles: "mi",
  mm2: "mm2", "mm²": "mm2", cm2: "cm2", "cm²": "cm2", m2: "m2", "m²": "m2", sqm: "m2",
  km2: "km2", "km²": "km2", ha: "ha", hectare: "ha", hectares: "ha", acre: "acre", acres: "acre",
  ml: "ml", mL: "ml", millilitre: "ml", millilitres: "ml", milliliter: "ml", milliliters: "ml",
  cl: "cl", L: "L", l: "L", litre: "L", litres: "L", liter: "L", liters: "L",
  cm3: "cm3", "cm³": "cm3", cc: "cm3", m3: "m3", "m³": "m3",
  tsp: "tsp", tbsp: "tbsp", cup: "cup", cups: "cup",
  mg: "mg", g: "g", gram: "g", grams: "g", kg: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg",
  tonne: "tonne", tonnes: "tonne", oz: "oz", lb: "lb", lbs: "lb",
  s: "s", sec: "s", secs: "s", second: "s", seconds: "s",
  min: "min", mins: "min", minute: "min", minutes: "min",
  h: "h", hr: "h", hrs: "h", hour: "h", hours: "h",
  d: "d", day: "d", days: "d", wk: "wk", week: "wk", weeks: "wk",
};

/** The unit a word names, if any: "kg", "Litres", "m²". */
export function unitKey(word: string): string | undefined {
  if (ALIASES[word]) return ALIASES[word];
  // KG, Kg, Litres... but a lone capital letter isn't lowered (M is million, L is litres).
  return word.length > 1 ? ALIASES[word.toLowerCase()] : undefined;
}

export const isTimeKey = (key: string) => DEFS[key]?.dims === T;

export function dimsOf(unit: Unit | undefined): Dims {
  const out: Dims = {};
  for (const t of unit ?? [])
    for (const [d, p] of Object.entries(DEFS[t.key].dims)) out[d] = (out[d] ?? 0) + p * t.pow;
  for (const d of Object.keys(out)) if (out[d] === 0) delete out[d];
  return out;
}

export const factorOf = (unit: Unit | undefined) =>
  (unit ?? []).reduce((f, t) => f * DEFS[t.key].factor ** t.pow, 1);

export function sameDims(a: Unit | undefined, b: Unit | undefined): boolean {
  const da = dimsOf(a);
  const db = dimsOf(b);
  const keys = new Set([...Object.keys(da), ...Object.keys(db)]);
  return [...keys].every((k) => (da[k] ?? 0) === (db[k] ?? 0));
}

export const hasUnit = (unit: Unit | undefined): unit is Unit => !!unit && unit.length > 0;

/** Just a currency: $120, not $/h. */
export function currencyOf(unit: Unit | undefined): string | undefined {
  if (unit?.length !== 1 || unit[0].pow !== 1) return undefined;
  const k = unit[0].key;
  return "$€£¥".includes(k) ? k : undefined;
}

/** Combines terms with the same unit: kg·kg → kg², h·h⁻¹ → nothing. */
export function mergeTerms(terms: Term[]): Unit | undefined {
  const out: Term[] = [];
  for (const t of terms) {
    const same = out.find((o) => o.key === t.key);
    if (same) same.pow += t.pow;
    else out.push({ ...t });
  }
  const kept = out.filter((t) => t.pow !== 0);
  return kept.length ? kept : undefined;
}

/**
 * The unit of a × b (or a ÷ b with sign -1). Units that measure the same thing cancel, so
 * 200ml × 3 g/L is in g and 40kg / 200g is a plain number.
 */
export function multiply(a: Unit | undefined, b: Unit | undefined, sign = 1): Unit | undefined {
  const terms = mergeTerms([...(a ?? []), ...(b ?? []).map((t) => ({ key: t.key, pow: t.pow * sign }))]);
  if (!terms) return undefined;
  const scaled = (t: Term) => Object.entries(DEFS[t.key].dims).map(([d, p]) => `${d}${p * t.pow}`).sort().join();
  for (let i = 0; i < terms.length; i++)
    for (let j = i + 1; j < terms.length; j++) {
      const neg = { key: terms[j].key, pow: -terms[j].pow };
      if (scaled(terms[i]) === scaled(neg)) {
        terms.splice(j, 1);
        terms.splice(i, 1);
        i = -1;
        break;
      }
    }
  return terms.length ? terms : undefined;
}

export const power = (unit: Unit | undefined, n: number): Unit | undefined =>
  unit && mergeTerms(unit.map((t) => ({ key: t.key, pow: t.pow * n })));

const SUPER: Record<string, string> = { "2": "²", "3": "³" };
function termText(t: Term, pow = t.pow): string {
  const label = DEFS[t.key].label;
  return pow === 1 ? label : label + (SUPER[String(pow)] ?? `^${pow}`);
}

/** "g/L", "km/h", "kg·m/s²". `skip` leaves out a leading currency (shown before the number). */
export function unitText(unit: Unit, skipCurrency = false): string {
  const top = unit.filter((t) => t.pow > 0 && !(skipCurrency && currencyKey(t)));
  const bottom = unit.filter((t) => t.pow < 0);
  const num = top.map((t) => termText(t)).join("·");
  const den = bottom.map((t) => termText(t, -t.pow)).join("·");
  return den ? `${num}/${den}` : num;
}

const currencyKey = (t: Term) => t.pow === 1 && "$€£¥".includes(t.key);
/** The currency written before the number, as in $24.50/h. */
export const leadingCurrency = (unit: Unit) => unit.find(currencyKey)?.key;

/** How a mismatched unit is named in errors: "kg", "a time", "a plain number". */
export function describeUnit(unit: Unit | undefined): string {
  if (!hasUnit(unit)) return "a plain number";
  if (unit.length === 1 && unit[0].key === TIME) return "a time";
  return unitText(unit);
}
