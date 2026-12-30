/* ===========================================================
   store.js — 文档模型 / 状态 / 撤销重做
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  const { TYPES } = DC.schema;

  let uidN = 0;
  const uid = (pre) => (pre || 'c') + '_' + (Date.now().toString(36).slice(-4)) + (uidN++).toString(36) + Math.random().toString(36).slice(2, 5);

  function newDoc(name, match) {
    const pj = (S.project && S.project.settings) || {};
    const cv = pj.defaultCanvas || pj.canvas || { w: 480, h: 270 };
    return {
      id: uid('doc'),
      name: name || '新界面',
      match: match || pj.defaultMatch || pj.match || 'GuiInventory',
      matchCustom: '',
      canvas: { w: +cv.w || 480, h: +cv.h || 270 },
      bgAsset: null,
      props: { allowEscClose: true },
      funcs: {},
      comps: [],
      slotConfig: {},
      extra: {}
    };
  }

  function createComp(type, patch) {
    const def = TYPES[type] || TYPES.texture;
    const p = { x: 10, y: 10 };
    Object.assign(p, def.def || {});
    if (patch) Object.assign(p, patch);
    const c = {
      id: uid('c'),
      name: patch && patch.name ? patch.name : baseName(type),
      type,
      p,
      actions: {},
      parent: null,
      locked: false,
      frozen: false,
      off: false
    };
    // 实体尺寸由模型决定；编辑器默认宽高只用于预览，不改就不写进 yml
    if (type === 'entity') c.autoKeys = { width: p.width, height: p.height };
    return c;
  }

  function baseName(type) {
    const t = TYPES[type] || TYPES.texture;
    const d = S.docs[S.active];
    const list = d ? d.comps : [];
    const n = list.filter((c) => c.type === type).length + 1;
    return t.name + n;
  }

  const S = {
    docs: {},
    order: [],
    active: null,
    groupPath: [],
    sel: [],
    zoom: 1,
    preview: false,
    dirty: false,
    slotSel: null
  };
  DC.S = S;

  const listeners = [];
  const listen = (fn) => {
    listeners.push(fn);
    return () => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  };
  const emit = (evt, data) => listeners.slice().forEach((f) => {
    try { f(evt, data); } catch (e) {
      if (DC.diag && DC.diag.push) DC.diag.push('listener', e.message || e, e.stack);
    }
  });

  /* ---------- 历史（O1 差量化） ----------
     每条历史不再是一整份项目 JSON，而是 { docs: {id: 序列化串}, order, active, sel, shared }：
     - 只有「活动文档 + 脏文档 + 池里没有的文档」会重新序列化；
     - 未变更的文档复用上一条历史里的同一个字符串引用（内存按引用共享）；
     - 去重、体积统计都按唯一字符串计算；
     - restore 兼容旧格式（整包字符串）与新格式。 */
  const hist = { stack: [], labels: [], idx: -1, max: 150, maxBytes: 24 * 1024 * 1024, trimmed: false };
  const dirtyDocs = new Set();
  const docPool = {};
  const markAllDirty = () => { Object.keys(S.docs).forEach((id) => dirtyDocs.add(id)); };
  /* S.docs 被外部整体替换（打开项目 / 快照恢复 / 导入）时必须调用：旧池串对新对象无效 */
  function invalidateDocPool() {
    Object.keys(docPool).forEach((id) => { delete docPool[id]; });
    dirtyDocs.clear();
  }
  function sharedOfProject() {
    const p = S.project || (DC.projects && DC.projects.active && DC.projects.active());
    if (!p) return null;
    /* 必须深克隆：快照对象里的 shared 若引用活数组，后续改动会「改写」历史条目 */
    return JSON.parse(JSON.stringify({
      name: p.name, desc: p.desc, icon: p.icon, color: p.color,
      settings: p.settings, constants: p.constants, theme: p.theme, tokens: p.tokens, fonts: p.fonts,
      sharedSlots: p.sharedSlots, slotRegistry: p.slotRegistry, slotScript: p.slotScript,
      funcLib: p.funcLib, textures: p.textures
    }));
  }
  function snapshotObj() {
    const prev = hist.idx >= 0 ? hist.stack[hist.idx] : null;
    const docs = {};
    Object.keys(S.docs).forEach((id) => {
      let str = (id === S.active || dirtyDocs.has(id) || !docPool[id])
        ? JSON.stringify(S.docs[id]) : docPool[id];
      if (prev && prev.docs && typeof prev.docs[id] === 'string' && prev.docs[id] === str) str = prev.docs[id];
      docPool[id] = str;
      dirtyDocs.delete(id);
      docs[id] = str;
    });
    return { docs, order: S.order.slice(), active: S.active, sel: S.sel.slice(), shared: sharedOfProject() };
  }
  function snapshot() { return snapshotObj(); }
  /* 项目共享层历史：传入修改前的共享层快照，文档部分用当前状态 */
  function pushProjectHistory(shared, label) {
    const o = snapshotObj();
    o.shared = shared || null;
    return pushSnapshot(o, label || '项目设置');
  }
  function pushHistory(label) {
    return pushSnapshot(snapshotObj(), label);
  }

  /* 压入一个「已存在的」快照。输入框在 focus 时记下编辑前快照，首次输入时用它入栈，
     这样连续敲字只产生 1 条历史，undo 一次正好回到编辑前 */
  function pushSnapshot(o, label) {
    if (!o) return false;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch (e) { return false; } }
    if (typeof o !== 'object' || !o.docs) return false;
    /* 去重：与栈顶逐文档比对（未变更文档复用同一字符串引用，比对是 O(1)） */
    const top = hist.idx >= 0 ? hist.stack[hist.idx] : null;
    if (top) {
      let same = top.active === o.active
        && (top.order || []).length === (o.order || []).length
        && (top.order || []).every((x, i) => x === (o.order || [])[i])
        && (top.sel || []).length === (o.sel || []).length
        && (top.sel || []).every((x, i) => x === (o.sel || [])[i])
        && Object.keys(top.docs || {}).length === Object.keys(o.docs || {}).length;
      if (same) {
        for (const id in o.docs) {
          if (top.docs[id] !== o.docs[id]) { same = false; break; }
        }
      }
      if (same && JSON.stringify(top.shared || null) !== JSON.stringify(o.shared || null)) same = false;
      if (same) return false;
    }
    hist.stack = hist.stack.slice(0, hist.idx + 1);
    hist.labels = hist.labels.slice(0, hist.idx + 1);
    hist.stack.push(o);
    hist.labels.push(label || '编辑');
    if (hist.stack.length > hist.max) { hist.stack.shift(); hist.labels.shift(); hist.trimmed = true; }
    /* 大项目按「唯一文档串」总字节裁剪（池化串共享引用，不重复计），保留至少 2 步 */
    let uniq = new Set();
    hist.stack.forEach((en) => { Object.keys(en.docs || {}).forEach((id) => uniq.add(en.docs[id])); });
    let bytes = 0;
    uniq.forEach((str) => { bytes += str.length; });
    while (hist.stack.length > 2 && bytes > hist.maxBytes) {
      const gone = hist.stack.shift();
      Object.keys(gone.docs || {}).forEach((id) => uniq.delete(gone.docs[id]));
      hist.labels.shift();
      hist.trimmed = true;
      bytes = 0;
      uniq.forEach((str) => { bytes += str.length; });
    }
    hist.idx = hist.stack.length - 1;
    S.dirty = true;
    emit('history');
    return true;
  }
  function restore(s) {
    const o = typeof s === 'string' ? JSON.parse(s) : s;
    const docs = {};
    Object.keys(o.docs || {}).forEach((id) => {
      const v = o.docs[id];
      docs[id] = typeof v === 'string' ? JSON.parse(v) : JSON.parse(JSON.stringify(v));
    });
    const order = (o.order || []).filter((id) => docs[id]);
    S.docs = docs; S.order = order; S.active = order.indexOf(o.active) >= 0 ? o.active : order[0]; S.sel = (o.sel || []).slice();
    const p = S.project || (DC.projects && DC.projects.active());
    if (p) { p.docs = docs; p.order = order; p.lastDocId = S.active; }
    if (o.shared) {
      const sh = JSON.parse(JSON.stringify(o.shared));
      const targets = [S.project, S.activeProject].filter((p, i, a) => p && a.indexOf(p) === i);
      targets.forEach((p) => {
        Object.keys(sh).forEach((k) => { p[k] = JSON.parse(JSON.stringify(sh[k])); });
      });
    }
    Object.keys(docPool).forEach((id) => { delete docPool[id]; });
    dirtyDocs.clear();
    emit('doc'); emit('all'); emit('restore');
  }
  function undo() {
    if (hist.idx <= 0) return false;
    hist.idx--;
    restore(hist.stack[hist.idx]);
    emit('history');
    S.dirty = true;
    DC.autosave && DC.autosave();
    return true;
  }
  function redo() {
    if (hist.idx >= hist.stack.length - 1) return false;
    hist.idx++;
    restore(hist.stack[hist.idx]);
    emit('history');
    S.dirty = true;
    DC.autosave && DC.autosave();
    return true;
  }
  function canUndo() { return hist.idx > 0; }
  function canRedo() { return hist.idx < hist.stack.length - 1; }
  function resetHistory(label) {
    hist.stack = [snapshot()];
    hist.labels = [label || '打开界面'];
    hist.idx = 0;
    emit('history');
  }
  function historyList() {
    return hist.stack.map((s, i) => ({ index: i, label: hist.labels[i] || '', current: i === hist.idx }));
  }
  function historyTrimmed() { return hist.trimmed; }
  function gotoHistory(i) {
    if (i < 0 || i >= hist.stack.length || i === hist.idx) return false;
    hist.idx = i;
    restore(hist.stack[i]);
    emit('history');
    S.dirty = true;
    DC.autosave && DC.autosave();
    return true;
  }
  /* MCP 写操作失败/取消时的回滚点：历史栈只做浅拷贝（快照对象本身只读，共享引用很便宜） */
  function historyState() {
    return { stack: hist.stack.slice(), labels: hist.labels.slice(), idx: hist.idx, trimmed: hist.trimmed };
  }
  function restoreHistory(cp) {
    if (!cp || !Array.isArray(cp.stack)) return false;
    hist.stack = cp.stack.slice();
    hist.labels = cp.labels.slice();
    hist.idx = Math.max(0, Math.min(cp.stack.length - 1, Number(cp.idx) || 0));
    hist.trimmed = !!cp.trimmed;
    emit('history');
    return true;
  }

  /* ---------- 文档访问 ---------- */
  const doc = () => S.docs[S.active];
  const docList = () => S.order.map((id) => S.docs[id]);
  const comps = () => (doc() ? doc().comps : []);
  const byId = (id) => comps().find((c) => c.id === id) || null;
  const byName = (name) => comps().find((c) => c.name === name) || null;
  const selected = () => S.sel.map(byId).filter(Boolean);

  const childrenOf = (pid) => comps().filter((c) => c.parent === pid);
  function descendantsOf(id, acc) {
    acc = acc || [];
    comps().forEach((c) => {
      if (c.parent === id) { acc.push(c); descendantsOf(c.id, acc); }
    });
    return acc;
  }

  function nextName(base) {
    const used = new Set(comps().map((c) => c.name));
    if (!used.has(base)) return base;
    let i = 2;
    while (used.has(base + i)) i++;
    return base + i;
  }

  function uniqueName(name, self) {
    let n = name, i = 2;
    while (comps().some((c) => c.name === n && c !== self)) n = name + '_' + i++;
    return n;
  }

  /* ---------- 变更入口 ---------- */
  function transaction(fn, opts) {
    let label = '';
    let silent = false;
    if (typeof opts === 'string') label = opts;
    else if (opts) { label = opts.label || ''; silent = !!opts.silent; }
    fn();
    markAllDirty();
    if (!silent) pushHistory(label || '编辑');
    emit('doc');
    emit('all');
    DC.autosave && DC.autosave();
  }

  function addComp(type, patch, parentId) {
    const c = createComp(type, patch);
    if (parentId) c.parent = parentId;
    transaction(() => { doc().comps.push(c); }, '添加 ' + c.name);
    S.sel = [c.id];
    emit('sel');
    return c;
  }

  function addComps(list, label) {
    transaction(() => { doc().comps.push(...list); }, label || ('添加 ' + list.length + ' 个组件'));
    S.sel = list.map((c) => c.id);
    emit('sel');
  }

  function removeComps(ids) {
    const n = ids.length;
    transaction(() => {
      const kill = new Set();
      ids.forEach((id) => { kill.add(id); descendantsOf(id).forEach((d) => kill.add(d.id)); });
      doc().comps = comps().filter((c) => !kill.has(c.id));
    }, '删除 ' + n + ' 个组件');
    S.sel = [];
    emit('sel');
  }

  function duplicate(ids) {
    const copies = [];
    const nameMap = {};
    ids.forEach((id) => {
      const src = byId(id);
      if (!src) return;
      const make = (c, parentId) => {
        const nc = JSON.parse(JSON.stringify(c));
        nc.id = uid('c');
        const newName = uniqueName(c.name + '_copy');
        if (newName !== c.name) nameMap[c.name] = newName;
        nc.name = newName;
        nc.parent = parentId || null;
        // 复制出来的必须是能操作的：解冻，但保留锁定意图
        nc.frozen = false;
        if (typeof nc.p.x === 'number') nc.p.x += 10;
        if (typeof nc.p.y === 'number') nc.p.y += 10;
        copies.push(nc);
        comps().filter((cc) => cc.parent === c.id).forEach((cc) => make(cc, nc.id));
      };
      make(src, src.parent);
    });
    if (copies.length) {
      // 分组坐标引用旧组名：复制后组名会变，必须同步
      if (DC.ops && DC.ops.remapRefs) DC.ops.remapRefs(copies, nameMap);
      copies.forEach((nc) => {
        if (nc.pos && nc.pos.parent && nameMap[nc.pos.parent]) nc.pos.parent = nameMap[nc.pos.parent];
      });
      transaction(() => comps().push(...copies), '复制 ' + copies.length + ' 个组件');
      S.sel = copies.map((c) => c.id);
      emit('sel');
    }
    return copies;
  }

  function reorder(id, toIndex) {
    transaction(() => {
      const arr = doc().comps;
      const i = arr.findIndex((c) => c.id === id);
      if (i < 0) return;
      const [c] = arr.splice(i, 1);
      arr.splice(Math.max(0, Math.min(arr.length, toIndex)), 0, c);
    }, '调整层级');
  }

  function setProp(id, key, val) {
    const c = byId(id);
    if (!c) return;
    transaction(() => {
      if (val === '' || val === undefined || val === null) delete c.p[key];
      else c.p[key] = val;
    }, '设置 ' + key);
  }

  function setProps(id, obj) {
    const c = byId(id);
    if (!c) return;
    transaction(() => {
      for (const k in obj) {
        const v = obj[k];
        if (v === '' || v === undefined || v === null) delete c.p[k];
        else c.p[k] = v;
      }
    }, '批量设置属性');
  }

  function patchComp(id, obj) {
    const c = byId(id);
    if (!c) return;
    transaction(() => Object.assign(c, obj), '修改组件');
  }

  function addDoc(name, match) {
    const d = newDoc(name, match);
    S.docs[d.id] = d;
    S.order.push(d.id);
    const p = S.project || (DC.projects && DC.projects.active());
    if (p && p.docs === S.docs) {
      p.docs[d.id] = d;
      p.order = S.order;
      p.lastDocId = d.id;
    }
    S.active = d.id;
    S.sel = [];
    resetHistory();
    emit('doc'); emit('all');
    DC.autosave && DC.autosave();
    return d;
  }

  function removeDoc(id) {
    if (S.order.length <= 1) return false;
    const idx = S.order.indexOf(id);
    const wasActive = S.active === id;
    delete S.docs[id];
    delete docPool[id];
    dirtyDocs.delete(id);
    S.order = S.order.filter((x) => x !== id);
    const p = S.project || (DC.projects && DC.projects.active());
    if (p && p.docs === S.docs) {
      delete p.docs[id];
      p.order = S.order;
      p.lastDocId = wasActive ? (S.order[Math.max(0, idx - 1)] || S.order[0]) : p.lastDocId;
    }
    if (wasActive) S.active = S.order[Math.max(0, idx - 1)] || S.order[0];
    S.sel = [];
    pushHistory('删除界面');
    emit('doc'); emit('all');
    DC.autosave && DC.autosave();
    return true;
  }

  function loadProject(data) {
    if (!data || !data.docs) return false;
    S.docs = data.docs;
    S.order = data.order || Object.keys(data.docs);
    S.active = data.active || S.order[0];
    S.sel = [];
    Object.keys(docPool).forEach((id) => { delete docPool[id]; });
    dirtyDocs.clear();
    resetHistory();
    emit('doc'); emit('all');
    return true;
  }

  DC.store = {
    S, uid, newDoc, createComp, listen, emit,
    doc, docList, comps, byId, byName, selected, childrenOf, descendantsOf,
    nextName, uniqueName, transaction, addComp, addComps, removeComps, duplicate,
    reorder, setProp, setProps, patchComp, addDoc, removeDoc, loadProject,
    undo, redo, canUndo, canRedo, resetHistory, pushHistory, pushSnapshot, pushProjectHistory, snapshot, restore,
    historyList, historyTrimmed, gotoHistory, historyState, restoreHistory, invalidateDocPool
  };
})();
