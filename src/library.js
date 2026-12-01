/* ===========================================================
   library.js — 全局资源库（独立 IndexedDB，跨工程共享贴图 / 字体）
   支持：推送、拉取、删除、导出 ZIP 资源包、导入 ZIP / 图片
   说明：记录内容 hash，但保留素材原路径（界面按路径引用，不能擅自改名）
   注意：ZIP 读取支持存储模式（method=0）和 deflate（method=8），不依赖压缩库。
   =========================================================== */
(function () {
  const DC = window.DC;

  const DB_NAME = 'dragoncore-studio-library';
  const STORE = 'items';
  let db = null;
  const cache = new Map();
  const listeners = [];
  const onChange = (fn) => listeners.push(fn);
  const emit = () => listeners.forEach((f) => { try { f(); } catch (e) {} });

  function openDB() {
    return new Promise((resolve) => {
      if (db) return resolve(db);
      if (!window.indexedDB) return resolve(null);
      let done = false;
      const fin = (v) => { if (!done) { done = true; resolve(v); } };
      setTimeout(() => fin(null), 2500);
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'path' });
        };
        req.onsuccess = () => { db = req.result; fin(db); };
        req.onerror = () => fin(null);
        req.onblocked = () => fin(null);
      } catch (e) { fin(null); }
    });
  }

  const tx = (mode) => db.transaction(STORE, mode).objectStore(STORE);

  async function dataUrlToBlob(dataUrl) {
    const s = String(dataUrl || '');
    try {
      const res = await fetch(s);
      return await res.blob();
    } catch (e) {
      const comma = s.indexOf(',');
      if (comma < 0) throw new Error('无效 dataURL');
      const mime = (s.slice(0, comma).match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
      const bin = atob(s.slice(comma + 1));
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return new Blob([u8], { type: mime });
    }
  }
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }

  async function init() {
    const d = await openDB();
    if (!d) return [];
    const all = await new Promise((resolve) => {
      const req = tx('readonly').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
    cache.clear();
    await Promise.all(all.map(async (a) => {
      if (a.blob && !a.dataUrl) {
        try { a.dataUrl = await blobToDataUrl(a.blob); } catch (e) { a.dataUrl = ''; }
      }
      cache.set(a.path, a);
    }));
    emit();
    return all;
  }

  const get = (path) => cache.get(path) || null;
  const list = () => Array.from(cache.values()).sort((a, b) => a.path.localeCompare(b.path));

  /* 资源包内相对路径清理：禁止 .. / 盘符 / 绝对路径 */
  function safeRelPath(p) {
    const parts = [];
    String(p || '')
      .replace(/\\/g, '/')
      .replace(/^[A-Za-z]:/, '')
      .split('/')
      .forEach((seg) => {
        if (!seg || seg === '.') return;
        if (seg === '..') { parts.pop(); return; }
        parts.push(seg);
      });
    return parts.join('/');
  }

  async function hashOf(dataUrl) {
    try {
      const res = await fetch(dataUrl);
      const buf = await res.arrayBuffer();
      if (window.crypto && crypto.subtle) {
        const d = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(d)).slice(0, 10).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) { /* fallback */ }
    let h = 5381;
    const s = String(dataUrl || '');
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(16);
  }

  async function put(asset) {
    const hash = asset.hash || await hashOf(asset.dataUrl || '');
    // 保留调用方给的路径：界面里是按路径引用素材的，同内容也不能擅自改名
    const path = asset.path;
    let blob = asset.blob || null;
    let dataUrl = asset.dataUrl || '';
    if (!blob && dataUrl) { try { blob = await dataUrlToBlob(dataUrl); } catch (e) { blob = null; } }
    if (!dataUrl && blob) { try { dataUrl = await blobToDataUrl(blob); } catch (e) { dataUrl = ''; } }
    const meta = {
      path,
      name: asset.name || String(path).split('/').pop(),
      w: asset.w || 0,
      h: asset.h || 0,
      font: !!asset.font,
      hash,
      tags: Array.isArray(asset.tags) ? asset.tags.slice() : [],
      added: asset.added || Date.now(),
      project: (DC.S.project && DC.S.project.name) || ''
    };
    const a = Object.assign({}, meta, { dataUrl, blob: blob || undefined });
    cache.set(a.path, a);
    if (db) {
      let err = null;
      const rec = blob ? Object.assign({}, meta, { blob }) : Object.assign({}, meta, { dataUrl });
      await new Promise((res) => {
        const r = tx('readwrite').put(rec);
        r.onsuccess = res;
        r.onerror = () => { err = r.error; res(); };
      });
      if (err) {
        cache.delete(a.path);
        const msg = '资源库写入失败（存储空间可能不足）：' + a.path;
        if (DC.diag && DC.diag.push) DC.diag.push('storage', msg);
        if (DC.toast) DC.toast(msg, 'err');
        throw err;
      }
    }
    emit();
    return a;
  }

  async function push(paths) {
    await init();
    let n = 0;
    for (const p of (paths || [])) {
      const a = DC.assets.get(p);
      if (!a) continue;
      await put(a);
      n++;
    }
    return n;
  }

  async function pull(paths) {
    await init();
    let n = 0;
    for (const p of (paths || [])) {
      const a = cache.get(p);
      if (!a) continue;
      await DC.assets.put({ path: a.path, name: a.name, dataUrl: a.dataUrl, w: a.w, h: a.h, font: a.font, added: a.added });
      n++;
    }
    return n;
  }

  async function remove(path) {
    cache.delete(path);
    if (db) {
      await new Promise((res) => {
        const r = tx('readwrite').delete(path);
        r.onsuccess = res; r.onerror = res;
      });
    }
    emit();
  }

  async function dataUrlToBytes(dataUrl) {
    const res = await fetch(dataUrl);
    return new Uint8Array(await res.arrayBuffer());
  }
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }

  async function exportZip() {
    await init();
    const items = list();
    if (!items.length) throw new Error('全局库是空的');
    const files = [];
    const manifest = [];
    for (const a of items) {
      const path = safeRelPath(a.path);
      if (!path) continue;
      const bytes = await dataUrlToBytes(a.dataUrl);
      files.push({ name: '材质/' + path, data: bytes });
      manifest.push({ path, w: a.w, h: a.h, font: a.font, project: a.project, hash: a.hash || '', tags: a.tags || [] });
    }
    files.push({
      name: 'manifest.json',
      data: new TextEncoder().encode(JSON.stringify({ v: 1, app: 'DragonCore UI Studio', items: manifest }, null, 1))
    });
    const blob = DC.io.makeZip(files);
    const name = 'DragonCore-资源包-' + new Date().toISOString().slice(0, 10) + '.zip';
    if (window.electronAPI && window.electronAPI.saveFile) {
      const b64 = await blobToBase64(blob);
      const r = await window.electronAPI.saveFile({
        title: '导出资源包', defaultPath: name, base64: b64,
        filters: [{ name: 'ZIP 资源包', extensions: ['zip'] }]
      });
      if (r.ok) DC.toast('资源包已导出：' + r.path, 'ok');
      else if (r.error) DC.toast('导出失败：' + r.error, 'err');
    } else {
      DC.io.download(name, blob);
      DC.toast('资源包已导出', 'ok');
    }
    return items.length;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前环境不支持解压 deflate，请用本工具重新导出资源包');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function findEOCD(buf, dv) {
    const min = Math.max(0, buf.length - 22 - 65535);
    for (let i = buf.length - 22; i >= min; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) return i;
    }
    return -1;
  }

  function u64(dv, off) {
    try { return Number(dv.getBigUint64(off, true)); } catch (e) { return 0; }
  }

  function zip64Extra(extra) {
    const out = {};
    let p = 0;
    while (p + 4 <= extra.length) {
      const id = extra[p] | (extra[p + 1] << 8);
      const len = extra[p + 2] | (extra[p + 3] << 8);
      const body = extra.subarray(p + 4, p + 4 + len);
      if (id === 0x0001) {
        let q = 0;
        const read = () => {
          if (q + 8 > body.length) return undefined;
          const v = Number(new DataView(body.buffer, body.byteOffset + q, 8).getBigUint64(0, true));
          q += 8;
          return v;
        };
        out.usize = read();
        out.csize = read();
        out.offset = read();
      }
      p += 4 + len;
    }
    return out;
  }

  /* 资源包导入安全上限：防止 ZIP 炸弹把渲染进程内存撑爆 */
  const ZIP_LIMITS = { maxEntries: 20000, maxEntrySize: 256 * 1024 * 1024, maxTotalSize: 1024 * 1024 * 1024 };

  function checkEntrySize(usize, total, name) {
    if (usize > ZIP_LIMITS.maxEntrySize) throw new Error('资源包内文件过大：' + name);
    if (total + usize > ZIP_LIMITS.maxTotalSize) throw new Error('资源包解压总大小超过上限，请检查是否被恶意构造');
  }

  async function readCentral(buf, dv, eocd) {
    let count = dv.getUint16(eocd + 10, true);
    let cdOff = dv.getUint32(eocd + 16, true);
    // ZIP64 EOCD locator
    const loc = eocd - 20;
    if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
      const zoff = u64(dv, loc + 8);
      if (zoff && zoff + 56 <= buf.length && dv.getUint32(zoff, true) === 0x06064b50) {
        count = u64(dv, zoff + 32);
        cdOff = u64(dv, zoff + 48);
      }
    }
    if (!count || cdOff >= buf.length) return [];
    if (count > ZIP_LIMITS.maxEntries) throw new Error('ZIP 条目数量超过上限（' + count + '），请检查资源包');
    const out = [];
    let total = 0;
    let p = cdOff;
    for (let i = 0; i < count; i++) {
      if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) return [];
      const method = dv.getUint16(p + 10, true);
      let csize = dv.getUint32(p + 20, true);
      let usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true);
      const elen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      let lho = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nlen));
      const extra = buf.subarray(p + 46 + nlen, p + 46 + nlen + elen);
      if (csize === 0xffffffff || usize === 0xffffffff || lho === 0xffffffff) {
        const z = zip64Extra(extra);
        if (z.csize !== undefined) csize = z.csize;
        if (z.usize !== undefined) usize = z.usize;
        if (z.offset !== undefined) lho = z.offset;
      }
      if (lho + 30 > buf.length) return [];
      const lnlen = dv.getUint16(lho + 26, true);
      const lelen = dv.getUint16(lho + 28, true);
      const start = lho + 30 + lnlen + lelen;
      checkEntrySize(usize, total, name);
      let data = buf.subarray(start, start + csize);
      if (method === 8) data = await inflateRaw(data);
      else if (method !== 0) throw new Error('资源包使用了不支持的压缩格式（method=' + method + '）');
      if (data.length > ZIP_LIMITS.maxEntrySize) throw new Error('资源包内文件解压后过大：' + name);
      total += data.length;
      out.push({ name, data });
      p += 46 + nlen + elen + clen;
    }
    return out;
  }

  /* 读取 ZIP：优先中央目录（支持 data descriptor / ZIP64 尺寸），
     没有中央目录时退回顺序读本地头（兼容精简测试包）。 */
  async function readZip(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const dv = new DataView(buf.buffer);
    const eocd = findEOCD(buf, dv);
    if (eocd >= 0) {
      try {
        const list = await readCentral(buf, dv, eocd);
        if (list.length) return list;
      } catch (e) { /* 中央目录损坏时继续尝试本地头 */ }
    }
    const out = [];
    let off = 0;
    let total = 0;
    while (off + 30 <= buf.length) {
      if (dv.getUint32(off, true) !== 0x04034b50) break;
      if (out.length >= ZIP_LIMITS.maxEntries) throw new Error('ZIP 条目数量超过上限，请检查资源包');
      const flag = dv.getUint16(off + 6, true);
      const method = dv.getUint16(off + 8, true);
      const csize = dv.getUint32(off + 18, true);
      const usize = dv.getUint32(off + 22, true);
      if (flag & 0x08) throw new Error('该 ZIP 使用了流式 data descriptor，请用压缩工具重新保存后再导入');
      const nlen = dv.getUint16(off + 26, true);
      const elen = dv.getUint16(off + 28, true);
      const name = new TextDecoder().decode(buf.subarray(off + 30, off + 30 + nlen));
      const start = off + 30 + nlen + elen;
      checkEntrySize(usize, total, name);
      let data = buf.subarray(start, start + csize);
      if (method === 8) data = await inflateRaw(data);
      else if (method !== 0) throw new Error('资源包使用了不支持的压缩格式（method=' + method + '）');
      if (data.length > ZIP_LIMITS.maxEntrySize) throw new Error('资源包内文件解压后过大：' + name);
      total += data.length;
      out.push({ name, data });
      off = start + csize;
    }
    return out;
  }

  function bytesToDataUrl(bytes, mime) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return 'data:' + (mime || 'application/octet-stream') + ';base64,' + btoa(bin);
  }

  function mimeOf(name) {
    const e = String(name).toLowerCase().split('.').pop();
    return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' }[e] || 'application/octet-stream';
  }

  async function importZip(file) {
    await init();
    const entries = await readZip(file);
    let n = 0;
    for (const e of entries) {
      if (/\/$/.test(e.name) || /manifest\.json$/i.test(e.name)) continue;
      const path = safeRelPath(e.name.replace(/^材质\//, ''));
      if (!path) continue;
      const font = DC.assets.isFontName(path);
      if (!font && !/\.(png|jpe?g|gif|webp)$/i.test(path)) continue;
      const dataUrl = bytesToDataUrl(e.data, mimeOf(path));
      let w = 0, h = 0;
      if (!font) {
        try { const sz = await DC.assets.imageSize(dataUrl); w = sz.w; h = sz.h; } catch (err) { /* ignore */ }
      }
      const asset = { path, name: path.split('/').pop(), dataUrl, w, h, font, added: Date.now() };
      await put(asset);
      await DC.assets.put(asset);
      n++;
    }
    return n;
  }

  async function importFiles(files) {
    await init();
    let n = 0;
    for (const f of Array.from(files || [])) {
      try {
        const a = await DC.assets.addFile(f);
        await put(a);
        n++;
      } catch (e) { /* 跳过不支持的文件 */ }
    }
    return n;
  }

  const findByHash = (hash) => Array.from(cache.values()).find((a) => a.hash === hash) || null;

  async function setTags(path, tags) {
    const a = cache.get(path);
    if (!a) return false;
    a.tags = Array.isArray(tags) ? tags : [];
    if (db) {
      await new Promise((res) => { const r = tx('readwrite').put(a); r.onsuccess = r.onerror = res; });
    }
    emit();
    return true;
  }

  DC.library = { init, list, get, findByHash, put, push, pull, remove, setTags, exportZip, importZip, importFiles, readZip, hashOf, onChange, clearCache: () => cache.clear() };
})();
