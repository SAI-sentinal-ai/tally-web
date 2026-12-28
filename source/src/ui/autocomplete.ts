export interface Suggestion {
  /** What gets inserted (lower-case name). */
  name: string;
  /** Shown in the list, e.g. "profit_margin(cost, price)". */
  label: string;
  /** Shown faintly on the right: a value, or a formula's definition. */
  detail: string;
  /** Functions insert "name()" and put the cursor inside. */
  call: boolean;
  /** From Variables, rather than this sheet. */
  saved: boolean;
}

const MAX_ITEMS = 8;

/**
 * Suggests names as you type a word. ↑/↓ choose, Tab accepts (Enter accepts
 * once you've moved with the arrows), and Esc closes the list.
 */
export function attachAutocomplete(
  input: HTMLTextAreaElement,
  list: HTMLUListElement,
  source: () => Suggestion[],
  afterAccept: () => void,
) {
  let items: Suggestion[] = [];
  let active = 0;
  let navigated = false;
  let wordStart = 0;
  let suppress = false;
  let charWidth = 0;

  const isOpen = () => !list.hidden;

  function close() {
    list.hidden = true;
    items = [];
  }

  /** The identifier being typed at the caret, if any. */
  function currentWord(): { start: number; prefix: string } | null {
    const pos = input.selectionStart;
    if (pos !== input.selectionEnd) return null;
    const text = input.value;
    const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
    const before = text.slice(lineStart, pos);
    if (/^\s*#/.test(before) || before.includes("//")) return null; // comments
    const m = /[A-Za-z_][A-Za-z0-9_]*$/.exec(before);
    if (!m) return null;
    if (/[0-9.]/.test(before[m.index - 1] ?? "")) return null; // the "k" in 2.5k
    // A unit, not a name: "4 kg", "3 g/L", "x in kg"
    const lead = before.slice(0, m.index);
    if (/[0-9.]\s+$/.test(lead) || /[0-9.][A-Za-z²³]*\/$/.test(lead) || /\b(?:in|as)\s+$/i.test(lead)) return null;
    if (/[A-Za-z0-9_]/.test(text[pos] ?? "")) return null; // in the middle of a word
    return { start: lineStart + m.index, prefix: m[0].toLowerCase() };
  }

  function refresh() {
    if (suppress) return;
    const word = currentWord();
    if (!word) return close();
    const matches = source().filter((s) => s.name.startsWith(word.prefix) && s.name !== word.prefix);
    if (!matches.length) return close();
    items = matches.slice(0, MAX_ITEMS);
    active = 0;
    navigated = false;
    wordStart = word.start;
    render();
    position();
  }

  function render() {
    list.innerHTML = "";
    items.forEach((s, i) => {
      const li = document.createElement("li");
      li.dataset.i = String(i);
      li.dataset.call = String(s.call);
      li.dataset.saved = String(s.saved);
      li.setAttribute("role", "option");
      if (i === active) li.classList.add("active");
      const name = document.createElement("span");
      name.className = "ac-name";
      name.textContent = s.label;
      const detail = document.createElement("span");
      detail.className = "ac-detail";
      detail.textContent = s.detail;
      li.append(name, detail);
      list.appendChild(li);
    });
  }

  function position() {
    const cs = getComputedStyle(input);
    if (!charWidth) {
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.font = cs.font;
      charWidth = ctx.measureText("0000000000").width / 10;
    }
    const lineHeight = parseFloat(cs.lineHeight);
    const before = input.value.slice(0, wordStart);
    const line = before.split("\n").length - 1;
    const col = wordStart - (before.lastIndexOf("\n") + 1);
    list.hidden = false;
    let x = parseFloat(cs.paddingLeft) + col * charWidth - input.scrollLeft - 8;
    let y = parseFloat(cs.paddingTop) + (line + 1) * lineHeight - input.scrollTop + 2;
    if (y + list.offsetHeight > input.clientHeight) y -= lineHeight + list.offsetHeight + 4; // flip above
    x = Math.max(4, Math.min(x, input.clientWidth - list.offsetWidth - 4));
    list.style.left = `${x}px`;
    list.style.top = `${Math.max(4, y)}px`;
  }

  function accept(i: number) {
    const s = items[i];
    if (!s) return;
    const end = input.selectionStart;
    input.focus();
    input.setSelectionRange(wordStart, end);
    suppress = true;
    // execCommand keeps native undo working and fires the input event.
    document.execCommand("insertText", false, s.call ? `${s.name}()` : s.name);
    suppress = false;
    if (s.call) {
      const caret = input.selectionStart - 1;
      input.setSelectionRange(caret, caret);
    }
    close();
    afterAccept();
  }

  input.addEventListener("keydown", (e) => {
    if (!isOpen()) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      navigated = true;
      render();
    } else if (e.key === "Tab" || (e.key === "Enter" && navigated && !e.ctrlKey)) {
      e.preventDefault();
      accept(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // don't hide the window, just the list
      close();
    } else if (["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(e.key)) {
      close();
    }
  });
  input.addEventListener("blur", close);
  input.addEventListener("scroll", close);
  input.addEventListener("mousedown", close);
  list.addEventListener("mousedown", (e) => {
    e.preventDefault(); // keep focus in the editor
    const li = (e.target as HTMLElement).closest<HTMLElement>("li");
    if (li?.dataset.i) accept(+li.dataset.i);
  });

  return { refresh, close, isOpen };
}

/** Name of the function whose brackets the caret is inside, e.g. "markup" in "markup(cost, |". */
export function enclosingCall(textBeforeCaret: string): string | null {
  const line = textBeforeCaret.slice(textBeforeCaret.lastIndexOf("\n") + 1);
  let depth = 0;
  for (let i = line.length - 1; i >= 0; i--) {
    const c = line[i];
    if (c === ")") depth++;
    else if (c === "(") {
      if (depth === 0) {
        const m = /([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(line.slice(0, i));
        return m ? m[1].toLowerCase() : null;
      }
      depth--;
    }
  }
  return null;
}
