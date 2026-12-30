/* ===========================================================
   tests/v1-check.js — v1.0.0 功能与规范验收（Electron）
   用法：npx electron tests/v1-check.js
   =========================================================== */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.disableHardwareAcceleration();
app.setPath('userData', path.join(os.tmpdir(), 'dc-studio-v1-check'));

const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function staticChecks(check) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const diag = fs.readFileSync(path.join(ROOT, 'src', 'diagnostics.js'), 'utf8');
  check('版本 · package.json 1.2.0', pkg.version === '1.2.0', pkg.version);
  check('版本 · lock 根与包内 1.2.0', lock.version === '1.2.0' && lock.packages && lock.packages[''] && lock.packages[''].version === '1.2.0');
  check('版本 · DC.VERSION 1.2.0', /DC\.VERSION = '1\.2\.0'/.test(diag));
  check('样式 · 旧 style.css 已移除', !fs.existsSync(path.join(ROOT, 'src', 'style.css')));
  const cssFiles = fs.readdirSync(path.join(ROOT, 'src', 'styles')).filter((f) => f.endsWith('.css'));
  let hard = 0, total = 0;
  const baseCss = fs.readFileSync(path.join(ROOT, 'src', 'styles', '01-base.css'), 'utf8');
  check('样式 · 字号令牌定义（--fs-scale 与 --fs-xs）', /--fs-scale:\s*1/.test(baseCss) && /--fs-xs:\s*calc\(/.test(baseCss));
  cssFiles.forEach((f) => {
    const t = fs.readFileSync(path.join(ROOT, 'src', 'styles', f), 'utf8');
    const m = t.match(/font-size:\s*\d+(?:\.\d+)?px/g) || [];
    hard += m.length; total += 1;
  });
  check('样式 · 硬编码 px 字号仅保留大标题（<= 20）', hard <= 20, hard + ' 条 / ' + total + ' 个样式文件');
  const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  check('样式 · index.html 引用 6 层样式', ['01-base.css', '02-shell.css', '03-panels.css', '04-modules.css', '05-pages.css', '06-polish.css']
    .every((f) => idx.includes('src/styles/' + f)));
  check('图标 · 旧字符按钮已换 data-icon', !/id="btn-new"[^>]*>＋</.test(idx) && idx.includes('data-icon="copy"') && idx.includes('data-icon="trash"'));
  check('模块 · 新模块已登记 index/selftest', ['ui.js', 'selectionbar.js', 'tour.js', 'assetdoctor.js', 'exportpreview.js', 'lazy.js', 'cmdk.js', 'inspector-color.js', 'mcp-core.js', 'mcp-visual.js', 'mcp-panel.js'].every((f) =>
    idx.includes('src/' + f) && fs.readFileSync(path.join(ROOT, 'tests', 'selftest.html'), 'utf8').includes('../src/' + f)));
  check('模块 · 非首屏模块不在生产页同步加载', !/<script src="src\/(mockup|favorites|samples)\.js">/.test(idx) && /<script src="src\/lazy\.js">/.test(idx));
  check('模块 · 压缩 Worker 与虚拟滚动代码存在', fs.existsSync(path.join(ROOT, 'src', 'workers', 'compress-worker.js'))
    && fs.readFileSync(path.join(ROOT, 'src', 'projectStore.js'), 'utf8').includes('gzipViaWorker')
    && fs.readFileSync(path.join(ROOT, 'src', 'layers.js'), 'utf8').includes('VLIMIT'));
}

