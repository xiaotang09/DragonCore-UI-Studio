/* ===========================================================
   runtime.test.js — 测试运行编排器（纯 Node 部分）
   ZIP 解压 / 端口 / 部署 / 启动器目录猜测 / 服务端进程生命周期
   =========================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const zipUtil = require('../src/zip-util');
const { inspectZip, extractZip } = require('../src/runtime-main/zip');
const { findFreePort, isPortFree } = require('../src/runtime-main/ports');
const { deployFiles, createDeployPlan, deployPlans, rollbackDeployPlans, mergeDeployReports, mapTarget } = require('../src/runtime-main/deploy');
const { captureConfig, rollbackConfig } = require('../src/runtime-main/configTx');
const launchers = require('../src/runtime-main/launchers');
const { findCombinedParts, classifyDir, clientMcVersion } = require('../src/runtime-main/detect');
const { serverMcVersion, requiredJavaMajor, chooseJava, parseXmx } = require('../src/runtime-main/java');
const { ServerRunner } = require('../src/runtime-main/server');
const clientLaunch = require('../src/runtime-main/client');
const papi = require('../src/runtime-main/papi');
const instance = require('../src/runtime-main/instance');
const U = require('../src/runtime-main/util');
const { fileChanged, copyFileIfChanged, applyGuiSync, applyTextureSync } = require('../src/runtime-main/sync');

const packAssets = require('../lib/packAssets');
const slotsMerge = require('../lib/slotsMerge');

let pass = 0;
let fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS | ' + name + (detail ? ' | ' + detail : '')); }
  else { fail++; console.log('FAIL | ' + name + (detail ? ' | ' + detail : '')); }
}

function makeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  entries.forEach((e) => {
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), 'utf8');
    const method = e.deflate ? 8 : 0;
    const body = e.deflate ? zlib.deflateRawSync(raw) : raw;
    const crc = zipUtil.crc32(raw);
    const nameBuf = Buffer.from(e.name, 'utf8');
    const dt = zipUtil.dosTime(new Date());
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dt.time, 10);
    lh.writeUInt16LE(dt.date, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    chunks.push(lh, nameBuf, body);
    central.push({ nameBuf, crc, method, comp: body.length, raw: raw.length, offset, dt });
    offset += lh.length + nameBuf.length + body.length;
  });
  const cdParts = [];
  let cdSize = 0;
  central.forEach((r) => {
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(r.method, 10);
    ch.writeUInt16LE(r.dt.time, 12);
    ch.writeUInt16LE(r.dt.date, 14);
    ch.writeUInt32LE(r.crc, 16);
    ch.writeUInt32LE(r.comp, 20);
    ch.writeUInt32LE(r.raw, 24);
    ch.writeUInt16LE(r.nameBuf.length, 28);
    ch.writeUInt32LE(r.offset, 42);
    cdParts.push(ch, r.nameBuf);
    cdSize += ch.length + r.nameBuf.length;
  });
  const eocd = zipUtil.eocd(central.length, cdSize, offset);
  return Buffer.concat(chunks.concat(cdParts, [eocd]));
}

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-runtime-test-'));
  try {
    ok('路径安全 · 点号项目名回退安全标识', U.safeName('..', 'default') === 'default'
      && U.safeName('.', 'default') === 'default' && U.safeName('CON', 'default') === 'default');
    ok('路径安全 · 目录边界校验', U.isPathInside(path.join(tmp, 'projects'), path.join(tmp, 'projects', 'a'))
      && !U.isPathInside(path.join(tmp, 'projects'), path.join(tmp, 'projects-evil', 'a')));
    /* ---------------- ZIP ---------------- */
    const zipPath = path.join(tmp, 'pack.zip');
    fs.writeFileSync(zipPath, makeZip([
      { name: 'server/server.jar', data: 'fake-jar', deflate: true },
      { name: 'server/start.bat', data: 'echo hi' },
      { name: 'server/plugins/DragonCore/Gui/背包.yml', data: 'title: 背包', deflate: true },
      { name: '../evil.txt', data: 'evil' },
      { name: 'server/dir/', data: '' }
    ]));
    const info = inspectZip(zipPath);
    ok('ZIP · 读取清单', info.entries.length === 4, info.entries.length + ' 条');
    ok('ZIP · 目录/文件识别', info.entries.some((e) => e.name === 'server/start.bat'));
    const out = path.join(tmp, 'extract');
    const ex = extractZip(zipPath, out);
    ok('ZIP · 解压 deflate 文件', fs.readFileSync(path.join(out, 'server/server.jar'), 'utf8') === 'fake-jar');
    ok('ZIP · 中文文件名', fs.readFileSync(path.join(out, 'server/plugins/DragonCore/Gui/背包.yml'), 'utf8') === 'title: 背包');
    ok('ZIP · 路径穿越条目被丢弃', !fs.existsSync(path.join(tmp, 'evil.txt')) && ex.files.length === 3, ex.files.length + ' 文件');

    const out2 = path.join(tmp, 'extract2');
    extractZip(zipPath, out2, { stripRoot: true });
    ok('ZIP · 去顶层目录', fs.existsSync(path.join(out2, 'start.bat')) && !fs.existsSync(path.join(out2, 'server')));

    /* ---------------- ZIP 炸弹防护 ---------------- */
    const deflateBomb = path.join(tmp, 'deflate-bomb.zip');
    fs.writeFileSync(deflateBomb, makeZip([{ name: 'big.bin', data: Buffer.alloc(64 * 1024, 7), deflate: true }]));
    let deflateErr = '';
    try { extractZip(deflateBomb, path.join(tmp, 'bomb-out1'), { maxEntrySize: 1024 }); } catch (e) { deflateErr = e.message; }
    ok('ZIP · 单条目解压上限', !!deflateErr && !fs.existsSync(path.join(tmp, 'bomb-out1', 'big.bin')), deflateErr);

    const storedBomb = path.join(tmp, 'stored-bomb.zip');
    fs.writeFileSync(storedBomb, makeZip([{ name: 'big.bin', data: Buffer.alloc(2048, 7) }]));
    let storedErr = '';
    try { extractZip(storedBomb, path.join(tmp, 'bomb-out2'), { maxEntrySize: 1024 }); } catch (e) { storedErr = e.message; }
    ok('ZIP · 单条目压缩数据上限', /超限/.test(storedErr), storedErr);

    const totalBomb = path.join(tmp, 'total-bomb.zip');
    fs.writeFileSync(totalBomb, makeZip([
      { name: 'a.bin', data: Buffer.alloc(800, 1) },
      { name: 'b.bin', data: Buffer.alloc(800, 2) }
    ]));
    let totalErr = '';
    try { extractZip(totalBomb, path.join(tmp, 'bomb-out3'), { maxTotalSize: 1000 }); } catch (e) { totalErr = e.message; }
    ok('ZIP · 解压总大小上限', /总大小超过上限/.test(totalErr), totalErr);
    ok('ZIP · 超限时停止后续写入', !fs.existsSync(path.join(tmp, 'bomb-out3', 'b.bin')));

    let countErr = '';
    try { extractZip(zipPath, path.join(tmp, 'bomb-out4'), { maxEntries: 1 }); } catch (e) { countErr = e.message; }
    ok('ZIP · 条目数上限', /条目数超过上限/.test(countErr), countErr);

    /* ---------------- 完整包目录识别 ---------------- */
    const wrapRoot = path.join(tmp, 'combined-wrap');
    const wrap = path.join(wrapRoot, 'Package');
    U.ensureDir(path.join(wrap, 'server', 'plugins'));
    U.ensureDir(path.join(wrap, 'client', '.minecraft', 'DragonCore'));
    fs.writeFileSync(path.join(wrap, 'server', 'server.jar'), 'jar');
    fs.writeFileSync(path.join(wrap, 'client', 'PCL.exe'), 'fake');
    const cp = findCombinedParts(wrapRoot);
    ok('完整包 · 自动解包一层目录', cp.parts.some((p) => p.kind === 'server') && cp.parts.some((p) => p.kind === 'client'),
      JSON.stringify(cp.parts.map((p) => p.kind)));
    ok('完整包 · 服务端/客户端分类',
      classifyDir(path.join(wrap, 'server')) === 'server' && classifyDir(path.join(wrap, 'client')) === 'client');

    /* ---------------- Java 版本匹配 ---------------- */
    ok('Java · 1.12.2 需要 Java 8', requiredJavaMajor(serverMcVersion('java -jar spigot-1.12.2.jar', [])) === 8);
    ok('Java · 1.17.1 需要 Java 16', requiredJavaMajor('1.17.1') === 16);
    ok('Java · 1.18.2 需要 Java 17', requiredJavaMajor('1.18.2') === 17);
    ok('Java · 1.20.6 需要 Java 21', requiredJavaMajor('1.20.6') === 21);
    const javaCands = [{ version: '17.0.8' }, { version: '1.8.0_431' }, { version: '21.0.3' }];
    ok('Java · 老服务端优先 Java 8', chooseJava(javaCands, 8).version === '1.8.0_431');
    ok('Java · 缺 Java 8 不错误升级', chooseJava([{ version: '17.0.8' }], 8) === null);
    ok('Java · 新服务端可用更高版本', chooseJava([{ version: '17.0.8' }, { version: '21.0.3' }], 17).version === '17.0.8');
    ok('Java · 读取 Start.bat 的 Xmx', parseXmx('java -Xms2G -Xmx4G -jar spigot.jar nogui') === 4096 && parseXmx('-Xmx2048M') === 2048);

    /* ---------------- 端口 ---------------- */
    const p1 = await findFreePort(25565, 25620);
    ok('端口 · 找到空闲端口', p1 > 0, String(p1));
    if (p1) ok('端口 · 探测自身可用', await isPortFree(p1));

    /* ---------------- 部署映射 ---------------- */
    ok('部署 · Gui 映射', mapTarget('项目/服务端/Gui/背包.yml').rel === 'plugins/DragonCore/Gui/背包.yml');
    ok('部署 · SlotConfig 映射', mapTarget('项目/服务端/SlotConfig.yml').rel === 'plugins/DragonCore/SlotConfig.yml');
    ok('部署 · 材质映射', mapTarget('项目/客户端/DragonCore/items/a.png').rel === 'items/a.png');

    const instDir = path.join(tmp, 'instance', 'server');
    const texDir = path.join(tmp, 'client', 'DragonCore');
    U.ensureDir(instDir); U.ensureDir(texDir);
    fs.writeFileSync(path.join(instDir, 'old.txt'), 'old');
    const files = [
      { name: '项目/服务端/Gui/背包.yml', data: 'a: 1' },
      { name: '项目/服务端/SlotConfig.yml', data: 'slot: 1' },
      { name: '项目/客户端/DragonCore/items/a.png', data: Buffer.from([1, 2, 3]) }
    ];
    const rep1 = deployFiles({ instanceDir: instDir, textureDir: texDir, files });
    ok('部署 · 首次写入', rep1.written === 3 && rep1.failed.length === 0, JSON.stringify({ w: rep1.written, f: rep1.failed }));
    ok('部署 · 服务端 Gui 落地', fs.readFileSync(path.join(instDir, 'plugins/DragonCore/Gui/背包.yml'), 'utf8') === 'a: 1');
    ok('部署 · 材质落地', fs.readFileSync(path.join(texDir, 'items/a.png')).length === 3);
    ok('部署 · 报告服务端写入文件',
      (rep1.files || []).some((f) => f.kind === 'server' && f.rel === 'plugins/DragonCore/SlotConfig.yml')
      && (rep1.files || []).some((f) => f.kind === 'server' && f.rel === 'plugins/DragonCore/Gui/背包.yml'),
      JSON.stringify(rep1.files));
    ok('部署 · 报告含大小与新增标记',
      (rep1.files || []).every((f) => f.size > 0 && f.changed === 'new'), JSON.stringify(rep1.files));
    const rep2 = deployFiles({ instanceDir: instDir, textureDir: texDir, files });
    ok('部署 · 相同文件跳过', rep2.written === 0 && rep2.skipped === 3, JSON.stringify({ w: rep2.written, s: rep2.skipped }));
    files[0].data = 'a: 2';
    const rep3 = deployFiles({ instanceDir: instDir, textureDir: texDir, files });
    ok('部署 · 变更文件写入并备份', rep3.written === 1 && rep3.backups === 1, JSON.stringify({ w: rep3.written, b: rep3.backups }));
    ok('部署 · 变更标记 updated 与大小',
      rep3.files.length === 1 && rep3.files[0].changed === 'updated' && rep3.files[0].size === 4, JSON.stringify(rep3.files));
    ok('部署 · Gui 旧全文留档', rep3.fullOlds && rep3.fullOlds['背包.yml'] === 'a: 1',
      rep3.fullOlds ? JSON.stringify(Object.keys(rep3.fullOlds)) : 'null');
    const bridgeYaml = new TextEncoder().encode('match: "BridgeGui"\n');
    const bridgePng = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    const bridgeRep = deployFiles({
      instanceDir: instDir, textureDir: texDir,
      files: [
        { name: '项目/服务端/Gui/桥接.yml', data: Object.assign({}, bridgeYaml) },
        { name: '项目/客户端/DragonCore/items/bridge.png', data: Object.assign({}, bridgePng) }
      ]
    });
    ok('部署 · 接受 contextBridge 数字键对象', bridgeRep.written === 2 && bridgeRep.failed.length === 0
      && fs.readFileSync(path.join(instDir, 'plugins/DragonCore/Gui/桥接.yml')).equals(Buffer.from(bridgeYaml))
      && fs.readFileSync(path.join(texDir, 'items/bridge.png')).equals(Buffer.from(bridgePng)), JSON.stringify(bridgeRep));

    /* ---------------- 部署预检与失败补偿（真实临时目录） ---------------- */
    const preInst = path.join(tmp, 'deploy-preflight', 'server');
    const preTex = path.join(tmp, 'deploy-preflight', 'client');
    const preGui = path.join(preInst, 'plugins', 'DragonCore', 'Gui');
    const preBackupRoot = path.join(tmp, 'deploy-preflight', 'backups');
    U.ensureDir(preGui); U.ensureDir(preTex);
    fs.writeFileSync(path.join(preGui, 'first.yml'), 'old-first');
    fs.writeFileSync(path.join(preTex, 'blocked'), 'not-a-directory');
    const preRep = deployFiles({
      instanceDir: preInst, textureDir: preTex, backupRoot: preBackupRoot,
      files: [
        { name: '项目/服务端/Gui/first.yml', data: 'new-first' },
        { name: '项目/客户端/DragonCore/blocked/x.png', data: 'x' },
        { name: '项目/客户端/DragonCore/invalid.png', data: { invalid: true } }
      ]
    });
    ok('部署 · 预检失败零写入', preRep.aborted && preRep.written === 0 && preRep.files.length === 0
      && preRep.failed.length === 2 && fs.readFileSync(path.join(preGui, 'first.yml'), 'utf8') === 'old-first'
      && !fs.existsSync(path.join(preTex, 'invalid.png')) && !fs.existsSync(preBackupRoot), JSON.stringify(preRep.failed));

    const rbInst = path.join(tmp, 'deploy-rollback', 'server');
    const rbGui = path.join(rbInst, 'plugins', 'DragonCore', 'Gui');
    U.ensureDir(rbGui);
    fs.writeFileSync(path.join(rbGui, 'second.yml'), 'old-second');
    const renameSync = fs.renameSync;
    let rbRep;
    try {
      fs.renameSync = (src, dest) => {
        if (path.basename(String(dest)) === 'second.yml') throw new Error('模拟第二文件写入失败');
        return renameSync(src, dest);
      };
      rbRep = deployFiles({
        instanceDir: rbInst, backupRoot: path.join(tmp, 'deploy-rollback', 'backups'),
        files: [
          { name: '项目/服务端/Gui/first.yml', data: 'new-first' },
          { name: '项目/服务端/Gui/second.yml', data: 'new-second' }
        ]
      });
    } finally {
      fs.renameSync = renameSync;
    }
    ok('部署 · 第二文件失败回滚第一文件', rbRep.written === 0 && rbRep.files.length === 0
      && rbRep.rolledBack === 1 && rbRep.failed.some((f) => f.phase === 'write')
      && !fs.existsSync(path.join(rbGui, 'first.yml'))
      && fs.readFileSync(path.join(rbGui, 'second.yml'), 'utf8') === 'old-second', JSON.stringify(rbRep));

    const externalInst = path.join(tmp, 'deploy-external', 'server');
    const externalPlan = createDeployPlan({
      instanceDir: externalInst, files: [{ name: '项目/服务端/Gui/new.yml', data: 'deployed' }],
      backupRoot: path.join(tmp, 'deploy-external', 'backups')
    });
    const externalJob = externalPlan.jobs[0];
    externalJob.attempted = true;
    fs.mkdirSync(path.dirname(externalJob.targetAbs), { recursive: true });
    fs.writeFileSync(externalJob.targetAbs, 'external-before-commit');
    let externalRep = rollbackDeployPlans([externalPlan])[0];
    ok('部署 · 未提交写入不回删外部文件', externalRep.rolledBack === 0
      && fs.readFileSync(externalJob.targetAbs, 'utf8') === 'external-before-commit');
    externalJob.written = true;
    fs.writeFileSync(externalJob.targetAbs, 'external-after-commit');
    externalRep = rollbackDeployPlans([externalPlan])[0];
    ok('部署 · 回滚不删除外部修改的新文件', externalRep.rollbackFailed.length === 1
      && fs.readFileSync(externalJob.targetAbs, 'utf8') === 'external-after-commit', JSON.stringify(externalRep));

    const bkInst = path.join(tmp, 'deploy-backup-fail', 'server');
    const bkGui = path.join(bkInst, 'plugins', 'DragonCore', 'Gui');
    U.ensureDir(bkGui);
    fs.writeFileSync(path.join(bkGui, 'first.yml'), 'old-first');
    fs.writeFileSync(path.join(bkGui, 'second.yml'), 'old-second');
    const copyFileSync = fs.copyFileSync;
    let bkRep;
    try {
      fs.copyFileSync = (src, dest) => {
        if (path.basename(String(src)) === 'second.yml') throw new Error('模拟第二文件备份失败');
        return copyFileSync(src, dest);
      };
      bkRep = deployFiles({
        instanceDir: bkInst, backupRoot: path.join(tmp, 'deploy-backup-fail', 'backups'),
        files: [
          { name: '项目/服务端/Gui/first.yml', data: 'new-first' },
          { name: '项目/服务端/Gui/second.yml', data: 'new-second' }
        ]
      });
    } finally {
      fs.copyFileSync = copyFileSync;
    }
    ok('部署 · 备份失败不覆盖任何文件', bkRep.written === 0 && bkRep.files.length === 0
      && bkRep.backups === 1 && bkRep.failed.some((f) => f.phase === 'backup')
      && fs.readFileSync(path.join(bkGui, 'first.yml'), 'utf8') === 'old-first'
      && fs.readFileSync(path.join(bkGui, 'second.yml'), 'utf8') === 'old-second', JSON.stringify(bkRep));

    const dualRoot = path.join(tmp, 'deploy-dual');
    const dualProject = path.join(dualRoot, 'project', 'server');
    const dualShared = path.join(dualRoot, 'shared', 'server');
    const dualProjectGui = path.join(dualProject, 'plugins', 'DragonCore', 'Gui');
    const dualSharedGui = path.join(dualShared, 'plugins', 'DragonCore', 'Gui');
    U.ensureDir(dualProjectGui); U.ensureDir(dualSharedGui);
    fs.writeFileSync(path.join(dualProjectGui, '同名.yml'), 'project-old');
    fs.writeFileSync(path.join(dualSharedGui, '同名.yml'), 'shared-old');
    const dualFiles = [{ name: '项目/服务端/Gui/同名.yml', data: 'new-content' }];
    const dualPlans = [
      createDeployPlan({ target: 'project', instanceDir: dualProject, files: dualFiles, backupRoot: path.join(dualRoot, 'backups') }),
      createDeployPlan({ target: 'shared', instanceDir: dualShared, files: dualFiles, backupRoot: path.join(dualRoot, 'backups') })
    ];
    const [dualProjectRep, dualSharedRep] = deployPlans(dualPlans);
    const dualRep = mergeDeployReports(dualProjectRep, dualSharedRep);
    ok('部署 · 双目标旧全文分别保留', dualProjectRep.fullOlds['同名.yml'] === 'project-old'
      && dualSharedRep.fullOlds['同名.yml'] === 'shared-old'
      && dualRep.fullOldsByTarget.project['同名.yml'] === 'project-old'
      && dualRep.fullOldsByTarget.shared['同名.yml'] === 'shared-old'
      && dualRep.fullOldEntries.filter((f) => f.name === '同名.yml').length === 2,
      JSON.stringify({ project: dualProjectRep.fullOlds, shared: dualSharedRep.fullOlds }));
    ok('部署 · 合并报告保留双目标文件来源', dualRep.files.length === 2
      && dualRep.files.some((f) => f.target === 'project')
      && dualRep.files.some((f) => f.target === 'shared')
      && dualRep.fullOlds['同名.yml'] === 'project-old'
      && fs.readFileSync(path.join(dualProjectGui, '同名.yml'), 'utf8') === 'new-content'
      && fs.readFileSync(path.join(dualSharedGui, '同名.yml'), 'utf8') === 'new-content', JSON.stringify(dualRep.files));

    const [dualProjectRollback, dualSharedRollback] = rollbackDeployPlans(dualPlans);
    ok('部署 · 配置失败后可回滚双目标', dualProjectRollback.aborted && dualSharedRollback.aborted
      && fs.readFileSync(path.join(dualProjectGui, '同名.yml'), 'utf8') === 'project-old'
      && fs.readFileSync(path.join(dualSharedGui, '同名.yml'), 'utf8') === 'shared-old');

    const runtimeMainSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime-main', 'index.js'), 'utf8');
    ok('部署编排 · 服务端运行中不再硬拦截', !runtimeMainSource.includes('服务端运行中，先停止再部署')
      && runtimeMainSource.includes('report.running = running;'), '运行中部署保留备份、原子写入与回滚');
    ok('客户端日志 · 清空后主进程只读取新增内容', runtimeMainSource.includes('clientLogFileOffset = fs.statSync(clientInfo.logPath).size;')
      && runtimeMainSource.includes('const start = Math.max(clientLogFileOffset, size - 200 * 1024);'),
      '文件日志记录清空位置，标准输出日志重置内存缓冲');

    const txRoot = path.join(tmp, 'config-tx', 'server');
    const txDc = path.join(txRoot, 'plugins', 'DragonCore');
    const txGui = path.join(txDc, 'Gui');
    U.ensureDir(txGui);
    fs.writeFileSync(path.join(txDc, 'config.yml'), 'old-config');
    fs.writeFileSync(path.join(txGui, 'a.yml'), 'old-gui');
    fs.writeFileSync(path.join(txRoot, 'server.properties'), 'old-properties');
    const tx = captureConfig(txRoot);
    fs.writeFileSync(path.join(txDc, 'config.yml'), 'new-config');
    fs.unlinkSync(path.join(txGui, 'a.yml'));
    fs.writeFileSync(path.join(txGui, 'new.yml'), 'new-gui');
    fs.writeFileSync(path.join(txDc, 'created.yml'), 'created');
    fs.unlinkSync(path.join(txRoot, 'server.properties'));
    const txRollback = rollbackConfig(tx);
    ok('配置事务 · 失败恢复修改、删除和新增', txRollback.ok
      && fs.readFileSync(path.join(txDc, 'config.yml'), 'utf8') === 'old-config'
      && fs.readFileSync(path.join(txGui, 'a.yml'), 'utf8') === 'old-gui'
      && !fs.existsSync(path.join(txGui, 'new.yml'))
      && !fs.existsSync(path.join(txDc, 'created.yml'))
      && fs.readFileSync(path.join(txRoot, 'server.properties'), 'utf8') === 'old-properties', JSON.stringify(txRollback));

    const txTypeRoot = path.join(tmp, 'config-tx-type', 'server');
    U.ensureDir(path.join(txTypeRoot, 'plugins', 'DragonCore'));
    fs.writeFileSync(path.join(txTypeRoot, 'server.properties'), 'type-old');
    const txType = captureConfig(txTypeRoot);
    fs.unlinkSync(path.join(txTypeRoot, 'server.properties'));
    U.ensureDir(path.join(txTypeRoot, 'server.properties', 'nested'));
    fs.rmSync(path.join(txTypeRoot, 'plugins', 'DragonCore'), { recursive: true });
    fs.writeFileSync(path.join(txTypeRoot, 'plugins', 'DragonCore'), 'replaced-directory');
    const txTypeRollback = rollbackConfig(txType);
    ok('配置事务 · 恢复文件目录互换', txTypeRollback.ok
      && fs.readFileSync(path.join(txTypeRoot, 'server.properties'), 'utf8') === 'type-old'
      && fs.statSync(path.join(txTypeRoot, 'plugins', 'DragonCore')).isDirectory(), JSON.stringify(txTypeRollback));

    /* ---------------- 启动器目录猜测 ---------------- */
    const mc = path.join(tmp, 'client', '.minecraft');
    U.ensureDir(path.join(mc, 'DragonCore'));
    const launcherPath = path.join(tmp, 'client', 'PCL.exe');
    fs.writeFileSync(launcherPath, 'fake');
    ok('启动器 · 推测游戏目录', launchers.guessGameDir(launcherPath) === mc, launchers.guessGameDir(launcherPath));
    ok('启动器 · 推测龙核材质目录', launchers.guessTextureDir(mc) === path.join(mc, 'DragonCore'), launchers.guessTextureDir(mc));
    ok('启动器 · jar 启动命令', launchers.commandFor('HMCL.jar').kind === 'jar');
    if (process.platform === 'win32') {
      ok('启动器 · 拒绝元字符 bat 路径', launchers.commandFor('C:\\x&calc&y\\start.bat').kind === 'unsafe');
      ok('启动器 · 普通 bat 路径放行', launchers.commandFor('C:\\tools\\start.bat').kind === 'bat');
    }

    /* ---------------- 服务端启动文件校验 ---------------- */
    const safeRunner = new ServerRunner({ instanceDir: path.join(tmp, 'instance', 'server') });
    const safeStart = safeRunner._resolveStart({ startFile: 'start.bat' });
    ok('服务端 · 正常启动文件放行', /^cmd\.exe$|^sh$/i.test(safeStart.cmd || ''), JSON.stringify(safeStart));
    ok('服务端 · 拒绝越界启动文件', !!safeRunner._resolveStart({ startFile: '../evil.bat' }).error,
      safeRunner._resolveStart({ startFile: '../evil.bat' }).error);
    const missingRunner = new ServerRunner({ instanceDir: path.join(tmp, 'instance', 'server') });
    const missingStart = await missingRunner.start({ command: path.join(tmp, 'does-not-exist.exe') });
    ok('服务端 · 异步启动失败返回失败', !missingStart.ok && !missingRunner.status.running && !!missingStart.error,
      missingStart.error || '');

    if (process.platform === 'win32') {
      const unsafeDir = path.join(tmp, 'x&y');
      U.ensureDir(unsafeDir);
      const unsafeRunner = new ServerRunner({ instanceDir: unsafeDir });
      ok('服务端 · 拒绝元字符路径', !!unsafeRunner._resolveStart({ startFile: 'start.bat' }).error,
        unsafeRunner._resolveStart({ startFile: 'start.bat' }).error);
    }

    const mc2 = path.join(tmp, 'client2', '.minecraft');
    const ver2 = path.join(mc2, 'versions', '1.12.2-Forge');
    U.ensureDir(path.join(ver2, 'mods'));
    U.ensureDir(path.join(ver2, 'resourcepacks', 'DragonCore'));
    fs.writeFileSync(path.join(ver2, 'options.txt'), 'lang:zh_CN\n');
    fs.writeFileSync(path.join(tmp, 'client2', 'PCL2.exe'), 'fake');
    ok('启动器 · 版本隔离游戏目录', launchers.findClientGameDir(mc2) === ver2, launchers.findClientGameDir(mc2));
    ok('启动器 · 版本隔离材质目录', launchers.guessTextureDir(ver2) === path.join(ver2, 'resourcepacks', 'DragonCore'), launchers.guessTextureDir(ver2));
    ok('启动器 · 从 .minecraft 找版本材质', launchers.guessTextureDir(mc2) === path.join(ver2, 'resourcepacks', 'DragonCore'), launchers.guessTextureDir(mc2));
    ok('启动器 · PCL2 自动定位版本目录', launchers.guessGameDir(path.join(tmp, 'client2', 'PCL2.exe')) === ver2, launchers.guessGameDir(path.join(tmp, 'client2', 'PCL2.exe')));

    /* ---------------- 实例准备 ---------------- */
    const pkgDir = path.join(tmp, 'pkg-server');
    U.ensureDir(path.join(pkgDir, 'plugins/DragonCore/Gui'));
    fs.writeFileSync(path.join(pkgDir, 'start.bat'), '@echo off');
    fs.writeFileSync(path.join(pkgDir, 'server.jar'), 'jar');
    fs.writeFileSync(path.join(pkgDir, 'server.properties'), 'server-port=25565\nmotd=old\n');
    const iprep = instance.prepareInstance(pkgDir, instDir, { packageId: 'p1' });
    ok('实例 · 首次准备', iprep.ok && fs.existsSync(path.join(instDir, 'start.bat')), iprep.error || '');
    instance.ensureServerProperties(instDir, { port: 25777 });
    const props = fs.readFileSync(path.join(instDir, 'server.properties'), 'utf8');
    ok('实例 · 端口写入', props.indexOf('server-port=25777') >= 0 && props.indexOf('server-ip=127.0.0.1') >= 0, props.replace(/\n/g, ' | '));
    ok('实例 · EULA 未同意', instance.eulaAccepted(instDir) === false);
    instance.acceptEula(instDir);
    ok('实例 · EULA 写入', instance.eulaAccepted(instDir) === true);

    fs.writeFileSync(path.join(instDir, 'server.properties'),
      'server-port=25565\nmotd=MyMOTD\nmax-players=20\nenable-command-block=false\nonline-mode=true\n');
    instance.ensureServerProperties(instDir, { port: 25778 });
    const keptProps = fs.readFileSync(path.join(instDir, 'server.properties'), 'utf8');
    ok('实例 · 保留用户 max-players/motd/命令方块',
      keptProps.indexOf('motd=MyMOTD') >= 0 && keptProps.indexOf('max-players=20') >= 0
      && keptProps.indexOf('enable-command-block=false') >= 0, keptProps.replace(/\n/g, ' | '));
    ok('实例 · 强制端口与离线模式',
      keptProps.indexOf('server-port=25778') >= 0 && keptProps.indexOf('online-mode=false') >= 0,
      keptProps.replace(/\n/g, ' | '));

    const pkgDir2 = path.join(tmp, 'pkg-server2');
    U.ensureDir(pkgDir2);
    fs.writeFileSync(path.join(pkgDir2, 'start.bat'), '@echo off\r\necho NEW\r\n');
    fs.writeFileSync(path.join(pkgDir2, 'newfile.txt'), 'new');
    U.ensureDir(path.join(instDir, 'world'));
    fs.writeFileSync(path.join(instDir, 'world', 'keep.txt'), 'keep');
    const up = instance.prepareInstance(pkgDir2, instDir, { packageId: 'p2' });
    ok('实例 · 切换包更新启动文件', up.ok && up.updated && fs.readFileSync(path.join(instDir, 'start.bat'), 'utf8').indexOf('NEW') >= 0, up.error || '');
    ok('实例 · 切换包保留世界', fs.existsSync(path.join(instDir, 'world', 'keep.txt')));

    /* ---------------- 假服务端生命周期 ---------------- */
    const fake = path.join(tmp, 'fake-server.js');
    fs.writeFileSync(fake, [
      "process.stdout.write('fake server booting\\n');",
      "setTimeout(() => process.stdout.write('Done (0.1s)! For help, type help\\n'), 40);",
      "process.stdin.on('data', (d) => { if (String(d).indexOf('stop') >= 0) { process.stdout.write('Stopping server\\n'); setTimeout(() => process.exit(0), 30); } });",
      "setInterval(() => {}, 1000);"
    ].join('\n'));
    let statuses = [];
    const runner = new ServerRunner({
      instanceDir: instDir, projectId: 'p1', logDir: path.join(tmp, 'logs'),
      onStatus: (s) => statuses.push(s)
    });
    const sr = await runner.start({ command: process.execPath, args: [fake], port: 25777 });
    ok('服务端 · 子进程启动', sr.ok && runner.status.running, sr.error || ('pid=' + runner.status.pid));
    let waited = 0;
    while (!runner.status.ready && waited < 2500) {
      await new Promise((r) => setTimeout(r, 50));
      waited += 50;
    }
    ok('服务端 · 就绪关键字', runner.status.ready, 'waited=' + waited + 'ms');
    ok('服务端 · 日志捕获', runner.getLogs(20).some((l) => l.text.indexOf('Done (') >= 0));
    const sent = runner.send('say hello');
    ok('服务端 · 控制台输入', sent === true);
    const st = await runner.stop({ timeout: 5000 });
    ok('服务端 · 优雅停止', st.ok, JSON.stringify(st));
    await new Promise((r) => setTimeout(r, 150));
    ok('服务端 · 进程退出', runner.status.running === false, 'exit=' + runner.status.exitCode);

    /* ---------------- 含空格路径的 Start.bat（cmd 引号回归） ---------------- */
    const spaceInst = path.join(tmp, 'space server dir', 'instance');
    U.ensureDir(spaceInst);
    fs.writeFileSync(path.join(spaceInst, 'Start.bat'),
      '@echo off\r\necho fake booting\r\necho Done (0.1s)! For help, type help\r\n');
    const runner2 = new ServerRunner({
      instanceDir: spaceInst, projectId: 'p-space', logDir: path.join(tmp, 'logs-space')
    });
    const sr2 = await runner2.start({ startFile: 'Start.bat', port: 25779 });
    await new Promise((r) => setTimeout(r, 600));
    const spaceLog = runner2.getLogs(30).map((l) => l.text).join('\n');
    ok('服务端 · 含空格路径的 Start.bat',
      sr2.ok && spaceLog.indexOf('Done (') >= 0 && !/不是内部或外部命令|not recognized/i.test(spaceLog),
      spaceLog.split('\n').filter(Boolean).slice(-1)[0] || sr2.error || '');
    runner2.dispose();

    /* ---------------- 客户端离线直启 · 启动计划 ---------------- */
    const uuid1 = clientLaunch.offlineUuid('Steve');
    const uuid2 = clientLaunch.offlineUuid('Steve');
    ok('客户端 · 离线 UUID 稳定且格式正确', uuid1 === uuid2 && /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(uuid1), uuid1);
    ok('客户端 · 不同玩家 UUID 不同', uuid1 !== clientLaunch.offlineUuid('Alex'));

    const mcDir = path.join(tmp, 'mc dir', '.minecraft');
    const verDir = path.join(mcDir, 'versions', '1.12.2-Forge_Test');
    const libDir = path.join(mcDir, 'libraries', 'org', 'example', 'lib', '1.0');
    const natDir = path.join(mcDir, 'libraries', 'org', 'lwjgl', 'lwjgl-platform', '2.9.4-nightly-20150209');
    U.ensureDir(libDir);
    U.ensureDir(natDir);
    U.ensureDir(path.join(mcDir, 'assets', 'indexes'));
    U.ensureDir(verDir);
    fs.writeFileSync(path.join(mcDir, 'assets', 'indexes', '1.12.json'), '{}');
    fs.writeFileSync(path.join(libDir, 'lib-1.0.jar'), 'jar');
    fs.writeFileSync(path.join(natDir, 'lwjgl-platform-2.9.4-nightly-20150209-natives-windows.jar'),
      makeZip([{ name: 'lwjgl.dll', data: 'fake-dll' }]));
    fs.writeFileSync(path.join(verDir, '1.12.2-Forge_Test.jar'), 'client-jar');
    fs.writeFileSync(path.join(verDir, '1.12.2-Forge_Test.json'), JSON.stringify({
      id: '1.12.2-Forge_Test',
      mainClass: 'net.minecraft.launchwrapper.Launch',
      assets: '1.12',
      type: 'release',
      javaVersion: { majorVersion: 8 },
      minecraftArguments: '--username ${auth_player_name} --version ${version_name} --gameDir ${game_directory} '
        + '--assetsDir ${assets_root} --assetIndex ${assets_index_name} --uuid ${auth_uuid} '
        + '--accessToken ${auth_access_token} --userType ${user_type} '
        + '--tweakClass net.minecraftforge.fml.common.launcher.FMLTweaker',
      libraries: [
        {
          name: 'org.example:lib:1.0',
          downloads: { artifact: { path: 'org/example/lib/1.0/lib-1.0.jar' } }
        },
        {
          name: 'org.lwjgl.lwjgl:lwjgl-platform:2.9.4-nightly-20150209',
          natives: { windows: 'natives-windows' },
          downloads: {
            classifiers: {
              'natives-windows': {
                path: 'org/lwjgl/lwjgl-platform/2.9.4-nightly-20150209/lwjgl-platform-2.9.4-nightly-20150209-natives-windows.jar'
              }
            }
          }
        },
        {
          name: 'osx.only:lib:1.0',
          rules: [{ action: 'allow', os: { name: 'osx' } }],
          downloads: { artifact: { path: 'osx/only/lib/1.0/lib-1.0.jar' } }
        }
      ]
    }, null, 2));

    ok('客户端 · 从 .minecraft 找 Forge 版本', (() => {
      const v = clientLaunch.findVersion(mcDir);
      return v.ok && /Forge/i.test(path.basename(v.dir));
    })());
    const plan = clientLaunch.buildPlan({
      gameDir: verDir,
      playerName: 'Alex',
      memoryMb: 2048,
      javaPath: process.execPath,
      rootDir: path.join(tmp, 'runtime-root'),
      serverPort: 25779,
      autoJoin: true
    });
    ok('客户端 · 生成启动计划', plan.ok, plan.ok ? plan.versionId : plan.error);
    if (plan.ok) {
      const hasArg = (a, b) => plan.args.indexOf(a) >= 0 && (!b || plan.args[plan.args.indexOf(a) + 1] === b);
      ok('客户端 · 离线玩家名', hasArg('--username', 'Alex'), '--username ' + plan.args[plan.args.indexOf('--username') + 1]);
      ok('客户端 · 离线 UUID 写入参数', hasArg('--uuid', plan.uuid), plan.uuid);
      ok('客户端 · 离线 token/用户类型', hasArg('--accessToken', '0') && hasArg('--userType', 'legacy'));
      ok('客户端 · 主类', plan.args.indexOf('net.minecraft.launchwrapper.Launch') >= 0);
      const cp = plan.args[plan.args.indexOf('-cp') + 1] || '';
      ok('客户端 · classpath 含库与版本 jar',
        cp.indexOf('lib-1.0.jar') >= 0 && cp.indexOf('1.12.2-Forge_Test.jar') >= 0,
        cp.split(path.delimiter).map((p) => path.basename(p)).join(' ; '));
      ok('客户端 · 排除 osx 专用库', cp.indexOf('osx') < 0);
      ok('客户端 · natives 已解压', fs.existsSync(path.join(plan.nativesDir, 'lwjgl.dll')));
      ok('客户端 · 自动进服参数', plan.autoJoin && plan.args.indexOf('-Ddc.autoconnect=127.0.0.1:25779') >= 0,
        plan.args.find((a) => a.indexOf('dc.autoconnect') >= 0) || '无');
      ok('客户端 · 游戏目录为版本隔离目录', hasArg('--gameDir', verDir), verDir);
    }
    ok('客户端 · 自动进服模组已构建',
      fs.existsSync(path.join(__dirname, '..', 'src', 'runtime-main', 'assets', 'dc-autojoin.jar')));

    const javaDir = path.join(tmp, 'java-console');
    fs.mkdirSync(javaDir, { recursive: true });
    const javaExe = path.join(javaDir, 'java.exe');
    const javawExe = path.join(javaDir, 'javaw.exe');
    fs.writeFileSync(javaExe, 'java');
    fs.writeFileSync(javawExe, 'javaw');
    ok('客户端 · 隐藏控制台优先使用 javaw', clientLaunch.launchCommand(javaExe, false, 'win32') === javawExe,
      clientLaunch.launchCommand(javaExe, false, 'win32'));
    ok('客户端 · 显示控制台优先使用 java', clientLaunch.launchCommand(javawExe, true, 'win32') === javaExe,
      clientLaunch.launchCommand(javawExe, true, 'win32'));
    ok('客户端 · 非 Windows 不替换 Java 命令', clientLaunch.launchCommand(javaExe, false, 'linux') === javaExe);
    ok('客户端 · javaw 隐藏模式使用文件日志', clientLaunch.logSource(javawExe, false, 'win32') === 'file');
    ok('客户端 · 显示控制台使用文件日志', clientLaunch.logSource(javaExe, true, 'win32') === 'file');
    ok('客户端 · 无 javaw 时保留标准输出日志', clientLaunch.logSource(javaExe, false, 'win32') === 'stdio');
    ok('客户端 · 非 Windows 使用标准输出日志', clientLaunch.logSource(javawExe, false, 'linux') === 'stdio');
    ok('客户端 · Windows 参数引用保留空格', clientLaunch.quoteWindowsArg('C:\\Program Files\\Java\\java.exe') === '"C:\\Program Files\\Java\\java.exe"',
      clientLaunch.quoteWindowsArg('C:\\Program Files\\Java\\java.exe'));
    ok('客户端 · Windows 参数引用转义双引号', clientLaunch.quoteWindowsArg('a"b') === '"a\\"b"',
      clientLaunch.quoteWindowsArg('a"b'));
    ok('客户端 · Windows 参数引用处理尾部反斜杠', clientLaunch.quoteWindowsArg('C:\\dir with space\\') === '"C:\\dir with space\\\\"',
      clientLaunch.quoteWindowsArg('C:\\dir with space\\'));
    ok('客户端 · 控制台参数列表逐项引用', clientLaunch.consoleArguments(['-cp', 'C:\\My Lib', 'Main']) === '-cp "C:\\My Lib" Main',
      clientLaunch.consoleArguments(['-cp', 'C:\\My Lib', 'Main']));

    const captureLaunch = clientLaunch.launch({
      ok: true,
      cmd: process.execPath,
      args: ['-e', "process.stdout.write('DC_CLIENT_OUT\\n');process.stderr.write('DC_CLIENT_ERR\\n');"],
      gameDir: verDir,
      logPath: ''
    });
    let captureOut = '', captureErr = '';
    if (captureLaunch.ok && captureLaunch.child) {
      const captureChild = captureLaunch.child;
      captureChild.stdout.on('data', (chunk) => { captureOut += chunk.toString('utf8'); });
      captureChild.stderr.on('data', (chunk) => { captureErr += chunk.toString('utf8'); });
      await new Promise((resolve) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        captureChild.once('close', finish);
        setTimeout(finish, 5000);
      });
    }
    ok('客户端 · 标准输出与错误输出接入编辑器管道',
      captureLaunch.ok && captureOut.includes('DC_CLIENT_OUT') && captureErr.includes('DC_CLIENT_ERR'),
      JSON.stringify({ out: captureOut.trim(), err: captureErr.trim() }));

    const optFile = path.join(verDir, 'options.txt');
    fs.writeFileSync(optFile, 'fov:0.5\nlang:en_US\n', 'utf8');
    const langRep = clientLaunch.ensureClientLanguage(verDir, 'zh_CN');
    const optText = fs.readFileSync(optFile, 'utf8');
    ok('客户端 · 语言设为中文', langRep.ok && /^lang:zh_CN$/m.test(optText), optText.replace(/\n/g, ' | '));
    ok('客户端 · 语言设置保留其他选项', /^fov:0\.5$/m.test(optText));
    fs.unlinkSync(optFile);
    clientLaunch.ensureClientLanguage(verDir, 'zh_CN');
    ok('客户端 · 没有 options.txt 时创建语言', /^lang:zh_CN$/m.test(fs.readFileSync(optFile, 'utf8')));

    /* ---------------- PlaceholderAPI 变量源检测 ---------------- */
    const pvars = papi.extractVariables(
      "取变量('vault_eco_balance') %playerpoints_points% 方法.取变量(\"player_name\")"
    );
    ok('PAPI · 提取变量', pvars.indexOf('vault_eco_balance') >= 0
      && pvars.indexOf('playerpoints_points') >= 0 && pvars.indexOf('player_name') >= 0, pvars.join(','));
    const pneed = papi.neededExpansions(pvars);
    ok('PAPI · 变量映射变量源', pneed.needed.indexOf('vault') >= 0
      && pneed.needed.indexOf('playerpoints') >= 0 && pneed.needed.indexOf('player') >= 0, pneed.needed.join(','));

    const pserver = path.join(tmp, 'papi-server');
    const pexp = path.join(pserver, 'plugins', 'PlaceholderAPI', 'expansions');
    U.ensureDir(pexp);
    fs.writeFileSync(path.join(pserver, 'plugins', '[变量]PlaceholderAPI-2.11.2.jar'), 'jar');
    fs.writeFileSync(path.join(pserver, 'plugins', '[经济]Vault.jar'), 'jar');
    fs.writeFileSync(path.join(pexp, 'Expansion-Vault.jar'), 'jar');
    fs.writeFileSync(path.join(pexp, 'PAPI-Expansion-Player.jar'), 'jar');
    const pst = papi.status(pserver, pvars);
    ok('PAPI · 检测 PlaceholderAPI', pst.papiInstalled === true);
    ok('PAPI · 已装/缺失判断',
      pst.expansions.find((x) => x.id === 'vault').installed
      && pst.expansions.find((x) => x.id === 'player').installed
      && pst.expansions.find((x) => x.id === 'playerpoints').installed === false
      && pst.missing.length === 1 && pst.missing[0] === 'playerpoints',
      JSON.stringify(pst.missing));
    ok('PAPI · 底层插件检测',
      pst.expansions.find((x) => x.id === 'vault').requiresInstalled === true
      && pst.expansions.find((x) => x.id === 'playerpoints').requiresInstalled === false);
    const pbad = await papi.install(pserver, 'not-a-real-expansion');
    ok('PAPI · 拒绝未知变量源', pbad.ok === false);

    /* ---------------- 差异化同步（sync.js） ---------------- */
    const sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-sync-'));
    try {
      const gui = path.join(sdir, 'Gui');
      // 首次写入：2 个新文件（故意用中文内容，验证多字节不被误判）
      let r = applyGuiSync(gui, [{ name: 'a.yml', data: '背包界面：第一版' }, { name: 'b.yml', data: '商店' }]);
      ok('同步 · 首次全写', r.written === 2 && r.skipped === 0 && r.removed === 0 && Array.isArray(r.failed) && r.failed.length === 0, JSON.stringify(r));
      ok('同步 · 内容落盘', fs.readFileSync(path.join(gui, 'a.yml'), 'utf8') === '背包界面：第一版');
      // 相同内容再同步：全跳过（中文 utf8 字节级相等）
      r = applyGuiSync(gui, [{ name: 'a.yml', data: '背包界面：第一版' }, { name: 'b.yml', data: '商店' }]);
      ok('同步 · 未变全跳过', r.written === 0 && r.skipped === 2 && r.removed === 0, JSON.stringify(r));
      // 改一个 + 删一个（old.yml 清单外）
      fs.writeFileSync(path.join(gui, 'old.yml'), 'old');
      r = applyGuiSync(gui, [{ name: 'a.yml', data: '背包界面：第一版' }, { name: 'b.yml', data: 'v3' }]);
      ok('同步 · 变更写入+清单外删除', r.written === 1 && r.skipped === 1 && r.removed === 1, JSON.stringify(r));
      ok('同步 · 清单外文件已删', !fs.existsSync(path.join(gui, 'old.yml')));
      ok('同步 · 变更内容正确', fs.readFileSync(path.join(gui, 'b.yml'), 'utf8') === 'v3');
      // 空清单不动文件（防误清）
      r = applyGuiSync(gui, []);
      ok('同步 · 空清单不清空', r.removed === 0 && fs.existsSync(path.join(gui, 'a.yml')), JSON.stringify(r));
      // 显式 clear：连 kept 文件一起删光
      r = applyGuiSync(gui, [], { clear: true });
      ok('同步 · 显式清空删光', r.removed === 2 && fs.readdirSync(gui).length === 0, JSON.stringify(r));
      // 非 yml 名 / 空内容被忽略
      r = applyGuiSync(gui, [{ name: 'x.exe', data: 'bin' }, { name: 'empty.yml', data: '' }, { name: 'c.yml', data: 'ok' }]);
      ok('同步 · 忽略非 yml 与空内容', r.kept === 1 && fs.existsSync(path.join(gui, 'c.yml')), JSON.stringify(r));
      fs.writeFileSync(path.join(gui, 'locked.yml'), 'old');
      const unlinkSync = fs.unlinkSync;
      try {
        fs.unlinkSync = (target) => {
          if (path.basename(target) === 'locked.yml') throw new Error('模拟文件占用');
          return unlinkSync(target);
        };
        r = applyGuiSync(gui, [{ name: 'c.yml', data: 'ok' }]);
      } finally {
        fs.unlinkSync = unlinkSync;
      }
      ok('同步 · 删除失败进入报告', r.failed.length === 1 && r.failed[0].name === 'locked.yml'
        && /模拟文件占用/.test(r.failed[0].error) && fs.existsSync(path.join(gui, 'locked.yml')), JSON.stringify(r));
      fs.unlinkSync(path.join(gui, 'locked.yml'));
      // 簇12 文件历史：fullOld 回传旧全文（不受差异预览 4KB 截断影响）
      const longOld = Array(400).fill('留档行内容测试').join('\n');
      fs.writeFileSync(path.join(gui, 'long.yml'), longOld);
      r = applyGuiSync(gui, [{ name: 'long.yml', data: '新内容' }], { fullOld: true });
      ok('同步 · fullOld 旧全文不被截断', r.fullOlds && r.fullOlds['long.yml'] === longOld,
        r.fullOlds ? String((r.fullOlds['long.yml'] || '').length) : 'null');
      const rNoFull = applyGuiSync(gui, [{ name: 'long.yml', data: '再改' }]);
      ok('同步 · 默认不回传 fullOlds', rNoFull.fullOlds === null);
      // fileChanged / copyFileIfChanged
      const srcA = path.join(sdir, 'srcA.yml');
      fs.writeFileSync(srcA, 'same');
      const dstA = path.join(sdir, 'dstA.yml');
      fs.writeFileSync(dstA, 'same');
      ok('同步 · fileChanged 相同=false', fileChanged(dstA, Buffer.from('same')) === false);
      ok('同步 · fileChanged 不同=true', fileChanged(dstA, Buffer.from('other')) === true);
      ok('同步 · fileChanged 目标不存在=true', fileChanged(path.join(sdir, 'nope.yml'), 'x') === true);
      ok('同步 · 镜像跳过', copyFileIfChanged(srcA, dstA) === false);
      fs.writeFileSync(srcA, 'changed');
      ok('同步 · 镜像变更写入', copyFileIfChanged(srcA, dstA) === true
        && fs.readFileSync(dstA, 'utf8') === 'changed');
      const bridgeText = 'match: "GuiInventory"\nthrough: false\n';
      const bridgeBytes = new TextEncoder().encode(bridgeText);
      r = applyGuiSync(gui, [
        { name: '桥接.yml', data: Object.assign({}, bridgeBytes) },
        { name: '数组.yml', data: Array.from(bridgeBytes) },
        { name: '序列化.yml', data: { type: 'Buffer', data: Array.from(bridgeBytes) } }
      ]);
      ok('同步 · Gui 接受三种 IPC 字节形态', r.written === 3 && r.failed.length === 0
        && fs.readFileSync(path.join(gui, '桥接.yml'), 'utf8') === bridgeText
        && fs.readFileSync(path.join(gui, '数组.yml'), 'utf8') === bridgeText
        && fs.readFileSync(path.join(gui, '序列化.yml'), 'utf8') === bridgeText, JSON.stringify(r));
      fs.writeFileSync(path.join(gui, '保留.yml'), 'old-valid');
      r = applyGuiSync(gui, [
        { name: '保留.yml', data: { invalid: true } },
        { name: '空洞.yml', data: { 0: 116, 2: 105 } },
        { name: '越界.yml', data: [256] }
      ]);
      ok('同步 · 非法字节显式失败且不覆盖旧文件', r.failed.length === 3
        && fs.readFileSync(path.join(gui, '保留.yml'), 'utf8') === 'old-valid'
        && !fs.existsSync(path.join(gui, '空洞.yml')) && !fs.existsSync(path.join(gui, '越界.yml')), JSON.stringify(r));
      ok('字节解码 · Uint8Array 视图按 byteOffset 截取',
        U.dataToBuffer(new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4)).equals(Buffer.from([1, 2, 3])));
    } finally {
      try { U.rimraf(sdir); } catch (e) { /* ignore */ }
    }

    /* ---------------- 材质实时同步（sync.js applyTextureSync） ---------------- */
    const tdir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-texsync-'));
    try {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03]);
      let tr = applyTextureSync(tdir, [
        { rel: 'bag/图标.png', data: png },
        { rel: '字体\\汉仪中黑.ttf', data: Buffer.from('font') },
        { rel: '../evil.png', data: png },
        { rel: '', data: png },
        { rel: '空.png', data: '' }
      ]);
      ok('材质同步 · 首次写入含子目录与反斜杠归一', tr.written === 2 && tr.kept === 2
        && fs.readFileSync(path.join(tdir, 'bag', '图标.png')).equals(png)
        && fs.existsSync(path.join(tdir, '字体', '汉仪中黑.ttf')) && Array.isArray(tr.failed) && tr.failed.length === 0, JSON.stringify(tr));
      ok('材质同步 · 越界拒绝不落盘', !fs.existsSync(path.join(tdir, 'evil.png')) && !fs.existsSync(path.join(path.dirname(tdir), 'evil.png')));
      ok('材质同步 · 空内容/空 rel 忽略', tr.written === 2, JSON.stringify(tr));
      // 相同字节再同步：跳过（二进制字节级比较）
      tr = applyTextureSync(tdir, [{ rel: 'bag/图标.png', data: png }]);
      ok('材质同步 · 未变全跳过', tr.written === 0 && tr.skipped === 1, JSON.stringify(tr));
      // 变更写入
      tr = applyTextureSync(tdir, [{ rel: 'bag/图标.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x09]) }]);
      ok('材质同步 · 变更写入', tr.written === 1 && fs.readFileSync(path.join(tdir, 'bag', '图标.png'))[4] === 0x09);
      fs.writeFileSync(path.join(tdir, 'blocked'), 'not-a-directory');
      tr = applyTextureSync(tdir, [{ rel: 'blocked/图标.png', data: png }]);
      ok('材质同步 · 写入失败进入报告', tr.failed.length === 1 && tr.failed[0].rel === 'blocked/图标.png'
        && !!tr.failed[0].error && fs.readFileSync(path.join(tdir, 'blocked'), 'utf8') === 'not-a-directory', JSON.stringify(tr));
      fs.unlinkSync(path.join(tdir, 'blocked'));
      // 单文件超 20MB 进 tooLarge 不落盘
      const big = Buffer.alloc(20 * 1024 * 1024 + 1, 7);
      tr = applyTextureSync(tdir, [{ rel: '大图.png', data: big }]);
      ok('材质同步 · 超大单文件跳过', tr.tooLarge.length === 1 && tr.tooLarge[0].rel === '大图.png' && !fs.existsSync(path.join(tdir, '大图.png')), JSON.stringify(tr));
      // 不清理清单外文件（防误删手写内容）；clear=true 才清
      fs.writeFileSync(path.join(tdir, '手写.png'), 'keep-me');
      tr = applyTextureSync(tdir, [{ rel: 'bag/图标.png', data: png }]);
      ok('材质同步 · 清单外不清理', fs.existsSync(path.join(tdir, '手写.png')) && tr.removed === 0, JSON.stringify(tr));
      tr = applyTextureSync(tdir, [{ rel: 'bag/图标.png', data: png }], { clear: true });
      ok('材质同步 · 清空保留清单内文件', tr.removed >= 2 && fs.existsSync(path.join(tdir, 'bag', '图标.png'))
        && !fs.existsSync(path.join(tdir, '手写.png')) && !fs.existsSync(path.join(tdir, '字体')), JSON.stringify(tr));
      tr = applyTextureSync(tdir, [], { clear: true });
      ok('材质同步 · 显式清空', tr.removed >= 1 && fs.readdirSync(tdir).length === 0, JSON.stringify(tr));
      tr = applyTextureSync(tdir, [
        { rel: '桥接.png', data: Object.assign({}, png) },
        { rel: '坏.png', data: { invalid: true } }
      ]);
      ok('材质同步 · 数字键对象按二进制落盘且非法数据报错', tr.written === 1 && tr.failed.length === 1
        && fs.readFileSync(path.join(tdir, '桥接.png')).equals(png)
        && !fs.existsSync(path.join(tdir, '坏.png')), JSON.stringify(tr));
    } finally {
      try { U.rimraf(tdir); } catch (e) { /* ignore */ }
    }

    /* ---------------- SlotConfig 增量合并（lib/slotsMerge.js 纯函数） ---------------- */
    {
      const server = {
        '手写规则': { limit: ['permission|vip'], attribute: false, skin: false },
        'same槽': { limit: ['lore|钻石'], attribute: true, skin: false },
        '冲突槽': { limit: ['lore|旧'], attribute: false, skin: false }
      };
      const proj = [
        { identifier: '新槽', limit: ['lorecontains|经验'], attribute: false, skin: false },
        { identifier: 'same槽', limit: ['lore|钻石'], attribute: true, skin: false },
        { identifier: '冲突槽', limit: ['lore|新'], attribute: false, skin: false }
      ];
      const d = slotsMerge.diffSlots(server, proj);
      ok('SlotConfig合并 · diff 四类', d.added.join(',') === '新槽' && d.same.join(',') === 'same槽'
        && d.conflict.join(',') === '冲突槽' && d.serverOnly.join(',') === '手写规则',
        JSON.stringify({ a: d.added, s: d.same, c: d.conflict, so: d.serverOnly }));
      const m1 = slotsMerge.mergeSlots(server, proj, ['新槽', '冲突槽']);
      ok('SlotConfig合并 · 勾选覆盖', m1['冲突槽'].limit[0] === 'lore|新' && m1['新槽'].limit[0] === 'lorecontains|经验'
        && m1['新槽'].attribute === false, JSON.stringify(m1['冲突槽']));
      ok('SlotConfig合并 · 服务端独有保留', m1['手写规则'].limit[0] === 'permission|vip');
      ok('SlotConfig合并 · 一致条目不动', m1['same槽'].limit[0] === 'lore|钻石' && m1['same槽'].attribute === true);
      const m2 = slotsMerge.mergeSlots(server, proj, []);
      ok('SlotConfig合并 · 未勾选保留服务端版', m2['冲突槽'].limit[0] === 'lore|旧' && !('新槽' in m2), JSON.stringify(m2));
      const d2 = slotsMerge.diffSlots({}, [{ identifier: 'A', limit: [] }]);
      ok('SlotConfig合并 · 空服务端全部新增', d2.added.length === 1 && d2.serverOnly.length === 0 && d2.conflict.length === 0);
      ok('SlotConfig合并 · 缺字段容错', slotsMerge.toMap([{ identifier: 'x' }]).x.limit.length === 0
        && !slotsMerge.toMap({ y: null }).y && slotsMerge.toMap(null)['无'] === undefined);
    }

    /* ---------------- 客户端 MC 版本推测（簇11） ---------------- */
    {
      const cv = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-cver-'));
      try {
        fs.mkdirSync(path.join(cv, 'versions', '1.20.1-forge-47.2.0'), { recursive: true });
        fs.mkdirSync(path.join(cv, 'versions', '1.12.2-forge-14.23.5.2864'), { recursive: true });
        ok('版本推测 · versions 目录名取版本', clientMcVersion(cv) === '1.20.1', clientMcVersion(cv));
        fs.rmSync(path.join(cv, 'versions'), { recursive: true, force: true });
        fs.mkdirSync(path.join(cv, '.minecraft', 'versions', '1.16.5'), { recursive: true });
        ok('版本推测 · .minecraft/versions', clientMcVersion(cv) === '1.16.5', clientMcVersion(cv));
        fs.rmSync(path.join(cv, '.minecraft'), { recursive: true, force: true });
        fs.mkdirSync(path.join(cv, 'mods'), { recursive: true });
        ok('版本推测 · 推不出返回空串', clientMcVersion(cv) === '');
      } finally {
        try { U.rimraf(cv); } catch (e) { /* ignore */ }
      }
    }
  } finally {
    try { U.rimraf(tmp); } catch (e) { /* ignore */ }
  }

  /* 材质包一键对齐：resolveFiles（精确 / 后缀匹配 / 白名单 / 尺寸上限） */
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-packlib-'));
    fs.mkdirSync(path.join(tmp, 'bag'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'prefix', 'bag'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'bag', '同名目录'), { recursive: true });
    const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    fs.writeFileSync(path.join(tmp, 'bag', '背景.png'), png1);
    fs.writeFileSync(path.join(tmp, 'prefix', 'bag', '深层.png'), png1);
    fs.writeFileSync(path.join(tmp, 'bag', '同名目录', '内.png'), png1);
    const r = packAssets.resolveFiles(fs, tmp, ['bag/背景.png', 'prefix/bag/深层.png', 'bag/同名目录', 'bag/没有.png', 'bag/x.txt']);
    ok('材质包 · 精确命中且解析 PNG 尺寸', r.ok && r.files.some((f) => f.path === 'bag/背景.png' && f.w === 1 && f.h === 1), JSON.stringify(r.files.map((f) => f.path)));
    ok('材质包 · 后缀匹配命中深层', r.files.some((f) => f.path === 'prefix/bag/深层.png'), '深层');
    ok('材质包 · 同名目录不当文件匹配', !r.files.some((f) => f.path === 'bag/同名目录'), '未命中');
    ok('材质包 · 真缺失进 missing', r.missing.indexOf('bag/没有.png') >= 0, r.missing.join('|'));
    ok('材质包 · 非白名单类型拒绝', r.missing.some((m) => m.indexOf('不支持的类型') >= 0 && m.indexOf('bag/x.txt') >= 0), r.missing.join('|'));
    const rBad = packAssets.resolveFiles(fs, path.join(tmp, '不存在'), ['a.png']);
    ok('材质包 · 目录不存在报错', !rBad.ok && rBad.error === '目录不存在', rBad.error || '');
    const rBig = packAssets.resolveFiles(fs, tmp, new Array(501).fill('a.png'));
    ok('材质包 · 超量拒绝', !rBig.ok && rBig.error.indexOf('500') >= 0, rBig.error || '');
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log('RUNTIME ' + pass + '/' + (pass + fail));
  if (fail) process.exit(1);
}

run().catch((e) => {
  console.error('RUNTIME TEST ERROR: ' + (e && e.stack || e));
  process.exit(1);
});
