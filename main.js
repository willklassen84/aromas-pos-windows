const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { autoUpdater } = require('electron-updater');

let mainWindow;
function sendUpdateStatus(data){
  if(mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('aromas-update-status', data);
}
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.on('checking-for-update',()=>sendUpdateStatus({status:'checking'}));
autoUpdater.on('update-available',info=>sendUpdateStatus({status:'available',version:info.version}));
autoUpdater.on('update-not-available',()=>sendUpdateStatus({status:'not-available'}));
autoUpdater.on('download-progress',p=>sendUpdateStatus({status:'downloading',percent:p.percent}));
autoUpdater.on('update-downloaded',info=>sendUpdateStatus({status:'downloaded',version:info.version}));
autoUpdater.on('error',err=>sendUpdateStatus({status:'error',message:err.message}));

ipcMain.handle('aromas-updates:check',async()=>{
  if(!app.isPackaged) return {status:'development'};
  await autoUpdater.checkForUpdates();
  return {status:'checking'};
});
ipcMain.handle('aromas-updates:download',async()=>{
  await autoUpdater.downloadUpdate();
  return {status:'downloading'};
});
ipcMain.handle('aromas-updates:install',()=>{
  autoUpdater.quitAndInstall();
  return {status:'installing'};
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1050,
    minHeight: 700,
    title: "Restaurante Aroma's POS",
    autoHideMenuBar: true,
    backgroundColor: '#101820',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: {
      width: 900,
      height: 1100,
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    }
  }));
  mainWindow.loadFile(path.join(__dirname, 'Aromas_POS_Replacement', 'index.html'));
  mainWindow.on('closed',()=>{mainWindow=null;});
}
app.whenReady().then(() => {
  app.setAppUserModelId('com.aromas.pos');
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
