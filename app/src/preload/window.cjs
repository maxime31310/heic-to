const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = async (channel, argument) => {
  const { value, error } = await ipcRenderer.invoke(channel, argument);
  if (error) throw new Error(error);
  return value;
};

contextBridge.exposeInMainWorld('converter', {
  state: () => call('app:state'),
  addDropped: (files) => call('files:add', files.map((file) => webUtils.getPathForFile(file)).filter(Boolean)),
  pick: (kind) => call('files:pick', kind),
  requested: () => call('files:requested'),
  setRightClick: (on) => call('right-click:set', on),
  setUpdateCheck: (on) => call('update:set', on),
  checkForUpdate: (now) => call('update:check', now),
  copyUpdatePrompt: () => call('update:copy'),
  skipUpdate: () => call('update:skip'),
  lastArchive: () => call('archive:last'),
  undoArchive: () => call('archive:undo'),
  onRequested: (callback) => ipcRenderer.on('requested', () => callback()),
  clear: () => call('files:clear'),
  pickOutput: () => call('output:pick'),
  start: (choices) => call('convert:start', choices),
  stop: () => call('convert:stop'),
  showOutput: () => call('output:show'),
  removeOriginals: (action) => call('originals:remove', action),
  onProgress: (callback) => ipcRenderer.on('progress', (_event, progress) => callback(progress)),
});
