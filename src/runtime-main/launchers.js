/* ===========================================================
   runtime-main/launchers.js — PCL / HMCL / 自定义启动器探测
   =========================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = os.homedir();
const APPDATA = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');

function isFile(p) {
  try { return !!p && fs.statSync(p).isFile(); } catch (e) { return false; }
}
function isDir(p) {
  try { return !!p && fs.statSync(p).isDirectory(); } catch (e) { return false; }
}

function subDirs(p) {
  try { return fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch (e) { return []; }
}

function fileTime(p) {
  try { return fs.statSync(p).mtimeMs || 0; } catch (e) { return 0; }
}

/* 找出真正的游戏目录：PCL/HMCL 版本隔离时是 .minecraft/versions/<版本> */
function findClientGameDir(mcDir) {
  if (!isDir(mcDir)) return '';
  let best = '';
  let bestScore = 0;
  let bestAt = 0;
  subDirs(path.join(mcDir, 'versions')).forEach((name) => {
    const v = path.join(mcDir, 'versions', name);
    let score = 0;
    if (fs.existsSync(path.join(v, 'options.txt'))) score += 4;
    if (isDir(path.join(v, 'mods'))) score += 2;
    if (isDir(path.join(v, 'resourcepacks'))) score += 2;
    if (isDir(path.join(v, 'saves'))) score += 1;
    if (isDir(path.join(v, 'logs'))) score += 1;
    if (isDir(path.join(v, 'DragonCore')) || isDir(path.join(v, 'resourcepacks', 'DragonCore'))) score += 3;
    const at = Math.max(fileTime(path.join(v, 'options.txt')), fileTime(path.join(v, 'logs')), fileTime(v));
    if (score > bestScore || (score === bestScore && score > 0 && at > bestAt)) {
      best = v; bestScore = score; bestAt = at;
    }
  });
  let mcScore = 0;
  if (fs.existsSync(path.join(mcDir, 'options.txt'))) mcScore += 4;
  if (isDir(path.join(mcDir, 'mods'))) mcScore += 2;
  if (isDir(path.join(mcDir, 'resourcepacks'))) mcScore += 2;
  if (isDir(path.join(mcDir, 'saves'))) mcScore += 1;
  if (mcScore >= 3 && mcScore >= bestScore) return mcDir;
  return bestScore > 0 ? best : mcDir;
}

function typeOf(p) {
  const s = String(p || '').toLowerCase();
  if (/(^|[\\/])pcl[^\\/]*\.exe$/.test(s) || s.indexOf('\\pcl\\') >= 0 || s.indexOf('/pcl/') >= 0) return 'pcl';
  if (/hmcl/.test(path.basename(s))) return 'hmcl';
  return 'custom';
}

function push(list, seen, p, type) {
  if (!isFile(p)) return;
  const key = path.resolve(p).toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  list.push({ type: type || typeOf(p), name: type === 'pcl' ? 'PCL' : type === 'hmcl' ? 'HMCL' : path.basename(p), path: p });
}

