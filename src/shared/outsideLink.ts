// SPDX-License-Identifier: Apache-2.0
// Links that another app hands to the browser: from the command line (Windows) or from open-url events (macOS).
// Pure, so a unit test can check them without Electron.

/** Longest link taken from another app. Sign-in (SAML/OAuth) links run to several KB; Windows' own command line limit is ~32 KB. */
export const MAX_OUTSIDE_LINK = 60_000;

/** An address from another app that may be opened: http or https with a host, no control characters, not absurdly long. Anything else is null.
 *  The text is returned as given (only trimmed): re-encoding a signed sign-in link would break it. */
export function safeOutsideLink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/^[\s\x85]+/, '').replace(/[\s\x85]+$/, '');
  if (!s || s.length > MAX_OUTSIDE_LINK || /[\x00-\x1f\x7f]/.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) return null;
  try { const u = new URL(s); return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname ? s : null; } catch { return null; }
}

/** The link the browser was started with by another app (a web link or a local file), if any. `fileUrl` turns a drive path into a file: link (or null). */
export function linkFromArgv(argv: readonly string[], fileUrl: (path: string) => string | null, openable: (path: string) => boolean): string | null {
  return linksFromArgv(argv, fileUrl, openable)[0] ?? null;
}

/** Every link or file a start was given, in order, each once. The same rules as one link; a word that is none of them is skipped. */
export function linksFromArgv(argv: readonly string[], fileUrl: (path: string) => string | null, openable: (path: string) => boolean): string[] {
  const out: string[] = [];
  const add = (l: string | null) => { if (l && !out.includes(l)) out.push(l); };
  for (const a of argv.slice(1)) {
    if (a.startsWith('--')) continue;
    if (/^file:\/\//i.test(a)) { try { if (new URL(a).hostname || !/^file:\/\/\/[a-z]:[\\/]/i.test(a)) continue; } catch { continue; } add(a); continue; } // only a file on a drive of this computer
    if (/^https?:\/\//i.test(a)) { add(safeOutsideLink(a)); continue; }
    if (/^[a-z]:\\.+/i.test(a) && openable(a)) add(fileUrl(a)); // (escapes spaces, # and %)
  }
  return out;
}

/** Links that arrive before there is a window to open them in (macOS sends open-url before "ready"; a second start can come early).
 *  They wait here, in the order they came, and open once the first window is ready. */
export class LinkInbox {
  private waiting: string[] = [];
  /** Takes a link (false when it is not one to open). Same link twice in a row: once (some apps fire an event twice). */
  push(raw: unknown): boolean {
    const l = safeOutsideLink(raw);
    if (!l) return false;
    if (this.waiting[this.waiting.length - 1] !== l) this.waiting.push(l);
    return true;
  }
  /** Everything waiting, oldest first; the inbox is empty after. */
  take(): string[] { const w = this.waiting; this.waiting = []; return w; }
  get size() { return this.waiting.length; }
}
