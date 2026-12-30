// heic-to converts pixels only. This module carries over what it leaves behind:
// EXIF (date taken, camera, location) and the ICC colour profile.
// Formats: ISO/IEC 23008-12 (HEIF), ISO/IEC 14496-12 (boxes), Exif 2.32, ICC.1 Annex B.

const MAX_SEGMENT_PAYLOAD = 65_533;
const EXIF_HEADER = Buffer.from('Exif\0\0', 'latin1');
const ICC_HEADER = Buffer.from('ICC_PROFILE\0', 'latin1');

function* boxes(buf, start, end) {
  let pos = start;
  while (pos + 8 <= end) {
    let size = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    let header = 8;
    if (size === 1) {
      size = Number(buf.readBigUInt64BE(pos + 8));
      header = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < header || pos + size > end) throw new Error(`Damaged ${type} box`);
    yield { type, start: pos + header, end: pos + size };
    pos += size;
  }
}

const childrenOf = (buf, box, skip = 0) => [...boxes(buf, box.start + skip, box.end)];
const find = (list, type) => list.find((box) => box.type === type);

class Reader {
  constructor(buf, pos) {
    this.buf = buf;
    this.pos = pos;
  }
  uint(size) {
    if (size === 0) return 0;
    const value = size === 8 ? Number(this.buf.readBigUInt64BE(this.pos)) : this.buf.readUIntBE(this.pos, size);
    this.pos += size;
    return value;
  }
}

function readItemTypes(buf, iinf) {
  const wide = buf[iinf.start] !== 0;
  const types = new Map();
  for (const infe of childrenOf(buf, iinf, wide ? 8 : 6)) {
    const version = buf[infe.start];
    if (infe.type !== 'infe' || version < 2) continue;
    const idSize = version === 2 ? 2 : 4;
    const id = buf.readUIntBE(infe.start + 4, idSize);
    const typeAt = infe.start + 4 + idSize + 2;
    types.set(id, buf.toString('latin1', typeAt, typeAt + 4));
  }
  return types;
}

function readItemLocations(buf, iloc) {
  const r = new Reader(buf, iloc.start);
  const version = r.uint(1);
  r.uint(3);
  const sizes = r.uint(2);
  const offsetSize = sizes >> 12;
  const lengthSize = (sizes >> 8) & 15;
  const baseSize = (sizes >> 4) & 15;
  const indexSize = version > 0 ? sizes & 15 : 0;
  const idSize = version < 2 ? 2 : 4;
  const locations = new Map();
  for (let count = r.uint(idSize); count > 0; count--) {
    const id = r.uint(idSize);
    const method = version > 0 ? r.uint(2) & 15 : 0;
    r.uint(2); // data reference index
    const base = r.uint(baseSize);
    const extents = [];
    for (let n = r.uint(2); n > 0; n--) {
      r.uint(indexSize);
      const offset = base + r.uint(offsetSize);
      extents.push({ offset, length: r.uint(lengthSize) });
    }
    locations.set(id, { method, extents });
  }
  return locations;
}

function readItem(buf, location, idat) {
  if (!location || location.method > 1) return null;
  if (location.method === 1 && !idat) return null;
  const start = location.method === 1 ? idat.start : 0;
  const end = location.method === 1 ? idat.end : buf.length;
  return Buffer.concat(
    location.extents.map(({ offset, length }) => {
      const from = start + offset;
      const to = length === 0 ? end : from + length;
      if (to > end) throw new Error('An item points outside the file');
      return buf.subarray(from, to);
    })
  );
}

/** Item ids that describe `target`, from the "cdsc" references. */
function describers(buf, iref, target) {
  const ids = new Set();
  if (!iref) return ids;
  const idSize = buf[iref.start] === 0 ? 2 : 4;
  for (const ref of childrenOf(buf, iref, 4)) {
    if (ref.type !== 'cdsc') continue;
    const r = new Reader(buf, ref.start);
    const from = r.uint(idSize);
    for (let n = r.uint(2); n > 0; n--) if (r.uint(idSize) === target) ids.add(from);
  }
  return ids;
}

function readIcc(buf, iprp, primary) {
  if (!iprp) return null;
  const parts = childrenOf(buf, iprp);
  const ipco = find(parts, 'ipco');
  if (!ipco) return null;
  const properties = childrenOf(buf, ipco);
  for (const ipma of parts.filter((box) => box.type === 'ipma')) {
    const r = new Reader(buf, ipma.start);
    const version = r.uint(1);
    const wideIndex = (r.uint(3) & 1) === 1;
    for (let entries = r.uint(4); entries > 0; entries--) {
      const id = r.uint(version < 1 ? 2 : 4);
      for (let n = r.uint(1); n > 0; n--) {
        const index = wideIndex ? r.uint(2) & 0x7fff : r.uint(1) & 0x7f;
        const property = properties[index - 1];
        if (id !== primary || property?.type !== 'colr') continue;
        const kind = buf.toString('latin1', property.start, property.start + 4);
        if (kind === 'prof' || kind === 'rICC') return buf.subarray(property.start + 4, property.end);
      }
    }
  }
  return null;
}

