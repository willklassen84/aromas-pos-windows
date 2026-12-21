const { app, BrowserWindow, ipcMain, dialog } = require('electron');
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
const printerPreferencesPath = () => path.join(app.getPath('userData'), 'printer-preferences.json');
function readPrinterPreferences() {
  try { const saved = JSON.parse(fs.readFileSync(printerPreferencesPath(), 'utf8')); return saved && typeof saved === 'object' ? saved : {}; }
  catch (_) { return {}; }
}
function writePrinterPreferences(preferences) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(printerPreferencesPath(), JSON.stringify(preferences, null, 2), 'utf8');
  return preferences;
}
const pendingRequests = new Map();

// Lightweight diagnostics for intermittent Windows input/focus freezes.
// Logs are kept locally in the app's userData folder and are never uploaded.
let diagnosticLogPath = null;
let lastRendererHeartbeat = 0;
let heartbeatWarningWritten = false;
let heartbeatEligible = false;
function writeDiagnostic(event, details = {}) {
  if (!diagnosticLogPath) return;
  const entry = JSON.stringify({ time: new Date().toISOString(), event, ...details }) + '\n';
  try {
    if (fs.existsSync(diagnosticLogPath) && fs.statSync(diagnosticLogPath).size > 1024 * 1024) {
      const previous = diagnosticLogPath + '.1';
      try { fs.rmSync(previous, { force: true }); } catch (_) {}
      try { fs.renameSync(diagnosticLogPath, previous); } catch (_) {}
    }
    fs.appendFile(diagnosticLogPath, entry, 'utf8', () => {});
  } catch (error) {
    console.error('Aromas diagnostics write failed:', error);
  }
}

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

ipcMain.on('aromas-diagnostics:event', (_event, data = {}) => {
  const allowed = ['event', 'fieldId', 'fieldType', 'tag', 'screen', 'detail', 'count'];
  const safe = {};
  for (const key of allowed) {
    if (data[key] !== undefined) safe[key] = String(data[key]).slice(0, 160);
  }
  writeDiagnostic('renderer-' + String(data.event || 'event').slice(0, 80), safe);
});
ipcMain.on('aromas-diagnostics:heartbeat', (_event, data = {}) => {
  const now = Date.now();
  const mainIsForeground = !!(mainWindow && !mainWindow.isDestroyed() &&
    mainWindow.isFocused() && !mainWindow.isMinimized());
  const rendererIsForeground = data.documentVisible !== false && data.hasFocus !== false;
  if (heartbeatEligible && mainIsForeground && rendererIsForeground && lastRendererHeartbeat) {
    const gapMs = now - lastRendererHeartbeat;
    if (gapMs > 10000) writeDiagnostic('renderer-heartbeat-gap', {
      gapMs, fieldId: String(data.fieldId || '').slice(0, 100),
      screen: String(data.screen || '').slice(0, 80),
      documentVisible: data.documentVisible !== false,
      hasFocus: data.hasFocus !== false
    });
  }
  lastRendererHeartbeat = now;
  heartbeatEligible = mainIsForeground && rendererIsForeground;
  heartbeatWarningWritten = false;
});


