/* ===========================================================
   sync.js — 实时同步的差异化写盘（不依赖 Electron，纯 Node 可测）
   项目大时全量写盘浪费 IO：先按内容 hash 对比，只写有变化的文件。
   =========================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const U = require('./util');

/* 单文件内容是否变化（目标不存在视为变化）。
   直接读目标文件按字节比较：Gui/SlotConfig 都是小文本文件，读一次比盲写便宜；
   不能用 utf8 字符串哈希对比原始字节，二进制/多字节内容会误判为「有变化」。
   opts.keepOld=true 时把旧内容（utf8，前 4KB）放进 opts.oldOut[name]，供差异预览用；
   opts.fullOld=true 时把旧内容全文放进 opts.fullOldOut[name]，供文件历史留档（簇12）。 */
function fileChanged(dest, data, opts) {
  const buf = U.dataToBuffer(data);
  try {
    const cur = fs.readFileSync(dest);
    const same = cur.length === buf.length && cur.equals(buf);
    if (!same && opts && opts.keepOld && opts.oldOut) {
      opts.oldOut[path.basename(dest)] = cur.toString('utf8', 0, 4096);
    }
    if (!same && opts && opts.fullOld && opts.fullOldOut) {
      const full = cur.toString('utf8');
      opts.fullOldOut[path.basename(dest)] = full.length > 512 * 1024 ? full.slice(0, 512 * 1024) : full;
    }
    return !same;
  } catch (e) { return true; }
}

/* 拷贝单文件，内容相同则跳过。返回 true=已写 / false=跳过 */
function copyFileIfChanged(src, dest) {
  try {
    if (!fileChanged(dest, fs.readFileSync(src))) return false;
  } catch (e) { /* 源读不到交给 copyFileSync 报错 */ }
  U.ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
  return true;
}

/* 把 [{name, data}] 写进 dir：
   - 只写内容有变化的文件（hash 对比），未变化的跳过
   - removeObsolete=true 时删掉目录里不在清单内的文件（列表为空时不删，防误清）
   - opts.clear=true 时空列表也清空（显式「清空 Gui」用）
   返回 { written, skipped, removed, kept, files: {written:[], removed:[], skipped:n} } */
function applyGuiSync(dir, files, opts) {
  opts = opts || {};
  const list = Array.isArray(files) ? files : [];
  const keep = new Set();
  const writtenNames = [], removedNames = [];
  const oldOut = {};
  const fullOldOut = {};
  const failed = [];
  let written = 0, skipped = 0;

  list.forEach((f) => {
    const name = path.basename(String((f && f.name) || ''));
    if (!name || !/\.ya?ml$/i.test(name)) return;
    let buf;
    try { buf = U.dataToBuffer(f && f.data, 'Gui 文件数据'); }
    catch (e) {
      keep.add(name);
      failed.push({ name, error: e.message });
      return;
    }
    if (!buf.length) return;
    keep.add(name);
    const dest = path.join(dir, name);
    if (!fileChanged(dest, buf, { keepOld: true, oldOut, fullOld: opts.fullOld === true, fullOldOut })) { skipped++; return; }
    U.writeFileAtomic(dest, buf);
    written++;
    writtenNames.push(name);
  });

  let removed = 0;
  if (keep.size || opts.clear === true) {
    U.ensureDir(dir);
    let kids = [];
    try { kids = fs.readdirSync(dir, { withFileTypes: true }); }
    catch (e) { failed.push({ name: dir, error: e.message }); }
    kids.forEach((d) => {
      if (!d.isFile() || keep.has(d.name)) return;
      try { fs.unlinkSync(path.join(dir, d.name)); removed++; removedNames.push(d.name); }
      catch (e) { failed.push({ name: d.name, error: e.message }); }
    });
  }

  return {
    written, skipped, removed, failed, kept: keep.size,
    files: { written: writtenNames, removed: removedNames, skipped },
    olds: oldOut,
    fullOlds: opts.fullOld === true ? fullOldOut : null
  };
}

/* 材质实时同步：把 [{rel, data}] 写进客户端龙核材质目录（DragonCore/）。
   与 Gui 同步的差异：
   - rel 是相对路径可带子目录（bag/图标.png），先做 safeRel 防路径越界（.. / 绝对路径拒绝）
   - 单文件超过 maxFileBytes（默认 20MB）跳过进 tooLarge，不中断整批
   - 不清理清单外文件（材质目录可能放着手写内容），opts.clear=true 才清
   返回 { written, skipped, removed, tooLarge: [{rel, size}], kept, bytes } */
const MAX_TEXTURE_FILE = 20 * 1024 * 1024;
function applyTextureSync(dir, files, opts) {
  opts = opts || {};
  const list = Array.isArray(files) ? files : [];
  const keep = new Set();
  const tooLarge = [];
  const failed = [];
  let written = 0, skipped = 0, bytes = 0;

  list.forEach((f) => {
    const rel = String((f && f.rel) || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || rel.split('/').some((s) => !s || s === '.' || s === '..')) return;
    let buf;
    try { buf = U.dataToBuffer(f && f.data, '材质文件数据'); }
    catch (e) {
      keep.add(rel);
      failed.push({ rel, error: e.message });
      return;
    }
    if (!buf.length) return;
    keep.add(rel);
    if (buf.length > MAX_TEXTURE_FILE) { tooLarge.push({ rel, size: buf.length }); return; }
    const dest = path.join(dir, ...rel.split('/'));
    // 双保险：解析后必须仍在 dir 内
    const rootAbs = path.resolve(dir);
    const destAbs = path.resolve(dest);
    if (destAbs !== rootAbs && !destAbs.startsWith(rootAbs + path.sep)) return;
    let probe = destAbs;
    const missing = [];
    while (!U.exists(probe) && path.dirname(probe) !== probe) {
      missing.unshift(path.basename(probe));
      probe = path.dirname(probe);
    }
    let realRoot = rootAbs, realTarget = destAbs;
    try {
      realRoot = fs.realpathSync(rootAbs);
      realTarget = path.join(fs.realpathSync(probe), ...missing);
    } catch (e) { failed.push({ rel, error: e.message }); return; }
    if (!U.isPathInside(realRoot, realTarget)) { failed.push({ rel, error: '真实路径越界' }); return; }
    if (!fileChanged(dest, buf)) { skipped++; return; }
    try {
      U.writeFileAtomic(dest, buf);
      written++;
      bytes += buf.length;
    } catch (e) { failed.push({ rel, error: e.message }); }
  });

  let removed = 0;
  if (opts.clear === true) {
    U.ensureDir(dir);
    const rmDeep = (p, isRoot, prefix) => {
      let kids = [];
      try { kids = fs.readdirSync(p, { withFileTypes: true }); }
      catch (e) { failed.push({ rel: prefix || '.', error: e.message }); return; }
      kids.forEach((d) => {
        const rel = prefix ? prefix + '/' + d.name : d.name;
        const full = path.join(p, d.name);
        if (keep.has(rel)) return;
        if (d.isDirectory()) { rmDeep(full, false, rel); return; }
        try { fs.unlinkSync(full); removed++; } catch (e) { failed.push({ rel, error: e.message }); }
      });
      if (!isRoot) {
        try { fs.rmdirSync(p); }
        catch (e) { if (e.code !== 'ENOTEMPTY' && e.code !== 'EEXIST') failed.push({ rel: prefix, error: e.message }); }
      }
    };
    rmDeep(dir, true, '');
  }

  return { written, skipped, removed, failed, tooLarge, kept: keep.size, bytes };
}

module.exports = { fileChanged, copyFileIfChanged, applyGuiSync, applyTextureSync };
