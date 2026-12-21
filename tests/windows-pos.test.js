const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('Electron main and preload scripts have valid JavaScript syntax', () => {
  assert.doesNotThrow(() => new vm.Script(read('main.js'), { filename: 'main.js' }));
  assert.doesNotThrow(() => new vm.Script(read('preload.js'), { filename: 'preload.js' }));
});

test('all inline application scripts have valid JavaScript syntax', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((match) => !/\bsrc\s*=/.test(match[1]));
  assert.ok(scripts.length > 0, 'Expected at least one inline application script');
  scripts.forEach((match, index) => {
    try {
      new vm.Script(match[2], { filename: `index.html inline script ${index + 1}` });
    } catch (error) {
      console.error(`Inline script ${index + 1} parse failure:`, error.stack);
      throw error;
    }
  });
});

test('saving an edited order is non-blocking and restores the new-order button handler', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  const saveStart = html.indexOf('function saveEdit(){');
  const saveEnd = html.indexOf('function addPayment(', saveStart);
  const resetStart = html.indexOf('function resetForm(){');
  const resetEnd = html.indexOf('function paid(', resetStart);
  assert.ok(saveStart >= 0 && saveEnd > saveStart, 'saveEdit function must exist');
  assert.ok(resetStart >= 0 && resetEnd > resetStart, 'resetForm function must exist');
  const saveEdit = html.slice(saveStart, saveEnd);
  const resetForm = html.slice(resetStart, resetEnd);
  assert.ok(!saveEdit.includes('alert('), 'saving changes must not open a blocking native dialog');
  assert.ok(saveEdit.includes('showPosMessage('), 'save confirmation must use a non-blocking toast');
  assert.ok(resetForm.includes("document.getElementById('saveOrder').onclick=orderPlace;"),
    'resetting after an edit must restore the new-order button action');
});

test('core POS workflows remain present in the Windows application', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  const required = [
    'function orderPlace()', 'function saveEdit()', 'function addPayment(',
    'function printTicket(', 'function printFactura(', 'Facturar sin pedido',
    'function renderCreditAccounts()', 'function renderCash()',
    'Descargar respaldo JSON', 'Restaurar respaldo'
  ];
  for (const marker of required) assert.ok(html.includes(marker), `Missing core feature: ${marker}`);
});

test('kitchen ticket excludes drink categories and omits the date/time', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  assert.match(html, /kitchen\?o\.items\.filter\(x=>!isDrink\(x\)\)/);
  assert.match(html, /kitchen\?\x60\$\{esc\(o\.table\)\}/);
});

test('Electron keeps renderer isolation enabled', () => {
  const main = read('main.js');
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /sandbox:\s*true/);
});

test('test command is defined and the packaged app remains independent of test files', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.test, 'node --test');
  assert.ok(!pkg.build.files.some((entry) => entry.includes('tests')));
});

test('diagnostics distinguish background throttling and identify fields without recording field contents', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  const main = read('main.js');
  const preload = read('preload.js');
  assert.ok(html.includes('field-focus'));
  assert.ok(html.includes('field-input'));
  assert.ok(html.includes('diag.heartbeat'));
  assert.ok(html.includes('document.visibilityState'));
  assert.ok(html.includes('associatedLabel'));
  assert.ok(html.includes('Ejecutar autodiagnóstico'));
  assert.ok(main.includes("aromas-diagnostics:export"));
  assert.ok(main.includes("renderer-heartbeat-missed"));
  assert.ok(main.includes('heartbeatEligible'));
  assert.ok(main.includes('backgroundThrottling: false'));
  assert.ok(preload.includes('aromasDiagnostics'));
  assert.ok(!html.includes('event.target.value, screen'));
});