ipcMain.handle('aromas-app:version', () => app.getVersion());
ipcMain.handle('aromas-printers:list', async event => {
  const printers = await event.sender.getPrintersAsync();
  return { printers: printers.map(printer => ({ name: printer.name, displayName: printer.displayName || printer.name, isDefault: !!printer.isDefault })), preferences: readPrinterPreferences() };
});
ipcMain.handle('aromas-printers:save', async (event, request = {}) => {
  const kind = String(request.kind || '');
  const deviceName = String(request.deviceName || '');
  if (!['factura', 'cocina', 'cuenta'].includes(kind)) throw new Error('Tipo de impresión no válido.');
  const printers = await event.sender.getPrintersAsync();
  if (deviceName && !printers.some(printer => printer.name === deviceName)) throw new Error('La impresora seleccionada ya no está disponible.');
  const preferences = readPrinterPreferences();
  if (deviceName) preferences[kind] = deviceName; else delete preferences[kind];
  writePrinterPreferences(preferences);
  writeDiagnostic('printer-preference-saved', { kind, deviceName });
  return { success: true, preferences };
});
ipcMain.handle('aromas-printers:print', async (event, request = {}) => {
  const kind = String(request.kind || '');
  const documentHtml = String(request.html || '');
  if (!['factura', 'cocina', 'cuenta'].includes(kind)) throw new Error('Tipo de impresión no válido.');
  if (!documentHtml || documentHtml.length > 2000000) throw new Error('El documento de impresión está vacío o es demasiado grande.');
  const preferences = readPrinterPreferences();
  const deviceName = String(preferences[kind] || request.deviceName || '');
  writeDiagnostic('print-request', { kind, mode: 'windows-dialog', deviceName, htmlLength: documentHtml.length });
  const printWindow = new BrowserWindow({
    show: true,
    width: 900,
    height: 1200,
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  try {
    await printWindow.loadURL('data:text/html;charset=UTF-8,' + encodeURIComponent(documentHtml));
    printWindow.focus();
    writeDiagnostic('print-document-loaded', { kind, mode: 'windows-dialog', windowId: printWindow.id });

    // Thermal receipts need an explicit custom paper size. Chromium does not
    // accept "80mm auto" as a valid @page size, so measure the rendered ticket
    // and pass its actual height to the Windows printer in microns.
    const pageSize = kind === 'factura'
      ? { width: 215000, height: 321000 }
      : await printWindow.webContents.executeJavaScript(`(() => {
          const heightPx = document.body
            ? Math.max(document.body.scrollHeight, document.body.offsetHeight)
            : 1;
          return {
            width: 80000,
            height: Math.min(1000000, Math.max(30000, Math.ceil(heightPx * 25400 / 96) + 3000))
          };
        })()`);
    writeDiagnostic('print-page-size', { kind, widthMicrons: pageSize.width, heightMicrons: pageSize.height });

    await new Promise((resolve, reject) => {
      printWindow.webContents.print({ silent: false, deviceName, printBackground: true, pageSize }, (success, failureReason) => {
        writeDiagnostic('print-job-result', {
          kind, mode: 'windows-dialog', success,
          failureReason: failureReason || ''
        });
        if (success) resolve();
        else reject(new Error('No se pudo completar la impresión: ' + (failureReason || 'Error de impresión')));
      });
    });
    return { success: true, kind, mode: 'windows-dialog' };
  } catch (error) {
    writeDiagnostic('print-job-error', { kind, mode: 'windows-dialog', detail: String(error && error.message || error).slice(0, 300) });
    throw error;
  } finally {
    if (!printWindow.isDestroyed()) printWindow.close();
  }
});
ipcMain.on('aromas-print:start', event => {
  const printWindow = BrowserWindow.fromWebContents(event.sender);
  if (!printWindow || printWindow.isDestroyed()) return;
  writeDiagnostic('print-start', { windowId: printWindow.id });
  try {
    printWindow.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
      writeDiagnostic('print-complete', {
        windowId: printWindow.id, success,
        failureReason: failureReason || ''
      });
      if (!printWindow.isDestroyed()) printWindow.close();
    });
  } catch (error) {
    writeDiagnostic('print-error', {
      windowId: printWindow.id, detail: String(error && error.message || error).slice(0, 300)
    });
    if (!printWindow.isDestroyed()) printWindow.close();
  }
});
ipcMain.handle('aromas-diagnostics:export', async () => {
  const previousPath = diagnosticLogPath + '.1';
  let previous = '';
  let current = '';
  try { previous = fs.readFileSync(previousPath, 'utf8'); } catch (_) {}
  try { current = fs.readFileSync(diagnosticLogPath, 'utf8'); } catch (_) {}
  const report = [
    'AROMAS POS DIAGNOSTIC REPORT',
    'Generated: ' + new Date().toISOString(),
    'App version: ' + app.getVersion(),
    'Platform: ' + process.platform + ' ' + os.release(),
    'Architecture: ' + process.arch,
    'Electron: ' + process.versions.electron,
    'Chrome: ' + process.versions.chrome,
    'Node: ' + process.versions.node,
    'Renderer heartbeat: ' + (lastRendererHeartbeat ? new Date(lastRendererHeartbeat).toISOString() : 'not received'),
    '',
    '--- PREVIOUS LOG ---',
    previous,
    '--- CURRENT LOG ---',
    current
  ].join('\n');
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Guardar informe de diagnóstico',
    defaultPath: path.join(app.getPath('documents'), 'Aromas-POS-diagnostico-' + new Date().toISOString().replace(/[:.]/g, '-') + '.txt'),
    filters: [{ name: 'Informe de texto', extensions: ['txt'] }]
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  fs.writeFileSync(result.filePath, report, 'utf8');
  return { canceled: false, path: result.filePath };
});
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

