// The guardrails. If one of these fails, somebody could lose a picture: fix the code, not the test.
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rename, rm, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { convertAll } from '../../src/core/convert-job.js';
import { openArchiveRecord } from '../../src/core/archive-record.js';
import { archiveOriginals, binOriginals, canBinOriginal, canRemoveOriginal, restoreOriginals } from '../../src/core/originals.js';
import { exists, moveIntoFolder, sha256, writeNewFile } from '../../src/core/safe-files.js';
import { scan } from '../../src/core/scan.js';
import { put, tempFolder, tinyExif, tinyHeic, tinyJpeg } from './helpers.js';

const text = (file) => readFile(file, 'utf8');
const heic = tinyHeic({ exif: tinyExif() });
const convert = async () => ({ jpeg: tinyJpeg(), blank: false });

async function run(folder, options = {}) {
  const { files } = await scan([folder]);
  return convertAll({ files, outputFolder: null, onExisting: 'skip', convert, concurrency: 3, ...options });
}
const names = async (folder) => (await readdir(folder)).sort();

test('scan finds HEICs in subfolders, once each, and follows no links', async (t) => {
  const root = await tempFolder(t);
  await put(root, 'a.HEIC');
  await put(root, 'trip/day 1/b.heif');
  await put(root, 'trip/c.jpg');
  const outside = await tempFolder(t);
  await put(outside, 'secret.heic');
  await symlink(outside, path.join(root, 'link'), 'junction');
  const { files, ignored } = await scan([root, path.join(root, 'trip'), path.join(root, 'trip/c.jpg')]);
  assert.deepEqual(files.map((f) => path.relative(root, f.path)).sort(), ['a.HEIC', path.join('trip', 'day 1', 'b.heif')]);
  assert.equal(files.find((f) => f.path.endsWith('b.heif')).archiveSubfolder, path.join(path.basename(root), 'trip', 'day 1'));
  assert.equal(ignored, 1);
});

test('scan leaves the archive out unless it was asked for', async (t) => {
  const root = await tempFolder(t);
  await put(root, 'new.heic');
  await put(root, 'archive/old.heic');
  const excludeFolder = path.join(root, 'archive');
  const all = await scan([root], { excludeFolder });
  assert.equal(all.files.length, 1);
  assert.equal(all.excluded, true);
  assert.equal((await scan([excludeFolder], { excludeFolder })).files.length, 1);
});

test('a JPG gets the same name, next to its original, with the same date', async (t) => {
  const root = await tempFolder(t);
  const source = await put(root, 'trip/IMG_1.HEIC', heic);
  const taken = new Date('2021-10-06T15:07:06Z');
  await utimes(source, taken, taken);
  const [result] = await run(root);
  assert.equal(result.status, 'converted');
  assert.equal(result.output, path.join(root, 'trip', 'IMG_1.jpg'));
  assert.deepEqual((await stat(result.output)).mtime, taken);
  assert.deepEqual(await readFile(source), heic, 'converting never changes the HEIC');
  assert.deepEqual(await names(path.join(root, 'trip')), ['IMG_1.HEIC', 'IMG_1.jpg'], 'no temporary files are left');
});

test('an existing JPG is never replaced', async (t) => {
  const root = await tempFolder(t);
  await put(root, 'a.heic', heic);
  await put(root, 'a.JPG', 'precious');
  const [skipped] = await run(root);
  assert.equal(skipped.status, 'skipped');
  assert.equal(canRemoveOriginal(skipped), false);
  const [numbered] = await run(root, { onExisting: 'number' });
  assert.equal(path.basename(numbered.output), 'a (2).jpg');
  assert.equal(await text(path.join(root, 'a.JPG')), 'precious');
});

