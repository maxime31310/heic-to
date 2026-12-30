import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function tempFolder(t) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'heic-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

export async function put(folder, name, content = name) {
  const file = path.join(folder, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

// Smallest thing that is structurally a JPG: SOI, APP0, SOF0 (8x4 pixels), SOS, data, EOI.
export const tinyJpeg = (data = 'pixels') =>
  Buffer.concat([
    Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'),
    Buffer.from('ffc0000b080004000801011100', 'hex'),
    Buffer.from('ffda0008010100003f00', 'hex'),
    Buffer.from(data),
    Buffer.from('ffd9', 'hex'),
  ]);

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
};
const full = (version, flags = 0) => u32((version << 24) | flags);

/** TIFF block with one entry, Orientation, followed by a pointer to a thumbnail. */
export function tinyExif(orientation = 6, little = false) {
  const b = Buffer.alloc(26);
  b.write(little ? 'II' : 'MM', 0, 'latin1');
  const w16 = (v, at) => (little ? b.writeUInt16LE(v, at) : b.writeUInt16BE(v, at));
  const w32 = (v, at) => (little ? b.writeUInt32LE(v, at) : b.writeUInt32BE(v, at));
  w16(42, 2); w32(8, 4); w16(1, 8);
  w16(0x0112, 10); w16(3, 12); w32(1, 14); w16(orientation, 18);
  w32(999, 22);
  return b;
}

/** HEIF container with a primary image (id 1), and optional EXIF (id 2) and colour profile. */
export function tinyHeic({ exif = null, icc = null } = {}) {
  const ftyp = box('ftyp', Buffer.from('heic\0\0\0\0mif1', 'latin1'));
  const infe = (id, type) => box('infe', full(2), u16(id), u16(0), Buffer.from(`${type}\0`, 'latin1'));
  const item = exif && Buffer.concat([u32(6), Buffer.from('Exif\0\0', 'latin1'), exif]);
  const build = (offset) =>
    box(
      'meta',
      full(0),
      box('pitm', full(0), u16(1)),
      box('iinf', full(0), u16(exif ? 2 : 1), infe(1, 'hvc1'), ...(exif ? [infe(2, 'Exif')] : [])),
      box('iref', full(0), ...(exif ? [box('cdsc', u16(2), u16(1), u16(1))] : [])),
      box('iloc', full(0), u16(0x4400), u16(exif ? 1 : 0), ...(exif ? [u16(2), u16(0), u16(1), u32(offset), u32(item.length)] : [])),
      box(
        'iprp',
        box('ipco', ...(icc ? [box('colr', Buffer.from('prof'), icc)] : [])),
        box('ipma', full(0), u32(1), u16(1), Buffer.from(icc ? [1, 1] : [0]))
      )
    );
  const offset = ftyp.length + build(0).length + 8;
  return Buffer.concat([ftyp, build(offset), box('mdat', item ?? Buffer.from('x'))]);
}
