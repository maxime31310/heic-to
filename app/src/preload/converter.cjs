const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('host', {
  onRun: (callback) => ipcRenderer.on('converter:run', (_event, job) => callback(job)),
  done: (reply) => ipcRenderer.send('converter:done', reply),
});
