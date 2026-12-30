// Drives the real app, with the real converter, on throwaway files.
//   HEIC_APP=<path to HEIC Converter.exe>  tests a built app instead of the source
//   HEIC_SHOTS=<folder>                    saves screenshots
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { _electron } from 'playwright-core';
import { inspectJpeg } from '../../src/core/metadata.js';
import { exists } from '../../src/core/safe-files.js';

const appFolder = path.resolve(import.meta.dirname, '../..');
const sample = path.join(import.meta.dirname, 'sample.heic');
const built = process.env.HEIC_APP;

async function launch(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'heic-app-'));
  const profile = path.join(root, 'profile');
  const pictures = path.join(root, 'pictures');
  await mkdir(path.join(pictures, 'trip'), { recursive: true });
  await copyFile(sample, path.join(pictures, 'one.heic'));
  await copyFile(sample, path.join(pictures, 'trip', 'two.HEIC'));
  const app = await _electron.launch({
    executablePath: built || createRequire(import.meta.url)('electron'),
    args: [...(built ? [] : [appFolder]), `--user-data-dir=${profile}`],
  });
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const page = await app.firstWindow();
  await page.waitForSelector('#start:not([hidden])');
  // Answer the Windows dialogs: pick `folder`, and press the first button.
  const answer = (folder, button = 0) =>
    app.evaluate(({ dialog }, [folder, button]) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      dialog.showMessageBox = async () => ({ response: button });
    }, [folder, button]);
  const shot = (name) =>
    process.env.HEIC_SHOTS && page.screenshot({ path: path.join(process.env.HEIC_SHOTS, `${name}.png`) });
  return { app, page, pictures, root, answer, shot };
}

async function drop(page, paths) {
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await cdp.send('Input.dispatchDragEvent', { type, x: 300, y: 250, data });
  }
}

const done = (page) => page.waitForSelector('#done:not([hidden])', { timeout: 60_000 });

test('drop a folder, convert it, archive the originals', async (t) => {
  const { page, pictures, root, answer, shot } = await launch(t);
  await writeFile(path.join(pictures, 'broken.heic'), 'not a picture');
  await shot('1-start');
  await drop(page, [pictures]);
  await page.waitForSelector('#start:not(:disabled)');
  assert.equal(await page.textContent('#start'), 'Convert 3 pictures');
  await shot('2-ready');
  await page.click('#start');
  await done(page);
  await shot('3-done');
  assert.equal(await page.textContent('#done-title'), '2 pictures converted');
  for (const jpg of ['one.jpg', 'trip/two.jpg']) {
    assert.deepEqual(inspectJpeg(await readFile(path.join(pictures, jpg))), { width: 640, height: 480 });
  }

  const archive = path.join(root, 'archive');
  await answer(archive, 1); // Cancel
  await page.click('#archive');
  await done(page);
  assert.equal(await exists(path.join(pictures, 'one.heic')), true, 'cancel changes nothing');

  await answer(archive);
  await page.click('#archive');
  await page.waitForSelector('#originals-result:not([hidden])');
  await shot('4-archived');
  assert.deepEqual((await readdir(pictures)).sort(), ['broken.heic', 'one.jpg', 'trip']);
  assert.deepEqual(await readFile(path.join(archive, 'pictures', 'trip', 'two.HEIC')), await readFile(sample));
});

test('save to one folder, then send the originals to the bin', async (t) => {
  const { app, page, pictures, root, answer } = await launch(t);
  const output = path.join(root, 'jpgs');
  const bin = path.join(root, 'bin');
  await mkdir(bin);
  await answer(pictures);
  await page.click('#pick-folder');
  await page.waitForSelector('#start:not(:disabled)');
  await answer(output);
  await page.check('input[value="folder"]');
  await page.waitForFunction((folder) => document.querySelector('#output-folder').textContent === folder, output);
  await page.click('#start');
  await done(page);
  assert.deepEqual((await readdir(output)).sort(), ['one.jpg', 'two.jpg']);
  // A stand-in bin, so that running the tests does not fill the real one.
  await app.evaluate(({ shell }, bin) => {
    const { renameSync } = process.getBuiltinModule('node:fs');
    const { basename, join } = process.getBuiltinModule('node:path');
    shell.trashItem = async (file) => renameSync(file, join(bin, basename(file)));
  }, bin);
  await page.click('#bin');
  await page.waitForSelector('#originals-result:not([hidden])');
  assert.deepEqual((await readdir(bin)).sort(), ['one.heic', 'two.HEIC']);
});

test('quality changes the file size and is remembered', async (t) => {
  const { page, pictures, answer, shot } = await launch(t);
  await answer(pictures);
  const sizes = {};
  for (const quality of ['small', 'high', 'best']) {
    await page.click('#pick-folder');
    await page.waitForSelector('#start:not(:disabled)');
    await page.check(`input[value="${quality}"]`);
    if (quality === 'best') await shot('5-quality');
    await page.click('#start');
    await done(page);
    const jpgs = [path.join(pictures, 'one.jpg'), path.join(pictures, 'trip', 'two.jpg')];
    sizes[quality] = (await readFile(jpgs[0])).length;
    for (const jpg of jpgs) await rm(jpg);
    await page.click('#again');
  }
  assert.ok(sizes.small < sizes.high && sizes.high < sizes.best, JSON.stringify(sizes));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('input[value="best"]').checked);
});

test('nothing can leave the computer', async (t) => {
  const { app, page } = await launch(t);
  const fromApp = await app.evaluate(({ net }) => net.fetch('https://example.com').then(() => 'sent', (e) => String(e)));
  assert.match(fromApp, /ERR_BLOCKED_BY_CLIENT/);
  const byName = await app.evaluate(({ session }) =>
    session.defaultSession.resolveHost('example.com').then(() => 'found', () => 'refused')
  );
  assert.equal(byName, 'refused');
  assert.equal(await page.evaluate(() => fetch('https://example.com').then(() => 'sent', () => 'refused')), 'refused');
  assert.equal(await page.evaluate(() => typeof require), 'undefined');
});
