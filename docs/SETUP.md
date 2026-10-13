# DAT Load Monitor — Setup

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
Paste the random string from the third command when asked for the secret — **this is your access key**; save it. `npm run deploy` prints your site address (like `https://dat-load-monitor.yourname.workers.dev`). Open it and sign in with the access key.

## 5. Build and load the extension
1. Copy `extension/build.config.example.json` to `extension/build.config.json` and fill in the values below. The example file contains placeholders: replace **every** value. Building with the unedited example stops with a clear error.
   - `datMatches`: `["https://one.dat.com/*"]`
   - `apiOrigin`: your site address from step 4 (no trailing slash)
   - `oauthClientId`: the Client ID from step 3
   - `key`: the `key` from step 2
2. `npm run build:ext`
3. Chrome → `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose the `dist/extension` folder. The extension ID shown must equal your `extensionId`.
4. Open the extension's **Options**: paste your site address and access key → **Save** → **Test connection** (it should say "Connected").
5. Click the extension icon → **Sign in to Gmail** and approve.

## 6. Phone alerts
Install the free **ntfy** app, subscribe to a long random topic name (e.g. `dat-monitor-` plus 12 random letters/numbers), and enter the same topic on the site's **Settings → Alerts**.

## 7. Set your filters
On the site → **Settings**: destinations, RPM range, and the rest; fill in your name/company/MC/phone and check the email preview; **Save**. Leave **Mode = Review** until you trust it.

## 8. Connect to DAT (calibration)
1. Log in to DAT One in Chrome and open a load search with results. Keep that tab open (the extension reads only that tab).
2. Click the extension icon → **Calibrate**. You get a report: how many DAT responses were captured, how many loads were recognized, and which fields (`rate`, `miles`, `brokerMc`, `brokerEmail` …) were found.
3. If loads are recognized and `rate`/`miles` are found: you are done. Note that `brokerEmail` appears only for loads whose details DAT has loaded (for example when you open the load); loads without an email show as **No email — call** on the site.
4. If nothing or few fields are recognized: copy the Calibrate report (it lists the raw field names under `sampleRawKeys`) and edit `extension/src/content/fieldMap.ts` so the lists contain DAT's real names; then `npm run build:ext` and click **Reload** on the extension in `chrome://extensions`, and reload the DAT tab.
5. The Calibrate report is JSON with a `network` part and a `domFallback` part. It lists the raw field names under `sampleRawKeys` only two levels deep, so if a field the map expects (for example `rateInfo.rate.rateUsd`) is not shown, look at the page's network responses in Chrome DevTools (Network tab, filter `graphql`, find the response containing "findLoads") to see the real names.

## 9. Test everything without touching DAT (recommended before real use)
1. Set `datMatches` in `extension/build.config.json` to `["http://localhost:8765/*"]`, run `npm run build:ext`, reload the extension.
2. In Options set **DAT refresh button selector** to `#refresh`.
3. Run `node scripts/serve-mock-dat.mjs your.own.address@gmail.com` and open <http://localhost:8765>.
4. In the popup click **Scan now**. Expected: a Chrome notification and a phone push; the load appears on the site as **Needs approval**.
5. On the site click **Send email**, then **Scan now** again. Expected: an email arrives in your own inbox; the load shows **Email sent**.
6. Reply to that email from your inbox, click **Scan now**. Expected: the reply appears under the load, status **Replied**.
7. Click **Pause** → scans stop. Switch the site to **Auto** mode and repeat step 4: the email should send by itself.
8. When done, put `datMatches` back to `["https://one.dat.com/*"]`, rebuild, reload.

## Troubleshooting
| Symptom | Likely cause / fix |
|---|---|
| Popup says "Not configured" | Fill in Options (site address + access key). |
| "Needs sign-in" | Click **Sign in to Gmail** (this is needed about weekly in Testing mode). |
| Nothing found on DAT | Is a search with results open in a tab? Reload that tab after installing/reloading the extension. Run **Calibrate**. |
| Many loads say "No email — call" | DAT only includes the broker's email when a load's details are fetched. Open the load in DAT, or call the broker. |
| Phone gets no push | Topic on the site must exactly match the one you subscribed to in the ntfy app. |
| "Test connection" fails | Check the site address (https, no path) and access key; the address must match `apiOrigin` used when you built the extension. |
