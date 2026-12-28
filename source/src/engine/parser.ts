import { CalcError, Token } from "./lexer";
import { mergeTerms, Term, Unit, unitKey } from "./units";

export type Node =
  // In SI base units, with the units it was written in; a clock time is seconds since midnight.
  | { t: "num"; v: number; unit?: Unit; clock?: boolean }
  | { t: "var"; name: string; tok: Token }
  | { t: "call"; name: string; args: Node[]; tok: Token }
  | { t: "bin"; op: string; l: Node; r: Node }
  | { t: "neg"; e: Node }
  | { t: "pct"; e: Node } // postfix: 15%
  | { t: "asPct"; e: Node; of?: Node } // 30 as %   ·   30 as % of 120
  | { t: "convert"; e: Node; unit: Unit }; // 4kg in g  ·  t as hours  ·  x in g/L

const BINARY: Record<string, { prec: number; right?: boolean }> = {
  // 7am to 6pm: the time between. Looser than + and -, tighter than "in h".
  to: { prec: 1.5 },
  "+": { prec: 2 },
  "-": { prec: 2 },
  after: { prec: 2 }, // pay after tax: the same as pay - tax
  "*": { prec: 3 },
  "/": { prec: 3 },
  of: { prec: 3 },
  "^": { prec: 5, right: true },
};
const AS_PREC = 1;
const UNARY_PREC = 4;
const POSTFIX_PCT_PREC = 6;

const isUnit = (tok: Token | undefined) => tok?.type === "ident" && !!unitKey(tok.text);

/** Pratt parser for a single expression. */
export function parse(tokens: Token[]): Node {
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const isWord = (tok: Token | undefined, word: string) =>
    tok?.type === "ident" && tok.text.toLowerCase() === word;

  function expect(type: Token["type"], what: string) {
    const tok = next();
    if (!tok || tok.type !== type) throw new CalcError(`Expected ${what}`);
    return tok;
  }

  function prefix(): Node {
    const tok = next();
    if (!tok) throw new CalcError("Incomplete expression");
    switch (tok.type) {
      case "num":
        return { t: "num", v: tok.value!, unit: tok.unit, clock: tok.clock };
      case "op":
        if (tok.text === "-") return { t: "neg", e: expr(UNARY_PREC) };
        if (tok.text === "+") return expr(UNARY_PREC);
        break;
      case "lparen": {
        const e = expr(0);
        expect("rparen", '")"');
        return e;
      }
      case "ident": {
        if (peek()?.type === "lparen") {
          next();
          const args: Node[] = [];
          if (peek()?.type !== "rparen") {
            do args.push(expr(0));
            while (peek()?.type === "comma" && next());
          }
          expect("rparen", '")"');
          return { t: "call", name: tok.text.toLowerCase(), args, tok };
        }
        return { t: "var", name: tok.text.toLowerCase(), tok };
      }
    }
    throw new CalcError(`Unexpected "${tok.text}"`);
  }

  function expr(minPrec: number): Node {
    let left = prefix();
    for (;;) {
      const tok = peek();
      if (!tok) break;
      if (tok.type === "pct" && POSTFIX_PCT_PREC >= minPrec) {
        next();
        left = { t: "pct", e: left };
        continue;
      }
      // "4kg in g" · "timeTaken as hours" · "x in g/L"
      const unitTok = tokens[pos + 1];
      if ((isWord(tok, "in") || isWord(tok, "as")) && isUnit(unitTok) && AS_PREC >= minPrec) {
        next();
        left = { t: "convert", e: left, unit: unitTarget() };
        continue;
      }
      if (isWord(tok, "as") && AS_PREC >= minPrec) {
        next();
        expect("pct", '"%" after "as"');
        let of: Node | undefined;
        if (isWord(peek(), "of")) {
          next();
          of = expr(AS_PREC + 1);
        }
        left = { t: "asPct", e: left, of };
        continue;
      }
      const word = tok.type === "ident" ? tok.text.toLowerCase() : "";
      const opName = tok.type === "op" ? tok.text : ["of", "to", "after"].includes(word) ? word : null;
      const info = opName ? BINARY[opName] : undefined;
      if (!info || info.prec < minPrec) break;
      next();
      const right = expr(info.right ? info.prec : info.prec + 1);
      left = { t: "bin", op: opName!, l: left, r: right };
    }
    return left;
  }

  /** The unit after "in": g · g/L · km/h · m^2 · kg per m3 */
  function unitTarget(): Unit {
    const terms: Term[] = [];
    let sign = 1;
    for (;;) {
      const tok = next();
      const key = unitKey(tok.text)!;
      let pow = 1;
      if (peek()?.type === "op" && peek().text === "^" && tokens[pos + 1]?.type === "num" && !tokens[pos + 1].unit) {
        next();
        pow = next().value!;
      }
      terms.push({ key, pow: pow * sign });
      const sep = peek();
      const per = (sep?.type === "op" && (sep.text === "/" || sep.text === "*")) || isWord(sep, "per");
      if (!per || !isUnit(tokens[pos + 1])) break;
      sign = sep.text === "*" ? 1 : -1;
      next();
    }
    return mergeTerms(terms) ?? [];
  }

  if (tokens.length === 0) throw new CalcError("Empty");
  const tree = expr(0);
  if (pos < tokens.length) throw new CalcError(`Unexpected "${tokens[pos].text}"`);
  return tree;
}
