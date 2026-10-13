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
  const stateFile = state.stateFile ?? '.local/setup-state.json';
  const key = state.showSecret === true
    ? `${state.accessKey}   (also saved in ${stateFile}; show it again with: npm run setup -- --show-key)`
    : `(saved in ${stateFile}; show it with: npm run setup -- --show-key)`;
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
    '4. Phone alerts: install the free ntfy app and subscribe to your alert topic:',
    state.showSecret === true
      ? `   ${state.ntfyTopic}`
      : `   (shown only once; it is saved in ${stateFile}, and on the site under Settings > Alerts)`,
    '',
    '5. Keep the site in Review mode (the default) until you trust it; you approve every email yourself.',
    '   Set your filters on the site under Settings.',
    '',
    `Back up .local/ and extension/build.config.json together (both are kept out of git on purpose). The key in`,
    'build.config.json is permanent: without it the extension gets a new ID and the Google sign-in stops working.',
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
  if (/not authenticated|not logged in|not signed in/i.test(s)) return false;
  return /you are logged in with|associated with the email/i.test(s);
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

// ---------- errors ----------

/** An expected, explainable problem: the script prints the message and a "fix this, then re-run" hint. */
export class StepError extends Error {}
/** Standard input ended (terminal closed / nothing piped) while a question was waiting. */
export class InputEndedError extends StepError {
  constructor() { super('No more input available (the terminal was closed). Run `npm run setup` in an interactive terminal.'); }
}
/** The user pressed Ctrl+C at a question. */
export class InterruptedError extends Error {
  constructor() { super('Stopped by you.'); }
}

// ---------- command line ----------

const VALUE_FLAGS = { '--oauth-client-id': 'oauthClientId', '--dat-match': 'datMatch', '--state-file': 'stateFile' };
const BOOL_FLAGS = { '--dry-run': 'dryRun', '--skip-deploy': 'skipDeploy', '--show-key': 'showKey' };
const OPTIONS_HELP = 'Options: --dry-run, --skip-deploy, --show-key, --oauth-client-id <id>, --dat-match <pattern>, --state-file <path>';
const npmEnvName = (flag) => `npm_config_${flag.slice(2).replace(/-/g, '_')}`;

/**
 * Parse the command line. `npm run setup --dry-run` (no "--") is swallowed by npm and arrives as the
 * environment variable npm_config_dry_run=true, so the same goes for the other flags (argv wins).
 */
export function parseSetupArgs(argv, env = {}) {
  const opts = { dryRun: false, skipDeploy: false, showKey: false, oauthClientId: null, datMatch: null, stateFile: null };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split(/=(.*)/s);
    if (flag in BOOL_FLAGS && inline === undefined) opts[BOOL_FLAGS[flag]] = true;
    else if (flag in VALUE_FLAGS) opts[VALUE_FLAGS[flag]] = inline ?? argv[++i] ?? '';
    else throw new Error(`Unknown option "${argv[i]}". ${OPTIONS_HELP}`);
  }
  for (const [flag, name] of Object.entries(BOOL_FLAGS)) {
    if (env[npmEnvName(flag)] === 'true') opts[name] = true;
  }
  for (const [flag, name] of Object.entries(VALUE_FLAGS)) {
    const v = env[npmEnvName(flag)];
    if (opts[name] === null && typeof v === 'string' && v !== '' && v !== 'true') opts[name] = v;
  }
  return opts;
}

/** A different --oauth-client-id replaces the saved one and forces steps 7 (Client ID) and 8 (build) to run again. */
export function applyOauthOverride(state, id) {
  if (state.oauthClientId === id) return false;
  state.oauthClientId = id;
  delete state.done.oauth;
  delete state.done.build;
  return true;
}

// ---------- validation ----------

// Same rule as scripts/manifest.mjs (a concrete host; a bare "*" or <all_urls> is not allowed).
const DAT_MATCH_RE = /^(https?|\*):\/\/(\*\.)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:\d+)?\/.*$/;
export function validateDatMatch(pattern) {
  return typeof pattern === 'string' && DAT_MATCH_RE.test(pattern);
}