test('a JPG that appears during the conversion is not replaced either', async (t) => {
  const root = await tempFolder(t);
  await put(root, 'a.heic', heic);
  const late = async () => {
    await put(root, 'a.jpg', 'precious');
    return convert();
  };
  assert.equal((await run(root, { convert: late }))[0].status, 'skipped');
  assert.equal(await text(path.join(root, 'a.jpg')), 'precious');
  await assert.rejects(writeNewFile(path.join(root, 'a.jpg'), Buffer.from('x')), { code: 'EEXIST' });
  assert.deepEqual(await names(root), ['a.heic', 'a.jpg']);
});

test('same-named pictures going to one folder are all kept', async (t) => {
  const root = await tempFolder(t);
  const outputFolder = path.join(await tempFolder(t), 'new folder');
  for (const place of ['x', 'y', 'z']) await put(root, `${place}/IMG_1.heic`, heic);
  const results = await run(root, { outputFolder });
  assert.ok(results.every((r) => r.status === 'converted'));
  assert.deepEqual(await names(outputFolder), ['IMG_1 (2).jpg', 'IMG_1 (3).jpg', 'IMG_1.jpg']);
});

test('one bad picture does not stop the others', async (t) => {
  const root = await tempFolder(t);
  await put(root, 'bad.heic', Buffer.concat([heic, Buffer.from('bad!')]));
  await put(root, 'empty.heic', '');
  await put(root, 'good.heic', heic);
  await put(root, 'renamed.heic', tinyJpeg());
  const picky = async (bytes) => {
    if (bytes.includes('bad!')) throw new Error('broken');
    return convert();
  };
  const status = Object.fromEntries((await run(root, { convert: picky })).map((r) => [path.basename(r.source), r.status]));
  assert.deepEqual(status, { 'bad.heic': 'failed', 'empty.heic': 'failed', 'good.heic': 'converted', 'renamed.heic': 'failed' });
  assert.equal(await exists(path.join(root, 'bad.jpg')), false);
});

test('a cut-short JPG is never saved', async (t) => {
  const root = await tempFolder(t);
  await put(root, 'a.heic', heic);
  const [result] = await run(root, { convert: async () => ({ jpeg: tinyJpeg().subarray(0, -2), blank: false }) });
  assert.equal(result.status, 'failed');
  assert.deepEqual(await names(root), ['a.heic']);
});

test('stopping leaves the rest alone', async (t) => {
  const root = await tempFolder(t);
  for (const n of [1, 2, 3]) await put(root, `${n}.heic`, heic);
  const stop = new AbortController();
  const results = await run(root, { concurrency: 1, signal: stop.signal, onProgress: () => stop.abort() });
  assert.deepEqual(results.map((r) => r.status), ['converted', 'cancelled', 'cancelled']);
});

test('only clean conversions can be archived or binned', async (t) => {
  const root = await tempFolder(t);
  await put(root, 'a.heic', heic);
  const [blank] = await run(root, { convert: async () => ({ jpeg: tinyJpeg(), blank: true }) });
  assert.equal(blank.status, 'converted');
  assert.equal(canRemoveOriginal(blank), false);

  await put(root, 'b.heic', 'details cannot be read');
  const lost = (await run(root)).find((r) => r.source.endsWith('b.heic'));
  assert.equal(lost.status, 'converted');
  assert.equal(canRemoveOriginal(lost), false);

  let binned = 0;
  assert.deepEqual(await binOriginals([blank, lost], async () => binned++), []);
  assert.equal(binned, 0);
});

test('archiving keeps subfolders and never replaces anything', async (t) => {
  const root = await tempFolder(t);
  const archive = await tempFolder(t);
  const source = await put(root, 'trip/a.heic', heic);
  const inArchive = path.join(archive, path.basename(root), 'trip');
  await put(inArchive, 'a.heic', 'older');
  const [outcome] = await archiveOriginals(await run(root), archive);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.destination, path.join(inArchive, 'a (2).heic'));
  assert.deepEqual(await readFile(outcome.destination), heic);
  assert.equal(await text(path.join(inArchive, 'a.heic')), 'older');
  assert.equal(await exists(source), false);
  assert.equal(await exists(path.join(root, 'trip', 'a.jpg')), true);
});

