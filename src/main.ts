// SPDX-License-Identifier: Apache-2.0
// The entry of the demo browser: one window with tabs, built on the modules in src/main. It shows how they fit together, and it is no finished browser.
// launch.ts comes first on purpose: it cleans the command line before any other module looks at it.
import { ARGS, PROFILE } from './main/launch';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, session, shell, WebContentsView, type Session, type WebContents } from 'electron';
import path from 'node:path';
import { APP_NAME } from './main/buildConfig';
import { installCrashGuard, logError } from './main/crashlog';
import { linksFromArgs } from './main/defaultBrowser';
import { installPermissions, mayOpenTab, watchInput, type PermissionUi } from './main/permissions';
import { pref, setPref } from './main/prefs';
import { installShellGuard } from './main/shellGuard';
import { followSpellcheckLanguages } from './main/spellcheck';
import { resolveInput } from './main/url';
import { permPhrase } from './shared/permissions';
import { LinkInbox } from './shared/outsideLink';
import type { DemoState, DemoTab } from './demo/types';

app.setName(APP_NAME);
if (!PROFILE) app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));
installCrashGuard();
installShellGuard(shell, (kind, code) => logError(kind, new Error(code)));

/** The height of the demo page's toolbar and tab strip. The web pages sit below it. */
const BAR_HEIGHT = 84;
/** Web pages have a session of their own, apart from the one the demo page itself runs in. */
const WEB_PARTITION = 'persist:web';

interface Tab { id: number; view: WebContentsView }
const tabs: Tab[] = [];
let active: Tab | null = null;
let nextId = 1;
let win: BrowserWindow | null = null;

// ---- what the demo page shows ----
const describe = (t: Tab): DemoTab => {
  const wc = t.view.webContents, url = wc.getURL();
  return { id: t.id, title: wc.getTitle() || (url === 'about:blank' ? '' : url) || 'New tab', active: t === active };
};
function publish() {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  const wc = active?.view.webContents;
  const state: DemoState = {
    tabs: tabs.map(describe), url: wc?.getURL() ?? '', title: wc?.getTitle() ?? '', loading: !!wc?.isLoading(), dark: nativeTheme.shouldUseDarkColors,
    canGoBack: !!wc?.navigationHistory.canGoBack(), canGoForward: !!wc?.navigationHistory.canGoForward(),
  };
  win.webContents.send('demo:state', state);
}

// ---- tabs ----
function layout() {
  if (!win || win.isDestroyed()) return;
  const [width, height] = win.getContentSize();
  active?.view.setBounds({ x: 0, y: BAR_HEIGHT, width, height: Math.max(0, height - BAR_HEIGHT) });
}
function select(t: Tab) {
  active = t;
  layout();
  for (const o of tabs) o.view.setVisible(o === t);
  publish();
}
function openTab(url: string) {
  if (!win) return;
  const view = new WebContentsView({ webPreferences: { partition: WEB_PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false } });
  const tab: Tab = { id: nextId++, view }, wc = view.webContents;
  tabs.push(tab);
  win.contentView.addChildView(view);
  watchInput(wc);
  wc.on('page-title-updated', publish);
  wc.on('did-navigate', publish);
  wc.on('did-navigate-in-page', publish);
  wc.on('did-start-loading', publish);
  wc.on('did-stop-loading', publish);
  wc.setWindowOpenHandler(({ url: next }) => { if (/^https?:/i.test(next) && mayOpenTab(wc)) setImmediate(() => openTab(next)); return { action: 'deny' }; });
  wc.on('destroyed', () => forget(tab.id)); // (a page can close itself)
  select(tab);
  load(wc, url);
}
/** Loads an address. Chromium reports a failed or stopped load on the page, so there is nothing to do here. */
function load(wc: WebContents, url: string) { wc.loadURL(url).catch(() => { /* see above */ }); }
function closeTab(id: number) {
  const wc = tabs.find(t => t.id === id)?.view.webContents;
  forget(id);
  wc?.close();
}
/** Takes a tab out of the window. */
function forget(id: number) {
  const i = tabs.findIndex(t => t.id === id);
  if (i < 0 || !win) return;
  const [t] = tabs.splice(i, 1);
  win.contentView.removeChildView(t.view);
  if (!tabs.length) openTab('about:blank'); // the window always shows a tab
  else if (t === active) select(tabs[Math.min(i, tabs.length - 1)]);
  else publish();
}

