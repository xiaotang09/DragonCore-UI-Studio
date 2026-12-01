/* 探针 runner：加载 probe-settings.html 并输出报告 */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.disableHardwareAcceleration();
app.setPath('userData', path.join(os.tmpdir(), 'dc-studio-probe-run'));

const ROOT = path.join(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png'
};

app.whenReady().then(async () => {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(String(req.url || '/').split('?')[0]);
    if (p === '/') p = '/tests/probe-settings.html';
    const fp = path.join(ROOT, p);
    if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.statusCode = 404; res.end('404'); return; }
    res.setHeader('Content-Type', MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(fp).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { backgroundThrottling: false } });
  try {
    await win.loadURL('http://127.0.0.1:' + port + '/tests/probe-settings.html');
    const deadline = Date.now() + 60000;
    let title = '';
    while (Date.now() < deadline) {
      title = await win.webContents.executeJavaScript('document.title');
      if (/PROBE-DONE|CRASH/.test(title)) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    const text = await win.webContents.executeJavaScript("document.getElementById('RESULT').textContent || ''");
    console.log(text);
  } catch (e) {
    console.log('PROBE RUNNER ERROR: ' + (e && e.stack || e));
  }
  try { server.close(); } catch (e) {}
  app.exit(0);
});
