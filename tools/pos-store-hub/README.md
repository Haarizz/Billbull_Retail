# BillBull Store Hub

An optional helper for a shop with several tills. Design: `docs/standalone-pos/STORE_HUB_DESIGN.html`.

It does three things:

- keeps a second copy of each till's pending offline sales and deposits it in the cloud (stored, never posted);
- counts the shop's stock, so two tills cannot both sell the last unit;
- passes the server-signed offline catalogue from one till to the others.

It is never required. A sale exists once the till has saved it, and when the hub is off, tills sell as they do without one. It holds no passwords, login tokens, cost prices or customer data.

## Requirements

- An always-on PC in the shop with a **fixed** LAN address, Node.js 18 or newer.
- Tills running the BillBull POS desktop app **0.3.0 or newer** (the version that carries `hubRequest`). Browser tills cannot use a hub.
- Offline selling enabled for the branch (`docs/standalone-pos/OFFLINE_MVP.md`).
- TCP port 19780 allowed through that PC's firewall, on the private network only.

## Set up (installer)

Run `BillBullStoreHubSetup-<version>.exe` on the hub PC (administrator; Node.js is not needed, the exe carries its own). It asks for a hub name, creates the keys, optionally opens TCP 19780 on **Private** networks only and starts the hub at boot as SYSTEM (a scheduled task with no time limit that restarts on failure; output goes to `%ProgramData%\BillBullStoreHub\hub.log`). At the end it shows the public key.

In BillBull Retail, as an administrator with the branch selected: **Customers & Sales → Offline Sales Review → Store hubs → Manage**, paste the key and choose **Add hub**. Run the `enroll` command the screen shows in **Start → BillBull Store Hub → Store Hub command prompt**.

For each till: **Start → BillBull Store Hub → New till pairing code** (valid 10 minutes, one till). On the till, open **Offline selling** (cloud button), enter the hub PC's address and the code, and choose **Pair with store hub**. A till that is re-enrolled for offline selling must be paired again.

Upgrading: run the new setup over the old one. It stops the hub, replaces the program and keeps the data folder, so the hub keeps its keys and every till's pairing. Uninstalling removes the task and firewall rule and also keeps the data folder.

Build: `npm run build:installer` (uses `pkg` and Inno Setup 6's `iscc` on the PATH) → `installer/output/BillBullStoreHubSetup-<version>.exe`. The installer is unsigned, so SmartScreen warns.

## Set up (from source)

With Node.js 18+, in this folder: `node server.js init --name "Front shop hub"`, then `node server.js enroll …` (the command Retail shows, with `node server.js` in place of `BillBullStoreHub`), then `node server.js run`; `node server.js pair-code` for each till.

Data is kept in `%ProgramData%\BillBullStoreHub` (`--data <folder>` or `BILLBULL_HUB_DATA` to change it). The folder holds the hub's private keys: restrict it to administrators (the installer does).

## Checking it

- **Hub status** in the Start menu (or `status`) lists paired tills and copies waiting; **Hub log** shows the log.
- `https://localhost:19780/pending` on the hub PC shows the same (the certificate warning is expected: tills pin it, browsers do not know it).
- A till's offline panel shows the hub connection and "Sales not yet copied".

## When something goes wrong

| Situation | What to do |
|---|---|
| A till is lost before it synchronised | Retail → Offline Sales Review: its copies show "copy from store hub". Post them, then abandon that till's offline authorisation |
| The hub PC is replaced | `init` on the new one, add it in Retail, revoke the old hub, then on each till unpair and pair again. Each till sends its pending sales to the new hub |
| "That machine does not know the pairing code" | Wrong address, or something between the till and the hub. Do not continue |
| A till shows `HUB_CERT_MISMATCH` | The hub was reinstalled: unpair and pair again |

## Limits

- The stock count is advice. It misses online sales, transfers and back-office changes made since its last snapshot (refreshed about once a minute while the hub is online).
- When the hub is unreachable, or a till has not noticed it is back, the till does not ask it and the last unit can be sold twice.
- With the branch's stock check on, a till is refused what the hub says is gone. There is no supervisor override.

## Tests

`npm test` (no install needed).
