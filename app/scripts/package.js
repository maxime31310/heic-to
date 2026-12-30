// Builds the double-clickable app. The version in use is replaced only once the new one is ready.
//   npm run package         for this computer: includes app/personal/, adds a shortcut in the main folder
//   npm run package:public  safe to share: never includes app/personal/, adds no shortcut
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import './prepare.js';

const isPublic = process.argv.includes('--public');
const app = path.resolve(import.meta.dirname, '..');
const repo = path.dirname(app);
const building = path.join(app, 'out', 'building');
const final = path.join(app, 'out', isPublic ? 'public' : 'app');
const old = `${final}-old`;

// Only what the app needs to run is packaged. Anything new must be added here on purpose.
const wanted = ['package.json', 'src', 'engine', 'assets', ...(isPublic ? [] : ['personal'])];
const isWanted = (file) => file === '' || wanted.some((w) => file === `/${w}` || file.startsWith(`/${w}/`));

rmSync(building, { recursive: true, force: true });
const [built] = await packager({
  dir: app,
  out: building,
  platform: 'win32',
  arch: 'x64',
  asar: true,
  prune: false,
  // Checksums from the installed Electron, so a build needs no internet once Electron is cached.
  download: { checksums: createRequire(import.meta.url)('electron/checksums.json') },
  icon: path.join(app, 'assets', 'icon.ico'),
  ignore: (file) => !isWanted(file.replaceAll('\\', '/')),
});

if (!existsSync(path.join(built, 'HEIC Converter.exe'))) {
  throw new Error(`The build is incomplete: ${readdirSync(built).join(', ')}`);
}
rmSync(old, { recursive: true, force: true });
try {
  if (existsSync(final)) renameSync(final, old);
} catch {
  throw new Error('HEIC Converter is open. Close it and run this again.');
}
renameSync(built, final);
rmSync(old, { recursive: true, force: true });
rmSync(building, { recursive: true, force: true });

if (!isPublic) {
  const script = `
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LINK)
    $link.TargetPath = $env:TARGET
    $link.WorkingDirectory = Split-Path $env:TARGET
    $link.Description = 'Convert HEIC pictures to JPG'
    $link.Save()`;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', script], {
    env: { ...process.env, LINK: path.join(repo, 'HEIC Converter.lnk'), TARGET: path.join(final, 'HEIC Converter.exe') },
  });
}
console.log(`Ready: ${final}`);
