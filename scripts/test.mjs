// SPDX-License-Identifier: Apache-2.0
// Runs the unit tests in plain Node. Electron is replaced by test/electron-stub.ts.   node scripts/test.mjs [part of a file name]
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = fs.readdirSync(path.join(root, 'test')).filter(f => f.endsWith('.test.ts') && f.includes(process.argv[2] ?? ''));
if (!files.length) { console.error('no such test'); process.exit(1); }
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ivy-core-test-'));
let status = 1;
try {
  await build({
    absWorkingDir: root, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'warning', define: { __DEV_BUILD__: 'false' },
    alias: { electron: path.join(root, 'test', 'electron-stub.ts') }, entryPoints: files.map(f => path.join('test', f)), outdir: out,
  });
  status = spawnSync(process.execPath, ['--test', ...files.map(f => path.join(out, f.replace(/\.ts$/, '.js')))], { stdio: 'inherit' }).status ?? 1;
} finally { fs.rmSync(out, { recursive: true, force: true }); }
process.exit(status);
