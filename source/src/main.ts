import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { BUILTIN_SIGNATURES, evaluateSheet, FnScope, lastValue, LineResult, Scope, UserFn } from "./engine/evaluate";
import { copyText, formatValue } from "./engine/format";
import { Data, load, storageReady, newSheet, save, Sheet } from "./store";
import { syncConfigured, teamSync } from "./sync/client";
import { createSync, SyncStatus } from "./sync/sync";
import { createAccountPanel } from "./ui/account";
import { createHelp } from "./ui/help";
import { attachAutocomplete, enclosingCall, Suggestion } from "./ui/autocomplete";
import { attachKeyRow, fitToVisibleScreen, isTouch, registerOffline } from "./ui/touch";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = $<HTMLTextAreaElement>("input");
const highlight = $<HTMLPreElement>("highlight");
const resultsInner = $<HTMLDivElement>("results-inner");
const title = $<HTMLSpanElement>("title");
const statusEl = $<HTMLSpanElement>("status");
const answer = $<HTMLButtonElement>("answer");
const sidebar = $<HTMLElement>("sidebar");
const search = $<HTMLInputElement>("search");
const historyList = $<HTMLUListElement>("history");
const toast = $<HTMLDivElement>("toast");
const btnHistory = $<HTMLButtonElement>("btn-history");
const btnGlobals = $<HTMLButtonElement>("btn-globals");
const syncBtn = $<HTMLButtonElement>("sync-btn");
const syncLabel = $<HTMLSpanElement>("sync-label");

const inTauri = "__TAURI_INTERNALS__" in window;
const app = $<HTMLDivElement>("app");
if (inTauri) input.placeholder = "hours = 6\nrate = $85\nhours * rate";
else document.documentElement.classList.add("web");
const webDrawer = matchMedia("(max-width: 1040px)");
/** Shortcuts use ⌘ on a Mac and Ctrl elsewhere (the handlers accept either). */
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const mod = (text: string) => (isMac ? text.replace(/Ctrl\+/g, "⌘") : text);
const HINT = isTouch
  ? "Tap an answer to copy"
  : mod("Ctrl+Enter copies the last answer");
/** On a phone, focusing the editor pops up the keyboard, so only do it when asked to type. */
const focusEditor = () => {
  if (!isTouch) input.focus();
};
document.querySelectorAll<HTMLElement>("[title]").forEach((el) => (el.title = mod(el.title)));
// The Mac window is transparent so the page can round its corners (Windows 11 rounds them itself).
if (inTauri && isMac) document.documentElement.classList.add("rounded-window");

let data: Data;
let current: Sheet;
let mode: "sheet" | "globals" = "sheet";
let lines: LineResult[] = [];
let globalScope: Scope = new Map();
let globalFns: FnScope = new Map();
/** Formulas visible in the open sheet: saved ones plus any defined in it. */
let sheetFns: FnScope = new Map();
let lastInputAt = 0;

// ---------- rendering ----------

const escapeHtml = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

function highlightLine(text: string, r: LineResult | undefined): string {
  if (!r) return escapeHtml(text);
  let html = "";
  let pos = 0;
  for (const s of r.spans) {
    if (s.start < pos) continue;
    html += escapeHtml(text.slice(pos, s.start));
    html += `<span class="t-${s.cls}">${escapeHtml(text.slice(s.start, s.end))}</span>`;
    pos = s.end;
  }
  return html + escapeHtml(text.slice(pos));
}

const signature = (fn: UserFn) => `${fn.name}(${fn.params.join(", ")})`;

const narrow = matchMedia("(max-width: 640px)");
const valueText = (r: LineResult) =>
  r.solvedFor ? `${r.solvedFor} = ${formatValue(r.value!, true)}` : formatValue(r.value!);

/** Evaluates text the way the open sheet is evaluated (with saved Variables, unless editing them). */
const evaluateText = (text: string) =>
  mode === "globals" ? evaluateSheet(text) : evaluateSheet(text, globalScope, globalFns);

