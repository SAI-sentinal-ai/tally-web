import { CalcError, lex, Token } from "./lexer";
import { Node, parse } from "./parser";
import { clock, formatValue, num, pct, time, Value } from "./format";
import { currencyOf, describeUnit, factorOf, hasUnit, multiply, power, sameDims, TIME, unitKey, unitText } from "./units";

export type SpanClass = "num" | "var" | "unknown" | "fn" | "kw" | "comment" | "label" | "assign";
export interface Span {
  start: number;
  end: number;
  cls: SpanClass;
}

export interface LineResult {
  kind: "blank" | "comment" | "value" | "error" | "function";
  value?: Value;
  error?: string;
  assigned?: string;
  /** Set when the line defines a formula: name(a, b) = ... */
  fn?: UserFn;
  /** Set on a goal-seek line: the variable whose value was worked out. */
  solvedFor?: string;
  /** Extra explanation for the status bar. */
  note?: string;
  spans: Span[];
}

export type Scope = Map<string, Value>;

/** A formula the user defined, e.g. profit_margin(cost, price) = (price - cost) / price */
export interface UserFn {
  name: string;
  params: string[];
  body: Node;
  /** The body as typed, for autocomplete and hints. */
  source: string;
}
export type FnScope = Map<string, UserFn>;

interface Ctx {
  scope: Scope;
  fns: FnScope;
  depth: number;
  prev?: Value;
  /** The running total for "sum": amounts since the last blank line, in the first one's units. */
  block?: Value;
  lineValues: (Value | undefined)[];
  /** 0-based index of the line being evaluated. */
  lineNo: number;
  /** Parsed expression and its text for each value line, so goal seek can refer back to them. */
  lineTrees: (Node | undefined)[];
  lineSources: (string | undefined)[];
  /** While goal seek re-runs the sheet, this variable is pinned to a trial value. */
  override?: { name: string; value: Value };
  /** Re-run lines [0, upTo) with a variable pinned; undefined while already re-running. */
  rerun?: (upTo: number, override: { name: string; value: Value }) => Ctx;
}

const RESERVED = new Set(["ans", "prev", "of", "as", "to", "after"]);
const LINE_REF = /^line(\d+)$/;
const DEFAULT_GST = 0.15;

type Fn = (args: Value[], ctx: Ctx) => Value;

const fail = (msg: string): never => {
  throw new CalcError(msg);
};

function arity(name: string, args: Value[], min: number, max = min) {
  if (args.length < min || args.length > max)
    fail(`${name}() takes ${min === max ? min : `${min}-${max}`} argument${max === 1 ? "" : "s"}`);
}

/** "a %", "kg", "a time"... for error messages. */
function describe(v: Value): string {
  if (v.kind === "pct") return "a %";
  if (v.kind === "clock") return "a time of day";
  return describeUnit(v.unit);
}

const ONE_TIME = [{ key: TIME, pow: 1 }];
const isPlain = (v: Value) => v.kind === "num" && !hasUnit(v.unit);
const isTime = (v: Value) => v.kind === "num" && hasUnit(v.unit) && sameDims(v.unit, ONE_TIME);
const isMoney = (v: Value) => v.kind === "num" && !!currencyOf(v.unit);

/**
 * Whether two amounts can be added: the same kind of unit (4kg + 500g, 1h + 30min), or money
 * and a plain number ($120 + 45, since amounts are often typed without the $).
 */
function compatible(a: Value, b: Value): boolean {
  if (a.kind !== "num" || b.kind !== "num") return false;
  return sameDims(a.unit, b.unit) || (isPlain(a) && isMoney(b)) || (isMoney(a) && isPlain(b));
}
/** The unit of a sum of compatible amounts: the first one's, unless it had none. */
const unitOfSum = (a: Value, b: Value) => (hasUnit(a.unit) ? a.unit : b.unit);

function needPlain(name: string, v: Value): number {
  if (!isPlain(v)) fail(`${name}() expects a plain number, not ${describe(v)}`);
  return v.v;
}

function needAmount(name: string, v: Value): Value {
  if (v.kind !== "num") fail(`${name}() expects an amount, not ${describe(v)}`);
  return v;
}

/** Cost and price for markup() and margin(): numbers, or amounts in the same units. */
function costAndPrice(name: string, args: Value[]): [number, number] {
  arity(name, args, 2);
  const [cost, price] = [needAmount(name, args[0]), needAmount(name, args[1])];
  if (!compatible(cost, price)) fail(`${name}() needs cost and price in the same units`);
  return [cost.v, price.v];
}

/** Accepts 30% or plain 30 (taken as 30%). */
function asFraction(v: Value): number {
  return v.kind === "pct" ? v.v : v.v / 100;
}

