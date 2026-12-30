import assert from 'node:assert/strict';
import test from 'node:test';
import { addMetadata, inspectJpeg, readHeifMetadata, uprightExif } from '../../src/core/metadata.js';
import { tinyExif, tinyHeic, tinyJpeg } from './helpers.js';

test('finds the EXIF and colour profile in a HEIC', () => {
  const exif = tinyExif();
  const icc = Buffer.from('a colour profile');
  const found = readHeifMetadata(tinyHeic({ exif, icc }));
  assert.deepEqual(found.exif, exif);
  assert.deepEqual(Buffer.from(found.icc), icc);
});

test('a HEIC without details is fine, a damaged one is an error', () => {
  assert.deepEqual(readHeifMetadata(tinyHeic()), { exif: null, icc: null });
  assert.throws(() => readHeifMetadata(Buffer.from('not a picture at all')));
  assert.throws(() => readHeifMetadata(tinyHeic({ exif: tinyExif() }).subarray(0, -10)));
});

for (const little of [false, true]) {
  test(`copied EXIF says the picture is upright (${little ? 'II' : 'MM'})`, () => {
    const original = tinyExif(6, little);
    const upright = uprightExif(original);
    assert.equal(little ? upright.readUInt16LE(18) : upright.readUInt16BE(18), 1);
    assert.equal(upright.readUInt32BE(22), 0, 'thumbnail is dropped');
    assert.deepEqual(original, tinyExif(6, little), 'input is not modified');
  });
}

test('the size in the copied EXIF matches the JPG', () => {
  const exif = Buffer.alloc(56);
  exif.write('MM', 0, 'latin1');
  exif.writeUInt16BE(42, 2);
  exif.writeUInt32BE(8, 4);
  exif.writeUInt16BE(1, 8);
  exif.set([0x87, 0x69, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26], 10);
  exif.writeUInt16BE(2, 26);
  exif.set([0xa0, 0x02, 0, 4, 0, 0, 0, 1, 0, 0, 0x0f, 0xc0], 28);
  exif.set([0xa0, 0x03, 0, 3, 0, 0, 0, 1, 0x0b, 0xd0, 0, 0], 40);
  const out = uprightExif(exif, { width: 8, height: 4 });
  assert.equal(out.readUInt32BE(36), 8);
  assert.equal(out.readUInt16BE(48), 4);
});

test('adding details keeps the picture data byte for byte', () => {
  const jpeg = tinyJpeg();
  const icc = Buffer.alloc(150_000, 7); // needs several segments
  const out = addMetadata(jpeg, { exif: tinyExif(), icc });
  assert.deepEqual(inspectJpeg(out), { width: 8, height: 4 });
  assert.deepEqual(out.subarray(-20), jpeg.subarray(-20));
  assert.equal(out.toString('latin1').split('ICC_PROFILE').length - 1, 3);
  assert.deepEqual(addMetadata(out, { exif: tinyExif(), icc }), out, 'old details are replaced, not repeated');
  assert.deepEqual(addMetadata(jpeg, { exif: null, icc: null }), jpeg);
});

test('EXIF that cannot fit is refused rather than cut', () => {
  const big = Buffer.concat([tinyExif(), Buffer.alloc(70_000)]);
  assert.throws(() => addMetadata(tinyJpeg(), { exif: big }), /too large/);
});

test('incomplete JPGs are caught', () => {
  assert.throws(() => inspectJpeg(tinyJpeg().subarray(0, -1)), /cut short/);
  assert.throws(() => inspectJpeg(Buffer.from('nope')), /Not a JPG/);
});
