// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanUrl, pageKey, pathToUrl, resolveInput, toUrl } from '../src/main/url';
import { LinkInbox, linksFromArgv, safeOutsideLink } from '../src/shared/outsideLink';
import { shellRefusal } from '../src/main/shellGuard';

test('typed text becomes an address or a search', () => {
  assert.equal(toUrl('example.com/a'), 'https://example.com/a');
  assert.equal(toUrl('localhost:3000'), 'http://localhost:3000');
  assert.equal(toUrl('two words'), null);
  assert.equal(resolveInput('two words'), 'https://www.google.com/search?q=two%20words');
  assert.equal(resolveInput('two words', 'duckduckgo'), 'https://duckduckgo.com/?q=two%20words');
  assert.equal(resolveInput('  '), 'about:blank');
});
test('typed script is searched for, never run', () => assert.match(resolveInput('javascript:alert(1)'), /^https:\/\/www\.google\.com\/search/));
test('a Windows path becomes a file address', () => {
  assert.equal(pathToUrl('"C:\\My files\\a#1.pdf"'), 'file:///C:/My%20files/a%231.pdf');
  assert.equal(pathToUrl('\\\\server\\share\\a.pdf'), null);
});
test('tracking parameters go, the others stay', () => assert.equal(cleanUrl('https://example.com/?a=1&utm_source=x&fbclid=y'), 'https://example.com/?a=1'));
test('the same page has the same key', () => {
  assert.equal(pageKey('https://www.example.com/a/?b=2&a=1#x'), pageKey('https://example.com/a?a=1&b=2&gclid=z'));
  assert.notEqual(pageKey('https://example.com/a'), pageKey('https://example.com/b'));
  assert.notEqual(pageKey('https://example.com/?a=1%26b=2'), pageKey('https://example.com/?a=1&b=2'));
});
test('links from other apps: web links only', () => {
  assert.equal(safeOutsideLink(' https://example.com/?x=%2F '), 'https://example.com/?x=%2F');
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'https://', 'https://a.example/\nx', 5, null]) assert.equal(safeOutsideLink(bad), null, String(bad));
  const from = (...a: string[]) => linksFromArgv(['browser.exe', ...a], pathToUrl, p => p.endsWith('.html'));
  assert.deepEqual(from('--x', 'https://a.example/', 'https://a.example/', 'C:\\a.html', 'C:\\a.exe', 'file://server/a.html'), ['https://a.example/', 'file:///C:/a.html']);
});
test('early links wait in order', () => {
  const box = new LinkInbox();
  assert.equal(box.push('nonsense'), false);
  box.push('https://a.example/'); box.push('https://a.example/'); box.push('https://b.example/');
  assert.deepEqual(box.take(), ['https://a.example/', 'https://b.example/']);
  assert.equal(box.size, 0);
});
test('a target that names nothing never reaches the system', () => {
  for (const bad of ['', '  ', '\\\\', '//', '\\\\?\\UNC\\', '\\\\\\share', 'file:///', 'file:////share', 'a\nb', 7]) assert.notEqual(shellRefusal(bad), '', String(bad));
  for (const ok of ['https://example.com/', 'C:\\a.pdf', '\\\\server\\share', 'mailto:you@example.com']) assert.equal(shellRefusal(ok), '', ok);
});
