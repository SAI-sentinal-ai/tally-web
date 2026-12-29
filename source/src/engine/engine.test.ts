import { EXAMPLE_SHEET } from "../ui/help";
import { describe, expect, it } from "vitest";
import { evaluateSheet, FnScope, LineResult, Scope } from "./evaluate";
import { copyText, formatValue } from "./format";

function results(text: string, base?: Scope, fns?: FnScope): string[] {
  return evaluateSheet(text, base, fns).lines.map(show);
}
function show(r: LineResult): string {
  if (r.kind === "value") return formatValue(r.value!);
  if (r.kind === "error") return `ERR ${r.error}`;
  return "";
}
const one = (text: string, base?: Scope) => results(text, base)[0];

describe("arithmetic", () => {
  it("basics and precedence", () => {
    expect(one("2 + 3 * 4")).toBe("14");
    expect(one("(2 + 3) * 4")).toBe("20");
    expect(one("2 ^ 3 ^ 2")).toBe("512");
    expect(one("-2 ^ 2")).toBe("-4");
    expect(one("10 / 4")).toBe("2.50");
    expect(one("1/3")).toBe("0.3333");
    expect(one("7 × 6 ÷ 2")).toBe("21");
  });
  it("number formats", () => {
    expect(one("$1,200.50 + 1")).toBe("$1,201.50");
    expect(one("2.5k")).toBe("2,500");
    expect(one("1.2M")).toBe("1,200,000");
    expect(one("max(1,2)")).toBe("2");
    expect(one("max(1,200, 3)")).toBe("1,200");
  });
});

describe("percentages", () => {
  it("follows Soulver-style rules", () => {
    expect(one("120 + 15%")).toBe("138");
    expect(one("120 - 10%")).toBe("108");
    expect(one("120 * 15%")).toBe("18");
    expect(one("15% of 120")).toBe("18");
    expect(one("18 / 15%")).toBe("120");
    expect(one("30 as % of 120")).toBe("25%");
    expect(one("0.25 as %")).toBe("25%");
    expect(one("10% + 5%")).toBe("15%");
    expect(one("15% + 120")).toBe("138");
  });
});

describe("variables and references", () => {
  it("prices a tree", () => {
    const globals = evaluateSheet("gst = 15%").scope;
    const sheet = [
      "tree = 120",
      "freight = 45",
      "cost = tree + gst + freight",
      "markup = 40%",
      "price = cost + markup",
      "markup(cost, 300)",
      "margin(cost, price)",
      "price_for_margin(cost, 30%)",
    ].join("\n");
    expect(results(sheet, globals)).toEqual(["120", "45", "183", "40%", "256.20", "63.93%", "28.57%", "261.43"]);
  });

  it("is case-insensitive and lets a sheet override a global", () => {
    const globals = evaluateSheet("GST = 15%").scope;
    expect(results("gst = 10%\n100 + Gst", globals)).toEqual(["10%", "110"]);
    expect(globals.get("gst")!.v).toBe(0.15); // global untouched
  });

  it("ans, leading operators, lineN", () => {
    expect(results("100\n+ 15%\n* 2\nans - 30\nline1 + line2")).toEqual(["100", "115", "230", "200", "215"]);
  });

  it("sum/total of the block above, reset by blank lines", () => {
    expect(results("10\n20\nsum\n\n5\n6\ntotal")).toEqual(["10", "20", "30", "", "5", "6", "11"]);
  });

  it("a variable called total shadows the keyword", () => {
    expect(results("a = 2\ntotal = a * 3\ntotal + 1")).toEqual(["2", "6", "7"]);
  });

  it("labels and comments", () => {
    expect(results("Tree cost: 120\n# heading\n50 // note\nTree cost: price = 10")).toEqual(["120", "", "50", "10"]);
  });
});

