# DAT Load Monitor — Design Spec

Date: 2026-10-12
Status: Draft for user review

## 1. Purpose

A single-user tool for a carrier / owner-operator that:

1. Watches the DAT load board (while the user is logged in, in Chrome) for loads matching the user's filters.
2. Emails the posting broker through the user's own Gmail to ask for details.
3. Shows matches, sent emails and broker replies on a hosted website.
4. Notifies the user (Chrome desktop notification + phone push via ntfy) when a match is found.
5. Lets the user control filters (including RPM range and destinations) from the website.

Success criteria:

- Changing a filter on the site changes what the extension matches within one scan cycle.
- A matching load triggers exactly one alert and at most one email per load.
- The user can see, per load: details, email status, broker reply.
- In review mode nothing is emailed without the user's approval.

## 2. Out of scope

- DAT official API integration (requires a paid partner agreement).
- Multi-user accounts, billing, teams.
- Mobile app (phone alerts use the ntfy app; the site is responsive).
- Auto-booking, rate negotiation, or replying to brokers automatically.
- Any DAT board other than the load search results page the user already uses.

## 3. Assumptions and risks

- **DAT terms of service.** Automated reading of DAT and auto-contacting brokers may violate DAT's terms and could get the account flagged. Mitigations: slow scan interval with random jitter, reads only the search the user has open in their own session, daily send caps, review mode by default. The user accepts this risk.
- **DAT page structure is unknown to us.** The scraper (Section 5.2) can only be finished against a real results page / network response supplied by the user. The extension ships with a calibration step and a mock DAT page for tests. Expect the scraper adapter to need adjustment if DAT changes its site.
- **Broker contact data.** Many DAT postings show only a phone number. Such loads are recorded and alerted but cannot be emailed (status `no_email`).
- **Google OAuth.** The user creates a free OAuth client in their own Google Cloud project, left in "Testing" mode with the user as the test user. No Google verification is needed, but Google expires consent about every 7 days and the user must re-sign-in from the popup.
- **Single user.** One shared access key protects the backend.

## 4. Architecture

```
 DAT page (user logged in)
        │ content script
        ▼
 Extension (MV3)  ──── Gmail API (send, read threads) ───▶ Brokers
   service worker        via chrome.identity OAuth
        │  ▲
        │  │ settings, commands
        ▼  │
 Backend API (Cloudflare Workers + D1)  ◀──── Website (dashboard)
        │
        └──▶ (extension posts ntfy push directly to ntfy.sh)
```

The extension does the scanning, matching, emailing and alerting. The backend is storage + API. The website is a UI over the API. Gmail tokens never leave the browser.

Repository layout (inside `C:\Users\dancl\Documents\AI book`):

```
extension/        MV3 extension (loadable unpacked)
  manifest.json
  src/background/   service worker: scheduler, matcher, mailer, notifier, api client
  src/content/      DAT page reader (adapter + calibration)
  src/popup/        status, pause/resume, scan now, sign-in
  src/shared/       filter logic, types, templating (also used by tests)
api/              Cloudflare Worker + D1 schema/migrations
site/             dashboard (static, calls the API)
tests/            unit tests + mock DAT page + e2e notes
docs/             setup guide, specs
```

## 5. Components

### 5.1 Extension — service worker

