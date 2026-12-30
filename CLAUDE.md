# HEIC Converter

A Windows desktop app (Electron) in `app/`, on top of a fork of [heic-to](https://github.com/hoppergee/heic-to).

## Layout

- `app/` is ours. **Everything else at the root belongs to the original project: do not edit it**, so that its updates merge without conflicts. Exceptions, also ours: `CLAUDE.md`, `.claude/`, `.github/`.
- `app/src/core/`: plain Node, no Electron, fully unit tested. Finding files, converting, metadata, archiving.
- `app/src/main/`: Electron main process. Owns the list of files; the page can only send choices, never paths to act on.
- `app/src/converter/`: hidden windows that run heic-to. `converter.js` is the only file that calls it.
- `app/src/window/`: what the user sees.
- `app/out/`, `app/engine/`, `app/node_modules/`: generated.

## Commands (in `app/`)

- `npm run setup`: install everything. Once per computer, also run `git config core.hooksPath app/hooks`.
- `npm start`: run from source.
- `npm test`: unit tests, under a second. `npm run test:app`: drives the real app with a real HEIC.
- `npm run release`: all tests, then rebuild the app behind the `HEIC Converter` shortcut. The app must be closed.

If `node` or `git` is not found, they are in `C:\Program Files\nodejs` and `C:\Program Files\Git\cmd`.

## Rules that must not be broken

1. Never overwrite a file. All writes and moves go through `core/safe-files.js`.
2. Only `core/originals.js` may remove a HEIC, only after re-checking its receipt, and only to the archive or the Recycle Bin.
3. A conversion with any warning is not eligible for archiving or binning.
4. A resized JPG is not a replacement for its HEIC: such a HEIC can be archived, never binned.
5. Pictures, and anything about them, never leave the computer. Pages have no network access (`main/offline.js`). The only code that may use the internet is `core/update-check.js`: one fixed address, nothing sent, only version numbers read, and the user can switch it off. No telemetry, no automatic installs.
6. `app/personal/` is private. Never commit it, never include it in `package:public`, never weaken the hook that guards it.
7. `test/unit/photos-are-safe.test.js` describes these rules. If it fails, fix the code, not the test.

Test on throwaway copies, never on the pictures in the folders around this one.

## Good to know

- On opening, the app compares its heic-to version with the original project's tags. If there is a newer one, it offers a prompt that points to `.claude/commands/update-heic-to.md`.
- Settings, the archive record used for undo, and a history of every conversion are in `%APPDATA%\HEIC Converter`.
- The right-click entries are in `HKCU\Software\Classes`. A session of the Claude desktop app sees a private copy of the registry, so change them with the tick box in the app, or `node scripts/right-click.js on` in the user's own terminal.

## Updates from the original project

Use `/update-heic-to`. The `upstream` remote is the original (`hoppergee/heic-to`); pushing to it is disabled.
