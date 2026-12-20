/* ===========================================================
   projectStore.js — 项目 / 配置文件（子项目）内核
   项目是顶层容器：配置文件、共享层、素材都归属项目。
   存储：IndexedDB 工作区；导出 .dcproj ZIP 由 io.js 负责。
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store;

  const DB_NAME = window.__DC_TEST_DB || 'dragoncore-projects';
  const DB_VER = 5;
  const PROJECTS = 'projects';
  const META = 'meta';
  const TEMPLATES = 'templates';
  const TEMPLATE_META = 'templateMeta';
  const SNAPSHOTS = 'snapshots';
  const KV = 'kv';
  const FILE_HISTORY = 'fileHistory';   // 簇12：同步/部署写入前的文件级留档
  const FAVORITES = 'favorites';        // 簇16：组件收藏夹
  const ANIM_PRESETS = 'animPresets';   // 簇15：用户自定义动画预设
  const UI_TEMPLATES = 'uiTemplates';   // 簇16：界面模板库（我的模板）
  const LAST_KEY = 'lastProjectId';
  let fileHistorySequence = Date.now();
  const newestHistoryFirst = (a, b) => (b.at - a.at)
    || ((b.seq || 0) - (a.seq || 0))
    || String(b.id || '').localeCompare(String(a.id || ''));
  const oldestHistoryFirst = (a, b) => newestHistoryFirst(b, a);

  let db = null;
  let dbOpenError = null;
  let saveTimer = 0;
  let revision = 0;
  const listeners = [];
  const onChange = (fn) => {
    listeners.push(fn);
    return () => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  };
  const emit = () => listeners.forEach((f) => {
    try { f(); } catch (e) { diag('ui', '项目变更监听器执行失败', e); }
  });

  const errText = (e) => (e && e.message) || String(e || '未知错误');
  const diag = (type, msg, e) => {
    if (DC.diag && DC.diag.push) DC.diag.push(type, msg, e && e.stack);
  };
  const refreshSaveState = () => {
    try {
      if (DC.launcher && DC.launcher.refreshSaveState) DC.launcher.refreshSaveState();
    } catch (e) { diag('ui', '刷新保存状态失败', e); }
  };
  function reportProjectSaveError(e, prefix) {
    if (S.activeProject) S.dirty = true;
    refreshSaveState();
    const msg = (prefix || '项目保存失败：') + errText(e);
    const err = (e && typeof e === 'object') ? e : new Error(msg);
    // DC.saveNow / 自动保存外层可能还要补充上下文；用标记避免同一次失败重复弹窗。
    try { err.__dcSaveReported = true; } catch (_) { /* DOMException 可能不可扩展 */ }
    diag('storage', msg, e);
    if (DC.toast) DC.toast(msg, 'err');
    return err;
  }

  /* 项目正文与元数据必须共用同一个 readwrite 事务。
     Promise 只在 transaction complete 后兑现；任一 request error 或 abort 都拒绝并回滚。
     挂在 DC 上供 Node vm 测试直接注入故障，不改变 projects 的现有对外 API。 */
  const projectPersistence = (function () {
    const asError = (e, fallback) => {
      if (e && typeof e === 'object') return e;
      return new Error(e === undefined || e === null || e === '' ? fallback : String(e));
    };
    function putProjectRecord(database, rawStoreName, metaStoreName, raw, meta) {
      return new Promise((resolve, reject) => {
        let transaction;
        try {
          transaction = database.transaction([rawStoreName, metaStoreName], 'readwrite');
        } catch (e) {
          reject(asError(e, '无法创建项目保存事务'));
          return;
        }
        let settled = false;
        let requestError = null;
        let rawDone = false;
        let metaDone = false;
        const fail = (e) => {
          if (settled) return;
          settled = true;
          reject(asError(e || requestError || transaction.error, '项目保存事务失败'));
          try { transaction.abort(); } catch (_) { /* 已 abort / 已 complete */ }
        };
        transaction.oncomplete = () => {
          if (settled) return;
          if (!rawDone || !metaDone) {
            fail(new Error('项目保存事务完成时仍有写入请求未成功'));
            return;
          }
          settled = true;
          resolve();
        };
        transaction.onerror = () => fail(requestError || transaction.error || new Error('项目保存事务错误'));
        transaction.onabort = () => fail(transaction.error || new Error('项目保存事务已中止'));
        try {
          const stores = [rawStoreName, metaStoreName].map((name) => transaction.objectStore(name));
          const requests = [stores[0].put(raw), stores[1].put(meta)];
          requests.forEach((req, i) => {
            req.onsuccess = () => {
              if (i === 0) rawDone = true;
              else metaDone = true;
              if (requestError) fail(requestError);
            };
            req.onerror = () => {
              requestError = req.error || transaction.error || new Error('项目保存写入请求失败');
              fail(requestError);
            };
          });
        } catch (e) {
          fail(e);
        }
      });
    }
    return { putProjectRecord };
  })();
  DC.projectPersistence = projectPersistence;

  function openDB() {
    return new Promise((resolve) => {
      if (db) return resolve(db);
      if (!window.indexedDB) return resolve(null);
      let done = false;
      const fin = (v) => { if (!done) { done = true; resolve(v); } };
      try {
        const req = indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(PROJECTS)) d.createObjectStore(PROJECTS, { keyPath: 'id' });
          if (!d.objectStoreNames.contains(TEMPLATES)) d.createObjectStore(TEMPLATES, { keyPath: 'id' });
          if (!d.objectStoreNames.contains(TEMPLATE_META)) {
            const tm = d.createObjectStore(TEMPLATE_META, { keyPath: 'id' });
            if (d.objectStoreNames.contains(TEMPLATES)) {
              const cur = req.transaction.objectStore(TEMPLATES).openCursor();
              cur.onsuccess = (ev) => {
                const c = ev.target.result;
                if (!c) return;
                try { tm.put(templateMetaOf(c.value)); }
                catch (e) { diag('storage', '模板元数据升级失败：' + (c.value && c.value.id), e); }
                c.continue();
              };
              cur.onerror = () => diag('storage', '读取旧版模板失败，元数据升级未完成', req.transaction && req.transaction.error);
            }
          }
          if (!d.objectStoreNames.contains(SNAPSHOTS)) d.createObjectStore(SNAPSHOTS, { keyPath: 'id' });
          if (!d.objectStoreNames.contains(KV)) d.createObjectStore(KV, { keyPath: 'k' });
          // v5 升级：文件历史 / 组件收藏 / 动画预设 / 界面模板四个新 store（一次升到位）
          if (!d.objectStoreNames.contains(FILE_HISTORY)) d.createObjectStore(FILE_HISTORY, { keyPath: 'id' });
          if (!d.objectStoreNames.contains(FAVORITES)) d.createObjectStore(FAVORITES, { keyPath: 'id' });
          if (!d.objectStoreNames.contains(ANIM_PRESETS)) d.createObjectStore(ANIM_PRESETS, { keyPath: 'id' });
          if (!d.objectStoreNames.contains(UI_TEMPLATES)) d.createObjectStore(UI_TEMPLATES, { keyPath: 'id' });
          if (!d.objectStoreNames.contains(META)) {
            const ms = d.createObjectStore(META, { keyPath: 'id' });
            // 从 v2 升级：把已有项目的元数据补进新 store
            if (d.objectStoreNames.contains(PROJECTS)) {
              const cur = req.transaction.objectStore(PROJECTS).openCursor();
              cur.onsuccess = (ev) => {
                const c = ev.target.result;
                if (!c) return;
                try { ms.put(metaOf(c.value)); }
                catch (e) { diag('storage', '项目元数据升级失败：' + (c.value && c.value.id), e); }
                c.continue();
              };
              cur.onerror = () => diag('storage', '读取旧版项目失败，元数据升级未完成', req.transaction && req.transaction.error);
            }
          }
        };
        req.onsuccess = () => { db = req.result; fin(db); };
        req.onerror = () => { dbOpenError = req.error || new Error('IndexedDB 打开失败'); fin(null); };
        req.onblocked = () => { dbOpenError = new Error('IndexedDB 升级被其他窗口阻塞'); fin(null); };
      } catch (e) { dbOpenError = e; fin(null); }
    });
  }

  function tx(storeName, mode) {
    return db.transaction(storeName, mode).objectStore(storeName);
  }
  const wrap = (r) => new Promise((resolve, reject) => {
    let settled = false;
    let requestDone = false;
    let result;
    const fail = (e) => {
      if (settled) return;
      settled = true;
      reject(e || new Error('IndexedDB 操作失败'));
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const writeTx = r.transaction && r.transaction.mode === 'readwrite';
    r.onsuccess = () => {
      requestDone = true;
      result = r.result;
      // 写操作必须等 transaction complete；request success 并不代表已提交。
      if (!writeTx) succeed();
    };
    r.onerror = () => fail(r.error);
    if (r.transaction) {
      r.transaction.oncomplete = () => {
        if (!requestDone) fail(new Error('IndexedDB 写事务完成但请求未成功'));
        else succeed();
      };
      r.transaction.onabort = () => fail(r.transaction.error || new Error('IndexedDB 事务已中止'));
      r.transaction.onerror = () => fail(r.error || r.transaction.error || new Error('IndexedDB 事务错误'));
    }
  });

  const allProjects = () => wrap(tx(PROJECTS, 'readonly').getAll());
  const allProjectKeys = () => wrap(tx(PROJECTS, 'readonly').getAllKeys());
  const allMeta = () => wrap(tx(META, 'readonly').getAll());
  const getRaw = (id) => wrap(tx(PROJECTS, 'readonly').get(id));
  const putMeta = (p) => wrap(tx(META, 'readwrite').put(metaOf(p)));
  async function putProject(p) {
    try {
      const raw = JSON.parse(JSON.stringify(p));
      await projectPersistence.putProjectRecord(db, PROJECTS, META, raw, metaOf(p));
    } catch (e) {
      throw reportProjectSaveError(e);
    }
  }
  async function putTemplate(t) {
    try {
      const raw = JSON.parse(JSON.stringify(t));
      await projectPersistence.putProjectRecord(db, TEMPLATES, TEMPLATE_META, raw, templateMetaOf(t));
    } catch (e) {
      const msg = '项目模板保存失败：' + errText(e);
      diag('storage', msg, e);
      if (DC.toast) DC.toast(msg, 'err');
      throw e;
    }
  }
  const delRaw = (id) => wrap(tx(PROJECTS, 'readwrite').delete(id));
  const delMeta = (id) => wrap(tx(META, 'readwrite').delete(id));
  const kvGet = (k) => wrap(tx(KV, 'readonly').get(k)).then((r) => (r ? r.v : null));
  const kvSet = (k, v) => wrap(tx(KV, 'readwrite').put({ k, v }));

  function deleteTestDB() {
    return new Promise((resolve) => {
      try {
        const r = indexedDB.deleteDatabase(DB_NAME);
        r.onsuccess = r.onerror = r.onblocked = () => resolve();
      } catch (e) { resolve(); }
    });
  }

  function blankProject(name) {
    const cw = Math.max(64, Number(DC.prefs ? DC.prefs.get('defaultCanvasW') : 480) || 480);
    const ch = Math.max(64, Number(DC.prefs ? DC.prefs.get('defaultCanvasH') : 270) || 270);
    const dm = (DC.prefs && DC.prefs.get('defaultMatch')) || 'GuiInventory';
    return {
      schema: 3,
      tokens: [],
      id: store.uid('prj'),
      name: name || '新项目',
      desc: '',
      icon: '▣',
      color: '#ff7a45',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      settings: {
        defaultCanvas: { w: cw, h: ch },
        defaultMatch: dm,
        grid: true,
        snap: true,
        themeMode: 'dark',
        export: { zipName: '' }
      },
      constants: [],
      theme: [],
      fonts: [],
      sharedSlots: {},
      slotRegistry: [],
      slotScript: null,
      funcLib: [],
      textures: [],
      docs: {},
      order: [],
      lastDocId: null
    };
  }

  /* 栏位注册表是编辑源；sharedSlots 是导出/SlotConfig 的规则缓存 */
  function syncSlotRegistry(p) {
    if (!p) return;
    p.sharedSlots = p.sharedSlots || {};
    (p.slotRegistry || []).forEach((s) => {
      const id = String(s.identifier || '').trim();
      if (!id) return;
      p.sharedSlots[id] = {
        attribute: !!s.attribute,
        skin: !!s.skin,
        limit: Array.isArray(s.limit) ? s.limit.filter(Boolean) : []
      };
    });
  }

  function normalizeProject(p) {
    if (!p || typeof p !== 'object') return null;
    const out = blankProject(p.name);
    out.id = p.id || out.id;
    out.desc = p.desc || '';
    out.icon = p.icon || '▣';
    out.color = p.color || '#ff7a45';
    out.createdAt = p.createdAt || Date.now();
    out.updatedAt = p.updatedAt || Date.now();
    const s = p.settings || {};
    out.settings = Object.assign(out.settings, s);
    out.settings.defaultCanvas = Object.assign({ w: 480, h: 270 }, s.defaultCanvas || s.canvas || {});
    out.settings.defaultMatch = s.defaultMatch || s.match || 'GuiInventory';
    out.constants = Array.isArray(p.constants) ? p.constants : [];
    out.theme = Array.isArray(p.theme) ? p.theme : [];
    out.tokens = Array.isArray(p.tokens) ? p.tokens.filter((t) => t && typeof t === 'object').map((t, i) => ({
      id: t.id || store.uid('tk'),
      name: String(t.name || ('令牌' + (i + 1))).trim().slice(0, 40),
      kind: ['color', 'size', 'radius'].indexOf(t.kind) >= 0 ? t.kind : 'color',
      value: String(t.value === undefined || t.value === null ? '' : t.value).slice(0, 80)
    })) : [];
    out.fonts = Array.isArray(p.fonts) ? p.fonts : [];
    out.sharedSlots = (p.sharedSlots && typeof p.sharedSlots === 'object') ? p.sharedSlots : {};
    out.slotRegistry = Array.isArray(p.slotRegistry) ? p.slotRegistry.filter((s) => s && typeof s === 'object').map((s, i) => ({
      id: s.id || store.uid('slot'),
      name: String(s.name || s.identifier || '栏位'),
      identifier: String(s.identifier || s.name || '').trim(),
      icon: String(s.icon || ''),
      w: Math.max(1, Number(s.w) || 24),
      h: Math.max(1, Number(s.h) || 24),
      scale: Number(s.scale) || 1,
      attribute: !!s.attribute,
      skin: !!s.skin,
      limit: Array.isArray(s.limit) ? s.limit.filter(Boolean) : [],
      plugin: String(s.plugin || '通用'),
      category: String(s.category || '共享'),
      order: Number.isFinite(Number(s.order)) ? Number(s.order) : i
    })).filter((s) => s.identifier) : [];
    out.slotScript = (p.slotScript && typeof p.slotScript === 'object') ? p.slotScript : null;
    // 老项目只有 sharedSlots：自动补一份栏位注册表
    if (!out.slotRegistry.length && Object.keys(out.sharedSlots).length) {
      out.slotRegistry = Object.keys(out.sharedSlots).map((k, i) => {
        const r = out.sharedSlots[k] || {};
        return {
          id: store.uid('slot'), name: k, identifier: k, icon: '',
          w: 16, h: 16, scale: 1.55, attribute: !!r.attribute, skin: !!r.skin,
          limit: Array.isArray(r.limit) ? r.limit.filter(Boolean) : [],
          plugin: '通用', category: '共享', order: i
        };
      });
    }
    out.funcLib = Array.isArray(p.funcLib) ? p.funcLib : [];
    out.masters = (p.masters && typeof p.masters === 'object') ? p.masters : {};
    out.textures = Array.isArray(p.textures) ? p.textures : [];
    out.docs = (p.docs && typeof p.docs === 'object') ? p.docs : {};
    out.order = (Array.isArray(p.order) ? p.order : Object.keys(out.docs)).filter((id) => out.docs[id]);
    // 配置文件重名会导致导出 yml 互相覆盖，加载时自动去重
    const seenNames = new Set();
    out.order.forEach((id) => {
      const d = out.docs[id];
      if (!d) return;
      const base = String(d.name || '未命名').trim() || '未命名';
      let name = base, n = 2;
      while (seenNames.has(name)) name = base + '_' + (n++);
      if (name !== d.name) {
        if (d.match === 'custom' && d.matchCustom === d.name) d.matchCustom = name;
        d.name = name;
      }
      seenNames.add(name);
    });
    out.lastDocId = out.order.indexOf(p.lastDocId) >= 0 ? p.lastDocId : (out.order[0] || null);
    return out;
  }

  function metaOf(p) {
    return {
      id: p.id,
      name: p.name,
      desc: p.desc || '',
      icon: p.icon || '▣',
      color: p.color || '#ff7a45',
      docCount: Object.keys(p.docs || {}).length,
      componentCount: Object.keys(p.docs || {}).reduce((n, k) => n + ((p.docs[k].comps || []).length), 0),
      createdAt: p.createdAt || 0,
      updatedAt: p.updatedAt || 0,
      thumb: p.thumb || '',
      tags: Array.isArray(p.tags) ? p.tags.slice(0, 8) : []
    };
  }

  function touch(p) {
    p.updatedAt = Date.now();
    const i = S.projectList.findIndex((x) => x.id === p.id);
    if (i >= 0) S.projectList[i] = metaOf(p);
    else S.projectList.unshift(metaOf(p));
    S.projectList.sort((a, b) => b.updatedAt - a.updatedAt);
    emit();
  }

  async function init() {
    if (window.__DC_TEST_FRESH && !window.__DC_TEST_DB_CLEARED) {
      await deleteTestDB();
      window.__DC_TEST_DB_CLEARED = true;
    }
    db = await openDB();
    S.projectList = [];
    S.activeProject = null;
    S.activeProjectId = null;
    S.storageFailed = !db;
    if (!db) {
      // IndexedDB 打不开时不能静默跑在内存里：明确告诉用户改动不会落盘
      const detail = dbOpenError ? '：' + errText(dbOpenError) : '';
      diag('storage', 'IndexedDB 不可用，本次会话的改动不会被保存' + detail, dbOpenError);
      setTimeout(() => { if (DC.toast) DC.toast('本地存储不可用：本次改动不会被保存，请尽快用「保存工程」导出备份', 'err'); }, 1200);
      return [];
    }
    if (!window.__DC_TEST_FRESH) await migrateLegacyLocal();
    let metas = await allMeta();
    // 自愈：项目写成功但元数据没写进去（崩溃窗口），或元数据残留
    try {
      const ids = await allProjectKeys();
      const have = new Set(metas.map((m) => m.id));
      const valid = new Set(ids);
      for (const id of ids) {
        if (have.has(id)) continue;
        const p = await getRaw(id);
        if (p) { await putMeta(p); metas.push(metaOf(p)); }
      }
      const stale = metas.filter((m) => !valid.has(m.id));
      for (const m of stale) {
        try { await delMeta(m.id); }
        catch (e) { diag('storage', '清理孤立项目元数据失败：' + m.id, e); }
      }
      metas = metas.filter((m) => valid.has(m.id));
    } catch (e) { diag('storage', '项目元数据自愈失败，启动继续', e); }
    S.projectList = metas.sort((a, b) => b.updatedAt - a.updatedAt);
    return S.projectList;
  }

  /* 旧版 localStorage 工程 → 迁移项目（只读旧数据，不删除） */
  async function migrateLegacyLocal() {
    try {
      if (await kvGet('legacyMigrated')) return;
      const raw = localStorage.getItem('dcstudio.project');
      if (!raw) { await kvSet('legacyMigrated', '1'); return; }
      const o = JSON.parse(raw);
      if (!o || !o.docs || !Object.keys(o.docs).length) { await kvSet('legacyMigrated', '1'); return; }
      const existing = await allProjects();
      if (existing.length) { await kvSet('legacyMigrated', '1'); return; }
      const p = blankProject('迁移项目');
      p.docs = o.docs;
      p.order = (o.order || Object.keys(o.docs)).filter((id) => o.docs[id]);
      p.lastDocId = p.order.indexOf(o.active) >= 0 ? o.active : (p.order[0] || null);
      p.thumb = '';
      if (o.project) {
        p.name = o.project.name || p.name;
        p.settings = Object.assign(p.settings, o.project.settings || {});
        p.constants = o.project.constants || [];
        p.theme = o.project.theme || p.theme || [];
        p.fonts = o.project.fonts || [];
        p.sharedSlots = o.project.sharedSlots || {};
        p.funcLib = o.project.funcLib || [];
        p.textures = o.project.textures || [];
      }
      await putProject(p);
      await kvSet(LAST_KEY, p.id);
      await kvSet('legacyMigrated', '1');
      S.migratedProjectId = p.id;
    } catch (e) {
      // 迁移失败保留旧数据，下次再试；但不能静默丢失迁移线索。
      const msg = '旧版项目迁移失败，旧数据已保留：' + errText(e);
      diag('storage', msg, e);
      if ((!e || !e.__dcSaveReported) && DC.toast) DC.toast(msg, 'err');
    }
  }

  async function list() {
    try {
      if (db) {
        const all = await allMeta();
        S.projectList = all.sort((a, b) => b.updatedAt - a.updatedAt);
      }
      return S.projectList.slice();
    } catch (e) {
      diag('storage', '读取项目列表失败：' + errText(e), e);
      throw e;
    }
  }

  async function create(opts) {
    opts = opts || {};
    const p = blankProject(opts.name || '新项目');
    p.desc = opts.desc || '';
    if (opts.settings) Object.assign(p.settings, opts.settings);
    if (!db) throw reportProjectSaveError(new Error('本地存储不可用，无法创建项目'), '创建项目失败：');
    await putProject(p);
    S.projectList.unshift(metaOf(p));
    emit();
    return p;
  }

  async function open(id) {
    if (!db) return false;
    // 切项目前先把当前项目落盘，避免 600ms 防抖窗口内丢改动
    if (S.activeProject) {
      try { await saveNow(); } catch (e) {
        S.dirty = true;
        if (!e || !e.__dcSaveReported) reportProjectSaveError(e, '切换项目前保存失败：');
        return false;
      }
    }
    const raw = await getRaw(id).catch((e) => {
      diag('storage', '读取项目失败：' + id + '：' + errText(e), e);
      throw e;
    });
    const p = normalizeProject(raw);
    if (!p) return false;
    S.activeProject = p;
    S.activeProjectId = p.id;
    S.project = p;
    S.docs = p.docs;
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    S.order = p.order.filter((x) => S.docs[x]);
    if (!S.order.length) S.order = Object.keys(S.docs);
    S.active = S.order.indexOf(p.lastDocId) >= 0 ? p.lastDocId : (S.order[0] || null);
    S.sel = [];
    S.scroll = {};
    store.resetHistory();
    if (DC.assets && DC.assets.setProject) await DC.assets.setProject(p.id);
    await kvSet(LAST_KEY, p.id).catch((e) => {
      diag('storage', '记录最近项目失败，不影响本次打开', e);
    });
    emit();
    return true;
  }

  async function saveNow() {
    if (!S.activeProject) return false;
    if (!db) {
      S.dirty = true;
      const msg = '项目保存失败：本地存储不可用';
      diag('storage', msg);
      refreshSaveState();
      if (!S.storageFailed && DC.toast) DC.toast(msg, 'err');
      return false;
    }
    const p = S.activeProject;
    const savedRevision = revision;
    p.docs = S.docs;
    p.order = S.order.slice();
    p.lastDocId = S.active;
    p.updatedAt = Date.now();
    syncSlotRegistry(p);
    // 每次保存都重画真实封面：配置卡片 / 项目中心立刻能看到最新界面
    try {
      if (DC.launcher && DC.launcher.projectThumbAsync) {
        const src = await DC.launcher.projectThumbAsync(p);
        if (src) p.thumb = src;
      } else if (DC.launcher && DC.launcher.projectThumb) {
        p.thumb = DC.launcher.projectThumb(p) || p.thumb;
      }
    } catch (e) { diag('projects', '项目封面生成失败，不影响保存', e); }
    // 保存期间项目可能已被删除：不能把已删除的工程写回库（复活）
    if (!S.projectList.some((x) => x.id === p.id) || S.activeProject !== p) return false;
    await putProject(p);
    if (S.activeProject !== p) return false;
    try { localStorage.removeItem('dcstudio.emergency'); }
    catch (e) { diag('storage', '清理应急草稿失败', e); }
    S.dirty = revision !== savedRevision;
    S.savedAt = Date.now();
    touch(p);
    if (DC.launcher && DC.launcher.refreshSaveState) refreshSaveState();
    return true;
  }

  function autosave() {
    revision++;
    S.dirty = true;
    clearTimeout(saveTimer);
    const ms = DC.prefs ? Number(DC.prefs.get('autosave')) : 600;
    if (!ms) return; // 设置里关闭了自动保存：保留未保存状态，等手动保存
    saveTimer = setTimeout(() => {
      saveNow().catch((e) => {
        // 配额不足等写入失败：保留未保存状态并提示，避免用户误以为已落盘。
        S.dirty = true;
        refreshSaveState();
        if (!e || !e.__dcSaveReported) reportProjectSaveError(e, '自动保存失败：');
      });
    }, ms);
  }

  function markDirty() {
    revision++;
    S.dirty = true;
    emit();
  }

  async function remove(id) {
    if (!db) return false;
    try { await delRaw(id); }
    catch (e) { diag('storage', '删除项目正文失败：' + id, e); throw e; }
    try { await delMeta(id); }
    catch (e) { diag('storage', '删除项目元数据失败：' + id, e); throw e; }
    S.projectList = S.projectList.filter((x) => x.id !== id);
    if (S.activeProjectId === id) {
      S.activeProject = null; S.activeProjectId = null; S.project = null;
      S.docs = {}; S.order = []; S.active = null; S.sel = [];
      if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    }
    if (DC.assets && DC.assets.removeProject) await DC.assets.removeProject(id);
    emit();
    return true;
  }

  /* 用导入的项目文件覆盖本机同 ID 项目（保留原有创建时间） */
  async function replaceFromRecord(id, record, assetItems) {
    if (!db || !id) return null;
    const existing = await getRaw(id);
    if (!existing) return null;
    // 覆盖前自动留一份快照，误覆盖还能恢复
    try { await createSnapshot('覆盖前自动备份', id); }
    catch (e) {
      const msg = '覆盖前快照备份失败：' + errText(e);
      diag('storage', msg, e);
      if (DC.toast) DC.toast(msg, 'warn');
    }
    const p = normalizeProject(JSON.parse(JSON.stringify(record)));
    p.id = id;
    p.name = p.name || existing.name;
    p.createdAt = existing.createdAt || p.createdAt;
    p.updatedAt = Date.now();
    p.thumb = p.thumb || existing.thumb || '';
    // 覆盖的正是当前打开的项目：先摘掉活动引用，避免随后 open() 把旧内存数据写回去
    if (S.activeProjectId === id) {
      S.activeProject = null; S.activeProjectId = null;
      S.docs = {}; S.order = []; S.active = null; S.sel = [];
      if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    }
    await putProject(p);
    if (S.projectList.some((x) => x.id === id)) S.projectList = S.projectList.filter((x) => x.id !== id);
    S.projectList.unshift(metaOf(p));
    S.projectList.sort((a, b) => b.updatedAt - a.updatedAt);
    if (DC.assets) {
      if (DC.assets.removeProject) await DC.assets.removeProject(id);
      for (const a of (assetItems || [])) {
        try { await DC.assets.put(Object.assign({}, a, { projectId: id })); }
        catch (e) { diag('assets', '覆盖项目时素材写入失败：' + (a.path || a.name || '未知素材'), e); }
      }
    }
    emit();
    return p;
  }

  async function duplicate(id) {
    if (!db) return false;
    const raw = await getRaw(id);
    const p = normalizeProject(raw);
    if (!p) return false;
    p.id = store.uid('prj');
    p.name = p.name + ' 副本';
    p.createdAt = p.updatedAt = Date.now();
    const next = JSON.parse(JSON.stringify(p));
    await putProject(next);
    S.projectList.unshift(metaOf(next));
    if (DC.assets && DC.assets.copyProject) await DC.assets.copyProject(id, p.id);
    emit();
    return next;
  }

  async function importRecord(record, assetItems) {
    const p = normalizeProject(record);
    if (!p) throw new Error('工程数据无效');
    p.id = store.uid('prj');
    p.createdAt = p.createdAt || Date.now();
    p.updatedAt = Date.now();
    if (!db) throw reportProjectSaveError(new Error('本地存储不可用，无法导入项目'), '导入项目失败：');
    await putProject(p);
    S.projectList.unshift(metaOf(p));
    if (DC.assets && DC.assets.put) {
      for (const a of (assetItems || [])) {
        try {
          await DC.assets.put(Object.assign({}, a, { projectId: p.id }));
        } catch (e) { diag('assets', '导入项目时素材写入失败：' + (a.path || a.name || '未知素材'), e); }
      }
    }
    emit();
    return p;
  }

  const get = async (id) => normalizeProject(await getRaw(id));

  /* ---------------- 项目模板 ---------------- */
  function templateMetaOf(t) {
    return {
      id: t.id,
      name: t.name || '项目模板',
      createdAt: t.createdAt || 0,
      docCount: t.project && t.project.order ? t.project.order.length : 0,
      assetCount: Array.isArray(t.assets) ? t.assets.length : 0,
      thumb: t.thumb || ''
    };
  }
  async function saveTemplate(id) {
    const p = id && id !== S.activeProjectId ? await get(id) : S.activeProject;
    if (!p || !db) return null;
    if (DC.assets && DC.assets.ensureProject) await DC.assets.ensureProject(p.id);
    const t = {
      id: store.uid('tpl'),
      name: p.name,
      createdAt: Date.now(),
      thumb: '',
      project: JSON.parse(JSON.stringify(Object.assign({}, p, { thumb: '' }))),
      assets: DC.assets ? DC.assets.listFor(p.id).map((a) => ({
        path: a.path, name: a.name, dataUrl: a.dataUrl, w: a.w, h: a.h, font: a.font, added: a.added
      })) : []
    };
    try {
      if (DC.launcher && DC.launcher.projectThumb) t.thumb = DC.launcher.projectThumb(p) || '';
    } catch (e) { diag('projects', '模板封面生成失败，不影响模板保存', e); }
    await putTemplate(t);
    return t;
  }
  async function listTemplates() {
    if (!db) return [];
    const all = await wrap(tx(TEMPLATE_META, 'readonly').getAll());
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }
  const getTemplate = async (id) => (db ? wrap(tx(TEMPLATES, 'readonly').get(id)) : null);
  async function renameTemplate(id, name) {
    if (!db) return false;
    const t = await wrap(tx(TEMPLATES, 'readonly').get(id));
    if (!t) return false;
    t.name = String(name || t.name || '项目模板');
    await putTemplate(t);
    return true;
  }
  async function removeTemplate(id) {
    if (!db) return false;
    await wrap(tx(TEMPLATES, 'readwrite').delete(id));
    await wrap(tx(TEMPLATE_META, 'readwrite').delete(id));
    return true;
  }

  /* ---------------- 项目快照（本地备份 / 恢复） ---------------- */
  /* 快照正文很占空间：优先 gzip 成 Uint8Array 存，老快照（明文 data）仍可恢复 */
  /* v1.0.0 E-05：优先放到 Web Worker 里 gzip（快照/文件历史大文本不卡主线程），失败回退主线程 */
  let gzWorker = null, gzSeq = 0;
  const gzWait = new Map();
  function getGzWorker() {
    if (gzWorker !== null) return gzWorker;
    try {
      if (typeof Worker === 'undefined' || !window.location) { gzWorker = false; return false; }
      const base = /\/tests\//.test(window.location.pathname) ? '../src/workers/' : 'src/workers/';
      const w = new Worker(new URL(base + 'compress-worker.js', window.location.href).href);
      w.onmessage = (e) => {
        const d = e.data || {};
        const p = gzWait.get(d.id);
        if (!p) return;
        gzWait.delete(d.id);
        p.resolve(d.error ? null : new Uint8Array(d.buffer));
      };
      w.onerror = () => {
        gzWorker = false;
        gzWait.forEach((p) => p.resolve(null));
        gzWait.clear();
      };
      gzWorker = w;
      return w;
    } catch (e) { gzWorker = false; return false; }
  }
  function gzipViaWorker(text) {
    const w = getGzWorker();
    if (!w) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = ++gzSeq;
      gzWait.set(id, { resolve });
      const timer = setTimeout(() => { if (gzWait.has(id)) { gzWait.delete(id); resolve(null); } }, 5000);
      const done = (v) => { clearTimeout(timer); resolve(v); };
      gzWait.set(id, { resolve: done });
      try { w.postMessage({ id, text: String(text) }); }
      catch (e) { gzWait.delete(id); clearTimeout(timer); resolve(null); }
    });
  }
  async function gzipText(text) {
    const viaWorker = await gzipViaWorker(text);
    if (viaWorker) return viaWorker;
    if (typeof CompressionStream === 'undefined') return null;
    try {
      const st = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
      return new Uint8Array(await new Response(st).arrayBuffer());
    } catch (e) { return null; }
  }
  async function gunzipText(u8) {
    if (typeof DecompressionStream === 'undefined') throw new Error('当前环境不支持解压快照');
    const st = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(st).text();
  }

  async function createSnapshot(label, projectId) {
    if (!db) return null;
    const pid = projectId || S.activeProjectId;
    let p;
    if (pid && pid === S.activeProjectId && S.activeProject) {
      p = Object.assign({}, S.activeProject, { docs: S.docs, order: S.order, lastDocId: S.active });
    } else {
      p = await get(pid);
    }
    if (!p) return null;
    const raw = JSON.stringify({
      schema: p.schema || 3, name: p.name, desc: p.desc, icon: p.icon, color: p.color,
      settings: p.settings, constants: p.constants, theme: p.theme, fonts: p.fonts,
      sharedSlots: p.sharedSlots, slotRegistry: p.slotRegistry, slotScript: p.slotScript,
      funcLib: p.funcLib, textures: p.textures,
      docs: p.docs || {}, order: p.order || [], lastDocId: p.lastDocId || null
    });
    const rawSize = new TextEncoder().encode(raw).length;
    const gz = await gzipText(raw);
    const snap = {
      id: store.uid('snap'),
      projectId: p.id,
      name: label || p.name,
      at: Date.now(),
      docCount: (p.order || []).length,
      rawSize,
      size: gz ? gz.length : rawSize
    };
    if (gz) snap.gz = gz;
    else snap.data = JSON.parse(raw);
    await wrap(tx(SNAPSHOTS, 'readwrite').put(snap));
    const all = await listSnapshots(p.id);
    const MAX_BYTES = 40 * 1024 * 1024;
    const maxSnaps = Math.max(1, Number(DC.prefs ? DC.prefs.get('snapshotMax') : 20) || 20);
    let total = all.reduce((n, s) => n + (s.size || 0), 0);
    for (let i = all.length - 1; i >= 1 && (all.length > maxSnaps || total > MAX_BYTES); i--) {
      const old = all[i];
      try {
        await wrap(tx(SNAPSHOTS, 'readwrite').delete(old.id));
        total -= old.size || 0;
        all.pop();
      } catch (e) { diag('storage', '清理旧快照失败', e); }
    }
    return snap;
  }

  /* 列表只返回元数据，不把每份快照正文读进内存 */
  function listSnapshots(projectId) {
    if (!db) return Promise.resolve([]);
    return new Promise((resolve) => {
      const out = [];
      const req = tx(SNAPSHOTS, 'readonly').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) { resolve(out.sort((a, b) => b.at - a.at)); return; }
        const s = cur.value || {};
        if (!projectId || s.projectId === projectId) {
          out.push({
            id: s.id, projectId: s.projectId, name: s.name, at: s.at,
            size: s.size || 0, rawSize: s.rawSize || s.size || 0,
            docCount: s.docCount != null ? s.docCount : (s.data && s.data.order ? s.data.order.length : 0),
            packed: !!s.gz
          });
        }
        cur.continue();
      };
      req.onerror = () => {
        diag('storage', '读取本地记录失败', req.error);
        resolve(out);
      };
    });
  }

  /* 只数数量，不把快照正文全读进内存（帮助面板/诊断用） */
  const countSnapshots = () => (db ? wrap(tx(SNAPSHOTS, 'readonly').count()) : Promise.resolve(0));

  async function removeSnapshot(id) {
    if (!db) return false;
    await wrap(tx(SNAPSHOTS, 'readwrite').delete(id));
    return true;
  }

  async function restoreSnapshot(id) {
    if (!db) return false;
    const snap = await wrap(tx(SNAPSHOTS, 'readonly').get(id));
    if (!snap) return false;
    let data = snap.data;
    if (!data && snap.gz) {
      try { data = JSON.parse(await gunzipText(snap.gz)); }
      catch (e) { diag('storage', '恢复快照解压失败：' + id, e); return false; }
    }
    if (!data) return false;
    const p = S.activeProject;
    if (!p || p.id !== snap.projectId) return false;
    Object.assign(p, JSON.parse(JSON.stringify(data)));
    p.id = snap.projectId;
    p.updatedAt = Date.now();
    S.docs = p.docs;
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    S.order = (p.order || []).filter((x) => S.docs[x]);
    if (!S.order.length) S.order = Object.keys(S.docs);
    S.active = S.order.indexOf(p.lastDocId) >= 0 ? p.lastDocId : (S.order[0] || null);
    S.sel = [];
    S.scroll = {};
    store.resetHistory();
    await saveNow();
    emit();
    return true;
  }
  /* N3 读快照正文（自动解压），供对比用 */
  async function readSnapshotData(id) {
    if (!db) return null;
    const snap = await wrap(tx(SNAPSHOTS, 'readonly').get(id));
    if (!snap) return null;
    let data = snap.data;
    if (!data && snap.gz) {
      try { data = JSON.parse(await gunzipText(snap.gz)); }
      catch (e) { diag('storage', '读取快照解压失败：' + id, e); return null; }
    }
    return data || null;
  }

  /* ---------------- 文件级历史（簇12） ----------------
     实时同步/部署覆盖 Gui 文件前留档（旧 yml 全文，gzip 存储）。
     每文件保留最近 10 份；项目总量超 50MB 从最旧开始淘汰。
     恢复走 runtime:restore-files IPC（覆盖前先把现有文件备份到项目目录）。 */
  const FH_MAX_PER_FILE = 10;
  const FH_MAX_TOTAL = 50 * 1024 * 1024;

  async function pushFileHistory(projectId, name, text) {
    if (!db || !projectId || !name) return false;
    const raw = String(text === undefined || text === null ? '' : text);
    if (!raw) return false;
    const gz = await gzipText(raw);
    const enc = new TextEncoder().encode(raw).length;
    const rec = {
      // 同毫秒连续留档会撞 id 被覆盖，补随机后缀保证唯一
      id: projectId + '|' + name + '|' + Date.now() + Math.random().toString(36).slice(2, 6),
      projectId, name: String(name), at: Date.now(), seq: ++fileHistorySequence,
      size: gz ? gz.length : enc, packed: !!gz
    };
    if (gz) rec.gz = gz; else rec.text = raw;
    await wrap(tx(FILE_HISTORY, 'readwrite').put(rec));
    // 淘汰：每文件超 10 份删最旧；总量超 50MB 从最旧开始删
    const all = await listFileHistory(projectId);
    const byName = {};
    all.forEach((r) => { (byName[r.name] = byName[r.name] || []).push(r); });
    let total = all.reduce((n, r) => n + (r.size || 0), 0);
    for (const nm of Object.keys(byName)) {
      const list = byName[nm].sort(newestHistoryFirst);
      for (let i = FH_MAX_PER_FILE; i < list.length; i++) {
        await wrap(tx(FILE_HISTORY, 'readwrite').delete(list[i].id));
        total -= list[i].size || 0;
      }
    }
    const flat = all.slice().sort(oldestHistoryFirst);
    for (let i = 0; i < flat.length && total > FH_MAX_TOTAL; i++) {
      await wrap(tx(FILE_HISTORY, 'readwrite').delete(flat[i].id));
      total -= flat[i].size || 0;
    }
    return true;
  }

  /* 只回元数据（不把正文读进内存） */
  function listFileHistory(projectId) {
    if (!db) return Promise.resolve([]);
    return new Promise((resolve) => {
      const out = [];
      const req = tx(FILE_HISTORY, 'readonly').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) { resolve(out.sort(newestHistoryFirst)); return; }
        const r = cur.value || {};
        if (r.projectId === projectId) {
          out.push({ id: r.id, projectId: r.projectId, name: r.name, at: r.at, seq: r.seq || 0, size: r.size || 0, packed: !!r.packed });
        }
        cur.continue();
      };
      req.onerror = () => {
        diag('storage', '读取本地记录失败', req.error);
        resolve(out);
      };
    });
  }

  async function readFileHistory(id) {
    if (!db) return '';
    const rec = await wrap(tx(FILE_HISTORY, 'readonly').get(id));
    if (!rec) return '';
    if (typeof rec.text === 'string') return rec.text;
    if (rec.gz) {
      try { return await gunzipText(rec.gz); }
      catch (e) { diag('storage', '读取文件历史解压失败：' + id, e); return ''; }
    }
    return '';
  }

  async function clearFileHistory(projectId) {
    if (!db) return 0;
    const all = await listFileHistory(projectId);
    for (let i = 0; i < all.length; i++) {
      await wrap(tx(FILE_HISTORY, 'readwrite').delete(all[i].id));
    }
    return all.length;
  }

  /* ---------------- 动画预设（簇15）：用户自定义关键帧预设，编辑器与批量动画共用 ---------------- */
  async function saveAnimPreset(name, anim) {
    if (!db) return null;
    const rec = {
      id: 'apreset_' + Date.now() + Math.random().toString(36).slice(2, 6),
      name: String(name || '预设').slice(0, 24),
      at: Date.now(),
      anim: JSON.parse(JSON.stringify(anim))
    };
    await wrap(tx(ANIM_PRESETS, 'readwrite').put(rec));
    return rec;
  }
  function listAnimPresets() {
    if (!db) return Promise.resolve([]);
    return new Promise((resolve) => {
      const out = [];
      const req = tx(ANIM_PRESETS, 'readonly').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) { resolve(out.sort((a, b) => b.at - a.at)); return; }
        const r = cur.value || {};
        out.push({ id: r.id, name: r.name, at: r.at, anim: r.anim });
        cur.continue();
      };
      req.onerror = () => {
        diag('storage', '读取本地记录失败', req.error);
        resolve(out);
      };
    });
  }
  async function deleteAnimPreset(id) {
    if (!db) return false;
    await wrap(tx(ANIM_PRESETS, 'readwrite').delete(id));
    return true;
  }

  /* ---------------- 组件收藏 / 界面模板（簇16） ----------------
     导入数据在写入 IndexedDB 前统一校验：结构、名称、组件数组、对象深度/节点数/字节数。
     上限对外暴露，回归测试可用同一组常量构造边界数据，避免测试与实现漂移。 */
  const IMPORT_LIMITS = Object.freeze({
    maxFavoriteNameLength: 30,
    maxTemplateNameLength: 120,
    maxComponentNameLength: 200,
    maxIdLength: 200,
    maxFavoriteRecords: 500,
    maxComponents: 2000,
    maxImportBytes: 16 * 1024 * 1024,
    maxFavoriteBytes: 2 * 1024 * 1024,
    maxUiTemplateBytes: 8 * 1024 * 1024,
    maxDepth: 24,
    maxNodes: 250000,
    maxObjectKeys: 5000,
    maxArrayItems: 10000,
    maxStringLength: 2 * 1024 * 1024
  });
  const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
  const isPlainObject = (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    // 兼容 Node vm / iframe 等跨 realm 的普通对象，同时排除类实例和自定义原型。
    return proto === null || Object.getPrototypeOf(proto) === null;
  };

  function assertJsonTree(value, label) {
    const seen = new WeakSet();
    let nodes = 0;
    const fail = (msg) => new Error(label + msg);
    const walk = (v, path, depth) => {
      nodes++;
      if (nodes > IMPORT_LIMITS.maxNodes) throw fail('节点过多，数据过大');
      if (depth > IMPORT_LIMITS.maxDepth) throw fail('嵌套过深');
      if (v === null) return;
      const type = typeof v;
      if (type === 'string') {
        if (v.length > IMPORT_LIMITS.maxStringLength) throw fail('字符串过长');
        return;
      }
      if (type === 'number') {
        if (!Number.isFinite(v)) throw fail('包含非有限数字');
        return;
      }
      if (type === 'boolean') return;
      if (type !== 'object') throw fail('包含无法序列化的值');
      if (seen.has(v)) throw fail('包含循环引用');
      seen.add(v);
      if (Array.isArray(v)) {
        if (v.length > IMPORT_LIMITS.maxArrayItems) throw fail('数组过长');
        for (let i = 0; i < v.length; i++) walk(v[i], path + '[' + i + ']', depth + 1);
      } else {
        if (!isPlainObject(v)) throw fail('包含非 JSON 对象');
        const keys = Object.keys(v);
        if (keys.length > IMPORT_LIMITS.maxObjectKeys) throw fail('对象字段过多');
        keys.forEach((k) => {
          if (DANGEROUS_KEYS.has(k)) throw fail('包含危险字段名');
          walk(v[k], path + '.' + k, depth + 1);
        });
      }
      seen.delete(v);
    };
    walk(value, '$', 0);
  }

  function jsonByteLength(value) {
    const text = JSON.stringify(value);
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
    return text.length;
  }

  function assertJsonSize(value, label, maxBytes) {
    assertJsonTree(value, label);
    let bytes;
    try { bytes = jsonByteLength(value); }
    catch (e) { throw new Error(label + '无法计算 JSON 大小'); }
    if (bytes > maxBytes) {
      throw new Error(label + '超过大小上限（' + Math.floor(maxBytes / 1024) + ' KB）');
    }
  }

  function checkedName(value, label, maxLength, required) {
    if (value === undefined || value === null || value === '') {
      if (required) throw new Error(label + '不能为空');
      return '';
    }
    if (typeof value !== 'string') throw new Error(label + '必须是字符串');
    const trimmed = value.trim();
    if (!trimmed) throw new Error(label + '不能为空');
    if (trimmed.length > maxLength) {
      throw new Error(label + '过长（最多 ' + maxLength + ' 个字符）');
    }
    return value;
  }

  function validateComponents(comps, label, allowEmpty) {
    if (!Array.isArray(comps)) throw new Error(label + '必须是组件数组');
    if (!allowEmpty && comps.length === 0) throw new Error(label + '不能为空');
    if (comps.length > IMPORT_LIMITS.maxComponents) {
      throw new Error(label + '数量过多（最多 ' + IMPORT_LIMITS.maxComponents + ' 个）');
    }
    const ids = new Set();
    const knownTypes = DC.schema && DC.schema.TYPES;
    comps.forEach((comp, i) => {
      const path = label + '第 ' + (i + 1) + ' 个组件';
      if (!isPlainObject(comp)) throw new Error(path + '必须是对象');
      if (typeof comp.id !== 'string' || !comp.id.trim()) throw new Error(path + '缺少有效 id');
      if (comp.id.length > IMPORT_LIMITS.maxIdLength) throw new Error(path + ' id 过长');
      if (DANGEROUS_KEYS.has(comp.id)) throw new Error(path + ' id 非法');
      if (ids.has(comp.id)) throw new Error(path + ' id 重复');
      ids.add(comp.id);
      checkedName(comp.name, path + '名称', IMPORT_LIMITS.maxComponentNameLength, true);
      if (typeof comp.type !== 'string' || !comp.type.trim()) throw new Error(path + '缺少有效类型');
      if (knownTypes && !Object.prototype.hasOwnProperty.call(knownTypes, comp.type)) {
        throw new Error(path + '类型不受支持：' + comp.type);
      }
      if (!isPlainObject(comp.p)) throw new Error(path + '的 p 必须是对象');
      if (comp.actions !== undefined) {
        if (!isPlainObject(comp.actions)) throw new Error(path + '的 actions 必须是对象');
        Object.keys(comp.actions).forEach((k) => {
          if (typeof comp.actions[k] !== 'string') throw new Error(path + '的动作必须是字符串');
        });
      }
      if (comp.parent !== undefined && comp.parent !== null) {
        if (typeof comp.parent !== 'string' || !comp.parent.trim() || comp.parent.length > IMPORT_LIMITS.maxIdLength) {
          throw new Error(path + '的 parent 必须是有效组件 id 或 null');
        }
      }
      if (comp.anim !== undefined) {
        if (!isPlainObject(comp.anim)) throw new Error(path + '的 anim 必须是对象');
        if (comp.anim.tracks !== undefined) {
          if (!isPlainObject(comp.anim.tracks)) throw new Error(path + '的 anim.tracks 必须是对象');
          Object.keys(comp.anim.tracks).forEach((k) => {
            if (!Array.isArray(comp.anim.tracks[k])) throw new Error(path + '的动画轨道必须是数组');
          });
        }
      }
    });
    return comps;
  }

  function validateFavoriteRecord(rec) {
    if (!isPlainObject(rec)) throw new Error('收藏记录必须是对象');
    const name = checkedName(rec.name, '收藏名', IMPORT_LIMITS.maxFavoriteNameLength, true);
    if (rec.at !== undefined && (typeof rec.at !== 'number' || !Number.isFinite(rec.at))) {
      throw new Error('收藏时间必须是有效数字');
    }
    assertJsonSize(rec, '收藏数据', IMPORT_LIMITS.maxFavoriteBytes);
    validateComponents(rec.comps, '收藏组件', false);
    return { name, comps: rec.comps, at: rec.at };
  }

  function validateFavoritesData(data) {
    if (!isPlainObject(data) || data.kind !== 'dragoncore-favorites' || !Array.isArray(data.favorites)) {
      throw new Error('不是组件收藏文件（缺少 kind: dragoncore-favorites）');
    }
    if (data.v !== undefined && data.v !== 1) throw new Error('组件收藏文件版本不受支持');
    if (data.favorites.length > IMPORT_LIMITS.maxFavoriteRecords) {
      throw new Error('收藏条数过多（最多 ' + IMPORT_LIMITS.maxFavoriteRecords + ' 条）');
    }
    assertJsonSize(data, '收藏文件', IMPORT_LIMITS.maxImportBytes);
    // 先验证完整文件，再开始写入，避免第二条畸形时已写入第一条。
    return data.favorites.map((rec, i) => {
      try { return validateFavoriteRecord(rec); }
      catch (e) { throw new Error('第 ' + (i + 1) + ' 条收藏无效：' + e.message); }
    });
  }

  function validateUiTemplateData(tpl, options) {
    const allowMissingName = !!(options && options.allowMissingName);
    if (!isPlainObject(tpl) || tpl.kind !== 'dragoncore-ui-template') {
      throw new Error('不是界面模板数据（kind 不对）');
    }
    if (tpl.v !== undefined && tpl.v !== 1) throw new Error('界面模板文件版本不受支持');
    assertJsonSize(tpl, '界面模板数据', IMPORT_LIMITS.maxUiTemplateBytes);
    checkedName(tpl.name, '模板名', IMPORT_LIMITS.maxTemplateNameLength, !allowMissingName);
    if (tpl.match !== undefined && (typeof tpl.match !== 'string' || tpl.match.length > 200)) {
      throw new Error('模板 match 必须是有效字符串');
    }
    if (tpl.matchCustom !== undefined && (typeof tpl.matchCustom !== 'string' || tpl.matchCustom.length > IMPORT_LIMITS.maxTemplateNameLength)) {
      throw new Error('模板 matchCustom 必须是有效字符串');
    }
    if (tpl.canvas !== undefined && tpl.canvas !== null) {
      if (!isPlainObject(tpl.canvas)) throw new Error('模板 canvas 必须是对象');
      ['w', 'h'].forEach((k) => {
        if (tpl.canvas[k] !== undefined && (!Number.isFinite(Number(tpl.canvas[k])) || Number(tpl.canvas[k]) <= 0 || Number(tpl.canvas[k]) > 32768)) {
          throw new Error('模板 canvas.' + k + ' 必须是有效尺寸');
        }
      });
    }
    ['props', 'funcs', 'funcExtra', 'slotConfig'].forEach((k) => {
      if (tpl[k] !== undefined && tpl[k] !== null && !isPlainObject(tpl[k])) {
        throw new Error('模板 ' + k + ' 必须是对象');
      }
    });
    ['funcs', 'funcExtra'].forEach((k) => {
      if (tpl[k]) Object.keys(tpl[k]).forEach((fn) => {
        if (typeof tpl[k][fn] !== 'string') throw new Error('模板 ' + k + ' 的函数必须是字符串');
      });
    });
    validateComponents(tpl.comps, '模板组件', true);
    return tpl;
  }

  function cloneJsonForStorage(value, label) {
    try { return JSON.parse(JSON.stringify(value)); }
    catch (e) { throw new Error(label + '不是可序列化的 JSON 数据'); }
  }

  async function saveFavorite(name, comps) {
    if (!db) return null;
    const safeName = (String(name || '').trim() || '收藏').slice(0, IMPORT_LIMITS.maxFavoriteNameLength);
    const safeComps = cloneJsonForStorage(comps === undefined ? [] : comps, '组件收藏');
    const checked = validateFavoriteRecord({ name: safeName, comps: safeComps });
    const rec = {
      id: 'fav_' + Date.now() + Math.random().toString(36).slice(2, 6),
      name: checked.name,
      at: Date.now(),
      comps: checked.comps
    };
    await wrap(tx(FAVORITES, 'readwrite').put(rec));
    return rec;
  }
  function listFavorites() {
    if (!db) return Promise.resolve([]);
    return new Promise((resolve) => {
      const out = [];
      const req = tx(FAVORITES, 'readonly').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) { resolve(out.sort((a, b) => b.at - a.at)); return; }
        out.push(cur.value || {});
        cur.continue();
      };
      req.onerror = () => {
        diag('storage', '读取本地记录失败', req.error);
        resolve(out);
      };
    });
  }
  const getFavorite = (id) => (db ? wrap(tx(FAVORITES, 'readonly').get(id)) : Promise.resolve(null));
  async function deleteFavorite(id) {
    if (!db) return false;
    await wrap(tx(FAVORITES, 'readwrite').delete(id));
    return true;
  }

  async function saveUiTemplate(name, doc) {
    if (!db) return null;
    const safeName = (String(name || '').trim() || '模板').slice(0, IMPORT_LIMITS.maxTemplateNameLength);
    const safeDoc = cloneJsonForStorage(doc, '界面模板');
    if (safeDoc && safeDoc.name === undefined) safeDoc.name = safeName;
    const checked = validateUiTemplateData(safeDoc, { allowMissingName: true });
    const rec = {
      id: 'uitpl_' + Date.now() + Math.random().toString(36).slice(2, 6),
      name: safeName,
      at: Date.now(),
      doc: checked
    };
    await wrap(tx(UI_TEMPLATES, 'readwrite').put(rec));
    return rec;
  }
  function listUiTemplates() {
    if (!db) return Promise.resolve([]);
    return new Promise((resolve) => {
      const out = [];
      const req = tx(UI_TEMPLATES, 'readonly').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) { resolve(out.sort((a, b) => b.at - a.at)); return; }
        out.push({ id: cur.value.id, name: cur.value.name, at: cur.value.at, doc: cur.value.doc });
        cur.continue();
      };
      req.onerror = () => {
        diag('storage', '读取本地记录失败', req.error);
        resolve(out);
      };
    });
  }
  const getUiTemplate = (id) => (db ? wrap(tx(UI_TEMPLATES, 'readonly').get(id)) : Promise.resolve(null));
  async function deleteUiTemplate(id) {
    if (!db) return false;
    await wrap(tx(UI_TEMPLATES, 'readwrite').delete(id));
    return true;
  }

  /* N3 组件级对比：快照 vs 当前。返回条目列表，kind 决定回滚动作 */
  function diffSnapshot(data) {
    const out = [];
    if (!data) return out;
    const curDocs = S.docs;
    (data.order || Object.keys(data.docs || {})).forEach((id) => {
      if (!curDocs[id]) {
        out.push({ kind: 'docRemoved', docId: id, name: (data.docs[id] || {}).name || id, desc: '整份界面在当前已删除' });
        return;
      }
      const sd = data.docs[id];
      const cd = curDocs[id];
      const sComps = {}, cComps = {};
      (sd.comps || []).forEach((c) => { sComps[c.id] = c; });
      (cd.comps || []).forEach((c) => { cComps[c.id] = c; });
      Object.keys(sComps).forEach((cid) => {
        if (!cComps[cid]) out.push({ kind: 'compRemoved', docId: id, docName: sd.name || id, compId: cid, name: sComps[cid].name || cid, desc: '组件在当前已删除' });
        else if (JSON.stringify(sComps[cid]) !== JSON.stringify(cComps[cid])) {
          out.push({ kind: 'compChanged', docId: id, docName: sd.name || id, compId: cid, name: sComps[cid].name || cid, desc: '组件属性有改动' });
        }
      });
      Object.keys(cComps).forEach((cid) => {
        if (!sComps[cid]) out.push({ kind: 'compAdded', docId: id, docName: sd.name || id, compId: cid, name: cComps[cid].name || cid, desc: '快照之后新增的组件' });
      });
      const emptyNorm = (v) => (v === undefined || v === null || (Array.isArray(v) && !v.length)
        || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length))
        ? null : JSON.stringify(v);
      const docDiff = Object.keys(Object.assign({}, sd, cd)).some((kk) => {
        if (kk === 'comps') return false;
        return emptyNorm(sd[kk]) !== emptyNorm(cd[kk]);
      });
      if (docDiff) {
        out.push({ kind: 'docChanged', docId: id, docName: sd.name || id, desc: '界面级属性 / 参考线 / 槽位规则有改动' });
      }
    });
    (S.order || []).forEach((id) => {
      if (!data.docs || !data.docs[id]) out.push({ kind: 'docAdded', docId: id, name: (curDocs[id] || {}).name || id, desc: '快照之后新增的界面' });
    });
    return out;
  }

  /* N3 部分回滚：只把勾选的条目恢复成快照的样子 */
  async function applyPartialRollback(id, items) {
    const data = await readSnapshotData(id);
    if (!data || !Array.isArray(items)) return 0;
    let n = 0;
    items.forEach((it) => {
      const sd = data.docs ? data.docs[it.docId] : null;
      const cd = S.docs[it.docId];
      if (it.kind === 'docRemoved') {
        if (sd && !cd) {
          S.docs[it.docId] = JSON.parse(JSON.stringify(sd));
          if (S.order.indexOf(it.docId) < 0) S.order.push(it.docId);
          n++;
        }
        return;
      }
      if (it.kind === 'docAdded') {
        if (S.docs[it.docId]) {
          delete S.docs[it.docId];
          S.order = S.order.filter((x) => x !== it.docId);
          n++;
        }
        return;
      }
      if (!sd || !cd) return;
      if (it.kind === 'compRemoved') {
        const sc = (sd.comps || []).find((c) => c.id === it.compId);
        if (sc && !cd.comps.some((c) => c.id === it.compId)) { cd.comps.push(JSON.parse(JSON.stringify(sc))); n++; }
      } else if (it.kind === 'compAdded') {
        const before = cd.comps.length;
        cd.comps = cd.comps.filter((c) => c.id !== it.compId);
        if (cd.comps.length !== before) n++;
      } else if (it.kind === 'compChanged') {
        const sc = (sd.comps || []).find((c) => c.id === it.compId);
        const idx = cd.comps.findIndex((c) => c.id === it.compId);
        if (sc && idx >= 0) { cd.comps[idx] = JSON.parse(JSON.stringify(sc)); n++; }
      } else if (it.kind === 'docChanged') {
        Object.keys(sd).forEach((k) => {
          if (k === 'comps') return;
          cd[k] = JSON.parse(JSON.stringify(sd[k]));
        });
        n++;
      }
    });
    if (n) {
      if (S.order.indexOf(S.active) < 0) S.active = S.order[0] || null;
      store.resetHistory();
      await saveNow();
      emit();
    }
    return n;
  }

  async function createFromTemplate(tplId, name) {
    if (!db) return null;
    const t = await wrap(tx(TEMPLATES, 'readonly').get(tplId));
    if (!t || !t.project) throw new Error('模板不存在');
    const p = normalizeProject(JSON.parse(JSON.stringify(t.project)));
    p.id = store.uid('prj');
    p.name = name || (t.name + ' 副本');
    p.createdAt = p.updatedAt = Date.now();
    p.thumb = '';
    await putProject(p);
    S.projectList.unshift(metaOf(p));
    if (DC.assets) {
      if (Array.isArray(t.assets) && t.assets.length) {
        for (const a of t.assets) {
          try { await DC.assets.put(Object.assign({}, a, { projectId: p.id })); }
          catch (e) { diag('assets', '从模板创建项目时素材写入失败：' + (a.path || a.name || '未知素材'), e); }
        }
      } else if (DC.assets.copyProject) {
        await DC.assets.copyProject(t.project.id, p.id);
      }
    }
    emit();
    return p;
  }

  const active = () => S.activeProject || null;
  const activeId = () => S.activeProjectId || null;

  function uniqueDocName(base, selfId, docs) {
    const map = docs || S.docs || {};
    const used = new Set(Object.keys(map).filter((id) => id !== selfId).map((id) => map[id] && map[id].name).filter(Boolean));
    const root = String(base || '新配置').trim() || '新配置';
    let name = root, i = 2;
    while (used.has(name)) name = root + '_' + (i++);
    return name;
  }

  /* ---------------- 配置文件（子项目） ---------------- */
  function docById(id) {
    return (S.docs && S.docs[id]) || null;
  }

  function configList() {
    return S.order.map((id) => S.docs[id]).filter(Boolean);
  }

  async function createConfig(opts) {
    opts = opts || {};
    const p = active();
    if (!p) throw new Error('没有打开项目');
    const d = store.newDoc(uniqueDocName(opts.name || '新配置'), opts.match || p.settings.defaultMatch || 'GuiInventory');
    if (opts.canvas) d.canvas = { w: +opts.canvas.w || 480, h: +opts.canvas.h || 270 };
    if (opts.comps) d.comps = opts.comps;
    p.docs[d.id] = d;
    p.order.push(d.id);
    p.lastDocId = d.id;
    S.docs = p.docs;
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    S.order = p.order;
    S.active = d.id;
    S.sel = [];
    store.resetHistory();
    touch(p);
    await saveNow();
    return d;
  }

  async function openConfig(id) {
    if (!S.docs[id]) return false;
    S.active = id;
    S.sel = [];
    store.resetHistory();
    if (S.activeProject) S.activeProject.lastDocId = id;
    await saveNow();
    return true;
  }

  async function deleteConfig(id) {
    const p = active();
    if (!p || !S.docs[id]) return false;
    delete p.docs[id];
    p.order = p.order.filter((x) => x !== id);
    if (S.docs === p.docs) {
      S.order = p.order;
      const wasActive = S.active === id;
      if (wasActive) S.active = p.order[0] || null;
      S.sel = [];
      // 只有删掉当前活动配置才清撤销栈；删其它配置保留活动配置的撤销历史
      if (wasActive) store.resetHistory();
    }
    p.lastDocId = S.active;
    touch(p);
    await saveNow();
    return true;
  }

  async function duplicateConfig(id) {
    const p = active();
    const src = S.docs[id];
    if (!p || !src) return false;
    const d = JSON.parse(JSON.stringify(src));
    d.id = store.uid('doc');
    d.name = (src.name || '配置') + '_copy';
    if (d.match === 'custom') d.matchCustom = d.name;
    const idMap = {};
    d.comps.forEach((c) => {
      const old = c.id;
      c.id = store.uid('c');
      idMap[old] = c.id;
    });
    d.comps.forEach((c) => { if (c.parent && idMap[c.parent]) c.parent = idMap[c.parent]; });
    const i = p.order.indexOf(id);
    p.order.splice(i >= 0 ? i + 1 : p.order.length, 0, d.id);
    p.docs[d.id] = d;
    S.docs = p.docs; S.order = p.order;
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    touch(p);
    if (DC.autosave) DC.autosave();
    return d;
  }

  async function renameConfig(id, name) {
    const d = S.docs[id];
    if (!d) return false;
    const oldName = d.name;
    d.name = uniqueDocName(String(name || '').trim() || d.name, id);
    // 自定义匹配若仍是旧名（自动派生）才跟随改名；用户改过的匹配模式原样保留
    if (d.match === 'custom' && (d.matchCustom === oldName || d.matchCustom === undefined || d.matchCustom === '')) {
      d.matchCustom = d.name;
    }
    if (S.activeProject) touch(S.activeProject);
    await saveNow();
    return true;
  }

  S.dirty = false;
  S.savedAt = 0;
  S.projectList = [];

  /* v1.0.0 项目标签 / 重命名：活动项目直接改内存并落盘，非活动项目读改写工程记录 */
  async function updateProjectMeta(id, patch) {
    if (!db || !id) return false;
    const pt = patch || {};
    const applyTo = (p) => {
      if (pt.name !== undefined) { const n = String(pt.name || '').trim(); if (n) p.name = n.slice(0, 60); }
      if (pt.tags !== undefined) {
        const arr = Array.isArray(pt.tags) ? pt.tags : [];
        p.tags = Array.from(new Set(arr.map((x) => String(x || '').trim()).filter(Boolean))).slice(0, 8);
      }
      if (pt.desc !== undefined) p.desc = String(pt.desc || '').slice(0, 200);
      return p;
    };
    try {
      const act = S.activeProject && S.activeProject.id === id ? S.activeProject : null;
      if (act) {
        applyTo(act);
        touch(act);
        await saveNow();
        const i = S.projectList.findIndex((x) => x.id === id);
        if (i >= 0) S.projectList[i] = metaOf(act);
      } else {
        const rec = await wrap(tx(PROJECTS, 'readonly').get(id));
        if (!rec || !rec.value) return false;
        applyTo(rec.value);
        await wrap(tx(PROJECTS, 'readwrite').put(rec.value));
        await putMeta(rec.value);
        const i = S.projectList.findIndex((x) => x.id === id);
        if (i >= 0) S.projectList[i] = metaOf(rec.value);
      }
      return true;
    } catch (e) { return false; }
  }

  DC.projects = {
    init, list, get, create, open, saveNow, autosave, markDirty, remove, duplicate, updateProjectMeta,
    importRecord, replaceFromRecord, active, activeId, blankProject, normalizeProject, metaOf, onChange, syncSlotRegistry,
    docById, configList, uniqueDocName, createConfig, openConfig, deleteConfig, duplicateConfig, renameConfig,
    saveTemplate, listTemplates, getTemplate, renameTemplate, removeTemplate, createFromTemplate,
    createSnapshot, listSnapshots, countSnapshots, removeSnapshot, restoreSnapshot,
    readSnapshotData, diffSnapshot, applyPartialRollback,
    pushFileHistory, listFileHistory, readFileHistory, clearFileHistory,
    saveAnimPreset, listAnimPresets, deleteAnimPreset,
    saveFavorite, listFavorites, getFavorite, deleteFavorite,
    saveUiTemplate, listUiTemplates, getUiTemplate, deleteUiTemplate,
    importLimits: IMPORT_LIMITS,
    validateComponents, validateFavoriteRecord, validateFavoritesData, validateUiTemplateData,
    deleteTestDB, storageFailed: () => !!S.storageFailed
  };
})();
