# DAT Load Monitor — Setup

## Quick setup (automated)

```bash
npm install
npm run setup
```

The script does the typing for you: it makes the extension key, creates the database, deploys the site, sets the access key, builds the extension and saves your details. It stops and asks you to do only the parts nobody can do for you:
- **Sign in to Cloudflare** in the browser window it opens (a free account is enough).
- **Create the Google sign-in client** (it prints the exact steps, section 3 below) and paste the Client ID back.
- **Load the unpacked extension** in Chrome (`chrome://extensions` → Developer mode → Load unpacked → `dist/extension`) and paste the dashboard address and access key into its Options (the script prints both at the end).
- **Click Sign in to Gmail** in the extension popup.

It is safe to run again: progress is saved in `.local/setup-state.json` (which holds your access key, so keep it private) and finished steps are skipped, so after a problem fix it and re-run `npm run setup`. **Never delete that file** (or `extension/build.config.json`): they hold your access key and the permanent extension key. Both are kept out of git on purpose, so **back them up together** (copy `.local/` and `extension/build.config.json` to a safe place). If one gets damaged, repair it in a text editor or restore it from your backup.

To preview without changing anything, run `npm run setup -- --dry-run` (the `--` matters: without it npm swallows the flag, although the script also recognises that case). Options:
- `--skip-deploy`: do everything except deploy and the access key. On a first run this also skips steps 8 and 9, because they need the deployed site; run `npm run setup` again without it to finish.
- `--oauth-client-id <id>`: give the Google Client ID up front. A different id than the saved one re-runs the Client ID and build steps.
- `--dat-match <pattern>`: the DAT address the extension watches. By default the build uses the real DAT address `https://one.dat.com/*` (overwriting whatever the config had, with a note); use this for the mock-page self-test, e.g. `--dat-match "http://localhost:8765/*"`.
- `--show-key`: print the saved access key and exit (keep it private).
- `--state-file <path>`: keep the progress file somewhere else.

What it changes on your computer: it writes `extension/build.config.json`, `.local/setup-state.json` and the database id in `api/wrangler.toml` (a tracked file, so `git status` shows that edit). The access key is stored on Cloudflare as a secret; if the site already has one, the script never replaces it silently: you either paste the existing key or type `ROTATE` for a new one (which logs the dashboard out until you paste the new key into the extension Options).

If a step stops with a Cloudflare message, the script explains the three common first-time problems:
- **No workers.dev address yet**: open <https://dash.cloudflare.com> → **Workers & Pages** once, choose a subdomain, then re-run.
- **Email address not verified**: click the link in Cloudflare's verification email (or request a new one from your profile), then re-run.
- **Several Cloudflare accounts**: set the `CLOUDFLARE_ACCOUNT_ID` environment variable to the account you want (its Account ID is shown in the dashboard), then re-run.

The manual steps below remain as the fallback and as the explanation of what the script does. Sections 8 (DAT calibration) and 9 (self-test with the mock DAT page) are still done by hand after the script finishes.

You will set up four things: a Google sign-in for Gmail, the website (on Cloudflare), the Chrome extension, and phone alerts (ntfy). Allow about 45 minutes the first time.

> **Read this first.** Automated reading of DAT and auto-emailing brokers may break DAT's terms of service and could get your DAT account flagged. Start in **Review mode** (the default): you approve every email yourself. Keep the scan interval at 5 minutes or slower. Use at your own risk.

> **Good to know.** Run the extension in **one Chrome profile per dashboard**. If two installs (two profiles or two computers) talk to the same site, both could email the same approved load.

## 0. What you need
- Node.js 20 or newer, Google Chrome, a Gmail account, a free Cloudflare account, a phone.

## 1. Install and test
```bash
npm install
npm test
```
All tests should pass.

## 2. Make the extension's permanent ID
```bash
node scripts/gen-extension-key.mjs
```
Copy the `key` and `extensionId` it prints somewhere safe. Keep using the same pair forever (a new one changes the ID and breaks the Google sign-in).

## 3. Google Cloud (lets the extension use your Gmail)
1. Go to <https://console.cloud.google.com>, create a project (e.g. "DAT Monitor").
2. **APIs & Services → Library**: enable **Gmail API**.
3. **APIs & Services → OAuth consent screen**: User type **External**, fill in the app name and your email, then add yourself under **Test users**. Leave the app in **Testing** (no Google review is needed). Add these two scopes: `…/auth/gmail.send` and `…/auth/gmail.readonly`.
4. **Credentials → Create credentials → OAuth client ID**: Application type **Chrome Extension**; **Item ID** = the `extensionId` from step 2. Copy the **Client ID**.
5. In Testing mode Google signs you out about every 7 days. When emails stop, open the extension popup and click **Sign in to Gmail**.

