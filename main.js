const { app, BrowserWindow, Menu, dialog, ipcMain, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const zipUtil = require('./src/zip-util');
const runtime = require('./src/runtime-main');
const zipJobs = require('./lib/zipJob');
const closeFlow = require('./lib/closeFlow');
const officialLinks = require('./lib/officialLinks');
const { createMcpManager } = require('./lib/mcp/server');

let win = null;
let mcpMgr = null;

/* 测试/自动化可用 DC_USER_DATA 指向隔离的用户数据目录（不影响正常启动） */
if (process.env.DC_USER_DATA) {
  try { app.setPath('userData', process.env.DC_USER_DATA); } catch (e) { /* ignore */ }
}
const isDev = !app.isPackaged;
const zipJobManager = zipJobs.createZipJobManager();
const closeState = closeFlow.createCloseFlow({
  getWindow: () => win,
  sendFlushSave: () => send('flush-save'),
  showSaveTimeout: (parent) => dialog.showMessageBoxSync(parent, {
    type: 'warning',
    title: '保存尚未完成',
    message: '编辑器还没有收到保存完成回执。\n\n可以选择重试、取消关闭，或明确承担未保存数据丢失的风险。',
    buttons: ['重试保存', '取消', '仍然关闭'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  })
});

/* 单实例：第二次启动只聚焦已有窗口，避免两个进程同时写同一个 IndexedDB */
const gotLock = app.requestSingleInstanceLock();
const allowMulti = process.argv.includes('--allow-multi-instance');
if (!gotLock && !allowMulti) {
  // 不静默退出：明确告诉用户另一个窗口已经在跑，避免以为程序没启动
  try {
    dialog.showErrorBox('龙核UI编辑器已在运行',
      '同一个工作区同时只能开一个窗口，避免两个进程同时写同一份工程数据。\n\n请切换到已打开的窗口继续编辑。');
  } catch (e) { /* ignore */ }
  app.exit(0);
}

/* 关窗保存握手：主进程等渲染层写完 IndexedDB 再真正关闭 */
/* 等渲染层注册好菜单监听后再打开命令行传入的 .dcproj */
let rendererReady = false;
let pendingProject = '';

/* ---------------- 本地设置（窗口位置 / 最近项目） ---------------- */
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
let settings = {};
let settingsTimer = null;

function loadSettings() {
  try {
    const o = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    if (o && typeof o === 'object') settings = o;
  } catch (e) { settings = {}; }
  if (!settings.window || typeof settings.window !== 'object') settings.window = {};
  if (!Array.isArray(settings.recent)) settings.recent = [];
  if (!settings.lastProject) settings.lastProject = '';
  if (!settings.keymap || typeof settings.keymap !== 'object' || Array.isArray(settings.keymap)) settings.keymap = {};
}

function saveSettings() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
      fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf8');
    } catch (e) { /* 设置写不进去不影响使用 */ }
  }, 300);
}

function pushRecent(filePath, name) {
  if (!filePath) return;
  settings.recent = (settings.recent || []).filter((r) => r && r.path !== filePath);
  settings.recent.unshift({ path: filePath, name: name || path.basename(filePath, '.dcproj'), at: Date.now() });
  settings.recent = settings.recent.slice(0, 6);
  settings.lastProject = filePath;
  saveSettings();
  buildMenu();
}

/* 窗口跑到已拔掉的显示器上时，拉回主屏 */
function safeBounds(b) {
  if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) return b;
  const ok = screen.getAllDisplays().some((d) => {
    const w = d.workArea;
    return b.x < w.x + w.width - 120 && b.x + b.width > w.x + 120
        && b.y < w.y + w.height - 80 && b.y + b.height > w.y + 80;
  });
  if (!ok) { delete b.x; delete b.y; }
  return b;
}

function send(action, payload) {
  if (win && !win.isDestroyed()) win.webContents.send('menu-action', action, payload);
}

