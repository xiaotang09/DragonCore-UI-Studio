/* ===========================================================
   runtime-main/index.js — 测试运行编排器（主进程）
   包导入 / 实例准备 / 服务端启停 / 日志 / 部署 / 客户端绑定
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { app, ipcMain, dialog, shell, clipboard, BrowserWindow } = require('electron');

const U = require('./util');
const { extractZip } = require('./zip');
const { findFreePort, isPortFree } = require('./ports');
const { detectJava, serverMcVersion, requiredJavaMajor, chooseJava, parseXmx } = require('./java');
const launchers = require('./launchers');
const inst = require('./instance');
const clientLaunch = require('./client');
const papi = require('./papi');
const { deployFiles, createDeployPlan, deployPlans, rollbackDeployPlans, mergeDeployReports } = require('./deploy');
const { captureConfig, rollbackConfig } = require('./configTx');
const { applyGuiSync, applyTextureSync, copyFileIfChanged } = require('./sync');
const { findCombinedParts, classifyDir, walkTop, clientMcVersion } = require('./detect');
const { ServerRunner } = require('./server');

let inited = false;
let getWindow = () => null;
let server = null;
let clientProc = null;
let clientStopping = false;
let clientInfo = { running: false, watching: false, pid: 0, startedAt: 0, projectId: '', playerName: '', port: 0, logPath: '', logSource: '', error: '' };
let clientRunId = 0;
let clientLogLines = [];
let clientLogQueue = [];
let clientLogTimer = null;
let clientLogFileOffset = 0;
let clientOutputBuf = { out: '', err: '' };
let activeProjectId = '';
/* 启动并发锁：检查与进程赋值之间隔着 await，双击/并发 IPC 会起两份进程 */
let serverLaunching = false;
let clientLaunching = false;
let lastStart = null;
let registry = { packages: [] };
let logQueue = [];
let logTimer = null;
let rootCache = '';
let rootMode = '';
const approvedFiles = new Set();
const approvedFolders = new Set();

/* 运行库优先放在程序目录，方便直接看到/备份；程序目录不可写才回退用户目录 */
function programDir() {
  if (app.isPackaged) return path.dirname(app.getPath('exe'));
  const appPath = app.getAppPath();
  if (/resources[\\/]app$/i.test(appPath)) return path.dirname(path.dirname(appPath));
  return appPath;
}

function dirWritable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const test = path.join(dir, '.write-test-' + process.pid);
    fs.writeFileSync(test, 'ok');
    fs.unlinkSync(test);
    return true;
  } catch (e) { return false; }
}

function root() {
  if (rootCache) return rootCache;
  const override = process.env.DC_RUNTIME_ROOT;
  if (override) {
    rootCache = override;
    rootMode = 'override';
    return rootCache;
  }
  const portable = path.join(programDir(), 'runtime-data');
  if (dirWritable(portable)) {
    rootCache = portable;
    rootMode = 'portable';
  } else {
    rootCache = path.join(app.getPath('userData'), 'runtime');
    rootMode = 'userdata';
  }
  return rootCache;
}

function dirs() {
  const b = root();
  return {
    base: b,
    packages: path.join(b, 'packages'),
    instances: path.join(b, 'instances'),
    logs: path.join(b, 'logs'),
    projects: path.join(b, 'projects'),
    registry: path.join(b, 'registry.json')
  };
}

function ensurePaths() {
  const d = dirs();
  [d.base, d.packages, d.instances, d.logs, d.projects].forEach(U.ensureDir);
  registry = U.readJson(d.registry, { packages: [] });
  if (!Array.isArray(registry.packages)) registry.packages = [];
  return d;
}

function sharedServerDir() { return path.join(root(), 'server'); }
function sharedClientDir() { return path.join(root(), 'client'); }
function projectRuntimeDir(projectId) { return path.join(root(), 'projects', projectKey(projectId)); }

function saveRegistry() {
  U.writeJson(dirs().registry, registry);
}

function emit(type, payload) {
  const win = getWindow();
  if (win && !win.isDestroyed()) {
    try { win.webContents.send('runtime:event', Object.assign({ type, at: Date.now() }, payload || {})); } catch (e) { /* ignore */ }
  }
}

function queueLog(item) {
  logQueue.push(item);
  if (logTimer) return;
  logTimer = setTimeout(() => {
    logTimer = null;
    const items = logQueue.splice(0);
    if (items.length) emit('log', { lines: items });
  }, 120);
}

function projectKey(projectId) {
  return U.safeName(projectId || 'default', 'default');
}
function configPath(projectId) {
  return path.join(projectRuntimeDir(projectId), 'config.json');
}

function defaultConfig() {
  return {
    serverPackageId: '', clientPackageId: '', playerName: 'Steve',
    port: 0, portMode: 'auto', memoryMb: 2048, javaPath: '', startFile: '',
    launcherType: 'auto', launcherPath: '', gameDir: '', textureDir: '',
    acceptEula: false, autoDeploy: true, autoStart: true
  };
}

function loadConfig(projectId) {
  const p = configPath(projectId);
  let data = U.readJson(p, null);
  if (!data) {
    const old = path.join(dirs().projects, projectKey(projectId) + '.json');
    if (U.exists(old)) {
      data = U.readJson(old, {});
      try { U.writeJson(p, data); } catch (e) { /* ignore */ }
    }
  }
  return Object.assign(defaultConfig(), data || {});
}
function saveConfig(projectId, patch) {
  const cur = loadConfig(projectId);
  const next = Object.assign(cur, patch || {});
  U.writeJson(configPath(projectId), next);
  return next;
}

function findPackage(id, kind) {
  return registry.packages.find((p) => p.id === id && (!kind || p.kind === kind)) || null;
}

function findDuplicate(kind, hash) {
  if (!hash) return null;
  return registry.packages.find((p) => p.kind === kind && p.hash === hash && U.exists(p.path)) || null;
}

/* 完整版随包携带的 runtime-pack/：server.zip / client.zip 或 combined.zip */
function bundledDir() {
  const cands = [
    path.join(path.dirname(app.getPath('exe')), 'runtime-pack'),
    path.join(app.getAppPath(), 'runtime-pack'),
    path.join(app.getAppPath(), '..', '..', 'runtime-pack'),
    path.join(process.cwd(), 'runtime-pack')
  ];
  return cands.find((p) => U.exists(p)) || '';
}

function bundledInfo() {
  const dir = bundledDir();
  if (!dir) return { ok: true, dir: '', files: [] };
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /\.zip$/i.test(f) && !/\.original/i.test(f));
  } catch (e) { files = []; }
  return { ok: true, dir, files };
}

function listPackages(kind) {
  ensurePaths();
  const out = registry.packages.filter((p) => (!kind || p.kind === kind) && U.exists(p.path));
  return out;
}

