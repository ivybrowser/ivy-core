// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { app } from './electron-stub';
import { flushPrefs, pref, reloadPrefs, setPref } from '../src/main/prefs';

const file = path.join(app.getPath(), 'prefs.json');

test('a setting is kept', () => {
  setPref('a', 1); setPref('b', { c: [2] });
  flushPrefs(); reloadPrefs();
  assert.equal(pref('a', 0), 1);
  assert.deepEqual(pref('b', null), { c: [2] });
  assert.equal(pref('none', 'fallback'), 'fallback');
});
test('a damaged file is replaced by the backup, and kept', () => {
  fs.writeFileSync(file, '\0\0\0');
  reloadPrefs();
  assert.equal(pref('a', 0), 1);
  assert.equal(fs.readFileSync(path.join(path.dirname(file), 'prefs.corrupt.json'), 'utf8'), '\0\0\0');
});
test('a missing file is replaced by the backup too', () => {
  flushPrefs(); reloadPrefs();
  fs.rmSync(file);
  assert.equal(pref('a', 0), 1);
});