/* 把本地 .dcproj 读成 base64 交给渲染层，走统一的导入/打开流程 */
function openProjectInRenderer(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return;
  try {
    const buf = fs.readFileSync(filePath);
    pushRecent(filePath);
    send('open-project-buffer', {
      path: filePath,
      name: path.basename(filePath),
      base64: buf.toString('base64')
    });
  } catch (e) { /* 读不到就保持当前界面 */ }
}

function projectArg(argv) {
  return (argv || []).slice(1).find((a) => /\.dcproj$/i.test(a) && fs.existsSync(a)) || '';
}

if (gotLock) {
  app.on('second-instance', (e, argv) => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    const f = projectArg(argv);
    if (f) {
      pendingProject = f;
      if (rendererReady) {
        const p = pendingProject;
        pendingProject = '';
        openProjectInRenderer(p);
      }
    }
  });
}

function createWindow() {
  closeState.reset(process.argv.includes('--smoke'));
  const sw = settings.window || {};
  // 截图模式固定窗口尺寸，避免被上次记忆的小窗口影响
  const isShot = process.argv.includes('--smoke');
  const bounds = isShot
    ? { width: 1620, height: 960 }
    : safeBounds({
        x: sw.x, y: sw.y,
        width: Math.max(1180, Number(sw.width) || 1620),
        height: Math.max(720, Number(sw.height) || 960)
      });
  win = new BrowserWindow({
    ...bounds,
    minWidth: 720,
    minHeight: 620,
    backgroundColor: '#0e1014',
    title: '龙核UI编辑器 · DragonCore UI Studio',
    /* Windows 标题栏/任务栏优先用多尺寸 ICO，小图标（16/24/32px）更清晰；其它平台用 PNG */
    icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  // 禁用 Electron 自带的 Ctrl+滚轮页面缩放，避免和画布缩放打架
  win.webContents.on('dom-ready', () => {
    try { win.webContents.setVisualZoomLevelLimits(1, 1); } catch (e) { /* ignore */ }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => {
    win.show();
    if (sw.maximized) win.maximize();
  });

  /* 记住大小与位置 */
  const remember = () => {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const b = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
    settings.window = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() };
    saveSettings();
  };
  ['resize', 'move', 'maximize', 'unmaximize'].forEach((ev) => win.on(ev, remember));
  win.on('close', (e) => {
    remember();
    zipJobManager.cleanup();
    closeState.handleClose(e);
  });

  if (process.argv.includes('--smoke')) {
    win.webContents.on('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const evArg = process.argv.find((a) => a.startsWith('--eval='));
          if (evArg) {
            const js = decodeURIComponent(evArg.slice(7));
            const r = await win.webContents.executeJavaScript(js);
            console.log('EVAL ' + (typeof r === 'string' ? r : JSON.stringify(r)));
            win.webContents.invalidate();
          await new Promise((res) => setTimeout(res, 900));
          win.webContents.invalidate();
          await new Promise((res) => setTimeout(res, 900));
          }
          if (process.argv.includes('--demo-array')) {
            const r = await win.webContents.executeJavaScript(
              '(()=>{const s=DC.store;const c=s.doc().comps.filter(x=>x.type==="slot")[0];DC.interact.selectOnly(c.id);DC.app.refreshAll();DC.ops.arrayDialog();return document.querySelectorAll(".modal-root.open").length})()'
            );
            console.log('DEMO modal=' + r);
            await new Promise((res) => setTimeout(res, 500));
          }
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(__dirname, 'build', 'smoke.png'), img.toPNG());
          const info = await win.webContents.executeJavaScript(
            'JSON.stringify({comps: DC.store.doc() ? DC.store.doc().comps.length : -1, guides: document.querySelectorAll(".guide-line").length, tabs: document.querySelectorAll(".doc-tab").length, err: window.__lastError || null})'
          );
          console.log('SMOKE ' + info);
        } catch (e) {
          console.log('SMOKE ERROR ' + e.message);
        }
        app.quit();
      }, 2200);
    });
  }

  // 只允许应用内官方文档链接；其他协议与主机一律拒绝
  win.webContents.setWindowOpenHandler(({ url }) => {
    officialLinks.openOfficialExternal(url, shell);
    return { action: 'deny' };
  });
  // 单页应用不需要任何主框架导航：阻止拖放链接 / 注入跳转把窗口带离本地应用
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
}

