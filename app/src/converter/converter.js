// The only file that talks to heic-to. If a future version changes how it is called, change it here.
import { heicTo } from '../engine/heic-to.js';

const JPEG_QUALITY = 0.92;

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

window.host.onRun(async ({ id, heic }) => {
  try {
    const blob = await heicTo({ blob: new Blob([heic]), type: 'image/jpeg', quality: JPEG_QUALITY });
    const { blank } = await check(blob);
    window.host.done({ id, jpeg: new Uint8Array(await blob.arrayBuffer()), blank });
  } catch (error) {
    window.host.done({ id, error: String(error?.message ?? error ?? 'unknown error') });
  }
});