function evaluate() {
  const globals = evaluateSheet(data.globals.text);
  globalScope = globals.scope;
  globalFns = globals.fns;
  const text = input.value;
  const result = evaluateText(text);
  lines = result.lines;
  sheetFns = result.fns;
  const raw = text.split("\n");

  // Trailing space keeps the mirror's height in step with the textarea.
  highlight.innerHTML = raw.map((l, i) => highlightLine(l, lines[i])).join("\n") + " ";

  // Answers that changed fade in, so you can see what your edit affected.
  const before = [...resultsInner.children].map((el) => el.textContent);
  resultsInner.innerHTML = "";
  lines.forEach((r, i) => {
    const div = document.createElement("div");
    div.className = "r";
    div.dataset.line = String(i);
    if (r.kind === "value") {
      // A phone's results column is narrow; the question already names what was solved for.
      div.textContent = r.solvedFor && narrow.matches ? formatValue(r.value!, true) : valueText(r);
      div.title = valueText(r);
      if (r.value!.kind === "pct") div.classList.add("pct");
      if (r.solvedFor) div.classList.add("solved");
    } else if (r.kind === "function") {
      div.textContent = `ƒ ${r.fn!.params.length} input${r.fn!.params.length === 1 ? "" : "s"}`;
      div.classList.add("fn");
    } else if (r.kind === "error" && raw[i].trim()) {
      div.textContent = "?";
      div.title = r.error ?? "";
      div.classList.add("err");
    }
    if (r.value || div.classList.contains("err")) {
      div.tabIndex = 0;
      div.setAttribute("role", "button");
      div.setAttribute("aria-label", r.value ? "Copy " + div.title : div.title);
      div.onkeydown = e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          div.click();
        }
      };
    }
    if (div.textContent && before[i] !== undefined && before[i] !== div.textContent) div.classList.add("changed");
    resultsInner.appendChild(div);
  });

  const last = lastResult();
  answer.textContent = last ? formatValue(last.value!, !!last.solvedFor) : " ";
  syncScroll();
  updateStatus();
}

function caretLine(): number {
  return input.value.slice(0, input.selectionStart).split("\n").length - 1;
}

/** Help for the function whose brackets the caret is in. */
function callHint(): string | null {
  const name = enclosingCall(input.value.slice(0, input.selectionStart));
  if (!name) return null;
  const user = sheetFns.get(name);
  if (user) return `${signature(user)} = ${user.source}`;
  return BUILTIN_SIGNATURES[name] ?? null;
}

function updateStatus() {
  const i = caretLine();
  input.parentElement!.style.setProperty("--row", String(i));
  const r = lines[i];
  resultsInner.querySelectorAll(".current").forEach((el) => el.classList.remove("current"));
  resultsInner.children[i]?.classList.add("current");
  const hint = callHint();
  if (hint) {
    statusEl.textContent = hint;
    statusEl.className = "hint";
  } else if (r?.kind === "error" && input.value.split("\n")[i].trim()) {
    statusEl.textContent = r.error ?? "";
    statusEl.className = "error";
  } else if (r?.note) {
    statusEl.textContent = `Solved: the ${r.note}`;
    statusEl.className = "hint";
  } else {
    statusEl.textContent =
      mode === "globals" ? "Variables and formulas here work in every sheet, e.g. margin_on(cost, price) = …" : HINT;
    statusEl.className = "";
  }
}

function syncScroll() {
  input.parentElement!.style.setProperty("--offset", input.scrollTop + "px");
  highlight.scrollTop = input.scrollTop;
  highlight.scrollLeft = input.scrollLeft;
  resultsInner.style.transform = `translateY(${-input.scrollTop}px)`;
}

function updateTitle() {
  title.classList.toggle("empty", mode === "sheet" && !current.text);
  if (mode === "globals") title.textContent = "Variables";
  else title.textContent = sheetTitle(current) || "New sheet";
  btnGlobals.setAttribute("aria-pressed", String(mode === "globals"));
  btnHistory.setAttribute("aria-pressed", String(!sidebar.hidden));
}

// ---------- autocomplete ----------

/** Names to suggest: this sheet's variables and formulas first, then saved ones, then built-ins. */
function suggestions(): Suggestion[] {
  const out = new Map<string, Suggestion>();
  const add = (s: Suggestion) => {
    if (!out.has(s.name)) out.set(s.name, s);
  };
  const addFn = (fn: UserFn, saved: boolean) =>
    add({ name: fn.name, label: signature(fn), detail: `= ${fn.source}`, call: true, saved });
  const saved = mode === "globals";
  for (const r of lines) {
    if (r.assigned) add({ name: r.assigned, label: r.assigned, detail: r.value ? formatValue(r.value) : "", call: false, saved });
    if (r.fn) addFn(r.fn, saved);
  }
  if (mode === "sheet") {
    for (const [name, v] of globalScope) add({ name, label: name, detail: formatValue(v), call: false, saved: true });
    for (const fn of globalFns.values()) addFn(fn, true);
  }
  for (const [name, sig] of Object.entries(BUILTIN_SIGNATURES)) {
    const [label, detail = ""] = sig.split(": ");
    add({ name, label, detail, call: true, saved: false });
  }
  return [...out.values()];
}