function scanFolder(list, seen, dir, type) {
  if (!isDir(dir)) return;
  let kids = [];
  try { kids = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  kids.slice(0, 120).forEach((d) => {
    if (!d.isFile()) return;
    const n = d.name.toLowerCase();
    if (type === 'pcl' && /\.exe$/.test(n) && (/pcl/.test(n) || /plain\s*craft\s*launcher/.test(n))) {
      push(list, seen, path.join(dir, d.name), 'pcl');
    }
    if (type === 'hmcl' && /\.(exe|jar)$/.test(n) && (/hmcl/.test(n) || /hello\s*minecraft/.test(n))) {
      push(list, seen, path.join(dir, d.name), 'hmcl');
    }
  });
}

/* 常见位置 + 常见文件夹浅扫描；找不到就由用户手动选择 */
function detectLaunchers() {
  const list = [];
  const seen = new Set();
  const pclDirs = [
    path.join(APPDATA, 'PCL'),
    path.join(HOME, 'PCL'),
    path.join(HOME, 'Desktop', 'PCL'),
    path.join(HOME, 'Downloads'),
    path.join(HOME, 'OneDrive', 'Desktop'),
    path.join(LOCAL, 'Programs', 'PCL'),
    path.join(HOME, 'Documents', 'PCL')
  ];
  const hmclDirs = [
    path.join(APPDATA, 'HMCL'),
    path.join(HOME, 'HMCL'),
    path.join(APPDATA, '.minecraft'),
    path.join(HOME, '.minecraft'),
    path.join(HOME, 'Desktop'),
    path.join(HOME, 'Downloads'),
    path.join(HOME, 'OneDrive', 'Desktop'),
    path.join(HOME, 'Documents')
  ];
  pclDirs.forEach((d) => {
    push(list, seen, path.join(d, 'PCL.exe'), 'pcl');
    scanFolder(list, seen, d, 'pcl');
  });
  hmclDirs.forEach((d) => {
    push(list, seen, path.join(d, 'HMCL.exe'), 'hmcl');
    push(list, seen, path.join(d, 'HMCL.jar'), 'hmcl');
    scanFolder(list, seen, d, 'hmcl');
  });
  return list;
}

function guessGameDir(launcherPath) {
  const out = [];
  if (launcherPath) {
    const dir = path.dirname(launcherPath);
    out.push(path.join(dir, '.minecraft'));
    out.push(path.join(path.dirname(dir), '.minecraft'));
    out.push(dir); // 有些整合包直接把 gameDir 当启动器目录
  }
  out.push(path.join(APPDATA, '.minecraft'));
  out.push(path.join(HOME, '.minecraft'));
  const mc = out.find(isDir);
  return mc ? (findClientGameDir(mc) || mc) : '';
}

function guessTextureDir(gameDir) {
  if (!gameDir) return '';
  const cands = [
    path.join(gameDir, 'DragonCore'),
    path.join(gameDir, 'resourcepacks', 'DragonCore'),
    path.join(gameDir, 'resourcepacks', '龙核', 'DragonCore'),
    path.join(gameDir, 'resourcepacks', 'DragonCore-Studio', 'DragonCore')
  ];
  // 资源包目录下任意子包里的 DragonCore
  subDirs(path.join(gameDir, 'resourcepacks')).forEach((n) => {
    if (n === 'DragonCore') return;
    cands.push(path.join(gameDir, 'resourcepacks', n, 'DragonCore'));
  });
  // PCL/HMCL 版本隔离：gameDir 可能是 .minecraft，真正的材质在 versions/<版本>/resourcepacks
  subDirs(path.join(gameDir, 'versions')).forEach((v) => {
    const base = path.join(gameDir, 'versions', v);
    cands.push(path.join(base, 'DragonCore'));
    cands.push(path.join(base, 'resourcepacks', 'DragonCore'));
    subDirs(path.join(base, 'resourcepacks')).forEach((n) => {
      if (n === 'DragonCore') return;
      cands.push(path.join(base, 'resourcepacks', n, 'DragonCore'));
    });
  });
  return cands.find(isDir) || path.join(gameDir, 'DragonCore');
}

function commandFor(p) {
  const ext = path.extname(String(p || '')).toLowerCase();
  if (ext === '.jar') return { kind: 'jar', cmd: '', args: ['-jar', p] };
  if (ext === '.bat' || ext === '.cmd') {
    // 经 cmd.exe 调用时，路径里的 & | < > ^ % ! 会被当命令解析，直接拒绝
    if (process.platform === 'win32' && /[&|<>^%!]/.test(String(p || ''))) return { kind: 'unsafe', cmd: '', args: [] };
    return { kind: 'bat', cmd: process.platform === 'win32' ? 'cmd.exe' : 'sh', args: process.platform === 'win32' ? ['/d', '/s', '/c', p] : [p] };
  }
  return { kind: 'exe', cmd: p, args: [] };
}

module.exports = { detectLaunchers, guessGameDir, guessTextureDir, findClientGameDir, commandFor, typeOf, isDir, isFile };
