// The only code in the app that uses the internet. It asks GitHub one fixed question, "which
// versions of heic-to exist?", and keeps nothing from the answer except version numbers.
// It has no access to pictures, file names or folders, and the pages stay fully offline.
import https from 'node:https';

const TAGS_URL = 'https://api.github.com/repos/hoppergee/heic-to/tags?per_page=100';
const TIMEOUT_MS = 8000;
const MAX_BYTES = 500_000;
const VERSION = /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;

const parts = (version) => VERSION.exec(version)?.slice(1).map(Number) ?? null;

export function isNewer(candidate, current) {
  const [a, b] = [parts(candidate), parts(current)];
  if (!a || !b) return false;
  const i = a.findIndex((n, index) => n !== b[index]);
  return i !== -1 && a[i] > b[i];
}

/** The highest version in GitHub's answer, as plain digits and dots. Test versions are ignored. */
export function newestVersion(body) {
  const tags = JSON.parse(body);
  if (!Array.isArray(tags)) throw new Error('Unexpected answer');
  return tags
    .map((tag) => parts(String(tag?.name)))
    .filter(Boolean)
    .map((version) => version.join('.'))
    .reduce((best, version) => (best && !isNewer(version, best) ? best : version), null);
}

export function fetchNewestVersion() {
  return new Promise((resolve, reject) => {
    const request = https.get(
      TAGS_URL,
      { headers: { 'user-agent': 'heic-converter', accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`GitHub answered ${response.statusCode}`));
          return;
        }
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
          if (body.length > MAX_BYTES) request.destroy(new Error('The answer is too long'));
        });
        response.on('error', reject);
        response.on('end', () => {
          try {
            resolve(newestVersion(body));
          } catch (error) {
            reject(error);
          }
        });
      }
    );
    request.on('error', reject);
  });
}

/** What the user pastes into Claude Code. */
export const updatePrompt = ({ folder, current, latest }) =>
  `In the folder "${folder}", follow .claude/commands/update-heic-to.md to bring HEIC Converter ` +
  `from heic-to ${current} to ${latest}. First tell me in plain language what changed and whether it is ` +
  `useful for this app, and wait for my yes. Then test it, rebuild the app and tell me when I can open it again.`;
