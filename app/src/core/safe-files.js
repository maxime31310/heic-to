// Every write, move and comparison of a user's file goes through this module.
// The rule it exists to protect: nothing here can replace a file that already exists.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { constants, copyFile, link, lstat, mkdir, open, unlink, utimes } from 'node:fs/promises';
import path from 'node:path';

const MAX_NUMBERED_NAMES = 10_000;

export const pathKey = (p) => path.resolve(p).toLowerCase();

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function exists(file) {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error; // "cannot tell" must never be treated as "free to use"
  }
}

/** photo.jpg, photo (2).jpg, photo (3).jpg ... */
export function* numberedNames(stem, ext) {
  yield `${stem}${ext}`;
  for (let n = 2; n <= MAX_NUMBERED_NAMES; n++) yield `${stem} (${n})${ext}`;
}

async function removeQuietly(file) {
  try {
    await unlink(file);
  } catch {
    // A leftover temporary file is harmless; hiding the original error is not.
  }
}

/**
 * Give `from` a second name, `to`. Fails with EEXIST if `to` is taken.
 * Drives without hard links (exFAT, most USB sticks) get an exclusive copy instead.
 */
async function placeExclusively(from, to) {
  try {
    await link(from, to);
    return 'link';
  } catch (error) {
    if (error.code === 'EEXIST') throw error;
  }
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL);
  } catch (error) {
    // Anything but EEXIST can leave a partial copy that this call created.
    if (error.code !== 'EEXIST') await removeQuietly(to);
    throw error;
  }
  return 'copy';
}

/** Write bytes to a brand-new file, read them back, and return their hash. */
export async function writeNewFile(finalPath, bytes, modifiedAt) {
  const expected = sha256(bytes);
  const temp = path.join(path.dirname(finalPath), `.heic-converter-${randomUUID()}.tmp`);
  try {
    const handle = await open(temp, 'wx');
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (modifiedAt) await utimes(temp, modifiedAt, modifiedAt);
    await placeExclusively(temp, finalPath);
  } finally {
    await removeQuietly(temp);
  }
  if ((await hashFile(finalPath)) !== expected) {
    await removeQuietly(finalPath);
    throw new Error('The saved JPG did not match what was converted.');
  }
  return expected;
}

/**
 * Move a file to a path that must be free (EEXIST if it is not).
 * The original is removed only once the file at the destination is proven identical.
 */
export async function moveToNewPath(source, destination, expectedHash) {
  await placeExclusively(source, destination);
  try {
    if ((await hashFile(destination)) !== expectedHash) {
      throw new Error('The moved copy did not match the original.');
    }
    await unlink(source);
  } catch (error) {
    await removeQuietly(destination); // our own copy or second name; the original is still there
    throw error;
  }
}

/** Move a file into a folder without replacing anything there: a taken name gets a number. */
export async function moveIntoFolder(source, folder, expectedHash) {
  await mkdir(folder, { recursive: true });
  const { name: stem, ext } = path.parse(source);
  for (const name of numberedNames(stem, ext)) {
    const destination = path.join(folder, name);
    if (pathKey(destination) === pathKey(source)) {
      throw new Error('The archive folder is the folder this picture is already in.');
    }
    try {
      await moveToNewPath(source, destination, expectedHash);
      return destination;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('Too many files with the same name in the archive folder.');
}
