const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('aromasUpdates', {
  check: () => ipcRenderer.invoke('aromas-updates:check'),
  download: () => ipcRenderer.invoke('aromas-updates:download'),
  install: () => ipcRenderer.invoke('aromas-updates:install'),
  onStatus: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('aromas-update-status', listener);
    return () => ipcRenderer.removeListener('aromas-update-status', listener);
  }
});
