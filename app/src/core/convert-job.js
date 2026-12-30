import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { addMetadata, inspectJpeg, readHeifMetadata } from './metadata.js';
import { exists, numberedNames, pathKey, sha256, writeNewFile } from './safe-files.js';

const FRIENDLY_ERRORS = {
  ENOSPC: 'The drive is full.',
  EACCES: 'Windows did not allow access to this file or folder.',
  EPERM: 'Windows did not allow access to this file or folder.',
  EROFS: 'This drive is read-only.',
  EBUSY: 'Another program is using this file.',
  ENOENT: 'The file or folder is no longer there.',
};

export const explain = (error) =>
  FRIENDLY_ERRORS[error?.code] ?? String(error?.message || error || 'Unknown problem.');

function withMetadata(heic, jpeg) {
  let metadata;
  try {
    metadata = readHeifMetadata(heic);
  } catch {
    return { jpeg, warning: 'The date, location and colour details could not be read, so the JPG does not have them.' };
  }
  try {
    return { jpeg: addMetadata(jpeg, metadata), warning: null, hasDetails: Boolean(metadata.exif) };
  } catch {
    return { jpeg, warning: 'The date, location and colour details could not be copied to the JPG.' };
  }
}

/**
 * Convert pictures to JPG. Never touches the HEIC files.
 *
 * files         from scan()
 * outputFolder  null = next to each original, otherwise one folder for everything
 * onExisting    'skip' | 'number': what to do when a JPG with that name was already there
 * convert       async (heicBytes) => { jpeg, blank, resized }
 *
 * Each result has a status: converted, skipped, failed or cancelled. A converted one has a
 * receipt: proof of exactly which bytes went in and came out, needed later by originals.js.
 * Its details (sizes, whether it had a date and so on) are only for showing to the user.
 */
export async function convertAll({ files, outputFolder, onExisting, convert, concurrency = 1, signal, onProgress }) {
  if (!['skip', 'number'].includes(onExisting)) throw new Error('Unknown choice for existing JPGs');
  if (outputFolder) await mkdir(outputFolder, { recursive: true });

  const results = new Array(files.length);
  const claimed = new Set(); // names used by this run, so two IMG_0001s never compete
  let next = 0;
  let done = 0;

  const target = (file) => ({
    folder: outputFolder ?? path.dirname(file.path),
    stem: path.parse(file.path).name,
  });

  const alreadyThere = (name) => ({
    status: 'skipped',
    message: `${name} already exists, so it was left as it is.`,
  });

  async function save(file, bytes, modifiedAt) {
    const { folder, stem } = target(file);
    for (const name of numberedNames(stem, '.jpg')) {
      const output = path.join(folder, name);
      const key = pathKey(output);
      if (claimed.has(key)) continue;
      claimed.add(key);
      try {
        return { output, outputHash: await writeNewFile(output, bytes, modifiedAt) };
      } catch (error) {
        if (error.code !== 'EEXIST') {
          claimed.delete(key);
          throw error;
        }
        if (onExisting === 'skip') return { existing: name };
      }
    }
    throw new Error('Too many files with the same name.');
  }

  async function convertOne(file) {
    const { folder, stem } = target(file);
    const plain = path.join(folder, `${stem}.jpg`);
    if (onExisting === 'skip' && !claimed.has(pathKey(plain)) && (await exists(plain)) && !claimed.has(pathKey(plain))) {
      return alreadyThere(`${stem}.jpg`);
    }
    const info = await stat(file.path);
    const heic = await readFile(file.path);
    if (heic.length === 0) throw new Error('The file is empty.');
    if (heic[0] === 0xff && heic[1] === 0xd8) {
      throw new Error('This is already a JPG, only named .heic. Rename it to .jpg to use it.');
    }
    const converted = await convert(heic);
    const { jpeg, warning, hasDetails = false } = withMetadata(heic, Buffer.from(converted.jpeg));
    const { width, height } = inspectJpeg(jpeg);

    const saved = await save(file, jpeg, info.mtime);
    if (saved.existing) return alreadyThere(saved.existing);

    const warnings = [];
    if (warning) warnings.push(warning);
    if (converted.blank) warnings.push('The picture is one flat colour. Please check it.');
    return {
      status: 'converted',
      output: saved.output,
      warnings,
      resized: Boolean(converted.resized),
      details: { heicBytes: heic.length, jpgBytes: jpeg.length, width, height, hasDetails },
      receipt: { sourceHash: sha256(heic), output: saved.output, outputHash: saved.outputHash },
    };
  }

  async function worker() {
    while (next < files.length) {
      const index = next++;
      const file = files[index];
      let result;
      if (signal?.aborted) {
        result = { status: 'cancelled', message: 'Stopped before this picture.' };
      } else {
        try {
          result = await convertOne(file);
        } catch (error) {
          result = { status: 'failed', message: explain(error) };
        }
      }
      results[index] = { source: file.path, archiveSubfolder: file.archiveSubfolder, warnings: [], ...result };
      done++;
      onProgress?.({ done, total: files.length, last: results[index] });
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return results;
}