function detectMeta(kind, dir) {
  const all = walkTop(dir, 2);
  const rel = (p) => path.relative(dir, p).split(path.sep).join('/');
  const files = all.filter((x) => !x.dir);
  const dirs = all.filter((x) => x.dir);
  const has = (re) => files.some((f) => re.test(rel(f.path)));
  const hasDir = (re) => dirs.some((d) => re.test(rel(d.path)));
  const meta = { kind, startFile: '', serverJar: '', javaPath: '', clientGameDir: '', clientTextureDir: '' };

  if (kind === 'server') {
    const start = files.find((f) => /^(start|run)\.(bat|cmd|sh)$/i.test(path.basename(f.path)))
      || files.find((f) => /^server\.jar$/i.test(path.basename(f.path)));
    if (start) meta.startFile = rel(start.path);
    const jar = files.find((f) => /^(server|spigot|paper|purpur|craftbukkit|forge|fabric|minecraft)[^\/]*\.jar$/i.test(path.basename(f.path)));
    if (jar) meta.serverJar = rel(jar.path);
    const jre = dirs.find((d) => /(^|\/)(jre|runtime|java)$/i.test(rel(d.path)));
    if (jre) {
      const exe = path.join(jre.path, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
      if (U.exists(exe)) meta.javaPath = exe;
    }
  } else {
    const mc = dirs.find((d) => /(^|\/)\.minecraft$/i.test(rel(d.path)));
    if (mc) meta.clientGameDir = launchers.findClientGameDir(mc.path) || mc.path;
    else if (files.some((f) => /(^|\/)(options\.txt|launcher_profiles\.json)$/i.test(rel(f.path)))) meta.clientGameDir = launchers.findClientGameDir(dir) || dir;
    else if (dirs.some((d) => /(^|\/)(versions|mods|resourcepacks|saves)$/i.test(rel(d.path)))) meta.clientGameDir = launchers.findClientGameDir(dir) || dir;
    if (meta.clientGameDir) meta.clientTextureDir = launchers.guessTextureDir(meta.clientGameDir);
    const launcher = files.find((f) => /(pcl|plain\s*craft\s*launcher|hmcl|hello\s*minecraft)[^\/]*\.(exe|jar)$/i.test(path.basename(f.path)));
    if (launcher) meta.launcherPath = launcher.path;
  }
  return meta;
}

function moveDir(src, dest) {
  U.ensureDir(path.dirname(dest));
  try { fs.renameSync(src, dest); } catch (e) {
    U.copyDir(src, dest);
    U.rimraf(src);
  }
}

/* 共享运行库：服务端/客户端只保留一份，项目配置另存 */
function ensureSharedServer(pkg) {
  if (!pkg) return { ok: false, error: '还没有选择服务端包' };
  const target = sharedServerDir();
  const r = inst.prepareInstance(pkg.path, target, { packageId: pkg.id });
  if (r.ok) pkg.installPath = target;
  return r;
}

function ensureSharedClient(pkg) {
  if (!pkg) return { ok: false, error: '还没有选择客户端包' };
  const target = sharedClientDir();
  const marker = path.join(target, '.dc-client-install.json');
  const cur = U.readJson(marker, null);
  if (cur && cur.packageId === pkg.id && U.exists(target)) {
    pkg.installPath = target;
    pkg.meta = cur.meta || detectMeta('client', target);
    return { ok: true, reused: true, path: target };
  }
  U.copyDir(pkg.path, target);
  const meta = detectMeta('client', target);
  U.writeJson(marker, { packageId: pkg.id, hash: pkg.hash || '', meta });
  pkg.installPath = target;
  pkg.meta = meta;
  return { ok: true, path: target };
}

function installSharedRuntime(kind, pkg) {
  try {
    return kind === 'server' ? ensureSharedServer(pkg) : ensureSharedClient(pkg);
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function registerPackage(kind, dir, opts) {
  ensurePaths();
  opts = opts || {};
  const id = kind === 'server' ? 'srv_' : 'cli_';
  const pid = id + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const dest = path.join(dirs().packages, kind, pid);
  moveDir(dir, dest);
  const meta = detectMeta(kind, dest);
  const pkg = {
    id: pid, kind, name: opts.name || path.basename(dest),
    path: dest, source: opts.source || '', hash: opts.hash || '', importedAt: Date.now(),
    meta
  };
  registry.packages = registry.packages.filter((p) => p.path !== dest);
  registry.packages.push(pkg);
  const ir = installSharedRuntime(kind, pkg);
  if (!ir.ok) pkg.installError = ir.error;
  U.writeJson(path.join(dest, 'package.json'), pkg);
  saveRegistry();
  return pkg;
}

async function importPackage(kind, filePath) {
  if (kind !== 'server' && kind !== 'client') return { ok: false, error: '运行包类型无效' };
  ensurePaths();
  let file = filePath;
  if (!file) {
    const r = await dialog.showOpenDialog(getWindow(), {
      title: kind === 'server' ? '选择服务端 ZIP' : '选择客户端 ZIP',
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
      properties: ['openFile']
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    file = r.filePaths[0];
  }
  if (!/\.zip$/i.test(file)) return { ok: false, error: '请选择 .zip 文件' };
  const hash = U.sha1File(file);
  const dup = findDuplicate(kind, hash);
  if (dup) {
    installSharedRuntime(kind, dup);
    saveRegistry();
    return { ok: true, package: dup, reused: true };
  }
  const temp = path.join(dirs().packages, '.tmp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6));
  try {
    extractZip(file, temp, { stripRoot: true });
    const pkg = registerPackage(kind, temp, { name: path.basename(file, '.zip'), source: file, hash });
    emit('packages', { packages: listPackages() });
    return { ok: true, package: pkg };
  } catch (e) {
    U.rimraf(temp);
    return { ok: false, error: e.message };
  }
}

async function importCombined(filePath) {
  ensurePaths();
  let file = filePath;
  if (!file) {
    const r = await dialog.showOpenDialog(getWindow(), {
      title: '选择完整包 ZIP（含服务端和客户端）',
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
      properties: ['openFile']
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    file = r.filePaths[0];
  }
  const temp = path.join(dirs().packages, '.tmp-combined-' + Date.now());
  const hash = U.sha1File(file);
  try {
    extractZip(file, temp, {});
    const detected = findCombinedParts(temp);
    const found = detected.parts;
    const scanRoot = detected.root;
    const result = { ok: true, server: null, client: null };
    for (const f of found) {
      if (result[f.kind]) continue;
      const dup = findDuplicate(f.kind, hash);
      if (dup) { installSharedRuntime(f.kind, dup); saveRegistry(); result[f.kind] = dup; continue; }
      const stage = path.join(dirs().packages, '.tmp-' + f.kind + '-' + Date.now() + Math.random().toString(36).slice(2, 5));
      try {
        if (f.zip) extractZip(f.zip, stage, { stripRoot: true });
        else U.copyDir(f.path, stage);
        result[f.kind] = registerPackage(f.kind, stage, { name: f.kind === 'server' ? '完整包 · 服务端' : '完整包 · 客户端', source: file, hash });
      } catch (e) {
        U.rimraf(stage);
        result.ok = false;
        result.error = (result.error ? result.error + '；' : '') + e.message;
      }
    }
    if (!result.server && !result.client) {
      const kind = classifyDir(scanRoot);
      if (!kind) { U.rimraf(temp); return { ok: false, error: '完整包里没有找到 server/client 目录或可识别的服务端/客户端文件' }; }
      const dup = findDuplicate(kind, hash);
      if (dup) {
        installSharedRuntime(kind, dup);
        saveRegistry();
        result[kind] = dup;
      } else {
        const stage = path.join(dirs().packages, '.tmp-auto-' + Date.now());
        U.copyDir(scanRoot, stage);
        result[kind] = registerPackage(kind, stage, { name: '自动识别 · ' + kind, source: file, hash });
      }
    }
    U.rimraf(temp);
    emit('packages', { packages: listPackages() });
    return result;
  } catch (e) {
    U.rimraf(temp);
    return { ok: false, error: e.message };
  }
}

function serverInstanceDir(projectId) {
  return sharedServerDir();
}

/* 从 start.bat / jar 名判断服务端需要哪个 Java 主版本 */
function serverJavaRequirement(pkgDir, startFile) {
  let text = '';
  let jars = [];
  try {
    if (startFile && /\.(bat|cmd|sh)$/i.test(startFile)) {
      text = fs.readFileSync(path.join(pkgDir, startFile), 'utf8').slice(0, 4000);
    }
  } catch (e) { /* ignore */ }
  try {
    jars = fs.readdirSync(pkgDir).filter((f) => /\.jar$/i.test(f));
  } catch (e) { /* ignore */ }
  const version = serverMcVersion(text, jars);
  return {
    mcVersion: version,
    major: requiredJavaMajor(version),
    xmxMb: parseXmx(text),
    script: /\.(bat|cmd|sh)$/i.test(startFile || '')
  };
}

function serverLogDir(projectId) {
  return path.join(dirs().logs, projectKey(projectId));
}

/* ---------------- 客户端离线直启 ---------------- */
function clientStatus() {
  return Object.assign({}, clientInfo);
}

function decodeClientChunk(buf) {
  let text = Buffer.from(buf).toString('utf8');
  if (text.indexOf('\uFFFD') >= 0) {
    try { text = new TextDecoder('gbk').decode(buf); } catch (e) { /* ignore */ }
  }
  return text;
}

function resetClientOutput(runId) {
  if (runId !== clientRunId) return;
  clientLogLines = [];
  clientLogQueue = [];
  clientOutputBuf = { out: '', err: '' };
  if (clientLogTimer) { clearTimeout(clientLogTimer); clientLogTimer = null; }
}

function queueClientLogItem(runId, text, stream) {
  if (runId !== clientRunId || text === undefined || text === null || text === '') return;
  const item = { t: Date.now(), text: String(text), stream: stream || 'out' };
  clientLogLines.push(item);
  if (clientLogLines.length > 3000) clientLogLines.splice(0, clientLogLines.length - 3000);
  clientLogQueue.push(item);
  if (clientLogTimer) return;
  clientLogTimer = setTimeout(() => {
    clientLogTimer = null;
    const items = clientLogQueue;
    clientLogQueue = [];
    if (items.length) emit('client-log', { lines: items });
  }, 120);
}

function pumpClientOutput(runId, stream, chunk) {
  if (runId !== clientRunId) return;
  const key = stream === 'err' ? 'err' : 'out';
  const text = clientOutputBuf[key] + decodeClientChunk(chunk);
  const parts = text.split(/\r?\n/);
  clientOutputBuf[key] = parts.pop() || '';
  parts.forEach((line) => queueClientLogItem(runId, line, key));
}

function flushClientOutput(runId) {
  if (runId !== clientRunId) return;
  ['out', 'err'].forEach((stream) => {
    const line = clientOutputBuf[stream];
    clientOutputBuf[stream] = '';
    if (line) queueClientLogItem(runId, line, stream);
  });
}

function registerClientLogFile(projectId, gameDir) {
  if (clientProc) return clientStatus();
  const runId = ++clientRunId;
  resetClientOutput(runId);
  clientLogFileOffset = 0;
  const logPath = gameDir ? path.join(gameDir, 'logs', 'latest.log') : '';
  clientInfo = Object.assign({}, clientInfo, {
    running: false, watching: !!logPath, pid: 0, projectId: projectId || '',
    logPath, logSource: 'file', error: ''
  });
  emit('client', { client: clientStatus() });
  return clientStatus();
}

function readClientLog(limit) {
  const n = Math.max(1, Number(limit) || 400);
  if (clientInfo.logSource === 'stdio') {
    return { ok: true, text: clientLogLines.slice(-n).map((item) => item.text).join('\n') };
  }
  const file = clientInfo.logPath;
  if (!file || !U.exists(file)) return { ok: true, text: '' };
  try {
    const size = fs.statSync(file).size;
    if (size < clientLogFileOffset) clientLogFileOffset = 0;
    const start = Math.max(clientLogFileOffset, size - 200 * 1024);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    let text = buf.toString('utf8');
    if (text.indexOf('\uFFFD') >= 0) {
      try { text = new TextDecoder('gbk').decode(buf); } catch (e) { /* ignore */ }
    }
    const lines = text.split(/\r?\n/);
    return { ok: true, text: lines.slice(-n).join('\n') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function clearClientLogs() {
  if (clientInfo.logSource === 'stdio') {
    resetClientOutput(clientRunId);
  } else if (clientInfo.logPath && U.exists(clientInfo.logPath)) {
    try { clientLogFileOffset = fs.statSync(clientInfo.logPath).size; }
    catch (e) { clientLogFileOffset = 0; }
  }
  return { ok: true };
}

/* 把自动进服模组放进 Forge 客户端的 mods 目录（只在启动时用，平时无副作用） */
function installAutoJoinMod(gameDir) {
  const src = path.join(__dirname, 'assets', 'dc-autojoin.jar');
  if (!U.exists(src)) return { ok: false, error: '缺少自动进服模组文件' };
  const mods = path.join(gameDir, 'mods');
  if (!U.exists(mods)) return { ok: false, error: '客户端没有 mods 目录（不是 Forge 客户端）' };
  try {
    const dst = path.join(mods, 'dcstudio_autojoin.jar');
    fs.copyFileSync(src, dst);
    return { ok: true, path: dst };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* 直接离线启动客户端：不用 PCL/HMCL，玩家名由用户填写 */
async function launchClient(projectId, opts) {
  if (clientLaunching) return { ok: false, error: '客户端正在启动中，请稍候' };
  clientLaunching = true;
  try {
    return await launchClientInner(projectId, opts);
  } finally {
    clientLaunching = false;
  }
}

async function launchClientInner(projectId, opts) {
  ensurePaths();
  opts = opts || {};
  if (clientProc) return { ok: false, error: '客户端已经在运行，先关闭再启动' };
  const cfg = loadConfig(projectId);
  const pkg = findPackage(cfg.clientPackageId, 'client');
  let gameDir = cfg.gameDir && U.exists(cfg.gameDir) ? cfg.gameDir : '';
  if (pkg) {
    const ir = ensureSharedClient(pkg);
    if (!ir.ok) return ir;
    if (!gameDir) gameDir = (pkg.meta && pkg.meta.clientGameDir) || '';
  }
  if (!gameDir || !U.exists(gameDir)) {
    return { ok: false, error: '没有找到客户端游戏目录，请先导入客户端 ZIP，或手动选择游戏目录' };
  }
  const java = await detectJava({ packageDir: (pkg && pkg.installPath) || gameDir, configured: cfg.javaPath });
  const port = server && server.status.running ? server.status.port : 0;
  const plan = clientLaunch.buildPlan({
    gameDir,
    playerName: opts.playerName || cfg.playerName || 'Steve',
    memoryMb: cfg.memoryMb,
    javaCandidates: java.candidates || [],
    rootDir: root(),
    launcherVersion: app.getVersion(),
    serverPort: port,
    autoJoin: !!port
  });
  if (!plan.ok) return plan;
  const lang = clientLaunch.ensureClientLanguage(plan.gameDir, 'zh_CN');
  if (!lang.ok) {
    plan.warnings = (plan.warnings || []).concat('中文语言设置失败：' + lang.error);
  }
  let autoJoin = !!plan.autoJoin;
  if (autoJoin) {
    const mod = installAutoJoinMod(plan.gameDir);
    if (!mod.ok) {
      autoJoin = false;
      plan.warnings = (plan.warnings || []).concat('自动进服未启用：' + mod.error);
    }
  }
  saveConfig(projectId, { playerName: plan.playerName, gameDir });
  clientStopping = false;
  const showConsole = process.platform === 'win32' && opts.showConsole === true;
  const logPath = path.join(plan.gameDir, 'logs', 'latest.log');
  const command = clientLaunch.launchCommand(plan.cmd, showConsole);
  const useFileLog = clientLaunch.logSource(command, showConsole) === 'file';
  let previousLogSize = 0;
  if (useFileLog && U.exists(logPath)) {
    try { previousLogSize = fs.statSync(logPath).size; } catch (e) { previousLogSize = 0; }
  }
  const r = clientLaunch.launch(plan, logPath, { showConsole });
  if (!r.ok) return r;
  clientProc = r.child || null;
  const runId = ++clientRunId;
  resetClientOutput(runId);
  clientLogFileOffset = previousLogSize;
  clientInfo = {
    running: true, watching: false, pid: r.pid || 0, startedAt: Date.now(), projectId,
    playerName: plan.playerName, port, autoJoin, consoleVisible: showConsole,
    logPath, logSource: useFileLog ? 'file' : 'stdio',
    versionId: plan.versionId, gameDir, error: ''
  };
  if (clientProc) {
    if (clientProc.stdout) clientProc.stdout.on('data', (chunk) => pumpClientOutput(runId, 'out', chunk));
    if (clientProc.stderr) clientProc.stderr.on('data', (chunk) => pumpClientOutput(runId, 'err', chunk));
    clientProc.on('exit', (code) => {
      flushClientOutput(runId);
      clientProc = null;
      clientInfo = Object.assign({}, clientInfo, {
        running: false, watching: false, pid: 0, exitCode: code,
        error: clientStopping ? '' : (code ? '客户端退出（code=' + code + '）' : '')
      });
      clientStopping = false;
      emit('client', { client: clientStatus() });
    });
    clientProc.on('error', (e) => {
      flushClientOutput(runId);
      clientProc = null;
      clientInfo = Object.assign({}, clientInfo, { running: false, watching: false, pid: 0, error: e.message });
      emit('client', { client: clientStatus() });
    });
  }
  emit('client', { client: clientStatus() });
  return {
    ok: true, client: clientStatus(), warnings: plan.warnings || [],
    command: [r.command || plan.cmd].concat(plan.args).join(' ')
  };
}

function stopClient() {
  // 只认活着的 child：客户端自然退出后 clientInfo.pid 是历史值，Windows PID 复用会误杀无关进程
  if (!clientProc) return { ok: true, already: true };
  const pid = clientProc.pid || 0;
  clientStopping = true;
  // detached 的 Java 进程用 taskkill /T /F 才可靠；child.kill 在部分环境关不掉游戏
  if (process.platform === 'win32' && pid > 0) {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 });
    } catch (e) { /* ignore */ }
  }
  if (clientProc) {
    try { clientProc.kill(); } catch (e) { /* ignore */ }
  }
  clientProc = null;
  clientInfo = Object.assign({}, clientInfo, { running: false, error: '' });
  emit('client', { client: clientStatus() });
  return { ok: true, pid };
}

/* 删除目录里不在 keep 列表中的文件（只处理文件，保留目录结构） */
function clearObsoleteGui(dir, keep) {
  const failed = [];
  U.ensureDir(dir);
  let kids = [];
  try { kids = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (e) { failed.push({ name: dir, error: e.message }); return failed; }
  kids.forEach((d) => {
    if (!d.isFile() || keep.has(d.name)) return;
    try { fs.unlinkSync(path.join(dir, d.name)); }
    catch (e) { failed.push({ name: d.name, error: e.message }); }
  });
  return failed;
}

/* 把当前项目的子项目 Gui 同步进共享服务端：
   Gui 目录只保留当前项目的子项目 yml（默认 Gui 和其它项目文件会被清掉）；
   SlotConfig 覆盖前备份插件默认，切到没有配置的项目时还原。
   所有失败显式返回，部署编排层据此进入 report.failed。 */
function applyProjectConfig(projectId, serverDir) {
  const src = path.join(projectRuntimeDir(projectId), 'server');
  const dcDir = path.join(serverDir, 'plugins', 'DragonCore');
  const dstGui = path.join(dcDir, 'Gui');
  const dstSlot = path.join(dcDir, 'SlotConfig.yml');
  const defDir = path.join(serverDir, '.dc-defaults');
  const slotBackup = path.join(defDir, 'SlotConfig.yml');
  const slotManaged = path.join(defDir, 'slot-project-managed');
  const failed = [];

  const srcGui = path.join(src, 'plugins', 'DragonCore', 'Gui');
  const keep = new Set();
  if (U.exists(srcGui)) {
    let guiReady = true;
    try { U.ensureDir(dstGui); }
    catch (e) { failed.push({ name: dstGui, error: e.message }); guiReady = false; }
    if (guiReady) {
      let names = [];
      try { names = fs.readdirSync(srcGui, { withFileTypes: true }); }
      catch (e) { failed.push({ name: srcGui, error: e.message }); guiReady = false; }
      // 内容没变的文件跳过复制，减少镜像时的磁盘 IO；复制失败的目标保留，避免误删。
      names.forEach((d) => {
        if (!d.isFile()) return;
        keep.add(d.name);
        try { copyFileIfChanged(path.join(srcGui, d.name), path.join(dstGui, d.name)); }
        catch (e) { failed.push({ name: d.name, error: e.message }); }
      });
    }
    // 源目录读不到时不能按空清单清理共享 Gui。
    if (guiReady) failed.push(...clearObsoleteGui(dstGui, keep));
  } else {
    failed.push(...clearObsoleteGui(dstGui, keep));
  }

  const srcSlot = path.join(src, 'plugins', 'DragonCore', 'SlotConfig.yml');
  if (U.exists(srcSlot)) {
    let canWrite = true;
    if (!U.exists(slotBackup)) {
      try {
        U.ensureDir(defDir);
        if (U.exists(dstSlot)) fs.copyFileSync(dstSlot, slotBackup);
        else fs.writeFileSync(slotManaged, '1');
      } catch (e) {
        // 默认配置留档失败时不覆盖当前 SlotConfig。
        failed.push({ name: slotBackup, error: e.message });
        canWrite = false;
      }
    }
    if (canWrite) {
      try {
        U.ensureDir(dcDir);
        fs.copyFileSync(srcSlot, dstSlot);
      } catch (e) { failed.push({ name: dstSlot, error: e.message }); }
    }
  } else if (U.exists(slotBackup)) {
    try {
      U.ensureDir(dcDir);
      fs.copyFileSync(slotBackup, dstSlot);
    } catch (e) { failed.push({ name: dstSlot, error: e.message }); }
  } else if (U.exists(slotManaged)) {
    try { fs.unlinkSync(dstSlot); }
    catch (e) { if (e.code !== 'ENOENT') failed.push({ name: dstSlot, error: e.message }); }
    try { fs.unlinkSync(slotManaged); }
    catch (e) { if (e.code !== 'ENOENT') failed.push({ name: slotManaged, error: e.message }); }
  }

  const srcProps = path.join(src, 'server.properties');
  if (U.exists(srcProps)) {
    try { fs.copyFileSync(srcProps, path.join(serverDir, 'server.properties')); }
    catch (e) { failed.push({ name: srcProps, error: e.message }); }
  }
  return { ok: failed.length === 0, applied: !!U.exists(src), gui: keep.size, failed };
}

function normalizeSyncPayload(payload) {
  const data = Object.assign({}, payload || {});
  if (Array.isArray(data.gui)) {
    data.gui = data.gui.map((f) => Object.assign({}, f || {}, {
      data: U.dataToBuffer(f && f.data, 'Gui 文件数据')
    }));
  }
  if (Object.prototype.hasOwnProperty.call(data, 'slotConfig')) {
    data.slotConfig = U.dataToBuffer(data.slotConfig, 'SlotConfig 数据');
  }
  if (data.clientTextures && Array.isArray(data.clientTextures.files)) {
    data.clientTextures = Object.assign({}, data.clientTextures, {
      files: data.clientTextures.files.map((f) => Object.assign({}, f || {}, {
        data: U.dataToBuffer(f && f.data, '材质文件数据')
      }))
    });
  }
  return data;
}

/* 编辑器实时同步：只写项目 Gui + SlotConfig，不启动/不 reload 服务端。
   共享服务端存在时同步镜像，Gui 目录只留当前项目的子项目。 */
function syncProject(projectId, payload) {
  let data;
  try { data = normalizeSyncPayload(payload); }
  catch (e) { return { ok: false, error: e.message }; }
  ensurePaths();
  if (data.projectId && String(data.projectId) !== String(projectId)) {
    return { ok: false, error: '项目不匹配，已取消同步' };
  }
  const pdir = projectRuntimeDir(projectId);
  const pdc = path.join(pdir, 'server', 'plugins', 'DragonCore');
  const pgui = path.join(pdc, 'Gui');
  const guiList = Array.isArray(data.gui) ? data.gui : [];
  // 空列表不主动清空 Gui，避免项目加载中/误操作把服务端界面清空；
  // clearGui=true 是显式「清空」指令
  let diff = { written: 0, skipped: 0, removed: 0, kept: 0, files: { written: [], removed: [], skipped: 0 }, olds: {} };
  if (guiList.length || data.clearGui === true) {
    // wantOldFull=true：回传写入文件的旧内容全文（≤20 份、单份 ≤512KB），渲染层存进文件历史（簇12）
    diff = applyGuiSync(pgui, guiList, { clear: data.clearGui === true, fullOld: data.wantOldFull === true });
  }

  const slotBuf = Object.prototype.hasOwnProperty.call(data, 'slotConfig') ? data.slotConfig : null;
  if (slotBuf) {
    const slotFile = path.join(pdc, 'SlotConfig.yml');
    if (slotBuf.length) U.writeFileAtomic(slotFile, slotBuf);
    else { try { fs.unlinkSync(slotFile); } catch (e) { /* ignore */ } }
  }

  /* 客户端材质实时同步（可选）：把项目引用到的贴图/字体写进绑定的龙核材质目录。
     开关和目录由渲染层按项目配置提供；未绑定目录时跳过并提示。 */
  let tex = { written: 0, skipped: 0, removed: 0, failed: [], tooLarge: [], kept: 0, skippedNoDir: false };
  const ct = data.clientTextures;
  if (ct && ct.enabled === true) {
    const cfg = loadConfig(projectId);
    let textureRoot = '';
    try {
      if (cfg.textureDir && U.exists(cfg.textureDir)) {
        textureRoot = fs.realpathSync(cfg.textureDir);
        if (!fs.statSync(textureRoot).isDirectory()) textureRoot = '';
      }
    } catch (e) { textureRoot = ''; }
    if (textureRoot) {
      tex = applyTextureSync(textureRoot, ct.files || [], { clear: ct.clear === true });
    } else {
      tex.skippedNoDir = true;
    }
  }

  /* syncMode='config-only'：只写项目配置，不动共享服务端（镜像跳过） */
  let mirrored = false;
  let mirrorFailed = [];
  const shared = sharedServerDir();
  if (data.syncMode !== 'config-only' && U.exists(path.join(shared, 'plugins'))) {
    try {
      const mirror = applyProjectConfig(projectId, shared);
      mirrorFailed = Array.isArray(mirror.failed) ? mirror.failed : [];
      mirrored = mirror.ok === true && mirrorFailed.length === 0;
    } catch (e) {
      mirrorFailed = [{ name: '共享服务端镜像', error: e.message }];
    }
  }
  const failed = (diff.failed || []).concat(mirrorFailed);
  /* 差异预览：只回传写入文件的名字与旧内容（旧内容截 4KB、最多 20 份），供状态行点开看 diff */
  const olds = {};
  const oldKeys = Object.keys(diff.olds || {}).slice(0, 20);
  oldKeys.forEach((k) => { olds[k] = diff.olds[k]; });
  let oldsFull;
  if (data.wantOldFull === true) {
    oldsFull = {};
    Object.keys(diff.fullOlds || {}).slice(0, 20).forEach((k) => { oldsFull[k] = diff.fullOlds[k]; });
  }
  return {
    ok: true, gui: diff.kept, mirrored,
    written: diff.written, skipped: diff.skipped, removed: diff.removed,
    failed,
    files: { written: diff.files.written.slice(0, 60), removed: diff.files.removed.slice(0, 60), skipped: diff.files.skipped },
    olds, oldsFull,
    textures: tex,
    slotConfig: !!slotBuf && slotBuf.length > 0,
    projectDir: pdir, at: Date.now()
  };
}

/* 读共享服务端的 SlotConfig.yml（白名单：只有这一个文件），供「合并到服务端 SlotConfig」做 diff。
   防任意读：不接受任意路径参数，路径固定从共享服务端目录推导 */
function readServerSlotConfig() {
  ensurePaths();
  const f = path.join(sharedServerDir(), 'plugins', 'DragonCore', 'SlotConfig.yml');
  if (!U.exists(f)) return { ok: false, error: '共享服务端还没有 SlotConfig.yml（先部署一次，或手动放一个）' };
  try { return { ok: true, text: fs.readFileSync(f, 'utf8') }; }
  catch (e) { return { ok: false, error: '读取失败：' + e.message }; }
}

/* 文件历史恢复（簇12）：把留档的旧 yml 写回项目 Gui，并镜像到共享服务端（与实时同步同语义，不 reload）。
   覆盖前把现有文件备份到项目目录 backups/restore-<stamp>/，防恢复错版本丢内容 */
function restoreFiles(projectId, files) {
  ensurePaths();
  const pdir = projectRuntimeDir(projectId);
  const pgui = path.join(pdir, 'server', 'plugins', 'DragonCore', 'Gui');
  const written = [], failed = [];
  const backupDir = path.join(pdir, 'backups', 'restore-' + U.stamp());
  let backedUp = 0;
  Object.keys(files || {}).forEach((name) => {
    const safe = path.basename(String(name));
    if (!/\.ya?ml$/i.test(safe)) { failed.push(safe + '（不是 yml）'); return; }
    let buf;
    try { buf = U.dataToBuffer(files[name], '历史文件数据'); }
    catch (e) { failed.push(safe + '（' + e.message + '）'); return; }
    if (!buf.length) { failed.push(safe + '（空内容）'); return; }
    const dest = path.join(pgui, safe);
    try {
      if (U.exists(dest)) {
        U.ensureDir(backupDir);
        fs.copyFileSync(dest, path.join(backupDir, safe));
        backedUp++;
      }
      U.writeFileAtomic(dest, buf);
      written.push(safe);
    } catch (e) { failed.push(safe + '（' + e.message + '）'); }
  });
  let mirrored = false;
  const shared = sharedServerDir();
  if (U.exists(path.join(shared, 'plugins'))) {
    written.forEach((name) => {
      try {
        fs.copyFileSync(path.join(pgui, name), path.join(shared, 'plugins', 'DragonCore', 'Gui', name));
        mirrored = true;
      } catch (e) { /* ignore */ }
    });
  }
  return { ok: true, written, failed, backedUp, mirrored };
}

/* 从 DragonCore 插件 jar 的 resources/ 补回被误删的根配置（只补缺失文件，不动已有配置）；
   同时把插件自带的默认 SlotConfig 记到 .dc-defaults，项目切换时用它还原。 */
function ensureDragonCoreDefaults(serverDir) {
  const pluginsDir = path.join(serverDir, 'plugins');
  const dcDir = path.join(pluginsDir, 'DragonCore');
  const defDir = path.join(serverDir, '.dc-defaults');
  const slotBackup = path.join(defDir, 'SlotConfig.yml');
  const failed = [];
  let jar = '';
  try {
    const name = fs.readdirSync(pluginsDir).find((f) => /dragoncore.*\.jar$/i.test(f));
    if (name) jar = path.join(pluginsDir, name);
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: true, restored: 0, failed };
    return { ok: false, restored: 0, failed: [{ name: pluginsDir, error: e.message }] };
  }
  if (!jar || !U.exists(jar)) return { ok: true, restored: 0, failed };
  const tmp = path.join(serverDir, '.dc-defaults-' + Date.now());
  let restored = 0;
  try {
    extractZip(jar, tmp, { filter: (rel) => /^resources\//.test(rel) });
    const resDir = path.join(tmp, 'resources');
    if (U.exists(resDir)) {
      const defSlot = path.join(resDir, 'SlotConfig.yml');
      if (!U.exists(slotBackup) && U.exists(defSlot)) {
        try {
          U.ensureDir(defDir);
          fs.copyFileSync(defSlot, slotBackup);
        } catch (e) { failed.push({ name: slotBackup, error: e.message }); }
      }
      // 只补缺失文件：根配置、ItemTip 等（Gui 目录交给项目同步）
      const walk = (dir, rel) => {
        let kids = [];
        try { kids = fs.readdirSync(dir, { withFileTypes: true }); }
        catch (e) { failed.push({ name: dir, error: e.message }); return; }
        kids.forEach((d) => {
          const src = path.join(dir, d.name);
          const r = rel ? rel + '/' + d.name : d.name;
          // Gui 目录只放当前项目的子项目，不还原插件默认界面
          if (r === 'Gui' || r.indexOf('Gui/') === 0) return;
          const dst = path.join(dcDir, r);
          if (d.isDirectory()) {
            walk(src, r);
            return;
          }
          if (U.exists(dst)) return;
          try {
            U.ensureDir(path.dirname(dst));
            fs.copyFileSync(src, dst);
            restored++;
          } catch (e) { failed.push({ name: dst, error: e.message }); }
        });
      };
      walk(resDir, '');
    }
  } catch (e) {
    failed.push({ name: jar, error: e.message });
  } finally {
    U.rimraf(tmp);
  }
  return { ok: failed.length === 0, restored, failed };
}

/* 读取项目 Gui/SlotConfig 里用到的 PAPI 变量；项目配置没有时读共享服务端 */
function projectConfigText(projectId) {
  const bases = [
    path.join(projectRuntimeDir(projectId), 'server', 'plugins', 'DragonCore'),
    path.join(sharedServerDir(), 'plugins', 'DragonCore')
  ];
  let text = '';
  const seen = new Set();
  bases.forEach((base) => {
    if (!U.exists(base)) return;
    const files = [];
    const gui = path.join(base, 'Gui');
    try {
      fs.readdirSync(gui).forEach((f) => {
        if (/\.ya?ml$/i.test(f)) files.push(path.join(gui, f));
      });
    } catch (e) { /* ignore */ }
    const slot = path.join(base, 'SlotConfig.yml');
    if (U.exists(slot)) files.push(slot);
    files.forEach((f) => {
      if (seen.has(f)) return;
      seen.add(f);
      try {
        if (fs.statSync(f).size > 512 * 1024) return;
        text += '\n' + fs.readFileSync(f, 'utf8');
      } catch (e) { /* ignore */ }
    });
  });
  return text;
}

function papiStatus(projectId) {
  ensurePaths();
  const vars = papi.extractVariables(projectConfigText(projectId));
  return Object.assign({ ok: true, vars, serverDir: sharedServerDir() }, papi.status(sharedServerDir(), vars));
}

function installPapi(id) {
  return papi.install(sharedServerDir(), id);
}

function serverStatus() {
  if (!server) return { running: false, ready: false, pid: 0, port: 0, projectId: '', startedAt: 0 };
  return server.statusData();
}

async function resolvePort(cfg) {
  if (cfg.portMode === 'fixed' && cfg.port) {
    const free = await isPortFree(cfg.port);
    if (!free) return { ok: false, error: '固定端口 ' + cfg.port + ' 已被占用，请换一个或改成自动端口' };
    return { ok: true, port: Number(cfg.port) };
  }
  const port = await findFreePort(25565, 25600);
  return port ? { ok: true, port } : { ok: false, error: '25565-25600 没有空闲端口' };
}

async function startServer(projectId, opts) {
  if (serverLaunching) return { ok: false, error: '服务端正在启动中，请稍候' };
  serverLaunching = true;
  try {
    return await startServerInner(projectId, opts);
  } finally {
    serverLaunching = false;
  }
}

async function startServerInner(projectId, opts) {
  ensurePaths();
  opts = opts || {};
  const cfg = loadConfig(projectId);
  const pkg = findPackage(cfg.serverPackageId, 'server');
  if (!pkg) return { ok: false, error: '还没有选择服务端包，请先导入服务端 ZIP', needPackage: true };
  if (server && server.status.running) {
    if (activeProjectId !== projectId) return { ok: false, error: '另一个项目的测试服正在运行，请先停止它' };
    return { ok: false, error: '服务端已经在运行' };
  }
  if (server) {
    try { server.dispose(); } catch (e) { /* ignore */ }
    server = null;
  }
  const prep = ensureSharedServer(pkg);
  if (!prep.ok) return { ok: false, error: prep.error };
  const instanceDir = sharedServerDir();
  ensureDragonCoreDefaults(instanceDir);
  applyProjectConfig(projectId, instanceDir);

  const p = await resolvePort(cfg);
  if (!p.ok) return { ok: false, error: p.error };
  cfg.port = p.port;
  saveConfig(projectId, { port: p.port });
  inst.ensureServerProperties(instanceDir, { port: p.port });

  const accepted = inst.eulaAccepted(instanceDir) || cfg.acceptEula || opts.acceptEula;
  if (!accepted) return { ok: false, needEula: true, port: p.port };
  if (opts.acceptEula) {
    inst.acceptEula(instanceDir);
    saveConfig(projectId, { acceptEula: true });
  }

  const java = await detectJava({ packageDir: pkg.path, configured: cfg.javaPath });
  const startFile = cfg.startFile || (pkg.meta && pkg.meta.startFile) || '';
  const effectiveStart = startFile
    || (U.exists(path.join(instanceDir, 'start.bat')) ? 'start.bat'
      : U.exists(path.join(instanceDir, 'start.sh')) ? 'start.sh'
        : U.exists(path.join(instanceDir, 'server.jar')) ? 'server.jar' : '');
  if (!effectiveStart) {
    return { ok: false, error: '服务端包里没有 start.bat / server.jar，无法启动' };
  }
  const need = serverJavaRequirement(pkg.path, effectiveStart);
  let chosenJava = null;
  if (cfg.javaPath && U.exists(cfg.javaPath)) chosenJava = { path: cfg.javaPath, version: '' };
  else chosenJava = chooseJava(java.candidates, need.major);
  const isJar = /\.jar$/i.test(effectiveStart);
  if (!chosenJava && (isJar || need.major)) {
    const list = (java.candidates || []).map((j) => j.version).filter(Boolean).join('、') || '无';
    return {
      ok: false,
      error: '这个服务端需要 Java ' + (need.major || '?')
        + (need.mcVersion ? '（Minecraft ' + need.mcVersion + '）' : '')
        + '，但没有找到匹配版本。已找到：' + list
        + '。请安装对应 Java，或在面板里手动选择 java.exe。'
    };
  }

  server = new ServerRunner({
    instanceDir, projectId, logDir: serverLogDir(projectId),
    onLog: (item) => queueLog(item),
    onStatus: (st) => emit('status', { server: st })
  });
  activeProjectId = projectId;
  lastStart = {
    projectId, javaPath: chosenJava ? chosenJava.path : '', memoryMb: cfg.memoryMb, port: p.port,
    startFile: effectiveStart, command: '', args: []
  };
  const r = await server.start({
    javaPath: chosenJava ? chosenJava.path : '', memoryMb: cfg.memoryMb, port: p.port, startFile: effectiveStart
  });
  if (!r.ok) {
    server.dispose();
    server = null;
    activeProjectId = '';
    return r;
  }
  emit('status', { server: server.statusData() });
  return {
    ok: true, status: server.statusData(), port: p.port,
    java: chosenJava ? chosenJava.path : '', javaNeed: need.major, mcVersion: need.mcVersion,
    instanceDir
  };
}

async function stopServer() {
  if (!server) return { ok: true, already: true };
  const r = await server.stop();
  emit('status', { server: serverStatus() });
  return r;
}

async function restartServer() {
  if (!lastStart) return { ok: false, error: '没有可重启的测试服' };
  const info = Object.assign({}, lastStart);
  await stopServer();
  if (server) { server.dispose(); server = null; }
  activeProjectId = '';
  return startServer(info.projectId, { acceptEula: true });
}

function sendCommand(cmd) {
  if (!server) return { ok: false, error: '服务端没有运行' };
  return { ok: server.send(cmd) };
}

function openLauncher(projectId, opts) {
  const cfg = loadConfig(projectId);
  const showConsole = process.platform === 'win32' && !!(opts && opts.showConsole);
  const pkg = findPackage(cfg.clientPackageId, 'client');
  const gameDir = cfg.gameDir || (pkg && pkg.meta && pkg.meta.clientGameDir) || '';
  let p = cfg.launcherPath;
  if (!p) {
    const list = launchers.detectLaunchers();
    if (list.length) p = list[0].path;
  }
  if (!p || !U.exists(p)) return { ok: false, error: '还没有绑定启动器，请先选择 PCL/HMCL 或自定义启动器' };
  const ext = path.extname(String(p)).toLowerCase();
  if (['.exe', '.jar', '.bat', '.cmd'].indexOf(ext) < 0) {
    return { ok: false, error: '启动器必须是 exe / jar / bat / cmd 文件：' + p };
  }
  const info = launchers.commandFor(p);
  if (info.kind === 'unsafe') {
    return { ok: false, error: '启动器路径包含不安全字符（& | < > ^ % !），请改名或换目录' };
  }
  const client = registerClientLogFile(projectId, gameDir);
  if (info.kind === 'exe') {
    shell.openPath(p);
    return { ok: true, path: p, client };
  }
  const javaPath = cfg.javaPath || '';
  if (info.kind === 'jar') {
    const args = info.args || ['-jar', p];
    if (javaPath && U.exists(javaPath)) {
      const child = spawn(clientLaunch.launchCommand(javaPath, showConsole), args, {
        detached: true, stdio: 'ignore', windowsHide: !showConsole
      });
      child.unref();
      return { ok: true, path: p, client };
    }
    shell.openPath(p);
    return { ok: true, path: p, client, warning: '没有指定 Java，已交给系统默认程序打开' };
  }
  if (info.kind === 'bat') {
    const child = spawn(info.cmd, info.args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return { ok: true, path: p, client };
  }
  shell.openPath(p);
  return { ok: true, path: p, client };
}

/* runtime:open-path 白名单：只允许打开运行库内目录，或项目配置里绑定过的游戏/材质目录。
   拒绝文件与其它路径，防止渲染层失陷后借系统关联执行任意程序。 */
function openPathGuard(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) return { ok: false, error: '只允许打开绝对路径目录' };
  let abs = '';
  let st = null;
  try { abs = path.resolve(p); st = fs.statSync(abs); } catch (e) { return { ok: false, error: '目录不存在：' + p }; }
  if (!st.isDirectory()) return { ok: false, error: '只能打开目录，不能打开文件' };
  const inside = (base) => {
    if (!base) return false;
    const b = path.resolve(String(base));
    return abs === b || abs.startsWith(b + path.sep);
  };
  if (inside(root())) return { ok: true, path: abs };
  let kids = [];
  try { kids = fs.readdirSync(dirs().projects, { withFileTypes: true }); } catch (e) { /* ignore */ }
  for (const d of kids) {
    if (!d.isDirectory()) continue;
    const cfg = U.readJson(path.join(dirs().projects, d.name, 'config.json'), null);
    if (cfg && (inside(cfg.gameDir) || inside(cfg.textureDir))) return { ok: true, path: abs };
  }
  return { ok: false, error: '只允许打开运行库或已绑定的游戏/材质目录' };
}

function envInfo(projectId) {
  const cfg = loadConfig(projectId);
  const pkg = findPackage(cfg.serverPackageId, 'server');
  const startFile = cfg.startFile || (pkg && pkg.meta && pkg.meta.startFile) || '';
  return Promise.all([
    detectJava({ packageDir: pkg ? pkg.path : '', configured: cfg.javaPath }),
    Promise.resolve(launchers.detectLaunchers())
  ]).then(([java, launchersList]) => {
    const need = pkg ? serverJavaRequirement(pkg.path, startFile) : { major: 0, mcVersion: '' };
    let chosen = null;
    if (cfg.javaPath) {
      chosen = (java.candidates || []).find((j) => j.path === cfg.javaPath)
        || (U.exists(cfg.javaPath) ? { path: cfg.javaPath, version: '' } : null);
    }
    if (!chosen) chosen = chooseJava(java.candidates, need.major);
    (java.candidates || []).forEach((j) => { if (j.path) approvedFiles.add(path.resolve(j.path)); });
    launchersList.forEach((j) => { if (j.path) approvedFiles.add(path.resolve(j.path)); });
    const jout = {
      ok: !!(chosen && chosen.path),
      path: chosen ? chosen.path : '',
      version: chosen ? chosen.version : '',
      candidates: java.candidates || [],
      need: need.major,
      mcVersion: need.mcVersion,
      xmxMb: need.xmxMb || 0,
      script: !!need.script
    };
    const pkgClient = findPackage(cfg.clientPackageId, 'client');
    return {
      ok: true, java: jout, launchers: launchersList, config: cfg,
      // 客户端 MC 版本推测（簇11）：非 1.12.2 时前端提示「自动进服未验证」
      clientVersion: clientMcVersion(cfg.gameDir || (pkgClient && pkgClient.meta && pkgClient.meta.clientGameDir) || '')
    };
  });
}

/* ---------------- IPC ---------------- */
function trustedSender(e) {
  try {
    const frame = e.senderFrame || e.sender.mainFrame;
    const owner = getWindow();
    return !!owner && BrowserWindow.fromWebContents(e.sender) === owner
      && frame === e.sender.mainFrame && /^file:/i.test(frame.url);
  } catch (err) { return false; }
}

function handle(name, fn) {
  ipcMain.handle(name, (e, ...args) => trustedSender(e) ? fn(e, ...args) : { ok: false, error: '拒绝来自不可信页面的运行时请求' });
}

function init(opts) {
  if (inited) return;
  inited = true;
  getWindow = (opts && opts.getWindow) || (() => BrowserWindow.getAllWindows()[0] || null);
  ensurePaths();

  handle('runtime:status', () => ({
    ok: true, packages: listPackages(), server: serverStatus(), client: clientStatus(),
    configs: {}, root: root(), rootMode
  }));

  handle('runtime:packages', (e, kind) => ({ ok: true, packages: listPackages(kind) }));
  handle('runtime:bundled', () => bundledInfo());

  handle('runtime:import-bundled', async () => {
    const info = bundledInfo();
    if (!info.files.length) return { ok: false, error: '没有找到内置运行库 runtime-pack' };
    const out = { ok: true, server: null, client: null };
    for (const f of info.files) {
      const full = path.join(info.dir, f);
      if (/^server.*\.zip$/i.test(f)) {
        const r = await importPackage('server', full);
        if (r.ok) out.server = r.package; else out.ok = false, out.error = r.error;
      } else if (/^client.*\.zip$/i.test(f)) {
        const r = await importPackage('client', full);
        if (r.ok) out.client = r.package; else out.ok = false, out.error = r.error;
      } else {
        const r = await importCombined(full);
        if (r.ok) {
          out.server = out.server || r.server;
          out.client = out.client || r.client;
        } else { out.ok = false; out.error = r.error; }
      }
    }
    emit('packages', { packages: listPackages() });
    return out;
  });

  handle('runtime:import-package', (e, kind, filePath) => importPackage(kind, filePath));
  handle('runtime:import-combined', (e, filePath) => importCombined(filePath));

  handle('runtime:load-project', (e, projectId) => ({
    ok: true, config: loadConfig(projectId), packages: listPackages()
  }));

  handle('runtime:save-project', (e, projectId, patch) => {
    const cur = loadConfig(projectId);
    const next = Object.assign({}, cur);
    const defaults = defaultConfig();
    if (patch && typeof patch === 'object') {
      Object.keys(patch).forEach((key) => {
        if (Object.prototype.hasOwnProperty.call(defaults, key)) next[key] = patch[key];
      });
    }
    const pathOf = (v) => v ? path.resolve(String(v)) : '';
    const fileAllowed = (key) => !next[key] || pathOf(next[key]) === pathOf(cur[key]) || approvedFiles.has(pathOf(next[key]));
    const folderAllowed = (key) => !next[key] || pathOf(next[key]) === pathOf(cur[key]) || approvedFolders.has(pathOf(next[key]));
    if (!fileAllowed('launcherPath') || !fileAllowed('javaPath')) return { ok: false, error: '请通过“选择文件”按钮绑定启动器或 Java' };
    if (!folderAllowed('gameDir') || !folderAllowed('textureDir')) return { ok: false, error: '请通过“选择文件夹”按钮绑定游戏或材质目录' };
    if (next.launcherPath && !next.gameDir) next.gameDir = launchers.guessGameDir(next.launcherPath);
    if (patch && patch.clientPackageId) {
      const cp = findPackage(patch.clientPackageId, 'client');
      if (cp) {
        const ir = ensureSharedClient(cp);
        const meta = ir.ok ? detectMeta('client', sharedClientDir()) : cp.meta;
        if (meta) {
          if (!next.gameDir && meta.clientGameDir) next.gameDir = meta.clientGameDir;
          if (!next.textureDir && meta.clientTextureDir) next.textureDir = meta.clientTextureDir;
          if (!next.launcherPath && meta.launcherPath) next.launcherPath = meta.launcherPath;
          if (meta.launcherPath) approvedFiles.add(path.resolve(meta.launcherPath));
        }
      }
    }
    if (next.gameDir && !next.textureDir) next.textureDir = launchers.guessTextureDir(next.gameDir);
    saveConfig(projectId, next);
    return { ok: true, config: next };
  });

  handle('runtime:env', (e, projectId) => envInfo(projectId));
  handle('runtime:detect-launchers', () => {
    const list = launchers.detectLaunchers();
    list.forEach((x) => { if (x.path) approvedFiles.add(path.resolve(x.path)); });
    return { ok: true, launchers: list };
  });

  handle('runtime:pick-file', async (e, kind) => {
    const filters = kind === 'launcher'
      ? [{ name: '启动器', extensions: ['exe', 'jar', 'bat', 'cmd'] }, { name: '所有文件', extensions: ['*'] }]
      : kind === 'java'
        ? [{ name: 'Java', extensions: ['exe'] }, { name: '所有文件', extensions: ['*'] }]
        : [{ name: 'ZIP 压缩包', extensions: ['zip'] }];
    const win = BrowserWindow.fromWebContents(e.sender) || getWindow();
    const r = await dialog.showOpenDialog(win, { title: '选择文件', filters, properties: ['openFile'] });
    if (r.canceled) return { ok: false, canceled: true };
    approvedFiles.add(path.resolve(r.filePaths[0]));
    return { ok: true, path: r.filePaths[0] };
  });

  handle('runtime:pick-folder', async (e, opts) => {
    const win = BrowserWindow.fromWebContents(e.sender) || getWindow();
    const r = await dialog.showOpenDialog(win, {
      title: (opts && opts.title) || '选择文件夹',
      defaultPath: opts && opts.defaultPath || undefined,
      properties: ['openDirectory']
    });
    if (r.canceled) return { ok: false, canceled: true };
    approvedFolders.add(path.resolve(r.filePaths[0]));
    return { ok: true, path: r.filePaths[0] };
  });

  handle('runtime:open-path', async (e, p) => {
    if (!p) return { ok: false, error: '路径为空' };
    const chk = openPathGuard(p);
    if (!chk.ok) return chk;
    const err = await shell.openPath(chk.path);
    return err ? { ok: false, error: err } : { ok: true };
  });

  handle('runtime:copy-address', (e, port) => {
    const p = Number(port) || (server && server.status.port) || 0;
    if (!p) return { ok: false, error: '服务端还没有启动' };
    clipboard.writeText('127.0.0.1:' + p);
    return { ok: true, text: '127.0.0.1:' + p };
  });

  handle('runtime:copy-text', (e, text) => {
    clipboard.writeText(String(text === undefined || text === null ? '' : text));
    return { ok: true };
  });

  handle('runtime:start', (e, projectId, opts) => startServer(projectId, opts));
  handle('runtime:stop', () => stopServer());
  handle('runtime:restart', () => restartServer());
  handle('runtime:command', (e, cmd) => sendCommand(cmd));
  handle('runtime:logs', (e, limit) => ({ ok: true, lines: server ? server.getLogs(limit) : [] }));
  handle('runtime:clear-logs', () => { if (server) server.clearLogs(); return { ok: true }; });
  handle('runtime:open-launcher', (e, projectId, opts) => openLauncher(projectId, opts));
  handle('runtime:launch-client', (e, projectId, opts) => launchClient(projectId, opts));
  handle('runtime:stop-client', () => stopClient());
  handle('runtime:client-log', (e, limit) => readClientLog(limit));
  handle('runtime:clear-client-logs', () => clearClientLogs());
  handle('runtime:sync-project', (e, projectId, payload) => syncProject(projectId, payload));
  handle('runtime:read-slot-config', () => readServerSlotConfig());
  handle('runtime:restore-files', (e, projectId, files) => restoreFiles(projectId, files));
  handle('runtime:papi-status', (e, projectId) => papiStatus(projectId));
  handle('runtime:papi-install', (e, id) => installPapi(id));

  handle('runtime:deploy', (e, projectId, files) => {
    const cfg = loadConfig(projectId);
    const running = !!(server && server.status.running);
    const pkg = findPackage(cfg.serverPackageId, 'server');
    if (!pkg) return { ok: false, error: '还没有选择服务端包' };
    const prep = ensureSharedServer(pkg);
    if (!prep.ok) return { ok: false, error: prep.error };
    const pdir = projectRuntimeDir(projectId);
    const backupRoot = path.join(pdir, 'backups');
    const list = files || [];

    let configTx;
    try { configTx = captureConfig(sharedServerDir()); }
    catch (err) {
      return { ok: false, error: '无法建立配置回滚点，已取消部署：' + err.message, report: { aborted: true, failed: [{ name: 'configTx', phase: 'preflight', error: err.message }], config: {} } };
    }

    // 两个目标先各自只读预检，再组合执行；任一预检/备份/写入失败都不会留下半批部署。
    const projectPlan = createDeployPlan({
      target: 'project',
      instanceDir: path.join(pdir, 'server'),
      textureDir: path.join(pdir, 'client', 'DragonCore'),
      files: list, backupRoot
    });
    const sharedPlan = createDeployPlan({
      target: 'shared',
      instanceDir: sharedServerDir(),
      textureDir: cfg.textureDir,
      files: list, backupRoot
    });
    const [projectRep, sharedRep] = deployPlans([projectPlan, sharedPlan]);
    const report = mergeDeployReports(projectRep, sharedRep);
    report.config = {};
    report.running = running;

    // 部署文件全部成功后才归一化共享服务端；配置阶段失败同样进入报告。
    if (!report.aborted) {
      const runConfigStage = (name, fn) => {
        try {
          const result = fn();
          report.config[name] = result;
          const details = result && Array.isArray(result.failed) ? result.failed : [];
          if (result && result.ok === false && !details.length) {
            report.failed.push({ name, phase: 'config', target: 'shared', error: result.error || name + ' 执行失败' });
          }
          details.forEach((item) => {
            const error = typeof item === 'string' ? item : item && item.error;
            report.failed.push({
              name: item && item.name ? name + ':' + item.name : name,
              phase: 'config', target: 'shared', error: error || name + ' 执行失败'
            });
          });
        } catch (err) {
          report.config[name] = { ok: false, error: err.message };
          report.failed.push({ name, phase: 'config', target: 'shared', error: err.message });
        }
      };
      runConfigStage('ensureDragonCoreDefaults', () => ensureDragonCoreDefaults(sharedServerDir()));
      runConfigStage('applyProjectConfig', () => applyProjectConfig(projectId, sharedServerDir()));

      if (report.failed.length) {
        const configFailures = report.failed.slice();
        const configRollback = rollbackConfig(configTx);
        report.config.rollback = configRollback;
        const configRollbackFailures = configRollback.ok ? [] : configRollback.failed.map((item) => ({
          name: 'configTx:' + item.name, phase: 'rollback', target: 'shared', error: item.error
        }));
        const [projectRollback, sharedRollback] = rollbackDeployPlans([projectPlan, sharedPlan]);
        Object.assign(report, mergeDeployReports(projectRollback, sharedRollback));
        report.failed = configFailures.concat(configRollbackFailures, report.failed);
      }
    }

    emit('deploy', report);
    return { ok: report.failed.length === 0 && !report.aborted, report };
  });

  handle('runtime:reset-instance', (e, projectId) => {
    if (server && server.status.running) return { ok: false, error: '服务端运行中，不能重置' };
    const raw = String(projectId || '');
    if (!raw || raw !== projectKey(raw)) return { ok: false, error: '项目标识无效' };
    const target = projectRuntimeDir(raw);
    if (!U.isPathInside(dirs().projects, target) || path.resolve(target) === path.resolve(dirs().projects)) {
      return { ok: false, error: '项目目录无效' };
    }
    U.rimraf(target);
    return { ok: true };
  });

  handle('runtime:prepare-instance', (e, projectId) => {
    const cfg = loadConfig(projectId);
    const pkg = findPackage(cfg.serverPackageId, 'server');
    if (!pkg) return { ok: false, error: '还没有选择服务端包' };
    const r = ensureSharedServer(pkg);
    return r.ok ? { ok: true, instanceDir: sharedServerDir(), reused: r.reused } : r;
  });

  handle('runtime:project-dir', (e, projectId) => ({
    ok: true, path: projectRuntimeDir(projectId)
  }));

  handle('runtime:root', () => ({ ok: true, path: root(), mode: rootMode }));
}

function shutdown() {
  if (server) {
    try { server.killNow(); } catch (e) { /* ignore */ }
    server = null;
  }
  clearTimeout(logTimer);
  logTimer = null;
}

module.exports = {
  init, shutdown, startServer, stopServer, restartServer, sendCommand,
  importPackage, importCombined, deployFiles, loadConfig, saveConfig,
  serverStatus, serverInstanceDir, detectMeta, classifyDir,
  launchClient, stopClient, clientStatus, syncProject, papiStatus, installPapi,
  _setWindow: (fn) => { getWindow = fn; }
};