/**
 * round/ceil/floor work in the units the value is shown in (round(1.234 kg, 1) is 1.2 kg).
 * On a % they work in percent points, so round(63.93%) is 64%.
 */
function rounder(name: string, f: (x: number) => number): Fn {
  return (args) => {
    arity(name, args, 1, 2);
    const dp = args[1] ? needPlain(name, args[1]) : 0;
    const m = 10 ** dp;
    const [x] = args;
    if (x.kind === "pct") return pct(f(x.v * 100 * m) / m / 100);
    if (x.kind !== "num") fail(`${name}() can't round ${describe(x)}`);
    if (isTime(x) && x.unit![0].key === TIME) fail(`For times use roundto, e.g. roundto(x, 15min)`);
    const shown = factorOf(x.unit);
    return { ...x, v: (f((x.v / shown) * m) / m) * shown };
  };
}

function stepper(name: string, f: (x: number) => number): Fn {
  return (args) => {
    arity(name, args, 2);
    const [x, step] = args;
    // roundto(price, 5) · roundto(timeTaken, 15min) · roundto(weight, 0.5) in the weight's units
    if (x.kind !== "num" || step.kind !== "num") fail(`${name}() needs two amounts`);
    let size = step.v;
    if (isPlain(step) && hasUnit(x.unit)) {
      if (isTime(x)) fail(`${name}() needs a time step, e.g. ${name}(x, 15min)`);
      size = step.v * factorOf(x.unit);
    } else if (!compatible(x, step)) fail(`${name}() needs a step in the same units as ${describe(x)}`);
    if (size === 0) fail("Step can't be 0");
    return { ...x, v: f(x.v / size) * size };
  };
}

function aggregate(name: string, f: (xs: number[]) => number): Fn {
  return (args) => {
    if (args.length === 0) fail(`${name}() needs at least one value`);
    const [first] = args;
    const other = args.find((a) => a.kind !== first.kind || (a.kind === "num" && !compatible(a, first)));
    if (other) fail(`${name}() can't mix ${describe(first)} and ${describe(other)}`);
    const unit = args.find((a) => hasUnit(a.unit))?.unit;
    return { ...first, v: f(args.map((a) => a.v)), ...(unit ? { unit } : {}) };
  };
}

function gstRate(ctx: Ctx): number {
  const g = ctx.scope.get("gst");
  return g?.kind === "pct" ? g.v : DEFAULT_GST;
}

export const FUNCTIONS: Record<string, Fn> = {
  round: rounder("round", Math.round),
  ceil: rounder("ceil", Math.ceil),
  floor: rounder("floor", Math.floor),
  roundto: stepper("roundto", Math.round),
  ceilto: stepper("ceilto", Math.ceil),
  floorto: stepper("floorto", Math.floor),
  abs: (a) => (arity("abs", a, 1), { ...a[0], v: Math.abs(a[0].v) }),
  sqrt: (a) => {
    arity("sqrt", a, 1);
    const x = needAmount("sqrt", a[0]);
    if (x.unit?.some((t) => t.pow % 2)) fail(`Can't take the square root of ${describe(x)}`);
    return num(Math.sqrt(x.v), power(x.unit, 0.5)); // sqrt(9 m^2) is 3 m
  },
  min: aggregate("min", (xs) => Math.min(...xs)),
  max: aggregate("max", (xs) => Math.max(...xs)),
  sum: aggregate("sum", (xs) => xs.reduce((s, x) => s + x, 0)),
  avg: aggregate("avg", (xs) => xs.reduce((s, x) => s + x, 0) / xs.length),
  // Pricing
  markup: (a) => {
    const [cost, price] = costAndPrice("markup", a);
    if (cost === 0) fail("Cost is 0");
    return pct((price - cost) / cost);
  },
  margin: (a) => {
    const [cost, price] = costAndPrice("margin", a);
    if (price === 0) fail("Price is 0");
    return pct((price - cost) / price);
  },
  price_for_margin: (a) => {
    arity("price_for_margin", a, 2);
    const m = asFraction(a[1]);
    if (m >= 1) fail("Margin must be under 100%");
    const cost = needAmount("price_for_margin", a[0]);
    return { ...cost, v: cost.v / (1 - m) };
  },
  incgst: (a, ctx) => {
    arity("incgst", a, 1);
    const x = needAmount("incgst", a[0]);
    return { ...x, v: x.v * (1 + gstRate(ctx)) };
  },
  exgst: (a, ctx) => {
    arity("exgst", a, 1);
    const x = needAmount("exgst", a[0]);
    return { ...x, v: x.v / (1 + gstRate(ctx)) };
  },
  gstof: (a, ctx) => {
    arity("gstof", a, 1);
    const x = needAmount("gstof", a[0]);
    return { ...x, v: x.v - x.v / (1 + gstRate(ctx)) };
  },
};

