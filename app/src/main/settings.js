import { readFileSync, writeFileSync } from 'node:fs';

const DEFAULTS = {
  outputFolder: null,
  archiveFolder: null,
  quality: null,
  updateCheck: 'on',
  lastUpdateCheck: null,
  latestEngine: null,
  skippedEngine: null,
};

/** Remembers the user's choices. Every value is text. Losing this file is harmless. */
export function openSettings(file) {
  let values = { ...DEFAULTS };
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    for (const key of Object.keys(DEFAULTS)) if (typeof saved[key] === 'string') values[key] = saved[key];
  } catch {
    // First run, or an unreadable file: start from the defaults.
  }
  return {
    get: (key) => values[key],
    set(key, value) {
      values = { ...values, [key]: value };
      try {
        writeFileSync(file, JSON.stringify(values, null, 2));
      } catch (error) {
        console.error('Settings could not be saved:', error.message);
      }
    },
  };
}
