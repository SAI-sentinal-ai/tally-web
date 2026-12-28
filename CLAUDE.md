# Tally

Tally is a notepad calculator for the web, iPhone, Windows and macOS.
Start by reading STATUS.md (where things stand) and DECISIONS.md (why things are the way they are).

## Check

Run `cd source && npm ci && npm test && npm run build:web`. Test in a fresh browser profile with invented sheets and sync disabled. See README.md for desktop prerequisites.

## Publishing

The canonical project is chrism-ai-labs/tally-web. GitHub Pages serves the separate SAI-sentinal-ai/tally-web deployment on main. Preserve the public source, licence, documentation and artwork. Verify the published app and its offline behaviour. Do not ship private credentials, account data or test sheets. Keep the existing Pages route stable for home-screen installs.