/** One-line descriptions of the built-in functions, for autocomplete and hints. */
export const BUILTIN_SIGNATURES: Record<string, string> = {
  round: "round(x, decimals?)",
  ceil: "ceil(x, decimals?): round up",
  floor: "floor(x, decimals?): round down",
  roundto: "roundto(x, step), e.g. roundto(x, 5)",
  ceilto: "ceilto(x, step): round up to a step",
  floorto: "floorto(x, step): round down to a step",
  abs: "abs(x)",
  sqrt: "sqrt(x)",
  min: "min(a, b, ...)",
  max: "max(a, b, ...)",
  sum: "sum(a, b, ...)",
  avg: "avg(a, b, ...)",
  markup: "markup(cost, price): % markup on cost",
  margin: "margin(cost, price): % margin on price",
  price_for_margin: "price_for_margin(cost, margin%)",
  incgst: "incgst(x): add GST",
  exgst: "exgst(x): remove GST",
  gstof: "gstof(x): the GST part of an inclusive price",
};

/**
 * Arithmetic. Units multiply and divide the way they do on paper (40kg / 200ml is
 * 0.2 kg/ml; 7h × $24.50/h is $171.50) and cancel when they measure the same thing
 * (8h / 1min is 480). A % scales whatever it's applied to (120 + 15%, 1h + 10%).
 */
function binary(op: string, a: Value, b: Value): Value {
  const A = a.v;
  const B = b.v;
  if (op === "after") op = "-"; // pay after tax
  if (op === "to") {
    // 7am to 6pm -> 11h · 10pm to 6am -> 8h (past midnight)
    if (a.kind !== "clock" || b.kind !== "clock") return fail('"to" goes between two times of day, e.g. 7am to 6pm');
    return time((((B - A) % 86400) + 86400) % 86400);
  }
  if (a.kind === "clock" || b.kind === "clock") {
    // Times of day: 6pm - 7am -> 11h · 7am + 8h30m -> 3:30pm · 6pm - 30min -> 5:30pm
    if (op === "-" && a.kind === "clock" && b.kind === "clock") return time((((A - B) % 86400) + 86400) % 86400);
    if (op === "-" && a.kind === "clock" && isTime(b)) return clock(A - B);
    if (op === "+" && a.kind === "clock" && isTime(b)) return clock(A + B);
    if (op === "+" && isTime(a) && b.kind === "clock") return clock(A + B);
    if (op === "+" && a.kind === "clock" && b.kind === "clock")
      return fail("Can't add two times of day. For the time between, write 7am to 6pm");
    return fail("Can't use a time of day that way. Try 7am to 6pm, or 7am + 2h");
  }
  switch (op) {
    case "+":
    case "-": {
      const s = op === "+" ? 1 : -1;
      if (a.kind === "pct" && b.kind === "pct") return pct(A + s * B);
      if (b.kind === "pct") return { ...a, v: A * (1 + s * B) }; // 120 + 15% -> 138
      if (a.kind === "pct") {
        if (op === "+") return { ...b, v: B * (1 + A) }; // 15% + 120 -> 138
        return fail(`Can't subtract ${describe(b)} from a %`);
      }
      if (compatible(a, b)) return num(A + s * B, unitOfSum(a, b));
      if (isPlain(a) || isPlain(b))
        return fail(isTime(a) || isTime(b) ? "Give both sides a unit, e.g. 1h + 30min" : "Give both sides a unit, e.g. 4kg + 500g");
      return fail(`Can't ${op === "+" ? "add" : "subtract"} ${describe(a)} and ${describe(b)}`);
    }
    case "*": {
      if (a.kind === "pct" && b.kind === "pct") return pct(A * B);
      if (a.kind === "pct") return { ...b, v: A * B }; // 15% * 1h
      if (b.kind === "pct") return { ...a, v: A * B }; // 120 * 15%
      // 7h * $24.50: almost always an hourly rate written without its "/h".
      if ((isTime(a) && isMoney(b)) || (isMoney(a) && isTime(b))) {
        const m = formatValue(isMoney(a) ? a : b);
        return fail(`If ${m} is per hour, write it as ${m}/h`);
      }
      return num(A * B, multiply(a.unit, b.unit));
    }
    case "/": {
      if (B === 0) return fail("Division by zero");
      if (a.kind === "pct" && b.kind === "pct") return num(A / B);
      if (a.kind === "pct" && isPlain(b)) return pct(A / B);
      if (b.kind === "pct") return { ...a, v: A / B }; // 18 / 15% -> 120
      if (a.kind === "pct") return fail(`Can't divide a % by ${describe(b)}`);
      return num(A / B, multiply(a.unit, b.unit, -1));
    }
    case "of":
      if (a.kind === "pct") return b.kind === "pct" ? pct(A * B) : { ...b, v: A * B };
      if (isPlain(a) && isPlain(b)) return num(A * B);
      return fail(`Can't take ${describe(a)} of ${describe(b)}`);
    case "^": {
      if (!isPlain(b)) return fail("A power must be a plain number");
      if (a.kind !== "num") return fail(`Can't raise ${describe(a)} to a power`);
      if (hasUnit(a.unit) && !Number.isInteger(B)) return fail("A unit can only be raised to a whole power");
      return num(A ** B, power(a.unit, B));
    }
  }
  return fail(`Unknown operator ${op}`);
}

