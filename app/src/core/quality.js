// JPG quality choices, from 0 to 1. The page shows these by name; anything else is refused.
const QUALITY = { best: 0.98, high: 0.92, small: 0.75 };

export const DEFAULT_QUALITY = 'high';

export const isQuality = (name) => typeof name === 'string' && Object.hasOwn(QUALITY, name);

export function qualityValue(name) {
  if (!isQuality(name)) throw new Error('Unknown picture quality.');
  return QUALITY[name];
}
