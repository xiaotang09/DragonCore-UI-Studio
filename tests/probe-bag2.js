/* 探针 runner：导入真实背包2.yml，两个画布尺寸各截一张 */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.disableHardwareAcceleration();
app.setPath('userData', path.join(os.tmpdir(), 'dc-studio-bag2-run'));

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, '..', '.screenshots');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.yml': 'text/yaml; charset=utf-8' };

app.whenReady().then(async () => {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(String(req.url || '/').split('?')[0]);
    if (p === '/') p = '/tests/probe-bag2.html';
    const fp = path.join(ROOT, p);
    if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.statusCode = 404; res.end('404'); return; }
    res.setHeader('Content-Type', MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(fp).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { backgroundThrottling: false } });
  await win.loadURL('http://127.0.0.1:' + port + '/tests/probe-bag2.html');
  const deadline = Date.now() + 30000;
  let title = '';
  while (Date.now() < deadline) {
    title = await win.webContents.executeJavaScript('document.title');
    if (/SHOT-480/.test(title)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  fs.mkdirSync(OUT, { recursive: true });
  const text = await win.webContents.executeJavaScript("document.getElementById('RESULT').textContent || ''");
  console.log(text);
  const img1 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, 'bag2-canvas-480.png'), img1.toPNG());
  // 等切到 960
  const deadline2 = Date.now() + 15000;
  while (Date.now() < deadline2) {
    title = await win.webContents.executeJavaScript('document.title');
    if (/SHOT-960|PROBE-DONE/.test(title)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const img2 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, 'bag2-canvas-960.png'), img2.toPNG());
  const text2 = await win.webContents.executeJavaScript("document.getElementById('RESULT').textContent || ''");
  console.log(text2.split('\n').filter((l) => /DOM /.test(l)).join('\n'));
  console.log('BAG2 SHOTS DONE');
  try { server.close(); } catch (e) {}
  app.exit(0);
});
