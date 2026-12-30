import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_QUALITY, isQuality, qualityValue } from '../../src/core/quality.js';

test('quality choices are ordered, and unknown ones are refused', () => {
  assert.ok(isQuality(DEFAULT_QUALITY));
  assert.ok(qualityValue('best') > qualityValue('high'));
  assert.ok(qualityValue('high') > qualityValue('small'));
  for (const bad of ['', 'toString', 0.5, null, undefined]) assert.throws(() => qualityValue(bad));
});