const autocomplete = attachAutocomplete(input, $<HTMLUListElement>("ac"), suggestions, updateStatus);

// ---------- sheets ----------

function sheetTitle(s: Sheet): string {
  return s.text.split("\n").find((l) => l.trim())?.trim().replace(/^#\s*/, "") ?? "";
}

function liveSheets(): Sheet[] {
  return data.sheets.filter((s) => !s.deleted && s.text.trim()).sort((a, b) => b.updated - a.updated);
}

function openSheet(s: Sheet) {
  mode = "sheet";
  current = s;
  input.value = s.text;
  autocomplete.close();
  evaluate();
  updateTitle();
  renderHistory();
  focusEditor();
  input.setSelectionRange(input.value.length, input.value.length);
}

function startNewSheet() {
  if (mode === "sheet" && !current.text.trim()) {
    openSheet(current);
    return;
  }
  openSheet(newSheet());
}

/** Queue a sheet for upload. Only once this device has signed in; the first sync uploads everything anyway. */
function markSheetDirty(id: string) {
  if (data.sync.userId && !data.sync.dirtySheets.includes(id)) data.sync.dirtySheets.push(id);
}

function onEdit() {
  lastInputAt = Date.now();
  if (mode === "globals") {
    data.globals = { text: input.value, updated: Date.now() };
    if (data.sync.userId) data.sync.globalsDirty = true;
  } else {
    current.text = input.value;
    current.updated = Date.now();
    if (!data.sheets.includes(current)) data.sheets.push(current);
    markSheetDirty(current.id);
    updateTitle();
  }
  evaluate();
  autocomplete.refresh();
  if (!sidebar.hidden) renderHistory();
  save(data);
  sync.later();
}

function toggleGlobals() {
  if (mode === "globals") {
    openSheet(current);
    return;
  }
  mode = "globals";
  input.value = data.globals.text;
  autocomplete.close();
  evaluate();
  updateTitle();
  focusEditor();
}

// ---------- history sidebar ----------

function relativeTime(t: number): string {
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const d = new Date(t);
  const today = new Date();
  if (d.toDateString() === today.toDateString())
    return d.toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

let activeIndex = 0;

function filteredSheets(): Sheet[] {
  const q = search.value.trim().toLowerCase();
  return liveSheets().filter((s) => !q || s.text.toLowerCase().includes(q));
}

function renderHistory() {
  if (sidebar.hidden) return;
  const items = filteredSheets();
  activeIndex = Math.min(activeIndex, Math.max(items.length - 1, 0));
  historyList.innerHTML = "";
  if (!items.length) {
    historyList.innerHTML = `<li class="h-empty">${search.value ? "No matches" : "No saved sheets yet"}</li>`;
    return;
  }
  items.forEach((s, i) => {
    const li = document.createElement("li");
    if (s === current && mode === "sheet") li.classList.add("current");
    if (i === activeIndex) li.classList.add("active");
    const last = lastValue(evaluateSheet(s.text, globalScope, globalFns).lines);
    li.innerHTML = `<div class="h-title"></div><div class="h-meta"><span></span><b></b></div><button class="h-del" title="Delete">×</button>`;
    li.querySelector(".h-title")!.textContent = sheetTitle(s);
    li.querySelector(".h-meta span")!.textContent = relativeTime(s.updated);
    li.querySelector(".h-meta b")!.textContent = last ? formatValue(last) : "";
    li.addEventListener("click", () => {
      openSheet(s);
      if (isTouch || narrow.matches || (!inTauri && webDrawer.matches)) toggleHistory(false); // the list covers the sheet on a phone
    });
    li.querySelector(".h-del")!.addEventListener("click", (e) => {
      e.stopPropagation();
      const dialog = $<HTMLDialogElement>("confirm-delete");
      $("delete-title").textContent = sheetTitle(s);
      dialog.returnValue = "";
      dialog.onclose = () => {
        if (dialog.returnValue === "delete" && !s.deleted) deleteSheet(s);
      };
      dialog.showModal();
    });
    historyList.appendChild(li);
  });
}

function deleteSheet(s: Sheet) {
  s.deleted = true;
  s.text = "";
  s.updated = Date.now();
  markSheetDirty(s.id);
  if (s === current) openSheet(newSheet());
  renderHistory();
  save(data);
  sync.later(500);
}

function toggleHistory(show = sidebar.hidden) {
  sidebar.hidden = !show;
  updateTitle();
  if (show) {
    search.value = "";
    activeIndex = 0;
    renderHistory();
    if (isTouch) input.blur(); // put the keyboard away while choosing
    else search.focus();
  } else {
    focusEditor();
  }
}

search.addEventListener("input", () => {
  activeIndex = 0;
  renderHistory();
});
search.addEventListener("keydown", (e) => {
  const items = filteredSheets();
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    activeIndex = (activeIndex + (e.key === "ArrowDown" ? 1 : -1) + items.length) % Math.max(items.length, 1);
    renderHistory();
    historyList.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter" && items[activeIndex]) {
    e.preventDefault();
    openSheet(items[activeIndex]);
    toggleHistory(false);
  }
});

// ---------- sync ----------

const SYNC_LABELS: Record<SyncStatus["state"], string> = {
  off: teamSync ? "On this device" : "Sign in to sync",
  syncing: "Syncing…",
  ok: "Synced",
  offline: "Offline",
  error: "Sync problem",
};

/** Another device changed things: refresh what's on screen without fighting the user's typing. */
function onRemoteChange(changed: string[], globalsChanged: boolean) {
  const typing = document.activeElement === input && Date.now() - lastInputAt < 2000;
  const reload = (text: string) => {
    if (typing || input.value === text) return;
    const caret = Math.min(input.selectionStart, text.length);
    input.value = text;
    input.setSelectionRange(caret, caret);
  };
  if (mode === "sheet" && changed.includes(current.id)) {
    if (current.deleted && !typing) openSheet(newSheet());
    else reload(current.text);
  }
  if (mode === "globals" && globalsChanged) reload(data.globals.text);
  evaluate();
  updateTitle();
  renderHistory();
}

const sync = createSync({
  getData: () => data,
  persist: () => save(data),
  onRemoteChange,
  onStatus: (s) => {
    syncBtn.dataset.state = s.state;
    syncLabel.textContent = SYNC_LABELS[s.state];
    syncBtn.title = s.message ?? (s.email ? `Signed in as ${s.email}` : teamSync ? "Local storage and team sync" : "Sync across devices");
    account.statusChanged();
  },
});

const account = createAccountPanel({
  status: () => sync.status(),
  syncNow: () => sync.now(),
  onSignedOut: () => {
    data.sync = { userId: null, lastRev: 0, dirtySheets: [], globalsDirty: false };
    save(data);
    void sync.now(); // resets the status to "Sign in to sync"
  },
  onClose: focusEditor,
});

syncBtn.addEventListener("click", () => {
  if (!sidebar.hidden) toggleHistory(false);
  if (account.isOpen()) return account.close();
  account.open();
});

// ---------- clipboard & window ----------

let toastTimer: number | undefined;
/** The last line with an answer. */
function lastResult(): LineResult | undefined {
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].value) return lines[i];
  return undefined;
}

