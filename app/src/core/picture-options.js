// The quality and size choices. The page sends names; anything not listed here is refused.
const QUALITY = { best: 0.98, high: 0.92, small: 0.75 }; // JPG quality, 0 to 1
// Longest side in pixels. Prints are at 300 dots per inch, the usual for photos.
const MAX_SIDE = {
  full: null,
  a4: 3508,
  print13x18: 2126,
  print10x15: 1772,
  screen: 1920, // Full HD
  email: 1200,
};

export const DEFAULT_QUALITY = 'high';

const lookUp = (choices, name, what) => {
  if (typeof name !== 'string' || !Object.hasOwn(choices, name)) throw new Error(`Unknown picture ${what}.`);
  return choices[name];
};

export const isQuality = (name) => typeof name === 'string' && Object.hasOwn(QUALITY, name);

export const pictureOptions = ({ quality, size }) => ({
  quality: lookUp(QUALITY, quality, 'quality'),
  maxSide: lookUp(MAX_SIDE, size, 'size'),
});
