import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { buildManifest } from './manifest.mjs';
import { makeIcon } from './make-icon.mjs';

const cfgPath = 'extension/build.config.json';
if (!existsSync(cfgPath)) {
  console.error(`Missing ${cfgPath}. Copy extension/build.config.example.json to it and fill it in (see docs/SETUP.md).`);
  process.exit(1);
}
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
const base = JSON.parse(readFileSync('extension/manifest.base.json', 'utf8'));
let manifest;
try { manifest = buildManifest(base, cfg); } catch (e) { console.error(e.message); process.exit(1); }

const out = 'dist/extension';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const common = { bundle: true, target: 'chrome111', logLevel: 'info', outdir: out };
await build({ ...common, format: 'esm', entryPoints: { background: 'extension/src/background/index.ts' } });
await build({
  ...common,
  format: 'iife',
  entryPoints: {
    'content-hook': 'extension/src/content/hook.ts',
    'content-relay': 'extension/src/content/relay.ts',
    popup: 'extension/src/popup/popup.ts',
    options: 'extension/src/options/options.ts',
  },
});

copyFileSync('extension/popup.html', `${out}/popup.html`);
copyFileSync('extension/options.html', `${out}/options.html`);
writeFileSync(`${out}/icon128.png`, makeIcon(128));
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
console.log(`\nExtension built in ${out}. Load it from chrome://extensions → Developer mode → Load unpacked.`);
