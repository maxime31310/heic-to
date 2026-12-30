// "Convert HEIC to JPG" in the Windows right-click menu, for folders and HEIC pictures.
// Only for the current user, so it needs no administrator rights.
// Windows 11 lists it under "Show more options".
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const LABEL = 'Convert HEIC to JPG';
const PLACES = ['Directory', 'SystemFileAssociations\\.heic', 'SystemFileAssociations\\.heif'];
const CLASSES = 'HKCU\\Software\\Classes';
const ARGUMENT = '--convert=';

const regExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
const reg = (...args) => promisify(execFile)(regExe, args, { windowsHide: true });

const keysIn = (root) => PLACES.map((place) => `${root}\\${place}\\shell\\HeicConverter`);
const commandFor = (exe) => `"${exe}" "${ARGUMENT}%1"`;

/** On only if every entry starts this exact copy of the app. */
export async function isRightClickOn(exe, root = CLASSES) {
  try {
    for (const key of keysIn(root)) await reg('query', `${key}\\command`, '/f', commandFor(exe), '/d', '/e');
    return true;
  } catch {
    return false;
  }
}

export async function setRightClick(on, exe, root = CLASSES) {
  for (const key of keysIn(root)) {
    if (on) {
      await reg('add', key, '/ve', '/d', LABEL, '/f');
      await reg('add', key, '/v', 'Icon', '/d', exe, '/f');
      await reg('add', `${key}\\command`, '/ve', '/d', commandFor(exe), '/f');
    } else {
      await reg('delete', key, '/f').catch(() => {}); // already gone
    }
  }
  if ((await isRightClickOn(exe, root)) !== on) throw new Error('Windows did not accept the change to the right-click menu.');
}

/** The files and folders Windows passed on the command line. */
export const requestedPaths = (argv) =>
  argv
    .filter((argument) => argument.startsWith(ARGUMENT))
    .map((argument) => argument.slice(ARGUMENT.length))
    .filter((file) => path.isAbsolute(file));
