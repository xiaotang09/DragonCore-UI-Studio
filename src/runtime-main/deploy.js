/* ===========================================================
   runtime-main/deploy.js — 项目文件部署到服务端/客户端（不依赖 Electron）
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { ensureDir, exists, writeFileAtomic, stamp, dataToBuffer } = require('./util');

const MAX_FULL_OLD_FILES = 20;
const MAX_FULL_OLD_CHARS = 512 * 1024;

function toBuffer(data) {
  try { return dataToBuffer(data); }
  catch (e) { return Buffer.alloc(0); }
}

/* 部署清单使用严格数据转换；toBuffer 的旧有容错语义保持不变。 */
function deployData(data) {
  return dataToBuffer(data, '部署数据');
}

function safeRel(rel) {
  const n = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (n.split('/').some((s) => s === '..')) return '';
  return n.split('/').filter((s) => s && s !== '.').join('/');
}

/* 把导出文件名映射到测试环境路径 */
function mapTarget(name) {
  const n = String(name || '').replace(/\\/g, '/');
  const gui = n.indexOf('/服务端/Gui/');
  if (gui >= 0) {
    const file = path.posix.basename(n.slice(gui + '/服务端/Gui/'.length));
    if (file && /\.ya?ml$/i.test(file)) return { kind: 'server', rel: 'plugins/DragonCore/Gui/' + file };
  }
  if (/\/服务端\/SlotConfig\.yml$/i.test(n) || /^服务端\/SlotConfig\.yml$/i.test(n)) {
    return { kind: 'server', rel: 'plugins/DragonCore/SlotConfig.yml' };
  }
  const cli = n.indexOf('/客户端/DragonCore/');
  if (cli >= 0) {
    const rel = safeRel(n.slice(cli + '/客户端/DragonCore/'.length));
    if (rel) return { kind: 'client', rel };
  }
  if (/^客户端\/DragonCore\//i.test(n)) {
    const rel = safeRel(n.slice('客户端/DragonCore/'.length));
    if (rel) return { kind: 'client', rel };
  }
  return null;
}

function errorText(e) {
  return e && e.message ? e.message : String(e);
}

function inside(base, target) {
  const b = path.resolve(base);
  const t = path.resolve(target);
  return t === b || t.startsWith(b + path.sep);
}

/* 找到最近的已存在目录，并确认它不是文件、当前进程可写。不会创建目录。 */
function writableAncestor(dir, label) {
  let cur = path.resolve(dir);
  while (!exists(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) throw new Error(label + '不存在：' + dir);
    cur = parent;
  }
  const st = fs.statSync(cur);
  if (!st.isDirectory()) throw new Error(label + '被文件占用：' + cur);
  fs.accessSync(cur, fs.constants.W_OK);
  return cur;
}

