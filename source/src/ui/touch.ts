/**
 * Phone and tablet support for the web (home-screen) version: a row of maths keys above the
 * on-screen keyboard, sizing the app to the part of the screen the keyboard leaves free, and the
 * offline cache.
 */

/** True on phones and tablets, where there's no mouse and the keyboard is on screen. */
export const isTouch = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;

/** label → text it types. "Tab" and "Done" are special. */
const KEYS: [string, string][] = [
  ["=", " = "],
  ["+", " + "],
  ["−", " - "],
  ["×", " * "],
  ["÷", " / "],
  ["%", "%"],
  ["(", "("],
  [")", ")"],
  ["$", "$"],
  ["⇥", "Tab"],
  ["⌄", "Done"],
];

/** Types text at the caret as if it had been typed (keeps undo, fires the input event). */
function typeText(input: HTMLTextAreaElement, text: string) {
  // Don't double up spaces around operators.
  const before = input.value.slice(0, input.selectionStart);
  if (text.startsWith(" ") && (before === "" || /[\s(]$/.test(before))) text = text.trimStart();
  if (!document.execCommand("insertText", false, text)) {
    input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
    input.dispatchEvent(new Event("input"));
  }
}

export function attachKeyRow(row: HTMLElement, input: HTMLTextAreaElement) {
  row.innerHTML = KEYS.map(
    ([label, text]) =>
      `<button type="button" data-text="${text}" aria-label="${text === "Tab" ? "Accept suggestion" : text === "Done" ? "Hide keyboard" : label}">${label}</button>`,
  ).join("");
  row.hidden = false;

  const press = (btn: HTMLElement) => {
    const text = btn.dataset.text!;
    if (text === "Done") {
      input.blur();
      return;
    }
    if (document.activeElement !== input) input.focus();
    if (text === "Tab") {
      // Accepts the autocomplete suggestion, the same as the Tab key.
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      return;
    }
    typeText(input, text);
  };

  // Keep the editor focused (and the keyboard up) when a key is tapped.
  row.addEventListener("mousedown", (e) => e.preventDefault());
  row.addEventListener("touchend", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!btn) return;
    e.preventDefault(); // no focus change, no extra click
    press(btn);
  });
  row.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (btn) press(btn);
  });
}

/**
 * Sizes the app to the visible part of the screen. On an iPhone the keyboard covers the page
 * instead of shrinking it, which would hide the footer and the key row behind it.
 */
export function fitToVisibleScreen() {
  const vv = window.visualViewport;
  if (!vv) return;
  const fit = () => {
    document.documentElement.style.setProperty("--app-h", `${Math.round(vv.height)}px`);
    document.documentElement.classList.toggle("kb-open", window.innerHeight - vv.height > 120);
    if (window.scrollY) window.scrollTo(0, 0);
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
  fit();
}

/** Caches the app so it opens with no connection. Web version only. */
export function registerOffline() {
  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;
  void navigator.serviceWorker.register("./sw.js").catch(() => {});
  // Ask the browser not to clear this app's storage when space runs low.
  void navigator.storage?.persist?.().catch(() => {});
}
