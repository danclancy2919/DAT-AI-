// Guided, re-runnable setup: npm run setup  (see "Quick setup" at the top of docs/SETUP.md).
// Flags: --dry-run, --skip-deploy, --show-key, --oauth-client-id <id>, --dat-match <pattern>, --state-file <path>
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  InterruptedError, StepError, applyOauthOverride, buildSummary, createAsk, describeVerifyFailure, explainWranglerFailure,
  extensionIdFromKey, findD1DatabaseByName, isWhoamiSignedIn, mergeBuildConfig, normalizeSiteOrigin, parseD1DatabaseId,
  parseSetupArgs, parseWorkerUrl, randomHex, randomNtfyTopic, reconcileDatabase, resolveAccessKey, setDatabaseId,
  settingsPatch, validateDatMatch, validateOAuthClientId,
} from './setup-lib.mjs';

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'));

const CONFIG_PATH = 'extension/build.config.json';
const TOML_PATH = 'api/wrangler.toml';
const DB_NAME = 'dat-monitor';
const TOTAL = 9;
const REAL_DAT = ['https://one.dat.com/*'];
const RERUN_HINT = 'Fix this, then re-run `npm run setup` (it continues where it stopped).';
const MINUTE = 60 * 1000;
const T_LOGIN = 15 * MINUTE;
const T_LONG = 10 * MINUTE; // npm install, build, deploy
const T_SHORT = 5 * MINUTE;

let statePath = '.local/setup-state.json';

// ---------- state and files ----------

function unreadableJson(path) {
  return new StepError(`${path} could not be read as JSON (a typo or a half-saved file?). Open it in a text editor and repair it, `
    + 'or restore it from a backup. Do not delete it: it holds values that cannot be recreated (the access key / the permanent extension key).');
}

function readJsonIfExists(path) {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { throw unreadableJson(path); }
}

function loadState() {
  const state = readJsonIfExists(statePath) ?? {};
  return { ...state, done: { ...(state.done ?? {}) } };
}

function saveState(state) {
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  try { chmodSync(statePath, 0o600); } catch { /* not supported on this platform: fine */ }
}

function writeBuildConfig(patch) {
  const merged = mergeBuildConfig(readJsonIfExists(CONFIG_PATH), patch);
  writeFileSync(CONFIG_PATH, `${JSON.stringify(merged, null, 2)}\n`);
  return merged;
}

// ---------- output, commands, prompts ----------

const say = (s = '') => console.log(s);
const ok = (s) => say(`    OK: ${s}`);

/** Run a shell command with a time limit. `live` shows its output as it runs; otherwise it is captured. `input` goes to stdin. */
function run(command, { input, live = false, timeout = T_SHORT } = {}) {
  const r = spawnSync(command, {
    shell: true, encoding: 'utf8', input, timeout,
    stdio: live ? ['ignore', 'inherit', 'inherit'] : ['pipe', 'pipe', 'pipe'],
  });
  return {
    ok: r.status === 0, status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, error: r.error,
    timedOut: r.error?.code === 'ETIMEDOUT', minutes: timeout / MINUTE,
  };
}

/** A StepError for a failed command: its own output, plus a plain-language next step when we recognise the problem. */
function failed(what, result, state) {
  if (result.timedOut) {
    return new StepError(`${what} took too long (more than ${result.minutes} minutes) and was stopped. `
      + 'Close any window it opened, check your internet connection, then re-run.');
  }
  let text = result.out.trim();
  if (state.accessKey) text = text.split(state.accessKey).join('***');
  const detail = text ? `\n${text}` : result.error ? `\n${result.error.message}` : '';
  const advice = explainWranglerFailure(result.out);
  return new StepError(`${what} failed${result.status === null ? '' : ` (exit code ${result.status})`}.${detail}${advice ? `\n\nWhat to do: ${advice}` : ''}`);
}

let askFn = null;
/** Ask a question. readline is loaded only now (after the Node version check) and closed again after every answer. */
async function ask(question) {
  if (!askFn) {
    const { createInterface } = await import('node:readline/promises');
    askFn = createAsk({ createInterface, input: process.stdin, output: process.stdout });
  }
  return askFn(question);
}

