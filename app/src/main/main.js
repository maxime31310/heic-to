import { app, BrowserWindow, dialog, ipcMain, screen, session, shell } from 'electron';
import { appendFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openArchiveRecord } from '../core/archive-record.js';
import { convertAll, explain } from '../core/convert-job.js';
import { archiveOriginals, binOriginals, canBinOriginal, canRemoveOriginal, restoreOriginals } from '../core/originals.js';
import { DEFAULT_QUALITY, isQuality, pictureOptions } from '../core/picture-options.js';
import { isRightClickOn, requestedPaths, setRightClick } from '../core/right-click.js';
import { exists } from '../core/safe-files.js';
import { scan } from '../core/scan.js';
import { ConverterPool } from './converter-pool.js';
import { APP_URL, blockNetwork, registerScheme, serveApp } from './offline.js';
import { openSettings } from './settings.js';

const APP_ROOT = app.getAppPath();
const inApp = (...parts) => path.join(APP_ROOT, ...parts);
const parallel = Math.min(4, Math.max(1, Math.floor(os.availableParallelism() / 2)));

registerScheme();

// Pictures sent from the right-click menu, waiting for the page to ask for them.
const requested = requestedPaths(process.argv);
// If the app is already open, this hands them to that window and closes this one.
if (!app.requestSingleInstanceLock({ paths: requested })) app.quit();

let window;
let pool;
let settings;
let archived;

// The page never sends file paths to act on, only choices. What gets converted, archived or
// binned is always this list, which the main process built itself.
let files = [];
let results = [];
let busy = null; // null | 'scanning' | 'converting' | 'originals'
let stop = null;

const send = (channel, payload) => {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
};

async function log(event, items) {
  const at = new Date().toISOString();
  const lines = items.map((item) => `${JSON.stringify({ at, event, ...item })}\n`).join('');
  try {
    await appendFile(path.join(app.getPath('userData'), 'history.jsonl'), lines);
  } catch (error) {
    console.error('History could not be saved:', error.message);
  }
}

async function exclusively(state, work) {
  if (busy) throw new Error('Please wait for the current step to finish.');
  busy = state;
  try {
    return await work();
  } finally {
    busy = null;
  }
}

async function pickFolder(settingKey, title) {
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title,
    defaultPath: settings.get(settingKey) ?? undefined,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths[0]) return null;
  return filePaths[0];
}

async function addPaths(paths) {
  return exclusively('scanning', async () => {
    const found = await scan([...files.map((file) => file.path), ...paths], {
      excludeFolder: settings.get('archiveFolder'),
    });
    // Files already listed keep the archive subfolder from when they were first added.
    const known = new Map(files.map((file) => [file.path, file]));
    files = found.files.map((file) => known.get(file.path) ?? file);
    results = [];
    return {
      count: files.length,
      folders: new Set(files.map((file) => path.dirname(file.path))).size,
      problems: found.problems,
      excluded: found.excluded,
      ignored: found.ignored,
    };
  });
}

const summary = () => ({
  converted: results.filter((r) => r.status === 'converted').length,
  removable: results.filter(canRemoveOriginal).length,
  binnable: results.filter(canBinOriginal).length,
  skipped: results.filter((r) => r.status === 'skipped').length,
  failed: results.filter((r) => r.status === 'failed').length,
  cancelled: results.filter((r) => r.status === 'cancelled').length,
  notes: results
    .filter((r) => r.status === 'failed' || r.status === 'skipped' || r.warnings.length)
    .map((r) => ({ path: r.source, status: r.status, message: r.message ?? r.warnings.join(' ') })),
});

