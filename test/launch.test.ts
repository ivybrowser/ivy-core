// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { cleanArgs, hasLateProfile, hasOtherSwitch, isPlainPath, MAX_START_LINKS, readProfile } from '../src/main/launch';

const EXE = 'browser.exe';

test('a release keeps the profile and the links, and drops the rest', () => {
  assert.deepEqual(cleanArgs([EXE, '--foo', '--profile=C:\\p', 'https://example.com/', '--bar'], false), [EXE, '--profile=C:\\p', 'https://example.com/']);
  assert.deepEqual(cleanArgs([EXE, 'https://a.example/', 'https://b.example/', 'x', 'https://c.example/'], false), [EXE, 'https://a.example/', 'https://b.example/']);
});
test('a development build keeps its switches, but none behind a link', () => {
  assert.deepEqual(cleanArgs([EXE, '--foo', 'https://a.example/', '--bar'], true), [EXE, '--foo', 'https://a.example/']);
});
test('one start opens a limited number of links', () => {
  const links = Array.from({ length: 50 }, (_x, i) => `https://example.com/${i}`);
  assert.equal(cleanArgs([EXE, ...links], false).length, 1 + MAX_START_LINKS);
});
test('a profile argument behind a link is noticed', () => {
  assert.equal(hasLateProfile([EXE, 'https://a.example/', '--profile=C:\\p'], false), true);
  assert.equal(hasLateProfile([EXE, '--profile=C:\\p', 'https://a.example/'], false), false);
});
test('the profile has to be one full path', () => {
  assert.equal(readProfile([EXE, '--profile=/tmp/p'], 'linux').dir, path.resolve('/tmp/p')); // (on Windows that gets a drive letter)
  for (const bad of [['--profile'], ['--profile='], ['-profile=/tmp/p'], ['--profile=p'], ['--profile=/a', '--profile=/b']]) assert.equal(readProfile([EXE, ...bad], 'linux').bad, true, bad.join(' '));
  assert.equal(isPlainPath('C:\\Data\\p', 'win32'), true);
  for (const bad of ['\\\\server\\share', 'C:p', 'C:\\a:b', 'C:\\a.', 'C:\\a*']) assert.equal(isPlainPath(bad, 'win32'), false, bad);
});
test('any other switch is refused, however it is written', () => {
  for (const a of ['--no-sandbox', '--remote-debugging-port=9222', '--disable-web-security', '-inspect', ' --INSPECT', '--load-extension=C:\\x', '--proxy-server=x', '--ｉnspect', '--lang=en', '-x', '/no-sandbox']) assert.equal(hasOtherSwitch([EXE, a], true), true, a);
  for (const a of ['--profile=C:\\p', 'https://example.com/--no-sandbox', 'C:\\a.html', '.']) assert.equal(hasOtherSwitch([EXE, a], true), false, a);
});
