// SPDX-License-Identifier: Apache-2.0
// Site permissions. Electron grants every request unless the app says otherwise, so every session needs installPermissions().
//
//  - Asked, and remembered per site: camera, microphone, location, notifications, MIDI, clipboard reading, screen sharing, window
//    management, idle detection, local fonts, the local network, and apps on this computer. The question only shows right after the user did
//    something on that page. A site that asks as it opens gets a no, and can ask again from a button.
//  - Always granted: a short list that pages need to work and that gives nothing away (full screen, for example).
//  - A link to another app (mailto: and so on) is asked about each time.
//  - Everything else is refused, also a permission this code doesn't know.
import { app, shell, webContents as allWebContents, type Session, type WebContents } from 'electron';
import { pref, setPref } from './prefs';
import { isPermKind, type PermKind, type PermValue } from '../shared/permissions';

/** The answer to a question: allow and block are remembered, once and deny are not. */
export type PermAnswer = 'allow' | 'block' | 'once' | 'deny';
export interface PermissionUi {
  /** Asks the user. */
  ask(wc: WebContents, origin: string, kinds: PermKind[]): Promise<PermAnswer>;
  /** Asks whether `appName` may open `url`. `origin` is the site that asks, which can be a frame inside the page.
   *  A frame that is gone by then counts as the page it was in, so word it as "something on <origin>". */
  external?(wc: WebContents, origin: string, url: string, appName: string): Promise<boolean>;
  /** Lets the user pick a screen or window to share, null when cancelled. Without it nothing can be shared. */
  screen?(wc: WebContents, origin: string): Promise<{ id: string; name: string } | null>;
}

const ALWAYS = new Set(['fullscreen', 'automatic-fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'screen-wake-lock']);
/** These reach into this computer or its network. */
const LOCAL: Record<string, PermKind> = { 'local-fonts': 'fonts', 'local-network': 'network', 'local-network-access': 'network', 'loopback-network': 'loopback' };
const SIMPLE: Record<string, PermKind> = { ...LOCAL, geolocation: 'location', 'geolocation-approximate': 'location', notifications: 'notifications', midi: 'midi', midiSysex: 'midi',
  'clipboard-read': 'clipboard', 'deprecated-sync-clipboard-read': 'clipboard', 'window-management': 'windows', 'idle-detection': 'idle' };

/** Only for the site in the address bar, never for a frame of another site inside it. (For the others the page itself has to pass them on to a frame.) */
const ownOnly = (permission: string) => permission === 'notifications' || Object.hasOwn(LOCAL, permission);

/** Which kinds an Electron permission stands for, or null when it is not one that is asked about. */
export function kindsOf(permission: string, media?: readonly string[]): PermKind[] | null {
  if (permission === 'media') {
    const kinds: PermKind[] = [];
    if (!media?.length || media.includes('video')) kinds.push('camera');
    if (!media?.length || media.includes('audio')) kinds.push('microphone');
    return kinds;
  }
  return Object.hasOwn(SIMPLE, permission) ? [SIMPLE[permission]] : null;
}

/** The site an answer is remembered for (https://host:port), '' for anything but a web page. */
export function originOf(url: string): string {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; }
}

/** The site a page belongs to, from the document that is loaded. */
function pageOrigin(wc: WebContents | null | undefined): string {
  try { return wc && !wc.isDestroyed() ? originOf(wc.mainFrame.origin) : ''; } catch { return ''; }
}

// ---- remembered answers ----
type Decisions = Record<string, Partial<Record<PermKind, PermValue>>>;
/** The stored answers, with anything odd in them dropped. */
export function cleanDecisions(raw: unknown): Decisions {
  const out: Decisions = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [origin, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || originOf(origin) !== origin) continue;
    const entry: Partial<Record<PermKind, PermValue>> = {};
    for (const [k, val] of Object.entries(v)) if (isPermKind(k) && (val === 'allow' || val === 'block')) entry[k] = val;
    if (Object.keys(entry).length) out[origin] = entry;
  }
  return out;
}
let cache: Decisions | null = null;
const decisions = () => cache ??= cleanDecisions(pref('sitePermissions', {}));
/** What was answered for a site: 'ask' when nothing was. */
export const decisionFor = (origin: string, kind: PermKind): PermValue | 'ask' => (Object.hasOwn(decisions(), origin) ? decisions()[origin][kind] : undefined) ?? 'ask';
/** Remembers an answer, or forgets it ('ask'). */
export function setSitePermission(origin: string, kind: PermKind, value: PermValue | 'ask') {
  if (originOf(origin) !== origin || !origin) return;
  const all = decisions(), entry = { ...(Object.hasOwn(all, origin) ? all[origin] : {}) };
  if (value === 'ask') delete entry[kind]; else entry[kind] = value;
  if (Object.keys(entry).length) all[origin] = entry; else delete all[origin];
  setPref('sitePermissions', all);
}

