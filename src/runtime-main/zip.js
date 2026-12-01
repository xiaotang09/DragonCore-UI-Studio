/* ===========================================================
   runtime-main/zip.js — ZIP 读取 / 解压（主进程，不依赖 Electron）
   支持 stored / deflate、ZIP64 目录、UTF-8 与 GBK 文件名、路径穿越防护
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { ensureDir, writeFileAtomic } = require('./util');

/* 解压安全上限：防止 ZIP 炸弹（条目数 / 单条目大小 / 解压总大小），可通过 opts 覆盖 */
const LIMITS = {
  maxEntries: 100000,
  maxEntrySize: 512 * 1024 * 1024,
  maxTotalSize: 2 * 1024 * 1024 * 1024
};

function readAt(fd, start, length) {
  const buf = Buffer.alloc(Math.max(0, length));
  let off = 0;
  while (off < length) {
    const n = fs.readSync(fd, buf, off, length - off, start + off);
    if (!n) break;
    off += n;
  }
  return off === length ? buf : buf.subarray(0, off);
}

function u64(buf, off) {
  const v = buf.readBigUInt64LE(off);
  return v > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(v);
}

function decodeName(buf, utf8Flag) {
  if (utf8Flag) return buf.toString('utf8');
  // 中文 ZIP 有两种常见情况：UTF-8 文件名但没打 UTF-8 标记，或 GBK 文件名。
  // 先按 UTF-8 严格判断，出现替换字符再回退 GBK。
  const utf8 = buf.toString('utf8');
  if (utf8.indexOf('\uFFFD') < 0) return utf8;
  try { return new TextDecoder('gbk').decode(buf); } catch (e) { /* ignore */ }
  try { return buf.toString('utf8'); } catch (e) { return buf.toString('latin1'); }
}

function readEocd(fd, size) {
  const tailLen = Math.min(size, 65557);
  const tailStart = size - tailLen;
  const tail = readAt(fd, tailStart, tailLen);
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) { at = i; break; }
  }
  if (at < 0) throw new Error('不是有效的 ZIP 文件（未找到目录结尾）');
  const abs = tailStart + at;
  let count = tail.readUInt16LE(at + 10);
  let cdSize = tail.readUInt32LE(at + 12);
  let cdOffset = tail.readUInt32LE(at + 16);
  if (count === 0xFFFF || cdSize === 0xFFFFFFFF || cdOffset === 0xFFFFFFFF) {
    if (abs >= 20) {
      const loc = readAt(fd, abs - 20, 20);
      if (loc.readUInt32LE(0) === 0x07064b50) {
        const zOff = u64(loc, 8);
        const hdr = readAt(fd, zOff, 56);
        if (hdr.readUInt32LE(0) === 0x06064b50) {
          count = u64(hdr, 32);
          cdSize = u64(hdr, 40);
          cdOffset = u64(hdr, 48);
        }
      }
    }
  }
  return { count, cdSize, cdOffset };
}

function safeRel(name) {
  let n = String(name || '').replace(/\\/g, '/').replace(/^[A-Za-z]:/, '');
  const raw = n.split('/');
  if (raw.some((s) => s === '..')) return '';
  const parts = raw.filter((s) => s && s !== '.');
  return parts.join('/');
}

function parseExtraZip64(extra, entry) {
  let p = 0;
  while (p + 4 <= extra.length) {
    const id = extra.readUInt16LE(p);
    const len = extra.readUInt16LE(p + 2);
    const q = p + 4;
    if (q + len > extra.length) break;
    if (id === 0x0001) {
      let x = q;
      if (entry.uncompSize === 0xFFFFFFFF && x + 8 <= q + len) { entry.uncompSize = u64(extra, x); x += 8; }
      if (entry.compSize === 0xFFFFFFFF && x + 8 <= q + len) { entry.compSize = u64(extra, x); x += 8; }
      if (entry.localOffset === 0xFFFFFFFF && x + 8 <= q + len) { entry.localOffset = u64(extra, x); x += 8; }
    }
    p = q + len;
  }
}

