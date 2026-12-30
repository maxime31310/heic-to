// "Convert HEIC to JPG" in the Windows right-click menu, for folders, the empty space inside a
// folder, and HEIC pictures. Only for the current user, so it needs no administrator rights.
// Windows 11 shows these in the full menu only: Shift + right-click, or "Show more options".
// Its short menu accepts only signed, installed apps, but its "Open with" list takes any app, so
// HEIC pictures are offered there too. The app that normally opens them stays the same.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const LABEL = 'Convert HEIC to JPG';
const PLACES = ['Directory', 'Directory\\Background', 'SystemFileAssociations\\.heic', 'SystemFileAssociations\\.heif'];
const OPEN_WITH = 'HeicConverter.Picture';
const OPEN_WITH_TYPES = ['.heic', '.heif'];
const CLASSES = 'HKCU\\Software\\Classes';
const ARGUMENT = '--convert=';

const regExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
const reg = (...args) => promisify(execFile)(regExe, args, { windowsHide: true });

// %V is the folder whose empty space was clicked; %1 is the folder or picture itself.
const commandFor = (exe, place) => `"${exe}" "${ARGUMENT}${place === 'Directory\\Background' ? '%V' : '%1'}"`;
const entriesFor = (exe, root) => [
  ...PLACES.map((place) => ({ key: `${root}\\${place}\\shell\\HeicConverter`, command: commandFor(exe, place) })),
  { key: `${root}\\${OPEN_WITH}\\shell\\open`, command: commandFor(exe) },
];
const openWithLists = (root) => OPEN_WITH_TYPES.map((type) => `${root}\\${type}\\OpenWithProgids`);

/** On only if every entry starts this exact copy of the app. */
export async function isRightClickOn(exe, root = CLASSES) {
  try {
    for (const { key, command } of entriesFor(exe, root)) await reg('query', `${key}\\command`, '/f', command, '/d', '/e');
    for (const list of openWithLists(root)) await reg('query', list, '/v', OPEN_WITH);
    return true;
  } catch {
    return false;
  }
}

export async function setRightClick(on, exe, root = CLASSES) {
  for (const { key, command } of entriesFor(exe, root)) {
    if (on) {
      await reg('add', key, '/ve', '/d', LABEL, '/f');
      await reg('add', key, '/v', 'Icon', '/d', exe, '/f');
      await reg('add', `${key}\\command`, '/ve', '/d', command, '/f');
    } else {
      await reg('delete', key, '/f').catch(() => {}); // already gone
    }
  }
  // These lists belong to Windows and other apps too, so only our own line is ever removed.
  for (const list of openWithLists(root)) {
    if (on) await reg('add', list, '/v', OPEN_WITH, '/d', '', '/f');
    else await reg('delete', list, '/v', OPEN_WITH, '/f').catch(() => {});
  }
  if (!on) await reg('delete', `${root}\\${OPEN_WITH}`, '/f').catch(() => {});
  if ((await isRightClickOn(exe, root)) !== on) throw new Error('Windows did not accept the change to the right-click menu.');
}

/** The files and folders Windows passed on the command line. */
export const requestedPaths = (argv) =>
  argv
    .filter((argument) => argument.startsWith(ARGUMENT))
    .map((argument) => argument.slice(ARGUMENT.length))
    .filter((file) => path.isAbsolute(file));