// ---------- the permanent extension key ----------

const missingKeyError = (state) => new StepError(`${CONFIG_PATH} no longer has the key for extension ID ${state.extensionId}. `
  + `The key is permanent: restore ${CONFIG_PATH} from a backup (or add the original "key": "..." line back), then re-run. `
  + 'A new key would give the extension a new ID and break the Google sign-in.');

const invalidKeyError = (state) => (state.extensionId
  ? new StepError(`The "key" in ${CONFIG_PATH} is not a valid key (damaged, or still the example text). The key is permanent: `
    + `put the original key back (restore ${CONFIG_PATH} from a backup), then re-run.`)
  : new StepError(`The "key" line in ${CONFIG_PATH} is a placeholder or damaged (it must be the long text printed by scripts/gen-extension-key.mjs). `
    + 'Replace it with the real key, or delete that "key" line so this script can create one, then re-run.'));

/** The key in build.config.json and its extension ID; null if there is no key. Throws if it is invalid or not the saved ID. */
function requireConfigKey(state) {
  const key = readJsonIfExists(CONFIG_PATH)?.key;
  if (!key) return null;
  const id = extensionIdFromKey(key);
  if (!id) throw invalidKeyError(state);
  if (state.extensionId && state.extensionId !== id) {
    throw new StepError(`The key in ${CONFIG_PATH} produces extension ID ${id}, but this setup (and your Google sign-in client) uses ${state.extensionId}. `
      + `Put the original key back (restore ${CONFIG_PATH} from a backup), then re-run.`);
  }
  return { key, id };
}

// ---------- steps ----------
// Each step: { key, title, plan, isDone(state), run(ctx) }. ctx = { state, opts }.
// A step with a `key` is remembered in state.done and skipped on later runs.

const defineStep = (key, def) => ({ key, isDone: (state) => Boolean(state.done[key]), ...def });
const nodeMajor = () => Number(process.versions.node.split('.')[0]);

const preflight = defineStep(null, {
  title: 'Preflight: Node version and installed packages',
  plan: 'check Node is version 20 or newer; run `npm install` if node_modules is missing',
  isDone: () => nodeMajor() >= 20 && existsSync('node_modules'),
  run({ state }) {
    if (nodeMajor() < 20) throw new StepError(`Node.js 20 or newer is required (you have ${process.versions.node}). Install it from https://nodejs.org`);
    ok(`Node ${process.versions.node}`);
    if (!existsSync('node_modules')) {
      const r = run('npm install', { live: true, timeout: T_LONG });
      if (!r.ok) throw failed('`npm install`', r, state);
    }
    ok('packages are installed');
  },
});

const extensionKey = defineStep('key', {
  title: "Extension key (the extension's permanent ID)",
  plan: `create the permanent key with scripts/gen-extension-key.mjs (only if none exists), save extensionId in the state file and the key in ${CONFIG_PATH}`,
  run({ state }) {
    const found = requireConfigKey(state);
    if (found) {
      state.extensionId = found.id;
      return ok(`using the key already in ${CONFIG_PATH}; extension ID ${found.id}`);
    }
    if (state.extensionId) throw missingKeyError(state);
    const r = run(`"${process.execPath}" scripts/gen-extension-key.mjs`);
    if (!r.ok) throw failed('Creating the extension key', r, state);
    let out;
    try { out = JSON.parse(r.out); } catch { throw new StepError('Could not read the output of scripts/gen-extension-key.mjs.'); }
    writeBuildConfig({ key: out.key });
    state.extensionId = out.extensionId;
    ok(`extension ID ${out.extensionId} (key saved in ${CONFIG_PATH}; keep it forever)`);
  },
});