function attachWindowDiagnostics(window, label = 'main') {
  const contents = window.webContents;
  window.on('focus', () => writeDiagnostic('window-focus', { label }));
  window.on('blur', () => writeDiagnostic('window-blur', { label }));
  window.on('show', () => writeDiagnostic('window-show', { label }));
  window.on('hide', () => writeDiagnostic('window-hide', { label }));
  contents.on('did-start-loading', () => writeDiagnostic('renderer-load-start', { label }));
  contents.on('did-finish-load', () => writeDiagnostic('renderer-load-finish', { label }));
  contents.on('unresponsive', () => writeDiagnostic('renderer-unresponsive', { label }));
  contents.on('responsive', () => writeDiagnostic('renderer-responsive', { label }));
  contents.on('render-process-gone', (_event, info) => writeDiagnostic('renderer-process-gone', {
    label, reason: info.reason, exitCode: info.exitCode
  }));
  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => writeDiagnostic('renderer-load-failed', {
    label, code, description, url, isMainFrame
  }));
  contents.on('console-message', (_event, details) => {
    if (details.level >= 2) writeDiagnostic('renderer-console-error', {
      label, level: details.level, message: String(details.message || '').slice(0, 500),
      line: details.lineNumber
    });
  });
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
      sandbox: true,
      backgroundThrottling: false
    }
  });
  mainWindow.on('blur', () => { heartbeatEligible = false; });
  mainWindow.on('focus', () => { heartbeatEligible = false; });
  attachWindowDiagnostics(mainWindow, 'main');
  mainWindow.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: {
      width: 900,
      height: 1100,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    }
  }));
  mainWindow.webContents.on('did-create-window', childWindow => {
    attachWindowDiagnostics(childWindow, 'print-or-child');
    writeDiagnostic('child-window-created');
    childWindow.on('closed', () => {
      writeDiagnostic('child-window-closed');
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
  diagnosticLogPath = path.join(app.getPath('userData'), 'diagnostics.log');
  writeDiagnostic('app-start', { version: app.getVersion(), platform: process.platform });
  setInterval(() => {
    if (heartbeatEligible && mainWindow && !mainWindow.isDestroyed() &&
        mainWindow.isFocused() && !mainWindow.isMinimized() &&
        lastRendererHeartbeat && Date.now() - lastRendererHeartbeat > 12000 && !heartbeatWarningWritten) {
      heartbeatWarningWritten = true;
      writeDiagnostic('renderer-heartbeat-missed', {
        gapMs: Date.now() - lastRendererHeartbeat,
        note: 'Renderer stopped sending health checks; possible UI freeze or blocked event loop'
      });
    }
  }, 5000).unref();
  app.setAppUserModelId('com.aromas.pos');
  startNetworkServer();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('before-quit', () => {
  writeDiagnostic('app-before-quit');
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
