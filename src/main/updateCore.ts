// SPDX-License-Identifier: Apache-2.0
// Signed releases over HTTPS: the rules. No Electron in here, so the unit tests run it in plain Node.
//
// A release host serves these files from one base address:
//   latest.signed.json        { payload: base64(manifest JSON), signatures: [{ keyid, sig }] }
//   <prefix>-<version>.zip    the package
// The manifest: { v: 1, app, platform, version, published, files: [{ kind, url, size, sha256 }], changelog }.
//
// What is trusted, and what isn't:
//  - The host and the connection are not trusted. Only an Ed25519 signature made with a release key is. It covers the exact payload bytes
//    (plus a fixed first line), and nothing in the payload is read before the signature checks out against a public key built into the app.
//  - A file is only used when its size and SHA-256 match the signed manifest.
//  - Only a version above the running one is accepted, and never one below the highest signed version seen before (the "floor"), so an old
//    manifest that is served again changes nothing.
//  - HTTPS only: the base address, every file address and every redirect. No sign-in data in addresses.
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { APP_ID, UPDATE_PLATFORM } from './buildConfig';

export const MANIFEST_NAME = 'latest.signed.json';
/** Signed in front of the payload, so a signature made for anything else can never pass as a release manifest. */
export const SIG_CONTEXT = `${APP_ID}-release-manifest-v1\n`;
export const MAX_MANIFEST_BYTES = 1024 * 1024;
export const MAX_FILE_BYTES = 1024 * 1024 * 1024;
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;

export type UpdateErrorCode = 'no-key' | 'bad-envelope' | 'bad-signature' | 'bad-manifest' | 'not-newer' | 'rollback'
  | 'not-https' | 'too-big' | 'truncated' | 'bad-hash' | 'http-status' | 'network'
  | 'paused' | 'no-space'; // not a fault of the release: the quiet moment ended (Paced), or the disk is too full (roomFor)
export class UpdateError extends Error {
  /** `temporary`: a connection problem, a timeout, a 429 or a 5xx, and nothing else (set where it happens, not guessed from
   *  `code`). It only says whether trying again later makes sense. Every failure is refused the same way. */
  constructor(public code: UpdateErrorCode, message?: string, public temporary = false) { super(message ? `${code}: ${message}` : code); this.name = 'UpdateError'; }
}
function fail(code: UpdateErrorCode, message?: string): never { throw new UpdateError(code, message); }
// Connection problems by name. Anything else (above all a refused certificate) is not temporary.
const DOWN = new Set(['ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'EHOSTDOWN', 'ENETUNREACH', 'ENETDOWN', 'EADDRNOTAVAIL']);
// Chromium's network (updateNet.ts) gives no code, only a message like this. A cut connection can also show as a wrong length.
const NET_DOWN = /^net::ERR_(?:CONNECTION_(?:RESET|CLOSED|ABORTED|REFUSED|FAILED|TIMED_OUT)|TIMED_OUT|INTERNET_DISCONNECTED|NETWORK_CHANGED|NETWORK_IO_SUSPENDED|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE|EMPTY_RESPONSE|CONTENT_LENGTH_MISMATCH|INCOMPLETE_CHUNKED_ENCODING|HTTP2_PING_FAILED)$/;
const isDown = (e: any): boolean => (e instanceof UpdateError && e.temporary) || DOWN.has(e?.code) || NET_DOWN.test(e?.message ?? '') || (Array.isArray(e?.errors) && e.errors.length > 0 && e.errors.every((x: any) => DOWN.has(x?.code))); // (several addresses were tried: all of them)
/** How long to wait after the nth temporary failure in a row: 4, 8, 16, 32 minutes, then an hour each time. */
export const retryWaitMs = (n: number) => Math.min(3600_000, 4 * 60_000 * 2 ** Math.min(Math.max(n, 1) - 1, 10));

export interface ReleaseFile { kind: 'package' | 'installer'; url: string; size: number; sha256: string }
export interface Manifest { v: 1; app: string; platform: string; version: string; published: string; files: ReleaseFile[]; changelog?: unknown }

export const isVersion = (v: unknown): v is string => typeof v === 'string' && VERSION.test(v);
/** true when version a is above version b (three numbers, compared as numbers). */
export function newer(a: string, b: string) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

// ---- keys ----
const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex'); // the fixed DER header in front of a raw 32-byte Ed25519 public key
const strictB64 = (s: unknown): Buffer | null => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  const b = Buffer.from(s, 'base64');
  return b.toString('base64') === s ? b : null;
};
/** A public key as it sits in the pinned keys file: the raw 32 bytes, base64. Returns null for anything else. */
export function publicKey(rawB64: unknown): crypto.KeyObject | null {
  const raw = strictB64(rawB64);
  if (!raw || raw.length !== 32) return null;
  try { return crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519, raw]), format: 'der', type: 'spki' }); } catch { return null; }
}
/** Short name of a public key (first 8 bytes of its SHA-256, hex): tells which pinned key signed, nothing more. */
export function keyId(rawB64: string) { return crypto.createHash('sha256').update(Buffer.from(rawB64, 'base64')).digest('hex').slice(0, 16); }
/** The usable keys out of a keys-file text ({ "keys": ["<base64>", ...] }). Anything odd in it is dropped. */
export function parseKeyFile(text: string): string[] {
  try {
    const j = JSON.parse(text.replace(/^﻿/, ''));
    return Array.isArray(j?.keys) ? j.keys.filter((k: unknown): k is string => !!publicKey(k)) : [];
  } catch { return []; }
}