function evalNode(n: Node, ctx: Ctx): Value {
  switch (n.t) {
    case "num":
      return n.clock ? clock(n.v) : num(n.v, n.unit);
    case "neg": {
      const v = evalNode(n.e, ctx);
      return { ...v, v: -v.v };
    }
    case "pct": {
      const v = evalNode(n.e, ctx);
      if (!isPlain(v)) fail(v.kind === "pct" ? "Already a %" : `Can't make ${describe(v)} a %`);
      return pct(v.v / 100);
    }
    case "asPct": {
      const v = evalNode(n.e, ctx);
      if (!n.of) {
        if (v.kind === "pct") return v;
        if (!isPlain(v)) fail(`Can't show ${describe(v)} as a %`);
        return pct(v.v);
      }
      // 30 as % of 120 · 30min as % of 1h · 200g as % of 1kg
      const of = evalNode(n.of, ctx);
      if (v.kind !== "num" || of.kind !== "num" || !compatible(v, of)) fail('"as % of" needs two amounts in the same units');
      if (of.v === 0) fail("Division by zero");
      return pct(v.v / of.v);
    }
    case "convert": {
      // 4kg in g · timeTaken in min · 40kg / 800ml in g/L
      const v = evalNode(n.e, ctx);
      const target = unitText(n.unit);
      if (v.kind !== "num") return fail(`Can't show ${describe(v)} in ${target}`);
      if (!hasUnit(v.unit)) return fail(`${formatValue(v)} has no unit to convert. Give it one, e.g. 4kg in g`);
      if (!sameDims(v.unit, n.unit)) return fail(`Can't show ${describe(v)} in ${target}: they measure different things`);
      return { ...v, unit: n.unit };
    }
    case "bin":
      return binary(n.op, evalNode(n.l, ctx), evalNode(n.r, ctx));
    case "call": {
      const user = ctx.fns.get(n.name);
      if (user) return callUser(user, n.args.map((a) => evalNode(a, ctx)), ctx);
      const f = FUNCTIONS[n.name];
      if (!f) fail(`Unknown function ${n.tok.text}()`);
      return f(n.args.map((a) => evalNode(a, ctx)), ctx);
    }
    case "var":
      return lookup(n.name, n.tok.text, ctx);
  }
}

/**
 * Inputs are bound on top of the caller's variables, so a formula can also use
 * variables from the sheet it's called in (e.g. with_freight(x) = x + freight).
 */
function callUser(fn: UserFn, args: Value[], ctx: Ctx): Value {
  if (args.length !== fn.params.length)
    fail(`${fn.name}() takes ${fn.params.length} input${fn.params.length === 1 ? "" : "s"}`);
  if (ctx.depth > 40) fail(`${fn.name}() calls itself too deeply`);
  const scope = new Map(ctx.scope);
  fn.params.forEach((p, i) => scope.set(p, args[i]));
  return evalNode(fn.body, { ...ctx, scope, depth: ctx.depth + 1 });
}

function lookup(name: string, original: string, ctx: Ctx): Value {
  if (name === "ans" || name === "prev") return ctx.prev ?? fail("No previous result");
  const v = ctx.scope.get(name);
  if (v) return v;
  if (name === "sum" || name === "total") return ctx.block ?? num(0);
  const m = LINE_REF.exec(name);
  if (m) return ctx.lineValues[+m[1]] ?? fail(`Line ${m[1]} has no value`);
  return fail(`Unknown "${original}"`);
}

function isKeyword(name: string, scope: Scope): boolean {
  if (RESERVED.has(name) || LINE_REF.test(name)) return true;
  return (name === "sum" || name === "total") && !scope.has(name);
}

