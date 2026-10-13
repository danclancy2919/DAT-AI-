import { build } from 'esbuild';

await build({
  entryPoints: ['site/src/main.ts'],
  outfile: 'site/public/app.js',
  bundle: true,
  format: 'iife',
  target: 'es2022',
  logLevel: 'info',
});
