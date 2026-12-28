import { evaluateSheet } from "../engine/evaluate";
import { formatValue } from "../engine/format";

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

export const lessons = [
  {
    name: "First sum", title: "Change the hours. See the total.",
    text: "Write one calculation per line. Give a number a name with = and use the name again below.",
    lines: "hours = 6\nrate = $85\nhours * rate", swap: ["6", "8"],
    action: "Try 8 hours", hint: "In a sheet, select an answer to copy it. Open this example in a new sheet to edit any line.",
  },
  {
    name: "Percentages", title: "Update a quote in one edit",
    text: "Type + 15% to add tax, or use 15% of a value to show just the tax.",
    lines: "cost = $340\ntax = 15% of cost\ncost + tax", swap: ["340", "500"],
    action: "Try $500", hint: "For a discount, try cost - 15% on another line.",
  },
  {
    name: "Margins", title: "Markup and margin differ",
    text: "Markup compares profit with cost. Margin compares profit with the selling price. A 40% markup gives a 28.57% margin.",
    lines: "cost = $60\nprice = cost + 40%\nmargin(cost, price)", swap: ["40%", "50%"],
    action: "Try 50% markup", hint: "Use markup(cost, price) to check the markup.",
  },
  {
    name: "Solve backwards", title: "Find the price for a target margin",
    text: "Start with a cost and a price. The last line asks Tally to solve for the price without changing the original figures.",
    lines: "cost = 60\nprice = 80\nmargin(cost, price)\nsolve price: margin(cost, price) = 40%", swap: ["40%", "25%"],
    action: "Target 25%", hint: "Another way to ask is “for margin = 40% what should price be?”",
  },
  {
    name: "Time & units", title: "Turn a shift into pay",
    text: "Use “to” for a time range and “in” for a conversion. Rates work with hours, weights and other units.",
    lines: "shift = 8am to 3pm\nshift * $24.50/h\n4 kg in g\n$12/kg * 500g", swap: ["3pm","5pm"],
    action: "Finish at 5pm", hint: "For a duration, type 1h30m. Use min for minutes and m for metres.",
  },
  {
    name: "Reuse formulas", title: "Keep a formula for next time",
    text: "Open Variables to save rates or formulas for every sheet. In a regular sheet the same names belong to that sheet alone.",
    lines: "fee(x) = x * 10%\nfee($250)\nfee($600)", swap: ["10%", "15%"],
    action: "Set fee to 15%", hint: "Type the first few letters of a name, then press Tab to accept a suggestion.",
  },
] as const;

export function practiceLines(index: number, changed: boolean) {
  const lesson = lessons[index];
  const text = changed ? lesson.lines.replace(lesson.swap[0], lesson.swap[1]) : lesson.lines;
  const rows = evaluateSheet(text).lines;
  return text.split("\n").map((line, i) => {
    const r = rows[i];
    const result = r.kind === "function" ? "Formula" : r.value ? formatValue(r.value, !!r.solvedFor) : "?";
    return { line, result };
  });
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
  const panel = document.querySelector<HTMLDialogElement>("#help")!;
  const body = document.getElementById("help-body")!;
  const chapters = document.querySelector<HTMLSelectElement>("#chapters")!;
  const back = document.getElementById("prev")!;
  const next = document.getElementById("next")!;
  const start = document.getElementById("help-try")!;
  const names = [...lessons.map(l => l.name), "Sheets & shortcuts"];
  names.forEach((title,i) => chapters.add(new Option(`${i+1}. ${title}`, String(i))));
  let index = 0;
  let example = "";
  function close() {
    if (!panel.open) return;
    panel.close();
    hooks.onClose();
  }
  function show(i: number) {
    index = i;
    chapters.selectedIndex = i;
    const final = i === lessons.length;
    document.getElementById("guide-progress")!.style.width = `${100 * (i+1)/names.length}%`;
    back.hidden = !i;
    next.textContent = final ? "Done" : "Next →";
    start.textContent = final ? "Try a sample sheet" : "Open in new sheet";
    if (final) {
      example = EXAMPLE_SHEET;
      const keys = hooks.isTouch ? "Tap an answer to copy. The extra maths keys include ⇥ for suggestions and ⌄ to hide the keyboard." :
        !hooks.desktop ? hooks.mod("Use the buttons above the sheet. Ctrl+Enter copies the last answer. Open Guide to revisit these examples.") :
        hooks.mod("Ctrl+Enter copies the last answer. Ctrl+N opens a sheet, Ctrl+H opens History and Ctrl+G toggles Variables. Press F1 for this guide.");
      const shortcut = hooks.isMac ? "Control + Option + Space" : "Ctrl + Alt + Space";
      body.innerHTML = `<h2 id="lesson-title" tabindex="-1">Find a sheet again</h2>
        <p><b>+ New</b> starts a clean sheet. Begin with <code># Studio quote</code> for a title. Search <b>History</b> by name or calculation.</p>
        <p>Sheets save automatically on this device. After ten minutes away Tally opens a fresh sheet. The previous one stays in History.</p>
        <p>${keys} ${hooks.desktop ? shortcut+" shows or hides Tally. Esc hides the window." : "Clearing site data can erase local sheets."}</p>
        <a class="project" target="_blank" rel="noopener noreferrer" href="https://github.com/chrism-ai-labs/tally-web">Star Tally on GitHub ↗</a>`;
    } else {
      const lesson = lessons[i];
      body.innerHTML = `<h2 id="lesson-title" tabindex="-1">${lesson.title}</h2><p>${lesson.text}</p>
        <div class="practice" aria-live="polite"></div><button id="change-value"></button>
        <p class="tip">${lesson.hint}</p>`;
      const change = document.getElementById("change-value")!;
      const preview = body.querySelector(".practice")!;
      let changed = false;
      const render = () => {
        const rows = practiceLines(index, changed);
        example = rows.map(r => r.line).join("\n");
        preview.replaceChildren(...rows.map(({line, result}) => {
          const row = document.createElement("div");
          const expression = document.createElement("code");
          expression.textContent = line;
          const value = document.createElement("strong");
          value.textContent = result;
          row.append(expression, value);
          return row;
        }));
        change.textContent = changed ? "Reset example" : lesson.action;
      };
      change.onclick = () => { changed = !changed; render(); };
      render();
    }
    body.scrollTop = 0;
    document.getElementById("lesson-title")!.focus({preventScroll:true});
  }
  function open() {
    if (panel.open) return;
    panel.showModal();
    show(0);
    try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* session only */ }
  }
  chapters.onchange = () => show(chapters.selectedIndex);
  next.onclick = () => index === lessons.length ? close() : show(index + 1);
  back.onclick = () => show(index - 1);
  start.onclick = () => { close(); hooks.onTryExample(example); };
  document.getElementById("help-close")!.onclick = close;
  panel.oncancel = e => { e.preventDefault(); close(); };
  return {
    isOpen: () => panel.open, close, open, toggle: () => panel.open ? close() : open(),
    openIfNew() {
      try { if (localStorage.getItem(SEEN_KEY) === "1") return; } catch { /* unavailable */ }
      open();
    },
  };
}