- **Scheduler.** `chrome.alarms` fires every `scanIntervalMinutes` (default 5, minimum 2) plus random jitter of ±30%. Skips scanning when paused, outside active hours, or when no DAT tab is open.
- **Scan cycle.**
  1. Fetch settings from API (cached; fall back to last known settings if API is down).
  2. Ask the content script in the DAT tab for the current visible results (it may trigger the page's own refresh control; it never issues its own requests to DAT).
  3. Normalize each load to the `Load` shape (Section 6).
  4. Drop loads already seen (by DAT load ID).
  5. Run the matcher; for each match: save to API, alert, then email or queue.
  6. Poll Gmail threads for replies on sent emails; post new replies to API.
- **Matcher** (pure function, unit tested). A load matches only if every enabled filter passes:
  - Destination: state or city in the destination list (or "anywhere").
  - RPM: `rate / loadedMiles` within `[rpmMin, rpmMax]`. Loads with no posted rate fail the RPM filter unless `includeUnpriced` is true (default false).
  - Origin: state/city list and/or deadhead miles ≤ `maxDeadheadMiles`.
  - Equipment: in selected equipment types.
  - Weight, length, size (full/partial): within limits.
  - Pickup window: pickup date within `[pickupFrom, pickupTo]`.
  - Minimum total rate: `rate ≥ minTotalRate`.
  - Blocklist: broker/company not in `blockedBrokers`.
- **Mailer.** Uses Gmail API `users.messages.send` with the user's template. Rules: one email per load, per-broker cooldown (default 60 min), `dailySendCap` (default 20), quiet hours. In `review` mode (default) the match is saved with status `queued` and the email is sent only after the user clicks Send on the site (extension picks up the approval next cycle). In `auto` mode it sends immediately.
- **Notifier.** `chrome.notifications` plus an HTTP POST to `https://ntfy.sh/<topic>` with title, load summary and a link to the site match page. The ntfy topic must be a long random string chosen by the user (it acts as the secret).
- **Reply poller.** For each sent email with no terminal status, reads the Gmail thread; new inbound messages are stored (sender, time, plain-text body) and the load moves to `replied`. Best-effort regex extracts a rate and pickup time to show as hints; raw text is always shown.

### 5.2 Extension — content script (DAT adapter)

- Runs on the DAT load search results page only (host permission limited to the DAT domain the user uses; configured at install).
- Prefers reading the structured data the page already receives (intercepting the page's own fetch/XHR responses). Falls back to reading result rows from the DOM.
- A **calibration mode** (popup button): captures the current page's data shape and shows which fields were recognized, so the adapter can be fixed if DAT changes.
- Adapter isolated behind one function `readLoads(): RawLoad[]` so it can be replaced without touching the rest.

### 5.3 Extension — popup

Shows: signed in to Gmail (yes/no, re-sign-in button), last scan time, matches today, emails sent today / cap, mode (review/auto), Pause/Resume, Scan now, Open dashboard.

### 5.4 Backend API (Cloudflare Workers + D1)

- Auth: every request needs `Authorization: Bearer <ACCESS_KEY>`. The key is a Worker secret; the site login form and the extension options page both ask for it once and store it locally.
- Endpoints (JSON):
  - `GET/PUT /settings` — the settings document.
  - `GET /loads?status=&from=&to=` and `GET /loads/:id` — loads with their emails and replies.
  - `POST /loads` — extension submits a matched load (idempotent on `datLoadId`).
  - `POST /loads/:id/approve` and `POST /loads/:id/skip` — user actions from the site.
  - `GET /pending-approvals` — extension polls for approved, unsent loads.
  - `POST /emails` — record a sent email; `POST /replies` — record a reply.
  - `GET /stats` — counts for the dashboard header.
- Validation on every write; reject unknown fields. CORS limited to the site origin and the extension origin.

### 5.5 Website

Single-page dashboard, responsive for phone width, light/dark.

- **Settings**
  - Destinations editor (states/cities, chips).
  - RPM range: dual-handle slider with numeric inputs ($0.00–$10.00/mi).
  - Origin + deadhead radius, equipment checkboxes, weight/length/size, pickup date window, minimum total rate, include-unpriced toggle, blocked brokers.
  - Mode: review/auto, scan interval, active hours, quiet hours, daily cap, per-broker cooldown.
  - Email template editor with live preview and variables `{origin}`, `{destination}`, `{rate}`, `{rpm}`, `{pickup}`, `{equipment}`, `{loadId}`, `{myName}`, `{myCompany}`, `{myMC}`, `{myPhone}`.
  - Alerts: ntfy topic, desktop notifications on/off.
  - Settings save only after validation and are versioned by `updatedAt`.
- **Matches** — table/cards with filters by status; each row shows route, miles, rate, RPM, equipment, pickup, broker, and status chip (`found`, `queued`, `sent`, `replied`, `no_email`, `skipped`, `failed`); Approve/Skip buttons for queued items.
- **Load detail** — full load data, the email sent (subject/body), and the reply thread.
- **Status bar** — extension last seen, mode, emails today vs cap.

## 6. Data model (D1)

- `settings(id=1, json, updatedAt)`
- `loads(id, datLoadId UNIQUE, origin, destination, miles, rate, rpm, equipment, weight, length, size, pickupDate, brokerName, brokerEmail, brokerPhone, rawJson, status, foundAt)`
- `emails(id, loadId, gmailMessageId, gmailThreadId, subject, body, sentAt, status, error)`
- `replies(id, emailId, gmailMessageId UNIQUE, fromAddress, receivedAt, bodyText, hintRate, hintPickup)`
- `events(id, at, type, detail)` — scans, errors, approvals, for the status log.

Status flow: `found → queued → sent → replied`, with terminal side states `no_email`, `skipped`, `failed`. In auto mode `found` goes straight to `sent`.

## 7. Error handling

- API down: extension keeps scanning with cached settings, queues outbound writes in `chrome.storage` and retries with backoff; nothing is emailed twice (sends are recorded locally before the API call).
- Gmail token expired/revoked: scanning and alerts continue; emails are held as `queued`; popup and ntfy show "Gmail sign-in needed".
- DAT page not open or not logged in: skip cycle, popup shows "Open DAT search"; one ntfy alert if this lasts longer than 30 minutes.
- Adapter recognizes zero fields (DAT changed): stop sending, raise a "scraper broken" alert, never email from partially parsed loads. Required fields to email: load ID, origin, destination, broker email.
- Gmail send failure: status `failed` with error, no automatic retry beyond one attempt; user can retry from the site.
- All errors are written to `events` and shown on the site.

## 8. Security and privacy

- Gmail OAuth scopes limited to `gmail.send` and `gmail.readonly`; tokens live only in the browser (`chrome.identity`).
- Backend stores load/broker/email text but no Google credentials.
- `ACCESS_KEY` is high-entropy and never committed; ntfy topic treated as a secret.
- Extension host permissions: DAT domain, the API origin, `ntfy.sh`, Gmail API only.
- Email body templating escapes user/broker-supplied text; no HTML email, plain text only.

## 9. Testing

- **Unit (shared logic):** matcher (every filter, boundary RPM values, missing rate, includeUnpriced), de-duplication, rate/RPM computation, template rendering, daily cap/cooldown/quiet-hours rules, status transitions.
- **Adapter tests:** run against a mock DAT results page and recorded sample data; a failing-adapter case triggers the "scraper broken" path.
- **API tests:** endpoint validation, idempotent `POST /loads`, auth rejection, CORS.
- **Manual / e2e checklist:** load unpacked extension in Chrome, sign in to a test Gmail, run against the mock page with a test broker address, confirm alert → queue → approve → email → reply appears on the site.
- A real-DAT calibration pass is done with the user's help once a sample page is available.

## 10. Deliverables

1. `extension/` — load unpacked in Chrome.
2. `api/` + `site/` — deploy to Cloudflare (Workers + D1 + static assets); deploy commands documented.
3. `docs/SETUP.md` — Google Cloud OAuth setup, Cloudflare deploy, setting `ACCESS_KEY`, installing the extension, choosing an ntfy topic, DAT calibration.

## 11. Open items for implementation

- ~~Which DAT domain/product~~ — resolved: DAT One at `one.dat.com` (Section 12).
- A sample DAT results page or captured network response for calibration (still wanted; Section 12 gives a strong starting point).
- The user's Cloudflare account (free tier is enough) for deployment.

## 12. Additions after reviewing Loadex (2026-10-12)

The user supplied the Loadex extension (loadex.ai) as a reference for features. Loadex's code was read only to learn how DAT One behaves (endpoints, field names); none of it is copied. Loadex's "Autopilot" (auto-emailing brokers) is listed as "coming soon", and its quick offers are one-click per load, so full auto-email is the less-proven part of this product.

**What we learned about DAT One**
- Host is `one.dat.com`. Load data arrives from a GraphQL endpoint, `https://freight.api.dat.com/one-web-bff/graphql`, over XHR/fetch. Search results are responses containing `"findLoads"`; per-load details are responses containing `"getLoadDetails"`.
- Result records carry (names as observed): `resultId`, `postersReferenceId`, `posterInfo.companyName`, `posterInfo.credit` (credit score, days-to-pay), `posterDotIds.brokerMcNumber`, `availability.earliestWhen/latestWhen`, `capacity.maximumWeightPounds/maximumLengthFeet/fullPartial`, `assetInfo.equipmentType`, `origin/destination` with `city` + `stateProv`, trip miles, deadhead, and rate / estimated rate per mile.
- **The broker's email is usually not in the search results.** It appears in the load-details response (`contact.email/phone`) or as a `mailto:` link in the result row. The extension therefore never makes its own DAT requests; it captures the details response when DAT's page fetches it (for example when a row is expanded or opened) and also reads `mailto:` links from the row. Loads whose email is not captured are recorded as `no_email` and the user is alerted to call or open the load. How often that happens must be measured during calibration; if it is too often, a follow-up spec can add an opt-in "open details for matched loads" step.

**Features added from Loadex**
- **Broker quality filters:** `minCreditScore`, `maxDaysToPay` (DAT credit data; unknown value fails an enabled filter).
- **Do-not-use list by MC number** as well as name/email (`blockedBrokers` accepts `123456`, `MC 123456`, `MC#123456`).
- **Net profit filter:** `costPerMile` + `minNetProfit`, where net profit = rate − (loaded + deadhead miles) × costPerMile. Live fuel/toll data is out of scope.
- The scanner records `brokerMc`, `creditScore`, `daysToPay` on every load and shows them on the dashboard.

**Considered and deferred (not in this build):** Outlook sending, Truckstop and other load boards, AI rate-confirmation parsing, driver/Telegram updates, load management timeline, factoring portals, live diesel/toll maps, team accounts and usage-limit billing.
