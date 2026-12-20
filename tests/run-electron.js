/* ===========================================================
   tests/run-electron.js — 在 Electron 里跑自测（不依赖外部服务器）
   用法：npm test
   =========================================================== */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

app.disableHardwareAcceleration();
app.setPath('userData', path.join(os.tmpdir(), 'dc-studio-test-run'));

const ROOT = path.join(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.yml': 'text/yaml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(String(req.url || '/').split('?')[0]);
      if (p === '/') p = '/index.html';
      const fp = path.join(ROOT, p);
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.statusCode = 404;
        res.end('404');
        return;
      }
      res.setHeader('Content-Type', MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream');
      fs.createReadStream(fp).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function runRuntimeIpcTest() {
  const fails = [];
  const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-runtime-ipc-'));
  const oldRoot = process.env.DC_RUNTIME_ROOT;
  const projectId = 'prj_ipc_regression';
  const textureDir = path.join(runtimeRoot, 'textures');
  let ipcWin = null;
  let runtimeMain = null;
  try {
    process.env.DC_RUNTIME_ROOT = runtimeRoot;
    fs.mkdirSync(textureDir, { recursive: true });
    const sharedGui = path.join(runtimeRoot, 'server', 'plugins', 'DragonCore', 'Gui');
    fs.mkdirSync(sharedGui, { recursive: true });
    runtimeMain = require('../src/runtime-main');
    runtimeMain.saveConfig(projectId, { textureDir });
    runtimeMain.init({ getWindow: () => ipcWin });
    ipcWin = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(ROOT, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    await ipcWin.loadURL(pathToFileURL(path.join(__dirname, 'runtime-ipc.html')).href);
    const result = await ipcWin.webContents.executeJavaScript(`(async () => {
      const enc = new TextEncoder();
      const yaml = 'match: "GuiInventory"\\nthrough: false\\npriority: 1\\n';
      const slot = 'slots:\\n  bag:\\n    limit: []\\n';
      const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x01]);
      const r = await electronAPI.runtime.syncProject(${JSON.stringify(projectId)}, {
        gui: [
          { name: '真实界面.yml', data: enc.encode(yaml) },
          { name: '数组界面.yml', data: Array.from(enc.encode(yaml)) },
          { name: '序列化界面.yml', data: { type: 'Buffer', data: Array.from(enc.encode(yaml)) } }
        ],
        slotConfig: enc.encode(slot),
        clientTextures: { enabled: true, files: [{ rel: 'bag/图标.png', data: png }] }
      });
      const bad = await electronAPI.runtime.syncProject(${JSON.stringify(projectId)}, {
        gui: [{ name: '真实界面.yml', data: { invalid: true } }],
        slotConfig: 'should-not-write'
      });
      return { r, bad };
    })()`);
    const guiDir = path.join(runtimeRoot, 'projects', projectId, 'server', 'plugins', 'DragonCore', 'Gui');
    const slotFile = path.join(runtimeRoot, 'projects', projectId, 'server', 'plugins', 'DragonCore', 'SlotConfig.yml');
    const yaml = 'match: "GuiInventory"\nthrough: false\npriority: 1\n';
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x01]);
    if (!result.r || !result.r.ok || result.r.written !== 3 || !result.r.slotConfig
      || !result.r.textures || result.r.textures.written !== 1 || result.r.mirrored !== true) {
      fails.push('FAIL | 真实 IPC | 同步结果异常 ' + JSON.stringify(result.r));
    }
    ['真实界面.yml', '数组界面.yml', '序列化界面.yml'].forEach((name) => {
      if (!fs.existsSync(path.join(guiDir, name)) || fs.readFileSync(path.join(guiDir, name), 'utf8') !== yaml) {
        fails.push('FAIL | 真实 IPC | Gui 字节解码错误 ' + name + ' '
          + (fs.existsSync(path.join(guiDir, name)) ? JSON.stringify(fs.readFileSync(path.join(guiDir, name), 'utf8')) : '文件不存在'));
      }
      if (!fs.existsSync(path.join(sharedGui, name)) || fs.readFileSync(path.join(sharedGui, name), 'utf8') !== yaml) {
        fails.push('FAIL | 真实 IPC | 共享服务端镜像未更新 ' + name);
      }
    });
    if (!fs.existsSync(slotFile) || fs.readFileSync(slotFile, 'utf8') !== 'slots:\n  bag:\n    limit: []\n') {
      fails.push('FAIL | 真实 IPC | SlotConfig 字节解码错误 '
        + (fs.existsSync(slotFile) ? JSON.stringify(fs.readFileSync(slotFile, 'utf8')) : '文件不存在'));
    }
    if (!fs.readFileSync(path.join(textureDir, 'bag', '图标.png')).equals(png)) {
      fails.push('FAIL | 真实 IPC | 材质二进制解码错误');
    }
    if (!result.bad || result.bad.ok !== false || fs.readFileSync(path.join(guiDir, '真实界面.yml'), 'utf8') !== yaml) {
      fails.push('FAIL | 真实 IPC | 非法数据未拒绝或覆盖了旧文件');
    }
    const restored = await ipcWin.webContents.executeJavaScript(`(async () => {
      const restored = await electronAPI.runtime.restoreFiles(${JSON.stringify(projectId)}, {
        '真实界面.yml': new TextEncoder().encode('restored: true\\n')
      });
      const cleared = await electronAPI.runtime.syncProject(${JSON.stringify(projectId)}, { slotConfig: null });
      return { restored, cleared };
    })()`);
    if (!restored.restored || restored.restored.ok !== true || fs.readFileSync(path.join(guiDir, '真实界面.yml'), 'utf8') !== 'restored: true\n') {
      fails.push('FAIL | 真实 IPC | 文件恢复字节解码错误');
    }
    if (!restored.cleared || restored.cleared.ok !== true || restored.cleared.slotConfig !== false || fs.existsSync(slotFile)) {
      fails.push('FAIL | 真实 IPC | SlotConfig 空值删除失败');
    }
    fs.renameSync(sharedGui, sharedGui + '-ok');
    fs.writeFileSync(sharedGui, 'blocked');
    const mirrorFailure = await ipcWin.webContents.executeJavaScript(`electronAPI.runtime.syncProject(${JSON.stringify(projectId)}, {
      gui: [{ name: '镜像失败.yml', data: new TextEncoder().encode('match: "GuiMirrorFailure"\\n') }]
    })`);
    if (!mirrorFailure || mirrorFailure.ok !== true || mirrorFailure.mirrored !== false
      || !Array.isArray(mirrorFailure.failed) || mirrorFailure.failed.length === 0) {
      fails.push('FAIL | 真实 IPC | 共享服务端镜像失败被误报 ' + JSON.stringify(mirrorFailure));
    }
    const text = fails.length ? fails.join('\n') : 'RUNTIME-IPC 9/9';
    return { fails, text };
  } catch (e) {
    fails.push('FAIL | 真实 IPC | ' + (e && e.stack || e));
    return { fails, text: fails.join('\n') };
  } finally {
    if (runtimeMain) runtimeMain.shutdown();
    if (ipcWin) ipcWin.destroy();
    if (oldRoot === undefined) delete process.env.DC_RUNTIME_ROOT;
    else process.env.DC_RUNTIME_ROOT = oldRoot;
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
  }
}