describe("functions", () => {
  it("rounding and steps", () => {
    expect(one("round(2.345, 2)")).toBe("2.35");
    expect(one("ceil(2.1)")).toBe("3");
    expect(one("round(63.93%)")).toBe("64%");
    expect(one("ceilto(256.2, 5)")).toBe("260");
    expect(one("floorto(256.2, 10)")).toBe("250");
  });
  it("GST helpers use the gst variable, defaulting to 15%", () => {
    expect(one("incgst(100)")).toBe("115");
    expect(one("exgst(115)")).toBe("100");
    expect(one("gstof(115)")).toBe("15");
    expect(one("incgst(100)", evaluateSheet("gst = 10%").scope)).toBe("110");
  });
  it("aggregates", () => {
    expect(one("avg(1, 2, 3, 4)")).toBe("2.50");
    expect(one("sum(1, 2, 3)")).toBe("6");
    expect(one("sqrt(16) + abs(-2)")).toBe("6");
  });
});

describe("user formulas", () => {
  it("defines and calls a formula with inputs", () => {
    expect(results("profit_margin(cost, price) = (price - cost) / price as %\nprofit_margin(183, 300)")).toEqual([
      "",
      "39%",
    ]);
  });

  it("saved formulas (from Variables) work in sheets and can use sheet variables", () => {
    const g = evaluateSheet("gst = 15%\nwith_freight(x) = x + freight\nlanded(x) = with_freight(x) + gst");
    const r = results("freight = 45\nwith_freight(100)\nlanded(100)", g.scope, g.fns);
    expect(r).toEqual(["45", "145", "166.75"]);
  });

  it("a formula of yours replaces a built-in with the same name", () => {
    expect(results("markup(c, p) = p - c\nmarkup(100, 150)")).toEqual(["", "50"]);
  });

  it("zero-input formulas read the current values", () => {
    expect(results("cost = 100\nprice = 140\nprofit() = price - cost\nprofit()\nprice = 200\nprofit()")).toEqual([
      "100",
      "140",
      "",
      "40",
      "200",
      "100",
    ]);
  });

  it("reports wrong input counts, bad names and runaway recursion", () => {
    const r = results("f(a, b) = a + b\nf(1)\ng(a, a) = a\nh(x) = h(x)\nh(1)\nans(x) = x");
    expect(r[1]).toMatch(/takes 2 inputs/);
    expect(r[2]).toMatch(/different name/);
    expect(r[4]).toMatch(/too deeply/);
    expect(r[5]).toMatch(/reserved/);
  });

  it("highlights the definition and doesn't flag names that come from the sheet", () => {
    const { lines } = evaluateSheet("landed(x) = x + freight");
    expect(lines[0].spans.map((s) => s.cls)).toEqual(["fn", "var", "var", "var"]);
    expect(lines[0].fn!.source).toBe("x + freight");
  });
});

describe("times", () => {
  it("works out time per tray", () => {
    expect(results("timeTaken=1h30m\ntraysDone=90\ntimePerTray=timeTaken/traysDone")).toEqual(["1h 30min", "90", "1min"]);
  });

  it("reads times written many ways", () => {
    expect(results("1h30m\n1h 30m\n90min\n90 min\n1.5h\n2 hours 15 mins\n45s\n1d\n2m30s\n1h 30min")).toEqual([
      "1h 30min",
      "1h 30min",
      "1h 30min",
      "1h 30min",
      "1h 30min",
      "2h 15min",
      "45s",
      "24h",
      "2min 30s",
      "1h 30min",
    ]);
  });

  it("combines times, numbers and rates the way the units do", () => {
    const sheet = [
      "t = 1h30m",
      "t + 15min",
      "t * 2",
      "8h / 1min",
      "trays = 90",
      "trays / t",
      "wage = 25 / 1h",
      "wage * t",
      "trays / (60 / 1h)",
      "t + 10%",
      "30min as % of 1h",
      "t in min",
      "t in hours",
      "t as h",
      "90min / 90 * 7",
      "t / 1h",
    ].join("\n");
    expect(results(sheet)).toEqual([
      "1h 30min",
      "1h 45min",
      "3h",
      "480",
      "90",
      "60/h",
      "25/h",
      "37.50",
      "1h 30min",
      "1h 39min",
      "50%",
      "90 min",
      "1.50 h",
      "1.50 h",
      "7min",
      "1.50",
    ]);
  });

  it("shows short and odd times sensibly", () => {
    expect(results("1min / 4\n10min / 3\n0.5s\n-30min\n100h")).toEqual(["15s", "3min 20s", "0.5s", "-30min", "100h"]);
  });

  it("works with functions and goal seek", () => {
    expect(one("roundto(1h 7m, 15min)")).toBe("1h");
    expect(one("roundto(1h 8m, 15min)")).toBe("1h 15min");
    expect(one("ceilto(1h 1m, 15min)")).toBe("1h 15min");
    expect(one("sum(1h, 30min, 15min)")).toBe("1h 45min");
    expect(one("max(1h, 2h)")).toBe("2h");
    expect(results("trays = 90\nt = 1h30m\nfor trays / t = 80 / 1h what should t be?")[2]).toBe("1h 7min 30s");
  });

  it("reads m as metres, min as minutes, and capital M as millions", () => {
    expect(one("3m")).toBe("3 m");
    expect(one("3min")).toBe("3min");
    expect(one("1h30m")).toBe("1h 30min"); // straight after hours, m is minutes
    expect(one("3M")).toBe("3,000,000");
    expect(one("2.5k")).toBe("2,500");
  });

  it("doesn't mistake words for units", () => {
    expect(results("seconds = 5\nseconds * 2\nh = 3\n2 * h")).toEqual(["5", "10", "3", "6"]);
    expect(one("5 sheets")).toMatch(/^ERR/);
    expect(one("100 / min(3, 4)")).toBe("33.33");
  });

  it("explains mismatched units", () => {
    expect(one("1h + 5")).toMatch(/unit/);
    expect(one("round(1h)")).toMatch(/roundto/);
    expect(one("5 in min")).toMatch(/no unit/);
    expect(one("1h in kg")).toMatch(/different things/);
  });
});