function buildMenu() {
  const recent = (settings.recent || []).filter((r) => r && r.path);
  /* O4 快捷键自定义：菜单上的加速器仅作显示，实际按键由渲染层 keymap 解析 */
  const kmAccel = (id, def) => {
    const v = (settings.keymap || {})[id];
    return (v && typeof v === 'string' && !/[\u0000-\u001f\u007f]/.test(v) && v.length <= 40)
      ? v.replace(/^Ctrl\+/, 'CmdOrCtrl+') : def;
  };
  const MENU = [
  {
    label: '文件',
    submenu: [
      { label: '新建（项目 / 配置文件）…', accelerator: kmAccel('newDoc', 'CmdOrCtrl+N'), registerAccelerator: false, click: () => send('new') },
      { type: 'separator' },
      { label: '导入 YML…', click: () => send('import') },
      { label: '导出 YML…', accelerator: kmAccel('exportYml', 'CmdOrCtrl+S'), registerAccelerator: false, click: () => send('export') },
      { label: '打包导出 ZIP…', click: () => send('zip') },
      { type: 'separator' },
      { label: '保存工程 (.dcproj)', accelerator: kmAccel('saveProject', 'CmdOrCtrl+Shift+S'), registerAccelerator: false, click: () => send('save-project') },
      { label: '打开工程 (.dcproj)…', accelerator: kmAccel('openProject', 'CmdOrCtrl+O'), registerAccelerator: false, click: () => send('open-project') },
      {
        label: '最近打开',
        enabled: recent.length > 0,
        submenu: recent.length
          ? recent.map((r) => ({
              label: r.name + '   —   ' + path.dirname(r.path),
              click: () => send('open-recent', r.path)
            })).concat([{ type: 'separator' }, {
              label: '清除列表',
              click: () => { settings.recent = []; saveSettings(); buildMenu(); }
            }])
          : [{ label: '（还没有打开过工程）', enabled: false }]
      },
      { type: 'separator' },
      { label: '打开设置文件夹', click: () => shell.openPath(app.getPath('userData')) },
      { type: 'separator' },
      { label: '退出', role: 'quit' }
    ]
  },
  {
    label: '编辑',
    submenu: [
      { label: '撤销', accelerator: kmAccel('undo', 'CmdOrCtrl+Z'), registerAccelerator: false, click: () => send('undo') },
      { label: '重做', accelerator: kmAccel('redo', 'CmdOrCtrl+Shift+Z'), registerAccelerator: false, click: () => send('redo') },
      { type: 'separator' },
      { label: '复制', accelerator: kmAccel('copy', 'CmdOrCtrl+C'), registerAccelerator: false, click: () => send('copy') },
      { label: '粘贴', accelerator: kmAccel('paste', 'CmdOrCtrl+V'), registerAccelerator: false, click: () => send('paste') },
      { label: '原位复制一份', accelerator: kmAccel('duplicate', 'CmdOrCtrl+D'), registerAccelerator: false, click: () => send('dup') },
      { label: '阵列复制…', accelerator: kmAccel('array', 'CmdOrCtrl+Shift+D'), registerAccelerator: false, click: () => send('array') },
      { type: 'separator' },
      { label: '打组', accelerator: kmAccel('group', 'CmdOrCtrl+G'), registerAccelerator: false, click: () => send('group') },
      { label: '解组', click: () => send('ungroup') },
      { label: '锁定（仍可选中）', accelerator: kmAccel('lockToggle', 'CmdOrCtrl+L'), registerAccelerator: false, click: () => send('lock-toggle') },
      { label: '冻结（画布上点不到）', accelerator: kmAccel('freezeToggle', 'CmdOrCtrl+Shift+L'), registerAccelerator: false, click: () => send('freeze') },
      { type: 'separator' },
      { label: '全选', accelerator: kmAccel('selectAll', 'CmdOrCtrl+A'), registerAccelerator: false, click: () => send('select-all') },
      { label: '删除', accelerator: kmAccel('del', 'Delete'), registerAccelerator: false, click: () => send('delete') },
      { type: 'separator' },
      { label: '置于顶层', accelerator: kmAccel('front', 'CmdOrCtrl+]'), registerAccelerator: false, click: () => send('front') },
      { label: '置于底层', accelerator: kmAccel('back', 'CmdOrCtrl+['), registerAccelerator: false, click: () => send('back') }
    ]
  },
  {
    label: '视图',
    submenu: [
      { label: '放大', accelerator: 'CmdOrCtrl+=', registerAccelerator: false, click: () => send('zoom-in') },
      { label: '缩小', accelerator: 'CmdOrCtrl+-', registerAccelerator: false, click: () => send('zoom-out') },
      { label: '适应窗口', accelerator: 'CmdOrCtrl+0', registerAccelerator: false, click: () => send('zoom-fit') },
      { type: 'separator' },
      { label: '显示网格', click: () => send('toggle-grid') },
      { label: '吸附对齐', click: () => send('toggle-snap') },
      { label: '预览模式', accelerator: 'P', registerAccelerator: false, click: () => send('preview') },
      { type: 'separator' },
      { label: '全屏', role: 'togglefullscreen' },
      { label: '开发者工具', accelerator: 'F12', click: () => win && win.webContents.toggleDevTools() }
    ]
  },
  {
    label: '帮助',
    submenu: [
      { label: '帮助与语法速查', accelerator: 'F1', click: () => send('help') },
      { label: '打开方式（/core opengui · 方法.打开GUI）', click: () => send('code') },
      { type: 'separator' },
      { label: '龙核教程 (GitBook)', click: () => officialLinks.openOfficialExternal('https://q1c.gitbook.io/dragoncore-course', shell) },
      { label: '龙核 Wiki', click: () => officialLinks.openOfficialExternal('https://core.anxidc.com/', shell) },
      { type: 'separator' },
      { label: '关于', click: () => {
        const versionLabel = app.getVersion();
        dialog.showMessageBox(win, {
          type: 'info',
          title: '关于',
          message: '龙核UI编辑器 · DragonCore UI Studio',
          detail: `Minecraft DragonCore 界面可视化编辑器\n版本 ${versionLabel}\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}\n\n产出文件放入 服务端 DragonCore/Gui/ 即可生效。`,
          buttons: ['确定']
        });
      } }
    ]
  }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(MENU));
}

