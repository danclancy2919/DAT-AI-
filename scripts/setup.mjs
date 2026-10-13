// Guided, re-runnable setup: npm run setup  (see "Quick setup" at the top of docs/SETUP.md).
// Flags: --dry-run (print the plan only), --skip-deploy, --oauth-client-id <id>
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import {
  buildSummary, extensionIdFromKey, findD1DatabaseByName, isDatabaseConfigured, isWhoamiSignedIn, mergeBuildConfig,
  parseD1DatabaseId, parseWorkerUrl, randomHex, randomNtfyTopic, setDatabaseId, settingsPatch, validateOAuthClientId,
} from './setup-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(ROOT);

const STATE_PATH = '.local/setup-state.json';
const CONFIG_PATH = 'extension/build.config.json';
const TOML_PATH = 'api/wrangler.toml';
const DB_NAME = 'dat-monitor';
const TOTAL = 9;
const RERUN_HINT = 'Fix this, then re-run `npm run setup` (it continues where it stopped).';

// ---------- command line ----------

function parseArgs(argv) {
  const opts = { dryRun: false, skipDeploy: false, oauthClientId: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--skip-deploy') opts.skipDeploy = true;
    else if (a === '--oauth-client-id') opts.oauthClientId = argv[++i] ?? '';
    else if (a.startsWith('--oauth-client-id=')) opts.oauthClientId = a.slice('--oauth-client-id='.length);
    else throw new Error(`Unknown option "${a}". Options: --dry-run, --skip-deploy, --oauth-client-id <id>`);
  }
  return opts;
}

// ---------- state and files ----------

function loadState() {
  let state = {};
  if (existsSync(STATE_PATH)) {
    try { state = JSON.parse(readFileSync(STATE_PATH, 'utf8')); } catch {
      throw new Error(`${STATE_PATH} is not valid JSON. Fix or delete it, then re-run \`npm run setup\`.`);
    }
  }
  return { ...state, done: { ...(state.done ?? {}) } };
}

function saveState(state) {
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);
}

function readJsonIfExists(path) {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch {
    throw new Error(`${path} is not valid JSON. Fix or delete it, then re-run \`npm run setup\`.`);
  }
}

function writeBuildConfig(patch) {
  const merged = mergeBuildConfig(readJsonIfExists(CONFIG_PATH), patch);
  writeFileSync(CONFIG_PATH, `${JSON.stringify(merged, null, 2)}\n`);
  return merged;
}

// ---------- output, commands, prompts ----------

class StepError extends Error {}

const say = (s = '') => console.log(s);
const ok = (s) => say(`    OK: ${s}`);

/** Run a shell command. `live` shows its output as it runs; otherwise it is captured. `input` goes to stdin. */
function run(command, { input, live = false } = {}) {
  const r = spawnSync(command, {
    shell: true, encoding: 'utf8', input,
    stdio: live ? ['ignore', 'inherit', 'inherit'] : ['pipe', 'pipe', 'pipe'],
  });
  return { ok: r.status === 0, status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, error: r.error };
}

function failed(what, result, state) {
  let text = result.out.trim();
  if (state.accessKey) text = text.split(state.accessKey).join('***');
  const detail = text ? `\n${text}` : result.error ? `\n${result.error.message}` : '';
  return new StepError(`${what} failed${result.status === null ? '' : ` (exit code ${result.status})`}.${detail}`);
}

function makePrompter() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let closed = false;
  const closing = new Promise((_, reject) => rl.on('close', () => {
    closed = true;
    reject(new StepError('No more input available (the terminal was closed). Run `npm run setup` in an interactive terminal.'));
  }));
  closing.catch(() => {});
  return {
    ask: async (question) => {
      if (closed) await closing;
      return (await Promise.race([rl.question(question), closing])).trim();
    },
    close: () => rl.close(),
  };
}

