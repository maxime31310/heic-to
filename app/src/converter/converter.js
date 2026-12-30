// The only file that talks to heic-to. If a future version changes how it is called, change it here.
import { heicTo } from '../engine/heic-to.js';

/** Decode the finished JPG again, and notice when it is one flat colour. */
async function check(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(64, 64);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0, 64, 64);
    const { data } = context.getImageData(0, 0, 64, 64);
    return { blank: data.every((value, i) => Math.abs(value - data[i % 4]) <= 2) };
  } finally {
    bitmap.close();
  }
}

async function encode(heic, { quality, maxSide }) {
  const type = 'image/jpeg';
  if (maxSide) {
    const bitmap = await heicTo({ blob: heic, type: 'bitmap' });
    try {
      const scale = maxSide / Math.max(bitmap.width, bitmap.height);
      if (scale < 1) {
        const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return { blob: await canvas.convertToBlob({ type, quality }), resized: true };
      }
    } finally {
      bitmap.close();
    }
  }
  return { blob: await heicTo({ blob: heic, type, quality }), resized: false };
}

window.host.onRun(async ({ id, heic, options }) => {
  try {
    const { blob, resized } = await encode(new Blob([heic]), options);
    const { blank } = await check(blob);
    window.host.done({ id, jpeg: new Uint8Array(await blob.arrayBuffer()), blank, resized });
  } catch (error) {
    window.host.done({ id, error: String(error?.message ?? error ?? 'unknown error') });
  }
});
