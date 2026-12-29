import { evaluateSheet } from "../engine/evaluate";
import { copyText, formatValue } from "../engine/format";

/** A worked example that shows the main ideas in a few lines. */
export const EXAMPLE_SHEET = `# Pricing a tree (try changing the numbers)
tree = $120
freight = $45
cost = tree + 15% + freight
price = cost + 40%
margin(cost, price)
for margin = 40% what should price be?

# A day's pay
hours = 8am to 3pm
rate = $24.50/h
pay = hours * rate
take_home = pay after 15%

# Potting time
timeTaken = 1h30m
traysDone = 90
timePerTray = timeTaken / traysDone
`;

const SEEN_KEY = "tally-help-seen";

function seen(): boolean {
  try { return localStorage.getItem(SEEN_KEY) === "1"; } catch { return false; }
}

/** Each example has one editable number. The rest is ordinary Tally syntax. */
type Exercise = {
  name: string;
  title: string;
  task: string;
  field: string;
  before: string;
  after: string;
  initial: string;
  suggestion: string;
  tip: string;
  limit?: number;
  clock?: boolean;
};

export const hours: Exercise = {
  name: "Quick start", title: "Change the hours",
  task: "Replace 6 with 8. Watch the pay change.",
  field: "Hours", before: "hours = ", after: "\nrate = $85\npay = hours * rate",
  initial: "6", suggestion: "8", tip: "Each line can use the names above it.",
};

export function taxFor(value: string): Exercise {
  return {
    name: "Add tax", title: "Add tax to the pay", task: "Type 15 on the last line to add 15%.",
    field: "Tax percentage", before: hours.before + value + hours.after + "\npay + ", after: "%",
    initial: "", suggestion: "15", tip: "Use a minus sign for a discount.",
  };
}

export const topics: Exercise[] = [
  {
    name: "Percentages", title: "Try a 20% discount", task: "Change the discount from 10 to 20.",
    field: "Discount percentage", before: "price = $250\ndiscount = ", after: "%\nprice - discount",
    initial: "10", suggestion: "20", tip: "Use + instead of − to add a percentage.", limit: 100,
  },
  {
    name: "Markup & margin", title: "Try a 50% markup", task: "Change 40 to 50. Watch the margin on the last line.",
    field: "Markup percentage", before: "cost = $60\nprice = cost + ", after: "%\nmargin(cost, price)",
    initial: "40", suggestion: "50", tip: "Markup compares profit with cost. Margin compares it with the selling price.",
  },
  {
    name: "Solve backwards", title: "Find a price for a 40% margin", task: "Change the target from 25 to 40. Tally works out the selling price.",
    field: "Target margin", before: "cost = $60\nprice = $80\nmargin(cost, price)\nfor margin = ",
    after: "% what should price be?", initial: "25", suggestion: "40",
    tip: "The last line finds the new price and leaves the original price intact.", limit: 99.99,
  },
  {
    name: "Time & pay", title: "Finish work at 5pm", task: "Replace 3 with 5 to extend the shift.",
    field: "Finish time in the afternoon", before: "shift = 8am to ", after: "pm\nshift * $24.50/h",
    initial: "3", suggestion: "5", tip: "Use “to” for a time range or type a duration like 1h30m.", limit: 12, clock: true,
  },
  {
    name: "Units", title: "Price 750 grams", task: "Change the weight from 500 to 750.",
    field: "Weight in grams", before: "weight = ", after: "g\nweight in kg\n$12/kg * weight",
    initial: "500", suggestion: "750", tip: "Use “in” to convert units. Tally also converts them when calculating a price.",
  },
  {
    name: "Reusable formulas", title: "Change both fees at once", task: "Replace 10 with 15 in the formula.",
    field: "Fee percentage", before: "fee(x) = x * ", after: "%\nfee($250)\nfee($600)",
    initial: "10", suggestion: "15", tip: "Save the first line in Variables to use fee() in every sheet.",
  },
];