// ---------- steps ----------
// Each step: { key, title, plan, isDone(state), run(ctx) }. ctx = { state, opts, ask }.
// A step with a `key` is remembered in state.done and skipped on later runs.
const defineStep = (key, def) => ({ key, isDone: (state) => Boolean(state.done[key]), ...def });

const nodeMajor = () => Number(process.versions.node.split('.')[0]);

function missingKeyError(state) {
  return new StepError(`${CONFIG_PATH} no longer has the key for extension ID ${state.extensionId}. The key is permanent: restore the file from a backup. If you have not created the Google client or loaded the extension yet, you can instead delete ${STATE_PATH} and ${CONFIG_PATH} to start over with a new ID.`);
}

const preflight = defineStep(null, {
  title: 'Preflight: Node version and installed packages',
  plan: 'check Node is version 20 or newer; run `npm install` if node_modules is missing',
  isDone: () => nodeMajor() >= 20 && existsSync('node_modules'),
  run({ state }) {
    if (nodeMajor() < 20) throw new StepError(`Node.js 20 or newer is required (you have ${process.versions.node}). Install it from https://nodejs.org`);
    ok(`Node ${process.versions.node}`);
    if (!existsSync('node_modules')) {
      const r = run('npm install', { live: true });
      if (!r.ok) throw failed('`npm install`', r, state);
    }
    ok('packages are installed');
  },
});

const extensionKey = defineStep('key', {
  title: "Extension key (the extension's permanent ID)",
  plan: `create the permanent key with scripts/gen-extension-key.mjs (only if none exists), save extensionId in ${STATE_PATH} and the key in ${CONFIG_PATH}`,
  run({ state }) {
    const existingKey = readJsonIfExists(CONFIG_PATH)?.key;
    if (state.extensionId && !existingKey) throw missingKeyError(state);
    if (existingKey) {
      const id = extensionIdFromKey(existingKey);
      if (!id) throw new StepError(`The "key" in ${CONFIG_PATH} is not valid. Restore the original key (it is permanent), then re-run \`npm run setup\`.`);
      state.extensionId = id;
      ok(`using the key already in ${CONFIG_PATH}; extension ID ${id}`);
      return;
    }
    const r = run(`"${process.execPath}" scripts/gen-extension-key.mjs`);
    if (!r.ok) throw failed('Creating the extension key', r, state);
    let out;
    try { out = JSON.parse(r.out); } catch { throw new StepError('Could not read the output of scripts/gen-extension-key.mjs.'); }
    writeBuildConfig({ key: out.key });
    state.extensionId = out.extensionId;
    ok(`extension ID ${out.extensionId} (key saved in ${CONFIG_PATH}; keep it forever)`);
  },
});

