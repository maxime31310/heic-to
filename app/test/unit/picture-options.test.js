import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_QUALITY, isQuality, pictureOptions } from '../../src/core/picture-options.js';

test('quality and size choices are ordered, and unknown ones are refused', () => {
  assert.ok(isQuality(DEFAULT_QUALITY));
  const quality = (name) => pictureOptions({ quality: name, size: 'full' }).quality;
  assert.ok(quality('best') > quality('high') && quality('high') > quality('small'));
  const side = (name) => pictureOptions({ quality: 'high', size: name }).maxSide;
  assert.equal(side('full'), null);
  assert.ok(side('a4') > side('print13x18') && side('print13x18') > side('print10x15') && side('screen') > side('email'));
  for (const bad of ['', 'toString', 0.5, null, undefined]) {
    assert.throws(() => quality(bad));
    assert.throws(() => side(bad));
  }
});
