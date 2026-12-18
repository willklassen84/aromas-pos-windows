const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { autoUpdater } = require('electron-updater');
const QRCode = require('qrcode');

let mainWindow;
let networkServer;
let networkToken = '';
let latestState = { products: [], orders: [], exteriorTables: [] };
const pendingRequests = new Map();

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

ipcMain.handle('aromas-network:info', () => getNetworkInfo());
ipcMain.handle('aromas-network:pairing-qr', async (_event, ip) => {
  const allowed = getLanAddresses();
  if (typeof ip !== 'string' || !allowed.includes(ip)) throw new Error('Dirección de red no válida');
  const payload = JSON.stringify({ type: 'aromas-pos-pair', version: 1, address: 'http://' + ip + ':38741', token: networkToken });
  return QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 2, width: 280 });
});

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

function getLanAddresses(){
  const found = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const item of interfaces[name] || []) {
      if (item.family === 'IPv4' && !item.internal) found.push(item.address);
    }
  }
  return found;
}
function getNetworkInfo(){
  return { running: !!networkServer, port: 38741, token: networkToken, addresses: getLanAddresses() };
}
function sendNetworkInfo(){
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('aromas-network:info', getNetworkInfo());
}
function reply(res, status, data){
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Aromas-Token',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS'
  });
  res.end(JSON.stringify(data));
}
function readBody(req){
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Request too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')); }
      catch (_) { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}
function forwardToRenderer(action, payload){
  return new Promise((resolve, reject) => {
    if (!mainWindow || mainWindow.isDestroyed()) return reject(new Error('Windows POS is not ready'));
    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(new Error('Windows POS did not confirm the order'));
    }, 15000);
    pendingRequests.set(requestId, { resolve, reject, timer });
    mainWindow.webContents.send('aromas-network:incoming', { requestId, action, payload });
  });
}
ipcMain.on('aromas-network:state', (_event, state) => {
  if (state && Array.isArray(state.products) && Array.isArray(state.orders)) latestState = state;
});
ipcMain.on('aromas-network:result', (_event, result) => {
  const pending = result && pendingRequests.get(result.requestId);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingRequests.delete(result.requestId);
  if (result.ok) pending.resolve(result.data || { received: true });
  else pending.reject(new Error(result.error || 'Order rejected'));
});

function startNetworkServer(){
  const tokenFile = path.join(app.getPath('userData'), 'network-pairing.json');
  try {
    const saved = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
    networkToken = saved.token;
  } catch (_) {
    networkToken = crypto.randomBytes(12).toString('hex').toUpperCase();
    try { fs.writeFileSync(tokenFile, JSON.stringify({ token: networkToken }), 'utf8'); } catch (_) {}
  }

  networkServer = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') return reply(res, 200, { ok: true });
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/status') {
      return reply(res, 200, { ok: true, service: "Aromas POS", version: app.getVersion() });
    }
    if (req.headers['x-aromas-token'] !== networkToken) {
      return reply(res, 401, { ok: false, error: 'Invalid pairing code' });
    }
    if (req.method === 'GET' && url.pathname === '/api/bootstrap') {
      return reply(res, 200, {
        ok: true,
        products: latestState.products.filter(p => p.available !== false),
        tables: { interior: ['1','2','3','4','5','6','7','8','9'], exterior: latestState.exteriorTables || [] },
        orders: latestState.orders.filter(o => o.status !== 'Cerrado').map(o => ({
          id: o.id, no: o.no, type: o.type, table: o.table, customer: o.customer || '',
          items: o.items || [], note: o.note || '', total: o.total, status: o.status,
          created: o.created, updated: o.updated
        }))
      });
    }
    if (req.method === 'POST' && (url.pathname === '/api/orders' || /^\/api\/orders\/[^/]+\/update$/.test(url.pathname))) {
      try {
        const payload = await readBody(req);
        const isUpdate = url.pathname.endsWith('/update');
        if (isUpdate) payload.id = decodeURIComponent(url.pathname.split('/')[3]);
        const result = await forwardToRenderer(isUpdate ? 'update-order' : 'new-order', payload);
        return reply(res, 200, { ok: true, ...result });
      } catch (error) {
        return reply(res, 400, { ok: false, error: error.message });
      }
    }
    if (req.method === 'DELETE' && /^\/api\/orders\/[^/]+$/.test(url.pathname)) {
      try {
        const id = decodeURIComponent(url.pathname.split('/')[3]);
        const result = await forwardToRenderer('delete-order', { id });
        return reply(res, 200, { ok: true, ...result });
      } catch (error) {
        return reply(res, 400, { ok: false, error: error.message });
      }
    }
    return reply(res, 404, { ok: false, error: 'Not found' });
  });

  networkServer.on('error', error => {
    console.error('Aromas local network server:', error);
    networkServer = null;
    sendNetworkInfo();
  });
  networkServer.listen(38741, '0.0.0.0', sendNetworkInfo);
}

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
  mainWindow.webContents.on('did-create-window', childWindow => {
    childWindow.on('closed', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.focus();
      }
    });
  });
  mainWindow.loadFile(path.join(__dirname, 'Aromas_POS_Replacement', 'index.html'));
  mainWindow.on('closed',()=>{mainWindow=null;});
}
app.whenReady().then(() => {
  app.setAppUserModelId('com.aromas.pos');
  startNetworkServer();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('before-quit', () => {
  for (const pending of pendingRequests.values()) {
    clearTimeout(pending.timer);
    pending.reject(new Error('Windows POS is closing'));
  }
  pendingRequests.clear();
  if (networkServer) networkServer.close();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
