'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { extractZip } = require('../src/runtime-main/zip');
const { ServerRunner } = require('../src/runtime-main/server');
const clientLaunch = require('../src/runtime-main/client');
const instance = require('../src/runtime-main/instance');
const { findFreePort } = require('../src/runtime-main/ports');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.screenshots');
const JAVA8 = 'C:\\Program Files\\Java\\jdk1.8.0_172\\bin\\java.exe';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function tail(file, limit) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return text.split(/\r?\n/).slice(-limit).join('\n');
  } catch (e) { return ''; }
}

function killClient(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { try { child.kill('SIGKILL'); } catch (err) {} }
  }
}

function findFile(root, pattern) {
  if (!fs.existsSync(root)) return '';
  const pending = [root];
  while (pending.length) {
    const dir = pending.shift();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (pattern.test(entry.name)) return full;
    }
  }
  return '';
}

async function waitFor(fn, timeout, label) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = fn();
    if (value) return value;
    await sleep(1000);
  }
  throw new Error('等待超时：' + label);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-runtime-compat-'));
  const serverDir = path.join(tmp, 'server');
  const clientDir = path.join(tmp, 'client');
  const report = {
    at: new Date().toISOString(), node: process.version, platform: process.platform,
    runtimeRoot: tmp, serverMcVersion: '1.12.2', clientMcVersion: '1.12.2',
    dragonCore: { available: false, features: {} }, checks: {}
  };
  let runner = null;
  let client = null;
  try {
    if (!fs.existsSync(JAVA8)) throw new Error('缺少 Java 8：' + JAVA8);
    report.java = spawnSync(JAVA8, ['-version'], { encoding: 'utf8' }).stderr.trim();
    console.log('解压隔离运行包…');
    extractZip(path.join(ROOT, 'runtime-pack', 'Server.zip'), serverDir, { stripRoot: true });
    extractZip(path.join(ROOT, 'runtime-pack', 'client.zip'), clientDir, { stripRoot: true });
    const gameDir = path.join(clientDir, '.minecraft');
    const plugins = path.join(serverDir, 'plugins');
    const mods = path.join(gameDir, 'mods');
    fs.mkdirSync(plugins, { recursive: true });
    fs.mkdirSync(mods, { recursive: true });
    const dcServerJar = findFile(plugins, /dragoncore.*\.jar$/i);
    const dcClientJar = findFile(clientDir, /dragoncore.*\.jar$/i);
    report.dragonCore.available = !!(dcServerJar && dcClientJar);
    report.dragonCore.serverJar = dcServerJar ? path.relative(serverDir, dcServerJar).split(path.sep).join('/') : '';
    report.dragonCore.clientJar = dcClientJar ? path.relative(clientDir, dcClientJar).split(path.sep).join('/') : '';
    ['Functions.sub_close', 'actions.all', 'GUI Scale clipPath', 'foreach {data}'].forEach((feature) => {
      report.dragonCore.features[feature] = report.dragonCore.available ? 'pending' : 'not_run_missing_dragoncore';
    });

    const port = await findFreePort(25565, 25600);
    if (!port) throw new Error('没有可用服务端端口');
    instance.ensureServerProperties(serverDir, { port });
    instance.acceptEula(serverDir);
    runner = new ServerRunner({ instanceDir: serverDir, projectId: 'compat-probe', logDir: path.join(tmp, 'logs') });
    const started = await runner.start({ javaPath: JAVA8, memoryMb: 1024, port, startFile: 'Start.bat', readyTimeout: 120000 });
    if (!started.ok) throw new Error('服务端启动失败：' + started.error);
    await waitFor(() => runner.status.ready, 150000, '服务端就绪');
    report.checks.serverReady = true;

    fs.copyFileSync(path.join(ROOT, 'src', 'runtime-main', 'assets', 'dc-autojoin.jar'), path.join(mods, 'dcstudio_autojoin.jar'));
    clientLaunch.ensureClientLanguage(gameDir, 'zh_CN');
    const plan = clientLaunch.buildPlan({
      gameDir, playerName: 'CompatProbe', memoryMb: 1024,
      javaCandidates: [{ path: JAVA8, version: '1.8.0_172' }],
      rootDir: tmp, launcherVersion: require('../package.json').version, serverPort: port, autoJoin: true
    });
    if (!plan.ok) throw new Error('客户端启动计划失败：' + plan.error);
    const launched = clientLaunch.launch(plan);
    if (!launched.ok) throw new Error('客户端启动失败：' + launched.error);
    client = launched.child;
    report.checks.clientPlan = true;
    report.checks.autoJoinArgument = plan.args.includes('-Ddc.autoconnect=127.0.0.1:' + port);
    const clientLog = path.join(gameDir, 'logs', 'latest.log');
    await waitFor(() => /\[DCAutoJoin\] connecting to/.test(tail(clientLog, 300)), 120000, '自动进服模组触发');
    report.checks.autoJoinMod = true;
    await waitFor(() => tail(clientLog, 300).length > 0, 30000, '客户端文件日志');
    report.checks.clientFileLogCaptured = true;
    const serverText = () => runner.getLogs(3000).map((line) => line.text).join('\n');
    report.checks.serverLogCaptured = serverText().length > 0;
    try {
      await waitFor(() => /logged in with entity id|joined the game|加入了游戏/.test(serverText()), 60000, '客户端连接服务端');
    } catch (e) {
      e.message += '\n服务端日志末尾：\n' + serverText().slice(-1200);
      throw e;
    }
    report.checks.playerJoined = true;
    await waitFor(() => /CompatProbe joined the game|CompatProbe 加入了游戏/.test(tail(clientLog, 400)), 15000, '客户端进入世界');
    runner.send('say DC_COMPAT_AUTOJOIN_OK');
    await waitFor(() => /DC_COMPAT_AUTOJOIN_OK/.test(tail(clientLog, 400)), 15000, '服务端消息到达客户端');
    report.checks.serverToClient = true;
    const previousLogCount = runner.getLogs(3000).length;
    runner.send('core reload');
    const reloadText = () => runner.getLogs(3000).slice(previousLogCount)
      .map((line) => line.text)
      .join('\n');
    const reloadOk = () => !/Unknown command|没有这个命令|不存在/.test(reloadText())
      && /DragonCore.*(?:重载|加载完成)|(?:Reloaded|reload).*(?:complete|success)|重载.*完成/i.test(reloadText());
    await waitFor(reloadOk, 15000, 'DragonCore core reload');
    report.checks.dcReload = reloadOk();
    report.reloadLog = reloadText();
    report.dragonCore.features['DCAutoJoin'] = report.checks.autoJoinMod && report.checks.playerJoined;
    report.dragonCore.features['dc reload'] = report.checks.dcReload;
    report.dragonCore.features['material sync'] = 'not_run_requires_manual_resource_reload';
    report.ok = Object.values(report.checks).every(Boolean);
  } catch (e) {
    report.ok = false;
    report.error = e && e.message || String(e);
    report.stack = e && e.stack || '';
  } finally {
    if (runner) {
      try { await runner.stop({ timeout: 10000 }); } catch (e) {}
      try { runner.dispose(); } catch (e) {}
    }
    killClient(client);
    report.serverLog = tail(path.join(tmp, 'logs', 'server.log'), 160);
    report.clientLog = tail(path.join(clientDir, '.minecraft', 'logs', 'latest.log'), 160);
    const json = JSON.stringify(report, null, 2);
    fs.writeFileSync(path.join(OUT, 'runtime-compat.json'), json, 'utf8');
    fs.writeFileSync(path.join(OUT, 'runtime-compat-server.log'), report.serverLog || '', 'utf8');
    fs.writeFileSync(path.join(OUT, 'runtime-compat-client.log'), report.clientLog || '', 'utf8');
    console.log(json);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  process.exit(report.ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