// ---- manifest ----
function checkManifest(m: any): Manifest {
  if (!m || typeof m !== 'object' || Array.isArray(m)) fail('bad-manifest', 'not an object');
  if (m.v !== 1 || m.app !== APP_ID || m.platform !== UPDATE_PLATFORM) fail('bad-manifest', 'made for another app or platform');
  if (!isVersion(m.version)) fail('bad-manifest', 'version');
  if (typeof m.published !== 'string' || Number.isNaN(Date.parse(m.published))) fail('bad-manifest', 'published');
  if (!Array.isArray(m.files) || m.files.length < 1 || m.files.length > 8) fail('bad-manifest', 'files');
  for (const f of m.files) {
    if (!f || typeof f !== 'object') fail('bad-manifest', 'file entry');
    if (f.kind !== 'package' && f.kind !== 'installer') fail('bad-manifest', 'file kind');
    if (typeof f.url !== 'string' || !f.url || f.url.length > 2000) fail('bad-manifest', 'file url');
    if (!Number.isSafeInteger(f.size) || f.size < 1 || f.size > MAX_FILE_BYTES) fail('bad-manifest', 'file size');
    if (typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) fail('bad-manifest', 'file sha256');
  }
  if (m.files.filter((f: ReleaseFile) => f.kind === 'package').length !== 1) fail('bad-manifest', 'exactly one package');
  return m as Manifest;
}