app.whenReady().then(async () => {
  const lines = [];
  let pass = 0, fail = 0;
  const check = (name, cond, detail) => {
    if (cond) { pass++; lines.push('PASS | ' + name + (detail ? ' | ' + detail : '')); }
    else { fail++; lines.push('FAIL | ' + name + (detail ? ' | ' + detail : '')); }
  };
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
  try {
    staticChecks(check);
    await win.loadURL(base + '/index.html');
    await win.webContents.executeJavaScript("localStorage.setItem('dcstudio.onboarded','1'); localStorage.setItem('dcstudio.tourDone','1'); 1");
    await win.loadURL(base + '/index.html');
    for (let i = 0; i < 100; i++) {
      if (await win.webContents.executeJavaScript('!!(window.DC && DC.projects && document.body.classList.contains("view-launcher"))')) break;
      await wait(100);
    }
    const res = await win.webContents.executeJavaScript(`(async () => {
      const out = [];
      const ok = (n, c, d) => out.push({ n, c: !!c, d: d === undefined ? '' : String(d) });
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      ok('运行版本 1.2.0', DC.VERSION === '1.2.0', DC.VERSION);
      ok('主题包 8 套（含石墨/极光）', DC.prefs.THEMES.length === 8 && DC.prefs.THEMES.some((t) => t.k === 'graphite') && DC.prefs.THEMES.some((t) => t.k === 'aurora'), DC.prefs.THEMES.length);
      DC.prefs.set('theme', 'aurora'); DC.prefs.set('mode', 'light');
      await sleep(40);
      ok('主题切换落地到根节点', document.documentElement.dataset.theme === 'aurora' && document.documentElement.dataset.mode === 'light');
      const con = DC.ui.auditContrast();
      ok('对比度自检全部通过（极光浅色）', con.every((r) => r.ok), con.filter((r) => !r.ok).map((r) => r.name).join(','));
      DC.prefs.set('theme', 'forge'); DC.prefs.set('mode', 'dark');

      const p = await DC.projects.create({ name: 'v1 功能验收' });
      await DC.projects.open(p.id);
      const d = DC.templates.backpack(); const pr = DC.projects.active();
      pr.docs[d.id] = d; pr.order.push(d.id); pr.lastDocId = d.id;
      DC.S.docs = pr.docs; DC.S.order = pr.order; DC.S.active = d.id;
      DC.store.invalidateDocPool(); DC.store.resetHistory();
      DC.app.refreshAll(); DC.launcher.showEditor(); DC.workspaces.show('design', false);
      await DC.projects.saveNow();
      await sleep(80);

      // 字号三档真正生效
      DC.prefs.set('font', 'small'); await sleep(10);
      const fsSmall = parseFloat(getComputedStyle(document.querySelector('.statusbar')).fontSize);
      DC.prefs.set('font', 'large'); await sleep(10);
      const fsLarge = parseFloat(getComputedStyle(document.querySelector('.statusbar')).fontSize);
      DC.prefs.set('font', 'standard');
      ok('界面字号三档改变实际字号', fsLarge > fsSmall && fsLarge >= fsSmall * 1.1, fsSmall + 'px → ' + fsLarge + 'px');

      // 工具条浮层
      document.getElementById('btn-view-pop').click();
      ok('视图浮层可打开', !document.getElementById('view-pop').hidden && document.getElementById('btn-view-pop').getAttribute('aria-expanded') === 'true');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      ok('Esc 关闭视图浮层', document.getElementById('view-pop').hidden);
      document.getElementById('btn-preview-pop').click();
      ok('预览浮层含模拟分辨率与 GUI Scale', !document.getElementById('preview-pop').hidden && !!document.getElementById('preview-pop').querySelector('#sel-gui-scale'));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      // 状态栏缩放菜单
      document.getElementById('st-zoom').click();
      const zm = document.querySelector('.zoom-menu');
      ok('状态栏缩放菜单打开', !!zm && zm.querySelectorAll('.zoom-menu-item').length >= 6);
      const z150 = Array.from(zm.querySelectorAll('.zoom-menu-item')).find((b) => b.textContent === '150%');
      if (z150) z150.click();
      ok('缩放菜单可设置 150%', Math.abs(DC.S.zoom - 1.5) < 0.001, DC.S.zoom);
      document.getElementById('btn-zoom-fit').click();

      // toast 去重
      const root = document.getElementById('toast-root');
      root.innerHTML = '';
      DC.toast('验收去重 toast', 'ok'); DC.toast('验收去重 toast', 'ok');
      ok('toast 1.5 秒内同文案去重', root.querySelectorAll('.toast').length === 1, root.querySelectorAll('.toast').length);
      root.innerHTML = '';

      // 命令面板 2.0
      DC.cmdk.open();
      const inp = document.querySelector('.cmdk-inp');
      inp.value = '背包'; inp.dispatchEvent(new Event('input'));
      ok('命令面板统一搜索出分组结果', document.querySelectorAll('.cmdk-group').length >= 2 && document.querySelectorAll('.cmdk-item').length >= 2,
        document.querySelectorAll('.cmdk-group').length + ' 组 / ' + document.querySelectorAll('.cmdk-item').length + ' 项');
      inp.value = '主题 石墨'; inp.dispatchEvent(new Event('input'));
      const first = document.querySelector('.cmdk-item');
      ok('命令面板内联参数「主题 石墨」', !!first && first.textContent.includes('石墨'), first && first.textContent);
      first.click(); await sleep(60);
      ok('内联参数执行切换主题', DC.prefs.get('theme') === 'graphite', DC.prefs.get('theme'));
      DC.prefs.set('theme', 'forge');
      DC.cmdk.open();
      const inp2 = document.querySelector('.cmdk-inp');
      inp2.value = '切换网格'; inp2.dispatchEvent(new Event('input'));
      const row = Array.from(document.querySelectorAll('.cmdk-item')).find((x) => x.textContent.includes('切换网格'));
      if (row) row.click();
      await sleep(60);
      const rec = JSON.parse(localStorage.getItem('dcstudio.cmdkRecent') || '[]');
      ok('命令面板记录最近使用', rec.indexOf('切换网格') === 0, rec.join(','));
      if (DC.prefs.get('grid') !== true) DC.prefs.set('grid', true);

      // 选中浮动条
      DC.S.sel = d.comps.slice(0, 2).map((c) => c.id);
      DC.app.refreshAll();
      const bar = document.getElementById('sel-bar');
      ok('多选浮动对齐条出现', !!bar && !bar.hidden && bar.querySelectorAll('.sbar-btn').length >= 8, bar ? bar.querySelectorAll('.sbar-btn').length : 0);
      const leftBtn = bar && Array.from(bar.querySelectorAll('.sbar-btn')).find((b) => b.title === '左对齐');
      const before = DC.store.byId(DC.S.sel[0]).p.x;
      if (leftBtn) leftBtn.click();
      ok('浮动条左对齐可执行并产生一次撤销', !!leftBtn && DC.store.canUndo() && DC.store.byId(DC.S.sel[0]).p.x !== undefined, 'before=' + before);
      DC.store.undo(); DC.S.sel = []; DC.app.refreshAll();
      ok('空选时浮动条隐藏', bar && bar.hidden);

      // 引导
      localStorage.removeItem('dcstudio.tourDone');
      DC.tour.start();
      ok('3 步引导可启动并显示卡片', DC.tour.isActive() && !!document.querySelector('.tour-card'));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(30);
      ok('Esc 结束引导并写入完成标记', !DC.tour.isActive() && localStorage.getItem('dcstudio.tourDone') === '1');

      // 素材医生 / 只读设计稿 / 诊断性能
      const docs = DC.assetDoctor.analyze();
      ok('素材医生可分析素材', Array.isArray(docs.unused) && Array.isArray(docs.dupes) && docs.all.length === DC.assets.list().length, docs.all.length + ' 个素材');
      const html = DC.exportPreview.buildHtml(DC.projects.active());
      ok('只读设计稿 HTML 生成', html.startsWith('<!DOCTYPE html>') && html.includes('pe-stage') && html.includes('背包') && !html.includes('<script src'), html.length + ' 字节');
      const perf = DC.diag.perf();
      ok('性能打点记录启动耗时', typeof perf.bootMs === 'number' && perf.bootMs >= 0 && Array.isArray(perf.marks) && perf.marks.length > 0, 'boot ' + perf.bootMs + 'ms / render ' + perf.renderMs + 'ms');
      ok('缓存渲染耗时', typeof perf.renderMs === 'number' && perf.renderMs >= 0, perf.renderMs + 'ms');

      // 左栏 tab 跟随工作区
      DC.workspaces.show('logic', false);
      const tabOn = document.querySelector('#left-tabs .tab.active');
      ok('切到逻辑工作区时左栏自动切到工具', tabOn && tabOn.dataset.tab === 'tools', tabOn && tabOn.dataset.tab);
      DC.workspaces.show('design', false);

      // 左栏 tab 只切左栏局部面板；不再反向切顶部工作区（顶部→左栏单向联动保留）
      DC.workspaces.show('assets', false);
      await sleep(30);
      const leftTabBtn = (n) => document.querySelector('#left-tabs .tab[data-tab="' + n + '"]');
      const tabBodyOpen = (n) => { const b = document.querySelector('.tab-body[data-body="' + n + '"]'); return !!b && !b.hidden; };
      leftTabBtn('tools').click();
      await sleep(30);
      ok('左栏工具 tab 不切到逻辑与数据工作区', DC.workspaces.current() === 'assets' && DC.workspaces.leftTab() === 'tools' && tabBodyOpen('tools')
        && document.getElementById('workspace-logic').hidden === true && document.getElementById('workspace-assets').hidden === false,
        DC.workspaces.current() + ' / ' + DC.workspaces.leftTab());
      leftTabBtn('comps').click();
      await sleep(30);
      ok('左栏组件 tab 不切到设计工作区', DC.workspaces.current() === 'assets' && DC.workspaces.leftTab() === 'comps' && tabBodyOpen('comps')
        && document.getElementById('workspace-design').hidden === true && document.getElementById('workspace-assets').hidden === false,
        DC.workspaces.current() + ' / ' + DC.workspaces.leftTab());
      leftTabBtn('assets').click();
      await sleep(30);
      ok('在资源工作区点素材 tab 仍停留在资源页', DC.workspaces.current() === 'assets' && tabBodyOpen('assets') && document.querySelector('#left-tabs .tab.active').dataset.tab === 'assets');
      leftTabBtn('assets').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await sleep(20);
      ok('左栏 tab 方向键切换且不切工作区', DC.workspaces.current() === 'assets' && DC.workspaces.leftTab() === 'tools' && document.activeElement === leftTabBtn('tools'), DC.workspaces.leftTab());
      DC.workspaces.show('design', false);
      await sleep(20);
      leftTabBtn('assets').click();
      await sleep(20);
      ok('设计工作区点素材 tab 也不跳离设计', DC.workspaces.current() === 'design' && DC.workspaces.leftTab() === 'assets' && document.getElementById('workspace-design').hidden === false);

      // 资源工作区页实时刷新
      DC.workspaces.show('assets', false);
      await sleep(30);
      const pngTiny = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const cnt0 = Number(document.getElementById('ws-assets-count').textContent);
      const refs0 = Number(document.getElementById('ws-asset-refs').textContent);
      await DC.assets.put({ path: '实时刷新验证.png', dataUrl: pngTiny, w: 1, h: 1 });
      await sleep(60);
      const cnt1 = Number(document.getElementById('ws-assets-count').textContent);
      const recentRow = document.querySelector('#ws-asset-list .ws-asset-row');
      ok('资源页实时刷新：新增素材后计数与最近导入立即更新', cnt1 === cnt0 + 1 && !!recentRow && recentRow.textContent.indexOf('实时刷新验证.png') >= 0,
        cnt0 + '→' + cnt1 + ' / ' + (recentRow ? recentRow.textContent.slice(0, 30) : 'none'));
      DC.store.addComp('texture', { x: 5, y: 5, width: 12, height: 12, texture: '实时刷新验证.png' });
      await sleep(40);
      const refs1 = Number(document.getElementById('ws-asset-refs').textContent);
      ok('资源页实时刷新：组件引用变化后界面引用立即更新', refs1 === refs0 + 1, refs0 + '→' + refs1);
      const tmpAdded = DC.store.doc().comps.find((c) => c.p && c.p.texture === '实时刷新验证.png');
      if (tmpAdded) DC.store.removeComps([tmpAdded.id]);
      await DC.assets.remove('实时刷新验证.png');
      await sleep(60);
      ok('资源页实时刷新：删除素材后计数立即回落', Number(document.getElementById('ws-assets-count').textContent) === cnt0, document.getElementById('ws-assets-count').textContent);

      // 在资源工作区从左栏组件库加组件：自动回设计显示画布并保留组件 tab
      leftTabBtn('comps').click();
      await sleep(20);
      const compsBefore = DC.store.doc().comps.length;
      const labelItem = document.querySelector('#comp-grid .comp-item[data-type="label"]');
      if (labelItem) labelItem.click();
      await sleep(60);
      ok('资源页从左栏添加组件后自动回设计画布并保留组件面板', DC.workspaces.current() === 'design' && DC.workspaces.leftTab() === 'comps'
        && document.getElementById('workspace-design').hidden === false && DC.store.doc().comps.length === compsBefore + 1,
        DC.workspaces.current() + ' / ' + DC.workspaces.leftTab() + ' / ' + compsBefore + '→' + DC.store.doc().comps.length);
      const addedLabel = DC.store.doc().comps[DC.store.doc().comps.length - 1];
      if (addedLabel) DC.store.removeComps([addedLabel.id]);
      DC.workspaces.show('design', false);
      DC.app.refreshAll();
      await sleep(20);

      // 逻辑与数据：内嵌变量工作台 + 标签化收纳；九宫格切图入口移除
      const lvTest = DC.store.addComp('label', { x: 2, y: 2, width: 40, height: 10, texts: ['{逻辑跳转变量}'] });
      lvTest.name = '逻辑跳转标签';
      lvTest.actions = { click: "方法.设置变量值('逻辑跳转变量', 1);" };
      DC.app.refreshAll();
      DC.workspaces.show('logic', false);
      await sleep(80);
      const ltab = (n) => document.querySelector('#ws-logic-tabs [data-logic-tab="' + n + '"]');
      const lpanelOpen = (n) => { const p = document.querySelector('#workspace-logic [data-logic-panel="' + n + '"]'); return !!p && !p.hidden; };
      ok('逻辑工作区默认内嵌变量工作台', DC.workspaces.current() === 'logic' && DC.workspaces.logicTab() === 'vars' && lpanelOpen('vars') && !!document.querySelector('#ws-vars-workbench .vr-top'));
      ltab('data').click(); await sleep(30);
      ok('逻辑工作区 · 共享数据标签页', DC.workspaces.logicTab() === 'data' && lpanelOpen('data') && !lpanelOpen('vars') && !!document.querySelector('[data-logic-panel="data"] [data-project-tab="constants"]'));
      ltab('tools').click(); await sleep(30);
      ok('逻辑工作区 · 规则与工具标签页', DC.workspaces.logicTab() === 'tools' && lpanelOpen('tools') && !lpanelOpen('data') && !!document.querySelector('[data-logic-panel="tools"] [data-command="btn-gen-grid"]'));
      ltab('vars').click(); await sleep(30);
      ok('逻辑工作区 · 切回变量与引用', DC.workspaces.logicTab() === 'vars' && lpanelOpen('vars') && !lpanelOpen('tools'));
      const vbox = document.getElementById('ws-vars-workbench');
      const vhead = vbox ? Array.from(vbox.querySelectorAll('.vr-head')).find((h) => h.querySelector('b') && h.querySelector('b').textContent === '逻辑跳转变量') : null;
      if (vhead) vhead.click();
      await sleep(20);
      const vref = vhead ? vhead.parentElement.querySelector('.vr-refs .sd-file') : null;
      if (vref) vref.click();
      await sleep(60);
      ok('逻辑工作台 · 点变量引用回到设计并选中组件', DC.workspaces.current() === 'design' && DC.S.sel.indexOf(lvTest.id) >= 0
        && document.getElementById('workspace-design').hidden === false, DC.workspaces.current() + ' / sel=' + DC.S.sel.length);
      DC.store.removeComps([lvTest.id]);
      DC.workspaces.show('design', false);
      DC.app.refreshAll();
      await sleep(20);
      ok('九宫格切图入口已移除', !document.getElementById('btn-slice9') && !document.querySelector('[data-command="btn-slice9"]') && typeof DC.render.slice9 === 'undefined');

      // 槽位网格优化：画布居中 / 背景尺寸正确 / 组件名不重复 / 重复编号自动顺延
      DC.workspaces.show('design', false);
      await sleep(30);
      const gdoc = DC.store.doc();
      const gBefore = new Set(gdoc.comps.map((c) => c.id));
      const g1 = DC.templates.genGrid({ cols: 4, rows: 2, gap: 18, size: 16, startId: 0, prefix: 'testgrid_', scale: false, bg: true, avoidDuplicates: true });
      const gAfter1 = DC.store.doc().comps.filter((c) => !gBefore.has(c.id));
      const gSlots1 = gAfter1.filter((c) => c.type === 'slot');
      const gBg = gAfter1.find((c) => c.type === 'texture');
      const gx = Math.round((gdoc.canvas.w - g1.gridW) / 2), gy = Math.round((gdoc.canvas.h - g1.gridH) / 2);
      ok('槽位网格 · 自动画布居中 + 背景尺寸/数量正确', g1.gridW === 70 && g1.gridH === 34 && g1.slots === 8 && gSlots1.length === 8 && !!gBg
        && gBg.p.width === 70 && gBg.p.height === 34 && DC.render.evalNum(gSlots1[0].p.x) === gx && DC.render.evalNum(gSlots1[0].p.y) === gy
        && DC.render.evalNum(gBg.p.x) === gx && new Set(gAfter1.map((c) => c.name)).size === gAfter1.length,
        JSON.stringify({ gridW: g1.gridW, gridH: g1.gridH, slots: g1.slots, bg: gBg && [gBg.p.x, gBg.p.y, gBg.p.width, gBg.p.height], first: gSlots1[0] && [gSlots1[0].p.x, gSlots1[0].p.y], origin: [gx, gy] }));
      const g2 = DC.templates.genGrid({ cols: 4, rows: 2, gap: 18, size: 16, startId: 0, prefix: 'testgrid_', scale: false, bg: true, avoidDuplicates: true });
      const gAfter2 = DC.store.doc().comps.filter((c) => !gBefore.has(c.id));
      const namesAll = gAfter2.map((c) => c.name);
      const idsAll = gAfter2.filter((c) => c.type === 'slot').map((c) => c.p.identifier);
      ok('槽位网格 · 重复生成时编号顺延且组件名不重名', g2.shifted === true && g2.startId === 8 && idsAll.indexOf('testgrid_8') >= 0 && new Set(idsAll).size === idsAll.length
        && new Set(namesAll).size === namesAll.length, JSON.stringify({ shifted: g2.shifted, start: g2.startId, ids: idsAll.slice(-3) }));
      DC.store.removeComps(gAfter2.map((c) => c.id));
      await sleep(20);

      // v1.2.0 素材工作台（资源页大改）
      const hubPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      await DC.assets.put({ path: 'elysia-hub-test.png', dataUrl: hubPng });
      await sleep(40);
      DC.workspaces.show('assets', false);
      await sleep(70);
      ok('素材工作台 · 资源页渲染卡片与筛选', !!document.querySelector('#ah-grid .ah-card') && document.querySelectorAll('#ah-filters [data-ah-filter]').length >= 7
        && document.getElementById('ws-asset-list').textContent.indexOf('elysia-hub-test.png') >= 0,
        document.querySelectorAll('#ah-grid .ah-card').length + ' 张卡片');
      const ahSearch = document.getElementById('ah-search');
      if (ahSearch) { ahSearch.value = 'elysia-hub-test'; ahSearch.dispatchEvent(new Event('input', { bubbles: true })); }
      await sleep(30);
      ok('素材工作台 · 搜索过滤', document.querySelectorAll('#ah-grid .ah-card').length === 1 && document.querySelector('#ah-grid .ah-card').textContent.indexOf('elysia-hub-test') >= 0);
      const ahCardZoom = document.querySelector('#ah-grid .ah-card-zoom');
      ok('素材工作台 · 素材卡片提供放大按钮', !!ahCardZoom);
      if (ahCardZoom) ahCardZoom.click(); else document.querySelector('#ah-grid .ah-card').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await sleep(50);
      ok('素材工作台 · 卡片放大按钮/双击打开灯箱', !!document.querySelector('.ah-lightbox'));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(30);
      document.querySelector('#ah-grid .ah-card').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await sleep(60);
      const ahLb2 = document.querySelector('.ah-lightbox');
      const ahWheel0 = ahLb2 && ahLb2.querySelector('#ah-lightbox-pct') ? ahLb2.querySelector('#ah-lightbox-pct').textContent : '';
      if (ahLb2) { const stg = ahLb2.querySelector('.ah-lightbox-stage'); if (stg) stg.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true })); }
      await sleep(30);
      const ahWheel1 = ahLb2 && ahLb2.querySelector('#ah-lightbox-pct') ? ahLb2.querySelector('#ah-lightbox-pct').textContent : '';
      ok('素材工作台 · 双击图片打开灯箱并可用滚轮缩放', !!ahLb2 && !!ahWheel0 && !!ahWheel1 && ahWheel1 !== ahWheel0, ahWheel0 + ' → ' + ahWheel1);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(30);
      document.querySelector('#ah-grid .ah-card').click();
      await sleep(30);
      ok('素材工作台 · 点击卡片显示详情面板', document.getElementById('ah-detail').textContent.indexOf('elysia-hub-test') >= 0 && !!document.getElementById('ah-d-path'));
      const ahZoomBtn = document.getElementById('ah-d-zoom');
      if (ahZoomBtn) ahZoomBtn.click();
      await sleep(60);
      const ahLightbox = document.querySelector('.ah-lightbox');
      const ahPctBefore = ahLightbox && ahLightbox.querySelector('#ah-lightbox-pct') ? ahLightbox.querySelector('#ah-lightbox-pct').textContent : '';
      if (ahLightbox) { const zi = ahLightbox.querySelector('#ah-lightbox-zoom-in'); if (zi) zi.click(); }
      await sleep(30);
      const ahPctAfter = ahLightbox && ahLightbox.querySelector('#ah-lightbox-pct') ? ahLightbox.querySelector('#ah-lightbox-pct').textContent : '';
      ok('素材工作台 · 放大查看灯箱与缩放按钮', !!ahLightbox && !!ahLightbox.querySelector('img') && !!ahPctBefore && !!ahPctAfter && ahPctAfter !== ahPctBefore,
        ahPctBefore + ' → ' + ahPctAfter);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(30);
      ok('素材工作台 · Esc 关闭放大灯箱', !document.querySelector('.ah-lightbox'));
      const hubNewPath = '__v120hub/renamed.png';
      if (document.getElementById('ah-d-path')) document.getElementById('ah-d-path').value = hubNewPath;
      if (document.getElementById('ah-d-rename')) document.getElementById('ah-d-rename').click();
      await sleep(100);
      ok('素材工作台 · 详情改名自动重链路径', !!DC.assets.get(hubNewPath) && !DC.assets.get('elysia-hub-test.png'),
        DC.assets.list().map((a) => a.path).slice(-3).join(', '));
      await DC.assets.trash(hubNewPath);
      DC.workspaces.refresh();
      await sleep(60);
      if (ahSearch) { ahSearch.value = ''; ahSearch.dispatchEvent(new Event('input', { bubbles: true })); }
      await sleep(20);
      const ahTrash = document.querySelector('#ah-filters [data-ah-filter="trash"]');
      if (ahTrash) ahTrash.click();
      await sleep(30);
      ok('素材工作台 · 回收站视图列出已移入素材', document.querySelectorAll('#ah-grid .ah-card').length >= 1 && document.getElementById('ah-grid').textContent.indexOf('renamed.png') >= 0,
        document.querySelectorAll('#ah-grid .ah-card').length + ' 项');
      await DC.assets.restore(hubNewPath);
      await DC.assets.remove(hubNewPath);
      await sleep(30);
      DC.workspaces.show('design', false);
      await sleep(20);

      // 懒加载：生产页初始未加载 mockup / favorites / samples
      ok('按需加载 · 初始未加载非首屏模块', typeof DC.mockup === 'undefined' && typeof DC.favorites === 'undefined' && typeof DC.samples === 'undefined',
        [typeof DC.mockup, typeof DC.favorites, typeof DC.samples].join('/'));
      const mock = await DC.require('mockup');
      ok('按需加载 · require 后可用并缓存', !!mock && !!DC.mockup && !!document.querySelector('script[data-lazy="mockup"]') && (await DC.require('mockup')) === DC.mockup);
      ok('按需加载 · favorites/samples 可按需加载', !!(await DC.require('favorites')) && !!(await DC.require('samples')) && !!DC.favorites && !!DC.samples);

      // 拆出的模块
      ok('模块拆分 · cmdk 与颜色选择器独立', typeof DC.cmdk.open === 'function' && typeof DC.colorPicker.openHsvPicker === 'function');

      // U-02 多选批量字段：同值预填 / 不同值「多个值」/ X 批量
      const m1 = DC.store.addComp('texture', { x: 11, y: 20, width: 30, height: 30, texture: '255,255,255,255' });
      const m2 = DC.store.addComp('texture', { x: 55, y: 20, width: 30, height: 30, texture: '255,255,255,255' });
      DC.S.sel = [m1.id, m2.id];
      DC.app.refreshAll();
      const bulkInps = document.querySelectorAll('.inspector .multi-bulk-inp');
      const mx = bulkInps[0];
      const mw = bulkInps[2];
      ok('多选 · 差异字段显示「多个值」占位，公共字段预填', !!mx && mx.placeholder === '多个值' && mx.value === '' && !!mw && mw.value === '30', (mx && mx.placeholder) + ' / width=' + (mw && mw.value));
      if (mx) { mx.value = '40'; mx.dispatchEvent(new Event('change')); }
      ok('多选 · 输入统一覆盖并一次撤销', DC.store.byId(m1.id).p.x === '40' && DC.store.byId(m2.id).p.x === '40' && DC.store.canUndo(),
        DC.store.byId(m1.id).p.x + '/' + DC.store.byId(m2.id).p.x);
      DC.store.undo();
      DC.store.removeComps([m1.id, m2.id]);
      DC.S.sel = []; DC.app.refreshAll();

      // B-04 字段置顶 / 重置
      localStorage.removeItem('dcstudio.insp.pins');
      const fc = DC.store.addComp('texture', { x: 30, y: 30, width: 44, height: 44, texture: '255,255,255,255' });
      DC.S.sel = [fc.id]; DC.app.refreshAll();
      await sleep(30);
      const fw = document.querySelector('.inspector .field-wrap[data-fkey="texture"]') || document.querySelector('.inspector .field-wrap');
      const pinBtn = fw && fw.querySelector('.field-pin');
      if (pinBtn) pinBtn.click();
      await sleep(30);
      const pins = JSON.parse(localStorage.getItem('dcstudio.insp.pins') || '{}');
      ok('属性 · 字段可置顶并持久化', Object.keys(pins).some((k) => pins[k].length > 0), JSON.stringify(pins).slice(0, 80));
      const beforeW = fc.p.texture;
      const rstBtn = document.querySelector('.inspector .field-wrap[data-fkey="texture"] .field-reset');
      if (rstBtn) rstBtn.click();
      await sleep(30);
      ok('属性 · 字段重置为默认且可撤销', !!rstBtn && fc.p.texture !== beforeW && DC.store.canUndo(), beforeW + ' → ' + fc.p.texture);
      DC.store.removeComps([fc.id]); DC.store.undo();
      DC.store.undo(); DC.S.sel = []; DC.app.refreshAll();
      localStorage.removeItem('dcstudio.insp.pins');

      // B-05 项目标签 / 元数据
      const pid = DC.projects.active().id;
      const metaOk = await DC.projects.updateProjectMeta(pid, { tags: ['测试', '发布'] });
      ok('项目中心 · 标签写入项目元数据', metaOk && ((await DC.projects.list()).find((x) => x.id === pid).tags || []).length === 2);

      // F-02 发布自动修复
      const fxDoc = DC.store.doc();
      const fxComp = DC.store.addComp('texture', { x: 20, y: 20, width: 20, height: 20, texture: '255,255,255,255', texts: ['§z测试'] });
      fxComp.p.minDistanceX = 5; fxComp.p.maxDistanceX = 2; fxComp.p.distanceX = 9;
      fxDoc.props.priority = 9; fxDoc.imports = ['某界面.yml'];
      const fxRes = DC.audit.autoFixAll();
      ok('发布检查 · 自动修复 priority/扩展名/距离/非法颜色码', fxRes.count >= 4 && fxDoc.props.priority === 5 && fxDoc.imports[0] === '某界面'
        && fxComp.p.distanceX === 5 && fxComp.p.texts[0] === '测试', fxRes.count + ' 项：' + fxRes.fixes.slice(0, 4).join('；'));
      DC.store.removeComps([fxComp.id]);
      DC.store.undo();
      DC.app.refreshAll();

      // F-04 设计令牌
      const prj = DC.projects.active();
      if (!Array.isArray(prj.tokens)) prj.tokens = [];
      prj.tokens.push({ id: 'tk_test', name: '测试主色', kind: 'color', value: '10,20,30,255' });
      ok('设计令牌 · {{令牌名}} 导出/预览展开为字面量', DC.project.constExpand('{{测试主色}}', 'export') === '10,20,30,255'
        && DC.project.constExpand('{{测试主色}}', 'eval') === '10,20,30,255', DC.project.constExpand('{{测试主色}}', 'export'));
      prj.tokens.pop();

      // F-01 多分辨率并排预览
      const mresHtml = DC.exportPreview.buildResDocument(DC.store.doc());
      ok('多分辨率预览 · 生成 4 档逻辑画布文档', mresHtml.includes('mr-stage') && mresHtml.includes('640 × 360') && (mresHtml.match(/<section/g) || []).length === 4, mresHtml.length + ' 字节');
      DC.exportPreview.multiResDialog(DC.store.doc());
      ok('多分辨率预览 · 弹窗渲染 4 个 iframe', document.querySelectorAll('#modal-root iframe.mr-frame').length === 4);
      DC.modal.close();

      // 项目中心视图切换
      DC.launcher.showLauncher(); await sleep(60);
      ok('项目中心 · 卡片 ⋯ 菜单与视图切换存在', !!document.querySelector('.lv-card-menu-btn') && !!document.querySelector('.lv-view-toggle'));
      const listBtn = Array.from(document.querySelectorAll('.lv-view-toggle button')).find((b) => b.textContent === '列表');
      if (listBtn) listBtn.click();
      await sleep(80);
      ok('项目中心 · 列表视图生效', !!document.querySelector('.lv-grid.list'));
      const gridBtn = Array.from(document.querySelectorAll('.lv-view-toggle button')).find((b) => b.textContent === '卡片');
      if (gridBtn) gridBtn.click();
      await sleep(80);
      const tagChip = Array.from(document.querySelectorAll('.lv-tag-chip')).find((b) => b.textContent.includes('测试'));
      ok('项目中心 · 标签筛选条渲染', !!tagChip);
      try { localStorage.removeItem('dcstudio.projTags'); } catch (e) {}
      DC.launcher.showEditor(); DC.workspaces.show('design', false);
      await sleep(40);

      // 越界角标
      const far = DC.store.addComp('texture', { x: 9999, y: 9999, width: 10, height: 10, texture: '255,255,255,255' });
      DC.render.draw();
      const node = document.querySelector('.comp[data-id="' + far.id + '"]');
      ok('越界组件显示问题角标', !!node && !!node.querySelector('.issue-badge'), node && node.querySelector('.issue-badge') ? node.querySelector('.issue-badge').title : '无');
      DC.store.removeComps([far.id]);
      DC.app.refreshAll();
      return out;
    })()`);
    res.forEach((r) => check(r.n, r.c, r.d));
    // 引导自动触发受控：带跳过标记时不出现
    const noTour = await win.webContents.executeJavaScript('(() => { DC.tour.maybeStart(); return !DC.tour.isActive(); })()');
    check('已标记 tourDone 时不再自动引导', !!noTour);
  } catch (e) {
    check('验收脚本执行', false, e && e.stack || e);
  }
  const txt = lines.join('\n');
  console.log(txt);
  console.log('V1-CHECK ' + pass + '/' + (pass + fail));
  try { server.close(); } catch (e) { /* ignore */ }
  app.exit(fail ? 1 : 0);
});
