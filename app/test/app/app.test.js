// Drives the real app, with the real converter, on throwaway files.
//   HEIC_APP=<path to HEIC Converter.exe>  tests a built app instead of the source
//   HEIC_SHOTS=<folder>                    saves screenshots
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { _electron } from 'playwright-core';
import { inspectJpeg } from '../../src/core/metadata.js';
import { exists } from '../../src/core/safe-files.js';

const appFolder = path.resolve(import.meta.dirname, '../..');
const sample = path.join(import.meta.dirname, 'sample.heic');
const built = process.env.HEIC_APP;

async function launch(t, { convert = false, settings = {} } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'heic-app-'));
  const profile = path.join(root, 'profile');
  const pictures = path.join(root, 'pictures');
  await mkdir(path.join(pictures, 'trip'), { recursive: true });
  await copyFile(sample, path.join(pictures, 'one.heic'));
  await copyFile(sample, path.join(pictures, 'trip', 'two.HEIC'));
  await mkdir(profile);
  // Update checks are off, so that tests never depend on the internet.
  await writeFile(path.join(profile, 'settings.json'), JSON.stringify({ updateCheck: 'off', ...settings }));
  const app = await _electron.launch({
    executablePath: built || createRequire(import.meta.url)('electron'),
    args: [...(built ? [] : [appFolder]), `--user-data-dir=${profile}`, ...(convert ? [`--convert=${path.join(pictures, 'trip')}`] : [])],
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
  // What Windows does when the menu entry is used while the app is open.
  const rightClick = (target) =>
    promisify(execFile)(built || createRequire(import.meta.url)('electron'), [
      ...(built ? [] : [appFolder]),
      `--user-data-dir=${profile}`,
      `--convert=${target}`,
    ]);
  return { app, page, pictures, root, answer, shot, rightClick };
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
  const facts = await page.innerText('#facts');
  assert.match(facts, /2 folders, next to the originals/);
  assert.match(facts, /KB as JPG, from 15\.6 KB as HEIC/);
  assert.match(facts, /Time taken\s+(less than a second|\d+ seconds?)/);
  await page.click('#pictures summary');
  const rows = await page.locator('#pictures tbody tr').allInnerTexts();
  assert.equal(rows.length, 2);
  assert.match(rows[0], /one\.jpg[^]*640 × 480/);
  await shot('3b-pictures');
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

  await page.click('#undo-now');
  await page.waitForFunction(() => document.querySelector('#done-title').textContent === '2 originals put back');
  assert.deepEqual(await readFile(path.join(pictures, 'trip', 'two.HEIC')), await readFile(sample));
  assert.equal(await exists(path.join(archive, 'pictures', 'trip', 'two.HEIC')), false);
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
    await page.selectOption('#quality', quality);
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
  await page.waitForFunction(() => document.querySelector('#quality').value === 'best');
});

test('resizing shrinks pictures and never enlarges them', async (t) => {
  const { app, page, pictures, answer, shot } = await launch(t);
  // The sample is smaller than the real limits, so ask the converter directly for a tiny one.
  await answer(pictures);
  await page.click('#pick-folder');
  await page.waitForSelector('#start:not(:disabled)');
  await page.selectOption('#size', 'print10x15');
  await shot('6-options');
  await page.click('#start');
  await done(page);
  assert.deepEqual(inspectJpeg(await readFile(path.join(pictures, 'one.jpg'))), { width: 640, height: 480 }, 'never enlarged');
  assert.equal(await page.isVisible('#bin'), true, 'not resized, so the JPG is full size');

  const heic = [...(await readFile(sample))];
  const jpeg = await app.evaluate(async ({ BrowserWindow, ipcMain }, heic) => {
    const { webContents } = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/converter/'));
    const reply = new Promise((resolve) => ipcMain.on('converter:done', (_event, r) => r.id === 'test' && resolve(r)));
    webContents.send('converter:run', { id: 'test', heic: new Uint8Array(heic), options: { quality: 0.9, maxSide: 200 } });
    const r = await reply;
    return { resized: r.resized, bytes: [...r.jpeg] };
  }, heic);
  assert.equal(jpeg.resized, true);
  assert.deepEqual(inspectJpeg(Buffer.from(jpeg.bytes)), { width: 200, height: 150 });
});

test('the right-click menu converts straight away', async (t) => {
  const { page, pictures, rightClick } = await launch(t, { convert: true });
  await done(page);
  assert.equal(await page.textContent('#done-title'), '1 picture converted');
  assert.equal(await exists(path.join(pictures, 'trip', 'two.jpg')), true);
  assert.equal(await exists(path.join(pictures, 'one.jpg')), false);

  await rightClick(path.join(pictures, 'one.heic'));
  await page.waitForSelector('#waiting:not([hidden])');
  await page.click('#again');
  await page.waitForSelector('#done', { state: 'hidden' });
  await done(page);
  assert.equal(await exists(path.join(pictures, 'one.jpg')), true);
});

test('an available update is offered, with a prompt to copy', async (t) => {
  const settings = { updateCheck: 'on', lastUpdateCheck: new Date().toISOString(), latestEngine: '99.0.1' };
  const { app, page, shot } = await launch(t, { settings });
  await page.waitForSelector('#update:not([hidden])');
  assert.match(await page.textContent('#update-text'), /99\.0\.1/);
  await shot('7-update');
  // A stand-in clipboard, so that running the tests does not replace what the user copied.
  await app.evaluate(({ clipboard }) => { clipboard.writeText = (text) => { globalThis.copied = text; }; });
  await page.click('#copy-prompt');
  await page.waitForFunction(() => document.querySelector('#update-text').textContent.startsWith('Copied'));
  assert.match(await app.evaluate(() => globalThis.copied), /update-heic-to\.md .* to 99\.0\.1/);
  await page.click('#skip-update');
  await page.waitForSelector('#update', { state: 'hidden' });
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#update-check').checked);
  assert.equal(await page.isVisible('#update'), false, 'stays skipped');
  await page.click('#open-settings');
  await shot('8-settings');
  await page.uncheck('#update-check');
  await page.click('#close-settings');
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('#update-check').checked);
});

test('pages and pictures cannot reach the internet', async (t) => {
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
