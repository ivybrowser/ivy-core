// SPDX-License-Identifier: Apache-2.0
// The error log. An error that nobody caught is written to <profile>/logs/errors.log, instead of Electron's error dialog, and the app keeps running.
// Nothing is sent anywhere.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

let count = 0;
const logFile = () => {
  const dir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'errors.log');
};

let logRedact: (line: string) => string = line => line;
/** Sets a function that takes text out of every line before it is written (site names a user wants kept out, for example). */
export function setLogRedact(fn: (line: string) => string) { logRedact = fn; }
const redact = (line: string) => { try { return logRedact(line); } catch { return '{"kind":"redact-failed"}'; } };

const MAX_LOG = 1024 * 1024;
/** Past `max` bytes the log becomes errors.log.1 (one old copy is kept). */
export function rotateLog(file: string, max = MAX_LOG): boolean {
  try { if (fs.statSync(file).size < max) return false; } catch { return false; }
  try { fs.renameSync(file, file + '.1'); return true; } catch { return false; }
}

/** Only the site of an address (https://example.com): the rest of it can hold private things. */
const siteOnly = (u: string) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.origin : x.protocol; } catch { return ''; } };
/** Text for the log: cut to `max`, web addresses down to their site. An odd error object never makes the logging itself fail. */
function tidy(get: () => unknown, max: number): string {
  try { return String(get()).slice(0, max).replace(/https?:\/\/[^\s"'<>)]+/gi, siteOnly); } catch { return '(no text)'; }
}

export function logError(kind: string, err: unknown) {
  count++;
  const e = err as Error;
  const message = tidy(() => e?.message ?? err, 500), stack = tidy(() => e?.stack ?? '', 4000);
  try {
    const file = logFile();
    rotateLog(file);
    fs.appendFileSync(file, redact(JSON.stringify({ at: new Date().toISOString(), kind, version: app.getVersion(), message, stack })) + '\n');
  } catch { /* nowhere to write */ }
  console.error(`[${kind}]`, message);
}

export const errorCount = () => count;

/** Writes uncaught errors and ended page or helper processes to the log. Call it once, at the start. */
export function installCrashGuard() {
  process.on('uncaughtException', err => logError('uncaughtException', err));
  process.on('unhandledRejection', err => logError('unhandledRejection', err));
  app.on('render-process-gone', (_e, wc, d) => { if (d.reason !== 'clean-exit') logError('render-process-gone', new Error(`${d.reason} (${d.exitCode}) ${siteOnly(wc.getURL())}`)); });
  app.on('child-process-gone', (_e, d) => { if (d.reason !== 'clean-exit' && d.reason !== 'killed') logError('child-process-gone', new Error(`${d.type} ${d.reason} (${d.exitCode})`)); });
}
