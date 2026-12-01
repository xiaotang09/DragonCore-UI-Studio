/* ===========================================================
   runtime-main/java.js — Java 探测（不依赖 Electron）
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const WIN = process.platform === 'win32';

function javaIn(dir) {
  if (!dir) return '';
  return path.join(dir, 'bin', WIN ? 'java.exe' : 'java');
}

function isFile(p) {
  try { return !!p && fs.statSync(p).isFile(); } catch (e) { return false; }
}

function versionOf(exe) {
  return new Promise((resolve) => {
    if (!isFile(exe)) { resolve(''); return; }
    execFile(exe, ['-version'], { timeout: 4000, windowsHide: true }, (err, stdout, stderr) => {
      const txt = String(stderr || '') + '\n' + String(stdout || '');
      const m = txt.match(/version\s+"([^"]+)"/i);
      resolve(m ? m[1] : (err ? '' : 'unknown'));
    });
  });
}

function commonRoots() {
  if (!WIN) return ['/usr/lib/jvm', '/Library/Java/JavaVirtualMachines'];
  return [
    'C:\\Program Files\\Java',
    'C:\\Program Files\\Eclipse Adoptium',
    'C:\\Program Files\\Microsoft',
    'C:\\Program Files\\Zulu',
    'C:\\Program Files\\BellSoft',
    'C:\\Program Files\\Amazon Corretto',
    'C:\\Program Files\\Semeru',
    'C:\\Program Files (x86)\\Java'
  ];
}

function scanRoot(root) {
  const out = [];
  if (!root) return out;
  const direct = javaIn(root);
  if (isFile(direct)) out.push(direct);
  let kids = [];
  try { kids = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return out; }
  kids.filter((d) => d.isDirectory()).slice(0, 40).forEach((d) => {
    const exe = javaIn(path.join(root, d.name));
    if (isFile(exe)) out.push(exe);
    const jre = javaIn(path.join(root, d.name, 'jre'));
    if (isFile(jre)) out.push(jre);
    // 有些发行版多一层 jdk-xx 目录
    try {
      fs.readdirSync(path.join(root, d.name), { withFileTypes: true })
        .filter((x) => x.isDirectory()).slice(0, 10).forEach((x) => {
          const exe2 = javaIn(path.join(root, d.name, x.name));
          if (isFile(exe2)) out.push(exe2);
          const jre2 = javaIn(path.join(root, d.name, x.name, 'jre'));
          if (isFile(jre2)) out.push(jre2);
        });
    } catch (e) { /* ignore */ }
  });
  return out;
}

function pathJava() {
  const dirs = String(process.env.PATH || '').split(path.delimiter);
  const name = WIN ? 'java.exe' : 'java';
  return dirs.map((d) => path.join(d, name)).filter(isFile);
}

/* 返回按优先级排序的可用 Java 列表 */
async function detectJava(opts) {
  opts = opts || {};
  const list = [];
  const seen = new Set();
  const add = (p, source) => {
    if (!isFile(p)) return;
    const key = path.resolve(p).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ path: p, source: source || '' });
  };
  add(opts.configured, '手动指定');
  if (opts.packageDir) {
    add(javaIn(path.join(opts.packageDir, 'jre')), '服务端包内置 JRE');
    add(javaIn(path.join(opts.packageDir, 'runtime')), '服务端包内置 JRE');
    add(javaIn(path.join(opts.packageDir, 'java')), '服务端包内置 JRE');
  }
  add(javaIn(process.env.JAVA_HOME), 'JAVA_HOME');
  pathJava().forEach((p) => add(p, 'PATH'));
  commonRoots().forEach((root) => scanRoot(root).forEach((p) => add(p, '系统 Java')));
  if (!list.length) return { ok: false, path: '', version: '', candidates: [] };
  const withVer = await Promise.all(list.slice(0, 12).map(async (j) => {
    const v = await versionOf(j.path);
    return Object.assign({}, j, { version: v });
  }));
  const ok = withVer.filter((j) => j.version);
  if (!ok.length) return { ok: false, path: '', version: '', candidates: [] };
  // 优先 17 / 21 / 8 附近的常见服务端版本
  ok.sort((a, b) => {
    const score = (v) => (/^1\.8/.test(v) ? 3 : /^17/.test(v) ? 1 : /^21/.test(v) ? 2 : 4);
    return score(a.version) - score(b.version);
  });
  return { ok: true, path: ok[0].path, version: ok[0].version, candidates: ok };
}

function javaMajor(v) {
  const s = String(v || '');
  if (/^1\.(\d+)/.test(s)) return Number(RegExp.$1);
  const m = s.match(/^(\d+)/);
  return m ? Number(m[1]) : 0;
}

/* 从启动脚本 / jar 名里识别 Minecraft 版本 */
function serverMcVersion(text, names) {
  const s = String(text || '') + ' ' + (names || []).join(' ');
  const m = s.match(/(?:spigot|paper|purpur|craftbukkit|forge|fabric|minecraft)[-_ ]?(\d+\.\d+(?:\.\d+)?)/i)
    || s.match(/\b(1\.\d+(?:\.\d+)?)\b/);
  return m ? m[1] : '';
}

/* 不同 MC 版本要求的 Java 主版本 */
function requiredJavaMajor(ver) {
  const m = String(ver || '').match(/^1\.(\d+)(?:\.(\d+))?/);
  if (!m) return 0;
  const minor = Number(m[1]);
  const patch = Number(m[2] || 0);
  if (minor <= 16) return 8;
  if (minor === 17) return 16;
  if (minor === 18 || minor === 19) return 17;
  if (minor === 20) return patch >= 5 ? 21 : 17;
  if (minor >= 21) return 21;
  return 0;
}

/* 在候选里挑匹配主版本的 Java；老版本不向上升级，避免 1.12.2 跑到 Java 17 */
function chooseJava(candidates, need) {
  const list = candidates || [];
  if (!list.length) return null;
  if (!need) return list[0];
  const exact = list.find((j) => javaMajor(j.version) === need);
  if (exact) return exact;
  if (need >= 17) {
    const higher = list.filter((j) => javaMajor(j.version) >= need)
      .sort((a, b) => javaMajor(a.version) - javaMajor(b.version))[0];
    if (higher) return higher;
  }
  return null;
}

/* 从启动脚本读取 -Xmx，用于界面显示真实内存 */
function parseXmx(text) {
  const m = String(text || '').match(/-Xmx\s*(\d+(?:\.\d+)?)\s*([MG])/i);
  if (!m) return 0;
  return Math.round(Number(m[1]) * (m[2].toUpperCase() === 'G' ? 1024 : 1));
}

module.exports = { detectJava, versionOf, javaIn, javaMajor, serverMcVersion, requiredJavaMajor, chooseJava, parseXmx };