## 4. Deploy the website and database (Cloudflare)
```bash
npx wrangler login
npx wrangler d1 create dat-monitor
```
Copy the `database_id` it prints into `api/wrangler.toml` (replace the all-zero id). Then:
```bash
npm run db:remote
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
npx wrangler secret put ACCESS_KEY --config api/wrangler.toml
npm run deploy
```
Paste the random string from the second command when asked for the secret — **this is your access key**; save it. The secret prompt shows no characters while you paste: paste, then press Enter. `wrangler d1 create` or the first `wrangler secret put` may ask whether to create the Worker (`dat-load-monitor`) first: answer yes. `npm run deploy` prints your site address (like `https://dat-load-monitor.yourname.workers.dev`). Open it and sign in with the access key.

## 5. Build and load the extension
1. Copy `extension/build.config.example.json` to `extension/build.config.json` and fill in the values below. The example file contains placeholders: replace **every** value. Building with the unedited example stops with a clear error.
   - `datMatches`: `["https://one.dat.com/*"]`
   - `apiOrigin`: your site address from step 4 (no trailing slash)
   - `oauthClientId`: the Client ID from step 3
   - `key`: the `key` from step 2
2. `npm run build:ext`
3. Chrome → `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose the `dist/extension` folder. The extension ID shown must equal your `extensionId`.
4. Open the extension's **Options**: paste your site address into **Dashboard address** and your key into **Access key** → **Save** → **Test connection** (it should say "Connected").
5. Click the extension icon → **Sign in to Gmail** and approve.

## 6. Phone alerts
Install the free **ntfy** app, subscribe to a long random topic name (e.g. `dat-monitor-` plus 12 random letters/numbers), and enter the same topic on the site's **Settings → Alerts**.

## 7. Set your filters
On the site → **Settings**: destinations, RPM range, and the rest; fill in your name/company/MC/phone and check the email preview; **Save**. Leave **Mode = Review** until you trust it.

## 8. Connect to DAT (calibration)
1. Log in to DAT One in Chrome and open a load search with results. Keep that tab open (the extension reads every open DAT tab, so one search tab is enough).
2. Click the extension icon → **Calibrate**. You get a report: how many DAT responses were captured, how many loads were recognized, and which fields (`rate`, `miles`, `brokerMc`, `brokerEmail` …) were found.
3. If loads are recognized and `rate`/`miles` are found: you are done. Note that `brokerEmail` appears only for loads whose details DAT has loaded (for example when you open the load); loads without an email show as **No email — call** on the site (see "No email — call" below: the extension picks the email up later by itself).
4. If nothing or few fields are recognized: copy the Calibrate report (it lists the raw field names under `sampleRawKeys`) and edit `extension/src/content/fieldMap.ts` so the lists contain DAT's real names; then `npm run build:ext` and click **Reload** on the extension in `chrome://extensions`, and reload the DAT tab.
5. The Calibrate report is JSON with a `network` part and a `domFallback` part. It lists the raw field names under `sampleRawKeys` down to four levels deep (for example `rateInfo.rate.rateUsd`, at most 300 names), so if a field the map expects (for example `rateInfo.rate.rateUsd`) is not shown, look at the page's network responses in Chrome DevTools (Network tab, filter `graphql`, find the response containing "findLoads") to see the real names.
6. **Check that load IDs are stable.** Run **Calibrate** twice a few minutes apart on the same search and compare the `datLoadId` (and the raw `resultId`) of the same load in both reports. They must be the same. If DAT issues new IDs on every search, the same load would be alerted (and, in Auto mode, emailed) again and again: stay in Review mode and adjust the `id` list in `extension/src/content/fieldMap.ts` to a field that stays the same.

**How Auto mode behaves.** In Auto mode a match is emailed in the same scan that finds it. A match the extension cannot send right away (quiet hours, the daily email cap, the wait between emails to the same broker, Gmail sign-in expired, or paused) is not sent later by itself: it is left on the site as **Needs approval**, and goes out only if you click **Send email**.

**No email — call.** Many DAT search results do not include the broker's email; DAT sends it only with a load's details. When DAT later shows the broker's contact (for example when you open the load, or the load's `mailto:` link is on the page), the extension picks the email up on a later scan, sends a **Broker email found** alert and moves the load to **Needs approval** (in Auto mode it emails the broker in that scan). Until then, call the broker.

## 9. Test everything without touching DAT (recommended before real use)

