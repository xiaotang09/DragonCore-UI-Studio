/* ===========================================================
   favorites.js — 组件收藏夹 + 界面模板库（簇16）
   - 组件收藏：选中组件（含后代）存 IndexedDB，跨项目插入；可导出 .json 分享
   - 界面模板：当前界面存为模板（match/画布/属性/Functions/组件/SlotConfig），
     新建向导可套用；导出 .dcui.json 分享
   贴图/字体引用全局素材库路径：跨项目插入时缺的素材画布会亮「缺图」黄角标并 toast 提示。
   收藏/模板里的组件 id 在插入时全部重映射，父级引用同步修；悬空父级断开成顶层。
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store;
  const safeEl = (tag, cls, text) => {
    if (DC.domSafe && DC.domSafe.el) return DC.domSafe.el(tag, cls, text);
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };
  const compCount = (comps) => Array.isArray(comps) ? comps.length : 0;

  const isColor = (v) => !!(DC.assets && DC.assets.isColor && DC.assets.isColor(v));
  const hasAsset = (v) => !!(DC.assets && DC.assets.get && DC.assets.get(v));

  /* ---------- 组件收藏 ---------- */
  /* 按 parent 链收齐选中顶层组件 + 全部后代（保持文档内顺序） */
  function collectSubtree(doc, rootIds) {
    const byParent = {};
    (doc.comps || []).forEach((c) => {
      const pid = c.parent || null;
      (byParent[pid] = byParent[pid] || []).push(c);
    });
    const out = [];
    const walk = (pid) => {
      (byParent[pid] || []).forEach((c) => { out.push(c); walk(c.id); });
    };
    rootIds.forEach((id) => {
      const root = (doc.comps || []).find((c) => c.id === id);
      if (!root) return;
      out.push(root);  // 根组件自己也要收（walk 只收后代）
      walk(id);
    });
    return out;
  }

  async function saveSelectedDialog() {
    const sel = store.selected();
    if (!sel.length) { DC.toast('先选中要收藏的组件（可多选）', 'err'); return null; }
    const d = store.doc();
    if (!d) return null;
    const nm = await DC.inputDialog({ title: '收藏组件', label: '收藏名', value: sel[0].name || '我的组件' });
    if (!nm || !nm.trim()) return null;
    return saveSelected(nm.trim());
  }

  /* 多选时只收顶层选中（父级也被选时不重复收后代） */
  async function saveSelected(name) {
    const sel = store.selected();
    if (!sel.length) { DC.toast('先选中要收藏的组件', 'err'); return null; }
    const d = store.doc();
    if (!d) return null;
    const selIds = sel.map((c) => c.id);
    const tops = selIds.filter((id) => {
      let p = (store.byId(id) || {}).parent || null;
      while (p) {
        if (selIds.indexOf(p) >= 0) return false;
        const pc = (d.comps || []).find((x) => x.id === p);
        p = pc ? (pc.parent || null) : null;
      }
      return true;
    });
    const comps = JSON.parse(JSON.stringify(collectSubtree(d, tops)));
    if (!comps.length) { DC.toast('选中的组件不在当前界面里', 'err'); return null; }
    // 剥编辑器专用态（导出守则）；动画 c.anim 保留随收藏走
    comps.forEach((c) => { delete c.pos; delete c.masterId; });
    const rec = await DC.projects.saveFavorite(name, comps);
    DC.toast('已收藏「' + name + '」（' + comps.length + ' 个组件）', 'ok');
    return rec;
  }

  /* 插入收藏：新 id + 父级重映射 + 防重名 + 缺素材统计 */
  async function insertFavorite(id) {
    const fav = await DC.projects.getFavorite(id);
    if (!fav) { DC.toast('收藏不存在了', 'err'); return 0; }
    const d = store.doc();
    if (!d) { DC.toast('先打开一个界面', 'err'); return 0; }
    let checked;
    try {
      checked = DC.projects.validateFavoriteRecord({ name: fav.name || '收藏', comps: fav.comps });
    } catch (e) {
      DC.toast('收藏数据无效：' + e.message, 'err');
      return 0;
    }
    const comps = JSON.parse(JSON.stringify(checked.comps));
    if (!comps.length) return 0;
    const idMap = Object.create(null);
    comps.forEach((c) => { const nid = store.uid('c'); idMap[c.id] = nid; c.id = nid; });
    comps.forEach((c) => {
      if (c.parent && idMap[c.parent]) c.parent = idMap[c.parent];
      else if (c.parent) c.parent = null;
    });
    const taken = new Set(store.comps().map((c) => c.name));
    comps.forEach((c) => {
      const base = c.name || '组件';
      let n = base, i = 2;
      while (taken.has(n)) n = base + '_' + (i++);
      taken.add(n);
      c.name = n;
    });
    store.addComps(comps, '插入收藏「' + fav.name + '」');
    let missing = 0;
    comps.forEach((c) => {
      ['texture', 'textureHovered', 'font'].forEach((k) => {
        const v = c.p && c.p[k];
        if (typeof v === 'string' && v && !isColor(v) && !hasAsset(v)) missing++;
      });
    });
    DC.app.refreshAll();
    DC.autosave();
    DC.toast('已插入 ' + comps.length + ' 个组件'
      + (missing ? '（' + missing + ' 个贴图/字体在本机素材库缺失，画布会亮缺图角标）' : ''), missing ? 'warn' : 'ok');
    return comps.length;
  }

  /* 导出 / 导入（.json 分享） */
  async function buildFavoritesExport() {
    const list = await DC.projects.listFavorites();
    return {
      kind: 'dragoncore-favorites', v: 1, exportedAt: Date.now(),
      favorites: list.map((r) => ({ name: r.name, at: r.at, comps: r.comps }))
    };
  }
  async function exportFavorites() {
    const data = await buildFavoritesExport();
    const text = JSON.stringify(data, null, 1);
    const fname = '组件收藏-' + new Date().toISOString().slice(0, 10) + '.json';
    const api = window.electronAPI;
    if (api && api.saveFile) {
      const r = await api.saveFile({
        title: '导出组件收藏', defaultPath: fname, content: text,
        filters: [{ name: 'JSON', extensions: ['json'] }]
      });
      if (r && r.ok) DC.toast('已导出 ' + data.favorites.length + ' 条收藏：' + r.path, 'ok');
      return;
    }
    DC.io.download(fname, text, 'application/json');
    DC.toast('已导出 ' + data.favorites.length + ' 条收藏', 'ok');
  }
  async function readImportJson(file) {
    const maxBytes = DC.projects.importLimits.maxImportBytes;
    if (file.size > maxBytes) throw new Error('文件超过大小上限（' + Math.floor(maxBytes / 1024) + ' KB）');
    const text = await file.text();
    const bytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : text.length;
    if (bytes > maxBytes) throw new Error('文件超过大小上限（' + Math.floor(maxBytes / 1024) + ' KB）');
    try { return JSON.parse(text); }
    catch (e) { throw new Error('JSON 解析失败：' + e.message); }
  }

  /* 导入收藏 JSON：先校验完整文件，再逐条入库；返回条数 */
  async function importFavoritesData(data) {
    const records = DC.projects.validateFavoritesData(data);
    let n = 0;
    for (const rec of records) {
      await DC.projects.saveFavorite(rec.name, rec.comps);
      n++;
    }
    return n;
  }
  function importFavoritesDialog() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async () => {
      const f = (inp.files || [])[0];
      if (!f) return;
      try {
        const n = await importFavoritesData(await readImportJson(f));
        DC.toast('已导入 ' + n + ' 条收藏', 'ok');
        managerDialog();
      } catch (e) { DC.toast('导入失败：' + e.message, 'err'); }
    };
    inp.click();
  }

  /* 收藏夹面板 */
  function managerDialog() {
    DC.projects.listFavorites().then((list) => {
      DC.modal.open({
        title: '组件收藏夹 · ' + list.length + ' 条',
        wide: true,
        body: (body) => {
          body.appendChild(DC.modal.hint('收藏保存在本机（IndexedDB），任何项目都能插入；贴图引用全局素材库路径，缺的素材画布会亮缺图角标。'));
          if (!list.length) {
            body.appendChild(DC.modal.hint('还没有收藏：选中组件 → 右键「存选中为收藏…」。'));
          }
          list.forEach((r) => {
            const row = document.createElement('div');
            row.className = 'sd-file';
            row.appendChild(safeEl('b', '', r.name));
            row.appendChild(safeEl('span', 'sd-dim', compCount(r.comps) + ' 个组件 · '
              + new Date(r.at).toLocaleDateString()));
            const ins = document.createElement('button');
            ins.className = 'btn xs primary';
            ins.textContent = '插入';
            ins.onclick = () => { DC.modal.close(); insertFavorite(r.id); };
            const del = document.createElement('button');
            del.className = 'btn xs ghost';
            del.textContent = '删除';
            del.onclick = async () => {
              const okGo = await DC.confirm('删除收藏「' + r.name + '」？', { okText: '删除', danger: true });
              if (!okGo) return;
              await DC.projects.deleteFavorite(r.id);
              DC.modal.close();
              managerDialog();
            };
            row.appendChild(ins);
            row.appendChild(del);
            body.appendChild(row);
          });
        },
        footer: (foot) => {
          const add = document.createElement('button');
          add.className = 'btn sm primary';
          add.textContent = '存选中为收藏…';
          add.onclick = async () => { DC.modal.close(); await saveSelectedDialog(); };
          const exp = document.createElement('button');
          exp.className = 'btn sm';
          exp.textContent = '导出全部…';
          exp.onclick = () => exportFavorites();
          const imp = document.createElement('button');
          imp.className = 'btn sm';
          imp.textContent = '导入…';
          imp.onclick = () => importFavoritesDialog();
          const closeBtn = document.createElement('button');
          closeBtn.className = 'btn sm ghost';
          closeBtn.textContent = '关闭';
          closeBtn.onclick = () => DC.modal.close();
          foot.appendChild(add);
          foot.appendChild(exp);
          foot.appendChild(imp);
          foot.appendChild(closeBtn);
        }
      });
    }).catch((e) => DC.toast('读收藏失败：' + e.message, 'err'));
  }

  /* ---------- 界面模板（.dcui） ---------- */
  function docTemplateOf(d) {
    const comps = (d.comps || []).map((c) => {
      const o = {
        id: c.id, name: c.name, type: c.type,
        p: JSON.parse(JSON.stringify(c.p || {})),
        actions: JSON.parse(JSON.stringify(c.actions || {})),
        parent: c.parent || null
      };
      if (c.anim) o.anim = JSON.parse(JSON.stringify(c.anim));
      return o;
    });
    return {
      v: 1, kind: 'dragoncore-ui-template',
      name: d.name, match: d.match, matchCustom: d.matchCustom || '',
      canvas: d.canvas ? JSON.parse(JSON.stringify(d.canvas)) : null,
      props: JSON.parse(JSON.stringify(d.props || {})),
      funcs: JSON.parse(JSON.stringify(d.funcs || {})),
      funcExtra: JSON.parse(JSON.stringify(d.funcExtra || {})),
      slotConfig: d.slotConfig ? JSON.parse(JSON.stringify(d.slotConfig)) : null,
      comps
    };
  }

  async function saveCurrentAsDialog() {
    const d = store.doc();
    if (!d) { DC.toast('先打开一个界面', 'err'); return null; }
    const nm = await DC.inputDialog({ title: '界面存为模板', label: '模板名', value: d.name });
    if (!nm || !nm.trim()) return null;
    const tpl = docTemplateOf(d);
    tpl.name = nm.trim().slice(0, DC.projects.importLimits.maxTemplateNameLength);
    const rec = await DC.projects.saveUiTemplate(tpl.name, tpl);
    DC.toast('已保存模板「' + tpl.name + '」（新建向导与工具卡可用）', 'ok');
    return rec;
  }

  function missingAssetsOf(tpl) {
    const miss = new Set();
    (Array.isArray(tpl && tpl.comps) ? tpl.comps : []).forEach((c) => {
      ['texture', 'textureHovered', 'font'].forEach((k) => {
        const v = c.p && c.p[k];
        if (typeof v === 'string' && v && !isColor(v) && !hasAsset(v)) miss.add(v);
      });
    });
    return Array.from(miss);
  }

  /* 模板 → 新文档：唯一界面名、组件新 id + 父级重映射 + 文档内防重名 */
  function docFromTemplate(tpl, nameOverride) {
    tpl = DC.projects.validateUiTemplateData(tpl, { allowMissingName: true });
    const d = store.newDoc('', tpl.match === undefined ? 'custom' : String(tpl.match));
    const base = String(nameOverride || tpl.name || '模板界面');
    let nm = base, i = 2;
    while (store.docList().some((x) => x.name === nm)) nm = base + '_' + (i++);
    d.name = nm;
    d.matchCustom = tpl.matchCustom || (d.match === 'custom' ? nm : '');
    d.canvas = tpl.canvas ? JSON.parse(JSON.stringify(tpl.canvas)) : { w: 480, h: 270 };
    d.props = JSON.parse(JSON.stringify(tpl.props || {}));
    d.funcs = JSON.parse(JSON.stringify(tpl.funcs || {}));
    d.funcExtra = JSON.parse(JSON.stringify(tpl.funcExtra || {}));
    if (tpl.slotConfig) d.slotConfig = JSON.parse(JSON.stringify(tpl.slotConfig));
    const comps = JSON.parse(JSON.stringify(tpl.comps || []));
    const idMap = Object.create(null);
    comps.forEach((c) => { const nid = store.uid('c'); idMap[c.id] = nid; c.id = nid; });
    comps.forEach((c) => { c.parent = (c.parent && idMap[c.parent]) ? idMap[c.parent] : null; });
    const taken = new Set();
    comps.forEach((c) => {
      const b = c.name || '组件';
      let n = b, j = 2;
      while (taken.has(n)) n = b + '_' + (j++);
      taken.add(n);
      c.name = n;
    });
    d.comps = comps;
    return d;
  }

  async function applyTemplate(id) {
    const rec = await DC.projects.getUiTemplate(id);
    if (!rec || !rec.doc) { DC.toast('模板不存在了', 'err'); return null; }
    return applyTemplateData(rec.doc);
  }

  async function applyTemplateData(tpl) {
    tpl = DC.projects.validateUiTemplateData(tpl, { allowMissingName: true });
    const d = docFromTemplate(tpl);
    store.S.docs[d.id] = d;
    store.S.order.push(d.id);
    store.S.active = d.id;
    store.S.sel = [];
    store.resetHistory('套用界面模板');
    DC.app.refreshAll();
    DC.app.syncDocSelect();
    DC.autosave && DC.autosave();
    const miss = missingAssetsOf(tpl);
    DC.toast('已创建「' + d.name + '」（' + d.comps.length + ' 个组件）'
      + (miss.length ? '（缺素材：' + miss.slice(0, 3).join('、') + (miss.length > 3 ? ' 等' : '') + '）' : ''),
      miss.length ? 'warn' : 'ok');
    return d;
  }

  function compsLen(tpl) { return compCount(tpl && tpl.comps); }

  /* 从文件导入 .dcui.json：创建文档并收进「我的模板」 */
  function importTemplateDialog() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async () => {
      const f = (inp.files || [])[0];
      if (!f) return;
      try {
        const raw = await readImportJson(f);
        const tpl = DC.projects.validateUiTemplateData(raw, { allowMissingName: true });
        const fallback = f.name.replace(/\.json$/i, '');
        const tplName = String(tpl.name || fallback).trim() || '导入模板';
        await DC.projects.saveUiTemplate(tplName.slice(0, DC.projects.importLimits.maxTemplateNameLength), tpl);
        await applyTemplateData(tpl);
      } catch (e) { DC.toast('导入失败：' + e.message, 'err'); }
    };
    inp.click();
  }

  async function exportCurrentDialog() {
    const d = store.doc();
    if (!d) { DC.toast('先打开要导出的界面', 'err'); return; }
    const tpl = docTemplateOf(d);
    const text = JSON.stringify(tpl, null, 1);
    const fname = (d.name || '界面') + '.dcui.json';
    const api = window.electronAPI;
    if (api && api.saveFile) {
      const r = await api.saveFile({
        title: '导出界面模板', defaultPath: fname, content: text,
        filters: [{ name: '界面模板', extensions: ['json'] }]
      });
      if (r && r.ok) DC.toast('已导出界面模板：' + r.path, 'ok');
      return;
    }
    DC.io.download(fname, text, 'application/json');
    DC.toast('已导出界面模板', 'ok');
  }

  /* 模板库面板：我的模板列表 + 导入/导出 */
  function uiTplDialog() {
    DC.projects.listUiTemplates().then((list) => {
      DC.modal.open({
        title: '界面模板库 · ' + list.length + ' 个',
        wide: true,
        body: (body) => {
          body.appendChild(DC.modal.hint('模板保存 match/画布/属性/Functions/组件/SlotConfig，套用时创建为新界面（组件名与 id 自动重排）。可导出 .dcui.json 分享给别人导入。'));
          if (!list.length) {
            body.appendChild(DC.modal.hint('还没有模板：把当前界面存为模板，或从文件导入。'));
          }
          list.forEach((r) => {
            const row = document.createElement('div');
            row.className = 'sd-file';
            const match = r.doc && typeof r.doc.match === 'string' && r.doc.match ? r.doc.match : 'custom';
            row.appendChild(safeEl('b', '', r.name));
            row.appendChild(safeEl('span', 'sd-dim', compsLen(r.doc) + ' 个组件 · ' + match
              + ' · ' + new Date(r.at).toLocaleDateString()));
            const use = document.createElement('button');
            use.className = 'btn xs primary';
            use.textContent = '套用';
            use.onclick = async () => { DC.modal.close(); try { await applyTemplate(r.id); } catch (e) { DC.toast(e.message, 'err'); } };
            const exp = document.createElement('button');
            exp.className = 'btn xs';
            exp.textContent = '导出';
            exp.onclick = async () => {
              const api = window.electronAPI;
              const text = JSON.stringify(r.doc, null, 1);
              if (api && api.saveFile) {
                const rr = await api.saveFile({ title: '导出界面模板', defaultPath: r.name + '.dcui.json', content: text, filters: [{ name: '界面模板', extensions: ['json'] }] });
                if (rr && rr.ok) DC.toast('已导出：' + rr.path, 'ok');
              } else { DC.io.download(r.name + '.dcui.json', text, 'application/json'); }
            };
            const del = document.createElement('button');
            del.className = 'btn xs ghost';
            del.textContent = '删除';
            del.onclick = async () => {
              const okGo = await DC.confirm('删除模板「' + r.name + '」？', { okText: '删除', danger: true });
              if (!okGo) return;
              await DC.projects.deleteUiTemplate(r.id);
              DC.modal.close();
              uiTplDialog();
            };
            row.appendChild(use);
            row.appendChild(exp);
            row.appendChild(del);
            body.appendChild(row);
          });
        },
        footer: (foot) => {
          const saveBtn = document.createElement('button');
          saveBtn.className = 'btn sm primary';
          saveBtn.textContent = '当前界面存为模板…';
          saveBtn.onclick = async () => { DC.modal.close(); await saveCurrentAsDialog(); };
          const imp = document.createElement('button');
          imp.className = 'btn sm';
          imp.textContent = '从文件导入…';
          imp.onclick = () => importTemplateDialog();
          const closeBtn = document.createElement('button');
          closeBtn.className = 'btn sm ghost';
          closeBtn.textContent = '关闭';
          closeBtn.onclick = () => DC.modal.close();
          foot.appendChild(saveBtn);
          foot.appendChild(imp);
          foot.appendChild(closeBtn);
        }
      });
    }).catch((e) => DC.toast('读模板失败：' + e.message, 'err'));
  }

  DC.favorites = { saveSelected, saveSelectedDialog, insertFavorite, buildFavoritesExport, exportFavorites, importFavoritesData, importFavoritesDialog, managerDialog, collectSubtree };
  DC.uiTpl = { docTemplateOf, docFromTemplate, applyTemplate, applyTemplateData, saveCurrentAsDialog, exportCurrentDialog, importTemplateDialog, uiTplDialog, missingAssetsOf };
})();
