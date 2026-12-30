/* ===========================================================
   assets.js — 素材库（IndexedDB 持久化，按项目隔离）
   存储键：projectId::path；对外仍用 path，活动项目由 setProject 切换。
   旧版全局素材在升级时归入 legacy，项目迁移后再改归属。
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});

  const DB_NAME = 'dragoncore-studio';
  const OLD_STORE = 'assets';
  const STORE = 'assets3';
  const DB_VER = 3;
  let db = null;
  let active = 'legacy';
  const cache = new Map();      // key(projectId::path) -> asset
  let assetUndo = null;         // 上一次素材操作的备份（当前项目素材 + 文档/共享层快照）
  /* 已完整加载 dataUrl 的项目；其它项目只保留元数据，打开时再按需加载 */
  const fullLoaded = new Set();
  const listeners = [];
  const onChange = (fn) => listeners.push(fn);
  const emit = () => listeners.forEach((f) => {
    try { f(); } catch (e) { diag('ui', '素材变更监听器执行失败', e); }
  });

  const keyOf = (pid, path) => (pid || 'legacy') + '::' + path;

  /* 素材操作的一步撤销：快照当前项目全部素材（含 Blob 引用）+ store 文档/共享层快照。
     与文档撤销栈分开，只保留最近一次素材操作，避免误撤手工编辑。 */
  function beginAssetOp(label) {
    try {
      const assets = Array.from(cache.values()).filter((a) => a.projectId === active)
        .map((a) => Object.assign({}, a, { tags: Array.isArray(a.tags) ? a.tags.slice() : [] }));
      let docs = null;
      try { docs = (DC.store && typeof DC.store.snapshot === 'function') ? DC.store.snapshot() : null; } catch (e) { docs = null; }
      assetUndo = { pid: active, label: String(label || '素材操作'), assets: assets, docs: docs };
    } catch (e) { assetUndo = null; }
  }
  const undoLabel = () => (assetUndo && assetUndo.pid === active ? assetUndo.label : '');
  async function undoAssetOp() {
    const b = assetUndo;
    if (!b) throw new Error('没有可撤销的素材操作');
    if (b.pid !== active) throw new Error('只能撤销当前项目的素材操作');
    const current = Array.from(cache.values()).filter((a) => a.projectId === active);
    for (const a of current) {
      try { await write((store) => store.delete(a.key), '素材撤销删除当前记录失败：' + a.path, false); } catch (e) { /* continue */ }
      cache.delete(a.key);
    }
    for (const rec of b.assets) {
      const stored = Object.assign({}, rec);
      if (stored.blob) delete stored.dataUrl;
      try { await write((store) => store.put(stored), '素材撤销写入备份失败：' + rec.path, false); cache.set(rec.key, rec); } catch (e) { /* continue */ }
    }
    fullLoaded.add(active);
    assetUndo = null;
    emit();
    try {
      if (DC.store && typeof DC.store.restore === 'function' && b.docs) DC.store.restore(b.docs);
      if (DC.render && DC.render.invalidateInner) DC.render.invalidateInner();
      if (DC.app && DC.app.refreshAll) DC.app.refreshAll();
    } catch (e) { diag('assets', '素材撤销后刷新界面失败', e); }
    return { label: b.label, restored: b.assets.length };
  }

  const errText = (e) => (e && e.message) || String(e || '未知错误');
  const diag = (type, msg, e) => {
    if (DC.diag && DC.diag.push) DC.diag.push(type, msg, e && e.stack);
  };
  const storageError = (msg, e, notify) => {
    diag('storage', msg, e);
    if (notify !== false && DC.toast) DC.toast(msg, 'err');
    return e && typeof e === 'object' ? e : new Error(msg);
  };

  /* 单请求写操作只在 transaction complete 后成功；request error / abort 都不能被吞掉。 */
  function write(operation, label, notify) {
    if (!db) return Promise.reject(storageError(label + '：本地存储不可用', null, notify));
    return new Promise((resolve, reject) => {
      let transaction, request;
      try {
        transaction = db.transaction(STORE, 'readwrite');
        request = operation(transaction.objectStore(STORE));
      } catch (e) {
        if (transaction) { try { transaction.abort(); } catch (_) { /* 尚未创建或已结束 */ } }
        reject(storageError(label + '：' + errText(e), e, notify));
        return;
      }
      let settled = false;
      let requestDone = false;
      let requestError = null;
      const fail = (e) => {
        if (settled) return;
        settled = true;
        reject(storageError(label + '：' + errText(e || requestError || transaction.error), e || requestError || transaction.error, notify));
        try { transaction.abort(); } catch (_) { /* 已中止或已完成 */ }
      };
      transaction.oncomplete = () => {
        if (settled) return;
        if (!requestDone) { fail(new Error('写入事务完成但请求未成功')); return; }
        settled = true;
        resolve(request.result);
      };
      transaction.onerror = () => fail(requestError || transaction.error || new Error('写入事务错误'));
      transaction.onabort = () => fail(transaction.error || new Error('写入事务已中止'));
      request.onsuccess = () => { requestDone = true; };
      request.onerror = () => {
        requestError = request.error || transaction.error || new Error('写入请求失败');
        fail(requestError);
      };
    });
  }

  function open() {
    return new Promise((resolve) => {
      if (db) return resolve(db);
      if (!window.indexedDB) return resolve(null);
      let done = false;
      let openTimer = 0;
      const fin = (v) => {
        if (done) return;
        done = true;
        clearTimeout(openTimer);
        resolve(v);
      };
      openTimer = setTimeout(() => {
        diag('assets', '素材库 IndexedDB 打开超时', new Error('打开请求 3 秒内未完成'));
        fin(null);
      }, 3000);
      try {
        const req = indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'key' });
          // 旧版全局素材 → legacy 项目
          if (d.objectStoreNames.contains(OLD_STORE)) {
            try {
              const trans = req.transaction;
              const old = trans.objectStore(OLD_STORE);
              const dst = trans.objectStore(STORE);
              const cur = old.openCursor();
              cur.onsuccess = (e) => {
                const c = e.target.result;
                if (!c) return;
                const a = c.value || {};
                if (a.path) dst.put(Object.assign({}, a, { key: keyOf('legacy', a.path), projectId: 'legacy' }));
                c.continue();
              };
              cur.onerror = () => diag('assets', '读取旧版素材失败，升级未完成', cur.error);
            } catch (err) { diag('assets', '旧版素材升级失败，打开继续', err); }
          }
        };
        req.onsuccess = () => { db = req.result; fin(db); };
        req.onerror = () => { diag('assets', '素材库 IndexedDB 打开失败', req.error); fin(null); };
        req.onblocked = () => { diag('assets', '素材库 IndexedDB 升级被阻塞', new Error('另一个窗口正在升级素材库')); fin(null); };
      } catch (e) { diag('assets', '素材库 IndexedDB 打开异常', e); fin(null); }
    });
  }

  function tx(mode) {
    return db.transaction(STORE, mode).objectStore(STORE);
  }

  async function init() {
    const d = await open();
    if (!d) {
      storageError('素材库本地存储不可用，素材改动可能无法保存');
      return [];
    }
    // 只取 key（不读 dataURL），非当前项目只保留路径元数据
    return new Promise((resolve) => {
      const req = tx('readonly').getAllKeys();
      req.onsuccess = async () => {
        const keys = Array.from(req.result || []);
        cache.clear();
        fullLoaded.clear();
        keys.forEach((k) => {
          const s = String(k);
          const i = s.indexOf('::');
          const pid = i >= 0 ? s.slice(0, i) : 'legacy';
          const path = i >= 0 ? s.slice(i + 2) : s;
          cache.set(k, {
            key: k, projectId: pid, path,
            name: path.split('/').pop(),
            dataUrl: '', w: 0, h: 0, font: isFontName(path), _lazy: true
          });
        });
        try {
          await ensureProject('legacy');
          if (active && active !== 'legacy') await ensureProject(active);
        } catch (e) { diag('assets', '素材项目初始化失败，不影响其他项目读取', e); }
        emit();
        resolve(keys);
      };
      req.onerror = () => {
        const msg = '读取素材库索引失败，素材列表可能不完整';
        diag('assets', msg, req.error);
        if (DC.toast) DC.toast(msg, 'err');
        resolve([]);
      };
    });
  }

  /* Blob ↔ dataURL（底层用 Blob 存，界面渲染仍用 dataURL） */
  async function dataUrlToBlob(dataUrl) {
    const s = String(dataUrl || '');
    try {
      // 交给浏览器解码，避免 atob 在大图时额外复制一份巨字符串
      const res = await fetch(s);
      return await res.blob();
    } catch (e) {
      const comma = s.indexOf(',');
      if (comma < 0) throw new Error('无效 dataURL');
      const head = s.slice(0, comma);
      const b64 = s.slice(comma + 1);
      const mime = (head.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
      const bin = atob(b64);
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

  async function sha256OfBlob(blob) {
    try {
      if (blob && blob.arrayBuffer && window.crypto && crypto.subtle) {
        const buf = await blob.arrayBuffer();
        const dig = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(dig)).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) { diag('assets', '素材哈希计算失败', e); }
    return '';
  }
  async function hashOfDataUrl(dataUrl) {
    try { return await sha256OfBlob(await dataUrlToBlob(dataUrl)); } catch (e) { return ''; }
  }

  /* 按项目把 dataUrl 真正读进内存（打开项目 / 跨项目复制 / 导出时调用） */
  async function ensureProject(pid) {
    if (!db || !pid || fullLoaded.has(pid)) return 0;
    const range = (typeof IDBKeyRange !== 'undefined')
      ? IDBKeyRange.bound(pid + '::', pid + '::\uffff')
      : null;
    const records = await new Promise((res, rej) => {
      const req = range ? tx('readonly').getAll(range) : tx('readonly').getAll();
      req.onsuccess = () => res(req.result || []);
      req.onerror = () => {
        diag('assets', '按项目读取素材失败：' + pid, req.error);
        rej(req.error || new Error('读取素材失败'));
      };
      if (req.transaction) req.transaction.onabort = () => {
        const e = req.transaction.error || new Error('读取素材事务已中止');
        diag('assets', '按项目读取素材失败：' + pid, e);
        rej(e);
      };
    });
    let n = 0;
    // 并行转换，避免素材多的项目逐个 FileReader 卡住
    await Promise.all(records.map(async (a) => {
      if (!a.key) a.key = keyOf(a.projectId || pid, a.path);
      if (a.blob && !a.dataUrl) {
        try { a.dataUrl = await blobToDataUrl(a.blob); } catch (e) {
          a.dataUrl = '';
          diag('assets', '素材读取失败：' + (a.path || a.key || ''), e);
        }
      }
      cache.set(a.key, a);
      n++;
    }));
    fullLoaded.add(pid);
    emit();
    return n;
  }

  async function setProject(pid) {
    active = pid || 'legacy';
    if (pid) await ensureProject(pid);
    emit();
    return active;
  }
  const projectId = () => active;

  function imageSize(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve({ w: 0, h: 0 });
      img.src = dataUrl;
    });
  }

  function readFile(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = reject;
      fr.readAsDataURL(file);
    });
  }

  const FONT_RE = /\.(ttf|otf|woff2?)$/i;
  const isFontName = (n) => FONT_RE.test(String(n || ''));

  async function addFile(file, pathOverride) {
    const font = isFontName(file.name);
    if (!font && !/^image\//.test(file.type)) throw new Error('只支持图片，或 ttf / otf / woff 字体');
    const dataUrl = await readFile(file);
    const path = pathOverride || file.name.replace(/\s+/g, '_');
    const size = font ? { w: 0, h: 0 } : await imageSize(dataUrl);
    const asset = { path, name: path.split('/').pop(), dataUrl, w: size.w, h: size.h, font, added: Date.now(), projectId: active, mime: file.type || '' };
    return put(asset);
  }

  /* 直接写入一个已构造好的素材；asset.projectId 优先，否则写活动项目。
     底层优先存 Blob（体积比 base64 dataURL 小约 1/4），内存里仍保留 dataUrl 供渲染。 */
  async function put(asset) {
    if (!asset || !asset.path || (!asset.dataUrl && !asset.blob)) throw new Error('素材数据不完整');
    const pid = asset.projectId || active;
    let blob = asset.blob || null;
    let dataUrl = asset.dataUrl || '';
    if (!blob && dataUrl) {
      try { blob = await dataUrlToBlob(dataUrl); }
      catch (e) { blob = null; diag('assets', '素材转为 Blob 失败，退回 dataURL 存储：' + asset.path, e); }
    }
    if (!dataUrl && blob) {
      try { dataUrl = await blobToDataUrl(blob); }
      catch (e) { dataUrl = ''; diag('assets', '素材 Blob 预览转换失败：' + asset.path, e); }
    }
    const existing = cache.get(keyOf(pid, asset.path));
    let hash = asset.hash || '';
    if (!hash) {
      hash = blob ? await sha256OfBlob(blob) : await hashOfDataUrl(dataUrl);
    }
    const meta = {
      key: keyOf(pid, asset.path),
      projectId: pid,
      path: asset.path,
      name: asset.name || String(asset.path).split('/').pop(),
      w: asset.w || 0,
      h: asset.h || 0,
      font: !!asset.font || isFontName(asset.path),
      hash: hash || '',
      bytes: Number(asset.bytes) || (blob && blob.size) || (asset.dataUrl ? Math.round(String(asset.dataUrl).length * 0.75) : 0),
      mime: asset.mime || (blob && blob.type) || '',
      tags: Array.isArray(asset.tags) ? asset.tags.slice() : (existing && Array.isArray(existing.tags) ? existing.tags.slice() : []),
      favorite: asset.favorite !== undefined ? !!asset.favorite : !!(existing && existing.favorite),
      added: asset.added || (existing && existing.added) || Date.now(),
      updated: Date.now(),
      trash: asset.trash !== undefined ? asset.trash : 0
    };
    const a = Object.assign({}, meta, { dataUrl, blob: blob || undefined });
    if (db) {
      const rec = blob ? Object.assign({}, meta, { blob }) : Object.assign({}, meta, { dataUrl });
      await write((store) => store.put(rec), '素材写入失败（存储空间可能不足）：' + a.path);
    } else {
      throw storageError('素材写入失败：本地存储不可用（' + a.path + '）');
    }
    cache.set(a.key, a);
    emit();
    return a;
  }

  async function remove(path, opts) {
    if (!(opts && opts.noBackup)) beginAssetOp('删除素材 ' + path);
    return removeByKey(keyOf(active, path));
  }

  async function removeByKey(key) {
    if (!db) throw storageError('素材删除失败：本地存储不可用（' + key + '）');
    await write((store) => store.delete(key), '素材删除失败：' + key);
    cache.delete(key);
    emit();
  }

  async function clear() {
    beginAssetOp('清空素材库');
    const keys = Array.from(cache.values()).filter((a) => a.projectId === active).map((a) => a.key);
    if (!db) throw storageError('清空素材失败：本地存储不可用');
    if (db && keys.length) {
      await new Promise((resolve, reject) => {
        let transaction;
        try {
          transaction = db.transaction(STORE, 'readwrite');
          const store = transaction.objectStore(STORE);
          let pending = keys.length;
          let requestError = null;
          let settled = false;
          const fail = (e) => {
            if (settled) return;
            settled = true;
            reject(storageError('清空素材失败：' + errText(e || requestError || transaction.error), e || requestError || transaction.error));
            try { transaction.abort(); } catch (_) { /* 已中止或已完成 */ }
          };
          transaction.oncomplete = () => {
            if (settled) return;
            if (pending) { fail(new Error('清空事务完成但仍有删除请求')); return; }
            settled = true;
            resolve();
          };
          transaction.onerror = () => fail(requestError || transaction.error || new Error('清空事务错误'));
          transaction.onabort = () => fail(transaction.error || new Error('清空事务已中止'));
          keys.forEach((k) => {
            const r = store.delete(k);
            r.onsuccess = () => { pending--; };
            r.onerror = () => {
              requestError = r.error || transaction.error || new Error('删除素材请求失败');
              fail(requestError);
            };
          });
        } catch (e) {
          if (transaction) { try { transaction.abort(); } catch (_) { /* 尚未创建或已结束 */ } }
          reject(storageError('清空素材失败：' + errText(e), e));
        }
      });
    }
    keys.forEach((k) => cache.delete(k));
    emit();
  }

  const get = (path) => (path ? cache.get(keyOf(active, path)) || null : null);
  /* 诊断/测试：直接读 IndexedDB 原始记录（确认底层是 Blob 还是 dataURL） */
  function rawRecord(path) {
    if (!db) return Promise.resolve(null);
    return new Promise((res) => {
      const r = tx('readonly').get(keyOf(active, path));
      r.onsuccess = () => res(r.result || null);
      r.onerror = () => {
        diag('assets', '读取素材原始记录失败：' + path, r.error);
        res(null);
      };
    });
  }
  const listFor = (pid) => Array.from(cache.values())
    .filter((a) => a.projectId === (pid || active) && !a.trash)
    .sort((a, b) => a.path.localeCompare(b.path));
  const listTrashFor = (pid) => Array.from(cache.values())
    .filter((a) => a.projectId === (pid || active) && a.trash)
    .sort((a, b) => (b.trash || 0) - (a.trash || 0));
  const list = () => listFor(active);
  const listTrash = () => listTrashFor(active);
  const url = (path) => { const a = get(path); return a ? a.dataUrl : null; };
  const findByHash = (hash, pid) => (hash ? listFor(pid).find((a) => a.hash === hash) || null : null);

  /* 递归替换项目里的素材路径引用（界面组件、画布背景/参考图、共享层）。 */
  function rewriteRefs(oldPath, newPath) {
    if (!oldPath || !newPath || oldPath === newPath) return 0;
    let hits = 0;
    const seen = new WeakSet();
    const walk = (val) => {
      if (typeof val === 'string') {
        if (val === oldPath) { hits++; return newPath; }
        /* 动态表达式/字符串拼接里的素材路径（如 "条件 ? 'a.png' : 'b.png'"）也一并重链 */
        if (val.indexOf(oldPath) >= 0) { hits++; return val.split(oldPath).join(newPath); }
        return val;
      }
      if (!val || typeof val !== 'object') return val;
      if (seen.has(val)) return val;
      seen.add(val);
      if (Array.isArray(val)) { for (let i = 0; i < val.length; i++) val[i] = walk(val[i]); return val; }
      Object.keys(val).forEach((k) => {
        if (k === 'id' || k === 'key' || k === 'projectId' || k === 'dataUrl' || k === 'blob') return;
        const nv = walk(val[k]);
        if (nv !== val[k]) val[k] = nv;
      });
      return val;
    };
    const apply = () => {
      try {
        const docs = DC.store && DC.store.docList ? DC.store.docList() : [];
        docs.forEach((d) => walk(d));
        const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
        if (p) {
          ['settings', 'constants', 'theme', 'tokens', 'fonts', 'funcLib', 'sharedSlots', 'slotRegistry', 'slotScript'].forEach((k) => {
            if (p[k] && typeof p[k] === 'object') walk(p[k]);
          });
        }
      } catch (e) { diag('assets', '素材引用重链失败', e); }
    };
    try {
      if (DC.store && typeof DC.store.transaction === 'function') {
        DC.store.transaction(apply, '素材引用重链 ' + oldPath + ' → ' + newPath);
        if (DC.autosave) DC.autosave();
      } else apply();
    } catch (e) { apply(); diag('assets', '素材引用重链事务失败，已直接改写', e); }
    return hits;
  }

  function cleanRelPath(raw) {
    let p = String(raw === undefined || raw === null ? '' : raw).trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
    if (!p || p.split('/').some((seg) => seg === '..' || seg === '.')) throw new Error('素材路径不合法：' + raw);
    if (/[\u0000-\u001f<>:"|?*]/.test(p)) throw new Error('素材路径包含非法字符：' + raw);
    return p;
  }
  const recForStore = (a) => {
    const r = Object.assign({}, a);
    if (r.blob) delete r.dataUrl;
    return r;
  };

  /* 重命名/移动素材：写入新路径 → 删旧记录 → 全项目重写引用。失败时保留原记录。 */
  async function rename(oldPath, newPath, opts) {
    const from = cleanRelPath(oldPath);
    const to = cleanRelPath(newPath);
    const a = get(from);
    if (!a) throw new Error('素材不存在：' + from);
    if (from === to) return { path: to, from, changed: 0 };
    if (get(to) && !(opts && opts.overwrite)) throw new Error('目标路径已有素材：' + to + '（传 overwrite=true 可覆盖）');
    if (!(opts && opts.noBackup)) beginAssetOp('重命名素材 ' + from + ' → ' + to);
    const next = Object.assign({}, a, { path: to, name: to.split('/').pop(), key: keyOf(active, to), updated: Date.now(), trash: 0 });
    await put(next);
    await removeByKey(a.key);
    let hits = 0;
    try { hits = rewriteRefs(from, to); } catch (e) { diag('assets', '素材改名后引用同步失败：' + from + ' → ' + to, e); }
    try {
      if (DC.render && DC.render.invalidateInner) DC.render.invalidateInner();
      if (DC.app && DC.app.refreshAll) DC.app.refreshAll();
    } catch (e) { /* ignore */ }
    return { path: to, from, changed: hits };
  }
  async function move(path, folder) {
    const f = String(folder || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const base = cleanRelPath(path).split('/').pop();
    return rename(path, (f ? f + '/' : '') + base);
  }

  async function trash(path, opts) {
    const a = get(path);
    if (!a) throw new Error('素材不存在：' + path);
    if (!(opts && opts.noBackup)) beginAssetOp('移入回收站 ' + path);
    const when = Date.now();
    await write((store) => store.put(Object.assign(recForStore(a), { trash: when, updated: when })), '素材移入回收站失败：' + path);
    a.trash = when; a.updated = when;
    emit();
    return { path: a.path, trash: when };
  }
  async function restore(path, opts) {
    const a = get(path);
    if (!a) throw new Error('素材不存在：' + path);
    if (!a.trash) return { path: a.path, restored: false };
    if (!(opts && opts.noBackup)) beginAssetOp('恢复素材 ' + path);
    await write((store) => store.put(Object.assign(recForStore(a), { trash: 0, updated: Date.now() })), '恢复素材失败：' + path);
    a.trash = 0; a.updated = Date.now();
    emit();
    return { path: a.path, restored: true };
  }
  async function purgeTrash() {
    beginAssetOp('清空回收站');
    let n = 0;
    for (const a of listTrashFor(active).slice()) { await removeByKey(a.key); n++; }
    return n;
  }
  async function trashMany(paths) {
    beginAssetOp('批量移入回收站');
    let n = 0;
    for (const raw of (paths || [])) {
      try { await trash(raw, { noBackup: true }); n++; } catch (e) { /* ignore */ }
    }
    return n;
  }
  function duplicates(pid) {
    const all = listFor(pid);
    const groups = new Map();
    all.forEach((a) => {
      const key = a.hash || ((a.dataUrl ? (a.dataUrl.length + '|' + a.dataUrl.slice(0, 100) + '|' + a.dataUrl.slice(-80)) : '') || (a.path + '#' + a.added));
      if (!a.hash && !a.dataUrl) return;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(a);
    });
    return Array.from(groups.values()).filter((g) => g.length > 1);
  }
  async function mergeDuplicates(paths, keepPath) {
    const keep = cleanRelPath(keepPath);
    if (!get(keep)) throw new Error('保留的素材不存在：' + keep);
    beginAssetOp('合并重复素材 → ' + keep);
    let changed = 0, removed = 0;
    for (const p of (paths || []).map(cleanRelPath)) {
      if (p === keep) continue;
      const a = get(p);
      if (!a) continue;
      changed += rewriteRefs(p, keep);
      await removeByKey(a.key);
      removed++;
    }
    try { if (DC.render && DC.render.invalidateInner) DC.render.invalidateInner(); if (DC.app && DC.app.refreshAll) DC.app.refreshAll(); } catch (e) { /* ignore */ }
    return { kept: keep, removed, references_rewritten: changed };
  }

  /* 素材引用索引：界面组件 + 画布背景/参考图。missing 也收进来，供素材中心/体检/工具复用。 */
  function usageIndex() {
    const byPath = {};
    const seen = new WeakSet();
    const add = (path, ref) => {
      const p = String(path || '').trim();
      if (!p || p.indexOf('方法') >= 0 || isColor(p)) return;
      if (!byPath[p]) byPath[p] = { count: 0, refs: [] };
      byPath[p].count++;
      if (byPath[p].refs.length < 30) byPath[p].refs.push(ref);
    };
    const docs = DC.store && DC.store.docList ? DC.store.docList() : [];
    docs.forEach((d) => {
      if (d.bgAsset) add(d.bgAsset, { docId: d.id, docName: d.name, compId: '', compName: '（画布背景）', prop: 'bgAsset' });
      if (d.refAsset) add(d.refAsset, { docId: d.id, docName: d.name, compId: '', compName: '（参考图）', prop: 'refAsset' });
      (d.comps || []).forEach((c) => {
        ['texture', 'textureHovered', 'font'].forEach((k) => {
          const v = c.p && c.p[k];
          if (typeof v === 'string' && v.trim()) add(v, { docId: d.id, docName: d.name, compId: c.id, compName: c.name, prop: k });
        });
      });
    });
    return byPath;
  }
  function missingAssets() {
    const idx = usageIndex();
    return Object.keys(idx).filter((p) => !get(p)).map((p) => ({ path: p, count: idx[p].count, refs: idx[p].refs }));
  }

  /* 旧版 legacy 素材改归迁移项目 */
  async function reassign(from, to) {
    const fromPid = from || 'legacy';
    const toPid = to || active;
    if (!db) throw storageError('素材迁移失败：本地存储不可用');
    await ensureProject(fromPid);
    let n = 0;
    let failed = 0;
    for (const a of Array.from(cache.values())) {
      if (a.projectId !== fromPid) continue;
      const b = Object.assign({}, a, { projectId: toPid, key: keyOf(toPid, a.path) });
      const cached = Object.assign({}, b);   // 缓存保留 dataUrl 供即时预览
      if (b.blob) delete b.dataUrl;          // 落盘只存 Blob，避免双份占用
      if (db) {
        // 先写新记录，成功后再删旧记录：写入失败时原素材仍在，不会丢。
        try {
          await write((store) => store.put(b), '素材迁移写入失败，保留原记录：' + a.path, false);
        } catch (e) {
          failed++;
          continue;
        }
        if (a.key !== b.key) {
          try {
            await write((store) => store.delete(a.key), '素材迁移删除旧记录失败：' + a.path, false);
          } catch (e) {
            // 新记录已写入，旧记录仍保留；不要更新缓存伪装成迁移完成。
            failed++;
            continue;
          }
        }
      }
      cache.delete(a.key);
      cache.set(b.key, cached);
      n++;
    }
    if (failed && DC.toast) DC.toast('素材迁移完成 ' + n + ' 个，' + failed + ' 个失败；原记录已尽量保留', 'warn');
    if (n) emit();
    return n;
  }

  /* 后台把历史 dataURL 记录迁成 Blob（只跑一次，失败下次再试） */
  async function migrateToBlob() {
    if (!db) return 0;
    const all = await new Promise((res) => {
      const req = tx('readonly').getAll();
      req.onsuccess = () => res(req.result || []);
      req.onerror = () => {
        diag('assets', '读取待迁移素材失败', req.error);
        res([]);
      };
    });
    let n = 0;
    for (const rec of all) {
      if (!rec || !rec.dataUrl || rec.blob) continue;
      try {
        const blob = await dataUrlToBlob(rec.dataUrl);
        const next = Object.assign({}, rec, { blob });
        delete next.dataUrl;
        try {
          await write((store) => store.put(next), '素材 Blob 迁移写入失败：' + rec.key, false);
        } catch (e) {
          // write() 已记录具体存储错误；本条保留原 dataURL，下轮再试。
          continue;
        }
        const c = cache.get(rec.key);
        if (c) c.blob = blob;
        n++;
      } catch (e) {
        diag('assets', '素材 Blob 迁移失败：' + (rec.key || rec.path || '未知素材'), e);
      }
    }
    if (n) emit();
    return n;
  }

  async function removeProject(pid) {
    const items = listFor(pid);
    for (const a of items) await removeByKey(a.key);
    fullLoaded.delete(pid);
    return items.length;
  }

  async function copyProject(from, to) {
    await ensureProject(from);
    const items = listFor(from);
    for (const a of items) {
      await put(Object.assign({}, a, { projectId: to, key: undefined }));
    }
    return items.length;
  }

  function isColor(v) {
    const m = /^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(,\s*(\d{1,3})\s*)?$/.exec(String(v || ''));
    if (!m) return false;
    /* 每段必须在 0~255：256,999,999 这类越界值不当纯色（导入体检会另行提示） */
    return [m[1], m[2], m[3], m[5]].every((x) => x === undefined || (parseInt(x, 10) <= 255));
  }

  /* ---------------- 材质包一键对齐 ----------------
     收集项目里引用了但素材库没有的贴图/字体路径，让用户选客户端材质包目录，
     主进程按路径（精确 → 后缀匹配）找到文件读回来入库。 */
  function missingProjectPaths(p) {
    const out = new Set();
    if (DC.launcher && DC.launcher.missingAssets) {
      DC.launcher.missingAssets(p).forEach((x) => out.add(x));
    } else {
      (p.order || []).forEach((id) => {
        const d = p.docs[id];
        if (!d) return;
        d.comps.forEach((c) => {
          ['texture', 'textureHovered'].forEach((k) => {
            const v = c.p[k];
            if (!v || typeof v !== 'string') return;
            if (isColor(v) || /方法\s*\./.test(v)) return;
            if (!get(v)) out.add(v);
          });
        });
      });
    }
    (p.order || []).forEach((id) => {
      const d = p.docs[id];
      if (!d) return;
      d.comps.forEach((c) => {
        const f = c.p.font;
        if (f && typeof f === 'string' && f.trim() && !get(f.trim())) out.add(f.trim());
      });
    });
    return Array.from(out);
  }

  const PACK_MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', bmp: 'image/bmp', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2'
  };

  /* opts 可注入 pickFolder / readPackAssets（探针与单测用）；默认走 electronAPI */
  async function importFromPack(opts) {
    const p = DC.projects && DC.projects.active();
    if (!p) { DC.toast('先打开一个项目再导入素材', 'err'); return; }
    const missing = missingProjectPaths(p);
    if (!missing.length) { DC.toast('项目引用的素材都已经入库了', 'ok'); return; }
    if (!window.electronAPI || !window.electronAPI.readPackAssets) {
      DC.toast('材质包导入需要在桌面版里使用', 'err');
      return;
    }
    const api = Object.assign({ pickFolder: window.electronAPI.pickFolder, readPackAssets: window.electronAPI.readPackAssets }, opts || {});
    const ok = await DC.confirm(
      '项目引用的素材里有 ' + missing.length + ' 个不在素材库：\n\n'
      + missing.slice(0, 5).map((x) => '· ' + x).join('\n') + (missing.length > 5 ? '\n· …等共 ' + missing.length + ' 个' : '')
      + '\n\n下一步选择客户端材质包里和 yml 路径对应的目录（比如 bag 文件夹的上级），\n编辑器会按路径自动找到并导入，画布立刻变成真实贴图。',
      { okText: '选目录' }
    );
    if (!ok) return;
    let pick;
    try { pick = await api.pickFolder({ title: '选择材质包根目录（yml 里路径的上级文件夹）' }); }
    catch (e) {
      const msg = '选择材质包目录失败：' + errText(e);
      diag('assets', msg, e);
      DC.toast(msg, 'err');
      return;
    }
    if (!pick || !pick.ok || !pick.path) return;
    DC.toast('正在扫描材质包…');
    let res;
    try { res = await api.readPackAssets({ dir: pick.path, files: missing }); }
    catch (e) {
      const msg = '读取材质包失败：' + errText(e);
      diag('assets', msg, e);
      DC.toast(msg, 'err');
      return;
    }
    if (!res || !res.ok) {
      const msg = '材质包读取失败：' + ((res && res.error) || '未知错误');
      diag('assets', msg);
      DC.toast(msg, 'err');
      return;
    }
    let n = 0;
    const fails = [];
    for (const f of res.files) {
      try {
        const ext = (f.path.split('.').pop() || '').toLowerCase();
        const dataUrl = 'data:' + (PACK_MIME[ext] || 'application/octet-stream') + ';base64,' + f.base64;
        const size = f.w ? { w: f.w, h: f.h } : (isFontName(f.path) ? { w: 0, h: 0 } : await imageSize(dataUrl));
        await put({
          path: f.path, name: f.path.split('/').pop(), dataUrl,
          w: size.w, h: size.h, font: isFontName(f.path), projectId: active
        });
        n++;
      } catch (e) {
        fails.push(f.path);
        diag('assets', '材质包素材导入失败：' + f.path, e);
      }
    }
    if (DC.render && DC.render.invalidateInner) {
      try { DC.render.invalidateInner(); } catch (e) { diag('ui', '素材导入后重绘失败', e); }
    }
    if (DC.app) {
      try { DC.app.refreshAll(); } catch (e) { diag('ui', '素材导入后刷新界面失败', e); }
    }
    if (fails.length) DC.toast('导入 ' + n + ' 个，' + fails.length + ' 个失败（格式、尺寸或存储异常，详见诊断）', 'warn');
    else if (res.missing.length) {
      DC.toast('已导入 ' + n + ' 个素材；' + res.missing.length + ' 个在材质包里没找到：' + res.missing.slice(0, 3).join('、') + (res.missing.length > 3 ? ' 等' : ''), 'warn');
    } else {
      DC.toast('已从材质包导入全部 ' + n + ' 个缺失素材，画布现在是真实贴图了', 'ok');
    }
  }

  DC.assets = {
    init, setProject, ensureProject, projectId, addFile, put, remove, clear, get, rawRecord, list, listFor, listTrash, url,
    rename, move, trash, trashMany, restore, purgeTrash, duplicates, mergeDuplicates, usageIndex, missingAssets, findByHash,
    hashOfDataUrl, rewriteRefs, cleanRelPath,
    beginAssetOp, undoAssetOp, assetUndoLabel: undoLabel,
    onChange, isColor, readFile, imageSize, isFontName, reassign, migrateToBlob, removeProject, copyProject,
    missingProjectPaths, importFromPack,
    isFont: (p) => { const a = get(p); return !!(a && a.font); }
  };
})();
