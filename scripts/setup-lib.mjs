// Pure helpers for scripts/setup.mjs (no I/O, no network), so they can be unit-tested.
import { createHash, randomBytes, randomInt } from 'node:crypto';

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const ZERO_UUID = '00000000-0000-0000-0000-000000000000';
const DB_LINE_RE = /^([ \t]*database_id[ \t]*=[ \t]*)"[^"\r\n]*"/m;
const DEFAULT_DAT_MATCHES = ['https://one.dat.com/*'];
const CLIENT_ID_RE = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

/** The database id printed by `wrangler d1 create` (toml snippet or JSON), lower-cased; null when absent. */
export function parseD1DatabaseId(text) {
  const m = new RegExp(`(?:database_id|"database_id"|"uuid")\\s*[=:]\\s*"(${UUID})"`).exec(String(text ?? ''));
  return m ? m[1].toLowerCase() : null;
}

/** Put `id` on the database_id line of api/wrangler.toml; throws if there is no such line. */
export function setDatabaseId(tomlText, id) {
  if (!new RegExp(`^${UUID}$`).test(id)) throw new Error(`"${id}" is not a database uuid`);
  if (!DB_LINE_RE.test(tomlText)) throw new Error('api/wrangler.toml has no database_id line to update');
  return tomlText.replace(DB_LINE_RE, `$1"${id}"`);
}

/** True when wrangler.toml has a database_id that is not the all-zero placeholder. */
export function isDatabaseConfigured(tomlText) {
  const m = DB_LINE_RE.exec(tomlText);
  if (!m) return false;
  const id = /"([^"]*)"/.exec(m[0])?.[1] ?? '';
  return new RegExp(`^${UUID}$`).test(id) && id !== ZERO_UUID;
}

/** The first https://<name>.<subdomain>.workers.dev address in `wrangler deploy` output, without trailing slash/punctuation. */
export function parseWorkerUrl(text) {
  const m = /https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev(?![A-Za-z0-9-]|\.[A-Za-z0-9])/i.exec(String(text ?? ''));
  return m ? m[0] : null;
}

export function randomHex(bytes = 24) {
  return randomBytes(bytes).toString('hex');
}

/** "dat-monitor-" + 12 random chars from [a-z0-9]; satisfies the app's topic rule (8-64 of [A-Za-z0-9_-]). */
export function randomNtfyTopic() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 12; i++) s += alphabet[randomInt(alphabet.length)];
  return `dat-monitor-${s}`;
}

export function validateOAuthClientId(s) {
  return typeof s === 'string' && CLIENT_ID_RE.test(s);
}

function definedOnly(obj) {
  return Object.fromEntries(Object.entries(obj ?? {}).filter(([, v]) => v !== undefined));
}

/** Shallow-merge `patch` over `existing` (undefined never overrides); datMatches defaults to the DAT One address. */
export function mergeBuildConfig(existing, patch) {
  const merged = { ...definedOnly(existing), ...definedOnly(patch) };
  if (merged.datMatches === undefined) merged.datMatches = [...DEFAULT_DAT_MATCHES];
  const { datMatches, ...rest } = merged;
  return { datMatches, ...rest };
}

const PROFILE_FIELDS = ['name', 'company', 'mc', 'phone'];
const trimmed = (v) => (typeof v === 'string' ? v.trim() : '');

/** The full settings object to PUT: profile answers fill in (never blank out) the profile; the ntfy topic is set only if empty. */
export function settingsPatch(current, answers) {
  const profile = { ...(current.profile ?? {}) };
  for (const f of PROFILE_FIELDS) {
    const answer = trimmed(answers[f]);
    if (answer !== '') profile[f] = answer;
    else if (typeof profile[f] !== 'string') profile[f] = '';
  }
  const alerts = { desktop: true, ...(current.alerts ?? {}) };
  if (trimmed(alerts.ntfyTopic) === '') alerts.ntfyTopic = trimmed(answers.ntfyTopic);
  return { ...current, profile, alerts };
}

/** Final instructions. The access key is included only when state.showSecret === true. */
export function buildSummary(state) {
  const dir = state.extensionDir ?? 'dist/extension';
  const key = state.showSecret === true
    ? `${state.accessKey}   (also saved in .local/setup-state.json)`
    : '(saved in .local/setup-state.json)';
  const lines = [
    'All done. What is left is the part only you can do:',
    '',
    '1. Load the extension in Chrome',
    `   - Open chrome://extensions, turn on Developer mode, click Load unpacked and choose the folder: ${dir}`,
    `   - The ID Chrome shows must be exactly: ${state.extensionId}`,
    '',
    '2. Open the extension Options and paste these two values, then Save and Test connection',
    `   - Dashboard address: ${state.workerUrl}`,
    `   - Access key: ${key}`,
    '',
    '3. Click the extension icon and click "Sign in to Gmail". While your Google app is in Testing mode,',
    '   Google signs you out about every 7 days; just click "Sign in to Gmail" again when emails stop.',
    '',
    '4. Phone alerts: install the free ntfy app and subscribe to this topic:',
    `   ${state.ntfyTopic}`,
    '',
    '5. Keep the site in Review mode (the default) until you trust it; you approve every email yourself.',
    '   Set your filters on the site under Settings.',
    '',
    'Next: connect to DAT (docs/SETUP.md, section 8 "Connect to DAT (calibration)") and test everything',
    'with the mock DAT page (docs/SETUP.md, section 9) before real use.',
  ];
  if (trimmed(state.profileName) === '') {
    lines.push('', 'WARNING: your name is blank, so NO emails will be sent. Fill in your name on the site under Settings.');
  }
  return lines.join('\n');
}

/** The uuid of the database called `name` in `wrangler d1 list --json` output; null when not found. */
export function findD1DatabaseByName(text, name) {
  const s = String(text ?? '');
  const start = s.indexOf('[');
  if (start < 0) return null;
  let list;
  try { list = JSON.parse(s.slice(start, s.lastIndexOf(']') + 1)); } catch { return null; }
  if (!Array.isArray(list)) return null;
  const hit = list.find((d) => d && d.name === name && typeof (d.uuid ?? d.database_id) === 'string');
  return hit ? String(hit.uuid ?? hit.database_id).toLowerCase() : null;
}

/** True when `wrangler whoami` output shows a signed-in Cloudflare account. */
export function isWhoamiSignedIn(text) {
  const s = String(text ?? '');
  if (/not authenticated|not logged in|wrangler login/i.test(s)) return false;
  return /logged in|associated with the email|account/i.test(s);
}

/** The Chrome extension ID that a manifest "key" (base64 public key) produces; null if the key is not base64. */
export function extensionIdFromKey(key) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(key)) return null;
  const der = Buffer.from(key, 'base64');
  if (der.length === 0) return null;
  return [...createHash('sha256').update(der).digest().subarray(0, 16)]
    .map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15)))
    .join('');
}
