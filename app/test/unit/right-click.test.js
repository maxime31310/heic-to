import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { isRightClickOn, requestedPaths, setRightClick } from '../../src/core/right-click.js';

test('the right-click entry can be switched on and off, and notices a moved app', async (t) => {
  const root = `HKCU\\Software\\HeicConverterTest${process.pid}`; // not where Windows looks
  t.after(() => {
    try {
      execFileSync('reg.exe', ['delete', root, '/f'], { stdio: 'ignore' });
    } catch {
      // nothing was created
    }
  });
  const exe = 'C:\\My Apps\\HEIC Converter.exe';
  assert.equal(await isRightClickOn(exe, root), false);
  const theirs = ['add', `${root}\\.heic\\OpenWithProgids`, '/v', 'SomeoneElse', '/d', '', '/f'];
  execFileSync('reg.exe', theirs, { stdio: 'ignore' });
  await setRightClick(true, exe, root);
  assert.equal(await isRightClickOn(exe, root), true);
  assert.equal(await isRightClickOn('C:\\Elsewhere\\HEIC Converter.exe', root), false);
  const inside = execFileSync('reg.exe', ['query', `${root}\\Directory\\Background\\shell\\HeicConverter\\command`, '/ve'], { encoding: 'utf8' });
  assert.match(inside, /--convert=%V/);
  await setRightClick(false, exe, root);
  assert.equal(await isRightClickOn(exe, root), false);
  const left = execFileSync('reg.exe', ['query', root, '/s'], { encoding: 'utf8' });
  assert.match(left, /SomeoneElse/, "other apps' entries stay");
  assert.doesNotMatch(left, /HeicConverter\.Picture|--convert/);
});

test('only full paths passed by Windows are accepted', () => {
  assert.deepEqual(
    requestedPaths(['app.exe', '--convert=C:\\Zdjęcia\\Grudzień 1', '--other', '--convert=relative', 'C:\\x']),
    ['C:\\Zdjęcia\\Grudzień 1']
  );
});