const handlers = {
  'app:state': async () => ({
    requested: requested.length > 0,
    // Only the built app has a lasting address that Windows can start.
    rightClick: app.isPackaged ? await isRightClickOn(process.execPath) : null,
    outputFolder: settings.get('outputFolder'),
    quality: isQuality(settings.get('quality')) ? settings.get('quality') : DEFAULT_QUALITY,
  }),

  'files:add': (paths) => {
    if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string' && path.isAbsolute(p))) {
      throw new Error('Those items cannot be opened.');
    }
    return addPaths(paths);
  },

  'files:pick': async (kind) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: kind === 'folder' ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'],
      filters: kind === 'folder' ? [] : [{ name: 'HEIC pictures', extensions: ['heic', 'heif'] }],
    });
    return canceled ? null : addPaths(filePaths);
  },

  'files:requested': () => {
    if (busy) throw new Error('Please wait for the current step to finish.');
    return requested.length ? addPaths(requested.splice(0)) : null;
  },

  'right-click:set': async (on) => {
    if (typeof on !== 'boolean' || !app.isPackaged) throw new Error('Unknown choice.');
    await setRightClick(on, process.execPath);
  },

  'files:clear': () => {
    if (busy) throw new Error('Please wait for the current step to finish.');
    files = [];
    results = [];
  },

  'output:pick': async () => {
    const folder = await pickFolder('outputFolder', 'Choose where to save the JPGs');
    if (folder) settings.set('outputFolder', folder);
    return folder;
  },

  'convert:start': ({ saveTo, onExisting, quality, size }) =>
    exclusively('converting', async () => {
      const outputFolder = saveTo === 'folder' ? settings.get('outputFolder') : null;
      if (saveTo === 'folder' && !outputFolder) throw new Error('Choose a folder for the JPGs first.');
      const options = pictureOptions({ quality, size });
      settings.set('quality', quality);
      stop = new AbortController();
      try {
        results = await convertAll({
          files,
          outputFolder,
          onExisting,
          concurrency: pool.size,
          signal: stop.signal,
          convert: (heic) => pool.convert(heic, options),
          onProgress: ({ done, total, last }) => send('progress', { done, total, name: path.basename(last.source) }),
        });
      } finally {
        stop = null;
      }
      await log('convert', results.map(({ source, status, message, output, warnings }) => ({ source, status, message, output, warnings })));
      return summary();
    }),

  'convert:stop': () => stop?.abort(),

  'output:show': () => {
    const first = results.find((r) => r.status === 'converted');
    if (first) shell.showItemInFolder(first.output);
  },

  'originals:remove': (action) =>
    exclusively('originals', async () => {
      if (action !== 'archive' && action !== 'bin') throw new Error('Unknown choice.');
      const count = results.filter(action === 'bin' ? canBinOriginal : canRemoveOriginal).length;
      if (!count) return null;
      const pictures = count === 1 ? '1 HEIC picture' : `${count} HEIC pictures`;
      const folder = action === 'archive' ? await pickFolder('archiveFolder', 'Choose the archive folder') : null;
      if (action === 'archive' && !folder) return null;
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        buttons: [action === 'archive' ? 'Move them' : 'Send to Recycle Bin', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        message: action === 'archive' ? `Move ${pictures} to the archive?` : `Send ${pictures} to the Recycle Bin?`,
        detail:
          action === 'archive'
            ? `They will be moved to ${folder}, keeping their subfolders. Your JPGs stay where they are. You can put the HEICs back later.`
            : 'You can restore them from the Recycle Bin. Your JPGs stay where they are.',
      });
      if (response !== 0) return null;
      if (folder) settings.set('archiveFolder', folder); // later scans leave the archive out

      const onProgress = (progress) => send('progress', progress);
      const batch = new Date().toISOString();
      const remember = async (move) => {
        try {
          await archived.add({ batch, folder, ...move });
        } catch (error) {
          console.error('This move cannot be undone from the app:', error.message);
        }
      };
      const outcomes =
        action === 'archive'
          ? await archiveOriginals(results, folder, onProgress, remember)
          : await binOriginals(results, (file) => shell.trashItem(file), onProgress);
      await log(action, outcomes);
      const moved = new Set(outcomes.filter((o) => o.ok).map((o) => o.source));
      results = results.filter((r) => !moved.has(r.source));
      files = files.filter((f) => !moved.has(f.path));
      return {
        action,
        folder,
        done: moved.size,
        removable: results.filter(canRemoveOriginal).length,
        binnable: results.filter(canBinOriginal).length,
        notes: outcomes.filter((o) => !o.ok).map((o) => ({ path: o.source, status: 'failed', message: o.message })),
      };
    }),

  'archive:last': async () => {
    const entries = await archived.latest();
    return entries.length ? { count: entries.length, folder: entries[0].folder, at: entries[0].batch } : null;
  },

  'archive:undo': () =>
    exclusively('originals', async () => {
      const entries = await archived.latest();
      if (!entries.length) return null;
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        buttons: ['Put them back', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        message: `Put ${entries.length === 1 ? '1 HEIC picture' : `${entries.length} HEIC pictures`} back?`,
        detail: `They will be moved from ${entries[0].folder} to the folders they came from. Nothing is replaced.`,
      });
      if (response !== 0) return null;
      const outcomes = await restoreOriginals(entries, (progress) => send('progress', progress));
      await log('undo archive', outcomes.map(({ entry, ok, message }) => ({ ...entry, ok, message })));
      const gone = [];
      for (const { entry, ok } of outcomes) if (ok || !(await exists(entry.destination))) gone.push(entry);
      await archived.forget(gone);
      return {
        done: outcomes.filter((o) => o.ok).length,
        notes: outcomes.filter((o) => !o.ok).map((o) => ({ path: o.entry.destination, message: o.message })),
      };
    }),
};

