// SPDX-License-Identifier: Apache-2.0
// The release rules, with keys made here for each run.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { APP_ID, UPDATE_PLATFORM } from '../src/main/buildConfig';
import { acceptVersion, downloadFile, fetchManifest, fetchRelease, keyId, newer, normalizeHost, resolveUrl, SIG_CONTEXT, verifyEnvelope, type Manifest, type Via, type ViaResponse } from '../src/main/updateCore';

function pair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { pub: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'), privateKey };
}
const key = pair(), stranger = pair();
const manifest = (over: object = {}) => ({ v: 1, app: APP_ID, platform: UPDATE_PLATFORM, version: '1.2.3', published: new Date(0).toISOString(), files: [{ kind: 'package', url: 'a.zip', size: 10, sha256: 'a'.repeat(64) }], ...over });
function envelope(m: object, by = key, context = SIG_CONTEXT, keyid = keyId(by.pub)) {
  const payload = Buffer.from(JSON.stringify(m));
  return JSON.stringify({ payload: payload.toString('base64'), signatures: [{ keyid, sig: crypto.sign(null, Buffer.concat([Buffer.from(context), payload]), by.privateKey).toString('base64') }] });
}
const refused = (code: string) => (e: any) => e.code === code;

test('a release signed with the pinned key is read', () => assert.equal(verifyEnvelope(envelope(manifest()), [key.pub]).version, '1.2.3'));
test('every other signature is refused', () => {
  assert.throws(() => verifyEnvelope(envelope(manifest(), stranger), [key.pub]), refused('bad-signature'));
  assert.throws(() => verifyEnvelope(envelope(manifest(), stranger, SIG_CONTEXT, keyId(key.pub)), [key.pub]), refused('bad-signature'));
  assert.throws(() => verifyEnvelope(envelope(manifest(), key, ''), [key.pub]), refused('bad-signature'));
  const changed = JSON.parse(envelope(manifest()));
  changed.payload = Buffer.from(JSON.stringify(manifest({ version: '9.9.9' }))).toString('base64');
  assert.throws(() => verifyEnvelope(JSON.stringify(changed), [key.pub]), refused('bad-signature'));
  assert.throws(() => verifyEnvelope(JSON.stringify({ ...changed, signatures: [] }), [key.pub]), refused('bad-signature'));
});
test('without a pinned key nothing is accepted or fetched', async () => {
  assert.throws(() => verifyEnvelope(envelope(manifest()), []), refused('no-key'));
  await assert.rejects(fetchManifest('https://updates.example/', []), refused('no-key'));
});
test('a signed manifest for something else, or an odd one, is refused', () => {
  const file = manifest().files[0];
  for (const over of [{ app: 'other' }, { platform: 'other' }, { version: '1.2' }, { files: [] }, { files: [{ ...file, sha256: 'x' }] }, { files: [{ ...file, size: 0 }] }, { files: [file, file] }]) assert.throws(() => verifyEnvelope(envelope(manifest(over)), [key.pub]), refused('bad-manifest'), JSON.stringify(over));
});
test('versions only go forward', () => {
  assert.equal(newer('1.10.0', '1.9.9'), true);
  const m = manifest() as Manifest;
  acceptVersion(m, '1.2.2', '1.2.3');
  assert.throws(() => acceptVersion(m, '1.2.3', null), refused('not-newer'));
  assert.throws(() => acceptVersion(m, '1.0.0', '1.3.0'), refused('rollback'));
});
test('https only, without sign-in data', () => {
  assert.equal(normalizeHost('https://updates.example/x'), 'https://updates.example/x/');
  for (const bad of ['http://updates.example', 'https://a:b@updates.example', 'https://updates.example/?q', '', 3]) assert.equal(normalizeHost(bad), null, String(bad));
  assert.equal(resolveUrl('https://updates.example/x/', 'a.zip'), 'https://updates.example/x/a.zip');
  assert.throws(() => resolveUrl('https://updates.example/', 'http://updates.example/a.zip'), refused('not-https'));
});