test('receipt and invoice printing run through Electron print API instead of blocking window.print()', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  const main = read('main.js');
  const preload = read('preload.js');
  assert.match(html, /async function printWithRememberedPrinter\(kind,\s*html,\s*successLabel\)/);
  assert.ok(html.includes("printWithRememberedPrinter(kind,documentHtml,'Enviado a')"));
  assert.ok(html.includes("printWithRememberedPrinter('factura',invoiceHtml,'Factura enviada a')"));
  assert.ok(html.includes("await window.aromasPrint.print(kind,'',html)"));
  assert.ok(main.includes("silent: false, deviceName, printBackground: true, pageSize"));
  assert.ok(main.includes("aromas-printers:save"));
  assert.ok(main.includes("printer-preferences.json"));
  assert.match(main, /show:\s*true/);
  assert.ok(main.includes("mode: 'windows-dialog'"));
  assert.ok(!html.includes('window.print()'));
  assert.ok(main.includes("aromas-printers:print"));
  assert.ok(main.includes('printWindow.webContents.print'));
  assert.match(main, /show:\s*true/);
  assert.ok(main.includes("writeDiagnostic('print-request'"));
  assert.ok(main.includes("writeDiagnostic('print-job-result'"));
  assert.ok(preload.includes("ipcRenderer.invoke('aromas-printers:print'"));
  assert.ok(preload.includes("ipcRenderer.invoke('aromas-printers:save'"));
});

test('invoice archive and printout contain no invoice numbering or timbrado feature', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  assert.ok(html.includes('invoiceSearch'));
  assert.match(html, /function renderInvoices\(\)/);
  assert.ok(!html.includes('invoiceNextNumber'));
  assert.ok(!html.includes('invoiceTimbrado'));
  assert.match(html, /localStorage\.removeItem\('aromas_invoice_settings'\)/);
  assert.doesNotMatch(html, /localStorage\.(?:getItem|setItem)\('aromas_invoice_settings'/);
  assert.ok(!html.includes('invoiceSettings'));
  assert.ok(!html.includes('invoiceNo'));
  assert.match(html, /function removeInvoiceNumbering/);
  assert.ok(html.includes('delete clean.number;delete clean.timbrado'));
  assert.ok(!/number:invoiceNumber|timbrado:timbradoSnapshot/.test(html));
  assert.ok(!html.includes('Timbrado (solo archivo)'));
});

test('factura copies print lower with separate offsets for the third copy', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  assert.ok(html.includes("copyIndex===0?3.25:copyIndex===1?4.5:6"));
});

test('facturas automatically save or update customer records without duplicates', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  assert.match(html, /function saveFacturaCustomer\(data\)/);
  assert.match(html, /customers\.find\(x=>String\(x\.document\|\|''\)/);
  assert.match(html, /const savedCustomer=saveFacturaCustomer\(invoiceCustomer\)/);
  assert.match(html, /if\(savedCustomer&&id\)\{o\.customerId=savedCustomer\.id;persist\(\);\}/);
  assert.match(html, /renderCustomers\(\)/);
  assert.match(html, /renderCustomerSelect\(\)/);
});

test('printer settings remember a preferred printer per print type while retaining the Windows dialog', () => {
  const html = read('Aromas_POS_Replacement/index.html');
  assert.ok(html.includes("panel.id='printerRoutingPanel'"), 'printer routing panel must be created dynamically');
  assert.ok(html.includes('se abrirá el diálogo de Windows con esa impresora preseleccionada'));
  assert.ok(html.includes('data-printer-kind="factura"'));
  assert.ok(html.includes('data-printer-kind="cocina"'));
  assert.ok(html.includes('data-printer-kind="cuenta"'));
  assert.ok(html.includes('window.aromasPrint.savePrinter(kind,select.value)'));
  assert.ok(html.includes('data-test-printer="factura"'));
  assert.ok(html.includes('data-test-printer="cocina"'));
  assert.ok(html.includes('data-test-printer="cuenta"'));
  assert.ok(!html.includes('id="savePrinterRouting"'));
});
