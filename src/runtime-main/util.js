/* ===========================================================
   runtime-main/util.js — 运行环境通用文件工具（不依赖 Electron）
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function exists(p) {
  try { return fs.existsSync(p); } catch (e) { return false; }
}

function readJson(p, def) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return def; }
}

function writeJson(p, obj) {
  ensureDir(path.dirname(p));
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
}

function rimraf(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}

function safeName(s, def) {
  const n = String(s === undefined || s === null ? '' : s)
    .replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
  if (!n || n === '.' || n === '..' || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(n)) {
    return def || 'file';
  }
  return n;
}

function isPathInside(base, target) {
  if (!base || !target) return false;
  const b = path.resolve(base);
  const t = path.resolve(target);
  return t === b || t.startsWith(b + path.sep);
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function sha1File(p) {
  try {
    return crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex');
  } catch (e) { return ''; }
}

function sha1Text(s) {
  return crypto.createHash('sha1').update(String(s), 'utf8').digest('hex');
}

function byteValues(values, label) {
  const out = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(values, i)) {
      throw new TypeError(label + '含空洞字节数据');
    }
    const n = values[i];
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      throw new TypeError(label + '含非法字节（第 ' + (i + 1) + ' 项）');
    }
    out[i] = n;
  }
  return out;
}

/* contextBridge 会把 Uint8Array 克隆成连续数字键对象，必须按字节解码而不是 String()。 */
function dataToBuffer(data, label) {
  label = label || '数据';
  if (data === undefined || data === null) return Buffer.alloc(0);
  if (Buffer.isBuffer(data)) return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (Array.isArray(data)) return Buffer.from(byteValues(data, label));
  if (typeof data === 'object') {
    if (data.type === 'Buffer' && Array.isArray(data.data)) {
      return Buffer.from(byteValues(data.data, label));
    }
    const keys = Object.keys(data);
    const indexKeys = keys.filter((key) => key !== 'length');
    if (!keys.length) {
      throw new TypeError(label + '必须是字符串、Buffer 或字节数组');
    }
    if (!indexKeys.length && data.length === 0) return Buffer.alloc(0);
    if (indexKeys.some((key) => !/^(0|[1-9]\d*)$/.test(key))) {
      throw new TypeError(label + '必须是字符串、Buffer 或字节数组');
    }
    const length = Object.prototype.hasOwnProperty.call(data, 'length') ? data.length : indexKeys.length;
    if (!Number.isSafeInteger(length) || length < 0 || length !== indexKeys.length) {
      throw new TypeError(label + '的字节索引必须连续');
    }
    const values = new Array(length);
    for (let i = 0; i < length; i++) {
      if (!Object.prototype.hasOwnProperty.call(data, String(i))) {
        throw new TypeError(label + '的字节索引必须连续');
      }
      values[i] = data[i];
    }
    return Buffer.from(byteValues(values, label));
  }
  throw new TypeError(label + '必须是字符串、Buffer 或字节数组');
}

/* 复制目录；filter(src, dest) 返回 false 可跳过 */
function copyDir(src, dest, filter) {
  ensureDir(dest);
  fs.cpSync(src, dest, {
    recursive: true,
    force: true,
    errorOnExist: false,
    filter: (s, d) => (typeof filter === 'function' ? filter(s, d) !== false : true)
  });
}

/* 目录联接：Windows 下不需要管理员权限；失败退回复制 */
function linkOrCopyDir(src, dest) {
  ensureDir(path.dirname(dest));
  if (exists(dest)) return true;
  try {
    fs.symlinkSync(src, dest, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch (e) {
    try { copyDir(src, dest); return true; } catch (err) { return false; }
  }
}

/* 原子写文件：先写临时文件再重命名，避免半截文件 */
function writeFileAtomic(p, data) {
  ensureDir(path.dirname(p));
  const tmp = p + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 7);
  fs.writeFileSync(tmp, data);
  try { fs.renameSync(tmp, p); }
  catch (e) {
    try { fs.unlinkSync(tmp); } catch (err) { /* ignore */ }
    throw e;
  }
}

function listDirs(p) {
  try {
    return fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch (e) { return []; }
}

module.exports = {
  ensureDir, exists, readJson, writeJson, rimraf, safeName, isPathInside, stamp,
  sha1File, sha1Text, dataToBuffer, copyDir, linkOrCopyDir, writeFileAtomic, listDirs
};
