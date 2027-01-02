# Tally

**[Try Tally in your browser](https://sai-sentinal-ai.github.io/tally-web/)** · [Watch the 32-second demo](https://sai-sentinal-ai.github.io/tally-web/docs/tally-demo.mp4?v=2) · [Copy the example](#try-it-in-a-minute)

Install Tally on [Mac or Windows](https://github.com/chrism-ai-labs/tally-web#mac-and-windows), [Android](https://github.com/chrism-ai-labs/tally-web#android) or [iPhone](https://github.com/chrism-ai-labs/tally-web#iphone).

[![Watch Tally work out a studio quote in 32 seconds. Three overlapping sheets show the quote, everyday maths and saved formulas.](docs/tally-demo.jpg)](https://sai-sentinal-ai.github.io/tally-web/docs/tally-demo.mp4?v=2)

**A notepad that does the maths as you type.** Change six hours to eight and the labour, tax and total all update. You can try it without an account.

[Read the source](source/) · [Build your own copy](#build-your-own-copy) · [GPLv3](LICENSE) · [Report an issue](https://github.com/chrism-ai-labs/tally-web/issues) · [Project home](https://github.com/chrism-ai-labs/tally-web)

## Set up with an agent

For your own local copy, paste this into Claude Code, Codex, Antigravity, OpenCode or another coding agent with terminal access.

```text
Run https://github.com/chrism-ai-labs/tally-web locally for me.
Read the README and use a fresh checkout. For this session only,
unset VITE_SUPABASE_URL and VITE_SUPABASE_KEY to keep sync off.
From source/ with Node 22, run npm ci, npm test and npm run build:web.
Start npm run dev -- --host 127.0.0.1 and check the local URL.
If you can use a browser, check that 15% of $240 gives $36 in
a fresh profile. Leave the server running if possible.
Give me the link, what you verified and how to stop and restart it.
```

Use the same address each time to see your local sheets. The hosted app and your local copy store sheets separately.

<details>
<summary>Prefer a Mac or Windows installer?</summary>

```text
Build the desktop version of https://github.com/chrism-ai-labs/tally-web
for this Mac or Windows PC. Follow the README’s desktop instructions
from source/ in a fresh checkout. Check the Tauri 2 prerequisites
first and ask before changing system tools. For this session only,
unset VITE_SUPABASE_URL and VITE_SUPABASE_KEY. Run npm ci and npm test,
then build the installer for this OS. Verify it and show me the file.
Leave installation, distribution signing and notarisation to me.
```

</details>

## Try it in a minute

[Open Tally](https://sai-sentinal-ai.github.io/tally-web/) and paste the quote from the demo into a new sheet.

```text
# Studio quote
materials = $340
hours = 6
labour = hours * $85
subtotal = materials + labour
tax = 15% of subtotal
subtotal + tax
```

The total is **$977.50**. Change `hours` to `8` and it becomes **$1,173**. Every line that uses your hours updates with it.

| Try this | What you get |
| --- | --- |
| `15% of $240` | A percentage of a price |
| `4 kg in g` | A unit conversion |
| `margin(60, 100)` | The margin on a sale |
| `for margin(cost, price) = 40% what should price be?` | Solve backwards after defining `cost = 60` and `price = 80` |

### Take it with you

- **Web** · Open the [live calculator](https://sai-sentinal-ai.github.io/tally-web/). No account is required for local sheets. Open the help panel for more examples.
- **Phone** · Follow the [Android](https://github.com/chrism-ai-labs/tally-web#android) or [iPhone](https://github.com/chrism-ai-labs/tally-web#iphone) instructions to install the web app.
- **Windows and Mac** · Build the desktop app below. Press Ctrl + Alt + Space on Windows or Control + Option + Space on Mac to summon it.

<details>
<summary>See the phone layout</summary>

<img src="docs/mobile.png" width="360" alt="The same workshop calculation on a phone, with answers on the right.">

</details>

The web app saves sheets in this browser on this device. The desktop app saves them on the computer. Sheets do not sync between devices. Keep a copy of important calculations before switching devices or clearing site data. Self-hosters can configure their own sync service.

## Build your own copy

Use Node.js 22 and npm. The web build works without credentials.

```sh
git clone https://github.com/chrism-ai-labs/tally-web.git
cd tally-web/source
npm ci
npm test
npm run build:web
npm run dev
```

Open the address printed by Vite. The web build goes to `source/dist/`. The deployed site at the repository root uses relative paths so existing home-screen installations keep working.

### Desktop

Install the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform, including Rust. From `source/`, run `npm run tauri dev` to test the app. To build an installer, choose the appropriate command.

```sh
# Windows
npm run tauri build -- --bundles nsis
# macOS
npm run tauri build -- --bundles app,dmg
```

### Optional sync

Use a separate Supabase project you control. Review [the schema and access policies](source/supabase/migrations/001_sync.sql) before applying them. Configure email one-time codes. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` in `source/.env.local` and rebuild. Use only a publishable key. Vite embeds both values in the client. Never put service credentials in client configuration.

## Inside Tally

- [Expression engine and tests](source/src/engine/) cover operators, names, units, percentages and solving for a variable.
- [Desktop shell](source/src-tauri/) handles the shortcut, tray, menus and local files.
- [Sync and merge tests](source/src/sync/) cover how sheets reconcile across devices.

## Licence

Copyright © 2026 [Chrism AI](https://github.com/chrism-ai-labs). Tally is free software under the [GNU General Public License, version 3 only](LICENSE). It comes without warranty. Third-party dependencies retain their own licences. See the [web dependency notices](THIRD_PARTY_NOTICES.md).