export function practice(exercise: Exercise, raw: string) {
  const trimmed = raw.trim().replace(",", ".");
  const number = exercise.after.startsWith("%") ? trimmed.replace(/%$/, "") : trimmed;
  const amount = Number(number);
  const valid = /^\d+(?:\.\d{1,2})?$/.test(number) && amount <= (exercise.limit ?? 99999)
    && (!exercise.clock || (amount > 0 && Number.isInteger(amount)));
  const text = exercise.before + (valid ? String(amount) : "") + exercise.after;
  const rows = evaluateSheet(text).lines;
  const values = rows.map(r => r.value ? formatValue(r.value, !!r.solvedFor) : r.fn ? "Formula" : "");
  const last = rows[rows.length - 1];
  const ready = valid && !!last.value && !rows.some(r => r.kind === "error");
  return {
    ready, text, values, amount, changed: ready && (exercise.initial === "" || amount !== Number(exercise.initial)),
    total: ready ? values[values.length - 1] : "",
    clipboard: ready && last.value ? copyText(last.value, !!last.solvedFor) : "",
  };
}

interface HelpHooks {
  mod: (s: string) => string;
  isMac: boolean;
  isTouch: boolean;
  desktop: boolean;
  onClose: () => void;
  onTryExample: (example: string) => void;
}

