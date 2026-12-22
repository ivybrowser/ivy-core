// SPDX-License-Identifier: Apache-2.0
// "Make this the default browser" on Windows: registers the browser for this user (the usual registry entries, under HKCU only), then opens
// Windows' Default apps page, where the user picks it. Windows doesn't let an app switch the default itself.
import { shell } from 'electron';
import { spawnSync } from 'node:child_process';
import { OPENABLE_FILE, pathToUrl } from './url';
import { linksFromArgv } from '../shared/outsideLink';
import { windowsTool } from './windowsTool';
import { APP_NAME, BROWSER_REGISTRATION as NAMES } from './buildConfig';

const reg = (args: string[]) => spawnSync(windowsTool('reg'), args, { windowsHide: true, encoding: 'utf8' });
const add = (key: string, name: string | null, value: string) => reg(['add', key, ...(name === null ? ['/ve'] : ['/v', name]), '/t', 'REG_SZ', '/d', value, '/f']).status === 0;

/** Writes the registration. `root` is HKCU\Software normally; a test uses a key of its own. */
export function registerBrowser(exe: string, root = 'HKCU\\Software'): boolean {
  const cmd = `"${exe}" "%1"`, icon = `"${exe}",0`;
  const app = `${root}\\Clients\\StartMenuInternet\\${NAMES.app}`, caps = `${app}\\Capabilities`;
  const ok = [
    add(app, null, APP_NAME),
    add(`${app}\\DefaultIcon`, null, icon),
    add(`${app}\\shell\\open\\command`, null, `"${exe}"`),
    add(caps, 'ApplicationName', APP_NAME),
    add(caps, 'ApplicationDescription', NAMES.description),
    add(caps, 'ApplicationIcon', icon),
    add(`${caps}\\URLAssociations`, 'http', NAMES.url),
    add(`${caps}\\URLAssociations`, 'https', NAMES.url),
    add(`${caps}\\FileAssociations`, '.htm', NAMES.html),
    add(`${caps}\\FileAssociations`, '.html', NAMES.html),
    add(`${caps}\\FileAssociations`, '.xhtml', NAMES.html),
    add(`${caps}\\StartMenu`, 'StartMenuInternet', NAMES.app),
    add(`${root}\\RegisteredApplications`, NAMES.app, `${caps.replace(/^HKCU\\/, '')}`),
    ...[NAMES.url, NAMES.html].flatMap(cls => [
      add(`${root}\\Classes\\${cls}`, null, cls === NAMES.url ? `${APP_NAME} URL` : `${APP_NAME} HTML Document`),
      add(`${root}\\Classes\\${cls}\\DefaultIcon`, null, icon),
      add(`${root}\\Classes\\${cls}\\shell\\open\\command`, null, cmd),
    ]),
    add(`${root}\\Classes\\${NAMES.url}`, 'URL Protocol', ''),
  ];
  return ok.every(Boolean);
}

/** Does Windows send https links to this browser? */
export function isDefaultBrowser(): boolean {
  // Windows 11 (24H2 and later) keeps the choice in UserChoiceLatest; older builds in UserChoice
  const base = 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https';
  for (const key of [`${base}\\UserChoiceLatest\\ProgId`, `${base}\\UserChoice`]) {
    const r = reg(['query', key, '/v', 'ProgId']);
    const id = r.status === 0 ? /ProgId\s+REG_SZ\s+(\S+)/.exec(r.stdout)?.[1] : undefined;
    if (id) return id === NAMES.url;
  }
  return false;
}
/** Opens Windows' Default apps page on this browser. */
export function openDefaultAppsPage() { void shell.openExternal('ms-settings:defaultapps?registeredAppUser=' + encodeURIComponent(NAMES.app)); }
/** Every link or local file the browser was started with, in order, each once. */
export function linksFromArgs(argv: readonly string[]): string[] { return linksFromArgv(argv, pathToUrl, p => OPENABLE_FILE.test(p)); }