const cloudflareLogin = defineStep(null, {
  title: 'Cloudflare sign-in',
  plan: 'always check `npx wrangler whoami`; if you are not signed in, run `npx wrangler login` (you finish signing in in your browser)',
  isDone: () => false,
  run({ state }) {
    if (isWhoamiSignedIn(run('npx wrangler whoami').out)) return ok('signed in to Cloudflare');
    say('    You are not signed in to Cloudflare. A browser window will open: sign in (or create a free');
    say('    account) and click "Allow". Then come back here; the script continues by itself.');
    say('    This can take a minute...');
    const r = spawnSync('npx wrangler login', { shell: true, stdio: 'inherit', timeout: T_LOGIN });
    if (r.error?.code === 'ETIMEDOUT') throw new StepError('The Cloudflare sign-in took too long (more than 15 minutes) and was stopped. Close the browser tab, then re-run.');
    if (r.status !== 0) throw new StepError(`\`wrangler login\` did not finish (exit code ${r.status}).`);
    const again = run('npx wrangler whoami');
    if (!isWhoamiSignedIn(again.out)) throw failed('Checking the Cloudflare sign-in (`wrangler whoami`)', again, state);
    ok('signed in to Cloudflare');
  },
});

function lookUpDatabaseId(state) {
  const list = run('npx wrangler d1 list --json');
  if (!list.ok) throw failed('`wrangler d1 list`', list, state);
  const id = findD1DatabaseByName(list.out, DB_NAME);
  if (!id) throw new StepError(`Could not find a database named "${DB_NAME}" in your Cloudflare account.\n${list.out.trim()}`);
  return id;
}

function createDatabase(state) {
  const created = run(`npx wrangler d1 create ${DB_NAME}`);
  if (created.ok) return parseD1DatabaseId(created.out) ?? lookUpDatabaseId(state);
  if (/already exists/i.test(created.out)) {
    say(`    The database "${DB_NAME}" already exists; looking up its id.`);
    return lookUpDatabaseId(state);
  }
  throw failed(`Creating the database "${DB_NAME}"`, created, state);
}

/** Make api/wrangler.toml and the saved state agree on the database id (creating the database if there is none). */
function ensureDatabaseId(state) {
  const toml = readFileSync(TOML_PATH, 'utf8');
  const plan = reconcileDatabase(toml, state.databaseId);
  if (plan.action === 'conflict') {
    throw new StepError(`${TOML_PATH} has database id ${plan.tomlId}, but ${statePath} remembers ${plan.stateId}. Not guessing which one is yours. `
      + `The id in ${TOML_PATH} is the database the site is deployed with. If that is the right one, set "databaseId" in ${statePath} to it; `
      + `if the other one is right, put it into ${TOML_PATH}. Then re-run.`);
  }
  if (plan.action === 'ok') {
    state.databaseId = plan.id;
    return ok(`${TOML_PATH} already has a database id`);
  }
  if (plan.action === 'restore') {
    writeFileSync(TOML_PATH, setDatabaseId(toml, plan.id));
    return ok(`restored the saved database id into ${TOML_PATH}`);
  }
  const id = createDatabase(state);
  writeFileSync(TOML_PATH, setDatabaseId(toml, id));
  state.databaseId = id;
  ok(`database "${DB_NAME}" created; its id is saved in ${TOML_PATH}`);
}

const database = defineStep('database', {
  title: 'Database (Cloudflare D1) and its tables',
  plan: `create the D1 database "${DB_NAME}" (or find it if it exists) and write its id into ${TOML_PATH} (a tracked file, so git will show the change); apply the remote migrations`,
  isDone: (state) => Boolean(state.done.database) && reconcileDatabase(readFileSync(TOML_PATH, 'utf8'), state.databaseId).action === 'ok',
  run({ state }) {
    ensureDatabaseId(state);
    saveState(state);
    say('    Applying the database tables. This can take a minute...');
    const m = run(`npx wrangler d1 migrations apply ${DB_NAME} --remote --config ${TOML_PATH}`, { input: 'y\n' });
    if (!m.ok) throw failed('Applying the database migrations', m, state);
    ok('database tables are up to date');
  },
});

async function askWorkerUrl() {
  for (;;) {
    const url = normalizeSiteOrigin(await ask('    Paste your site address (like https://dat-load-monitor.yourname.workers.dev): '));
    if (url) return url;
    say('    That does not look right: it must start with https:// and have nothing after the host name (no path, ? or #).');
  }
}

