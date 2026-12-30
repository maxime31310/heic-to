// Copies the heic-to build from the original project (repo root) into the app.
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const app = path.resolve(import.meta.dirname, '..');
mkdirSync(path.join(app, 'engine'), { recursive: true });
// The "csp" build is the one that works without allowing eval().
copyFileSync(path.join(app, '..', 'dist', 'csp', 'heic-to.js'), path.join(app, 'engine', 'heic-to.js'));
