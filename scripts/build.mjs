// SPDX-License-Identifier: Apache-2.0
// Builds the demo browser into out/.   node scripts/build.mjs [--dev]
// A --dev build keeps every command-line switch. The normal build drops most of them (src/main/launch.ts).
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'out');
const dev = process.argv.includes('--dev');

fs.rmSync(out, { recursive: true, force: true });
const common = { absWorkingDir: root, bundle: true, logLevel: 'warning', define: { __DEV_BUILD__: String(dev) } };
await build({ ...common, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], entryPoints: { main: 'src/main.ts', preload: 'src/demo/preload.ts' }, outdir: out });
await build({ ...common, platform: 'browser', format: 'iife', target: 'chrome140', entryPoints: { page: 'src/demo/page.ts' }, outdir: path.join(out, 'demo') });
for (const f of ['index.html', 'demo.css']) fs.copyFileSync(path.join(root, 'src', 'demo', f), path.join(out, 'demo', f));
console.log(`built ${dev ? 'a development' : 'a normal'} version in out/`);
