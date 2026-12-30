<p align="center"><img src="../app/assets/icon.png" width="128" alt="A cat peeking over a photo" /></p>

<h1 align="center">HEIC Converter for Windows</h1>

<p align="center">Drop a folder of iPhone pictures. Get JPGs. Nothing is uploaded, ever.</p>

A small desktop app built on [heic-to](https://github.com/hoppergee/heic-to), which does the decoding. heic-to's own README is [here](../README.md).

## What it does

- Converts pictures, folders and all their subfolders, by drag and drop, several at a time.
- Saves each JPG next to its original with the same name, or all of them in one folder.
- Lets you pick the quality: best, high or smaller files.
- Can shrink pictures to common sizes: A4, photo prints, screen, or email.
- Keeps the date taken, camera, location, colour profile and file date.
- Afterwards, moves the HEICs to an archive folder or the Recycle Bin, if you ask it to. Archiving can be undone, even after a restart.
- Can add "Convert HEIC to JPG" to the Windows right-click menu.

## Your pictures are safe

- **Converted on your computer.** The part of the app that handles pictures has no internet access, and a test checks that. The only thing the app ever asks the internet is the newest heic-to version number, once a day at most. You can switch that off in Settings.
- **Never overwrites.** If a name is taken, the picture is skipped or numbered. You choose.
- **Never removes a HEIC on trust.** Right before archiving or binning, the app checks that the JPG and the HEIC are both exactly what they were when converted. Pictures with any problem stay where they are.
- **Keeps the best copy.** If a picture was shrunk, its full-size HEIC can be archived but not binned.
- **Never deletes permanently.** The Recycle Bin is as far as it goes.

## Build it

You need Windows 10 or 11, [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 22.12 or newer.

```
cd app
npm run setup
npm run package:public
```

The app is then in `app/out/public`. For development, use `npm start`, `npm test` and `npm run test:app`.

To put your own picture in the header, save it as `app/personal/picture.jpg` and run `npm run package`. Git ignores that folder.

## Licence

LGPL-3.0, like heic-to.