const cloudflareLogin = defineStep('login', {
  title: 'Cloudflare sign-in',
  plan: 'check `npx wrangler whoami`; if you are not signed in, run `npx wrangler login` (you finish signing in in your browser)',
  run({ state }) {
    if (isWhoamiSignedIn(run('npx wrangler whoami').out)) return ok('already signed in to Cloudflare');
    say('    You are not signed in to Cloudflare. A browser window will open: sign in (or create a free');
    say('    account) and click "Allow". Then come back here; the script continues by itself.');
    const r = spawnSync('npx wrangler login', { shell: true, stdio: 'inherit' });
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

function ensureDatabaseId(state) {
  const toml = readFileSync(TOML_PATH, 'utf8');
  if (isDatabaseConfigured(toml)) return ok(`${TOML_PATH} already has a database id`);
  const created = run(`npx wrangler d1 create ${DB_NAME}`);
  let id = null;
  if (created.ok) id = parseD1DatabaseId(created.out) ?? lookUpDatabaseId(state);
  else if (/already exists/i.test(created.out)) {
    say(`    The database "${DB_NAME}" already exists; looking up its id.`);
    id = lookUpDatabaseId(state);
  } else throw failed(`Creating the database "${DB_NAME}"`, created, state);
  writeFileSync(TOML_PATH, setDatabaseId(toml, id));
  state.databaseId = id;
  ok(`database "${DB_NAME}" id saved in ${TOML_PATH}`);
}

const database = defineStep('database', {
  title: 'Database (Cloudflare D1) and its tables',
  plan: `create the D1 database "${DB_NAME}" (or find it if it exists) and write its id into ${TOML_PATH}; apply the remote migrations`,
  run({ state }) {
    ensureDatabaseId(state);
    saveState(state);
    const m = run(`npx wrangler d1 migrations apply ${DB_NAME} --remote --config ${TOML_PATH}`, { input: 'y\n' });
    if (!m.ok) throw failed('Applying the database migrations', m, state);
    ok('database tables are up to date');
  },
});

async function askWorkerUrl(ask) {
  for (;;) {
    const url = (await ask('    Paste your site address (like https://dat-load-monitor.yourname.workers.dev): ')).replace(/\/+$/, '');
    if (/^https:\/\/[^\s/]+$/.test(url)) return url;
    say('    That does not look right: it must start with https:// and have no path.');
  }
}

const deploy = defineStep('deploy', {
  title: 'Deploy the website (Cloudflare Worker)',
  plan: 'run `npm run deploy` (builds the site, then deploys); read your site address from its output (asks you if it cannot)',
  async run({ state, ask }) {
    say('    Deploying (this builds the site first and can take a minute)...');
    const r = run('npm run deploy');
    if (!r.ok) throw failed('`npm run deploy`', r, state);
    state.workerUrl = parseWorkerUrl(r.out) ?? await askWorkerUrl(ask);
    ok(`deployed at ${state.workerUrl}`);
  },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET /api/settings with the access key. Returns { status, body } or { error }. */
async function getSettings(state) {
  try {
    const res = await fetch(`${state.workerUrl}/api/settings`, {
      headers: { Authorization: `Bearer ${state.accessKey}` }, signal: AbortSignal.timeout(15000),
    });
    return { status: res.status, body: await res.text() };
  } catch (e) {
    return { error: e.message };
  }
}

async function waitForSite(state, { tries = 6, delayMs = 5000 } = {}) {
  let last;
  for (let i = 1; i <= tries; i++) {
    last = await getSettings(state);
    if (last.status === 200) return last;
    if (i < tries) {
      say(`    Not ready yet (${last.error ?? `HTTP ${last.status}`}); a new deployment can take a few seconds. Retrying (${i}/${tries - 1})...`);
      await sleep(delayMs);
    }
  }
  const why = last.status === 401 ? 'the site rejected the access key (HTTP 401)'
    : last.status === 500 ? 'the site says it has no access key (HTTP 500)'
      : last.error ? `could not reach the site: ${last.error}` : `unexpected answer from the site (HTTP ${last.status})`;
  throw new StepError(`The site did not accept the access key: ${why}.`);
}

const accessKey = defineStep('accessKey', {
  title: 'Access key (the password for your website)',
  plan: `create a random access key (saved in ${STATE_PATH}), store it as the ACCESS_KEY secret with \`npx wrangler secret put\`, then check the site accepts it`,
  async run({ state }) {
    if (!state.accessKey) { state.accessKey = randomHex(); saveState(state); }
    const r = run(`npx wrangler secret put ACCESS_KEY --config ${TOML_PATH}`, { input: `${state.accessKey}\n` });
    if (!r.ok) throw failed('Saving the access key (`wrangler secret put`)', r, state);
    ok('access key stored on Cloudflare');
    await waitForSite(state);
    ok('the site accepts the access key');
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
  async run({ state, opts, ask }) {
    if (opts.oauthClientId !== null) {
      if (!validateOAuthClientId(opts.oauthClientId)) {
        throw new StepError('--oauth-client-id must look like 1234567890-abcdef.apps.googleusercontent.com');
      }
      state.oauthClientId = opts.oauthClientId;
    } else {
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
  plan: `write ${CONFIG_PATH} (site address, Client ID, key), then run \`npm run build:ext\` (output: dist/extension)`,
  run({ state }) {
    if (!readJsonIfExists(CONFIG_PATH)?.key) throw missingKeyError(state);
    writeBuildConfig({ apiOrigin: state.workerUrl, oauthClientId: state.oauthClientId });
    const r = run('npm run build:ext', { live: true });
    if (!r.ok) throw new StepError(`The extension build failed (the message above says what to fix in ${CONFIG_PATH}).`);
    ok('extension built in dist/extension');
  },
});

async function askProfile(ask, current) {
  const answers = {};
  const labels = { name: 'Your name', company: 'Company', mc: 'MC number', phone: 'Phone' };
  for (const [field, label] of Object.entries(labels)) {
    const have = current?.[field];
    answers[field] = await ask(`    ${label}${have ? ` [Enter keeps "${have}"]` : ''}: `);
  }
  return answers;
}

const siteSettings = defineStep('settings', {
  title: 'Site settings (your details and phone-alert topic)',
  plan: 'ask your name, company, MC number and phone (all optional, but emails are not sent while the name is blank); create a phone-alert (ntfy) topic; save them to the site; show the final instructions',
  async run({ state, ask }) {
    const got = await getSettings(state);
    if (got.status !== 200) throw new StepError(`Could not read the site settings (${got.error ?? `HTTP ${got.status}`}): ${got.body ?? ''}`);
    const current = JSON.parse(got.body);
    say('    Your details go into the emails. Press Enter to skip a question.');
    const answers = await askProfile(ask, current.profile);
    if (!answers.name && !current.profile?.name) {
      say('    WARNING: with a blank name the extension will NOT send any emails (alerts still work). Fill it in later on the site, Settings.');
    }
    if (!state.ntfyTopic) { state.ntfyTopic = randomNtfyTopic(); saveState(state); }
    const next = settingsPatch(current, { ...answers, ntfyTopic: state.ntfyTopic });
    const res = await fetch(`${state.workerUrl}/api/settings`, {
      method: 'PUT', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${state.accessKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (!res.ok) throw new StepError(`The site refused the settings (HTTP ${res.status}): ${await res.text()}`);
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
  say(`State is kept in ${STATE_PATH}, so the script can be re-run safely after a problem.`);
}

function needsSite(step, state) {
  // These steps talk to / are built for the deployed site, so they cannot run before it exists.
  return (step === buildExtension || step === siteSettings) && !state.workerUrl;
}

async function execute(state, opts) {
  const prompter = makePrompter();
  const ctx = { state, opts, ask: prompter.ask };
  const skipped = [];
  try {
    for (const [i, step] of STEPS.entries()) {
      say(`[${i + 1}/${TOTAL}] ${step.title}`);
      if (step.isDone(state)) { say('    already done, skipping'); continue; }
      if (opts.skipDeploy && DEPLOY_STEPS.has(step)) { say('    skipped (--skip-deploy)'); skipped.push(step); continue; }
      if (needsSite(step, state)) { say('    skipped: the site is not deployed yet (re-run without --skip-deploy)'); skipped.push(step); continue; }
      await step.run(ctx);
      if (step.key) state.done[step.key] = true;
      saveState(state);
    }
  } finally {
    prompter.close();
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
    profileName: state.profileName ?? '', extensionDir: 'dist/extension', showSecret: !state.secretShown,
  }));
  state.secretShown = true;
  saveState(state);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const state = loadState();
  if (opts.dryRun) return dryRun(state, opts);
  await execute(state, opts);
}

main().catch((e) => {
  console.error(`\nSTOPPED: ${e.message}`);
  if (e instanceof StepError) console.error(`\n${RERUN_HINT}`);
  process.exit(1);
});
