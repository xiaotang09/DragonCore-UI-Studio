/* ===========================================================
   tests/ui-audit.js — v1.0.0 视觉门禁
   1) 16 组主题 × 对比度审计（WCAG AA）
   2) 5 档窗口宽度 × 画布工具栏无裁切 / 无横向溢出
   3) 关键页面截图输出到 .screenshots/v1/
   用法：npx electron tests/ui-audit.js
   =========================================================== */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.disableHardwareAcceleration();
app.setPath('userData', path.join(os.tmpdir(), 'dc-studio-ui-audit'));

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.screenshots', 'v1');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json' };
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
  const base = 'http://127.0.0.1:' + server.address().port;
  const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { backgroundThrottling: false } });
  const report = { at: new Date().toISOString(), contrast: [], layout: [], shotFailures: [], summary: {} };
  try {
    await win.loadURL(base + '/index.html');
    await win.webContents.executeJavaScript("localStorage.setItem('dcstudio.onboarded','1'); localStorage.setItem('dcstudio.tourDone','1')");
    await win.loadURL(base + '/index.html');
    for (let i = 0; i < 100; i++) {
      if (await win.webContents.executeJavaScript('!!(window.DC && DC.projects && document.body.classList.contains("view-launcher"))')) break;
      await wait(100);
    }
    await win.webContents.executeJavaScript(`(async () => {
      const p = await DC.projects.create({ name: 'v1.0 视觉验收' });
      await DC.projects.open(p.id);
      const d = DC.templates.backpack(); const pr = DC.projects.active();
      pr.docs[d.id] = d; pr.order.push(d.id); pr.lastDocId = d.id;
      DC.S.docs = pr.docs; DC.S.order = pr.order; DC.S.active = d.id;
      DC.store.invalidateDocPool(); DC.store.resetHistory();
      DC.app.refreshAll(); DC.launcher.showEditor(); DC.workspaces.show('design', false);
      await DC.projects.saveNow();
    })()`);
    await wait(500);

    // 1) 对比度：全部主题 × 深浅
    await win.webContents.executeJavaScript('DC.launcher.showLauncher(); 1');
    await wait(300);
    const combos = await win.webContents.executeJavaScript(`(async () => {
      const out = [];
      const P = DC.prefs;
      for (const t of P.THEMES) {
        for (const mode of ['dark', 'light']) {
          P.patch({ theme: t.k, mode });
          await new Promise((r) => setTimeout(r, 40));
          const res = DC.ui.auditContrast();
          out.push({ theme: t.k, mode, bad: res.filter((r) => !r.ok), all: res });
        }
      }
      return out;
    })()`);
    report.contrast = combos;
    await win.webContents.executeJavaScript("DC.prefs.patch({ theme: 'forge', mode: 'dark' }); 1");

    // 2) 布局：5 档宽度
    await win.webContents.executeJavaScript('(async () => { await DC.projects.open((DC.S.projectList[0] || {}).id); DC.launcher.showEditor(); DC.workspaces.show("design", false); })()');
    fs.mkdirSync(OUT, { recursive: true });
    for (const w of [720, 1080, 1280, 1440, 1620]) {
      win.setSize(w, 760);
      await wait(280);
      const m = await win.webContents.executeJavaScript(`(() => {
        const tb = document.querySelector('.canvas-toolbar');
        const tr = tb.getBoundingClientRect();
        const clipped = Array.from(tb.children).filter((c) => {
          const r = c.getBoundingClientRect();
          return r.width > 0 && (r.right > tr.right + 1 || r.left < tr.left - 1);
        }).map((c) => c.id || c.className);
        return {
          innerWidth: window.innerWidth,
          docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          toolbarClient: tb.clientWidth,
          toolbarScroll: tb.scrollWidth,
          clipped,
          toolbar: (() => { const r = tb.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()
        };
      })()`);
      const ok = !m.docOverflow && m.toolbarScroll <= m.toolbarClient + 1 && m.clipped.length === 0;
      report.layout.push({ width: w, ok, m });
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(OUT, 'editor-' + m.innerWidth + '.png'), img.toPNG());
      } catch (e) { report.shotFailures.push('editor-' + w + ': ' + e.message); }
    }

    // 3) 关键页面截图（1440 宽）
    win.setSize(1440, 900);
    await wait(260);
    const shots = [
      ['design', `DC.workspaces.show('design', false); 1`],
      ['viewpop', `document.getElementById('btn-view-pop').click(); 1`],
      ['cmdk', `DC.ui.closePops(); document.body.click(); DC.cmdk.open(); document.querySelector('.cmdk-inp').value = '背包'; document.querySelector('.cmdk-inp').dispatchEvent(new Event('input')); 1`],
      ['assets', `document.querySelector('.cmdk-root').remove(); DC.workspaces.show('assets', false); 1`],
      ['logic', `DC.workspaces.show('logic', false); 1`],
      ['run', `DC.workspaces.show('run', false); 1`],
      ['release', `DC.workspaces.show('release', false); 1`],
      ['settings', `DC.workspaces.show('design', false); DC.settings.open(); 1`],
      ['help-keys', `DC.settings.close(); DC.help.open('key'); 1`],
      ['launcher', `DC.help.close(); DC.launcher.showLauncher(); 1`]
    ];
    for (const [name, code] of shots) {
      try {
        await win.webContents.executeJavaScript(code);
        await wait(420);
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG());
      } catch (e) { report.shotFailures.push(name + ': ' + e.message); }
    }

    const contrastBad = [];
    combos.forEach((c) => c.bad.forEach((b) => contrastBad.push(c.theme + '/' + c.mode + ' ' + b.name + ' ' + b.ratio + '<' + b.need)));
    const layoutBad = report.layout.filter((x) => !x.ok).map((x) => x.width + ':' + JSON.stringify(x.m));
    report.summary = {
      themes: combos.length,
      contrastFail: contrastBad.length,
      layoutFail: layoutBad.length,
      shotFail: report.shotFailures.length
    };
    fs.writeFileSync(path.join(OUT, 'audit-report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log('UI-AUDIT ' + JSON.stringify(report.summary));
    if (contrastBad.length) console.log('CONTRAST-FAIL\n' + contrastBad.join('\n'));
    if (layoutBad.length) console.log('LAYOUT-FAIL\n' + layoutBad.join('\n'));
    if (report.shotFailures.length) console.log('SHOT-FAIL\n' + report.shotFailures.join('\n'));
    try { server.close(); } catch (e) { /* ignore */ }
    app.exit(report.summary.contrastFail || report.summary.layoutFail || report.summary.shotFail ? 1 : 0);
  } catch (e) {
    console.error('UI-AUDIT ERROR ' + (e && e.stack || e));
    try { server.close(); } catch (err) { /* ignore */ }
    app.exit(2);
  }
});