describe("units", () => {
  it("converts with in", () => {
    expect(one("4kg in g")).toBe("4,000 g");
    expect(one("1,500 mm in m")).toBe("1.50 m");
    expect(one("10 m2 in cm2")).toBe("100,000 cm²");
    expect(one("5 lb in kg")).toBe("2.27 kg");
    expect(one("1 L in cups")).toBe("4 cup");
    expect(one("100 km / 2h in m/s")).toBe("13.89 m/s");
  });
  it("adds amounts in different units of the same kind", () => {
    expect(one("4kg + 500g")).toBe("4.50 kg");
    expect(one("2.5 L + 500ml")).toBe("3 L");
    expect(one("4kg + 2L")).toMatch(/Can't add kg and L/);
    expect(one("4kg + 2")).toMatch(/Give both sides a unit/);
  });
  it("multiplies and divides units like on paper", () => {
    expect(one("3m * 2m")).toBe("6 m²");
    expect(one("(3m)^2")).toBe("9 m²");
    expect(one("sqrt(9 m^2)")).toBe("3 m");
    expect(one("100 km / 2h")).toBe("50 km/h");
    expect(one("60 km/h * 30min")).toBe("30 km");
    expect(one("200ml * 3 g/L")).toBe("0.60 g");
    expect(one("40kg / 200g")).toBe("200");
  });
  it("works out concentrations", () => {
    expect(one("40kg / (4 * 200ml) in g/L")).toBe("50,000 g/L");
    expect(one("40kg/4 / 200ml in g/L")).toBe("50,000 g/L");
    expect(one("40kg/4 * 200ml in g/L")).toMatch(/Can't show kg·ml in g\/L/);
  });
  it("prices by weight", () => {
    expect(one("$12/kg * 500g")).toBe("$6");
    expect(results("cost = 4 kg * $12/kg\nfor cost = $60 what should x be?")[0]).toBe("$48");
  });
  it("rounds in the units shown", () => {
    expect(one("round(1.236 kg, 2)")).toBe("1.24 kg");
    expect(one("roundto(1.234kg, 0.1)")).toBe("1.20 kg");
    expect(one("200g as % of 1kg")).toBe("20%");
  });
  it("highlights the unit after in as a keyword", () => {
    const spans = evaluateSheet("4kg in g/L").lines[0].spans.map((s) => s.cls);
    expect(spans).toEqual(["num", "kw", "kw", "kw"]);
  });
  it("copies the number in the units shown", () => {
    expect(copyText(evaluateSheet("4kg in g").lines[0].value!)).toBe("4000");
  });
});

describe("help example", () => {
  it("runs without errors and shows the advertised answers", () => {
    const globals = evaluateSheet("gst = 15%");
    const r = results(EXAMPLE_SHEET, globals.scope, globals.fns).filter(Boolean);
    expect(r.filter((x) => x.startsWith("ERR"))).toEqual([]);
    expect(r).toContain("$305"); // the price for a 40% margin
    expect(r).toContain("$171.50"); // a day's pay
    expect(r[r.length - 1]).toBe("1min");
  });

  it("the help panel's 'work backwards' examples work", () => {
    expect(results("trays = 1\nhow many trays if trays * 1min = 8h")[1]).toBe("480");
  });
});

describe("goal seek", () => {
  const sheet = "cost = 40\nmarkup = 1.4\nrrp = 1.15*cost*markup\nmargin(cost,rrp)\n";

  it("solves the example as written", () => {
    const r = evaluateSheet(sheet + "for margin == 40% what should rrp be?").lines;
    expect(r.map(show)).toEqual(["40", "1.40", "64.40", "37.89%", "66.67"]);
    expect(r[4].solvedFor).toBe("rrp");
    expect(r[4].note).toBe("rrp that makes margin(cost,rrp) = 40%");
  });

  it("keeps the original profit beside the ticket price needed for the target", () => {
    const quote = (seats: number) => results(`seats = ${seats}
ticket = $50
sales = seats * ticket
fees = 5% of sales
kits = seats * $9.50
venue = $360
profit = sales - fees - kits - venue
for profit = $400 what should ticket be?`).slice(-2);
    expect(quote(20)).toEqual(["$400", "$50"]);
    expect(quote(16)).toEqual(["$248", "$60"]);
  });

  it("finds the break-even quantity across two quotes", () => {
    const quotes = (qty: number) => results(`qty = ${qty}
local = qty * $8
freight = $90
bulk = qty * $7 + freight
saving = local - bulk
for saving = $0 what should qty be?`).slice(-2);
    expect(quotes(120)).toEqual(["$30", "90"]);
    expect(quotes(80)).toEqual(["-$10", "90"]);
  });

  it("works back through earlier lines to an input", () => {
    const r = evaluateSheet(sheet + "for margin = 40% what should markup be?").lines[4];
    expect(r.value!.v).toBeCloseTo(40 / 0.6 / 46, 9); // rrp 66.67 = 1.15 * 40 * markup
  });

  it("leaves the sheet's own values alone", () => {
    const r = results(sheet + "for margin = 40% what should rrp be?\nrrp");
    expect(r[5]).toBe("64.40");
  });

  it("accepts other phrasings and explicit formulas", () => {
    const solves = [
      "solve rrp: margin(cost, rrp) = 40%",
      "solve rrp for margin(cost, rrp) = 40%",
      "rrp when margin(cost, rrp) = 40%",
      "for margin(cost, rrp) = 40, what is rrp?",
      "For margin = 40% what would rrp need to be",
    ];
    for (const line of solves) expect(results(sheet + line)[4]).toBe("66.67");
  });

  it("works with saved formulas, percent unknowns and unnamed lines", () => {
    const g = evaluateSheet("pm(c, p) = (p - c) / p as %");
    expect(results("cost = 183\npm(cost, 300)\nfor pm = 50% what should cost be", g.scope, g.fns)[2]).toBe("150");
    expect(results("price = 100 + markup\nmarkup = 10%\nsolve markup: 100 + markup = 125")[2]).toBe("25%");
    expect(results("solve x: x * 3 + 1 = 10")[0]).toBe("3");
  });

  it("explains what can't be solved", () => {
    expect(results("a = 5\nb = 2\nsolve a: b * 2 = 10")[2]).toMatch(/doesn't change/);
    expect(results("a = 5\nsolve a: a * a = -4")[1]).toMatch(/Couldn't find/);
    expect(results("cost = 1\nfor margin = 40% what should cost be")[1]).toMatch(/is a function/);
  });

  it("solves for brand-new names in any phrasing", () => {
    const base = "orange_cost = $4\nbudget = $24\n";
    for (const line of [
      "how many oranges if oranges * orange_cost = budget",
      "oranges * orange_cost = budget, what is oranges?",
      "oranges when oranges * orange_cost = budget",
      "solve oranges: oranges * orange_cost = budget",
      "for oranges * orange_cost = budget what should oranges be",
    ])
      expect(results(base + line)[2]).toBe("6");
    expect(results(base + "budget / orange_cost")[2]).toBe("6");
  });

  it("an ordinary assignment is never mistaken for a question", () => {
    expect(results("x = 5\ny = x * 2")).toEqual(["5", "10"]);
    expect(evaluateSheet("total = 3, what").lines[0].solvedFor).toBeUndefined();
  });

  it("isn't counted in sum", () => {
    expect(results("a = 10\nsolve a: a * 2 = 50\nsum")).toEqual(["10", "25", "10"]);
  });
});

describe("errors", () => {
  it("reports problems per line without breaking the sheet", () => {
    const r = results("foo + 1\n1 / 0\n2 +\nans = 3\n5");
    expect(r[0]).toBe('ERR Unknown "foo"');
    expect(r[1]).toBe("ERR Division by zero");
    expect(r[2]).toMatch(/^ERR/);
    expect(r[3]).toMatch(/reserved/);
    expect(r[4]).toBe("5");
  });
  it("marks unknown variables for highlighting", () => {
    const { lines } = evaluateSheet("x = 1\nx + y");
    expect(lines[1].spans.map((s) => s.cls)).toEqual(["var", "unknown"]);
  });
});

describe("clipboard text", () => {
  it("has no thousands separators", () => {
    const v = (t: string) => evaluateSheet(t).lines[0].value!;
    expect(copyText(v("1200 + 0.5"))).toBe("1200.50");
    expect(copyText(v("1/2"))).toBe("0.50");
    expect(copyText(v("1/3"))).toBe("0.3333");
    expect(copyText(v("5"))).toBe("5");
    expect(copyText(v("63.934%"))).toBe("63.934%");
  });
});

describe("times of day", () => {
  it("works out pay for a day's work", () => {
    expect(
      results(`worked = 7am to 6pm in h
rate = $21/h
pay = worked * rate
income_tax = 15%
take_home = pay after income_tax`),
    ).toEqual(["11 h", "$21/h", "$231", "15%", "$196.35"]);
  });
  it("works with an hourly rate instead of in h", () => {
    expect(results("worked = 7am to 6pm\nrate = 21 / 1h\nworked * rate")).toEqual(["11h", "21/h", "231"]);
  });
  it("works with a rate in $ per hour", () => {
    expect(results("h = 8am to 3pm\nrate = $24.50/h\npay = h * rate\npay after 15%")).toEqual([
      "7h", "$24.50/h", "$171.50", "$145.78",
    ]);
  });
  it("reads times of day written many ways", () => {
    expect(results("7am\n7 am\n6:30pm\n6.30pm\n18:45\n12am\n12pm\n7 a.m.")).toEqual([
      "7am", "7am", "6:30pm", "6:30pm", "6:45pm", "12am", "12pm", "7am",
    ]);
  });
  it("gives the time between, including past midnight", () => {
    expect(one("7am to 6pm")).toBe("11h");
    expect(one("10pm to 6am")).toBe("8h");
    expect(one("12pm to 12:30pm")).toBe("30min");
    expect(one("6pm - 7am")).toBe("11h");
    expect(one("9am to 5pm - 30min")).toBe("7h 30min");
    expect(one("7.30am to 4pm in h")).toBe("8.50 h");
  });
  it("moves a time of day by a duration", () => {
    expect(one("7am + 8h30m")).toBe("3:30pm");
    expect(one("6pm - 30min")).toBe("5:30pm");
    expect(one("11pm + 2h")).toBe("1am");
  });
  it("explains what doesn't make sense", () => {
    expect(one("7am * 2")).toMatch(/time of day/);
    expect(one("7am + 7am")).toMatch(/7am to 6pm/);
    expect(one("13pm")).toMatch(/isn't a time of day/);
    expect(one("5 to 6")).toMatch(/two times of day/);
    expect(one("5 apples")).toMatch(/Unexpected/);
  });
  it("copies times of day as written", () => {
    const r = evaluateSheet("6:30pm").lines[0];
    expect(copyText(r.value!)).toBe("6:30pm");
  });
});

describe("after", () => {
  it("takes away, like minus", () => {
    expect(one("200 after 15%")).toBe("170");
    expect(one("200 after 50")).toBe("150");
    expect(results("pay = 1000\ntax = 17.5%\npay after tax")[2]).toBe("825");
  });
  it("is a reserved word", () => {
    expect(one("after = 5")).toMatch(/reserved/);
  });
});

describe("money", () => {
  it("keeps the $ through sums", () => {
    expect(one("$120 + 45")).toBe("$165");
    expect(one("$120 + 15%")).toBe("$138");
    expect(one("15% of $120")).toBe("$18");
    expect(one("-$5")).toBe("-$5");
    expect(one("$2.5k")).toBe("$2,500");
    expect(one("round($12.345, 2)")).toBe("$12.35");
    expect(one("incgst($100)")).toBe("$115");
    expect(results("$10\n$20\nsum")[2]).toBe("$30");
  });
  it("drops it when $ cancel out", () => {
    expect(one("$50 / $10")).toBe("5");
    expect(results("cost = $40\nprice = $64\nmargin(cost, price)")[2]).toBe("37.5%");
  });
  it("reads rates per hour", () => {
    expect(one("$24.50/h")).toBe("$24.50/h");
    expect(one("$24.50 per hour")).toBe("$24.50/h");
    expect(one("$24.50 an hour")).toBe("$24.50/h");
    expect(one("60 per hour")).toBe("60/h");
    expect(one("$171.50 / 7h")).toBe("$24.50/h");
    expect(one("7h * $24.50/h")).toBe("$171.50");
  });
  it("asks for /h when a time is multiplied by plain $", () => {
    expect(results("h = 7h\nrate = $24.50\nh * rate")[2]).toBe("ERR If $24.50 is per hour, write it as $24.50/h");
  });
  it("copies without the symbol, for pasting into other apps", () => {
    expect(copyText(evaluateSheet("$1,200.50").lines[0].value!)).toBe("1200.50");
  });
  it("solves for a $ amount", () => {
    expect(results("cost = $40\nprice = $64\nmargin(cost, price)\nfor margin = 40% what should price be?")[3]).toBe("$66.67");
  });
});

describe("goal seek starting with if", () => {
  it("answers 'if X = Y how many Z'", () => {
    const sheet = "coffee=$2.108*1\ndrinkperday=2\nyearspend=365*drinkperday*coffee\n";
    expect(results(sheet + "if yearspend = 1000 how many coffee?")[3]).toBe("$1.37");
    expect(results(sheet + "if yearspend = $1000, how many drinkperday?")[3]).toBe("1.30");
    expect(results(sheet + "when yearspend = 1000 what should coffee be?")[3]).toBe("$1.37");
  });
});

describe("questions in your own words", () => {
  const sheet = "coffee=$2.108*1\ndrinkperday=2\nyearspend=365*drinkperday*coffee\n";
  const ask = (q: string) => results(sheet + q)[3];
  it("finds the equation and the unknown, whatever the wording", () => {
    expect(ask("if yearspend = 1000 how many coffee?")).toBe("$1.37");
    expect(ask("what should coffee be so that yearspend = 1000?")).toBe("$1.37");
    expect(ask("how much can coffee cost if yearspend = $1000?")).toBe("$1.37");
    expect(ask("coffee for yearspend = 1000")).toBe("$1.37");
    expect(ask("yearspend = 1000 → coffee?")).toBe("$1.37");
    expect(ask("I want yearspend = 1000, so how many drinkperday?")).toBe("1.30");
  });
  it("solves for a new name used in the equation", () => {
    expect(results("budget = 24\ncost = 1.2\nhow many oranges can I buy if oranges * cost = budget?")[2]).toBe("20");
  });
  it("leaves ordinary lines alone", () => {
    expect(results("x = 5\nTree cost: y = 7")).toEqual(["5", "7"]);
    expect(one("x = 5 apples")).toMatch(/^ERR/);
  });
});