function backupScope(target) {
  const s = String(target || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return s && s !== '.' && s !== '..' ? s : 'target';
}

function addFailure(plan, name, error, extra) {
  const item = Object.assign({ name, error: errorText(error) }, extra || {});
  if (plan.target) item.target = plan.target;
  plan.failed.push(item);
}

/* 只读构建部署清单：映射路径、转换数据、检查目录/目标状态并截取旧全文。
   该阶段不创建备份目录，也不写目标文件；可先把多个目标全部预检后再组合执行。 */
function createDeployPlan(opts) {
  opts = opts || {};
  const instanceDir = opts.instanceDir;
  const textureDir = opts.textureDir;
  const backupRoot = opts.backupRoot || (instanceDir ? path.join(instanceDir, 'backups') : '');
  const plan = {
    target: typeof opts.target === 'string' ? opts.target : '',
    backupDir: backupRoot ? path.join(backupRoot, stamp()) : '',
    jobs: [], failed: [], skipped: 0, fullOlds: {}, fullOldEntries: []
  };
  const list = opts.files === undefined || opts.files === null ? [] : opts.files;
  if (!Array.isArray(list)) {
    addFailure(plan, 'files', '部署文件清单必须是数组');
    return plan;
  }

  list.forEach((f) => {
    const t = mapTarget(f && f.name);
    if (!t) return;
    const root = t.kind === 'server' ? instanceDir : textureDir;
    if (!root) {
      addFailure(plan, f.name, t.kind === 'server' ? '没有服务端实例目录' : '没有绑定客户端龙核材质目录', { kind: t.kind, rel: t.rel });
      return;
    }

    let data;
    try { data = deployData(f.data); }
    catch (e) {
      addFailure(plan, f.name, e, { kind: t.kind, rel: t.rel });
      return;
    }

    let rootAbs, targetAbs, backupPath = '';
    try {
      rootAbs = path.resolve(String(root));
      targetAbs = path.resolve(rootAbs, ...t.rel.split('/'));
      if (targetAbs !== rootAbs && !targetAbs.startsWith(rootAbs + path.sep)) throw new Error('路径越界');
      if (plan.backupDir) {
        backupPath = path.join(plan.backupDir, backupScope(plan.target), t.kind, ...t.rel.split('/'));
        if (!inside(plan.backupDir, backupPath)) throw new Error('备份路径越界');
      }
    } catch (e) {
      addFailure(plan, f.name, e, { kind: t.kind, rel: t.rel });
      return;
    }

    try {
      writableAncestor(rootAbs, '部署根目录');
      writableAncestor(path.dirname(targetAbs), '目标目录');

      let existed = false;
      let oldData = null;
      try {
        const st = fs.statSync(targetAbs);
        if (!st.isFile()) throw new Error('部署目标不是普通文件：' + targetAbs);
        oldData = fs.readFileSync(targetAbs);
        existed = true;
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }

      if (existed && oldData.equals(data)) {
        plan.skipped++;
        return;
      }

      const job = {
        srcName: f.name, kind: t.kind, rel: t.rel, root: rootAbs,
        targetAbs, backupPath, data, existed, oldData, attempted: false, rolledBack: false
      };
      plan.jobs.push(job);

      // 被覆盖的 Gui 文件留旧全文（≤20 份、单份 ≤512KB），渲染层存进文件历史。
      if (existed && t.kind === 'server' && /^plugins\/DragonCore\/Gui\//.test(t.rel)
        && Object.keys(plan.fullOlds).length < MAX_FULL_OLD_FILES) {
        const base = path.basename(t.rel);
        const text = oldData.toString('utf8');
        const full = text.length > MAX_FULL_OLD_CHARS ? text.slice(0, MAX_FULL_OLD_CHARS) : text;
        plan.fullOlds[base] = full;
        plan.fullOldEntries.push({ kind: t.kind, rel: t.rel, name: base, text: full });
      }
    } catch (e) {
      addFailure(plan, f.name, e, { kind: t.kind, rel: t.rel });
    }
  });

  if (plan.backupDir && plan.jobs.some((j) => j.existed)) {
    try { writableAncestor(plan.backupDir, '备份目录'); }
    catch (e) { addFailure(plan, plan.backupDir, e, { phase: 'preflight' }); }
  }
  return plan;
}

function reportFor(plan) {
  const report = {
    written: 0, skipped: plan.skipped, failed: plan.failed.slice(),
    backups: 0, bytes: 0, backupDir: plan.backupDir, files: [],
    fullOlds: Object.assign({}, plan.fullOlds),
    fullOldEntries: plan.fullOldEntries.map((e) => Object.assign({}, e)),
    rolledBack: 0, rollbackFailed: [], aborted: false
  };
  if (plan.target) report.target = plan.target;
  return report;
}

function fileEntry(plan, job) {
  const item = {
    kind: job.kind, rel: job.rel, size: job.data.length,
    changed: job.existed ? 'updated' : 'new'
  };
  if (plan.target) item.target = plan.target;
  return item;
}

function restoreJob(job) {
  if (job.existed) {
    let current = null;
    try { current = fs.readFileSync(job.targetAbs); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (current && current.equals(job.oldData)) return;
    if (current && !current.equals(job.data)) throw new Error('部署后文件被外部修改，未自动回滚：' + job.targetAbs);

    let lastError = null;
    if (job.backupPath && exists(job.backupPath)) {
      try {
        ensureDir(path.dirname(job.targetAbs));
        fs.copyFileSync(job.backupPath, job.targetAbs);
        if (fs.readFileSync(job.targetAbs).equals(job.oldData)) return;
      } catch (e) { lastError = e; }
    }
    try {
      writeFileAtomic(job.targetAbs, job.oldData);
      return;
    } catch (e) { lastError = e; }
    try {
      ensureDir(path.dirname(job.targetAbs));
      fs.writeFileSync(job.targetAbs, job.oldData);
      return;
    } catch (e) { lastError = e; }
    throw lastError || new Error('无法恢复旧文件');
  }

  try {
    const current = fs.readFileSync(job.targetAbs);
    if (!current.equals(job.data)) throw new Error('部署后新文件被外部修改，未自动删除：' + job.targetAbs);
    fs.unlinkSync(job.targetAbs);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
}

/* 组合执行一个或多个已预检计划。所有备份先于所有目标写入；任一写入失败时，
   反向回滚本批次已尝试写入的全部目标（包括另一部署目标）。 */
function deployPlans(plans) {
  const list = (plans || []).map((p) => (p && Array.isArray(p.jobs) ? p : createDeployPlan(p)));
  const reports = list.map(reportFor);
  if (!list.length) return reports;

  if (list.some((p) => p.failed.length)) {
    reports.forEach((r) => { r.aborted = true; });
    return reports;
  }

  // 备份阶段：备份失败时尚未覆盖任何目标文件。
  for (let pi = 0; pi < list.length; pi++) {
    const plan = list[pi];
    for (const job of plan.jobs) {
      if (!job.existed || !job.backupPath) continue;
      try {
        ensureDir(path.dirname(job.backupPath));
        fs.copyFileSync(job.targetAbs, job.backupPath);
        if (!fs.readFileSync(job.backupPath).equals(job.oldData)) throw new Error('备份内容校验失败');
        reports[pi].backups++;
      } catch (e) {
        addFailure(plan, job.srcName, e, { kind: job.kind, rel: job.rel, phase: 'backup' });
        reports[pi].failed = plan.failed.slice();
        reports.forEach((r) => { r.aborted = true; });
        return reports;
      }
    }
  }

  let writeFailed = false;
  outer: for (let pi = 0; pi < list.length; pi++) {
    const plan = list[pi];
    for (const job of plan.jobs) {
      job.attempted = true;
      try {
        writeFileAtomic(job.targetAbs, job.data);
        job.written = true;
        reports[pi].written++;
        reports[pi].bytes += job.data.length;
        reports[pi].files.push(fileEntry(plan, job));
      } catch (e) {
        addFailure(plan, job.srcName, e, { kind: job.kind, rel: job.rel, phase: 'write' });
        reports[pi].failed = plan.failed.slice();
        writeFailed = true;
        break outer;
      }
    }
  }

  if (!writeFailed) return reports;
  return rollbackAttempted(list, reports);
}

function rollbackAttempted(list, reports) {
  const attempted = [];
  list.forEach((plan, pi) => {
    let count = 0;
    plan.jobs.forEach((job) => {
      if (!job.attempted || !job.written || job.rolledBack) return;
      count++;
      attempted.push({ job, pi, plan });
    });
    reports[pi].attemptedWrites = count;
  });

  for (let i = attempted.length - 1; i >= 0; i--) {
    const { job, pi, plan } = attempted[i];
    try {
      restoreJob(job);
      job.rolledBack = true;
      reports[pi].rolledBack++;
    } catch (e) {
      const item = Object.assign({ name: job.srcName, error: errorText(e), kind: job.kind, rel: job.rel, phase: 'rollback' },
        plan.target ? { target: plan.target } : {});
      reports[pi].rollbackFailed.push(item);
      addFailure(plan, job.srcName, e, { kind: job.kind, rel: job.rel, phase: 'rollback' });
      reports[pi].failed = plan.failed.slice();
    }
  }

  reports.forEach((r, pi) => {
    r.aborted = true;
    r.written = 0;
    r.bytes = 0;
    r.files = [];
    if (r.attemptedWrites === undefined) r.attemptedWrites = 0;
    r.failed = list[pi].failed.slice();
  });
  return reports;
}

function rollbackDeployPlans(plans) {
  const list = (plans || []).filter((p) => p && Array.isArray(p.jobs));
  return rollbackAttempted(list, list.map(reportFor));
}

/* files: [{name, data}]；返回部署报告。兼容旧 API，内部使用计划/预检/补偿流程。 */
function deployFiles(opts) {
  return deployPlans([createDeployPlan(opts)])[0];
}

function tagged(item, target) {
  return Object.assign({}, item || {}, { target: (item && item.target) || target });
}

function oldEntries(report, target) {
  if (Array.isArray(report.fullOldEntries)) return report.fullOldEntries.map((e) => tagged(e, target));
  return Object.keys(report.fullOlds || {}).map((name) => tagged({
    kind: 'server', rel: 'plugins/DragonCore/Gui/' + name, name, text: report.fullOlds[name]
  }, target));
}

/* 合并 project/shared 两份报告：旧字段保持兼容，新增 target/fullOldsByTarget/targets
   保留来源；兼容 fullOlds 的扁平映射让项目实例内容优先，避免被共享副本覆盖。 */
function mergeDeployReports(projectRep, sharedRep) {
  projectRep = projectRep || {};
  sharedRep = sharedRep || {};
  const projectFiles = (projectRep.files || []).map((f) => tagged(f, 'project'));
  const sharedFiles = (sharedRep.files || []).map((f) => tagged(f, 'shared'));
  const projectFailed = (projectRep.failed || []).map((f) => tagged(f, 'project'));
  const sharedFailed = (sharedRep.failed || []).map((f) => tagged(f, 'shared'));
  const projectRollbackFailed = (projectRep.rollbackFailed || []).map((f) => tagged(f, 'project'));
  const sharedRollbackFailed = (sharedRep.rollbackFailed || []).map((f) => tagged(f, 'shared'));
  return {
    written: sharedRep.written || 0,
    sharedWritten: sharedRep.written || 0,
    projectWritten: projectRep.written || 0,
    totalWritten: (sharedRep.written || 0) + (projectRep.written || 0),
    skipped: sharedRep.skipped || 0,
    sharedSkipped: sharedRep.skipped || 0,
    projectSkipped: projectRep.skipped || 0,
    totalSkipped: (sharedRep.skipped || 0) + (projectRep.skipped || 0),
    backups: (sharedRep.backups || 0) + (projectRep.backups || 0),
    bytes: sharedRep.bytes || 0,
    sharedBytes: sharedRep.bytes || 0,
    projectBytes: projectRep.bytes || 0,
    totalBytes: (sharedRep.bytes || 0) + (projectRep.bytes || 0),
    files: projectFiles.concat(sharedFiles),
    backupDir: sharedRep.backupDir || projectRep.backupDir || '',
    backupDirs: { project: projectRep.backupDir || '', shared: sharedRep.backupDir || '' },
    failed: sharedFailed.concat(projectFailed),
    fullOlds: Object.assign({}, sharedRep.fullOlds || {}, projectRep.fullOlds || {}),
    fullOldsByTarget: {
      project: Object.assign({}, projectRep.fullOlds || {}),
      shared: Object.assign({}, sharedRep.fullOlds || {})
    },
    fullOldEntries: oldEntries(projectRep, 'project').concat(oldEntries(sharedRep, 'shared')),
    targets: { project: projectRep, shared: sharedRep },
    rolledBack: (sharedRep.rolledBack || 0) + (projectRep.rolledBack || 0),
    rollbackFailed: sharedRollbackFailed.concat(projectRollbackFailed),
    aborted: !!(sharedRep.aborted || projectRep.aborted)
  };
}

module.exports = {
  deployFiles, createDeployPlan, deployPlans, rollbackDeployPlans, mergeDeployReports,
  mapTarget, toBuffer, safeRel
};