/** `lenient`: inside a formula body, names may come from the calling sheet, so don't flag them. */
function spansFor(tokens: Token[], scope: Scope, fns: FnScope, lenient = false): Span[] {
  // The unit after "in" or "as" (4kg in g/L) is a keyword, not variables.
  const isUnitTok = (t: Token | undefined) => t?.type === "ident" && !!unitKey(t.text);
  const unitWords = new Set<number>();
  tokens.forEach((t, i) => {
    if (t.type !== "ident" || !["in", "as"].includes(t.text.toLowerCase()) || !isUnitTok(tokens[i + 1])) return;
    unitWords.add(i);
    for (let j = i + 1; j < tokens.length; j++) {
      const u = tokens[j];
      const joiner = (u.type === "op" && "/*^".includes(u.text)) || (u.type === "ident" && u.text.toLowerCase() === "per");
      if (isUnitTok(u) || joiner) unitWords.add(j);
      else if (!(u.type === "num" && tokens[j - 1]?.text === "^")) break;
    }
  });
  return tokens.flatMap((tok, i): Span[] => {
    const at = { start: tok.start, end: tok.end };
    if (unitWords.has(i) && tok.type === "ident") return [{ ...at, cls: "kw" }];
    if (tok.type === "num") return [{ ...at, cls: "num" }];
    if (tok.type !== "ident") return [];
    const name = tok.text.toLowerCase();
    if (tokens[i + 1]?.type === "lparen")
      return [{ ...at, cls: FUNCTIONS[name] || fns.has(name) || lenient ? "fn" : "unknown" }];
    if (isKeyword(name, scope)) return [{ ...at, cls: "kw" }];
    return [{ ...at, cls: scope.has(name) || lenient ? "var" : "unknown" }];
  });
}

const LABEL = /^(\s*[^=:()\d][^=:()]*):(?!=)/;
const ASSIGN = /^(\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*)=/;
const FN_DEF = /^(\s*)([A-Za-z_][A-Za-z0-9_]*)\s*\(([^()]*)\)\s*=(?!=)/;
const IDENT = /^[a-z_][a-z0-9_]*$/;
const LEADING_OP = /^\s*[+*/^×÷]/;

function evalLine(line: string, ctx: Ctx): LineResult {
  const spans: Span[] = [];

  // Comments: a line starting with #, or anything after //
  let code = line;
  const hash = /^\s*#/.exec(line);
  const slashes = line.indexOf("//");
  const cut = hash ? hash.index : slashes;
  if (cut >= 0) {
    spans.push({ start: cut, end: line.length, cls: "comment" });
    code = line.slice(0, cut);
  }
  if (!code.trim()) return { kind: cut >= 0 ? "comment" : "blank", spans };

  // "for margin = 40% what should rrp be?"
  const goal = matchGoal(code, ctx);
  if (goal) return goalSeek(goal, spans, ctx);

  // "Tree cost: 120" -> the label is just text
  let offset = 0;
  const label = LABEL.exec(code);
  if (label) {
    spans.push({ start: 0, end: label[0].length, cls: "label" });
    offset = label[0].length;
  }

  // "profit_margin(cost, price) = (price - cost) / price"
  const def = FN_DEF.exec(code.slice(offset));
  if (def) return defineFn(code, offset, def, spans, ctx);

  // "tree = 120"
  let assigned: string | undefined;
  const assign = ASSIGN.exec(code.slice(offset));
  if (assign) {
    const nameStart = offset + assign[1].length;
    assigned = assign[2].toLowerCase();
    spans.push({ start: nameStart, end: nameStart + assign[2].length, cls: "assign" });
    offset += assign[0].length;
  }

  const result = (r: Omit<LineResult, "spans">): LineResult => ({
    ...r,
    spans: [...spans, ...tokenSpans].sort((a, b) => a.start - b.start),
  });
  let tokenSpans: Span[] = [];
  try {
    if (assigned && (RESERVED.has(assigned) || LINE_REF.test(assigned)))
      fail(`"${assigned}" is a reserved word`);
    let tokens = lex(code.slice(offset), offset);
    tokenSpans = spansFor(tokens, ctx.scope, ctx.fns);
    if (!tokens.length) fail("Missing value");
    // "+ gst" or "* 2" carries on from the previous result
    let tree: Node;
    if (LEADING_OP.test(code.slice(offset))) {
      const ansTok: Token = { type: "ident", text: "ans", start: offset, end: offset };
      tokens = [ansTok, ...tokens];
    }
    tree = parse(tokens);
    ctx.lineTrees[ctx.lineNo] = tree;
    ctx.lineSources[ctx.lineNo] = code.slice(offset).trim();
    const value = evalNode(tree, ctx);
    if (!Number.isFinite(value.v)) fail("Result is not a finite number");
    if (assigned) {
      // During goal seek the variable being solved keeps its trial value.
      const pinned = ctx.override?.name === assigned ? ctx.override.value : value;
      ctx.scope.set(assigned, pinned);
    }
    return result({ kind: "value", value, assigned });
  } catch (e) {
    if (!(e instanceof CalcError)) throw e;
    return result({ kind: "error", error: e.message, assigned });
  }
}

