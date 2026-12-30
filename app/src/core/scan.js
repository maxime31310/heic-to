import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathKey } from './safe-files.js';

const HEIC_EXTENSIONS = new Set(['.heic', '.heif']);
const SYSTEM_FOLDERS = new Set(['$recycle.bin', 'system volume information']);

export const isHeicName = (name) => HEIC_EXTENSIONS.has(path.extname(name).toLowerCase());

const isInside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

/**
 * Find HEIC pictures in the given files and folders, including subfolders. Read-only.
 * Links and junctions are not followed, so a scan cannot loop or wander off elsewhere.
 * `excludeFolder` (the archive) is skipped unless it was itself given.
 */
export async function scan(inputs, { excludeFolder = null } = {}) {
  const files = new Map();
  const problems = [];
  let excluded = false;
  let ignored = 0;

  const add = (file, archiveSubfolder) => {
    const key = pathKey(file);
    if (!files.has(key)) files.set(key, { path: file, archiveSubfolder });
  };

  async function walk(folder, archiveSubfolder, mayExclude) {
    if (mayExclude && pathKey(folder) === pathKey(excludeFolder)) {
      excluded = true;
      return;
    }
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      problems.push({ path: folder, message: `This folder could not be opened (${error.code}).` });
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (SYSTEM_FOLDERS.has(entry.name.toLowerCase())) continue;
        await walk(full, path.join(archiveSubfolder, entry.name), mayExclude);
      } else if (entry.isFile() && isHeicName(entry.name)) {
        add(full, archiveSubfolder);
      }
    }
  }

  for (const input of inputs) {
    const full = path.resolve(input);
    try {
      const info = await stat(full);
      if (info.isDirectory()) {
        const mayExclude = Boolean(excludeFolder) && !isInside(full, excludeFolder);
        await walk(full, path.basename(full), mayExclude);
      } else if (info.isFile() && isHeicName(full)) {
        add(full, '');
      } else {
        ignored++;
      }
    } catch (error) {
      problems.push({ path: full, message: `This could not be opened (${error.code}).` });
    }
  }
  return { files: [...files.values()], problems, excluded, ignored };
}
