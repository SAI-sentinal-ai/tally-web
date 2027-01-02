# Decisions

## 2027-01-03 Keep web sheets on the device

Build the public calculator with sync settings unset, as for the desktop downloads. This keeps calculations in the browser and removes the unused team sign-in. Keep the same site address, storage key and service worker so returning visitors can reopen their sheets. Self-hosting options remain available in the source. To undo the deployment, restore the previous page entry point and check online and offline loading.

## 2026-12-28 Move to Chrism AI

Keep the entire public history in the organisation. The original Pages repository continues to serve the app at the same address so existing home-screen installs and browser storage still work.

## 2026-12-28 Keep local setup separate from the hosted app

A local checkout lets people test the calculator without credentials. Use an isolated browser for the example so setup cannot change an existing sheet. Keep the live app one click away.

## 2026-12-28 Publish the source under GPLv3

Publish the web and desktop source together under `source/`. Retain the existing web address so home-screen installs and browser storage continue to work. Allow anyone to build locally without a sync account.

## 2026-12-28 Limit navigation caching

Only the application homepage can replace the saved offline page. A documentation or source URL must never become the offline calculator.
