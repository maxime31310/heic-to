// Same as the tick box in the app: node scripts/right-click.js on|off
import path from 'node:path';
import { setRightClick } from '../src/core/right-click.js';

const choice = process.argv[2];
if (choice !== 'on' && choice !== 'off') throw new Error('Say on or off.');
await setRightClick(choice === 'on', path.resolve(import.meta.dirname, '..', 'out', 'app', 'HEIC Converter.exe'));
console.log(`Right-click menu: ${choice}`);
