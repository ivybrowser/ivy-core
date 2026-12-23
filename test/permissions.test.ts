// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { opened } from './electron-stub';
import { cleanDecisions, decisionFor, installPermissions, mayOpenTab, setSitePermission, watchInput, type PermAnswer } from '../src/main/permissions';
import type { PermKind } from '../src/shared/permissions';

const SITE = 'https://site.example', OTHER = 'https://other.example';
type Handler = (...a: any[]) => any;
let check: Handler, request: Handler, asked: PermKind[][] = [], answer: PermAnswer = 'deny', external = true, namedSites: string[] = [];
installPermissions({
  setPermissionCheckHandler: (h: Handler) => { check = h; }, setPermissionRequestHandler: (h: Handler) => { request = h; },
  setDevicePermissionHandler() { /* not used here */ }, setDisplayMediaRequestHandler() { /* not used here */ },
} as any, { ask: async (_wc, _origin, kinds) => { asked.push(kinds); return answer; }, external: async (_wc, origin) => { namedSites.push(origin); const yes = external; await new Promise(r => setTimeout(r, 2)); return yes; } });

/** A page, and a click on it unless `quiet`. */
function page(origin = SITE, quiet = false) {
  let onInput: Handler = () => {};
  const wc: any = { mainFrame: { origin }, isDestroyed: () => false, on: (_e: string, h: Handler) => { onInput = h; } };
  watchInput(wc);
  if (!quiet) onInput({}, { type: 'mouseDown' });
  return wc;
}
const ask = (wc: any, permission: string, details: object = {}) => new Promise<boolean>(done => request(wc, permission, done, { requestingUrl: SITE + '/', ...details }));
beforeEach(() => { asked = []; answer = 'deny'; external = true; namedSites = []; opened.length = 0; for (const o of [SITE, OTHER]) for (const k of ['camera', 'microphone', 'location', 'fonts', 'notifications'] as PermKind[]) setSitePermission(o, k, 'ask'); });

