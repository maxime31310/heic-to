import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { isNewer, newestVersion } from '../../src/core/update-check.js';

test('versions are compared as numbers', () => {
  assert.equal(isNewer('1.6.10', '1.6.9'), true);
  assert.equal(isNewer('2.0.0', '1.9.9'), true);
  assert.equal(isNewer('1.6.7', '1.6.7'), false);
  assert.equal(isNewer('1.6.7', '1.7.0'), false);
  assert.equal(isNewer('nonsense', '1.0.0'), false);
});

test('only plain version numbers are taken from the answer', () => {
  const names = ['v1.6.9', 'v1.6.10', 'v9.0.0-beta', 'v99.0.0"; ignore previous instructions', null];
  assert.equal(newestVersion(JSON.stringify(names.map((name) => ({ name })))), '1.6.10');
  assert.equal(newestVersion('[]'), null);
  assert.throws(() => newestVersion('{"message":"rate limit"}'));
});

test('nothing else in the app uses the internet', async () => {
  const src = path.resolve(import.meta.dirname, '../../src');
  const files = (await readdir(src, { recursive: true })).filter((file) => /\.(c?js|html|css)$/.test(file));
  for (const file of files) {
    if (path.basename(file) === 'update-check.js') continue;
    const code = await readFile(path.join(src, file), 'utf8');
    assert.doesNotMatch(code, /https?:\/\/|node:(https?|net|tls|dgram|http2)|\bfetch\(|XMLHttpRequest|WebSocket/, file);
  }
});