const deploy = defineStep('deploy', {
  title: 'Deploy the website (Cloudflare Worker)',
  plan: 'run `npm run deploy` (builds the site, then deploys); read your site address from its output (asks you if it cannot)',
  async run({ state }) {
    say('    Deploying (this builds the site first). This can take a minute...');
    const r = run('npm run deploy', { timeout: T_LONG });
    if (!r.ok) throw failed('`npm run deploy`', r, state);
    state.workerUrl = parseWorkerUrl(r.out) ?? await askWorkerUrl();
    ok(`deployed at ${state.workerUrl}`);
  },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET /api/settings with an access key. Returns { status, body } or { error }. */
async function getSettings(workerUrl, accessKey) {
  try {
    const res = await fetch(`${workerUrl}/api/settings`, {
      headers: { Authorization: `Bearer ${accessKey}` }, signal: AbortSignal.timeout(15000),
    });
    return { status: res.status, body: await res.text() };
  } catch (e) {
    return { error: e.message };
  }
}

async function waitForSite(state, { tries = 6, delayMs = 5000 } = {}) {
  let last;
  for (let i = 1; i <= tries; i++) {
    last = await getSettings(state.workerUrl, state.accessKey);
    if (last.status === 200) return;
    if (i < tries) {
      say(`    Not ready yet (${last.error ?? `HTTP ${last.status}`}); a new deployment can take a few seconds. Retrying (${i}/${tries - 1})...`);
      await sleep(delayMs);
    }
  }
  throw new StepError(`The site did not accept the access key: ${describeVerifyFailure(last)}.`);
}

const accessKey = defineStep('accessKey', {
  title: 'Access key (the password for your website)',
  plan: 'check whether the site already has an access key (it is never replaced without asking you); otherwise create a random one, store it as the ACCESS_KEY secret with `npx wrangler secret put`, and check the site accepts it',
  async run({ state }) {
    let rotated = false;
    if (!state.accessKey) {
      const decision = await resolveAccessKey({
        listSecrets: () => { const r = run(`npx wrangler secret list --config ${TOML_PATH}`); return r.ok ? r.out : null; },
        verifyKey: async (key) => {
          const r = await getSettings(state.workerUrl, key);
          return r.status === 200 ? { ok: true } : { ok: false, detail: describeVerifyFailure(r) };
        },
        ask, say, generate: randomHex,
      });
      state.accessKey = decision.key;
      saveState(state);
      if (decision.existing) return ok(`the existing access key works and is saved in ${statePath}`);
      rotated = decision.rotated;
    }
    const r = run(`npx wrangler secret put ACCESS_KEY --config ${TOML_PATH}`, { input: `${state.accessKey}\n` });
    if (!r.ok) throw failed('Saving the access key (`wrangler secret put`)', r, state);
    ok('access key stored on Cloudflare');
    await waitForSite(state);
    ok('the site accepts the access key');
    if (rotated) say('    The old access key no longer works: paste the new one into the extension Options (it is printed at the end).');
  },
});

const GOOGLE_INSTRUCTIONS = (extensionId) => [
  '    Google lets the extension use your Gmail only after you create a "sign-in client". Do this in your browser:',
  '      1. Go to https://console.cloud.google.com and create a project (for example "DAT Monitor").',
  '      2. APIs & Services > Library: enable "Gmail API".',
  '      3. APIs & Services > OAuth consent screen: User type "External"; fill in the app name and your email;',
  '         under "Test users" add your own Gmail address; leave the app in "Testing" (no Google review needed).',
  '         Add these two scopes: .../auth/gmail.send and .../auth/gmail.readonly',
  '      4. Credentials > Create credentials > OAuth client ID: Application type "Chrome Extension";',
  `         Item ID = ${extensionId}`,
  '      5. Copy the Client ID (it ends with .apps.googleusercontent.com).',
  '    In Testing mode Google signs you out about every 7 days; you then click "Sign in to Gmail" again.',
  '',
];

const googleClient = defineStep('oauth', {
  title: 'Google sign-in client (you do this part in your browser)',
  plan: 'show the Google Cloud steps (Gmail API, consent screen, test user, scopes, "Chrome Extension" OAuth client with your extension ID); ask you to paste the Client ID (or use --oauth-client-id)',
  async run({ state, opts }) {
    if (opts.oauthClientId === null) {
      GOOGLE_INSTRUCTIONS(state.extensionId).forEach((l) => say(l));
      let id = '';
      while (!validateOAuthClientId(id)) {
        id = await ask('    Paste the Client ID: ');
        if (!validateOAuthClientId(id)) say('    That is not a Client ID. It looks like 1234567890-abcdef.apps.googleusercontent.com');
      }
      state.oauthClientId = id;
    }
    ok('Client ID saved');
  },
});

const buildExtension = defineStep('build', {
  title: 'Build the Chrome extension',
  plan: `write ${CONFIG_PATH} (real DAT address unless --dat-match is given, site address, Client ID, key), then run \`npm run build:ext\` (output: dist/extension)`,
  run({ state, opts }) {
    if (!requireConfigKey(state)) throw missingKeyError(state);
    const datMatches = opts.datMatch ? [opts.datMatch] : [...REAL_DAT];
    const current = readJsonIfExists(CONFIG_PATH)?.datMatches;
    if (current && JSON.stringify(current) !== JSON.stringify(datMatches)) {
      say(`    Note: datMatches in ${CONFIG_PATH} was ${JSON.stringify(current)}; it is now ${JSON.stringify(datMatches)}${opts.datMatch ? ' (from --dat-match)' : ' (real DAT)'}.`);
    }
    writeBuildConfig({ datMatches, apiOrigin: state.workerUrl, oauthClientId: state.oauthClientId });
    const r = run('npm run build:ext', { live: true, timeout: T_LONG });
    if (r.timedOut) throw failed('The extension build', r, state);
    if (!r.ok) throw new StepError(`The extension build failed (the message above says what to fix in ${CONFIG_PATH}).`);
    ok('extension built in dist/extension');
  },
});

async function askProfile(current) {
  const answers = {};
  const labels = { name: 'Your name', company: 'Company', mc: 'MC number', phone: 'Phone' };
  for (const [field, label] of Object.entries(labels)) {
    const have = current?.[field];
    answers[field] = await ask(`    ${label}${have ? ` [Enter keeps "${have}"]` : ''}: `);
  }
  return answers;
}

async function putSettings(state, next) {
  let res;
  try {
    res = await fetch(`${state.workerUrl}/api/settings`, {
      method: 'PUT', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${state.accessKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
  } catch (e) {
    throw new StepError(`Could not reach the site to save your settings: ${e.message}`);
  }
  if (!res.ok) throw new StepError(`The site refused the settings (HTTP ${res.status}): ${await res.text()}`);
}

async function readSiteSettings(state) {
  const got = await getSettings(state.workerUrl, state.accessKey);
  if (got.status !== 200) throw new StepError(`Could not read the site settings: ${describeVerifyFailure(got)}.`);
  try { return JSON.parse(got.body); } catch { throw new StepError('The site answered, but not with readable settings. Wait a minute and re-run.'); }
}

const siteSettings = defineStep('settings', {
  title: 'Site settings (your details and phone-alert topic)',
  plan: 'ask your name, company, MC number and phone (all optional, but emails are not sent while the name is blank); create a phone-alert (ntfy) topic if the site has none; save them to the site; show the final instructions',
  async run({ state }) {
    const current = await readSiteSettings(state);
    say('    Your details go into the emails. Press Enter to skip a question.');
    const answers = await askProfile(current.profile);
    if (!answers.name && !current.profile?.name) {
      say('    WARNING: with a blank name the extension will NOT send any emails (alerts still work). Fill it in later on the site, Settings.');
    }
    if (!state.ntfyTopic) { state.ntfyTopic = randomNtfyTopic(); saveState(state); }
    const next = settingsPatch(current, { ...answers, ntfyTopic: state.ntfyTopic });
    await putSettings(state, next);
    state.ntfyTopic = next.alerts.ntfyTopic;
    state.profileName = next.profile.name;
    ok('settings saved on the site');
  },
});

const STEPS = [preflight, extensionKey, cloudflareLogin, database, deploy, accessKey, googleClient, buildExtension, siteSettings];
const DEPLOY_STEPS = new Set([deploy, accessKey]);

// ---------- driver ----------

function dryRun(state, opts) {
  say('DRY RUN: nothing is run, asked or written. This is what `npm run setup` would do:');
  say();
  STEPS.forEach((step, i) => {
    const note = step.isDone(state) ? ' (already done, would be skipped)'
      : opts.skipDeploy && DEPLOY_STEPS.has(step) ? ' (skipped: --skip-deploy)' : '';
    say(`[${i + 1}/${TOTAL}] ${step.title}${note}`);
    say(`    would: ${step.plan}`);
  });
  say();
  say(`Progress is kept in ${statePath}, so the script can be re-run safely after a problem.`);
}

function showKey(state) {
  if (!state.accessKey) {
    say('No access key is saved yet (step 6 of `npm run setup` has not finished). Nothing to show.');
    return;
  }
  say('Your access key. Keep it private: anyone who has it can open your dashboard.');
  say(`  ${state.accessKey}`);
  say(`(It is saved in ${statePath}.)`);
}

/** Validate the option values and let a changed --oauth-client-id / --dat-match re-run the steps they affect. */
function applyOverrides(state, opts) {
  if (opts.oauthClientId !== null) {
    if (!validateOAuthClientId(opts.oauthClientId)) throw new StepError('--oauth-client-id must look like 1234567890-abcdef.apps.googleusercontent.com');
    applyOauthOverride(state, opts.oauthClientId);
  }
  if (opts.datMatch !== null) {
    if (!validateDatMatch(opts.datMatch)) throw new StepError('--dat-match must be a Chrome match pattern with a specific host, e.g. "https://one.dat.com/*"');
    const current = readJsonIfExists(CONFIG_PATH)?.datMatches;
    if (JSON.stringify(current) !== JSON.stringify([opts.datMatch])) delete state.done.build;
  }
}

// These steps need the deployed site (its address), so they cannot run before it exists.
const needsSite = (step, state) => (step === buildExtension || step === siteSettings) && !state.workerUrl;

async function execute(state, opts) {
  const skipped = [];
  saveState(state);
  for (const [i, step] of STEPS.entries()) {
    say(`[${i + 1}/${TOTAL}] ${step.title}`);
    if (step.isDone(state)) { say('    already done, skipping'); continue; }
    if (opts.skipDeploy && DEPLOY_STEPS.has(step)) { say('    skipped (--skip-deploy)'); skipped.push(step); continue; }
    if (needsSite(step, state)) { say('    skipped: the site is not deployed yet (re-run without --skip-deploy)'); skipped.push(step); continue; }
    await step.run({ state, opts });
    if (step.key) state.done[step.key] = true;
    saveState(state);
  }
  finish(state, skipped);
}

function finish(state, skipped) {
  say();
  if (skipped.length > 0) {
    say(`Finished the parts that do not need a deployment. Skipped: ${skipped.map((s) => s.title).join('; ')}.`);
    say('Run `npm run setup` (without --skip-deploy) to finish.');
    return;
  }
  say(buildSummary({
    extensionId: state.extensionId, workerUrl: state.workerUrl, accessKey: state.accessKey, ntfyTopic: state.ntfyTopic,
    profileName: state.profileName ?? '', extensionDir: 'dist/extension', showSecret: !state.secretShown, stateFile: statePath,
  }));
  state.secretShown = true;
  saveState(state);
}

async function main() {
  if (nodeMajor() < 18) {
    console.error(`Node.js 20 or newer is required (you have ${process.versions.node}). Install it from https://nodejs.org, then run \`npm run setup\` again.`);
    process.exit(1);
  }
  process.on('SIGINT', () => {
    console.error('\nStopped by you; run `npm run setup` again to continue.');
    process.exit(130);
  });
  const opts = parseSetupArgs(process.argv.slice(2), process.env);
  if (opts.stateFile) statePath = opts.stateFile;
  const state = loadState();
  applyOverrides(state, opts);
  if (opts.dryRun) return dryRun(state, opts);
  if (opts.showKey) return showKey(state);
  await execute(state, opts);
}

main().catch((e) => {
  if (e instanceof InterruptedError) {
    console.error('\nStopped by you; run `npm run setup` again to continue.');
    process.exit(130);
  }
  console.error(`\nSTOPPED: ${e.message}`);
  if (e instanceof StepError) console.error(`\n${RERUN_HINT}`);
  process.exit(1);
});