/** Checks the signature on latest.signed.json against the pinned keys and only then reads the manifest inside. Throws UpdateError. */
export function verifyEnvelope(text: string | Buffer, keys: readonly string[]): Manifest {
  const pinned = keys.map(k => ({ id: publicKey(k) ? keyId(k) : '', key: publicKey(k) })).filter(k => k.key);
  if (!pinned.length) fail('no-key');
  if (Buffer.byteLength(text) > MAX_MANIFEST_BYTES) fail('too-big', 'manifest');
  let env: any;
  try { env = JSON.parse(text.toString('utf8').replace(/^﻿/, '')); } catch { fail('bad-envelope', 'not JSON'); }
  if (!env || typeof env !== 'object' || !Array.isArray(env.signatures) || env.signatures.length > 8) fail('bad-envelope');
  const payload = strictB64(env.payload);
  if (!payload || !payload.length) fail('bad-envelope', 'payload');
  const signed = Buffer.concat([Buffer.from(SIG_CONTEXT, 'utf8'), payload!]);
  let ok = false;
  for (const s of env.signatures) {
    const sig = strictB64(s?.sig);
    if (!sig || sig.length !== 64) continue;
    for (const k of pinned) {
      if (typeof s.keyid === 'string' && s.keyid !== k.id) continue;
      try { if (crypto.verify(null, signed, k.key!, sig)) ok = true; } catch { /* not this key */ }
    }
  }
  if (!ok) fail('bad-signature');
  let m: unknown;
  try { m = JSON.parse(payload!.toString('utf8')); } catch { fail('bad-manifest', 'not JSON'); }
  return checkManifest(m);
}

/** Only ever forward: above the running version, and not below the highest signed version seen before. */
export function acceptVersion(m: Manifest, current: string, floor: string | null) {
  if (!isVersion(current)) fail('not-newer', 'own version unknown');
  if (!newer(m.version, current)) fail('not-newer', `${m.version} is not above ${current}`);
  if (floor && isVersion(floor) && newer(floor, m.version)) fail('rollback', `${m.version} is below ${floor}, seen earlier`);
}

// ---- URLs ----
/** The update host setting as a base URL ending in "/", or null when it isn't a plain https:// address. */
export function normalizeHost(s: unknown): string | null {
  if (typeof s !== 'string' || !s.trim() || s.length > 500) return null;
  let u: URL;
  try { u = new URL(s.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || !u.hostname) return null;
  return u.origin + (u.pathname.endsWith('/') ? u.pathname : u.pathname + '/');
}
/** A manifest's file URL (a bare file name next to the manifest, or a full address), refused unless it ends up https without credentials. */
export function resolveUrl(base: string, url: string): string {
  let u: URL;
  try { u = new URL(url, base); } catch { return fail('bad-manifest', 'file url'); }
  if (u.protocol !== 'https:') fail('not-https', u.protocol + '//' + u.host);
  if (u.username || u.password) fail('not-https', 'credentials in URL');
  return u.href;
}

// ---- network ----
export interface NetOpts { /** tests only: trusts a local server's certificate */ agent?: https.Agent; timeoutMs?: number; /** the most time for a whole manifest */ manifestMs?: number;
  /** ask for the file from this byte on (the rest of a kept partial file) */ from?: number;
  /** Another network route, tried first (updateNet.ts: Chromium's, with the system proxy). Node's https is the fallback. */ via?: Via }

/** One GET over another network route. Resolves with the answer as it comes (a redirect is returned, never followed), body not yet read;
 *  rejects when no answer came at all. The URL and headers are exactly the ones get() checked and built. */
export type Via = (u: URL, headers: Record<string, string>, timeoutMs: number) => Promise<ViaResponse>;
export type ViaResponse = import('node:stream').Readable & { statusCode?: number; headers: import('node:http').IncomingHttpHeaders; setTimeout(ms: number, cb: () => void): unknown };

/** GET over https. Redirects (at most 3) must stay https. Resolves with the final answer, body not yet read. */
function get(url: string, opts: NetOpts, hops = 0): Promise<import('node:http').IncomingMessage> {
  return new Promise((resolve, reject) => {
    let u: URL;
    try { u = new URL(url); } catch { reject(new UpdateError('network', 'bad URL')); return; }
    if (u.protocol !== 'https:' || u.username || u.password) { reject(new UpdateError('not-https', u.protocol + '//' + u.host)); return; }
    const headers: Record<string, string> = { 'user-agent': `${APP_ID}-updater`, accept: '*/*', 'cache-control': 'no-cache' };
    if (opts.from) headers.range = `bytes=${opts.from}-`;
    const answered = (res: import('node:http').IncomingMessage | ViaResponse) => {
      const code = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
        res.destroy(); // (its body is not wanted, and might never end)
        if (hops >= 3) { reject(new UpdateError('network', 'too many redirects')); return; }
        let next: string;
        try { next = new URL(res.headers.location, u).href; } catch { reject(new UpdateError('network', 'bad redirect')); return; }
        get(next, opts, hops + 1).then(resolve, reject); // get() refuses a non-https hop
        return;
      }
      if (code !== 200 && !(opts.from && code === 206)) { res.destroy(); reject(new UpdateError('http-status', String(code), code === 429 || (code >= 500 && code < 600))); return; }
      resolve(res as import('node:http').IncomingMessage);
    };
    const node = () => {
      const req = https.get(u, { agent: opts.agent, headers, rejectUnauthorized: true }, res => { clearTimeout(late); answered(res); });
      // (req.setTimeout starts again with every byte: `late` is the most that the whole way to the answer may take)
      const late = setTimeout(() => req.destroy(new UpdateError('network', 'timed out', true)), opts.timeoutMs ?? 30_000);
      req.on('close', () => { clearTimeout(late); reject(new UpdateError('network', 'closed without an answer', true)); }); // (after an answer or an error this does nothing)
      req.setTimeout(opts.timeoutMs ?? 30_000, () => req.destroy(new UpdateError('network', 'timed out', true)));
      req.on('error', e => reject(e instanceof UpdateError ? e : new UpdateError('network', (e as Error).message, isDown(e))));
    };
    // The other route first. Its answer, a redirect too, goes through the same checks. Only when no answer came at all, Node asks once more.
    if (opts.via) opts.via(u, headers, opts.timeoutMs ?? 30_000).then(answered, node);
    else node();
  });
}