/* ---------------- IPC：文件读写 ---------------- */
ipcMain.handle('save-file', async (e, opt) => {
  const res = await dialog.showSaveDialog(win, {
    title: opt.title || '保存',
    defaultPath: opt.defaultPath || 'untitled.txt',
    filters: opt.filters || [{ name: '所有文件', extensions: ['*'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false };
  try {
    if (opt.base64) {
      fs.writeFileSync(res.filePath, Buffer.from(opt.base64, 'base64'));
    } else {
      fs.writeFileSync(res.filePath, opt.content, 'utf8');
    }
    if (/\.dcproj$/i.test(res.filePath)) pushRecent(res.filePath);
    return { ok: true, path: res.filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('open-recent-file', async (e, p) => {
  // 只允许最近列表里的路径，避免渲染层（或注入脚本）读任意文件
  const inRecent = (settings.recent || []).some((r) => r && r.path === p);
  if (!inRecent) return { ok: false, error: '只能打开最近列表里的工程' };
  if (!p || !fs.existsSync(p)) {
    settings.recent = (settings.recent || []).filter((r) => r && r.path !== p);
    saveSettings();
    buildMenu();
    return { ok: false, error: '文件不存在，可能已移动或删除' };
  }
  try {
    const buf = fs.readFileSync(p);
    // 新版 .dcproj 是 ZIP（二进制），旧版是 JSON；按文件头判断
    const isZip = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b;
    pushRecent(p);
    if (isZip) {
      return { ok: true, path: p, name: path.basename(p), base64: buf.toString('base64'), binary: true };
    }
    return { ok: true, path: p, name: path.basename(p), content: buf.toString('utf8') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

/* ---------------- 流式 ZIP 写盘（白模批量导出用） ---------------- */
zipJobs.register(ipcMain, dialog, fs, () => win, { manager: zipJobManager });

/* O5 一键备份：渲染层把全部项目各打成 .dcproj，主进程选文件夹写盘 */
ipcMain.handle('backup-all', async (e, opt) => {
  try {
    const res = await dialog.showOpenDialog(win, {
      title: '选择备份文件夹',
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    const dir = res.filePaths[0];
    let n = 0;
    const fails = [];
    const used = new Set();
    (opt && opt.files ? opt.files : []).forEach((f) => {
      try {
        if (!f || !zipUtil.validBase64(f.base64)) throw new Error('备份数据无效');
        const data = Buffer.from(f.base64, 'base64');
        if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) throw new Error('工程文件格式无效');
        const name = zipUtil.safeBackupName(f.name, used);
        fs.writeFileSync(path.join(dir, name), data, { flag: 'wx' });
        n++;
      } catch (err) { fails.push(f && f.name || '未命名工程'); }
    });
    return { ok: true, dir, n, fails };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

/* 材质包一键对齐：逻辑在 lib/packAssets.js（CJS 共享模块，探针/单测也用） */
const packAssets = require("./lib/packAssets");
packAssets.register(ipcMain, dialog, fs, () => win);

/* O4 渲染层同步自定义键位：存 settings 并刷新菜单标签 */
ipcMain.on('set-keymap', (e, km) => {
  if (km && typeof km === 'object' && !Array.isArray(km)) {
    const clean = {};
    Object.keys(km).forEach((k) => {
      if (typeof km[k] === 'string' && !/[\u0000-\u001f\u007f]/.test(km[k]) && km[k].length <= 40) clean[k] = km[k];
    });
    settings.keymap = clean;
    saveSettings();
    buildMenu();
  }
});

/* 渲染层初始化完成：这时再打开命令行传入的工程，避免事件早于监听注册 */
ipcMain.on('renderer-ready', () => {
  rendererReady = true;
  if (pendingProject) {
    const p = pendingProject;
    pendingProject = '';
    setTimeout(() => openProjectInRenderer(p), 200);
  }
});

/* 渲染层写完 IndexedDB 后回执，主进程再真正关窗 */
ipcMain.handle('flush-done', () => closeState.handleFlushDone());

app.whenReady().then(() => {
  try { process.env.DC_USERDATA = app.getPath('userData'); } catch (e) { /* ignore */ }
  loadSettings();
  runtime.init({ getWindow: () => win });
  try {
    mcpMgr = createMcpManager({
      settings: settings,
      saveSettings: saveSettings,
      getWindow: () => win,
      userDataDir: app.getPath('userData'),
      appVersion: app.getVersion(),
      execPath: process.execPath,
      shell: shell,
      log: (msg) => { try { console.log('[mcp] ' + msg); } catch (e) { /* ignore */ } }
    });
    mcpMgr.register(ipcMain);
    if (settings.mcp && settings.mcp.enabled) {
      mcpMgr.start().catch((e) => { try { console.log('[mcp] 启动失败：' + e.message); } catch (e2) { /* ignore */ } });
    }
  } catch (e) {
    try { console.log('[mcp] 初始化失败：' + ((e && e.message) || e)); } catch (e2) { /* ignore */ }
  }
  if (!process.argv.includes('--smoke')) pendingProject = projectArg(process.argv);
  buildMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('before-quit', () => { zipJobManager.cleanup(); try { runtime.shutdown(); } catch (e) { /* ignore */ } try { if (mcpMgr) mcpMgr.dispose(); } catch (e) { /* ignore */ } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
