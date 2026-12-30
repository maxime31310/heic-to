// Electron's own unzip helper needs the Visual C++ runtime, which a plain Windows PC may not
// have. This does the same job with the tar.exe that ships with Windows 10 and 11.
// Used only while installing and building; it is not part of the app.
const { execFile } = require('node:child_process');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

exports.extract = async function extract(zipPath, { dir }) {
  await mkdir(dir, { recursive: true });
  await promisify(execFile)(tar, ['-xf', zipPath, '-C', dir]);
};
