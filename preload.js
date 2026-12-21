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
contextBridge.exposeInMainWorld('aromasNetwork', {
  getInfo: () => ipcRenderer.invoke('aromas-network:info'),
  createPairingQr: (ip) => ipcRenderer.invoke('aromas-network:pairing-qr', ip),
  publishState: (state) => ipcRenderer.send('aromas-network:state', state),
  onInfo: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('aromas-network:info', listener);
    return () => ipcRenderer.removeListener('aromas-network:info', listener);
  },
  onIncoming: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('aromas-network:incoming', listener);
    return () => ipcRenderer.removeListener('aromas-network:incoming', listener);
  },
  sendResult: (result) => ipcRenderer.send('aromas-network:result', result)
});

contextBridge.exposeInMainWorld('aromasDiagnostics', {
  log: (data) => ipcRenderer.send('aromas-diagnostics:event', data),
  heartbeat: (data) => ipcRenderer.send('aromas-diagnostics:heartbeat', data),
  exportReport: () => ipcRenderer.invoke('aromas-diagnostics:export')
});
contextBridge.exposeInMainWorld('aromasPrint', {

  listPrinters: () => ipcRenderer.invoke('aromas-printers:list'),
  print: (kind, deviceName) => ipcRenderer.invoke('aromas-printers:print', { kind, deviceName }),

  start: (kind) => { const deviceName = localStorage.getItem('aromas_printer_' + String(kind || 'cuenta')); return ipcRenderer.invoke('aromas-printers:print', { kind: kind || 'cuenta', deviceName }); }
});