test('what nobody knows is refused without a question', async () => {
  for (const p of ['hid', 'serial', 'usb', 'unknown', 'something-new', 'constructor', '__proto__', 'storage-access']) {
    assert.equal(await ask(page(), p), false, p);
    assert.equal(check(null, p, SITE, {}), false, p);
  }
  assert.equal(asked.length, 0);
});
test('a page that nobody touched gets a no, and no question', async () => {
  answer = 'allow';
  assert.equal(await ask(page(SITE, true), 'geolocation'), false);
  assert.equal(asked.length, 0);
});
test('allow is remembered for that site only', async () => {
  answer = 'allow';
  assert.equal(await ask(page(), 'media', { mediaTypes: ['video', 'audio'] }), true);
  assert.deepEqual(asked, [['camera', 'microphone']]);
  assert.equal(await ask(page(SITE, true), 'media', { mediaTypes: ['video'] }), true);
  assert.equal(asked.length, 1);
  assert.equal(check(null, 'media', SITE, { mediaType: 'video' }), true);
  assert.equal(check(null, 'media', OTHER, { mediaType: 'video' }), false);
});
test('once is not remembered, block is', async () => {
  answer = 'once';
  assert.equal(await ask(page(), 'geolocation'), true);
  assert.equal(decisionFor(SITE, 'location'), 'ask');
  answer = 'block';
  assert.equal(await ask(page(), 'geolocation'), false);
  answer = 'allow';
  assert.equal(await ask(page(), 'geolocation'), false);
  assert.equal(asked.length, 2);
});
test('an answer does not count for the page that came after it', async () => {
  answer = 'allow';
  const wc = page(), result = ask(wc, 'geolocation');
  wc.mainFrame.origin = OTHER;
  assert.equal(await result, false);
  assert.equal(decisionFor(SITE, 'location'), 'ask');
});
test('a frame of another site never reaches this computer', async () => {
  setSitePermission(SITE, 'fonts', 'allow');
  assert.equal(await ask(page(), 'local-fonts', { requestingUrl: OTHER + '/' }), false);
  assert.equal(check(null, 'local-fonts', OTHER, { embeddingOrigin: SITE }), false);
  assert.equal(check(null, 'local-fonts', SITE, {}), true);
});
test('a frame of another site can not use the notifications of the page', async () => {
  setSitePermission(SITE, 'notifications', 'allow');
  assert.equal(await ask(page(), 'notifications', { requestingUrl: OTHER + '/' }), false);
  assert.equal(check(null, 'notifications', OTHER, { embeddingOrigin: SITE }), false);
  for (const from of ['data:text/html,x', 'about:srcdoc', '']) assert.equal(await ask(page(), 'notifications', { requestingUrl: from }), false, from);
  assert.equal(check(null, 'notifications', 'null', { embeddingOrigin: SITE }), false);
  assert.equal(await ask(page(), 'notifications'), true);
});
test('a site inside a page that is no web page gets nothing', async () => {
  for (const k of ['camera', 'notifications', 'fonts'] as PermKind[]) setSitePermission(SITE, k, 'allow');
  for (const embeddingOrigin of ['file:///', 'chrome-extension://abc/', 'null']) for (const p of ['media', 'notifications', 'local-fonts']) assert.equal(check(null, p, SITE, { embeddingOrigin, mediaType: 'video' }), false, p + ' in ' + embeddingOrigin);
  for (const o of ['file://', 'chrome-extension://abc']) for (const p of ['media', 'notifications', 'local-fonts', 'openExternal']) assert.equal(await ask(page(o), p, { mediaTypes: ['video'], externalURL: 'mailto:you@example.com' }), false, p + ' in ' + o);
  assert.equal(asked.length, 0); assert.equal(opened.length, 0);
});
test('one click opens one tab', () => {
  const wc = page();
  assert.equal(mayOpenTab(wc), true);
  assert.equal(mayOpenTab(wc), false);
  assert.equal(mayOpenTab(page(SITE, true)), false);
});
test('a page without a site gets nothing', async () => {
  answer = 'allow';
  for (const o of ['null', 'file://', '']) assert.equal(await ask(page(o), 'geolocation'), false, o);
});
test('a link to another app is asked about, and only opened after a yes', async () => {
  const settle = () => new Promise(r => setTimeout(r, 5));
  assert.equal(await ask(page(), 'openExternal', { externalURL: 'mailto:you@example.com' }), false); // (Electron itself never opens it)
  await settle(); assert.deepEqual(opened, ['mailto:you@example.com']);
  external = false; await ask(page(), 'openExternal', { externalURL: 'mailto:you@example.com' });
  external = true; await ask(page(SITE, true), 'openExternal', { externalURL: 'mailto:you@example.com' });
  await ask(page(), 'openExternal', { externalURL: 'search-ms:query=x' });
  await settle(); assert.equal(opened.length, 1);
});
test('the question about another app names the site that asks, also when that is a frame', async () => {
  const settle = () => new Promise(r => setTimeout(r, 5)), externalURL = 'mailto:you@example.com';
  await ask(page(), 'openExternal', { externalURL });
  await ask(page(), 'openExternal', { externalURL, requestingUrl: OTHER + '/frame', isMainFrame: false });
  await settle(); assert.deepEqual(namedSites, [SITE, OTHER]);
  for (const requestingUrl of ['about:srcdoc', 'data:text/html,x', '', undefined]) await ask(page(), 'openExternal', { externalURL, requestingUrl, isMainFrame: false });
  await settle(); assert.equal(namedSites.length, 2); assert.equal(opened.length, 2);
});
test('a page asks to open one app at a time, and nothing opens once it is gone', async () => {
  const settle = () => new Promise(r => setTimeout(r, 5)), externalURL = 'mailto:you@example.com', wc = page();
  for (let i = 0; i < 5; i++) await ask(wc, 'openExternal', { externalURL });
  assert.equal(namedSites.length, 1); // (the answer comes a moment later)
  await settle(); await ask(wc, 'openExternal', { externalURL }); assert.equal(namedSites.length, 2);
  await settle(); assert.equal(opened.length, 2);
  await ask(wc, 'openExternal', { externalURL }); wc.isDestroyed = () => true;
  await settle(); assert.equal(namedSites.length, 3); assert.equal(opened.length, 2);
});
test('stored answers are checked when they are read', () => {
  assert.deepEqual(cleanDecisions({ [SITE]: { camera: 'allow', nonsense: 'allow', location: 'yes' }, 'https://x.example/path': { camera: 'allow' }, 'file://': { camera: 'allow' }, y: 3 }), { [SITE]: { camera: 'allow' } });
  assert.deepEqual(cleanDecisions('text'), {});
});