function defineFn(code: string, offset: number, def: RegExpExecArray, spans: Span[], ctx: Ctx): LineResult {
  const nameStart = offset + def[1].length;
  const name = def[2].toLowerCase();
  spans.push({ start: nameStart, end: nameStart + def[2].length, cls: "fn" });
  // Highlight each input name inside the brackets.
  const params: string[] = [];
  let at = offset + def[0].indexOf("(") + 1;
  for (const part of def[3].split(",")) {
    const trimmed = part.trim();
    if (trimmed) {
      const start = at + part.indexOf(trimmed);
      spans.push({ start, end: start + trimmed.length, cls: "var" });
      params.push(trimmed.toLowerCase());
    }
    at += part.length + 1;
  }
  const bodyStart = offset + def[0].length;
  const source = code.slice(bodyStart).trim();
  let bodySpans: Span[] = [];
  const sorted = () => [...spans, ...bodySpans].sort((a, b) => a.start - b.start);
  try {
    if (RESERVED.has(name) || LINE_REF.test(name)) fail(`"${name}" is a reserved word`);
    for (const p of params) {
      if (!IDENT.test(p)) fail(`"${p}" isn't a valid input name`);
      if (RESERVED.has(p)) fail(`"${p}" is a reserved word`);
    }
    if (new Set(params).size !== params.length) fail("Each input needs a different name");
    const tokens = lex(code.slice(bodyStart), bodyStart);
    bodySpans = spansFor(tokens, ctx.scope, ctx.fns, true);
    if (!tokens.length) fail("Missing formula after =");
    const fn: UserFn = { name, params, body: parse(tokens), source };
    ctx.fns.set(name, fn);
    return { kind: "function", fn, spans: sorted() };
  } catch (e) {
    if (!(e instanceof CalcError)) throw e;
    return { kind: "error", error: e.message, spans: sorted() };
  }
}

// ---------- goal seek ----------

interface Goal {
  code: string;
  target: { text: string; start: number };
  want: { text: string; start: number };
  name: { text: string; start: number };
  /** Ranges of filler words ("for", "what should", "be") to highlight. */
  words: [number, number][];
}

/**
 * A question is a line with an equation and some words around it:
 *   if yearspend = 1000 how many coffee?   ·   for margin = 40% what should price be?
 *   how many oranges if oranges * orange_cost = budget   ·   solve rrp: margin(cost, rrp) = 40%
 * There are no fixed phrasings. The equation is the longest sum on each side of the "=",
 * the other words are just words, and the unknown is the one among them that the sheet
 * knows or the equation uses (or, failing that, the last one, for a new name like "oranges").
 */