/** The whole manifest has to be in within this time, however slowly it comes. */
const MANIFEST_DEADLINE_MS = 60_000;
/** Downloads latest.signed.json from the host (size capped). Returns the manifest once its signature checks out. This says nothing about the
 *  version yet: use fetchRelease(), or call acceptVersion() on the result. */
export async function fetchManifest(base: string, keys: readonly string[], opts: NetOpts = {}): Promise<Manifest> {
  if (!keys.some(k => publicKey(k))) fail('no-key'); // no pinned key: don't even ask the host
  const host = normalizeHost(base) ?? fail('not-https', 'update host');
  const res = await get(host + MANIFEST_NAME, opts);
  if (Number(res.headers['content-length'] ?? 0) > MAX_MANIFEST_BYTES) { res.destroy(); fail('too-big', 'manifest'); }
  const body = await new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = []; let n = 0;
    const stop = (e: UpdateError) => { clearTimeout(deadline); reject(e); res.destroy(); };
    const deadline = setTimeout(() => stop(new UpdateError('network', 'the manifest took too long', true)), opts.manifestMs ?? MANIFEST_DEADLINE_MS);
    res.setTimeout(opts.timeoutMs ?? 30_000, () => stop(new UpdateError('network', 'stalled', true)));
    res.on('data', (c: Buffer) => { n += c.length; if (n > MAX_MANIFEST_BYTES) stop(new UpdateError('too-big', 'manifest')); else parts.push(c); });
    res.on('end', () => { clearTimeout(deadline); resolve(Buffer.concat(parts)); });
    for (const ev of ['aborted', 'close']) res.on(ev, () => stop(new UpdateError('truncated', 'manifest', true))); // (the connection was cut; after 'end' this does nothing)
    res.on('error', e => stop(new UpdateError('network', e.message, isDown(e))));
  });
  return verifyEnvelope(body, keys);
}

/** The next release to install: signed by one of `keys`, above `current`, and not below `floor`, the highest signed version this computer has
 *  seen. Store the version of the answer as the new floor, also when the user doesn't install it. */
