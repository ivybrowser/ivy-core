// SPDX-License-Identifier: Apache-2.0
// The updater's route through Chromium's network, so an update check follows the system's proxy settings the way pages do. Only the route
// changes: updateCore.ts builds the request and checks every answer, and the signature, version, size and SHA-256 checks come after it.
//
// It uses a session of its own, in memory only: no cookies, no cache, no sign-in. Redirects are not followed here. They go back to
// updateCore.ts, which decides.
import { app, net, session, type Session } from 'electron';
import { Readable } from 'node:stream';
import { APP_ID } from './buildConfig';
import type { Via, ViaResponse } from './updateCore';

let ses: Session | null = null;
const updateSession = (): Session => {
  if (!ses) { ses = session.fromPartition('update-net', { cache: false }); ses.setUserAgent(`${APP_ID}-updater`, 'en'); }
  return ses;
};

/** The updater's Chromium route (updateCore.ts NetOpts.via). Null before the app is ready: the request then goes through Node. */
export const updateVia = (): Via | undefined => (app.isReady() ? viaChromium : undefined);

const viaChromium: Via = (u, headers, timeoutMs) => new Promise<ViaResponse>((resolve, reject) => {
  let settled = false;
  const req = net.request({ url: u.href, method: 'GET', session: updateSession(), credentials: 'omit', useSessionCookies: false, redirect: 'manual', cache: 'no-store' });
  let over = false; // (Electron's abort() destroys the response, which ends the request again: once is enough)
  const abort = () => { if (over) return; over = true; try { req.abort(); } catch { /* over */ } };
  const timer = setTimeout(() => { if (!settled) { settled = true; abort(); reject(new Error('timed out')); } }, timeoutMs);
  const done = (r: ViaResponse | null, e?: Error) => {
    if (settled) { abort(); return; }
    settled = true; clearTimeout(timer);
    if (r) resolve(r); else reject(e ?? new Error('no answer'));
  };
  for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
  req.setHeader('accept-encoding', 'identity'); // the bytes as they are on the host: the size checks count those
  req.on('login', (_info, cb) => cb()); // a proxy or server asking for a password: none, no prompt; the request fails quietly
  req.on('redirect', (statusCode, _method, redirectUrl) => {
    // Not followed: handed back as an answer with its Location, for updateCore.get()'s own redirect rules.
    done(Object.assign(Readable.from([]), { statusCode, headers: { location: redirectUrl }, setTimeout: () => undefined }) as unknown as ViaResponse);
    abort();
  });
  req.on('response', res => {
    const body = res as unknown as Readable & { statusCode: number; headers: Record<string, string | string[]> };
    // destroy() also ends the request itself (a refused or paused download must not keep loading in the background)
    const destroy = body.destroy.bind(body);
    body.destroy = ((e?: Error) => { const r = destroy(e); abort(); return r; }) as typeof body.destroy;
    // like Node's response.setTimeout: `cb` once nothing has come in for `ms`
    let idle: NodeJS.Timeout | undefined;
    const setIdle = (ms: number, cb: () => void) => {
      const arm = () => { clearTimeout(idle); idle = setTimeout(cb, ms); };
      arm(); body.on('data', arm);
      for (const ev of ['end', 'close', 'error', 'aborted']) body.once(ev, () => clearTimeout(idle));
      return body;
    };
    done(Object.assign(body, { setTimeout: setIdle }) as unknown as ViaResponse);
  });
  req.on('error', e => done(null, e));
  req.on('abort', () => done(null, new Error('aborted')));
  req.end();
});
