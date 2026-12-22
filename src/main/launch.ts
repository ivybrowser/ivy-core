// SPDX-License-Identifier: Apache-2.0
// How the app was started. This is the only place that reads the command line, and the first import of the entry file, so nothing can look at
// a raw argument before it was cleaned.
//
// A release build takes two things from its command line: --profile=<full path>, and the links or files it was asked to open. With any other
// switch it ends at once. Chromium and Node read their own switches before this code runs, so this is no replacement for Electron's fuses,
// which are set when an app is packaged. A development build keeps its other arguments.
import type { App } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { APP_NAME } from './buildConfig';

/** An argument without white space around it, trimmed the way Chromium does it (U+0085 counts as white space there). */
export const trimArg = (a: string) => a.replace(/^[\s\x85]+/, '').replace(/[\s\x85]+$/, '');
/** A link ("https://...", "mailto:..."), or a file with a drive or network path. */
const isOpened = (a: string) => /^[a-z][a-z0-9+.-]*:/i.test(a) || /^[\\/]{2}/.test(a);
/** Anything that means to be the profile argument, written right or wrong. */
const profileLike = (a: string) => /^(?:[-‐-―−﹘﹣－]{1,2}|\/)profile(?:[=:\s\x85]|$)/i.test(trimArg(a));
/** A further link after the first one: web links only. */
const isMoreLink = (a: string) => /^https?:\/\/[^\s]/i.test(a);
/** The most links that one start opens. */
export const MAX_START_LINKS = 20;

/** Where the first link or file is in the arguments, or -1. `appPath`: the first argument that is no switch is a development run's app folder. */
function openedAt(argv: readonly string[], appPath: boolean): number {
  let app = appPath;
  for (let i = 1; i < argv.length; i++) {
    const a = trimArg(argv[i]);
    if (app && a && !a.startsWith('-')) { app = false; continue; }
    if (isOpened(a)) return i;
  }
  return -1;
}

/**
 * The arguments the app may look at, from its own start or from a second one. No switch after the first link or file counts, because that text
 * can come from another app. After it, only further web links directly behind each other are kept.
 */
export function cleanArgs(argv: readonly string[], dev: boolean, appPath = false): string[] {
  const at = openedAt(argv, dev && appPath);
  const out = argv.slice(0, 1);
  for (const a of argv.slice(1, at < 0 ? undefined : at)) if (dev || profileLike(a)) out.push(a);
  if (at > 0) {
    out.push(trimArg(argv[at]));
    for (let i = at + 1, n = 1; i < argv.length && n < MAX_START_LINKS; i++, n++) {
      const a = trimArg(argv[i]);
      if (!isMoreLink(a)) break;
      out.push(a);
    }
  }
  return out;
}

/** Is there a profile argument after the first link or file? The app then doesn't start: its value can't be used, and ignoring it would open the wrong profile. */
export function hasLateProfile(argv: readonly string[], dev: boolean, appPath = false): boolean {
  const at = openedAt(argv, dev && appPath);
  return at > 0 && argv.slice(at + 1).some(profileLike);
}

/** A full path on a drive letter (Windows) or from the root (macOS, Linux), without stream names, wildcards or control characters. */
export function isPlainPath(p: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'win32') return p.startsWith('/') && !/[\x00-\x1f]/.test(p);
  if (!/^[a-z]:[\\/]/i.test(p) || /[:\x00-\x1f<>"|?*]/.test(p.slice(2))) return false;
  return p.slice(3).split(/[\\/]/).every(s => !/[. ]$/.test(s));
}

/** The profile folder from cleaned arguments: a folder, none, or `bad` when it is written wrong (the app then doesn't start). */
export function readProfile(args: readonly string[], platform: NodeJS.Platform = process.platform): { dir: string | null; bad?: true } {
  const found = args.slice(1).filter(profileLike);
  if (!found.length) return { dir: null };
  const dir = /^--profile=([\s\S]+)$/.exec(found[0])?.[1];
  return found.length === 1 && dir && isPlainPath(dir, platform) ? { dir: path.resolve(dir) } : { dir: null, bad: true };
}

/** Is there any switch besides the profile argument? `slash`: "/name" is a switch too (Windows). */
export const hasOtherSwitch = (argv: readonly string[], slash = process.platform === 'win32') =>
  argv.slice(1).map(trimArg).some(a => (a.startsWith('-') || (slash && /^\/(?![\\/])/.test(a))) && !profileLike(a));

function stop(why: string): never {
  console.error(`[${APP_NAME}] not started: ${why}`);
  process.exit(64);
}

function start(): { args: string[]; profile: string | null } {
  const { app } = require('electron') as { app: App };
  const raw = process.argv.slice();
  const appPath = !!process.defaultApp;
  if (!__DEV_BUILD__) {
    if (hasOtherSwitch(raw)) return stop('a switch on the command line is not allowed');
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    delete process.env.SSLKEYLOGFILE;
  }
  // A folder start ("electron <folder>") passes the app folder as an argument, in either kind of build.
  if (hasLateProfile(raw, appPath, appPath)) return stop('the profile argument comes after a link');
  let args = cleanArgs(appPath ? raw.filter((_a, i) => i !== appFolderIndex(raw)) : raw, __DEV_BUILD__);
  if (!args.length) args = raw.slice(0, 1);
  const profile = readProfile(args);
  if (profile.bad) return stop('the profile argument is not a full path');
  process.argv.splice(0, process.argv.length, ...args);
  if (profile.dir) {
    try { fs.mkdirSync(profile.dir, { recursive: true }); } catch { return stop('the profile folder can\'t be made'); }
    app.setPath('userData', profile.dir);
  }
  return { args, profile: profile.dir };
}
/** Where the app folder is in the arguments of a folder start, or -1. */
function appFolderIndex(argv: readonly string[]): number { return argv.findIndex((a, i) => i > 0 && !!trimArg(a) && !trimArg(a).startsWith('-')); }

const launched = process.type === 'browser' ? start() : { args: [], profile: null }; // (else: a unit test)

/** The cleaned arguments of this start (the program first). */
export const ARGS: readonly string[] = launched.args;
/** The folder of --profile=<folder>, or null for the normal profile. */
export const PROFILE: string | null = launched.profile;