/** Returns { exif: TIFF bytes | null, icc: bytes | null }. Throws if the file cannot be understood. */
export function readHeifMetadata(buf) {
  const meta = find([...boxes(buf, 0, buf.length)], 'meta');
  if (!meta) throw new Error('No meta box');
  const parts = childrenOf(buf, meta, 4);
  const pitm = find(parts, 'pitm');
  const iinf = find(parts, 'iinf');
  const iloc = find(parts, 'iloc');
  if (!pitm || !iinf || !iloc) throw new Error('Incomplete meta box');

  const primary = buf.readUIntBE(pitm.start + 4, buf[pitm.start] === 0 ? 2 : 4);
  const exifIds = [...readItemTypes(buf, iinf)].filter(([, type]) => type === 'Exif').map(([id]) => id);
  const linked = describers(buf, find(parts, 'iref'), primary);
  const exifId = exifIds.find((id) => linked.has(id)) ?? exifIds[0];

  let exif = null;
  if (exifId !== undefined) {
    const item = readItem(buf, readItemLocations(buf, iloc).get(exifId), find(parts, 'idat'));
    if (!item || item.length < 12) throw new Error('Unreadable EXIF item');
    exif = item.subarray(4 + item.readUInt32BE(0));
  }
  return { exif, icc: readIcc(buf, find(parts, 'iprp'), primary) };
}

/**
 * The converter has already turned the picture the right way up, so the copied
 * EXIF must say "normal", or viewers would turn it a second time. The embedded
 * thumbnail is dropped for the same reason. The size in pixels is brought up to
 * date, where there is one. All other details stay untouched.
 */
export function uprightExif(tiff, size) {
  const out = Buffer.from(tiff);
  const order = out.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') throw new Error('Not an EXIF block');
  const little = order === 'II';
  const u16 = (at) => (little ? out.readUInt16LE(at) : out.readUInt16BE(at));
  const u32 = (at) => (little ? out.readUInt32LE(at) : out.readUInt32BE(at));
  if (u16(2) !== 42) throw new Error('Not an EXIF block');
  const set = (entry, value) => {
    const long = u16(entry + 2) === 4;
    if (little) long ? out.writeUInt32LE(value, entry + 8) : out.writeUInt16LE(value, entry + 8);
    else long ? out.writeUInt32BE(value, entry + 8) : out.writeUInt16BE(value, entry + 8);
  };
  const ifd = u32(4);
  const count = u16(ifd);
  let details = 0; // the Exif sub-block, which holds the size
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (u16(entry) === 0x0112) set(entry, 1);
    if (u16(entry) === 0x8769) details = u32(entry + 8);
  }
  out.writeUInt32BE(0, ifd + 2 + count * 12);
  if (size && details && details + 2 <= out.length) {
    const end = Math.min(details + 2 + u16(details) * 12, out.length - 11);
    for (let entry = details + 2; entry < end; entry += 12) {
      if (u16(entry) === 0xa002) set(entry, size.width);
      if (u16(entry) === 0xa003) set(entry, size.height);
    }
  }
  return out;
}

function segment(marker, payload) {
  const head = Buffer.alloc(4);
  head.writeUInt8(0xff, 0);
  head.writeUInt8(marker, 1);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function* jpegSegments(jpeg) {
  if (jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8) throw new Error('Not a JPG');
  let pos = 2;
  while (pos + 4 <= jpeg.length) {
    if (jpeg[pos] !== 0xff) throw new Error('Damaged JPG');
    const marker = jpeg[pos + 1];
    const end = pos + 2 + jpeg.readUInt16BE(pos + 2);
    if (end > jpeg.length) throw new Error('Damaged JPG');
    yield { marker, start: pos, body: pos + 4, end };
    if (marker === 0xda) return;
    pos = end;
  }
  throw new Error('Damaged JPG');
}

/** Check a JPG is structurally complete and return its size in pixels. */
export function inspectJpeg(jpeg) {
  let size = null;
  for (const { marker, body } of jpegSegments(jpeg)) {
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      size = { height: jpeg.readUInt16BE(body + 1), width: jpeg.readUInt16BE(body + 3) };
    }
  }
  if (!size || !size.width || !size.height) throw new Error('The JPG has no picture in it');
  if (jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9) throw new Error('The JPG is cut short');
  return size;
}

/** Return a new JPG with the given EXIF and colour profile. Picture data is copied as is. */
export function addMetadata(jpeg, { exif, icc }) {
  const added = [];
  if (exif) {
    const payload = Buffer.concat([EXIF_HEADER, uprightExif(exif, inspectJpeg(jpeg))]);
    if (payload.length > MAX_SEGMENT_PAYLOAD) throw new Error('EXIF is too large for a JPG');
    added.push(segment(0xe1, payload));
  }
  if (icc) {
    const room = MAX_SEGMENT_PAYLOAD - ICC_HEADER.length - 2;
    const total = Math.ceil(icc.length / room);
    if (total > 255) throw new Error('Colour profile is too large for a JPG');
    for (let i = 0; i < total; i++) {
      const chunk = icc.subarray(i * room, (i + 1) * room);
      added.push(segment(0xe2, Buffer.concat([ICC_HEADER, Buffer.from([i + 1, total]), chunk])));
    }
  }
  const kept = [];
  let rest = null;
  for (const { marker, start, body, end } of jpegSegments(jpeg)) {
    if (marker === 0xda) {
      rest = jpeg.subarray(start);
      break;
    }
    const isOldExif = exif && marker === 0xe1 && jpeg.subarray(body, body + 6).equals(EXIF_HEADER);
    const isOldIcc = icc && marker === 0xe2 && jpeg.subarray(body, body + 12).equals(ICC_HEADER);
    if (!isOldExif && !isOldIcc) kept.push({ marker, bytes: jpeg.subarray(start, end) });
  }
  const jfif = kept[0]?.marker === 0xe0 ? [kept.shift().bytes] : [];
  return Buffer.concat([jpeg.subarray(0, 2), ...jfif, ...added, ...kept.map((k) => k.bytes), rest]);
}