// ---- did the user just act on the page? ----
/** How recent a click or key press must be for a question. */
export const GESTURE_MS = 5000;
const lastInput = new WeakMap<WebContents, number>();
/** Records clicks, taps and key presses on a page. Call it once for every page. */
export function watchInput(wc: WebContents) {
  wc.on('input-event', (_e, input) => { if (/^(?:mouseDown|keyDown|rawKeyDown|touchStart|gestureTap)$/.test(input.type)) lastInput.set(wc, Date.now()); });
}
const actedRecently = (wc: WebContents) => Date.now() - (lastInput.get(wc) ?? 0) < GESTURE_MS;
const popupFor = new WeakMap<WebContents, number>();
/** May this page open a new tab now? One for each click or key press. */
export function mayOpenTab(wc: WebContents): boolean {
  const at = lastInput.get(wc);
  if (!actedRecently(wc) || popupFor.get(wc) === at) return false;
  popupFor.set(wc, at!);
  return true;
}

/** Schemes that are never handed to another app. */
const NEVER_EXTERNAL = new Set(['http', 'https', 'file', 'javascript', 'data', 'blob', 'about', 'chrome', 'devtools', 'view-source', 'chrome-extension', 'filesystem', 'jar', 'ms-msdt', 'msdt', 'search-ms', 'search', 'ms-officecmd', 'ms-appinstaller', 'ms-cxh', 'ms-cxh-full', 'hcp', 'ldap', 'shell', 'vbscript']);

/** Puts the rules on a session. */
export function installPermissions(ses: Session, ui: PermissionUi) {
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    if (ALWAYS.has(permission)) return true;
    const own = originOf(requestingOrigin || details.requestingUrl || ''), top = details.embeddingOrigin ? originOf(details.embeddingOrigin) : own; // (a site inside a page that is no web page gets nothing)
    if (!top || (ownOnly(permission) && own !== top)) return false;
    const kinds = kindsOf(permission, details.mediaType === 'video' || details.mediaType === 'audio' ? [details.mediaType] : undefined);
    return !!kinds?.length && kinds.every(k => decisionFor(top, k) === 'allow');
  });

  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const d = details as { requestingUrl?: string; mediaTypes?: string[]; externalURL?: string };
    const origin = pageOrigin(wc);
    if (permission === 'openExternal') { callback(false); void openExternal(wc, origin, originOf(d.requestingUrl ?? ''), d.externalURL ?? ''); return; }
    if (ALWAYS.has(permission)) return callback(true);
    if (!origin || (ownOnly(permission) && originOf(d.requestingUrl ?? '') !== origin)) return callback(false);
    if (permission === 'display-capture') return callback(!!ui.screen && decisionFor(origin, 'screen') !== 'block'); // (the picker below is the question)
    const kinds = kindsOf(permission, d.mediaTypes);
    if (!kinds?.length) return callback(false);
    const known = kinds.map(k => decisionFor(origin, k));
    if (known.includes('block')) return callback(false);
    if (known.every(v => v === 'allow')) return callback(true);
    if (!actedRecently(wc)) return callback(false);
    const open = kinds.filter((_k, i) => known[i] === 'ask');
    ui.ask(wc, origin, open).then(answer => {
      if (pageOrigin(wc) !== origin) return callback(false); // the page went elsewhere meanwhile
      if (answer === 'allow' || answer === 'block') for (const k of open) setSitePermission(origin, k, answer);
      callback(answer === 'allow' || answer === 'once');
    }, () => callback(false));
  });

  ses.setDevicePermissionHandler(() => false);

  ses.setDisplayMediaRequestHandler((request, callback) => {
    const deny = () => { try { callback(null as never); } catch { /* the page still gets its error */ } };
    let wc: WebContents | null = null;
    try { wc = request.frame ? allWebContents.fromFrame(request.frame) ?? null : null; } catch { /* the frame is gone */ }
    const origin = pageOrigin(wc);
    if (!wc || !origin || !ui.screen || decisionFor(origin, 'screen') === 'block') return deny();
    ui.screen(wc, origin).then(src => { if (src) callback({ video: { id: src.id, name: src.name } }); else deny(); }, deny);
  }, { useSystemPicker: false });

  const asking = new WeakSet<WebContents>(); // (one question for a page at a time)
  /** The app opens the link itself, after the question. Electron never does. `asker` is the site of the page or frame that asks: the question names
   *  that one, and a frame without a site (a data: address, for example) gets nothing. */
  async function openExternal(wc: WebContents | null, origin: string, asker: string, url: string) {
    let scheme = '';
    try { scheme = new URL(url).protocol.slice(0, -1).toLowerCase(); } catch { return; }
    if (!wc || !origin || !asker || !ui.external || !scheme || NEVER_EXTERNAL.has(scheme) || !actedRecently(wc) || asking.has(wc)) return;
    const handler = app.getApplicationNameForProtocol(url);
    if (!handler) return; // nothing on this computer opens it
    asking.add(wc);
    try { if (await ui.external(wc, asker, url, handler) && pageOrigin(wc) === origin) await shell.openExternal(url); } catch { /* the page or the handler is gone */ } finally { asking.delete(wc); }
  }
}
