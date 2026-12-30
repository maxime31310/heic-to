// Turns assets/icon.svg into icon.png and icon.ico. Run after changing the svg:
//   npx electron tools/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const assets = path.join(__dirname, '..', 'assets');
app.commandLine.appendSwitch('force-device-scale-factor', '1');

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 256, height: 256, show: false, frame: false, webPreferences: { sandbox: true } });
  await window.loadURL('data:text/html,<body></body>');
  const svg = readFileSync(path.join(assets, 'icon.svg'), 'base64');
  // Draw at each size, so small icons stay crisp.
  const draw = (size) =>
    window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const image = new Image();
      image.onerror = () => reject(new Error('svg'));
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = ${size};
        canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
        resolve(canvas.toDataURL('image/png').split(',')[1]);
      };
      image.src = 'data:image/svg+xml;base64,${svg}';
    })`).then((data) => Buffer.from(data, 'base64'));

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = [];
  for (const size of sizes) images.push(await draw(size));

  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(images[i].length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  writeFileSync(path.join(assets, 'icon.ico'), Buffer.concat([header, ...images]));
  writeFileSync(path.join(assets, 'icon.png'), images.at(-1));
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