function readEntries(fd, size, maxEntries) {
  const { count, cdSize, cdOffset } = readEocd(fd, size);
  const limit = maxEntries || LIMITS.maxEntries;
  if (count > limit) throw new Error('ZIP 条目数超过上限（' + count + ' > ' + limit + '）');
  if (!cdSize || cdOffset + cdSize > size) throw new Error('ZIP 目录损坏或文件不完整');
  const cd = readAt(fd, cdOffset, cdSize);
  const out = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP 条目损坏（' + i + '）');
    const flags = cd.readUInt16LE(p + 8);
    const method = cd.readUInt16LE(p + 10);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const entry = {
      name: decodeName(cd.subarray(p + 46, p + 46 + nameLen), !!(flags & 0x0800)),
      flags,
      method,
      compSize: cd.readUInt32LE(p + 20),
      uncompSize: cd.readUInt32LE(p + 24),
      localOffset: cd.readUInt32LE(p + 42),
      dir: false
    };
    if (entry.compSize === 0xFFFFFFFF || entry.uncompSize === 0xFFFFFFFF || entry.localOffset === 0xFFFFFFFF) {
      parseExtraZip64(cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen), entry);
    }
    entry.name = safeRel(entry.name);
    if (!entry.name) { p += 46 + nameLen + extraLen + commentLen; continue; }
    entry.dir = /\/$/.test(String(cd.subarray(p + 46, p + 46 + nameLen).toString('utf8')));
    out.push(entry);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/* 读取 ZIP 清单（不解压） */
function inspectZip(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const entries = readEntries(fd, size);
    return {
      file: filePath,
      size,
      entries: entries.map((e) => ({ name: e.name, dir: e.dir, size: e.uncompSize })),
      names: entries.map((e) => e.name)
    };
  } finally {
    try { fs.closeSync(fd); } catch (e) { /* ignore */ }
  }
}

/* 解压到 destDir；opts.stripRoot=true 时去掉唯一的顶层目录 */
function extractZip(filePath, destDir, opts) {
  opts = opts || {};
  ensureDir(destDir);
  const fd = fs.openSync(filePath, 'r');
  const files = [];
  const dirs = [];
  let total = 0;
  const maxEntrySize = opts.maxEntrySize || LIMITS.maxEntrySize;
  const maxTotalSize = opts.maxTotalSize || LIMITS.maxTotalSize;
  try {
    const size = fs.fstatSync(fd).size;
    const entries = readEntries(fd, size, opts.maxEntries);
    let strip = '';
    if (opts.stripRoot) {
      const tops = new Set();
      entries.forEach((e) => {
        const seg = e.name.split('/')[0];
        if (seg) tops.add(seg);
      });
      if (tops.size === 1) strip = Array.from(tops)[0] + '/';
    }
    for (const e of entries) {
      if (e.flags & 1) throw new Error('不支持加密 ZIP 条目：' + e.name);
      let rel = e.name;
      if (strip && rel.indexOf(strip) === 0) rel = rel.slice(strip.length);
      if (!rel) continue;
      if (typeof opts.filter === 'function' && opts.filter(rel) === false) continue;
      const target = path.resolve(destDir, rel);
      const root = path.resolve(destDir);
      if (target !== root && !target.startsWith(root + path.sep)) throw new Error('ZIP 条目越界：' + e.name);
      if (e.dir) {
        ensureDir(target);
        dirs.push(rel);
        continue;
      }
      const lh = readAt(fd, e.localOffset, 30);
      if (lh.length < 30 || lh.readUInt32LE(0) !== 0x04034b50) throw new Error('ZIP 本地头损坏：' + e.name);
      const nameLen = lh.readUInt16LE(26);
      const extraLen = lh.readUInt16LE(28);
      const dataStart = e.localOffset + 30 + nameLen + extraLen;
      if (e.compSize > maxEntrySize) throw new Error('ZIP 条目压缩数据超限：' + e.name);
      if (dataStart + e.compSize > size) throw new Error('ZIP 条目数据不完整：' + e.name);
      const raw = readAt(fd, dataStart, e.compSize);
      let data;
      if (e.method === 0) data = raw;
      else if (e.method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: maxEntrySize });
      else throw new Error('不支持 ZIP 压缩方式 ' + e.method + '：' + e.name);
      if (data.length > maxEntrySize) throw new Error('ZIP 条目解压后超限：' + e.name);
      if (total + data.length > maxTotalSize) throw new Error('ZIP 解压总大小超过上限：' + e.name);
      writeFileAtomic(target, data);
      files.push(rel);
      total += data.length;
      if (typeof opts.onFile === 'function') opts.onFile(rel, data.length);
    }
  } finally {
    try { fs.closeSync(fd); } catch (e) { /* ignore */ }
  }
  return { files, dirs, total };
}

module.exports = { inspectZip, extractZip, safeRel };