**Before you start.** The mock load is always Atlanta, GA → Dallas, TX, 800 miles, $2,400 ($3.00/mi), 20 miles deadhead, Van, 40,000 lb, 53 ft, Full, pickup tomorrow's date (set when the mock starts), broker "Mock Logistics" (MC 123456, credit score 90, days-to-pay 28). If your real Settings exclude it, it is silently skipped, and quiet hours or a low daily cap silently block the emails. **Easiest: write down your current Settings values (or take a screenshot), then clear or relax every filter on the Settings page for the test.** If you would rather keep some, make sure each of these lets the mock load through:
- **Origins** are empty or include `GA` / `Atlanta, GA`, and **Destinations** are empty or include `TX` / `Dallas, TX`.
- **Max deadhead** is empty or at least 20.
- **Min RPM** is 3.00 or lower, and **Max RPM** is empty or at least 3.00. **Min total rate** is empty or at most 2400.
- **Min net profit per load** is empty, or your **cost per mile** leaves $2,400 minus (800 loaded + 20 deadhead miles) × cost per mile above it. Net profit counts loaded plus deadhead miles, and if **My cost per mile** is empty, a **Min net profit** setting makes every load fail.
- **Equipment** includes Van, or is empty. **Size** is Any or Full.
- **Max weight** is empty or at least 40000, and **Max length** is empty or at least 53.
- No pickup-date window, or one that includes tomorrow's date.
- No **Do-not-use list** entry (Mock Logistics, MC 123456 or the broker email), **Min credit score** or **Max days to pay** setting that would exclude it.
- **Mode** is **Review** (steps 4–5 need Needs approval, then Send email; Auto is switched on only in step 7).
- **Only scan between** (active hours) is off, **Quiet hours** are off, and **Max emails per day** is high enough (for example 50).

If no match appears, look at the popup's **Last result** line:
- "N read, 0 new" while the **Loads** page shows nothing new: the load was read but filtered out. Re-check the list above (filtered-out loads are never sent to the site, so they do not show on the Loads page).
- "skipped (outside active hours)": turn **Only scan between** off.
- "skipped (no DAT tab)": the mock page tab at <http://localhost:8765> is not open, or needs a reload after you reloaded the extension.
- "skipped (paused)": click **Resume** in the popup.

1. Set `datMatches` in `extension/build.config.json` to `["http://localhost:8765/*"]`, run `npm run build:ext`, reload the extension.
2. In Options set **DAT refresh button selector** to `#refresh`, then click **Save**.
3. Run `node scripts/serve-mock-dat.mjs second.mailbox@example.com` and open <http://localhost:8765>. Use the address of a **second mailbox you control and can read** (a different Gmail or another account) as the broker email, not the Gmail account the extension is signed in to.
4. In the popup click **Scan now**. Expected: a Chrome notification and a phone push; the load appears on the site as **Needs approval**.
5. On the site click **Send email**, then **Scan now** again. Expected: an email arrives in the second mailbox; the load shows **Email sent**.
6. Reply to that email **from the second mailbox**, then click **Scan now**. Expected: the reply appears under the load, status **Replied**. A reply sent from the same mailbox the extension is signed in to is deliberately ignored (it counts as your own mail), so if you only have one mailbox, skip this step: steps 4–5 still prove the alert, the approval and the sending (the email arrives in that mailbox).
7. Click **Pause** → scans stop. To check: while paused, click **Scan now**; the popup's **Last result** shows "skipped (paused)". Then click **Resume** (the popup button reads "Resume" while paused; nothing is scanned until you do). On the site set **Settings → Sending → Wait between emails to the same broker** to `0` (all mock loads share one broker email and step 5 already emailed it, so the default 60 minutes would block the automatic send), switch the site to **Auto** mode and repeat step 4: the email should send by itself.
8. When done, undo every temporary change by restoring the values you wrote down: on the site, your **Mode** (Review is recommended), **Wait between emails to the same broker** (default 60), all your filters, active hours, quiet hours and **Max emails per day**; in the extension's Options, clear **DAT refresh button selector** and click **Save**; and put `datMatches` back to `["https://one.dat.com/*"]`, run `npm run build:ext`, and click **Reload** on the extension in `chrome://extensions`.

The self-test loads (mock-1, mock-2, …) stay in the site's Loads list afterwards; click **Skip** on any that still show buttons to clear them.

## Troubleshooting
| Symptom | Likely cause / fix |
|---|---|
| Popup says "Not configured" | Fill in Options (**Dashboard address** + **Access key**). |
| "Needs sign-in" | Click **Sign in to Gmail** (this is needed about weekly in Testing mode). |
| Nothing found on DAT | Is a search with results open in a tab? Reload that tab after installing/reloading the extension. Run **Calibrate**. |
| Many loads say "No email — call" | DAT only includes the broker's email when a load's details are fetched. Open the load in DAT (the extension then picks the email up on a later scan and alerts "Broker email found"), or call the broker. |
| Phone gets no push | Topic on the site must exactly match the one you subscribed to in the ntfy app. |
| "Test connection" fails | Check the site address (https, no path) and access key; the address must match `apiOrigin` used when you built the extension. |