const QUESTION_WORDS = /\b(?:how|what|whats|solve|find|when|if|for)\b|\?\s*$/i;
/** Words that are never the unknown. */
const FILLER = new Set(
  ("how many much what whats is are be should would will must do does did need needs to have has can could " +
    "i we you it they buy get make give for if when where so that then solve find the a an and there of in " +
    "was were want wants")
    .split(" "),
);
const WORD = /[A-Za-z_][A-Za-z0-9_']*/g;

function parses(text: string): boolean {
  try {
    const tokens = lex(text);
    if (!tokens.length) return false;
    parse(tokens);
    return true;
  } catch {
    return false;
  }
}

function matchGoal(code: string, ctx: Ctx): Goal | null {
  const eq = /==?/.exec(code);
  if (!eq) return null;
  const left = code.slice(0, eq.index);
  const rightStart = eq.index + eq[0].length;
  const right = code.slice(rightStart);

  // The longest sum that ends at the "=", and the longest that starts after it.
  let targetAt = -1;
  for (let i = 0; i < left.length && targetAt < 0; i++)
    if (!/\s/.test(left[i]) && (i === 0 || /[\s:,]/.test(left[i - 1])) && parses(left.slice(i))) targetAt = i;
  let wantEnd = -1;
  for (let j = right.length; j > 0 && wantEnd < 0; j--)
    if ((j === right.length || /[\s,?]/.test(right[j])) && parses(right.slice(0, j))) wantEnd = j;
  if (targetAt < 0 || wantEnd < 0) return null;

  const before = left.slice(0, targetAt);
  const after = right.slice(wantEnd);
  if (!before.trim() && !after.trim()) return null; // just "x = 5"
  if (!QUESTION_WORDS.test(`${before} ${after}`)) return null; // "Tree cost: x = 5" is a label, not a question

  const words = [
    ...[...before.matchAll(WORD)].map((m) => ({ text: m[0], start: m.index! })),
    ...[...after.matchAll(WORD)].map((m) => ({ text: m[0], start: rightStart + wantEnd + m.index! })),
  ];
  const equation = `${left.slice(targetAt)} ${right.slice(0, wantEnd)}`.toLowerCase();
  const usedIn = (name: string) => new RegExp(`(?:^|[^A-Za-z0-9_])${name}(?![A-Za-z0-9_])`).test(equation);
  // A word the sheet knows counts even if it looks like filler ("a" can be a variable).
  const isName = (w: { text: string }) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(w.text);
  const known = words.filter((w) => isName(w) && (ctx.scope.has(w.text.toLowerCase()) || usedIn(w.text.toLowerCase())));
  const names = words.filter((w) => isName(w) && !FILLER.has(w.text.toLowerCase()));
  const name = known[known.length - 1] ?? names[names.length - 1];
  if (!name) return null;

  return {
    code,
    target: { text: left.slice(targetAt), start: targetAt },
    want: { text: right.slice(0, wantEnd), start: rightStart },
    name,
    words: words.filter((w) => w !== name).map((w): [number, number] => [w.start, w.start + w.text.length]),
  };
}

/** Finds x with f(x) = 0, starting near x0: damped Newton, then a bracketing search. */
function findRoot(f: (x: number) => number, x0: number, scale: number): number | null {
  const ok = (y: number) => Number.isFinite(y) && Math.abs(y) <= 1e-9 * Math.max(1, scale);
  let x = x0;
  let fx = f(x);
  // Keep refining until no step helps, so answers come out exact (25, not 25.000000025).
  for (let i = 0; i < 80 && Number.isFinite(fx) && fx !== 0; i++) {
    const h = Math.max(1e-7, Math.abs(x) * 1e-7);
    const slope = (f(x + h) - fx) / h;
    if (!Number.isFinite(slope) || slope === 0) break;
    let next = x - fx / slope;
    let fNext = f(next);
    for (let k = 0; k < 40 && !(Math.abs(fNext) < Math.abs(fx)); k++) {
      next = (x + next) / 2;
      fNext = f(next);
    }
    if (!(Math.abs(fNext) < Math.abs(fx))) break;
    x = next;
    fx = fNext;
  }
  if (ok(fx)) return x;

  // Look for a sign change around x0, then bisect.
  const base = x0 || 1;
  const xs = new Set<number>([0, x0]);
  for (let k = -3; k <= 9; k++) for (const sign of [1, -1]) xs.add(x0 + sign * Math.abs(base) * 10 ** k);
  const pts = [...xs].sort((a, b) => a - b).map((x) => ({ x, y: f(x) })).filter((p) => Number.isFinite(p.y));
  // Prefer the sign change closest to the starting guess.
  const pairs = pts.slice(1).map((p, i) => [pts[i], p] as const).filter(([a, b]) => Math.sign(a.y) !== Math.sign(b.y));
  pairs.sort((p, q) => Math.abs((p[0].x + p[1].x) / 2 - x0) - Math.abs((q[0].x + q[1].x) / 2 - x0));
  for (const [a0, b0] of pairs) {
    let [a, b] = [a0, b0];
    for (let i = 0; i < 200; i++) {
      const mid = (a.x + b.x) / 2;
      if (mid === a.x || mid === b.x) break; // as precise as floating point allows
      const y = f(mid);
      if (!Number.isFinite(y)) break;
      if (y === 0) return mid;
      if (Math.sign(y) === Math.sign(a.y)) a = { x: mid, y };
      else b = { x: mid, y };
    }
    if (ok(f((a.x + b.x) / 2))) return (a.x + b.x) / 2;
  }
  return null;
}

function goalSeek(goal: Goal, spans: Span[], ctx: Ctx): LineResult {
  for (const [start, end] of goal.words)
    for (const w of goal.code.slice(start, end).matchAll(/[A-Za-z']+/g))
      spans.push({ start: start + w.index!, end: start + w.index! + w[0].length, cls: "kw" });
  const name = goal.name.text.toLowerCase();
  spans.push({ start: goal.name.start, end: goal.name.start + goal.name.text.length, cls: "assign" });
  let tokenSpans: Span[] = [];
  const result = (r: Omit<LineResult, "spans">): LineResult => ({
    ...r,
    spans: [...spans, ...tokenSpans].sort((a, b) => a.start - b.start),
  });
  try {
    const targetTokens = lex(goal.target.text, goal.target.start);
    const wantTokens = lex(goal.want.text, goal.want.start);
    tokenSpans = [...spansFor(targetTokens, ctx.scope, ctx.fns, true), ...spansFor(wantTokens, ctx.scope, ctx.fns)];
    if (!ctx.rerun) return result({ kind: "comment" }); // already inside another goal seek
    if (RESERVED.has(name) || LINE_REF.test(name)) fail(`"${name}" is a reserved word`);

    let target = parse(targetTokens);
    let targetText = goal.target.text.trim();
    // A bare function name ("margin") means the closest line above that worked it out.
    if (target.t === "var" && !ctx.scope.has(target.name) && (ctx.fns.has(target.name) || FUNCTIONS[target.name])) {
      const fnName = target.name;
      let found = -1;
      for (let j = ctx.lineNo - 1; j >= 0 && found < 0; j--) {
        const t = ctx.lineTrees[j];
        if (t?.t === "call" && t.name === fnName) found = j;
      }
      if (found < 0) fail(`"${fnName}" is a function: write ${fnName}(...) or work it out on a line above`);
      target = ctx.lineTrees[found]!;
      targetText = ctx.lineSources[found]!;
    }

    let want = evalNode(parse(wantTokens), ctx);
    // The solved-for variable keeps its kind and units ($, kg...) while its number is varied.
    const base = ctx.scope.get(name) ?? num(1);
    const lineNo = ctx.lineNo;
    const trial = (x: number): Value => {
      const c = ctx.rerun!(lineNo, { name, value: { ...base, v: x } });
      return evalNode(target, c);
    };
    const first = trial(base.v);
    if (first.kind === "pct" && isPlain(want)) want = pct(want.v / 100); // "margin = 40" means 40%
    else if (first.kind === "num" && hasUnit(first.unit) && isPlain(want))
      want = { ...first, v: want.v * factorOf(first.unit) }; // "for pay = 200": $200
    else if (first.kind !== want.kind || (first.kind === "num" && !compatible(first, want)))
      fail(`${targetText} is ${describe(first)}, not ${describe(want)}`);
    const f = (x: number) => {
      try {
        return trial(x).v - want.v;
      } catch (e) {
        if (e instanceof CalcError) return NaN;
        throw e;
      }
    };
    const x0 = base.v;
    // If nudging the variable changes nothing, it can't be solved for.
    const probes = [x0, x0 * 2 + 1, x0 / 2 - 1, x0 * 10 + 7].map(f).filter(Number.isFinite);
    if (probes.length > 1 && probes.every((y) => Math.abs(y - probes[0]) < 1e-12))
      fail(`Changing ${goal.name.text} doesn't change ${targetText}`);
    const x = findRoot(f, x0, Math.abs(want.v));
    if (x === null) fail(`Couldn't find a ${goal.name.text} that makes ${targetText} = ${goal.want.text.trim()}`);
    // Trim solver noise (149.99999999 -> 150) so answers display cleanly.
    const value: Value = { ...base, v: Math.abs(x!) < 1e-12 ? 0 : +x!.toPrecision(12) };
    return result({ kind: "value", value, solvedFor: name, note: `${goal.name.text} that makes ${targetText} = ${goal.want.text.trim()}` });
  } catch (e) {
    if (!(e instanceof CalcError)) throw e;
    return result({ kind: "error", error: e.message });
  }
}

// ---------- sheet ----------

function newCtx(base?: Scope, baseFns?: FnScope): Ctx {
  return {
    scope: new Map(base),
    fns: new Map(baseFns),
    depth: 0,
    lineValues: [],
    lineNo: 0,
    lineTrees: [],
    lineSources: [],
  };
}

function runLine(raw: string, i: number, ctx: Ctx): LineResult {
  ctx.lineNo = i;
  const r = evalLine(raw.replace(/\r$/, ""), ctx);
  if (r.kind === "blank") ctx.block = undefined;
  if (r.value) {
    ctx.prev = r.value;
    ctx.lineValues[i + 1] = r.value;
    // A goal-seek answer isn't one of the amounts being added up.
    // Lines in other units (a time among $ amounts) are left out of the total.
    const v = r.value;
    if (v.kind === "num" && !r.solvedFor) {
      if (!ctx.block) ctx.block = v;
      else if (compatible(ctx.block, v)) ctx.block = num(ctx.block.v + v.v, unitOfSum(ctx.block, v));
    }
  }
  return r;
}

/** Evaluates every line top to bottom. `base` (e.g. the global variables) is copied, not mutated. */
export function evaluateSheet(
  text: string,
  base?: Scope,
  baseFns?: FnScope,
): { lines: LineResult[]; scope: Scope; fns: FnScope } {
  const raw = text.split("\n");
  const ctx = newCtx(base, baseFns);
  ctx.rerun = (upTo, override) => {
    const c = newCtx(base, baseFns);
    c.override = override;
    c.scope.set(override.name, override.value);
    for (let i = 0; i < upTo; i++) runLine(raw[i], i, c);
    return c;
  };
  const lines = raw.map((line, i) => runLine(line, i, ctx));
  return { lines, scope: ctx.scope, fns: ctx.fns };
}

/** Last line in the sheet that produced a value. */
export function lastValue(lines: LineResult[]): Value | undefined {
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].value) return lines[i].value;
  return undefined;
}
