/* ===========================================================
   lib/packAssets.js — 材质包一键对齐的主进程逻辑（CJS 共享模块）
   main.js 与测试探针 runner 共用；runtime.test.js 直接单测解析函数。
   安全边界：目录由用户对话框亲自选择、解析结果必须仍在目录内、
   扩展名白名单、单文件/总量/文件数上限、递归深度与数量上限防炸。
   =========================================================== */
const path = require('path');

const PACK_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ttf|otf|woff2?)$/i;
const MAX_ONE = 25 * 1024 * 1024;
const MAX_ALL = 200 * 1024 * 1024;

function packWalk(fs, dir, out, depth) {
  if (depth > 12 || out.length > 30000) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const ent of entries) {
    if (out.length > 30000) return;
    const fp = path.join(dir, ent.name);
    if (ent.isDirectory()) packWalk(fs, fp, out, depth + 1);
    else if (ent.isFile() && PACK_EXT_RE.test(ent.name)) out.push(fp);
  }
}

function packPngSize(buf) {
  try {
    if (buf.length > 24 && buf.toString('ascii', 12, 16) === 'IHDR') {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
  } catch (e) { /* ignore */ }
  return { w: 0, h: 0 };
}

/* 读取整个素材目录（用于素材库「导入文件夹」与 MCP dc_import_assets）。 */
function collectAssetFiles(fs, dir, opts) {
  const opt = opts || {};
  const root = path.resolve(String(dir || ''));
  if (!dir || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) return { ok: false, error: '目录不存在' };
  const maxFiles = Math.max(1, Math.min(Number(opt.max_files) || 500, 1000));
  const maxOne = MAX_ONE;
  const maxAll = Number(opt.max_bytes) > 0 ? Math.min(Number(opt.max_bytes), MAX_ALL) : MAX_ALL;
  const collected = [];
  const walk = (folder, depth) => {
    if (depth > 12 || collected.length >= maxFiles) return;
    let entries = [];
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch (e) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (collected.length >= maxFiles) return;
      if (ent.name.startsWith('.')) continue;
      const fp = path.join(folder, ent.name);
      if (ent.isDirectory()) walk(fp, depth + 1);
      else if (ent.isFile() && PACK_EXT_RE.test(ent.name)) collected.push(fp);
    }
  };
  walk(root, 0);
  const files = [];
  const skipped = [];
  let total = 0;
  for (const fp of collected) {
    const rel = path.relative(root, fp).split(path.sep).join('/');
    try {
      const st = fs.statSync(fp);
      if (st.size > maxOne) { skipped.push(rel + '（超过 ' + Math.round(maxOne / 1048576) + 'MB）'); continue; }
      if (total + st.size > maxAll) { skipped.push(rel + '（总量超过上限）'); continue; }
      const buf = fs.readFileSync(fp);
      const ext = (rel.split('.').pop() || '').toLowerCase();
      const rec = { path: rel, base64: buf.toString('base64'), size: st.size, mime: {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
        ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2'
      }[ext] || 'application/octet-stream' };
      if (ext === 'png') { const s = packPngSize(buf); rec.w = s.w; rec.h = s.h; }
      if (/^(ttf|otf|woff2?)$/.test(ext)) rec.font = true;
      files.push(rec);
      total += st.size;
    } catch (err) { skipped.push(rel + '（读取失败）'); }
  }
  return { ok: true, dir: root, files, count: files.length, total, skipped, truncated: collected.length >= maxFiles };
}

/* 在 dir 里解析 files 请求清单：相对路径精确命中 → 最短后缀匹配。
   返回 { files: [{path, base64, size, w, h}], missing: [带原因的字符串] } */
function resolveFiles(fs, dir, req) {
  dir = path.resolve(String(dir || ''));
  const list = Array.isArray(req) ? req.filter((f) => typeof f === 'string' && f.trim()) : [];
  if (!list.length) return { ok: false, error: '没有要找的素材路径' };
  if (list.length > 500) return { ok: false, error: '一次最多导入 500 个素材' };
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { ok: false, error: '目录不存在' };
  const all = [];
  packWalk(fs, dir, all, 0);
  const norm = (p) => String(p).split('\\').join('/').toLowerCase();
  const allRel = all.map((fp) => ({ fp, rel: norm(path.relative(dir, fp)) }));
  const files = [], missing = [];
  let total = 0;
  for (const rel0 of list) {
    const rel = norm(rel0);
    if (!PACK_EXT_RE.test(rel)) { missing.push(rel0 + '（不支持的类型）'); continue; }
    let hit = allRel.find((x) => x.rel === rel);
    if (!hit) {
      const suf = '/' + rel;
      let best = null;
      for (const x of allRel) {
        if (x.rel.endsWith(suf) && (!best || x.rel.length < best.rel.length)) best = x;
      }
      hit = best;
    }
    if (!hit) { missing.push(rel0); continue; }
    try {
      const st = fs.statSync(hit.fp);
      if (st.size > MAX_ONE) { missing.push(rel0 + '（超过 25MB）'); continue; }
      total += st.size;
      if (total > MAX_ALL) { missing.push(rel0 + '（总量超过 200MB，剩下的没导入）'); continue; }
      const buf = fs.readFileSync(hit.fp);
      const rec = { path: rel0, base64: buf.toString('base64'), size: st.size };
      if (/\.png$/i.test(hit.fp)) { const s = packPngSize(buf); rec.w = s.w; rec.h = s.h; }
      files.push(rec);
    } catch (err) { missing.push(rel0 + '（读取失败）'); }
  }
  return { ok: true, dir, files, missing };
}

/* 注册到 ipcMain；winRef 返回主窗口（对话框父级），可以是函数避免初始化顺序问题 */
function register(ipcMain, dialog, fs, winRef) {
  ipcMain.handle('pick-folder', async (e, opt) => {
    try {
      const res = await dialog.showOpenDialog(winRef && winRef() || undefined, {
        title: (opt && opt.title) || '选择文件夹',
        properties: ['openDirectory']
      });
      if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
      return { ok: true, path: res.filePaths[0] };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('read-pack-assets', async (e, opt) => {
    try {
      return resolveFiles(fs, opt && opt.dir, opt && opt.files);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('read-asset-folder', async (e, opt) => {
    try { return collectAssetFiles(fs, opt && opt.dir, opt || {}); }
    catch (err) { return { ok: false, error: err.message }; }
  });
}

module.exports = { PACK_EXT_RE, packWalk, packPngSize, resolveFiles, collectAssetFiles, register, MAX_ONE, MAX_ALL };