export function createHelp(hooks: HelpHooks) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const panel = get<HTMLDialogElement>("help");
  const chapters = get<HTMLSelectElement>("chapters");
  const title = get("lesson-title");
  const task = get("guide-task");
  const note = get("guide-note");
  const sheet = get("practice");
  const back = get<HTMLButtonElement>("prev");
  const next = get<HTMLButtonElement>("next");
  const start = get<HTMLButtonElement>("help-try");
  const count = get("guide-count");
  const names = [hours.name, ...topics.map(t => t.name), "Sheets & shortcuts"];
  names.forEach(name => chapters.add(new Option(name)));
  let step = 0;
  let worked = hours.initial;
  let tax = "";
  let drafts: string[] = [];
  let revision = 0;
  let completedSheet = "";

  function close() {
    if (!panel.open) return;
    revision++;
    panel.close();
    hooks.onClose();
  }

  function offerSheet(text: string) {
    start.hidden = false;
    start.onclick = () => {
      close();
      hooks.onTryExample(text);
    };
  }

  function shortcuts() {
    title.textContent = "Sheets & shortcuts";
    task.textContent = "Start a sheet with # Studio quote to give it a title.";
    const keys = hooks.isTouch ? "Tap an answer to copy. Use ⇥ for suggestions and ⌄ to hide the keyboard." :
      hooks.desktop ? hooks.mod("Ctrl+N opens a sheet, Ctrl+H opens History and Ctrl+G toggles Variables. F1 opens this guide.") :
      hooks.mod("Ctrl+Enter copies the last answer. Tab accepts a suggestion. Use Guide to practise again.");
    const shortcut = hooks.isMac ? "Control + Option + Space" : "Ctrl + Alt + Space";
    sheet.innerHTML = `<p><b>+ New</b> starts a blank sheet. Search <b>History</b> by name or calculation.
      After ten minutes away Tally opens a fresh sheet.</p>
      <p>Sheets save automatically on this device. ${hooks.desktop ? shortcut+" shows or hides Tally. Esc hides the window." : "Clearing site data can erase local sheets."}</p>
      <p>${keys}</p><a class="project" href="https://github.com/chrism-ai-labs/tally-web" target="_blank" rel="noopener noreferrer">Star Tally on GitHub ↗</a>`;
    start.textContent = "Open sample sheet";
    offerSheet(EXAMPLE_SHEET);
  }

  function show(browsing = false) {
    const version = ++revision;
    const topic = chapters.selectedIndex;
    const quick = topic === 0;
    const copying = quick && step === 2;
    const exercise = quick ? (step === 0 ? hours : taxFor(worked)) : topics[topic - 1];
    const input = document.createElement("input");
    const rows: HTMLElement[] = [];
    sheet.replaceChildren();
    note.textContent = "";
    note.className = "";
    get("help-body").scrollTop = 0;
    count.textContent = quick ? `${step + 1} of 3` : "";
    back.textContent = !quick ? "Quick start" : step ? "Back" : "Skip guide";
    next.hidden = true;
    next.classList.remove("hint");
    start.hidden = true;
    start.textContent = "Open in new sheet";
    if (!exercise) {
      shortcuts();
      if (!browsing) title.focus({ preventScroll: true });
      return;
    }

    const split = exercise.before.split("\n");
    const active = split.length - 1;
    const initial = quick ? (step ? tax : worked) : drafts[topic - 1];
    const example = practice(exercise, initial);
    title.textContent = copying ? "Copy the total" : exercise.title;
    task.textContent = copying
      ? `${hooks.isTouch ? "Tap" : "Click"} ${example.total} on the right to copy the number.`
      : exercise.task;
    input.id = "guide-value";
    input.value = initial;
    input.inputMode = exercise.clock ? "numeric" : "decimal";
    input.autocomplete = "off";
    input.setAttribute("aria-label", exercise.field);
    input.setAttribute("aria-describedby", "lesson-title guide-task guide-note");
    input.maxLength = 9;
    input.onfocus = () => input.select();
    // Mobile Safari sets the caret after dispatching click, undoing an immediate select().
    input.onclick = () => {
      if (!hooks.isTouch) return input.select();
      const value = input.value;
      setTimeout(() => {
        if (document.activeElement === input && input.value === value) input.select();
      }, 0);
    };

    const lines = example.text.split("\n");
    const last = lines.length - 1;
    lines.forEach((line, i) => {
      const row = document.createElement("div");
      row.className = "practice-row";
      const code = document.createElement("code");
      if (!copying && i === active) {
        code.append(split[active], input, exercise.after.split("\n")[0]);
        row.classList.add("editable");
      } else code.textContent = line;
      const value = document.createElement(copying && i === last ? "button" : "strong");
      rows.push(value);
      row.append(code, value);
      sheet.append(row);
    });

    if (copying) {
      rows.forEach((r, i) => r.textContent = example.values[i]);
      const button = rows[last];
      button.id = "copy-example";
      button.setAttribute("aria-label", "Copy " + example.total);
      note.textContent = "In a sheet, any answer can be copied this way.";
      next.hidden = false;
      next.textContent = "Skip copying";
      next.classList.add("hint");
      function finish() {
        completedSheet = example.text;
        next.classList.remove("hint");
        next.textContent = "Finish";
        next.onclick = close;
        offerSheet(example.text);
      }
      function skipCopy() {
        title.textContent = "Ready to start";
        task.textContent = "Open this example to edit any line, or finish to return to the calculator.";
        finish();
      }
      next.onclick = skipCopy;
      if (completedSheet === example.text) skipCopy();
      button.onclick = async () => {
        try {
          await navigator.clipboard.writeText(example.clipboard);
          if (version !== revision) return;
          title.textContent = "Copied " + example.clipboard;
          task.textContent = "It’s ready to paste. Open this example to edit any line, or finish the guide.";
          note.textContent = "Try more examples from the menu above.";
          note.className = "success";
          button.classList.add("done");
        } catch {
          if (version !== revision) return;
          task.textContent = "Clipboard access is blocked. Select the number below to copy it manually.";
          const manual = document.createElement("input");
          manual.readOnly = true;
          manual.value = example.clipboard;
          manual.setAttribute("aria-label", "Number to copy");
          note.replaceChildren(manual);
          manual.focus();
          manual.select();
        }
        finish();
      };
      if (!browsing) title.focus({ preventScroll: true });
      return;
    }

    function update() {
      if (exercise.after.startsWith("%")) input.value = input.value.replace(/%\s*$/, "");
      const result = practice(exercise, input.value);
      if (quick) {
        if (step === 0) {
          title.textContent = result.changed ? "The pay changed" : hours.title;
          task.textContent = result.changed ? "Try a different number of hours, or add tax." : hours.task;
        }
        if (step) tax = input.value;
        else worked = input.value;
      } else drafts[topic - 1] = input.value;
      input.style.width = Math.max(4, Math.min(10, input.value.length + 2)) + "ch";
      input.setAttribute("aria-invalid", String(!result.ready && !!input.value));
      rows.forEach((el, i) => {
        const text = !result.ready && i >= active ? "—" : result.values[i];
        if (el.textContent !== text) el.textContent = text;
      });
      note.className = "";
      if (!result.ready && input.value) {
        note.className = "error";
        note.textContent = exercise.clock ? "Use a whole hour from 1 to 12." :
          `Try ${exercise.suggestion}, or a number from 0 to ${exercise.limit ?? 99999} with up to two decimal places.`;
      } else if (!result.ready) {
        note.textContent = quick && step ? "The word pay carries the amount down from the line above." : `Enter ${exercise.suggestion} or try another number.`;
      } else if (result.changed) {
        note.className = "success";
        note.textContent = quick
          ? step ? `${result.values[2]} plus ${result.amount}% tax comes to ${result.total}.`
            : `${result.amount} ${result.amount === 1 ? "hour" : "hours"} at $85 = ${result.total}. The * means multiply.`
          : `${result.total} · ${exercise.tip}`;
      } else note.textContent = quick ? "This is a practice sheet. Nothing here is saved." : exercise.tip;

      start.hidden = true;
      next.hidden = false;
      next.classList.toggle("hint", !result.changed);
      if (!result.changed) {
        next.textContent = "Show me";
        next.onclick = () => {
          input.value = exercise.suggestion;
          update();
          if (!hooks.isTouch) input.select();
        };
      } else if (quick) {
        next.textContent = step ? "Try copying →" : "Add tax →";
        next.onclick = () => {
          if (step === 0) worked = String(result.amount);
          step++;
          show();
        };
      } else {
        next.hidden = true;
        offerSheet(result.text);
      }
    }
    input.oninput = update;
    input.onkeydown = e => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      if (!next.hidden) next.click();
      else if (!start.hidden) start.focus();
    };
    update();
    if (browsing) return;
    if (hooks.isTouch) title.focus({ preventScroll: true });
    else { input.focus({ preventScroll: true }); input.select(); }
  }

  const guide = get("btn-help");
  function clearSuggestion() {
    guide.classList.remove("suggested");
    guide.querySelector("span")!.textContent = "Guide";
  }

  function open() {
    clearSuggestion();
    if (panel.open) return;
    step = 0;
    completedSheet = "";
    worked = hours.initial;
    tax = "";
    drafts = topics.map(t => t.initial);
    chapters.selectedIndex = 0;
    panel.showModal();
    show();
    try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* session only */ }
  }
  // Keep arrow keys in the topic picker until the learner tabs away.
  chapters.onchange = () => show(document.activeElement === chapters);
  back.onclick = () => {
    if (chapters.selectedIndex) chapters.selectedIndex = 0;
    else if (step) step--;
    else return close();
    show();
  };
  get("help-close").onclick = close;
  panel.oncancel = e => { e.preventDefault(); close(); };
  return {
    isOpen: () => panel.open, close, open, toggle: () => panel.open ? close() : open(),
    openIfNew() {
      if (!seen()) open();
    },
    suggest(input: HTMLTextAreaElement) {
      if (seen()) return;
      guide.classList.add("suggested");
      guide.querySelector("span")!.textContent = "Try the guide";
      input.addEventListener("input", clearSuggestion, { once: true });
    },
  };
}