// ---- questions to the user ----
const permissionUi: PermissionUi = {
  async ask(_wc, origin, kinds) {
    if (!win) return 'deny';
    const answers = ['allow', 'once', 'block', 'deny'] as const;
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', title: APP_NAME, message: `${origin} wants to ${permPhrase(kinds)}`,
      buttons: ['Allow', 'Allow this time', 'Block', 'Not now'], defaultId: 3, cancelId: 3, noLink: true,
    });
    return answers[response] ?? 'deny';
  },
  async external(_wc, origin, url, appName) {
    if (!win) return false;
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', title: APP_NAME, message: `Something on ${origin} wants to open ${appName}`, detail: url.length > 300 ? `${url.slice(0, 300)}... (${url.length} characters)` : url,
      buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    });
    return response === 0;
  },
};
/** The session of the demo page needs no permission at all. */
function refuseAll(ses: Session) {
  ses.setPermissionCheckHandler(() => false);
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
}

// ---- the window ----
/** Only the demo page may drive the browser. Web pages have no preload script, and a message from anywhere else is ignored. */
function wireIpc() {
  const on = (channel: string, fn: (arg: unknown) => void) => ipcMain.on(channel, (e, arg) => { if (win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame) fn(arg); });
  const page = () => active?.view.webContents;
  on('demo:ready', publish);
  on('demo:navigate', text => { const wc = page(); if (typeof text === 'string' && wc) load(wc, resolveInput(text)); });
  on('demo:back', () => page()?.navigationHistory.goBack());
  on('demo:forward', () => page()?.navigationHistory.goForward());
  on('demo:reload', () => page()?.reload());
  on('demo:new-tab', () => openTab('about:blank'));
  on('demo:close-tab', id => { if (typeof id === 'number') closeTab(id); });
  on('demo:select-tab', id => { const t = tabs.find(x => x.id === id); if (t) select(t); });
}
async function openWindow() {
  const size = pref<{ width?: unknown; height?: unknown }>('window', {});
  const side = (v: unknown, fallback: number) => typeof v === 'number' && v >= 400 && v <= 10_000 ? Math.round(v) : fallback;
  const w = win = new BrowserWindow({
    width: side(size?.width, 1100), height: side(size?.height, 760), title: APP_NAME, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  w.on('resize', layout);
  w.on('close', () => { const { width, height } = w.getNormalBounds(); setPref('window', { width, height }); });
  w.on('closed', () => { win = null; active = null; for (const t of tabs.splice(0)) t.view.webContents?.close(); });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', e => e.preventDefault()); // the demo page stays where it is
  await w.loadFile(path.join(__dirname, 'demo', 'index.html'));
}

// Links that arrive before the window is ready wait here.
const inbox = new LinkInbox();
let ready = false;
function openInbox() { if (ready && win) for (const link of inbox.take()) openTab(link); }
app.on('open-url', (e, url) => { e.preventDefault(); inbox.push(url); openInbox(); }); // (macOS)

// A second start hands its links to the first one and ends.
if (!app.requestSingleInstanceLock({ args: [...ARGS] })) app.quit();
else {
  app.on('second-instance', (_e, _argv, _dir, data) => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
    const args = (data as { args?: unknown } | null)?.args;
    if (!Array.isArray(args)) return;
    for (const link of linksFromArgs(args.filter(a => typeof a === 'string'))) if (!inbox.push(link) && ready && win) openTab(link); // (the inbox takes web links only, a file opens at once)
    openInbox();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    const web = session.fromPartition(WEB_PARTITION);
    installPermissions(web, permissionUi);
    followSpellcheckLanguages(web);
    refuseAll(session.defaultSession);
    nativeTheme.on('updated', publish);
    wireIpc();
    await openWindow();
    const links = linksFromArgs(ARGS);
    ready = true;
    for (const link of links) openTab(link);
    openInbox();
    if (!tabs.length) openTab('about:blank');
  }).catch(e => { logError('startup', e); app.exit(1); });
}
