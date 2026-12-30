// Pictures are handled entirely on this computer. This module makes that a property of the
// app instead of a promise: pages load from the app's own files, and every request that
// would leave the computer is refused. The one exception is not a page: core/update-check.js
// asks GitHub for a version number, from code that never handles pictures.
import { app, protocol } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const APP_URL = 'app://local';
const TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};
const ALLOWED = ['app:', 'blob:', 'data:', 'devtools:'];

export const isLocalUrl = (url) => {
  try {
    return ALLOWED.includes(new URL(url).protocol);
  } catch {
    return false;
  }
};

export function registerScheme() {
  // Even name lookups fail, so nothing inside Chromium can phone home either.
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Serve `app://local/<folder>/<file>` from the given folders, and nothing else. */
export function serveApp(session, folders) {
  session.protocol.handle('app', async (request) => {
    const [, name, ...rest] = decodeURIComponent(new URL(request.url).pathname).split('/');
    const root = Object.hasOwn(folders, name) ? folders[name] : null;
    const file = root && path.resolve(root, ...rest);
    if (!file || !file.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
    try {
      const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
      return new Response(await readFile(file), { headers: { 'content-type': type } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

export function blockNetwork(session) {
  session.setSpellCheckerEnabled(false); // it would download dictionaries
  session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isLocalUrl(details.url) }));
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
  });
}
