/* 主题视觉验收：在生产页面切 12 组主题，截编辑器 / 设置 / 项目中心 */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.disableHardwareAcceleration();
app.setPath('userData', path.join(os.tmpdir(), 'dc-studio-theme-shot'));

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, '..', '.screenshots');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(String(req.url || '/').split('?')[0]);
    if (p === '/') p = '/index.html';
    const fp = path.join(ROOT, p);
    if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.statusCode = 404; res.end('404'); return; }
    res.setHeader('Content-Type', MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(fp).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port;
  const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { backgroundThrottling: false } });
  await win.loadURL(base + '/index.html');
  await win.webContents.executeJavaScript("localStorage.setItem('dcstudio.onboarded','1'); localStorage.setItem('dcstudio.tourDone','1')");
  await win.loadURL(base + '/index.html');
  for (let i = 0; i < 100; i++) {
    if (await win.webContents.executeJavaScript('!!(window.DC && DC.projects && document.body.classList.contains("view-launcher"))')) break;
    await wait(100);
  }
  const projectId = await win.webContents.executeJavaScript(`(async () => {
    const p = await DC.projects.create({ name: '主题视觉验收' });
    await DC.projects.open(p.id);
    const d = DC.templates.backpack(); const pr = DC.projects.active();
    pr.docs[d.id] = d; pr.order.push(d.id); pr.lastDocId = d.id;
    DC.S.docs = pr.docs; DC.S.order = pr.order; DC.S.active = d.id;
    DC.store.invalidateDocPool(); DC.store.resetHistory();
    DC.app.refreshAll(); DC.launcher.showEditor(); DC.workspaces.show('design', false);
    await DC.projects.saveNow();
    return p.id;
  })()`);
  fs.mkdirSync(OUT, { recursive: true });
  const THEMES = [
    ['forge', 'dark'], ['forge', 'light'],
    ['frost', 'dark'], ['frost', 'light'],
    ['dragon', 'dark'], ['dragon', 'light'],
    ['sunmoon', 'dark'], ['sunmoon', 'light'],
    ['mint', 'dark'], ['mint', 'light'],
    ['sakura', 'dark'], ['sakura', 'light'],
    ['graphite', 'dark'], ['graphite', 'light'],
    ['aurora', 'dark'], ['aurora', 'light']
  ];
  for (const [theme, mode] of THEMES) {
    await win.webContents.executeJavaScript('(function(){ var raw=JSON.parse(localStorage.getItem("dcstudio.prefs")||"{}"); raw.theme=' + JSON.stringify(theme) + '; raw.mode=' + JSON.stringify(mode) + '; localStorage.setItem("dcstudio.prefs", JSON.stringify(raw)); return 1; })()');
    await win.loadURL(base + '/index.html');
    for (let i = 0; i < 60; i++) {
      if (await win.webContents.executeJavaScript('!!(window.DC && DC.projects)')) break;
      await wait(80);
    }
    await win.webContents.executeJavaScript('(async () => { await DC.projects.open(' + JSON.stringify(projectId) + '); DC.launcher.showEditor(); DC.workspaces.show("design", false); })()');
    await wait(650);
    let img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'g-theme-' + theme + '-' + mode + '.png'), img.toPNG());
    await win.webContents.executeJavaScript('(function(){ DC.settings.open(); var m=document.querySelector(".set-main"); var s=m.querySelector("[data-sec=appear]"); if(s) m.scrollTo({top:s.offsetTop,behavior:"auto"}); return 1; })()');
    await wait(650);
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'g-theme-' + theme + '-' + mode + '-settings.png'), img.toPNG());
    await win.webContents.executeJavaScript('(function(){ DC.settings.close(); DC.launcher.showLauncher(); return 1; })()');
    await wait(650);
    img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, 'g-theme-' + theme + '-' + mode + '-launcher.png'), img.toPNG());
  }
  console.log('THEME SHOTS DONE -> ' + OUT);
  try { server.close(); } catch (e) { /* ignore */ }
  app.exit(0);
});