/** "https://host" (a trailing slash is fine) -> the origin; null for http, a path, ? or #, spaces or wildcards. */
export function normalizeSiteOrigin(input) {
  const s = String(input ?? '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^/?#\s*]+$/i.test(s)) return null;
  try { return new URL(s).origin; } catch { return null; }
}

// ---------- wrangler output ----------

/** Whether the JSON list from `wrangler secret list` has a secret called `name`: true, false, or null when unreadable. */
export function secretListHas(text, name) {
  const s = String(text ?? '');
  const starts = [...s.matchAll(/\[\s*(?=[{\]])/g)].map((m) => m.index);
  for (const start of starts) {
    for (let end = s.lastIndexOf(']'); end > start; end = s.lastIndexOf(']', end - 1)) {
      try {
        const list = JSON.parse(s.slice(start, end + 1));
        if (Array.isArray(list)) return list.some((e) => e && e.name === name);
      } catch { /* try a shorter slice */ }
    }
  }
  return null;
}

/** Plain-language next step for the common first-run Cloudflare problems; null when not recognised. */
export function explainWranglerFailure(output) {
  const s = String(output ?? '');
  if (/workers\.dev subdomain|register a (workers\.dev )?subdomain|code: 10063/i.test(s)) {
    return 'Your Cloudflare account has no workers.dev address yet. Open https://dash.cloudflare.com, go to "Workers & Pages" once '
      + 'and choose a subdomain (any name you like), then re-run `npm run setup`.';
  }
  if (/verif(y|ied|ication)\W+(your\W+)?e-?mail|e-?mail\W+(address\W+)?(is\W+)?(not\W+)?verif/i.test(s)) {
    return 'Cloudflare says your email address is not verified yet. Open the verification email from Cloudflare '
      + '(or ask for a new one in https://dash.cloudflare.com under your profile), click the link, then re-run `npm run setup`.';
  }
  if (/more than one account|multiple accounts|CLOUDFLARE_ACCOUNT_ID/i.test(s)) {
    return 'Your login has more than one Cloudflare account and the script cannot ask which one to use. Find the "Account ID" of the one '
      + 'you want (https://dash.cloudflare.com > Workers & Pages, shown on the right), then set it in this terminal and re-run. '
      + 'PowerShell: $env:CLOUDFLARE_ACCOUNT_ID="<id>"  |  cmd: set CLOUDFLARE_ACCOUNT_ID=<id>  |  macOS/Linux: export CLOUDFLARE_ACCOUNT_ID=<id>. '
      + 'Then run `npm run setup` again.';
  }
  return null;
}

/** Plain-language reason the site did not accept the access key. `last` is { status, body } or { error }. */
export function describeVerifyFailure(last) {
  if (last.error) return `could not reach the site: ${last.error}`;
  if (last.status === 401) return 'the site rejected the access key (HTTP 401)';
  if (last.status === 500) {
    return /server is missing ACCESS_KEY/i.test(last.body ?? '')
      ? 'the site has no access key stored yet (HTTP 500: server is missing ACCESS_KEY)'
      : 'the site reported an internal error (HTTP 500); wait a minute and re-run, and look at the Worker logs in the Cloudflare dashboard if it keeps happening';
  }
  return `unexpected answer from the site (HTTP ${last.status})`;
}

// ---------- database id in api/wrangler.toml vs saved state ----------

/** What to do about the database: 'ok' | 'create' | 'restore' (state id -> toml) | 'conflict' (two different real ids). */
export function reconcileDatabase(tomlText, stateId) {
  const real = new RegExp(`^${UUID}$`);
  const line = DB_LINE_RE.exec(tomlText);
  const found = line ? /"([^"]*)"/.exec(line[0])?.[1] : null;
  const tomlId = isDatabaseConfigured(tomlText) ? found.toLowerCase() : null;
  const sId = typeof stateId === 'string' && real.test(stateId) && stateId !== ZERO_UUID ? stateId.toLowerCase() : null;
  if (tomlId && sId && tomlId !== sId) return { action: 'conflict', tomlId, stateId: sId };
  if (tomlId) return { action: 'ok', id: tomlId };
  if (sId) return { action: 'restore', id: sId };
  return { action: 'create' };
}

// ---------- access key ----------

const MAX_KEY_TRIES = 3;

/**
 * Decide the access key without ever overwriting a live one silently.
 * Fresh Worker (secret list parsed, no ACCESS_KEY): generate. Otherwise (exists, or unknown): the user pastes the
 * existing key (checked against the site) or types ROTATE. Returns { key, existing, rotated }.
 */
export async function resolveAccessKey({ listSecrets, verifyKey, ask, say, generate }) {
  const has = secretListHas(listSecrets(), 'ACCESS_KEY');
  if (has === false) return { key: generate(), existing: false, rotated: false };

  say(has === true
    ? '    This site already has an access key (an ACCESS_KEY secret exists on Cloudflare).'
    : '    The script could not tell whether this site already has an access key.');
  say('    Replacing a working key would log your dashboard out and break the extension until you update its Options.');
  say('    - If you know the existing key: paste it here and it will be reused (it is checked against the site).');
  say('    - If this is your first setup, or you lost the key: type ROTATE (in capital letters) to create a new one.');
  say('      Rotating logs the dashboard out; paste the new key into the extension Options (Access key) and sign in again.');
  for (let attempt = 1; attempt <= MAX_KEY_TRIES; attempt++) {
    const answer = await ask('    Existing access key, or ROTATE: ');
    if (answer === 'ROTATE') {
      say('    Creating a new access key. The old one stops working.');
      return { key: generate(), existing: false, rotated: true };
    }
    const check = answer === '' ? { ok: false, detail: 'nothing was entered' } : await verifyKey(answer);
    if (check.ok) return { key: answer, existing: true, rotated: false };
    say(`    That key was not accepted by the site (${check.detail ?? 'no answer'}).${attempt < MAX_KEY_TRIES ? ' Try again.' : ''}`);
  }
  throw new StepError('The existing access key could not be verified after 3 tries. Nothing was changed. '
    + 'Find the key (the extension Options, or your notes) and re-run, or type ROTATE when asked to create a new one.');
}

// ---------- prompts ----------

/** Ask one question at a time with a fresh readline interface that is closed right after the answer. */
export function createAsk({ createInterface, input, output }) {
  return (question) => new Promise((resolve, reject) => {
    const rl = createInterface({ input, output });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      rl.close();
      fn(value);
    };
    rl.on('SIGINT', () => finish(reject, new InterruptedError()));
    rl.on('close', () => finish(reject, new InputEndedError()));
    rl.question(question).then((a) => finish(resolve, String(a).trim()), (e) => finish(reject, e));
  });
}
