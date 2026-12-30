// What happens to the HEIC files afterwards. This is the only code that removes them.
import path from 'node:path';
import { explain } from './convert-job.js';
import { mkdir } from 'node:fs/promises';
import { exists, hashFile, moveIntoFolder, moveToNewPath } from './safe-files.js';

/** Only a clean, confirmed conversion qualifies. Anything with a warning stays put. */
export const canRemoveOriginal = (result) =>
  result.status === 'converted' && result.warnings.length === 0 && Boolean(result.receipt);

/** A resized JPG has less detail, so its HEIC is the only full-size copy: archive it, never bin it. */
export const canBinOriginal = (result) => canRemoveOriginal(result) && !result.resized;

/** Check again, right before touching the HEIC, that both files are still what they were. */
async function confirmStillSafe({ source, receipt }) {
  if (!(await exists(receipt.output))) throw new Error('Its JPG is no longer there, so the HEIC was kept.');
  if ((await hashFile(receipt.output)) !== receipt.outputHash) {
    throw new Error('Its JPG was changed after converting, so the HEIC was kept.');
  }
  if ((await hashFile(source)) !== receipt.sourceHash) {
    throw new Error('The HEIC was changed after converting, so it was kept.');
  }
}

async function removeEach(eligible, onProgress, remove) {
  const outcomes = [];
  for (const result of eligible) {
    try {
      await confirmStillSafe(result);
      const destination = await remove(result);
      outcomes.push({ source: result.source, ok: true, destination });
    } catch (error) {
      outcomes.push({ source: result.source, ok: false, message: explain(error) });
    }
    onProgress?.({ done: outcomes.length, total: eligible.length });
  }
  return outcomes;
}

/**
 * Move originals into `folder`, keeping the subfolders they came from.
 * `onMoved` hears about each move as it happens, so that it can be undone.
 */
export const archiveOriginals = (results, folder, onProgress, onMoved) =>
  removeEach(results.filter(canRemoveOriginal), onProgress, async ({ source, archiveSubfolder, receipt }) => {
    const hash = receipt.sourceHash;
    const destination = await moveIntoFolder(source, path.join(folder, archiveSubfolder), hash);
    await onMoved?.({ source, destination, hash });
    return destination;
  });

/** Undo archiving: put each file back at exactly the path it came from, if that is still free. */
export async function restoreOriginals(entries, onProgress) {
  const outcomes = [];
  for (const entry of entries) {
    const { source, destination, hash } = entry;
    try {
      if (!(await exists(destination))) throw new Error('It is no longer in the archive.');
      await mkdir(path.dirname(source), { recursive: true });
      await moveToNewPath(destination, source, hash);
      outcomes.push({ entry, ok: true });
    } catch (error) {
      const message = error.code === 'EEXIST' ? 'Another file now has its old place, so it was left in the archive.' : explain(error);
      outcomes.push({ entry, ok: false, message });
    }
    onProgress?.({ done: outcomes.length, total: entries.length });
  }
  return outcomes;
}

/** `trash` must send a file to the Recycle Bin or throw. It must never delete permanently. */
export const binOriginals = (results, trash, onProgress) =>
  removeEach(results.filter(canBinOriginal), onProgress, async (result) => {
    await trash(result.source);
    if (await exists(result.source)) throw new Error('Windows did not move it to the Recycle Bin.');
    return null;
  });