test('the only full-size copy is never binned', async (t) => {
  const root = await tempFolder(t);
  await put(root, 'a.heic', heic);
  const results = await run(root, { convert: async () => ({ jpeg: tinyJpeg(), blank: false, resized: true }) });
  assert.equal(canRemoveOriginal(results[0]), true);
  assert.equal(canBinOriginal(results[0]), false);
  assert.deepEqual(await binOriginals(results, async () => assert.fail('binned')), []);
});

test('archiving can be undone, latest first, without replacing anything', async (t) => {
  const root = await tempFolder(t);
  const archive = await tempFolder(t);
  const record = openArchiveRecord(path.join(await tempFolder(t), 'archived.jsonl'));
  assert.deepEqual(await record.latest(), []);
  const archiveAll = async (batch) =>
    archiveOriginals(await run(root, { onExisting: 'number' }), archive, null, (move) => record.add({ batch, folder: archive, ...move }));

  const first = await put(root, 'first.heic', heic);
  await archiveAll('1');
  const taken = await put(root, 'trip/taken.heic', heic);
  const free = await put(root, 'gone/free.heic', heic);
  await archiveAll('2');
  await rm(path.dirname(free), { recursive: true });
  await writeFile(taken, 'newer');

  const outcomes = await restoreOriginals(await record.latest());
  assert.deepEqual(Object.fromEntries(outcomes.map((o) => [path.basename(o.entry.source), o.ok])), { 'free.heic': true, 'taken.heic': false });
  assert.deepEqual(await readFile(free), heic, 'its folder is made again');
  assert.equal(await text(taken), 'newer');
  assert.equal(await exists(outcomes.find((o) => !o.ok).entry.destination), true, 'still in the archive');

  await record.forget(outcomes.map((o) => o.entry));
  const [older] = await record.latest();
  assert.equal(older.source, first);
  await writeFile(older.destination, 'changed in the archive');
  assert.equal((await restoreOriginals([older]))[0].ok, false);
  assert.equal(await exists(older.destination), true);
  assert.equal(await exists(first), false);
});

test('archiving a picture into its own folder is refused', async (t) => {
  const root = await tempFolder(t);
  const source = await put(root, 'a.heic', heic);
  await assert.rejects(moveIntoFolder(source, root, sha256(heic)), /already in/);
  assert.deepEqual(await names(root), ['a.heic']);
});

test('a move that cannot be confirmed keeps the original', async (t) => {
  const root = await tempFolder(t);
  const archive = await tempFolder(t);
  const source = await put(root, 'a.heic', heic);
  await assert.rejects(moveIntoFolder(source, archive, 'wrong hash'), /did not match/);
  assert.deepEqual(await readFile(source), heic);
  assert.deepEqual(await names(archive), []);
});

const tampering = {
  'the JPG was deleted': (r) => unlink(r.output),
  'the JPG was changed': (r) => writeFile(r.output, 'edited'),
  'the HEIC was changed': (r) => writeFile(r.source, 'edited'),
};
for (const [what, tamper] of Object.entries(tampering)) {
  test(`the HEIC is kept if ${what} after converting`, async (t) => {
    const root = await tempFolder(t);
    await put(root, 'a.heic', heic);
    const results = await run(root);
    await tamper(results[0]);
    let binned = 0;
    const [bin] = await binOriginals(results, async () => binned++);
    const [archive] = await archiveOriginals(results, await tempFolder(t));
    assert.equal(bin.ok, false);
    assert.equal(archive.ok, false);
    assert.equal(binned, 0);
    assert.equal(await exists(results[0].source), true);
  });
}

test('the bin is only reported as done when the file has really gone', async (t) => {
  const root = await tempFolder(t);
  const bin = await tempFolder(t);
  await mkdir(bin, { recursive: true });
  await put(root, 'a.heic', heic);
  const results = await run(root);
  assert.equal((await binOriginals(results, async () => {}))[0].ok, false);
  const [done] = await binOriginals(results, (file) => rename(file, path.join(bin, path.basename(file))));
  assert.equal(done.ok, true);
});