export async function fetchRelease(base: string, keys: readonly string[], current: string, floor: string | null, opts: NetOpts = {}): Promise<Manifest> {
  const m = await fetchManifest(base, keys, opts);
  acceptVersion(m, current, floor);
  return m;
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', c => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

/** Stops a write stream and waits until its file is closed (5 s at most, so a stuck disk can't hold up the error). */
function closed(out: fs.WriteStream): Promise<void> {
  return new Promise(resolve => {
    if (out.closed) { resolve(); return; }
    const t = setTimeout(resolve, 5000);
    out.once('close', () => { clearTimeout(t); resolve(); });
    out.destroy();
  });
}

/** A download that gives way: `go` is asked once a second, and the first no ends it ('paused'); `rate` is the most bytes per second (0 = no limit). */
export interface Paced { go: () => boolean; rate: () => number }
/** A single write that takes this long means the disk is busy with something else: a paced download pauses. */
const SLOW_WRITE_MS = 1500;

/** Throws 'no-space' unless the rest of the package fits, with room left to unpack and install it (about three times its size) and 512 MB to spare.
 *  `free` is a parameter for the tests. A disk that doesn't say counts as fine: the download itself still fails safely. */
export async function roomFor(dest: string, size: number, free: (dir: string) => Promise<number> = async d => { const s = await fs.promises.statfs(d); return s.bavail * s.bsize; }): Promise<void> {
  const dir = path.dirname(dest);
  fs.mkdirSync(dir, { recursive: true });
  let have = 0; try { have = fs.statSync(dest + '.part').size; } catch { /* nothing yet */ }
  const need = Math.max(0, size - have) + 3 * size + 512 * 1024 * 1024;
  const n = await free(dir).catch(() => Infinity);
  if (n < need) fail('no-space', `${Math.round(n / 1048576)} MB free, ${Math.round(need / 1048576)} MB needed`);
}

/** Downloads one manifest file to `dest`. It lands as dest + '.part' and is only renamed to dest when its length and
 *  SHA-256 are exactly what the signed manifest says; in every other case the partial file is deleted and this throws.
 *  With `paced` the partial file stays after a pause or a lost connection, and the next call asks only for the rest. The hash covers the
 *  whole file, kept part included, so a partial file of another build never passes: it is dropped and fetched again from the start. A file that waits
 *  on disk before it is installed has to be checked again then (sha256File).
 *  `onBytes` is told how far the download is. It decides nothing. */
export async function downloadFile(base: string, f: ReleaseFile, dest: string, opts: NetOpts & { paced?: Paced; onBytes?: (received: number, total: number) => void } = {}): Promise<void> {
  const host = normalizeHost(base) ?? fail('not-https', 'update host');
  const url = resolveUrl(host, f.url);
  if (!Number.isSafeInteger(f.size) || f.size < 1 || f.size > MAX_FILE_BYTES) fail('too-big', 'declared size');
  const part = dest + '.part';
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const paced = opts.paced;
  const again = () => { fs.rmSync(part, { force: true }); return downloadFile(base, f, dest, opts); }; // (from the start; without a partial file this can't come back here)
  let start = 0, hash = crypto.createHash('sha256');
  if (paced) {
    try { start = fs.statSync(part).size; } catch { /* nothing kept */ }
    if (start > f.size) return again();
    if (start) await new Promise<void>((resolve, reject) => { fs.createReadStream(part).on('data', c => hash.update(c)).on('end', () => resolve()).on('error', reject); });
    if (start === f.size) { if (hash.digest('hex') !== f.sha256) return again(); fs.rmSync(dest, { force: true }); fs.renameSync(part, dest); return; }
    if (!paced.go()) fail('paused');
  }
  let res: import('node:http').IncomingMessage;
  try { res = await get(url, { ...opts, from: start || undefined }); }
  catch (e) { if (start && e instanceof UpdateError && e.code === 'http-status' && e.message.endsWith(' 416')) return again(); throw e; }
  if (start && res.statusCode === 206 && res.headers['content-range'] !== `bytes ${start}-${f.size - 1}/${f.size}`) { res.destroy(); return again(); }
  if (start && res.statusCode === 200) { start = 0; hash = crypto.createHash('sha256'); } // (a server that only sends whole files)
  let file: fs.WriteStream | undefined, look: NodeJS.Timeout | undefined, resumed: NodeJS.Timeout | undefined;
  try {
    const declared = res.headers['content-length'], rest = f.size - start;
    if (declared !== undefined && Number(declared) !== rest) fail(Number(declared) > rest ? 'too-big' : 'truncated', `server says ${declared} bytes, manifest says ${rest}`);
    const out = file = fs.createWriteStream(part, { flags: start ? 'a' : 'w' });
    const told = (n: number) => { try { opts.onBytes?.(n, f.size); } catch { /* only a progress bar */ } };
    told(start);
    await new Promise<void>((resolve, reject) => {
      let n = start, done = false, full = false, ahead = 0;
      const stop = (e: Error) => { if (done) return; done = true; res.destroy(); out.destroy(); reject(e); };
      const flow = () => { if (!full && !resumed) res.resume(); };
      if (paced) look = setInterval(() => { if (!paced.go()) stop(new UpdateError('paused')); }, 1000);
      res.setTimeout(opts.timeoutMs ?? 30_000, () => stop(new UpdateError('network', 'stalled', true)));
      res.on('data', (c: Buffer) => {
        n += c.length;
        if (n > f.size) { stop(new UpdateError('too-big', `more than the ${f.size} bytes in the manifest`)); return; }
        hash.update(c);
        told(n);
        const rate = paced?.rate() ?? 0, at = Date.now();
        if (!out.write(c, rate ? () => { if (Date.now() - at > SLOW_WRITE_MS) stop(new UpdateError('paused', 'the disk is busy')); } : undefined)) { full = true; res.pause(); out.once('drain', () => { full = false; flow(); }); }
        if (!rate) { ahead = 0; return; }
        ahead = Math.max(at, ahead) + c.length / rate * 1000; // (when this much would have arrived at that speed)
        if (ahead - at > 20 && !resumed) { res.pause(); resumed = setTimeout(() => { resumed = undefined; flow(); }, Math.min(1000, ahead - at)); }
      });
      res.on('aborted', () => stop(new UpdateError('truncated', `connection closed at ${n} of ${f.size} bytes`, true))); // (the connection was cut: not a file of the wrong size, see 'end' below)
      res.on('close', () => stop(new UpdateError('truncated', `connection closed at ${n} of ${f.size} bytes`, true))); // (a stream that only closes; after 'end' this does nothing)
      res.on('error', e => stop(new UpdateError('network', e.message, isDown(e))));
      out.on('error', e => stop(new UpdateError('network', 'disk: ' + e.message)));
      res.on('end', () => {
        if (done) return;
        if (n !== f.size) { stop(new UpdateError('truncated', `${n} of ${f.size} bytes`)); return; }
        done = true;
        out.end((e?: Error | null) => { if (e) reject(new UpdateError('network', 'disk: ' + e.message)); else resolve(); }); // (the last bytes can still fail on a full disk)
      });
    });
    if (hash.digest('hex') !== f.sha256) { if (start) { await closed(file); return await again(); } fail('bad-hash', path.basename(dest)); }
    fs.rmSync(dest, { force: true });
    fs.renameSync(part, dest);
  } catch (e) {
    res.destroy();
    if (file) await closed(file); // a file that is still being opened would otherwise appear after it was removed
    if (!(paced && e instanceof UpdateError && (e.code === 'paused' || e.temporary))) try { fs.rmSync(part, { force: true }); } catch { /* still open: the next attempt overwrites it */ }
    throw e;
  } finally { clearInterval(look); clearTimeout(resumed); }
}
