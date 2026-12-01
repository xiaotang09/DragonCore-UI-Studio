/* ===========================================================
   runtime-main/instance.js — 每个项目独立的服务端实例目录（不依赖 Electron）
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { ensureDir, exists, readJson, writeJson, copyDir, linkOrCopyDir, rimraf } = require('./util');

const MARKER = '.dc-runtime-instance.json';
const LINK_DIRS = new Set(['libraries', 'versions', 'cache', 'jre', 'runtime', 'java']);
const SKIP_TOP = new Set(['logs', 'crash-reports', 'backups', '.git']);

function prepareInstance(packageDir, instanceDir, opts) {
  opts = opts || {};
  if (!exists(packageDir)) return { ok: false, error: '服务端包目录不存在：' + packageDir };
  ensureDir(instanceDir);
  const markerPath = path.join(instanceDir, MARKER);
  const marker = readJson(markerPath, null);
  const stamp = { packageDir, packageId: opts.packageId || '', at: Date.now() };
  const hasLaunch = exists(path.join(instanceDir, 'server.jar'))
    || exists(path.join(instanceDir, 'start.bat'))
    || exists(path.join(instanceDir, 'start.sh'));
  if (marker && marker.packageDir === packageDir && hasLaunch) {
    // 已准备过：只补 server.properties
    return { ok: true, reused: true, instanceDir, marker };
  }
  const changed = !!(marker && marker.packageDir !== packageDir);

  let entries = [];
  try { entries = fs.readdirSync(packageDir, { withFileTypes: true }); } catch (e) {
    return { ok: false, error: '读取服务端包失败：' + e.message };
  }
  const warnings = [];
  entries.forEach((d) => {
    if (SKIP_TOP.has(d.name)) return;
    const src = path.join(packageDir, d.name);
    const dst = path.join(instanceDir, d.name);
    try {
      // 切换服务端包：覆盖程序文件，但保留世界和用户配置
      if (changed) {
        if (/^world($|_)/i.test(d.name) || d.name === 'server.properties' || d.name === 'eula.txt') return;
        if (d.name === 'plugins') { rimraf(dst); copyDir(src, dst); return; }
        if (d.isDirectory() && LINK_DIRS.has(d.name)) {
          if (!exists(dst) && !linkOrCopyDir(src, dst)) warnings.push('目录联接失败，已尝试复制：' + d.name);
          return;
        }
        if (d.isDirectory()) { copyDir(src, dst); return; }
        if (d.isFile()) { fs.copyFileSync(src, dst); return; }
      }
      if (d.isDirectory()) {
        if (LINK_DIRS.has(d.name) && !exists(dst)) {
          if (!linkOrCopyDir(src, dst)) warnings.push('目录联接失败，已尝试复制：' + d.name);
        } else if (!exists(dst)) {
          copyDir(src, dst);
        }
      } else if (d.isFile()) {
        if (!exists(dst)) fs.copyFileSync(src, dst);
      }
    } catch (e) {
      warnings.push(d.name + '：' + e.message);
    }
  });
  writeJson(markerPath, stamp);
  return { ok: true, reused: false, updated: changed, instanceDir, warnings };
}

function ensureServerProperties(instanceDir, opts) {
  opts = opts || {};
  const file = path.join(instanceDir, 'server.properties');
  const forced = {
    'server-port': String(opts.port || 25565),
    'server-ip': '127.0.0.1',
    'online-mode': 'false'
  };
  const defaults = {
    'motd': 'DragonCore UI Studio 测试服',
    'max-players': '10',
    'enable-command-block': 'true'
  };
  const lines = [];
  if (exists(file)) {
    const seen = new Set();
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line) => {
      const i = line.indexOf('=');
      if (i > 0 && !line.trim().startsWith('#')) {
        const k = line.slice(0, i).trim();
        if (forced[k] !== undefined) { lines.push(k + '=' + forced[k]); seen.add(k); return; }
        seen.add(k);
      }
      lines.push(line);
    });
    Object.keys(forced).forEach((k) => { if (!seen.has(k)) lines.push(k + '=' + forced[k]); });
    Object.keys(defaults).forEach((k) => { if (!seen.has(k)) lines.push(k + '=' + defaults[k]); });
  } else {
    Object.keys(forced).forEach((k) => lines.push(k + '=' + forced[k]));
    Object.keys(defaults).forEach((k) => lines.push(k + '=' + defaults[k]));
  }
  const text = lines.filter((l, i, arr) => !(l === '' && arr[i - 1] === '')).join('\n');
  fs.writeFileSync(file, text.replace(/\n{3,}/g, '\n\n') + '\n', 'utf8');
  return file;
}

function eulaAccepted(instanceDir) {
  const file = path.join(instanceDir, 'eula.txt');
  if (!exists(file)) return false;
  try {
    const txt = fs.readFileSync(file, 'utf8');
    const m = txt.match(/^\s*eula\s*=\s*(true|false)\s*$/im);
    return !!(m && m[1].toLowerCase() === 'true');
  } catch (e) { return false; }
}

function acceptEula(instanceDir) {
  fs.writeFileSync(path.join(instanceDir, 'eula.txt'),
    '# 由 DragonCore UI Studio 在用户确认后写入\neula=true\n', 'utf8');
}

function resetInstance(instanceDir) {
  rimraf(instanceDir);
  ensureDir(instanceDir);
}

module.exports = {
  prepareInstance, ensureServerProperties, eulaAccepted, acceptEula, resetInstance,
  MARKER
};
