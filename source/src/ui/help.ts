/** The ⓘ panel: a short guide to Tally, with a sample sheet to try. */

/** A worked example that shows the main ideas in a few lines. */
export const EXAMPLE_SHEET = `# Pricing a tree (try changing the numbers)
tree = $120
freight = $45
cost = tree + gst + freight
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

interface HelpHooks {
  /** "Ctrl+" becomes "⌘" on a Mac. */
  mod(text: string): string;
  isMac: boolean;
  /** Phone or tablet: tips instead of keyboard shortcuts. */
  isTouch: boolean;
  onTryExample(): void;
  onClose(): void;
}

const code = (s: string) => `<code>${s.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</code>`;

const SHORTCUTS = (mod: (s: string) => string, isMac: boolean) => `
    <h4>Shortcuts</h4>
    <table>
      <tr><td>${isMac ? "⌃⌥Space" : "Ctrl+Alt+Space"}</td><td>Open or hide Tally, from any app</td></tr>
      <tr><td>Esc</td><td>Hide</td></tr>
      <tr><td>${mod("Ctrl+Enter")}</td><td>Copy the last answer and hide</td></tr>
      <tr><td>${mod("Ctrl+N")}</td><td>New sheet</td></tr>
      <tr><td>Tab</td><td>Accept a suggestion as you type</td></tr>
    </table>`;

const PHONE_TIPS = `
    <h4>On a phone</h4>
    <table>
      <tr><td>= + − × ÷ %</td><td>The row above the keyboard types these</td></tr>
      <tr><td>⇥</td><td>Use the highlighted suggestion (or tap it)</td></tr>
      <tr><td>⌄</td><td>Hide the keyboard</td></tr>
    </table>`;

function content(mod: (s: string) => string, isMac: boolean, isTouch: boolean): string {
  const tap = isTouch ? "Tap" : "Click";
  const keyHint = (k: string) => (isTouch ? "" : ` (${mod(k)})`);
  return `
    <h3>How Tally works</h3>
    <p>Type a sum on each line. The answer appears on the right. ${tap} an answer to copy it.</p>

    <h4>Name things</h4>
    <p>${code("tree = 120")} then ${code("tree * 3")}. Names are one word, like ${code("orange_cost")}.</p>

    <h4>Percentages and pricing</h4>
    <p>${code("120 + 15%")} → 138 · ${code("15% of 120")} → 18 · ${code("pay after 15%")} takes 15% off · ${code("markup(cost, price)")} · ${code("margin(cost, price)")}</p>

    <h4>Times</h4>
    <p>${code("1h30m")}, ${code("90min")}, ${code("45s")}. ${code("1h30m / 90")} → 1min. ${code("t in min")} → 90 min. ${code("wage = 25 / 1h")} then ${code("wage * t")}.</p>
    <p>Times of day: ${code("7am to 6pm")} → 11h · ${code("7am to 6pm in h")} → 11 · ${code("10pm to 6am")} → 8h. Pay: ${code("rate = $24.50/h")} then ${code("hours * rate")} → $.</p>

    <h4>Work backwards</h4>
    <p>Write an equation and ask about one name in it, in your own words: ${code("for margin = 40% what should price be?")} · ${code("if yearspend = 1000 how many coffee?")} · ${code("how many trays if trays * 1min = 8h")}</p>

    <h4>Units</h4>
    <p>${code("200ml")}, ${code("4kg")}, ${code("3 g/L")}, ${code("100 km/h")}, ${code("2 m2")}. Convert with ${code("in")}: ${code("4kg in g")} → 4,000 g · ${code("40kg / 800ml in g/L")} → 50,000 g/L · ${code("$12/kg * 500g")} → $6. Lower-case m is metres; minutes are min.</p>

    <h4>Saved variables and formulas</h4>
    <p>Open <b>Variables</b>${keyHint("Ctrl+G")} for things every sheet can use, like ${code("gst = 15%")} or your own formula ${code("pm(cost, price) = (price - cost) / price as %")}.</p>

    <h4>Sheets and history</h4>
    <p>Each time you open Tally you get a fresh sheet (unless you used it in the last 10 minutes). Old sheets are in <b>History</b>${keyHint("Ctrl+H")}. Comments start with ${code("#")}.</p>

    ${isTouch ? PHONE_TIPS : SHORTCUTS(mod, isMac)}

    <p class="muted">Sync your sheets between devices from the button at the bottom right.</p>

    <div class="acct-row">
      <button class="primary" id="help-try">Try an example</button>
      <button class="link" id="help-close">Close</button>
    </div>`;
}

export function createHelp(hooks: HelpHooks) {
  const panel = document.getElementById("help")!;
  const body = document.getElementById("help-body")!;
  const isOpen = () => !panel.hidden;

  function close() {
    panel.hidden = true;
    hooks.onClose();
  }

  function open() {
    body.innerHTML = content(hooks.mod, hooks.isMac, hooks.isTouch);
    body.querySelector("#help-try")!.addEventListener("click", () => {
      close();
      hooks.onTryExample();
    });
    body.querySelector("#help-close")!.addEventListener("click", close);
    panel.hidden = false;
    panel.scrollTop = 0;
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* storage blocked: the guide just shows again next time */
    }
  }

  /** First run on this device: show the guide once. */
  function openIfNew() {
    let seen = false;
    try {
      seen = localStorage.getItem(SEEN_KEY) === "1";
    } catch {
      seen = false;
    }
    if (!seen) open();
  }

  return { isOpen, open, close, openIfNew, toggle: () => (isOpen() ? close() : open()) };
}
