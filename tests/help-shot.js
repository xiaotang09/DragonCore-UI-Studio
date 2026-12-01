/* 教程页视觉核验：打开帮助抽屉切到两个教程 tab 各截一张 */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.disableHardwareAcceleration();
app.setPath('userData', path.join(os.tmpdir(), 'dc-studio-help-shot'));
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, '..', '.screenshots');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };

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
  const win = new BrowserWindow({ show: false, width: 1280, height: 860, webPreferences: { backgroundThrottling: false } });
  await win.loadURL('http://127.0.0.1:' + port + '/tests/probe-settings.html');
  /* 等探针场景跑完（title 变 PROBE-DONE），避免和它的设置开关赛跑 */
  for (let i = 0; i < 40; i++) {
    const t = await win.webContents.executeJavaScript('document.title');
    if (/PROBE-DONE|CRASH/.test(t)) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  fs.mkdirSync(OUT, { recursive: true });
  await win.webContents.executeJavaScript('(function(){ DC.settings.abort ? DC.settings.abort() : null; document.body.classList.remove("view-settings","view-launcher","view-project"); document.body.classList.add("view-editor"); DC.S.view = "editor"; DC.help.open(); return 1; })()');
  await new Promise((r) => setTimeout(r, 300));
  for (const tab of ['tut', 'dc', 'about']) {
    await win.webContents.executeJavaScript('(function(){ document.querySelector("#help-drawer .hd-tabs button[data-tab=\'' + tab + '\']").click(); return 1; })()');
    await new Promise((r) => setTimeout(r, 400));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'g-help-' + tab + '.png'), img.toPNG());
  }
  console.log('HELP SHOTS DONE');
  try { server.close(); } catch (e) {}
  app.exit(0);
});
