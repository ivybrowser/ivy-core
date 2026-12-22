// SPDX-License-Identifier: Apache-2.0
// One check for every path or link the app hands to the operating system (shell.openExternal, shell.openPath, shell.showItemInFolder).
// A target that names nothing (empty, only slashes, a network path without a computer name) is refused and reported, and nothing is opened.
// Install it once on Electron's shell, at the start, so every caller goes through it.

/** Why a target must not reach the system shell, or '' when it may. Pure: no Electron, no file system. */
export function shellRefusal(target: unknown): string {
  if (typeof target !== 'string') return 'not-text';
  const t = target.trim();
  if (!t) return 'empty';
  if (/[\u0000-\u001f\u007f]/.test(target)) return 'control-character';
  // Only slashes, backslashes, dots and spaces: "\\", "\\\\", "/", "//", ".", "\\.\\" name nothing.
  if (/^[\\/.\s]+$/.test(t)) return 'no-name';
  // Win32 device / long-path prefixes with nothing (or only another prefix) after them: \\?\  \\.\  \\?\UNC\
  if (/^[\\/]{2}[?.][\\/]+(unc[\\/]*)?$/i.test(t)) return 'prefix-only';
  // A network path needs a computer name: "\\ \share" or "\\\share" has none (and "\\?\UNC\\share" neither).
  const unc = /^(?:[\\/]{2}\?[\\/]unc[\\/]|[\\/]{2}(?![?.][\\/]))(.*)$/i.exec(t);
  if (unc && !/^[^\\/\s]/.test(unc[1])) return 'unc-without-host';
  // file: links: what is left after the scheme must name something.
  const file = /^file:(.*)$/i.exec(t);
  if (file) {
    let rest = file[1];
    try { rest = decodeURIComponent(rest); } catch { return 'bad-file-link'; }
    if (/[\u0000-\u001f\u007f]/.test(rest)) return 'control-character';
    const body = rest.replace(/^[\\/]+/, '');
    if (!body || /^[\\/.\s]+$/.test(body)) return 'file-link-without-path';
    // file://host/share is a network path: the host must be a name, not empty (file:////share).
    if (/^[\\/]{4,}/.test(rest)) return 'unc-without-host';
  }
  return '';
}

type ShellLike = {
  openExternal: (url: string, options?: any) => Promise<void>;
  openPath: (path: string) => Promise<string>;
  showItemInFolder: (fullPath: string) => void;
};

const GUARDED = Symbol.for('ivy-core.shellGuard');

/** Wraps the three ways to the system shell on `shell` (Electron's, or a stand-in in a test). A refused target is reported
 *  through `report(kind, code)` and never passed on. Installing twice keeps one wrapper. Returns the shell for chaining. */
export function installShellGuard<S extends ShellLike>(shell: S, report: (kind: string, code: string) => void): S {
  const s = shell as S & { [GUARDED]?: true };
  if (s[GUARDED]) return shell;
  const open = shell.openExternal.bind(shell), path = shell.openPath.bind(shell), show = shell.showItemInFolder.bind(shell);
  const refused = (fn: string, target: unknown) => { const why = shellRefusal(target); if (why) { try { report('shell-refused', `${fn}-${why}`); } catch { /* reporting never throws */ } } return why; };
  s.openExternal = (async (url: string, options?: unknown) => { if (refused('openExternal', url)) return; return open(url, options); }) as S['openExternal'];
  s.openPath = (async (p: string) => { const why = refused('openPath', p); if (why) return `refused: ${why}`; return path(p); }) as S['openPath'];
  s.showItemInFolder = ((p: string) => { if (refused('showItemInFolder', p)) return; show(p); }) as S['showItemInFolder'];
  Object.defineProperty(s, GUARDED, { value: true });
  return shell;
}