/** Copies a line's answer; solved answers keep their extra decimals. */
async function copy(r: LineResult | undefined) {
  if (!r?.value) {
    if (r?.error) notify(r.error, 4500);
    return false;
  }
  const text = copyText(r.value, !!r.solvedFor);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    notify("Clipboard unavailable. Answer: " + text, 4500);
    return false;
  }
  replay(resultsInner.children[lines.indexOf(r)], "copied");
  notify("Copied " + text);
  return true;
}

function notify(message: string, duration = 1500) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.hidden = true), duration);
}

/** Restarts a CSS animation on an element by toggling its class. */
function replay(el: Element | undefined, cls: string) {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth; // let the browser see the class go before it comes back
  el.classList.add(cls);
}

function hide() {
  save(data, true);
  if (inTauri) void invoke("hide_window");
}

/** Called each time the hotkey brings the window up. */
function onSummoned() {
  app.classList.remove("away");
  replay(app, "summoned"); // a quick fade and lift as the window appears
  if (help.isOpen() || $<HTMLDialogElement>("confirm-delete").open) return;
  const stale = Date.now() - current.updated > data.settings.reopenMinutes * 60000;
  toggleHistory(false);
  if (account.isOpen()) account.close();
  // The help panel stays open, so a first-run guide opened at login is still there when summoned.
  if (mode === "globals" || (stale && current.text.trim())) openSheet(newSheet());
  else openSheet(current);
  void sync.now();
}

// ---------- events ----------

