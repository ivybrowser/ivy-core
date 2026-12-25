// SPDX-License-Identifier: Apache-2.0
// The settings store: one JSON file in the profile.
// Loaded once and kept in memory; every change is written atomically (temp file, then rename) and mirrored to
// prefs.json.bak. A prefs.json that can't be read is kept as prefs.corrupt.json and the .bak is loaded instead,
// so one damaged file doesn't wipe every setting.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const file = () => path.join(app.getPath('userData'), 'prefs.json');
let cache: Record<string, unknown> | null = null;
let cacheFile = '';

const parseFile = (f: string): Record<string, unknown> => {
  const v = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
  return v as Record<string, unknown>;
};
/** The rename. On Windows a virus scanner that looks into the new file refuses it for a moment: tried again twice, 20 ms apart. */
function swap(tmp: string, f: string) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, f); return; }
    catch (e) { if (i >= 2 || !/^(?:EPERM|EACCES|EBUSY)$/.test((e as NodeJS.ErrnoException)?.code ?? '')) throw e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
}
function writeAtomic(f: string, text: string) {
  const tmp = f + '.tmp';
  try {
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } // (fsync: a power cut can't leave an empty file)
    swap(tmp, f);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; } // (a full disk: the old file stays as it was)
}

function load(): Record<string, unknown> {
  const f = file();
  if (cache && cacheFile === f) return cache;
  cacheFile = f;
  cache = {};
  if (!fs.existsSync(f) && !fs.existsSync(f + '.bak')) return cache; // first run
  try { cache = parseFile(f); return cache; } catch { /* missing or unreadable: fall through to the backup */ }
  try { fs.copyFileSync(f, path.join(path.dirname(f), 'prefs.corrupt.json')); } catch { /* keep going */ }
  try { cache = parseFile(f + '.bak'); try { writeAtomic(f, JSON.stringify(cache, null, 2)); } catch { /* next change writes it */ } }
  catch { cache = {}; } // no usable backup either: the corrupt copy stays next to it
  return cache;
}

/** Forgets the copy in memory, so the next read comes from disk (as after a restart). */
export function reloadPrefs() { flushBak(); cache = null; cacheFile = ''; lastText = ''; lastFile = ''; }
export function pref<T>(key: string, fallback: T): T { const v = load()[key]; return v === undefined ? fallback : v as T; }
/** The text on disk as last written (this run), and the file it went to: a change that leaves the text as it is writes nothing. */
let lastText = '', lastFile = '';
/** prefs.json.bak is a copy of a good save, for a prefs.json that cannot be read: written at once the first time, then at most every 15 s
 *  (a trailing write, so the newest text always reaches it), and when the app quits. Every write is the whole file plus an fsync. */
const BAK_EVERY_MS = 15_000;
let bakAt = 0, bakText: string | null = null, bakFile = '', bakTimer: NodeJS.Timeout | undefined;
function writeBak(f: string, text: string) { try { writeAtomic(f + '.bak', text); } catch { /* the backup is a bonus */ } bakAt = Date.now(); bakText = null; }
function flushBak() { if (bakTimer) clearTimeout(bakTimer); bakTimer = undefined; if (bakText !== null) writeBak(bakFile, bakText); }
function save(p: Record<string, unknown>): boolean {
  const text = JSON.stringify(p, null, 2), f = file();
  if (text === lastText && f === lastFile) return true; // (nothing changed)
  try { writeAtomic(f, text); } catch { return false; } // disk full or busy: the value still holds in memory
  lastText = text; lastFile = f;
  if (Date.now() - bakAt >= BAK_EVERY_MS || bakFile !== f) { if (bakTimer) clearTimeout(bakTimer); bakTimer = undefined; bakFile = f; writeBak(f, text); }
  else { bakText = text; bakFile = f; bakTimer ??= setTimeout(flushBak, Math.max(0, BAK_EVERY_MS - (Date.now() - bakAt))); bakTimer.unref?.(); }
  return true;
}
export function setPref(key: string, value: unknown) {
  const p = load();
  if (value !== null && typeof value !== 'object' && p[key] === value) return; // (the same value again: nothing to write)
  p[key] = value;
  save(p);
}
/** For a value that changes often: it holds in memory at once and goes to disk after `ms` with whatever else changed meanwhile, and when the
 *  app quits. */
let laterTimer: NodeJS.Timeout | undefined;
export function setPrefLater(key: string, value: unknown, ms = 10_000) {
  load()[key] = value;
  laterTimer ??= setTimeout(() => { laterTimer = undefined; save(load()); }, ms);
  laterTimer.unref?.();
}
/** Writes what waits (a later value, the .bak) now. */
export function flushPrefs() {
  if (laterTimer) { clearTimeout(laterTimer); laterTimer = undefined; }
  if (cache && cacheFile === file()) save(cache); // (only the file this cache was read from; an unchanged text writes nothing)
  flushBak();
}
try { app.on('will-quit', flushPrefs); } catch { /* not in Electron */ }
