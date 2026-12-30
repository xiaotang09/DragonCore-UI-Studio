/* ===========================================================
   asset-hub.js — v1.2.0 素材工作台（资源页）
   系统：多选/批量、按哈希重复组、未引用、缺失、回收站、详情、引用跳转、
   文件夹导入、替换、重命名（自动重链）、加入全局库。
   =========================================================== */
(function () {
  const DC = window.DC;
  const $ = (id) => document.getElementById(id);
  const h = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  };
  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtSize = (n) => {
    n = Number(n) || 0;
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  };
  const state = { filter: 'all', query: '', sort: 'path', listView: false, selected: new Set(), active: '' };
  let inited = false;
  let bound = false;

  function data() {
    const all = DC.assets.list ? DC.assets.list() : [];
    const trash = DC.assets.listTrash ? DC.assets.listTrash() : [];
    const idx = DC.assets.usageIndex ? DC.assets.usageIndex() : {};
    const missingPaths = Object.keys(idx).filter((p) => !DC.assets.get(p));
    const dupGroups = DC.assets.duplicates ? DC.assets.duplicates() : [];
    const dupPaths = new Set();
    dupGroups.forEach((g) => g.forEach((a) => dupPaths.add(a.path)));
    return { all, trash, idx, missingPaths, dupGroups, dupPaths };
  }

  function addToCanvas(path) {
    const a = DC.assets.get(path);
    if (!a) return;
    if (a.font) { DC.toast('字体不能直接放到画布，请在文字组件的「字体」里填 ' + a.path, 'ok'); return; }
    const d = DC.store.doc();
    if (!d) { DC.toast('先打开或新建一个界面', 'err'); return; }
    if (DC.app && DC.app.revealDesignForAdd) DC.app.revealDesignForAdd();
    DC.store.addComp('texture', {
      x: Math.round(d.canvas.w / 2 - a.w / 2), y: Math.round(d.canvas.h / 2 - a.h / 2),
      width: a.w, height: a.h, texture: a.path
    });
    DC.app.refreshAll();
    DC.toast('已把「' + a.name + '」放到画布中央', 'ok');
  }

  function bindOnce() {
    if (bound) return;
    const grid = $('ah-grid');
    if (!grid) return;
    bound = true;
    document.querySelectorAll('#ah-filters [data-ah-filter]').forEach((b) => {
      b.onclick = () => { state.filter = b.dataset.ahFilter; state.selected.clear(); refresh(); };
    });
    const search = $('ah-search');
    if (search) search.addEventListener('input', () => { state.query = search.value.trim().toLowerCase(); renderGrid(data()); });
    const sort = $('ah-sort');
    if (sort) sort.onchange = () => { state.sort = sort.value; refresh(); };
    const lv = $('ah-list-view');
    if (lv) lv.onchange = () => { state.listView = lv.checked; grid.classList.toggle('list', state.listView); renderGrid(data()); };

    const fileInput = $('ah-file-input');
    const folderInput = $('ah-folder-input');
    const importBtn = $('ah-import-file');
    if (importBtn && fileInput) importBtn.onclick = () => { fileInput.value = ''; fileInput.click(); };
    const folderBtn = $('ah-import-folder');
    if (folderBtn && folderInput) folderBtn.onclick = () => { folderInput.value = ''; folderInput.click(); };
    if (fileInput) fileInput.onchange = () => importFiles(Array.from(fileInput.files || []), false);
    if (folderInput) folderInput.onchange = () => importFiles(Array.from(folderInput.files || []), true);
    const mainArea = document.querySelector('#workspace-assets .ah-main');
    if (mainArea) {
      mainArea.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
      mainArea.addEventListener('drop', (e) => {
        e.preventDefault();
        const fs = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
        if (fs.length) importFiles(fs, false);
      });
    }
    const docBtn = $('ah-doctor');
    if (docBtn) docBtn.onclick = () => { if (DC.assetDoctor) DC.assetDoctor.openDialog(); };
    const glob = $('ah-open-global');
    if (glob) glob.onclick = () => { if (DC.project && DC.project.openSettings) DC.project.openSettings('library'); };
    const undoBtn = $('ah-undo-asset');
    if (undoBtn) undoBtn.onclick = async () => {
      try {
        const r = await DC.assets.undoAssetOp();
        state.active = ''; state.selected.clear();
        DC.toast('已撤销上次素材操作：' + (r && r.label || '') + (r && r.restored ? '（恢复 ' + r.restored + ' 个素材）' : ''), 'ok');
        refresh();
      } catch (e) { DC.toast('撤销失败：' + ((e && e.message) || e), 'err'); }
    };
    const emptyTrashBtn = $('ah-empty-trash');
    if (emptyTrashBtn) emptyTrashBtn.onclick = async () => {
      const items = DC.assets.listTrash ? DC.assets.listTrash() : [];
      if (!items.length) { DC.toast('回收站已经是空的', 'ok'); return; }
      const ok = await DC.confirm('清空回收站里的 ' + items.length + ' 个素材？\n\n清空后可在素材工作台点击「撤销上次素材操作」恢复。', { danger: true, okText: '清空回收站' });
      if (!ok) return;
      const n = await DC.assets.purgeTrash();
      state.active = ''; state.selected.clear();
      DC.toast('已清空回收站 ' + n + ' 个素材', 'ok');
      refresh();
    };
    const btr = $('ah-batch-trash');
    if (btr) btr.onclick = batchTrashOrRestore;
    const bgl = $('ah-batch-global');
    if (bgl) bgl.onclick = batchGlobal;
    const bcl = $('ah-batch-clear');
    if (bcl) bcl.onclick = () => { state.selected.clear(); renderGrid(data()); renderDetail(data()); updateBatch(); };
  }

  async function importFiles(files, folder) {
    if (!files.length) return;
    const supported = files.filter((f) => /\.(png|jpe?g|gif|webp|ttf|otf|woff2?)$/i.test(f.name) && !f.name.startsWith('.'));
    if (!supported.length) { DC.toast('没有可导入的图片或字体（支持 png/jpg/jpeg/gif/webp/ttf/otf/woff/woff2）', 'warn'); return; }
    const items = supported.map((f) => {
      let rel = folder && f.webkitRelativePath ? f.webkitRelativePath.replace(/\\/g, '/').split('/').slice(1).join('/') : '';
      if (!rel) rel = f.name.replace(/\s+/g, '_');
      return { f, path: rel };
    });
    const conflicts = items.filter((x) => DC.assets.get(x.path));
    let overwrite = true;
    if (conflicts.length) {
      overwrite = await DC.confirm('有 ' + conflicts.length + ' 个同名素材已存在（如「' + conflicts[0].path + '」）。\n\n确定 = 覆盖导入；取消 = 跳过同名素材，只导入新素材。', { okText: '覆盖导入' });
    }
    let added = 0, skipped = 0, failed = 0;
    DC.toast('正在导入 ' + items.length + ' 个素材…');
    for (const it of items) {
      const exists = !!DC.assets.get(it.path);
      if (exists && !overwrite) { skipped++; continue; }
      try { await DC.assets.addFile(it.f, it.path); added++; }
      catch (e) { failed++; if (DC.diag) DC.diag.push('assets', '素材导入失败：' + it.path, e && e.stack); }
    }
    try { if (DC.render && DC.render.invalidateInner) DC.render.invalidateInner(); } catch (e) { /* ignore */ }
    try { if (DC.app && DC.app.refreshAll) DC.app.refreshAll(); } catch (e) { /* ignore */ }
    DC.toast('导入完成：' + added + ' 个成功' + (skipped ? ' · ' + skipped + ' 个跳过同名' : '') + (failed ? ' · ' + failed + ' 个失败' : ''), failed ? 'warn' : 'ok');
    refresh();
  }

  async function batchTrashOrRestore() {
    if (state.filter === 'trash') return batchRestore();
    return batchTrash();
  }
  async function batchTrash() {
    const paths = Array.from(state.selected).filter((p) => DC.assets.get(p));
    if (!paths.length) return;
    const yes = await DC.confirm('把选中的 ' + paths.length + ' 个素材移入回收站？\n\n素材可以从「回收站」视图恢复；引用这些素材的组件会暂时显示缺图。', { danger: true, okText: '移入回收站' });
    if (!yes) return;
    const n = await DC.assets.trashMany(paths);
    state.selected.clear(); state.active = '';
    DC.toast('已移入回收站 ' + n + ' 个素材', 'ok');
    refresh();
  }
  async function batchRestore() {
    const paths = Array.from(state.selected).filter((p) => { const a = DC.assets.get(p); return a && a.trash; });
    if (!paths.length) return;
    DC.assets.beginAssetOp('批量恢复素材');
    let n = 0;
    for (const p of paths) { try { const r = await DC.assets.restore(p, { noBackup: true }); if (r && r.restored) n++; } catch (e) { /* ignore */ } }
    state.selected.clear(); state.active = '';
    DC.toast('已从回收站恢复 ' + n + ' 个素材', 'ok');
    refresh();
  }
  async function batchGlobal() {
    const paths = Array.from(state.selected).filter((p) => DC.assets.get(p));
    if (!paths.length) return;
    if (!DC.library || typeof DC.library.push !== 'function') { DC.toast('全局资源库模块未加载', 'err'); return; }
    try { const r = await DC.library.push(paths); DC.toast('已加入全局资源库 ' + (Array.isArray(r) ? r.length : paths.length) + ' 个素材', 'ok'); }
    catch (e) { DC.toast('加入全局资源库失败：' + ((e && e.message) || e), 'err'); }
  }

  function visibleItems(d) {
    let list = [];
    if (state.filter === 'trash') list = d.trash.slice();
    else if (state.filter === 'missing') list = d.missingPaths.map((p) => ({ path: p, name: p.split('/').pop(), missing: true, w: 0, h: 0, bytes: 0, font: false, usage: d.idx[p] }));
    else list = d.all.slice();
    if (state.filter === 'image') list = list.filter((a) => !a.font);
    else if (state.filter === 'font') list = list.filter((a) => a.font);
    else if (state.filter === 'favorite') list = list.filter((a) => !!a.favorite);
    else if (state.filter === 'unused') list = list.filter((a) => !d.idx[a.path]);
    else if (state.filter === 'dupes') list = list.filter((a) => d.dupPaths.has(a.path));
    if (state.query) {
      list = list.filter((a) => (String(a.path) + ' ' + String(a.name || '') + ' ' + (Array.isArray(a.tags) ? a.tags.join(' ') : '')).toLowerCase().indexOf(state.query) >= 0);
    }
    const cmp = {
      path: (a, b) => String(a.path).localeCompare(String(b.path)),
      name: (a, b) => String(a.name || '').localeCompare(String(b.name || '')) || String(a.path).localeCompare(String(b.path)),
      added: (a, b) => (Number(b.added) || 0) - (Number(a.added) || 0),
      bytes: (a, b) => (Number(b.bytes) || 0) - (Number(a.bytes) || 0)
    }[state.sort] || ((a, b) => String(a.path).localeCompare(String(b.path)));
    return list.sort(cmp);
  }

  function updateBatch() {
    const bar = $('ah-batch');
    const cnt = $('ah-batch-count');
    if (!bar) return;
    const n = Array.from(state.selected).filter((p) => DC.assets.get(p)).length;
    bar.hidden = n === 0;
    if (cnt) cnt.textContent = '已选 ' + n + ' 项';
  }

  function renderGrid(d) {
    const grid = $('ah-grid'); if (!grid) return;
    const empty = $('ah-empty');
    const items = visibleItems(d);
    // 清理已不存在的选中项
    Array.from(state.selected).forEach((p) => { if (!d.all.some((a) => a.path === p)) state.selected.delete(p); });
    grid.innerHTML = '';
    const total = $('ah-total');
    if (total) total.textContent = items.length + ' 项';
    grid.classList.toggle('list', state.listView);
    if (!items.length) {
      if (empty) { empty.hidden = false; empty.textContent = state.filter === 'trash' ? '回收站是空的。移入回收站的素材会在这里保留，可随时恢复。' : state.query ? '没有匹配的素材，换个关键词试试。' : '这个视图里还没有素材。'; }
      updateBatch();
      return;
    }
    if (empty) empty.hidden = true;
    items.forEach((a) => {
      const missing = !!a.missing;
      const used = d.idx[a.path] ? d.idx[a.path].count : 0;
      const card = h('div', 'ah-card' + (state.active === a.path ? ' active' : '') + (state.selected.has(a.path) ? ' picked' : '') + (missing ? ' missing' : '') + (!used && !missing ? ' unused' : ''));
      card.dataset.path = a.path;
      card.tabIndex = 0;
      if (!missing) {
        const cb = h('input', 'ah-card-check'); cb.type = 'checkbox'; cb.checked = state.selected.has(a.path);
        cb.title = '选中用于批量操作';
        cb.onclick = (e) => { e.stopPropagation(); if (cb.checked) state.selected.add(a.path); else state.selected.delete(a.path); card.classList.toggle('picked', cb.checked); updateBatch(); };
        card.appendChild(cb);
        const zb = h('button', 'ah-card-zoom', '⤢');
        zb.type = 'button';
        zb.title = '放大查看（或双击图片）';
        zb.onclick = (e) => { e.stopPropagation(); openLightbox(a.path); };
        card.appendChild(zb);
      }
      const thumb = h('div', 'ah-thumb');
      if (missing) thumb.appendChild(h('span', 'ah-thumb-miss', '?'));
      else if (a.font) { thumb.appendChild(h('span', 'ah-thumb-font', 'Aa')); try { const fam = DC.render.fontFamily(a.path); if (fam) thumb.style.fontFamily = '"' + fam + '", sans-serif'; } catch (e) { /* ignore */ } }
      else { const im = h('img'); im.loading = 'lazy'; im.decoding = 'async'; im.alt = ''; im.src = DC.assets.url(a.path) || a.dataUrl || ''; thumb.appendChild(im); }
      card.appendChild(thumb);
      const info = h('div', 'ah-info');
      info.appendChild(h('b', 'ah-name', a.name || a.path));
      info.appendChild(h('span', 'ah-path', a.path));
      const badges = h('div', 'ah-badges');
      if (missing) badges.appendChild(h('span', 'ah-badge bad', '缺失'));
      if (!missing && a.font) badges.appendChild(h('span', 'ah-badge', '字体'));
      else if (!missing) badges.appendChild(h('span', 'ah-badge', (a.w || '?') + '×' + (a.h || '?')));
      if (used) badges.appendChild(h('span', 'ah-badge use', '引用 ' + used));
      else if (!missing) badges.appendChild(h('span', 'ah-badge dim', '未引用'));
      if (a.tags && a.tags.length) badges.appendChild(h('span', 'ah-badge', '#' + a.tags[0]));
      if (missing) badges.appendChild(h('span', 'ah-badge bad', d.idx[a.path].count + ' 处引用'));
      if (d.dupPaths.has(a.path)) badges.appendChild(h('span', 'ah-badge warn', '重复'));
      if (state.filter === 'trash' && a.trash) badges.appendChild(h('span', 'ah-badge dim', '回收站'));
      info.appendChild(badges);
      card.appendChild(info);
      card.onclick = () => { state.active = a.path; renderGrid(d); renderDetail(d); };
      card.ondblclick = (e) => { if (e && e.target && e.target.classList && e.target.classList.contains('ah-card-check')) return; if (!missing) openLightbox(a.path); };
      card.title = missing ? '缺失素材 · 单击查看引用' : '单击查看详情 · 双击放大查看';
      card.onkeydown = (e) => { if (e.key === 'Enter') { state.active = a.path; renderGrid(d); renderDetail(d); } };
      if (!missing) {
        card.draggable = true;
        card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/dc-asset', a.path); e.dataTransfer.effectAllowed = 'copy'; });
      }
      grid.appendChild(card);
    });
    updateBatch();
  }

  function usageHtml(refs) {
    if (!refs || !refs.length) return '<div class="ah-muted">没有任何界面或组件引用它。</div>';
    return '<div class="ah-refs">' + refs.map((r, i) => '<button type="button" class="ah-ref" data-ref-index="' + i + '"><b>' + esc(r.docName) + '</b><span>' + esc(r.compName) + (r.prop ? ' · ' + esc(r.prop) : '') + '</span></button>').join('') + '</div>';
  }

  function renderDetail(d) {
    const box = $('ah-detail'); if (!box) return;
    const path = state.active;
    if (!path) { box.innerHTML = '<div class="ah-detail-empty">选择左侧素材查看详情、引用位置与可用操作。</div>'; return; }
    const u = d.idx[path] || { count: 0, refs: [] };
    const missing = !DC.assets.get(path) && d.missingPaths.indexOf(path) >= 0;
    if (missing) {
      box.innerHTML = '<div class="ah-detail-head"><b>缺失素材</b><span class="ah-badge bad">缺失</span></div>'
        + '<div class="ah-detail-path">' + esc(path) + '</div>'
        + '<div class="ah-detail-block"><div class="ah-k">引用位置</div>' + usageHtml(u.refs) + '</div>'
        + '<div class="ah-detail-actions"><button type="button" class="btn sm primary" id="ah-d-relink">选择文件补入…</button><button type="button" class="btn sm" id="ah-d-copy">复制路径</button><button type="button" class="btn sm ghost" id="ah-d-close">关闭</button></div>'
        + '<div class="ah-muted">可从材质包补缺或导入同名文件重新提供它。</div>';
      bindDetailCommon(box, d, u, true);
      const relinkBtn = $('ah-d-relink');
      if (relinkBtn) relinkBtn.onclick = () => {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.png,.jpg,.jpeg,.gif,.webp,.ttf,.otf,.woff,.woff2,image/*';
        inp.onchange = async () => {
          const f = inp.files && inp.files[0]; if (!f) return;
          try {
            const dataUrl = await DC.assets.readFile(f);
            const font = /\.(ttf|otf|woff2?)$/i.test(f.name);
            let sz = { w: 0, h: 0 };
            if (!font) { sz = await DC.assets.imageSize(dataUrl); if (!sz.w || !sz.h) throw new Error('图片无法解码'); }
            DC.assets.beginAssetOp('补入缺失素材 ' + path);
            await DC.assets.put({ path: path, name: path.split('/').pop(), dataUrl: dataUrl, w: sz.w, h: sz.h, font: font });
            DC.toast('已补入缺失素材并自动重连引用', 'ok');
            refresh();
          } catch (e) { DC.toast('补入失败：' + ((e && e.message) || e), 'err'); }
        };
        inp.click();
      };
      return;
    }
    const a = DC.assets.get(path); if (!a) { box.innerHTML = '<div class="ah-detail-empty">素材已不存在。</div>'; return; }
    const inTrash = !!a.trash;
    const preview = a.font
      ? '<div class="ah-preview ah-preview-font">Aa</div>'
      : '<div class="ah-preview"><img alt="" src="' + (DC.assets.url(a.path) || '') + '"></div>';
    box.innerHTML = '<div class="ah-detail-head"><b>' + esc(a.name || a.path) + '</b>'
      + (inTrash ? '<span class="ah-badge dim">回收站</span>' : d.dupPaths.has(a.path) ? '<span class="ah-badge warn">重复素材</span>' : '')
      + '</div>'
      + preview
      + '<div class="ah-detail-path" title="' + esc(a.path) + '">' + esc(a.path) + '</div>'
      + '<div class="ah-meta-grid">'
      + '<span>类型</span><b>' + (a.font ? '字体' : '图片') + '</b>'
      + '<span>尺寸</span><b>' + (a.font ? '—' : (a.w + ' × ' + a.h)) + '</b>'
      + '<span>大小</span><b>' + fmtSize(a.bytes) + '</b>'
      + '<span>加入时间</span><b>' + (a.added ? new Date(a.added).toLocaleString() : '—') + '</b>'
      + '<span>内容哈希</span><b class="ah-hash" title="' + esc(a.hash || '') + '">' + esc((a.hash || '—').slice(0, 16)) + '</b>'
      + '</div>'
      + (inTrash ? '' : '<label class="ah-field"><span>标签（逗号分隔）</span><input id="ah-d-tags" type="text" value="' + esc((a.tags || []).join(', ')) + '"></label>'
        + '<label class="ah-field"><span>路径（改名/移动会自动重链所有引用）</span><input id="ah-d-path" type="text" value="' + esc(a.path) + '"></label>'
        + '<div class="ah-detail-actions">'
        + '<button type="button" class="btn xs primary" id="ah-d-rename">保存名称/路径</button>'
        + '<button type="button" class="btn xs" id="ah-d-zoom">放大查看</button>'
        + '<button type="button" class="btn xs" id="ah-d-replace">替换内容…</button>'
        + '<button type="button" class="btn xs" id="ah-d-tocanvas">放到画布</button>'
        + '<button type="button" class="btn xs" id="ah-d-global">加入全局库</button>'
        + '<button type="button" class="btn xs" id="ah-d-fav">' + (a.favorite ? '★ 已收藏' : '☆ 收藏') + '</button>'
        + '<button type="button" class="btn xs danger" id="ah-d-trash">移入回收站</button>'
        + '<button type="button" class="btn xs ghost" id="ah-d-close">关闭</button>'
        + '</div>')
      + (inTrash ? '<div class="ah-detail-actions"><button type="button" class="btn sm primary" id="ah-d-restore">从回收站恢复</button><button type="button" class="btn sm ghost" id="ah-d-close">关闭</button></div>' : '')
      + '<div class="ah-detail-block"><div class="ah-k">被引用位置（' + u.count + '）</div>' + usageHtml(u.refs) + '</div>';
    if (a.font) { const pv = box.querySelector('.ah-preview-font'); if (pv) { try { const fam = DC.render.fontFamily(a.path); if (fam) pv.style.fontFamily = '"' + fam + '", sans-serif'; } catch (e) { /* ignore */ } } }
    bindDetailCommon(box, d, u, missing);
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    if (inTrash) {
      on('ah-d-restore', async () => { try { await DC.assets.restore(a.path); DC.toast('已恢复「' + a.path + '」', 'ok'); state.selected.delete(a.path); refresh(); } catch (e) { DC.toast('恢复失败：' + ((e && e.message) || e), 'err'); } });
    } else {
      on('ah-d-rename', async () => {
        const newPath = ($('ah-d-path') ? $('ah-d-path').value : '').trim();
        const tags = ($('ah-d-tags') ? $('ah-d-tags').value : '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
        try {
          let p = a.path;
          if (newPath && newPath !== a.path) { const r = await DC.assets.rename(a.path, newPath, { overwrite: false }); p = r.path; state.active = p; DC.toast('已重命名并同步 ' + r.changed + ' 处引用', 'ok'); }
          const cur = DC.assets.get(p);
          if (cur) await DC.assets.put(Object.assign({}, cur, { path: p, tags }));
          DC.toast('素材信息已保存', 'ok');
          refresh();
        } catch (e) { DC.toast('保存失败：' + ((e && e.message) || e), 'err'); }
      });
      on('ah-d-replace', () => {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.png,.jpg,.jpeg,.gif,.webp,.ttf,.otf,.woff,.woff2,image/*';
        inp.onchange = async () => {
          const f = inp.files && inp.files[0]; if (!f) return;
          try {
            const dataUrl = await DC.assets.readFile(f);
            const font = /\.(ttf|otf|woff2?)$/i.test(f.name);
            let sz = { w: 0, h: 0 };
            if (!font) { sz = await DC.assets.imageSize(dataUrl); if (!sz.w || !sz.h) throw new Error('图片无法解码'); }
            await DC.assets.put(Object.assign({}, a, { path: a.path, name: a.name, dataUrl, w: sz.w, h: sz.h, font, hash: '', updated: Date.now() }));
            DC.toast('已替换素材内容，所有引用自动使用新内容', 'ok');
            refresh();
          } catch (e) { DC.toast('替换失败：' + ((e && e.message) || e), 'err'); }
        };
        inp.click();
      });
      on('ah-d-tocanvas', () => addToCanvas(a.path));
      on('ah-d-zoom', () => openLightbox(a.path));
      on('ah-d-global', async () => { try { if (DC.library && DC.library.push) { await DC.library.push([a.path]); DC.toast('已加入全局资源库', 'ok'); } } catch (e) { DC.toast('加入全局库失败：' + ((e && e.message) || e), 'err'); } });
      on('ah-d-fav', async () => { try { await DC.assets.put(Object.assign({}, a, { favorite: !a.favorite })); refresh(); } catch (e) { DC.toast('收藏失败：' + ((e && e.message) || e), 'err'); } });
      on('ah-d-trash', async () => {
        const yes = await DC.confirm('把「' + a.path + '」移入回收站？' + (u.count ? '\n\n有 ' + u.count + ' 处引用，会暂时显示缺图。' : ''), { danger: true, okText: '移入回收站' });
        if (!yes) return;
        try { await DC.assets.trash(a.path); state.active = ''; state.selected.delete(a.path); DC.toast('已移入回收站', 'ok'); refresh(); }
        catch (e) { DC.toast('移入回收站失败：' + ((e && e.message) || e), 'err'); }
      });
    }
    const previewBox = box.querySelector('.ah-preview');
    if (previewBox) { previewBox.style.cursor = 'zoom-in'; previewBox.title = '点击放大查看'; previewBox.onclick = () => openLightbox(a.path); }
  }

  function bindDetailCommon(box, d, u, missing) {
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    on('ah-d-close', () => { state.active = ''; refresh(); });
    on('ah-d-copy', async () => { try { await navigator.clipboard.writeText(state.active); DC.toast('路径已复制', 'ok'); } catch (e) { DC.toast('复制失败', 'err'); } });
    box.querySelectorAll('.ah-ref').forEach((b) => {
      b.onclick = () => {
        const r = u.refs[Number(b.dataset.refIndex)]; if (!r) return;
        const doc = DC.store.docList().find((x) => x.id === r.docId);
        if (!doc) return;
        const comp = r.compId ? (doc.comps || []).find((c) => c.id === r.compId) : null;
        if (DC.findReplace && DC.findReplace.jumpTo) DC.findReplace.jumpTo({ doc, comp });
      };
    });
  }

  /* ---------- 素材放大灯箱：适应窗口 / 1:1 / 缩放 / 拖拽平移 / Esc ---------- */
  let lightbox = null;
  function closeLightbox() {
    if (!lightbox) return;
    try { document.removeEventListener('keydown', lightbox.onKey, true); window.removeEventListener('mousemove', lightbox.onMove); window.removeEventListener('mouseup', lightbox.onUp); } catch (e) { /* ignore */ }
    try { if (lightbox.overlay && lightbox.overlay.parentNode) lightbox.overlay.parentNode.removeChild(lightbox.overlay); } catch (e) { /* ignore */ }
    lightbox = null;
  }
  function openLightbox(path) {
    const a = DC.assets.get(path);
    if (!a) return;
    closeLightbox();
    const overlay = h('div', 'ah-lightbox');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '放大查看 ' + (a.name || path));
    const top = h('div', 'ah-lightbox-head');
    const titleWrap = h('div', 'ah-lightbox-title');
    titleWrap.appendChild(h('b', null, a.name || path));
    titleWrap.appendChild(h('span', 'ah-lightbox-sub', (a.font ? '字体' : ((a.w || '?') + ' × ' + (a.h || '?'))) + ' · ' + fmtSize(a.bytes) + ' · ' + a.path));
    const tools = h('div', 'ah-lightbox-tools');
    const btn = (txt, id, title) => { const b = h('button', 'btn xs', txt); b.type = 'button'; b.id = id; if (title) b.title = title; tools.appendChild(b); return b; };
    const bOut = btn('−', 'ah-lightbox-zoom-out', '缩小（-）');
    const pct = h('span', 'ah-lightbox-pct', '100%'); pct.id = 'ah-lightbox-pct'; tools.appendChild(pct);
    const bIn = btn('+', 'ah-lightbox-zoom-in', '放大（+）');
    const bFit = btn('适应', 'ah-lightbox-fit', '适应窗口（0）');
    const bOne = btn('1:1', 'ah-lightbox-one', '原始尺寸');
    const bClose = btn('关闭 (Esc)', 'ah-lightbox-close', '关闭放大查看');
    top.appendChild(titleWrap); top.appendChild(tools); overlay.appendChild(top);
    const stage = h('div', 'ah-lightbox-stage');
    const canvas = h('div', 'ah-lightbox-canvas');
    stage.appendChild(canvas); overlay.appendChild(stage);
    let zoom = 1, fitZoom = 1;
    let img = null, fontEl = null;
    if (a.font) {
      fontEl = h('div', 'ah-lightbox-font', '星海之境 Aa Bb Cc 0123456789');
      try { const fam = DC.render.fontFamily(a.path); if (fam) fontEl.style.fontFamily = '"' + fam + '", sans-serif'; } catch (e) { /* ignore */ }
      canvas.appendChild(fontEl);
      zoom = 2; fitZoom = 1.5;
    } else {
      img = h('img');
      img.alt = a.name || a.path;
      img.draggable = false;
      img.src = DC.assets.url(a.path) || a.dataUrl || '';
      canvas.appendChild(img);
    }
    const apply = () => {
      pct.textContent = Math.round(zoom * 100) + '%';
      let cw = 0, ch = 0;
      if (img) {
        const nw = Number(a.w) || img.naturalWidth || 64;
        const nh = Number(a.h) || img.naturalHeight || 64;
        cw = Math.max(1, Math.round(nw * zoom)); ch = Math.max(1, Math.round(nh * zoom));
        img.style.width = cw + 'px'; img.style.height = ch + 'px';
        img.style.maxWidth = 'none'; img.style.maxHeight = 'none';
      } else if (fontEl) {
        fontEl.style.fontSize = Math.max(12, Math.round(42 * zoom)) + 'px';
        cw = Math.max(1, Math.round(fontEl.scrollWidth || 520)); ch = Math.max(1, Math.round(fontEl.scrollHeight || 70));
      }
      canvas.style.width = cw ? cw + 'px' : 'auto';
      canvas.style.height = ch ? ch + 'px' : 'auto';
      const sw = stage.clientWidth, sh = stage.clientHeight;
      stage.style.justifyContent = cw > sw - 40 ? 'flex-start' : 'center';
      stage.style.alignItems = ch > sh - 40 ? 'flex-start' : 'center';
    };
    const setZoom = (z) => { zoom = Math.max(0.1, Math.min(8, z)); apply(); };
    const fit = () => {
      if (img) {
        const nw = Number(a.w) || img.naturalWidth || 64, nh = Number(a.h) || img.naturalHeight || 64;
        fitZoom = Math.max(0.05, Math.min(8, Math.min((stage.clientWidth - 48) / nw, (stage.clientHeight - 48) / nh)));
        zoom = fitZoom;
      } else { fitZoom = 1.5; zoom = fitZoom; }
      apply();
    };
    const initialFit = () => {
      if (img) {
        const nw = Number(a.w) || img.naturalWidth || 64, nh = Number(a.h) || img.naturalHeight || 64;
        fitZoom = Math.max(0.05, Math.min(8, Math.min((stage.clientWidth - 48) / nw, (stage.clientHeight - 48) / nh)));
        zoom = fitZoom > 1 ? Math.min(fitZoom, 4) : fitZoom;
      } else { fitZoom = 1.5; zoom = 2; }
      apply();
    };
    bOut.onclick = () => setZoom(zoom / 1.25);
    bIn.onclick = () => setZoom(zoom * 1.25);
    bFit.onclick = fit;
    bOne.onclick = () => setZoom(1);
    bClose.onclick = closeLightbox;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeLightbox(); });
    let pan = null;
    const onDown = (e) => { if (e.button !== 0 || e.target.closest('.ah-lightbox-head')) return; pan = { x: e.clientX, y: e.clientY, l: stage.scrollLeft, t: stage.scrollTop }; stage.classList.add('dragging'); e.preventDefault(); };
    const onMove = (e) => { if (!pan) return; stage.scrollLeft = pan.l - (e.clientX - pan.x); stage.scrollTop = pan.t - (e.clientY - pan.y); };
    const onUp = () => { pan = null; stage.classList.remove('dragging'); };
    stage.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
    /* 鼠标滚轮直接缩放（无需按住 Ctrl）；缩放以当前指针下的画面位置为中心，可用拖拽平移 */
    stage.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); }, { passive: false });
    stage.addEventListener('dblclick', (e) => { if (e.target && e.target.closest && e.target.closest('.ah-lightbox-head')) return; if (Math.abs(zoom - 1) < 0.001) fit(); else setZoom(1); });
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom(zoom * 1.25); }
      else if (e.key === '-') { e.preventDefault(); setZoom(zoom / 1.25); }
      else if (e.key === '0') { e.preventDefault(); fit(); }
    };
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(overlay);
    lightbox = { overlay, onKey, onMove, onUp };
    if (img) {
      if (img.complete) initialFit();
      else img.onload = () => { if (lightbox && lightbox.overlay === overlay) initialFit(); };
    } else initialFit();
  }

  function refresh() {
    if (!inited || !$('ah-grid')) return;
    const d = data();
    // 清理选中/active
    Array.from(state.selected).forEach((p) => { if (!d.all.some((a) => a.path === p)) state.selected.delete(p); });
    if (state.active && !DC.assets.get(state.active) && d.missingPaths.indexOf(state.active) < 0) state.active = '';
    document.querySelectorAll('#ah-filters [data-ah-filter]').forEach((b) => b.classList.toggle('on', b.dataset.ahFilter === state.filter));
    const count = (k, n) => { const e = document.querySelector('#ah-filters [data-ah-count="' + k + '"]'); if (e) e.textContent = String(n); };
    count('all', d.all.length); count('image', d.all.filter((a) => !a.font).length); count('font', d.all.filter((a) => a.font).length);
    count('favorite', d.all.filter((a) => a.favorite).length);
    count('unused', d.all.filter((a) => !d.idx[a.path]).length); count('dupes', d.dupGroups.length);
    count('missing', d.missingPaths.length); count('trash', d.trash.length);
    const undoBtn = $('ah-undo-asset');
    if (undoBtn) {
      const label = DC.assets.assetUndoLabel ? DC.assets.assetUndoLabel() : '';
      undoBtn.disabled = !label;
      undoBtn.textContent = label ? ('撤销上次素材操作 · ' + label.slice(0, 22)) : '撤销上次素材操作';
      undoBtn.title = label || '还没有素材操作可撤销';
    }
    const btr = $('ah-batch-trash');
    if (btr) btr.textContent = state.filter === 'trash' ? '从回收站恢复' : '移入回收站';
    const search = $('ah-search'); if (search && document.activeElement !== search) search.value = state.query;
    const sort = $('ah-sort'); if (sort) sort.value = state.sort;
    const lv = $('ah-list-view'); if (lv) lv.checked = state.listView;
    renderGrid(d);
    renderDetail(d);
  }

  function init() {
    if (inited || !$('ah-grid')) return;
    inited = true;
    bindOnce();
    refresh();
  }

  DC.assetHub = { init, refresh, open: () => { init(); refresh(); }, addToCanvas, openLightbox, closeLightbox };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
