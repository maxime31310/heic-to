// What happens to the HEIC files afterwards. This is the only code that removes them.
import path from 'node:path';
import { explain } from './convert-job.js';
import { exists, hashFile, moveIntoFolder } from './safe-files.js';

/** Only a clean, confirmed conversion qualifies. Anything with a warning stays put. */
export const canRemoveOriginal = (result) =>
  result.status === 'converted' && result.warnings.length === 0 && Boolean(result.receipt);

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

async function removeEach(results, onProgress, remove) {
  const eligible = results.filter(canRemoveOriginal);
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

/** Move originals into `folder`, keeping the subfolders they came from. */
export const archiveOriginals = (results, folder, onProgress) =>
  removeEach(results, onProgress, (result) =>
    moveIntoFolder(result.source, path.join(folder, result.archiveSubfolder), result.receipt.sourceHash)
  );

/** `trash` must send a file to the Recycle Bin or throw. It must never delete permanently. */
export const binOriginals = (results, trash, onProgress) =>
  removeEach(results, onProgress, async (result) => {
    await trash(result.source);
    if (await exists(result.source)) throw new Error('Windows did not move it to the Recycle Bin.');
    return null;
  });
