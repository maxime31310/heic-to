// Remembers what was archived, so the latest archiving can be undone, even after a restart.
// One line per moved picture, written as each move finishes.
import { appendFile, readFile, rename, writeFile } from 'node:fs/promises';

export function openArchiveRecord(file) {
  async function all() {
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    return text.split('\n').flatMap((line) => {
      try {
        const entry = JSON.parse(line);
        const complete = ['batch', 'folder', 'source', 'destination', 'hash'].every((key) => typeof entry[key] === 'string');
        return complete ? [entry] : [];
      } catch {
        return []; // blank, or cut short when the computer switched off
      }
    });
  }

  return {
    add: (entry) => appendFile(file, `\n${JSON.stringify(entry)}`),

    /** The pictures from the most recent archiving that have not been put back. */
    async latest() {
      const entries = await all();
      return entries.filter((entry) => entry.batch === entries.at(-1).batch);
    },

    async forget(done) {
      const gone = new Set(done.map((entry) => entry.destination));
      const left = (await all()).filter((entry) => !gone.has(entry.destination));
      await writeFile(`${file}.new`, left.map((entry) => JSON.stringify(entry)).join('\n'));
      await rename(`${file}.new`, file);
    },
  };
}