/** A network route that answers with these chunks, and then ends or goes silent. */
function route(chunks: string[], ends: boolean): Via {
  return async () => {
    const body = new Readable({ read() { /* pushed below */ } });
    for (const c of chunks) body.push(c);
    if (ends) body.push(null);
    const setTimeout_ = (ms: number, cb: () => void) => { const t = setTimeout(cb, ms); body.once('close', () => clearTimeout(t)); return body; };
    return Object.assign(body, { statusCode: 200, headers: {}, setTimeout: setTimeout_ }) as unknown as ViaResponse;
  };
}
const HOST = 'https://updates.example/';
test('a release is only offered when it is newer and not below the floor', async () => {
  const via = route([envelope(manifest())], true);
  assert.equal((await fetchRelease(HOST, [key.pub], '1.0.0', null, { via })).version, '1.2.3');
  await assert.rejects(fetchRelease(HOST, [key.pub], '1.2.3', null, { via }), refused('not-newer'));
  await assert.rejects(fetchRelease(HOST, [key.pub], '1.0.0', '2.0.0', { via }), refused('rollback'));
});
test('a server that goes silent, or never ends, does not hold up the check', async () => {
  const via = route(['{'], false);
  await assert.rejects(fetchManifest(HOST, [key.pub], { via, timeoutMs: 30 }), (e: any) => e.code === 'network' && e.temporary);
  await assert.rejects(fetchManifest(HOST, [key.pub], { via, manifestMs: 30 }), (e: any) => e.code === 'network' && e.temporary);
});
test('a download that is cut off goes on where it stopped, a refused certificate is no reason to try again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ivy-core-download-')), dest = path.join(dir, 'a.zip'), whole = 'abcdefghij', ranges: (string | undefined)[] = [];
  const file = { kind: 'package' as const, url: 'a.zip', size: whole.length, sha256: crypto.createHash('sha256').update(whole).digest('hex') };
  const paced = { go: () => true, rate: () => 0 };
  const via = (error?: string): Via => async (_u, headers) => {
    ranges.push(headers.range);
    const from = Number(/\d+/.exec(headers.range ?? '')?.[0] ?? 0), body = new Readable({ read() { /* pushed below */ } });
    if (error) { body.push(whole.slice(0, 4)); setTimeout(() => body.destroy(new Error(error)), 50); } else { body.push(whole.slice(from)); body.push(null); }
    return Object.assign(body, { statusCode: from ? 206 : 200, headers: from ? { 'content-range': `bytes ${from}-9/10` } : {}, setTimeout: () => body }) as unknown as ViaResponse;
  };
  try {
    for (const cut of ['net::ERR_CONTENT_LENGTH_MISMATCH', 'net::ERR_CONNECTION_RESET']) {
      await assert.rejects(downloadFile(HOST, file, dest, { via: via(cut), paced }), (e: any) => e.code === 'network' && e.temporary, cut);
      assert.equal(fs.readFileSync(dest + '.part', 'utf8'), 'abcd');
      await downloadFile(HOST, file, dest, { via: via(), paced });
      assert.equal(fs.readFileSync(dest, 'utf8'), whole);
    }
    assert.deepEqual(ranges, [undefined, 'bytes=4-', undefined, 'bytes=4-']);
    await assert.rejects(downloadFile(HOST, file, dest, { via: via('net::ERR_CERT_AUTHORITY_INVALID'), paced }), (e: any) => e.code === 'network' && !e.temporary);
    assert.equal(fs.existsSync(dest + '.part'), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('an answer that is only closed is a lost connection, not a wait without an end', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ivy-core-closed-')), dest = path.join(dir, 'a.zip');
  const via: Via = async () => {
    const body = new Readable({ read() { /* pushed below */ } });
    body.push('abcd'); setTimeout(() => body.destroy(), 30);
    return Object.assign(body, { statusCode: 200, headers: {}, setTimeout: () => body }) as unknown as ViaResponse;
  };
  const soon = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_r, no) => setTimeout(() => no(new Error('still waiting')), 1000))]);
  try {
    await assert.rejects(soon(downloadFile(HOST, { kind: 'package', url: 'a.zip', size: 10, sha256: 'a'.repeat(64) }, dest, { via })), (e: any) => e.code === 'truncated' && e.temporary);
    await assert.rejects(soon(fetchManifest(HOST, [key.pub], { via })), (e: any) => e.code === 'truncated' && e.temporary);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('the body of a redirect or a refusal is not waited for', async () => {
  for (const [statusCode, headers] of [[503, {}], [302, { location: 'http://updates.example/' }]] as const) {
    const body = new Readable({ read() { /* never ends */ } });
    await assert.rejects(fetchManifest(HOST, [key.pub], { via: async () => Object.assign(body, { statusCode, headers, setTimeout: () => body }) as unknown as ViaResponse }));
    assert.equal(body.destroyed, true, String(statusCode));
  }
});
test('a disk that fails on the last bytes is an error, not a finished download', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ivy-core-full-')), dest = path.join(dir, 'a.zip'), whole = 'abcdefghij', real = fs.write;
  const via: Via = async () => { const body = Readable.from([Buffer.from(whole)]); return Object.assign(body, { statusCode: 200, headers: {}, setTimeout: () => body }) as unknown as ViaResponse; };
  (fs as { write: unknown }).write = (...a: unknown[]) => (a[a.length - 1] as (e: Error) => void)(Object.assign(new Error('no space left'), { code: 'ENOSPC' }));
  try {
    await assert.rejects(downloadFile(HOST, { kind: 'package', url: 'a.zip', size: whole.length, sha256: crypto.createHash('sha256').update(whole).digest('hex') }, dest, { via }), /disk/);
    assert.equal(fs.existsSync(dest), false);
  } finally { (fs as { write: unknown }).write = real; fs.rmSync(dir, { recursive: true, force: true }); }
});
