// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { app } from './electron-stub';
import { logError } from '../src/main/crashlog';
import { rangeResponse } from '../src/main/rangeResponse';
import { windowsTool } from '../src/main/windowsTool';

test('the log keeps the site of an address, not the rest, and survives odd errors', () => {
  logError('test', new Error('failed: https://example.com/private?key=1'));
  logError('test', { get message() { throw new Error('no'); } });
  logError('test', Object.create(null));
  const text = fs.readFileSync(path.join(app.getPath(), 'logs', 'errors.log'), 'utf8');
  assert.match(text, /failed: https:\/\/example\.com"/);
  assert.doesNotMatch(text, /private/);
  assert.equal(text.trim().split('\n').length, 3);
});
test('byte ranges', async () => {
  const file = path.join(app.getPath(), 'a.png'), empty = path.join(app.getPath(), 'b.png');
  fs.writeFileSync(file, '0123456789'); fs.writeFileSync(empty, '');
  assert.equal(await rangeResponse(file, null).text(), '0123456789');
  const part = rangeResponse(file, 'bytes=2-4');
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(await part.text(), '234');
  assert.equal(await rangeResponse(file, 'bytes=-3').text(), '789');
  assert.equal(rangeResponse(file, 'bytes=20-').status, 416);
  assert.equal(await rangeResponse(empty, null).text(), '');
});
test('Windows tools are started from the system folder', () => {
  assert.equal(windowsTool('reg', 'D:\\Win'), 'D:\\Win\\System32\\reg.exe');
  for (const odd of ['', '.', '\\\\server\\share']) assert.equal(windowsTool('reg', odd), 'C:\\Windows\\System32\\reg.exe');
});