app.whenReady().then(async () => {
  const server = await startServer();
  const port = server.address().port;
  const win = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    webPreferences: {
      backgroundThrottling: false,
      preload: path.join(__dirname, 'workspace-shell-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.webContents.on('console-message', (event, level, message) => {
    if (level >= 3) console.log('RENDERER ' + message);
  });
  let code = 1;
  try {
    await win.loadURL('http://127.0.0.1:' + port + '/tests/selftest.html');
    const deadline = Date.now() + 180000;
    let title = '';
    while (Date.now() < deadline) {
      title = await win.webContents.executeJavaScript('document.title');
      if (/RESULT|CRASH/.test(title)) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    const text = await win.webContents.executeJavaScript("document.getElementById('RESULT').textContent || ''");
    console.log(text);
    let fails = String(text).split('\n').filter((x) => x.startsWith('FAIL'));

    const base = 'http://127.0.0.1:' + port;
    await win.loadURL(base + '/index.html');
    await win.webContents.executeJavaScript("localStorage.setItem('dcstudio.onboarded', '1'); localStorage.setItem('dcstudio.tourDone', '1')");
    await win.loadURL(base + '/index.html');
    const shellDeadline = Date.now() + 30000;
    while (Date.now() < shellDeadline) {
      const ready = await win.webContents.executeJavaScript('!!(window.DC && DC.projects && document.body.classList.contains("view-launcher"))');
      if (ready) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/tests/workspace-shell.test.js';
      script.onload = resolve;
      script.onerror = () => reject(new Error('外壳验收脚本加载失败'));
      document.body.appendChild(script);
    })`);
    const shellText = await win.webContents.executeJavaScript('window.DCWorkspaceShellTest.run()');
    console.log(shellText);
    fails = fails.concat(String(shellText).split('\n').filter((x) => x.startsWith('FAIL')));

    await win.webContents.executeJavaScript(`(async () => {
      const p = await DC.projects.create({ name: '窄窗口自动验收' });
      await DC.projects.open(p.id);
      const d = DC.templates.backpack();
      const project = DC.projects.active();
      project.docs[d.id] = d; project.order.push(d.id); project.lastDocId = d.id;
      DC.S.docs = project.docs; DC.S.order = project.order; DC.S.active = d.id;
      DC.store.invalidateDocPool(); DC.store.resetHistory();
      DC.app.refreshAll(); DC.launcher.showEditor(); DC.workspaces.show('design', false);
      await DC.projects.saveNow();
    })()`);

    win.setSize(720, 620);
    await new Promise((r) => setTimeout(r, 180));
    const narrow = await win.webContents.executeJavaScript(`(() => {
      const toolbar = document.querySelector('.canvas-toolbar');
      const clippedList = Array.from(toolbar.children).filter((child) => {
        const r = child.getBoundingClientRect();
        const t = toolbar.getBoundingClientRect();
        return r.width > 0 && (r.right > t.right + 1 || r.left < t.left - 1);
      });
      const clipped = clippedList.length;
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        width: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        navVisible: getComputedStyle(document.getElementById('workspace-nav')).display !== 'none',
        toolbarOverflow: getComputedStyle(toolbar).overflowX,
        toolbarClipped: clipped,
        clippedInfo: clippedList.map((c) => { const r = c.getBoundingClientRect(), t = toolbar.getBoundingClientRect(); return (c.id || c.className) + ':' + Math.round(r.left) + '-' + Math.round(r.right) + '/' + Math.round(t.left) + '-' + Math.round(t.right); }),
        toolbarOkay: toolbar.scrollWidth <= toolbar.clientWidth + 1 && clipped === 0,
        hasViewPop: !!document.getElementById('btn-view-pop') && !!document.getElementById('view-pop'),
        statusZoom: !!document.getElementById('st-zoom'),
        leftTab: (document.querySelector('#left-tabs .tab.active') || {}).dataset ? document.querySelector('#left-tabs .tab.active').dataset.tab : ''
      };
    })()`);
    console.log('SHELL-RESIZE ' + JSON.stringify(narrow));
    if (narrow.overflow || !narrow.navVisible || !narrow.toolbarOkay || !narrow.hasViewPop || !narrow.statusZoom) fails.push('FAIL | 外壳 | 720px 窄窗口布局 ' + JSON.stringify(narrow));
    win.setSize(800, 600);
    const ipcResult = await runRuntimeIpcTest();
    console.log(ipcResult.text);
    fails = fails.concat(ipcResult.fails);
    code = fails.length ? 1 : 0;
  } catch (e) {
    console.log('TEST RUNNER ERROR: ' + (e && e.stack || e));
  }
  try { server.close(); } catch (e) { /* ignore */ }
  app.exit(code);
});
