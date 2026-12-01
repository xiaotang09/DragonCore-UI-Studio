/* ===========================================================
   runtime-main/detect.js — 运行库目录识别（不依赖 Electron）
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

function walkTop(dir, depth) {
  const out = [];
  const max = depth === undefined ? 2 : depth;
  const walk = (d, n) => {
    if (n > max) return;
    let kids = [];
    try { kids = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    kids.slice(0, 400).forEach((k) => {
      const p = path.join(d, k.name);
      out.push({ name: k.name, path: p, dir: k.isDirectory() });
      if (k.isDirectory()) walk(p, n + 1);
    });
  };
  walk(dir, 0);
  return out;
}

function classifyDir(dir) {
  const all = walkTop(dir, 2).map((x) => path.relative(dir, x.path).split(path.sep).join('/'));
  if (all.some((n) => /(^|\/)(server\.jar|start\.bat|start\.sh|plugins|server\.properties|eula\.txt)$/i.test(n))) return 'server';
  if (all.some((n) => /(^|\/)(\.minecraft|versions|mods|resourcepacks|PCL|HMCL|options\.txt|launcher_profiles\.json)/i.test(n))) return 'client';
  return '';
}

/* 识别完整包：支持 server/client 目录、server.zip/client.zip，以及只有一层外壳目录的 ZIP */
function findCombinedParts(dir) {
  let root = dir;
  try {
    const tops = fs.readdirSync(dir, { withFileTypes: true });
    if (tops.length === 1 && tops[0].isDirectory()) root = path.join(dir, tops[0].name);
  } catch (e) { /* ignore */ }

  const parts = [];
  const scan = (d, depth) => {
    if (depth > 2) return;
    let kids = [];
    try { kids = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    kids.forEach((k) => {
      const p = path.join(d, k.name);
      if (k.isDirectory() && depth <= 1 && /^(server|服务端)$/i.test(k.name)) {
        parts.push({ kind: 'server', path: p });
        return;
      }
      if (k.isDirectory() && depth <= 1 && /^(client|客户端)$/i.test(k.name)) {
        parts.push({ kind: 'client', path: p });
        return;
      }
      if (k.isFile() && /^server\.zip$/i.test(k.name)) { parts.push({ kind: 'server', zip: p }); return; }
      if (k.isFile() && /^client\.zip$/i.test(k.name)) { parts.push({ kind: 'client', zip: p }); return; }
      if (k.isDirectory()) scan(p, depth + 1);
    });
  };
  scan(root, 0);
  return { root, parts };
}

/* 客户端 MC 版本推测：versions/<版本名>/ 目录名里的数字（版本隔离或 .minecraft/versions）。
   多个版本时取编号最高的（目录枚举顺序不确定，取最高保证结果稳定）；推不出返回 '' */
function cmpVer(a, b) {
  const A = String(a).split('.').map(Number);
  const B = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (A[i] || 0) - (B[i] || 0);
    if (d) return d;
  }
  return 0;
}
function clientMcVersion(root) {
  const names = [];
  const scan = (d) => {
    try {
      fs.readdirSync(d, { withFileTypes: true }).forEach((k) => {
        if (!k.isDirectory() || !/^versions$/i.test(k.name)) return;
        try {
          fs.readdirSync(path.join(d, k.name), { withFileTypes: true }).forEach((v) => {
            if (v.isDirectory()) names.push(v.name);
          });
        } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
  };
  scan(root);
  scan(path.join(root, '.minecraft'));
  let best = '';
  names.forEach((n) => {
    const m = /(\d+\.\d+(?:\.\d+)?)/.exec(n);
    if (m && (!best || cmpVer(m[1], best) > 0)) best = m[1];
  });
  return best;
}

module.exports = { findCombinedParts, classifyDir, walkTop, clientMcVersion };