function listen() {
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (event, argument) => {
      if (event.sender !== window?.webContents) return { error: 'Not allowed.' };
      try {
        return { value: await handler(argument) };
      } catch (error) {
        return { error: explain(error) };
      }
    });
  }
}

function openWindow() {
  window = new BrowserWindow({
    width: 760,
    height: Math.min(960, screen.getPrimaryDisplay().workAreaSize.height),
    minWidth: 520,
    minHeight: 560,
    show: false,
    autoHideMenuBar: true,
    title: 'HEIC Converter',
    icon: inApp('assets', 'icon.png'),
    webPreferences: {
      preload: inApp('src', 'preload', 'window.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  window.removeMenu();
  window.once('ready-to-show', () => window.show());
  window.on('close', (event) => {
    if (busy !== 'converting' && busy !== 'originals') return;
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      buttons: ['Keep working', 'Close anyway'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      message: 'Still working on your pictures',
      detail: 'If you close now, the remaining pictures are left as they are.',
    });
    if (choice === 0) event.preventDefault();
  });
  window.on('closed', () => app.quit());
  window.loadURL(`${APP_URL}/window/index.html`);
}

app.on('second-instance', (_event, _argv, _folder, data) => {
  if (Array.isArray(data?.paths)) {
    requested.push(...data.paths.filter((p) => typeof p === 'string' && path.isAbsolute(p)));
  }
  if (!window) return;
  if (requested.length) send('requested');
  if (window.isMinimized()) window.restore();
  window.focus();
});

app.whenReady().then(() => {
  settings = openSettings(path.join(app.getPath('userData'), 'settings.json'));
  archived = openArchiveRecord(path.join(app.getPath('userData'), 'archived.jsonl'));
  blockNetwork(session.defaultSession);
  serveApp(session.defaultSession, {
    window: inApp('src', 'window'),
    converter: inApp('src', 'converter'),
    engine: inApp('engine'),
    assets: inApp('assets'),
    personal: inApp('personal'),
  });
  pool = new ConverterPool({
    size: parallel,
    preload: inApp('src', 'preload', 'converter.cjs'),
    url: `${APP_URL}/converter/index.html`,
  });
  listen();
  openWindow();
});

app.on('before-quit', () => pool?.close());