input.addEventListener("input", onEdit);
input.addEventListener("scroll", syncScroll);
for (const ev of ["keyup", "click", "select"]) input.addEventListener(ev, updateStatus);

resultsInner.addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>(".r");
  if (el?.dataset.line) void copy(lines[+el.dataset.line]);
});
answer.addEventListener("click", () => void copy(lastResult()));
$("btn-new").addEventListener("click", startNewSheet);
btnGlobals.addEventListener("click", toggleGlobals);
btnHistory.addEventListener("click", () => toggleHistory());
$("close-history").addEventListener("click", () => toggleHistory(false));

const help = createHelp({
  mod,
  isMac,
  isTouch,
  desktop: inTauri,
  onClose: focusEditor,
  // A new sheet with the worked example, as if it had been typed.
  onTryExample: (example) => {
    openSheet(newSheet());
    input.value = example;
    onEdit();
    input.setSelectionRange(0, 0);
    input.scrollTop = 0;
    syncScroll();
  },
});
function toggleHelp() {
  if (account.isOpen()) account.close();
  if (!sidebar.hidden) toggleHistory(false);
  help.toggle();
}
$("btn-help").addEventListener("click", toggleHelp);
if (inTauri) document.addEventListener("click", e => {
  if (!(e.target as Element).closest("a.project")) return;
  e.preventDefault();
  void invoke("open_project").catch(() => notify("Visit github.com/chrism-ai-labs/tally-web", 5000));
});
// Tapping the dimmed area around a panel closes it.
$("help").addEventListener("click", e => {
  const box = $("help").getBoundingClientRect();
  if (e.target === e.currentTarget &&
    (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)) help.close();
});
$("account").addEventListener("click", (e) => e.target === e.currentTarget && account.close());

document.addEventListener("keydown", (e) => {
  if ($<HTMLDialogElement>("confirm-delete").open || (help.isOpen() && e.key !== "F1")) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === "F1") {
    e.preventDefault();
    toggleHelp();
  } else if (e.key === "Escape") {
    e.preventDefault();
    if (account.isOpen()) account.close();
    else if (!sidebar.hidden) toggleHistory(false);
    else if (mode === "globals") openSheet(current);
    else hide();
  } else if (ctrl && e.key === "Enter") {
    e.preventDefault();
    void copy(lastResult()).then(copied => { if (copied) hide(); });
  } else if (ctrl && e.key.toLowerCase() === "n") {
    e.preventDefault();
    startNewSheet();
  } else if (ctrl && e.key.toLowerCase() === "h") {
    e.preventDefault();
    toggleHistory();
  } else if (ctrl && e.key.toLowerCase() === "g") {
    e.preventDefault();
    toggleGlobals();
  }
});

window.addEventListener("beforeunload", () => { void save(data, true); });
window.addEventListener("online", () => void sync.now());
window.addEventListener("focus", () => void sync.now());

async function main() {
  data = await load();
  syncBtn.hidden = !syncConfigured || !storageReady();
  const latest = liveSheets()[0];
  const fresh = latest && Date.now() - latest.updated < data.settings.reopenMinutes * 60000;
  openSheet(fresh ? latest : newSheet());
  if (!inTauri && location.search === "?guide") {
    help.open();
    // A subsequent reload should return to the sheet as usual.
    window.history.replaceState(window.history.state, "", location.pathname + location.hash);
  } else if (inTauri) {
    help.openIfNew();
  } else if (!latest) {
    help.suggest(input);
  }
  if (inTauri) {
    await listen("quit-requested", async () => {
      if (!storageReady() || await save(data, true)) await invoke("finish_quit");
      else await invoke("show_unsaved");
    });
    await listen("summoned", onSummoned);
    await listen("new-sheet", () => openSheet(newSheet()));
    // Fully faded while hidden, so the next summon starts from nothing rather than flashing the old sheet.
    // (If the summon event never comes, show it anyway rather than leave an empty window.)
    window.addEventListener("focus", () => setTimeout(() => app.classList.remove("away"), 250));
    await listen("hidden", () => {
      app.classList.add("away");
      save(data, true);
      void sync.now();
    });
  }
  if (!inTauri) {
    // The web (iPhone) version: coming back to it counts as opening Tally.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") onSummoned();
      else {
        save(data, true);
        void sync.now();
      }
    });
    registerOffline();
  }
  if (isTouch) {
    attachKeyRow($("keys"), input);
    fitToVisibleScreen();
  }
  void sync.now();
}

void main();
