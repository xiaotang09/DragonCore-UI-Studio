/* ===========================================================
   launcher.js — 项目中心 / 项目工作区 / 视图切换
   启动 → 项目中心 → 项目（配置文件卡片）→ 编辑器
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store;
  let lvQuery = '';
  let lvSort = 'updated';
  let phQuery = '';
  let phSort = 'order';
  let lvView = 'grid';
  let lvTag = '';
  try { lvView = localStorage.getItem('dcstudio.lvView') === 'list' ? 'list' : 'grid'; } catch (e) { /* ignore */ }

  const el = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const btn = (txt, cls, onClick) => {
    const b = el('button', 'btn ' + (cls || ''), txt);
    b.onclick = onClick;
    return b;
  };
  const blobToBase64 = (blob) => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
  const fmtBytes = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1024).toFixed(0) + ' KB');
  const fmtTime = (t) => {
    if (!t) return '';
    const d = new Date(t);
    const now = new Date();
    const same = d.toDateString() === now.toDateString();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return same ? ('今天 ' + hh + ':' + mm) : (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hh + ':' + mm;
  };

  const TYPE_COLOR = {
    texture: '#4e6a88', label: '#7a6a9a', slot: '#8a7a4a', textbox: '#4a7a7a',
    entity: '#7a4a5a', hit: '#555555', foreach: '#4a6a4a', import: '#4a5a7a', embed: '#4a5a7a', group: '#444444'
  };

  const thumbImgCache = new Map();
  function loadThumbImg(path) {
    if (!path) return Promise.resolve(null);
    if (thumbImgCache.has(path)) return thumbImgCache.get(path);
    const p = new Promise((resolve) => {
      let url = null;
      try { url = DC.assets && DC.assets.url ? DC.assets.url(path) : null; } catch (e) { url = null; }
      if (!url) return resolve(null);
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
    thumbImgCache.set(path, p);
    return p;
  }
  const stripThumbColor = (s) => String(s || '').replace(/§#?[0-9a-fA-F]{6}|§.|&[0-9a-fk-or]|&#[0-9a-fA-F]{6}/gi, '');
  const thumbSolid = (v) => /^-?\d+\s*,\s*-?\d+\s*,\s*-?\d+(\s*,\s*-?\d+)?$/.test(String(v || '').trim());
  const thumbLuma = (v) => { const p = String(v).split(',').map(Number); return Math.round(0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]); };

  /* 真实缩略图：贴图 / 槽位 / 文字 / 颜色都按组件实际属性画出来 */
  function drawThumb(doc, imgMap) {
    const cv = document.createElement('canvas');
    cv.width = 320; cv.height = 180;
    const g = cv.getContext('2d');
    g.fillStyle = '#101216'; g.fillRect(0, 0, 320, 180);
    const d = doc || { canvas: { w: 480, h: 270 }, comps: [] };
    const cw = (d.canvas && d.canvas.w) || 480, ch = (d.canvas && d.canvas.h) || 270;
    const s = Math.min(296 / cw, 156 / ch);
    const ox = (320 - cw * s) / 2, oy = (180 - ch * s) / 2;
    g.fillStyle = '#171b22'; g.fillRect(ox, oy, cw * s, ch * s);
    g.strokeStyle = '#2a303a'; g.strokeRect(ox, oy, cw * s, ch * s);
    (d.comps || []).forEach((c) => {
      try {
        if (!c || c.type === 'group' || c.type === 'hit') return;
        if (c.p.visible === false || c.p.visible === 'false') return;
        const x = DC.render.evalNum(c.p.x, 0, 0), y = DC.render.evalNum(c.p.y, 0, 0);
        const w = DC.render.evalNum(c.p.width, 0, 0), h = DC.render.evalNum(c.p.height, 0, 0);
        if (!(w > 0 && h > 0)) return;
        const X = ox + x * s, Y = oy + y * s, W = Math.max(1, w * s), H = Math.max(1, h * s);
        let alpha = 1;
        try { alpha = DC.render.evalNum(c.p.alpha, 1, 1); } catch (e) { alpha = 1; }
        g.globalAlpha = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;

        if (c.type === 'slot') {
          g.fillStyle = '#242a33'; g.fillRect(X, Y, W, H);
          g.strokeStyle = '#5b6472'; g.lineWidth = 1; g.strokeRect(X + 0.5, Y + 0.5, Math.max(1, W - 1), Math.max(1, H - 1));
          if (W > 4 && H > 4) { g.strokeStyle = '#333b47'; g.strokeRect(X + 1.5, Y + 1.5, Math.max(1, W - 3), Math.max(1, H - 3)); }
        } else if (c.type === 'label') {
          const raw = Array.isArray(c.p.texts) ? c.p.texts.join('\n') : (c.p.texts || '');
          let txt = '';
          try { txt = stripThumbColor(DC.render.displayText(raw)); } catch (e) { txt = stripThumbColor(raw); }
          if (txt.trim()) {
            g.fillStyle = DC.render.cssColor(c.p.color, '#ffffff') || '#ffffff';
            g.font = Math.max(6, Math.round(10 * s)) + 'px sans-serif';
            g.textAlign = c.p.center === true || c.p.center === 'true' ? 'center' : 'left';
            const tx = g.textAlign === 'center' ? X + W / 2 : X + 1;
            txt.split('\n').slice(0, 3).forEach((ln, i) => {
              if (ln) g.fillText(ln.slice(0, 40), tx, Y + Math.max(6, 10 * s) * (i + 0.9));
            });
            g.textAlign = 'left';
          }
        } else if (c.type === 'textbox') {
          g.fillStyle = '#e9edf3'; g.fillRect(X, Y, W, H);
          g.strokeStyle = '#8b95a5'; g.strokeRect(X + 0.5, Y + 0.5, Math.max(1, W - 1), Math.max(1, H - 1));
        } else if (c.type === 'entity') {
          g.strokeStyle = '#9a6b7c'; g.setLineDash([3, 2]);
          g.strokeRect(X + 0.5, Y + 0.5, Math.max(1, W - 1), Math.max(1, H - 1));
          g.setLineDash([]);
        } else if (c.type === 'texture') {
          const path = typeof c.p.texture === 'string' ? c.p.texture : '';
          const img = imgMap && path ? imgMap[path] : null;
          if (img && img.width && img.height) {
            g.drawImage(img, X, Y, W, H);
          } else if (thumbSolid(path)) {
            const L = Math.min(245, Math.max(20, thumbLuma(path)));
            g.fillStyle = 'rgb(' + L + ',' + L + ',' + L + ')';
            g.fillRect(X, Y, W, H);
          } else {
            g.fillStyle = TYPE_COLOR.texture;
            g.fillRect(X, Y, W, H);
          }
          g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1;
          g.strokeRect(X + 0.5, Y + 0.5, Math.max(1, W - 1), Math.max(1, H - 1));
        } else {
          g.fillStyle = TYPE_COLOR[c.type] || '#555';
          g.fillRect(X, Y, W, H);
        }
        g.globalAlpha = 1;
      } catch (e) { g.globalAlpha = 1; }
    });
    return cv.toDataURL('image/png');
  }

  function docThumb(doc) {
    return drawThumb(doc, {});
  }

  /* 异步版本：等贴图加载完再画，配置卡片 / 项目封面都用这个 */
  const thumbAsyncCache = new Map();
  function docThumbSig(d) {
    try {
      return JSON.stringify({
        c: d.canvas,
        comps: (d.comps || []).map((x) => ({ t: x.type, p: x.p, a: x.actions, pa: x.parent }))
      });
    } catch (e) { return ''; }
  }
  async function docThumbAsync(doc) {
    const d = doc || { canvas: { w: 480, h: 270 }, comps: [] };
    const key = (d.id || '') + '|' + docThumbSig(d);
    if (thumbAsyncCache.has(key)) return thumbAsyncCache.get(key);
    const paths = [];
    (d.comps || []).forEach((c) => {
      if (c && c.type === 'texture' && typeof c.p.texture === 'string'
        && !/方法\s*\./.test(c.p.texture) && paths.indexOf(c.p.texture) < 0) paths.push(c.p.texture);
    });
    const imgs = await Promise.all(paths.map(loadThumbImg));
    const map = {};
    paths.forEach((p2, i) => { map[p2] = imgs[i]; });
    const src = drawThumb(d, map);
    thumbAsyncCache.set(key, src);
    if (thumbAsyncCache.size > 80) {
      const first = thumbAsyncCache.keys().next().value;
      thumbAsyncCache.delete(first);
    }
    return src;
  }

  function projectThumb(p) {
    if (!p) return '';
    const id = p.lastDocId && p.docs[p.lastDocId] ? p.lastDocId : p.order[0];
    return id && p.docs[id] ? docThumb(p.docs[id]) : '';
  }

  async function projectThumbAsync(p) {
    if (!p) return '';
    const id = p.lastDocId && p.docs[p.lastDocId] ? p.lastDocId : (p.order && p.order[0]);
    return id && p.docs[id] ? docThumbAsync(p.docs[id]) : '';
  }

  function setView(v) {
    /* 设置页开着时先中止它，避免 body 同时挂 view-settings 和目标视图两个类（一半一半） */
    if (DC.settings && DC.settings.abort) DC.settings.abort();
    S.view = v;
    document.body.classList.remove('view-launcher', 'view-project', 'view-editor');
    document.body.classList.remove('view-settings');
    document.body.classList.add('view-' + v);
    if (v !== 'editor') {
      S.preview = false;
      S.previewRes = null;
      S.guiSim = null;
      const pr = document.getElementById('sel-preview-res');
      if (pr) pr.value = '';
      const gs = document.getElementById('sel-gui-scale');
      if (gs) gs.value = '';
      if (DC.anim && DC.anim.stopAll) DC.anim.stopAll();
      if (DC.modal) { try { DC.modal.close(); } catch (e) {} }
    }
  }

  /* ---------------- 项目中心 ---------------- */
  function showLauncher() {
    setView('launcher');
    const root = document.getElementById('view-launcher');
    if (!root) return;
    root.innerHTML = '';

    const top = el('div', 'lv-top');
    const brand = el('div', 'lv-brand');
    const mark = el('span', 'brand-mark');
    const markIcon = document.createElement('img');
    markIcon.className = 'brand-icon';
    const iconLink = document.querySelector('link[rel~="icon"]');
    markIcon.src = iconLink ? iconLink.href : 'build/icon.png';
    markIcon.alt = '';
    mark.appendChild(markIcon);
    const bt = el('div', 'brand-text');
    bt.appendChild(el('b', null, '龙核UI编辑器'));
    bt.appendChild(el('small', null, 'DragonCore UI Studio · 项目中心'));
    brand.appendChild(mark); brand.appendChild(bt);
    top.appendChild(brand);
    const actions = el('div', 'lv-top-actions');
    actions.appendChild(btn('项目模板', 'xs ghost', templateDialog));
    actions.appendChild(btn('全局资源库', 'xs', () => DC.project.openSettings('library')));
    actions.appendChild(btn('帮助', 'xs ghost', () => { if (DC.help) DC.help.toggle(); }));
    actions.appendChild(btn('编辑器设置', 'xs ghost', () => DC.settings && DC.settings.open()));
    top.appendChild(actions);
    root.appendChild(top);

    const wrap = el('div', 'lv-wrap');
    const hero = el('div', 'lv-hero');
    hero.appendChild(el('p', 'lv-kicker', 'DRAGONCORE UI STUDIO'));
    hero.appendChild(el('h1', null, '项目中心'));
    hero.appendChild(el('p', null, '先创建项目，再在项目里创建配置文件（每个配置文件对应一个 Gui/*.yml）。共享常量、素材、槽位规则都归属项目。'));
    const heroStats = el('div', 'lv-hero-stats');
    const statProjects = S.projectList.length;
    const statDocs = S.projectList.reduce((n, p) => n + (p.docCount || 0), 0);
    const statComps = S.projectList.reduce((n, p) => n + (p.componentCount || 0), 0);
    [['项目', statProjects], ['配置文件', statDocs], ['组件', statComps]].forEach(([label, value]) => {
      const item = el('div', 'lv-hero-stat');
      item.appendChild(el('b', null, String(value)));
      item.appendChild(el('span', null, label));
      heroStats.appendChild(item);
    });
    hero.appendChild(heroStats);
    const heroActions = el('div', 'lv-hero-actions');
    const newProjectBtn = btn('新建项目', 'primary', newProjectDialog);
    if (window.DCIcons) newProjectBtn.insertBefore(window.DCIcons.node('plus'), newProjectBtn.firstChild);
    heroActions.appendChild(newProjectBtn);
    heroActions.appendChild(btn('打开 .dcproj', '', openProjectFile));
    heroActions.appendChild(btn('导入 YML 到新项目', '', importYmlProject));
    heroActions.appendChild(btn('载入示例项目', 'ghost', createSampleProject));
    hero.appendChild(heroActions);
    wrap.appendChild(hero);

    const tools = el('div', 'lv-tools');
    const searchWrap = el('label', 'lv-search');
    if (window.DCIcons) searchWrap.appendChild(window.DCIcons.node('search'));
    const search = el('input', 'proj-inp');
    search.placeholder = '搜索项目名 / 描述…';
    search.value = lvQuery;
    searchWrap.appendChild(search);
    const sortSel = el('select', 'select sm');
    [['updated', '最近编辑'], ['name', '名称'], ['created', '创建时间']].forEach(([v, n]) => {
      const o = el('option', null, n); o.value = v; sortSel.appendChild(o);
    });
    sortSel.value = lvSort;
    tools.appendChild(searchWrap);
    tools.appendChild(sortSel);
    const vt = el('div', 'lv-view-toggle');
    [['grid', '卡片'], ['list', '列表']].forEach(([v, n]) => {
      const b = el('button', v === lvView ? 'on' : '', n);
      b.type = 'button';
      b.title = v === 'grid' ? '卡片视图' : '列表视图（适合项目多时快速浏览）';
      b.onclick = () => {
        lvView = v;
        try { localStorage.setItem('dcstudio.lvView', v); } catch (e) { /* ignore */ }
        showLauncher();
      };
      vt.appendChild(b);
    });
    tools.appendChild(vt);
    wrap.appendChild(tools);
    const tagBar = el('div', 'lv-tagbar');
    wrap.appendChild(tagBar);

    const head = el('div', 'lv-section-head');
    head.appendChild(el('h2', null, '最近项目'));
    const countEl = el('span', 'lv-count');
    head.appendChild(countEl);
    wrap.appendChild(head);

    const grid = el('div', 'lv-grid');
    wrap.appendChild(grid);

    const paintGrid = () => {
      grid.innerHTML = '';
      let list = S.projectList.slice();
      if (lvQuery) {
        const q = lvQuery.toLowerCase();
        list = list.filter((p) => (p.name + ' ' + (p.desc || '')).toLowerCase().indexOf(q) >= 0);
      }
      if (lvTag) list = list.filter((p) => Array.isArray(p.tags) && p.tags.indexOf(lvTag) >= 0);
      grid.className = 'lv-grid' + (lvView === 'list' ? ' list' : '');
      tagBar.innerHTML = '';
      const tagSet = new Set();
      S.projectList.forEach((p) => (p.tags || []).forEach((t) => tagSet.add(t)));
      if (tagSet.size) {
        const mkTag = (label, val) => {
          const b = el('button', 'lv-tag-chip' + (lvTag === val ? ' on' : ''), label);
          b.type = 'button';
          b.onclick = () => { lvTag = val; paintGrid(); };
          return b;
        };
        tagBar.appendChild(mkTag('全部', ''));
        Array.from(tagSet).forEach((t) => tagBar.appendChild(mkTag('#' + t, t)));
      }
      if (lvSort === 'name') list.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh'));
      else if (lvSort === 'created') list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      else list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      countEl.textContent = list.length ? (list.length + ' 个') : '';
      if (!list.length) {
        const empty = el('div', 'lv-empty');
        empty.appendChild(el('b', null, lvQuery ? '没有匹配的项目' : '还没有项目'));
        empty.appendChild(el('span', null, lvQuery ? '换个关键词试试。' : '点「新建项目」开始；旧版工程会在首次启动时自动迁移为一个项目。'));
        grid.appendChild(empty);
        return;
      }
      list.forEach((p) => {
        const card = el('div', 'lv-card');
        const thumb = el('div', 'lv-thumb');
        if (p.thumb) { const img = el('img'); img.src = p.thumb; thumb.appendChild(img); }
        else if (window.DCIcons && !p.icon) thumb.appendChild(window.DCIcons.node('design', 'lv-thumb-ico'));
        else { thumb.appendChild(el('span', 'lv-thumb-ph', p.icon || '▣')); }
        // 当前打开的项目：用内存里的最新界面重画真实封面（保存后也会写入 p.thumb）
        const live = S.activeProject && S.activeProject.id === p.id ? S.activeProject : null;
        if (live && live.docs && live.order && live.order.length) {
          projectThumbAsync(live).then((src) => {
            if (!src) return;
            let img = thumb.querySelector('img');
            if (!img) { img = el('img'); thumb.innerHTML = ''; thumb.appendChild(img); }
            img.src = src;
          }).catch(() => { /* ignore */ });
        }
        card.appendChild(thumb);
        const body = el('div', 'lv-card-body');
        const title = el('div', 'lv-card-title');
        title.appendChild(el('b', null, p.name));
        title.appendChild(el('span', 'lv-card-meta', (p.docCount || 0) + ' 个配置文件 · ' + (p.componentCount || 0) + ' 组件'));
        body.appendChild(title);
        if (p.desc) body.appendChild(el('div', 'lv-card-desc', p.desc));
        if ((p.tags || []).length) {
          const tw = el('div', 'lv-tags');
          p.tags.forEach((t) => tw.appendChild(el('span', 'lv-tag', '#' + t)));
          body.appendChild(tw);
        }
        const foot = el('div', 'lv-card-foot');
        const timeEl = el('span', 'lv-time', (DC.ui && DC.ui.relativeTime) ? DC.ui.relativeTime(p.updatedAt) : fmtTime(p.updatedAt));
        timeEl.title = p.updatedAt ? new Date(p.updatedAt).toLocaleString() : '';
        foot.appendChild(timeEl);
        const acts = el('div', 'lv-card-acts');
        acts.appendChild(btn('打开', 'xs primary', () => openProject(p.id)));
        acts.appendChild(btn('复制', 'xs ghost', async () => {
          const np = await DC.projects.duplicate(p.id);
          if (np) { DC.toast('已复制项目：' + np.name, 'ok'); showLauncher(); }
        }));
        acts.appendChild(btn('删除', 'xs ghost', async () => {
          const ok = await DC.confirm('删除项目「' + p.name + '」？\n\n项目内的配置文件、共享设置和项目素材都会删除。此操作不能撤销。', { danger: true, okText: '删除项目' });
          if (!ok) return;
          await DC.projects.remove(p.id);
          DC.toast('已删除项目', 'ok');
          showLauncher();
        }));
        foot.appendChild(acts);
        body.appendChild(foot);
        card.appendChild(body);
        /* v1.0.0 卡片 ⋯ 菜单：重命名 / 标签 / 复制 / 导出 / 删除 */
        const menuWrap = el('div', 'lv-card-menu');
        const menuBtn = el('button', 'lv-card-menu-btn', '⋯');
        menuBtn.type = 'button';
        menuBtn.title = '项目操作：重命名、标签、复制、导出、删除';
        menuBtn.setAttribute('aria-label', '项目操作 ' + p.name);
        const pop = el('div', 'lv-card-pop');
        pop.hidden = true;
        const mi = (label, fn, danger) => {
          const b = el('button', danger ? 'danger' : '', label);
          b.type = 'button';
          b.onclick = (e) => { e.stopPropagation(); pop.hidden = true; fn(); };
          pop.appendChild(b);
        };
        mi('重命名…', async () => {
          const nm = await DC.inputDialog({ title: '重命名项目', label: '项目名', value: p.name });
          if (!nm || !nm.trim() || nm.trim() === p.name) return;
          const okMeta = await DC.projects.updateProjectMeta(p.id, { name: nm.trim() });
          DC.toast(okMeta ? '已重命名为「' + nm.trim() + '」' : '重命名失败', okMeta ? 'ok' : 'err');
          showLauncher();
        });
        mi('标签…', async () => {
          const v = await DC.inputDialog({ title: '项目标签', label: '标签（逗号分隔，最多 8 个）', value: (p.tags || []).join(', ') });
          if (v === null) return;
          const tags = String(v).split(/[,，]/).map((x) => x.trim()).filter(Boolean);
          const okMeta = await DC.projects.updateProjectMeta(p.id, { tags });
          DC.toast(okMeta ? (tags.length ? '已保存标签：' + tags.join('、') : '已清空标签') : '标签保存失败', okMeta ? 'ok' : 'err');
          showLauncher();
        });
        mi('复制项目', async () => {
          const np = await DC.projects.duplicate(p.id);
          if (np) { DC.toast('已复制项目：' + np.name, 'ok'); showLauncher(); }
        });
        mi('导出 .dcproj', async () => {
          if (!DC.io || !DC.io.exportProjectFile) return;
          const prevId = DC.projects.activeId ? DC.projects.activeId() : '';
          try {
            if (prevId !== p.id) await DC.projects.open(p.id);
            await DC.io.exportProjectFile();
          } catch (e) { DC.toast('导出失败：' + e.message, 'err'); }
          if (prevId && prevId !== p.id) { try { await DC.projects.open(prevId); } catch (e) { /* ignore */ } }
          showLauncher();
        });
        mi('删除项目', async () => {
          const okDel = await DC.confirm('删除项目「' + p.name + '」？\n\n项目内的配置文件、共享设置和项目素材都会删除。此操作不能撤销。', { danger: true, okText: '删除项目' });
          if (!okDel) return;
          await DC.projects.remove(p.id);
          DC.toast('已删除项目', 'ok');
          showLauncher();
        }, true);
        menuBtn.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; };
        menuWrap.appendChild(menuBtn);
        menuWrap.appendChild(pop);
        card.appendChild(menuWrap);
        card.onclick = (e) => { if (e.target.closest('button')) return; pop.hidden = true; openProject(p.id); };
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        card.setAttribute('aria-label', '打开项目 ' + p.name);
        card.onkeydown = (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          openProject(p.id);
        };
        grid.appendChild(card);
      });
    };
    search.addEventListener('input', () => { lvQuery = search.value.trim(); paintGrid(); });
    sortSel.addEventListener('change', () => { lvSort = sortSel.value; paintGrid(); });
    paintGrid();
    root.appendChild(wrap);
  }

  async function openProject(id) {
    const ok = await DC.projects.open(id);
    if (!ok) { DC.toast('项目打开失败', 'err'); return; }
    showProject();
  }

  /* 项目模板管理：查看 / 从模板新建 / 删除 */
  async function templateDialog() {
    try { await DC.require('samples'); } catch (e) { /* 示例可缺省 */ }
    const tpls = await DC.projects.listTemplates().catch(() => []);
    DC.modal.open({
      title: '项目模板',
      body: (body) => {
        body.appendChild(DC.modal.hint('模板包含配置文件、共享常量/槽位/函数和项目素材。打开项目后点「保存为模板」即可添加。'));
        if (!tpls.length) {
          body.appendChild(el('div', 'ph-empty', '还没有项目模板。'));
          return;
        }
        const box = el('div', 'proj-list');
        tpls.forEach((t) => {
          const r = el('div', 'proj-row');
          if (t.thumb) {
            const img = el('img', 'lib-thumb');
            img.src = t.thumb;
            r.appendChild(img);
          }
          const info = el('div');
          info.appendChild(el('b', null, t.name));
          info.appendChild(el('span', 'ph-desc',
            (t.docCount || 0) + ' 个配置文件 · ' + (t.assetCount || 0) + ' 个素材 · ' + fmtTime(t.createdAt)));
          r.appendChild(info);
          r.appendChild(btn('重命名', 'xs ghost', async () => {
            const n = await DC.inputDialog({ title: '重命名模板', label: '名称', value: t.name });
            if (!n || !n.trim()) return;
            await DC.projects.renameTemplate(t.id, n.trim());
            DC.modal.close();
            templateDialog();
          }));
          r.appendChild(btn('导出', 'xs ghost', async () => {
            try {
              const full = await DC.projects.getTemplate(t.id);
              if (!full) { DC.toast('模板不存在', 'err'); return; }
              const files = await DC.io.buildProjectFiles(full.project, full.assets || []);
              const blob = DC.io.makeZip(files);
              const name = String(t.name || '项目模板').replace(/[\\/:*?"<>|]/g, '_') + '.dcproj';
              if (window.electronAPI && window.electronAPI.saveFile) {
                const b64 = await blobToBase64(blob);
                const res = await window.electronAPI.saveFile({
                  title: '导出项目模板', defaultPath: name, base64: b64,
                  filters: [{ name: 'DragonCore UI Studio 项目', extensions: ['dcproj'] }]
                });
                if (res.ok) DC.toast('模板已导出：' + res.path, 'ok');
              } else {
                DC.io.download(name, blob);
                DC.toast('模板已导出', 'ok');
              }
            } catch (e) { DC.toast('导出失败：' + e.message, 'err'); }
          }));
          r.appendChild(btn('新建项目', 'xs primary', async () => {
            const name = await DC.inputDialog({ title: '从模板新建项目', label: '项目名', value: t.name + ' 副本' });
            if (!name || !name.trim()) return;
            try {
              const p = await DC.projects.createFromTemplate(t.id, name.trim());
              if (!p) { DC.toast('模板不存在', 'err'); return; }
              DC.modal.close();
              await DC.projects.open(p.id);
              showProject();
              DC.toast('已从模板创建项目', 'ok');
            } catch (e) { DC.toast('创建失败：' + e.message, 'err'); }
          }));
          r.appendChild(btn('删除', 'xs ghost', async () => {
            const ok = await DC.confirm('删除模板「' + t.name + '」？', { danger: true, okText: '删除' });
            if (!ok) return;
            await DC.projects.removeTemplate(t.id);
            DC.modal.close();
            templateDialog();
          }));
          box.appendChild(r);
        });
        body.appendChild(box);
      }
    });
  }

  /* 项目快照：手动备份 / 恢复 / 删除，最多保留最近 20 份 */
  async function snapshotDialog() {
    const p = DC.projects.active();
    if (!p) return;
    const snaps = await DC.projects.listSnapshots(p.id).catch(() => []);
    DC.modal.open({
      title: '备份与恢复 · ' + p.name,
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('快照保存在本机，只包含配置文件和共享层，不含素材文件。覆盖导入前会自动建一份。'));
        const bar = el('div', 'proj-row');
        bar.appendChild(btn('＋ 创建快照', 'sm primary', async () => {
          const name = await DC.inputDialog({ title: '创建快照', label: '备注', value: '手动备份' });
          if (name === null) return;
          await DC.projects.createSnapshot(name.trim() || '手动备份');
          DC.modal.close();
          snapshotDialog();
          DC.toast('快照已创建', 'ok');
        }));
        body.appendChild(bar);
        if (!snaps.length) {
          body.appendChild(el('div', 'ph-empty', '还没有快照。'));
          return;
        }
        const box = el('div', 'proj-list');
        snaps.forEach((s) => {
          const r = el('div', 'proj-row');
          const info = el('div');
          info.appendChild(el('b', null, s.name || '快照'));
          const nd = s.docCount != null ? s.docCount : 0;
          const kb = Math.max(1, Math.round((s.size || 0) / 1024));
          info.appendChild(el('span', 'ph-desc', new Date(s.at).toLocaleString() + ' · ' + nd + ' 个配置文件 · ' + kb + ' KB'));
          r.appendChild(info);
          r.appendChild(btn('恢复', 'xs primary', async () => {
            const ok = await DC.confirm('恢复快照「' + (s.name || '') + '」？\n\n当前未保存的修改会被覆盖。', { okText: '恢复' });
            if (!ok) return;
            const done = await DC.projects.restoreSnapshot(s.id);
            DC.modal.close();
            if (done) {
              if (document.body.classList.contains('view-editor')) DC.launcher.showEditor();
              else showProject();
              DC.toast('已恢复到快照', 'ok');
            } else {
              DC.toast('恢复失败：快照不属于当前项目', 'err');
            }
          }));
          r.appendChild(btn('对比并部分恢复', 'xs', async () => {
            const data = await DC.projects.readSnapshotData(s.id);
            if (!data) { DC.toast('快照读不出来', 'err'); return; }
            const diff = DC.projects.diffSnapshot(data);
            if (!diff.length) { DC.toast('快照与当前完全一致，无需恢复', 'ok'); return; }
            const KIND_CN = {
              docRemoved: '找回整份界面', docAdded: '删除新增界面', docChanged: '恢复界面属性',
              compRemoved: '找回组件', compAdded: '删除新增组件', compChanged: '还原组件改动'
            };
            const picked = [];
            let goBtn = null;
            const paintGo = () => { if (goBtn) goBtn.textContent = '恢复勾选的 ' + picked.length + ' 项'; };
            DC.modal.open({
              title: '快照对比 · ' + (s.name || '') + ' vs 当前',
              wide: true,
              body: (body2) => {
                body2.appendChild(DC.modal.hint('勾选要恢复的条目，点下方按钮。只有勾选项会回到快照的样子，其余保持当前状态。共 ' + diff.length + ' 处差异。'));
                const box2 = el('div', 'proj-list');
                diff.forEach((it) => {
                  const row = el('label', 'proj-row chk');
                  const cb = document.createElement('input');
                  cb.type = 'checkbox';
                  cb.onchange = () => {
                    if (cb.checked) picked.push(it);
                    else { const i = picked.indexOf(it); if (i >= 0) picked.splice(i, 1); }
                    paintGo();
                  };
                  row.appendChild(cb);
                  const tx = el('span', null, '【' + (KIND_CN[it.kind] || it.kind) + '】'
                    + (it.docName ? it.docName + ' · ' : '') + (it.name || '') + '　— ' + (it.desc || ''));
                  row.appendChild(tx);
                  box2.appendChild(row);
                });
                body2.appendChild(box2);
              },
              footer: (foot) => {
                goBtn = btn('恢复勾选的 0 项', 'primary', async () => {
                  if (!picked.length) { DC.toast('先勾选要恢复的条目', 'err'); return; }
                  const items = picked.slice();
                  const n = await DC.projects.applyPartialRollback(s.id, items);
                  DC.modal.close();
                  if (document.body.classList.contains('view-editor')) DC.launcher.showEditor();
                  else showProject();
                  DC.app.refreshAll();
                  DC.toast('已按快照恢复 ' + n + ' 处', 'ok');
                });
                foot.appendChild(goBtn);
                foot.appendChild(btn('取消', 'ghost', () => DC.modal.close()));
              }
            });
          }));
          r.appendChild(btn('删除', 'xs ghost', async () => {
            const ok = await DC.confirm('删除这份快照？', { danger: true, okText: '删除' });
            if (!ok) return;
            await DC.projects.removeSnapshot(s.id);
            DC.modal.close();
            snapshotDialog();
          }));
          box.appendChild(r);
        });
        body.appendChild(box);
      }
    });
  }

  /* 导入/新建后高亮并滚动到新卡片，避免“看起来没导入” */
  function flashConfigCard(name) {
    setTimeout(() => {
      const cards = document.querySelectorAll('#view-project .ph-card');
      let target = null;
      Array.prototype.forEach.call(cards, (c) => {
        const n = c.querySelector('.ph-card-name b');
        if (n && n.textContent === name) target = c;
      });
      if (target) {
        target.classList.add('flash-new');
        try { target.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
      }
    }, 50);
  }

  /* ---------------- 项目工作区 ---------------- */
  function showProject() {
    const p = DC.projects.active();
    if (!p) { showLauncher(); return; }
    // 编辑器里修改过文档数组时，先同步到项目对象
    if (p.id === S.activeProjectId) { p.docs = S.docs; p.order = S.order; p.lastDocId = S.active; }
    setView('project');
    const root = document.getElementById('view-project');
    if (!root) return;
    root.innerHTML = '';

    const top = el('div', 'ph-top');
    top.appendChild(btn('← 项目中心', 'xs ghost', showLauncher));
    const title = el('div', 'ph-title');
    const ic = el('span', 'ph-icon');
    if (window.DCIcons && !p.icon) ic.appendChild(window.DCIcons.node('folder'));
    else ic.textContent = p.icon || '▣';
    const tt = el('div');
    tt.appendChild(el('b', null, p.name));
    tt.appendChild(el('span', 'ph-desc', p.desc || '（无描述）'));
    title.appendChild(ic); title.appendChild(tt);
    top.appendChild(title);
    const acts = el('div', 'ph-actions');
    acts.appendChild(btn('编辑器设置', 'xs ghost', () => DC.settings && DC.settings.open()));
    acts.appendChild(btn('额外栏位', 'xs', () => DC.slots && DC.slots.openWorkspace()));
    acts.appendChild(btn('项目设置', 'xs primary', () => DC.project.openSettings()));
    acts.appendChild(btn('备份与恢复', 'xs ghost', snapshotDialog));
    acts.appendChild(btn('保存为模板', 'xs ghost', async () => {
      try {
        const t = await DC.projects.saveTemplate();
        if (t) DC.toast('已保存项目模板「' + t.name + '」', 'ok');
      } catch (e) { DC.toast('保存模板失败：' + e.message, 'err'); }
    }));
    acts.appendChild(btn('导出项目 .dcproj', 'xs primary', () => DC.io.exportProjectFile()));
    top.appendChild(acts);
    root.appendChild(top);

    const wrap = el('div', 'ph-wrap');
    const main = el('div', 'ph-main');
    const head = el('div', 'ph-head');
    head.appendChild(el('h2', null, '配置文件'));
    head.appendChild(el('span', 'ph-count', p.order.length + ' 个'));
    const hact = el('div', 'ph-head-acts');
    hact.appendChild(btn('＋ 新建配置文件', 'sm primary', newConfigDialog));
    hact.appendChild(btn('导入 YML', 'sm', importYmlToProject));
    hact.appendChild(btn('从其它项目导入', 'sm', importConfigFromOther));
    hact.appendChild(btn('发布检查', 'sm', publishCheck));
    hact.appendChild(btn('配置对比', 'sm', diffDialog));
    hact.appendChild(btn('测试运行', 'sm', () => {
      if (DC.launcher && DC.launcher.showEditor) DC.launcher.showEditor();
      if (DC.runtime) DC.runtime.open();
    }));
    head.appendChild(hact);
    main.appendChild(head);

    const tools = el('div', 'ph-tools');
    tools.style.cssText = 'display:flex;gap:8px;align-items:center;margin:0 0 10px';
    const search = el('input', 'proj-inp');
    search.placeholder = '搜索配置名 / match…';
    search.value = phQuery;
    search.style.flex = '1';
    const sortSel = el('select', 'select sm');
    [['order', '项目顺序'], ['name', '名称'], ['comps', '组件数'], ['canvas', '画布尺寸']].forEach(([v, n]) => {
      const o = el('option', null, n); o.value = v; sortSel.appendChild(o);
    });
    sortSel.value = phSort;
    tools.appendChild(search); tools.appendChild(sortSel);
    main.appendChild(tools);

    const grid = el('div', 'ph-grid');
    main.appendChild(grid);
    const countEl = head.querySelector('.ph-count');

    const paintGrid = () => {
      grid.innerHTML = '';
      let ids = p.order.slice();
      if (phQuery) {
        const q = phQuery.toLowerCase();
        ids = ids.filter((id) => {
          const d = p.docs[id];
          if (!d) return false;
          const m = d.match === 'custom' ? (d.matchCustom || '') : (d.match || '');
          return (d.name + ' ' + m).toLowerCase().indexOf(q) >= 0;
        });
      }
      if (phSort === 'name') ids.sort((a, b) => String(p.docs[a].name).localeCompare(String(p.docs[b].name), 'zh'));
      else if (phSort === 'comps') ids.sort((a, b) => (p.docs[b].comps.length || 0) - (p.docs[a].comps.length || 0));
      else if (phSort === 'canvas') ids.sort((a, b) => (p.docs[b].canvas.w * p.docs[b].canvas.h) - (p.docs[a].canvas.w * p.docs[a].canvas.h));
      if (countEl) countEl.textContent = ids.length + ' 个';
      if (!ids.length) {
        const empty = el('div', 'ph-empty');
        empty.appendChild(el('b', null, phQuery ? '没有匹配的配置文件' : '这个项目还没有配置文件'));
        empty.appendChild(el('span', null, phQuery ? '换个关键词试试。' : '一个配置文件对应一个导出的 Gui/*.yml。'));
        if (!phQuery) empty.appendChild(btn('＋ 新建配置文件', 'primary', newConfigDialog));
        grid.appendChild(empty);
        return;
      }
      ids.forEach((id) => {
        const d = p.docs[id];
        if (!d) return;
        const card = el('div', 'ph-card');
        const th = el('div', 'ph-thumb');
        const src = docThumb(d);
        if (src) { const img = el('img'); img.src = src; th.appendChild(img); }
        // 等贴图加载完再换成真实缩略图（旧图先占位，不会闪白）
        docThumbAsync(d).then((full) => {
          if (!full) return;
          let img = th.querySelector('img');
          if (!img) { img = el('img'); th.appendChild(img); }
          img.src = full;
        }).catch(() => { /* ignore */ });
        card.appendChild(th);
        const body = el('div', 'ph-card-body');
        const nm = el('div', 'ph-card-name');
        nm.appendChild(el('b', null, d.name));
        nm.appendChild(el('span', 'ph-match', d.match === 'custom' ? (d.matchCustom || d.name) : d.match));
        body.appendChild(nm);
        body.appendChild(el('div', 'ph-card-meta', d.canvas.w + '×' + d.canvas.h + ' · ' + d.comps.length + ' 组件'));
        if (d.note) {
          const note = el('div', 'ph-card-note', d.note);
          note.title = d.note;
          body.appendChild(note);
        }
        const foot = el('div', 'ph-card-foot');
        foot.appendChild(btn('打开', 'xs primary', (e) => { e.stopPropagation(); openConfig(d.id); }));
        foot.appendChild(btn('改名', 'xs ghost', async (e) => {
          e.stopPropagation();
          const n = await DC.inputDialog({ title: '重命名配置文件', label: '名称', value: d.name });
          if (n && n.trim()) { await DC.projects.renameConfig(d.id, n.trim()); showProject(); }
        }));
        foot.appendChild(btn('复制', 'xs ghost', async (e) => {
          e.stopPropagation();
          const nd = await DC.projects.duplicateConfig(d.id);
          if (nd) { DC.toast('已复制为「' + nd.name + '」', 'ok'); showProject(); }
        }));
        foot.appendChild(btn('备注', 'xs ghost', async (e) => {
          e.stopPropagation();
          const n = await DC.inputDialog({
            title: '配置备注 · ' + d.name, label: '备注', value: d.note || '',
            hint: '只保存在项目里，不会写进导出的 yml；适合多人协作时标记状态'
          });
          if (n === null) return;
          d.note = n.trim() || undefined;
          await DC.projects.saveNow();
          showProject();
          DC.toast(d.note ? '备注已保存' : '备注已清除', 'ok');
        }));
        foot.appendChild(btn('删除', 'xs ghost', async (e) => {
          e.stopPropagation();
          const ok = await DC.confirm('删除配置文件「' + d.name + '」？\n\n配置删除不在撤销栈内，删除后无法通过撤销找回。', { danger: true, okText: '删除' });
          if (!ok) return;
          await DC.projects.deleteConfig(d.id);
          showProject();
        }));
        body.appendChild(foot);
        card.appendChild(body);
        card.onclick = () => openConfig(d.id);
        grid.appendChild(card);
      });
    };
    search.addEventListener('input', () => { phQuery = search.value.trim(); paintGrid(); });
    sortSel.addEventListener('change', () => { phSort = sortSel.value; paintGrid(); });
    paintGrid();
    wrap.appendChild(main);

    const side = el('aside', 'ph-side');
    const stats = el('div', 'ph-side-card');
    stats.appendChild(el('h3', null, '项目概览'));
    let projBytes = 0;
    p.order.forEach((id) => {
      try { projBytes += JSON.stringify(p.docs[id]).length * 2; } catch (e) { /* ignore */ }
    });
    const projAssets = DC.assets.listFor(p.id);
    projAssets.forEach((a) => { projBytes += a.dataUrl ? a.dataUrl.length : 0; });
    const rows = [
      ['配置文件', p.order.length],
      ['组件总数', p.order.reduce((n, id) => n + ((p.docs[id] && p.docs[id].comps.length) || 0), 0)],
      ['常量', p.constants.length],
      ['共享槽位', Object.keys(p.sharedSlots || {}).length],
      ['共享函数', p.funcLib.length],
      ['素材', projAssets.length],
      ['项目占用', fmtBytes(projBytes)]
    ];
    rows.forEach(([k, v]) => {
      const r = el('div', 'ph-stat');
      r.appendChild(el('span', null, k));
      r.appendChild(el('b', null, String(v)));
      stats.appendChild(r);
    });
    side.appendChild(stats);

    const quick = el('div', 'ph-side-card');
    quick.appendChild(el('h3', null, '项目资源状态'));
    quick.appendChild(el('p', 'set-sub', '项目设置管理共享数据与规则；编辑器设置只影响本机界面。'));
    const miss = missingAssets(p);
    quick.appendChild(btn('缺失素材检查' + (miss.length ? '（' + miss.length + '）' : ''), 'sm block' + (miss.length ? ' danger' : ''), () => {
      DC.modal.open({
        title: '缺失素材',
        body: (body) => {
          if (!miss.length) { body.appendChild(DC.modal.hint('当前项目没有缺失素材。')); return; }
          body.appendChild(DC.modal.hint('这些路径在项目素材库里找不到，导出后需要手动补进材质包：'));
          const box = el('div', 'proj-list');
          miss.forEach((x) => box.appendChild(el('div', 'proj-row', x)));
          body.appendChild(box);
        }
      });
    }));
    side.appendChild(quick);
    wrap.appendChild(side);
    root.appendChild(wrap);
  }

  function missingAssets(p) {
    const out = new Set();
    (p.order || []).forEach((id) => {
      const d = p.docs[id];
      if (!d) return;
      d.comps.forEach((c) => {
        ['texture', 'textureHovered'].forEach((k) => {
          const v = c.p[k];
          if (!v || typeof v !== 'string') return;
          if (DC.assets.isColor(v) || /方法\s*\./.test(v)) return;
          if (!DC.assets.get(v)) out.add(v);
        });
      });
    });
    return Array.from(out);
  }

  function openConfig(id) {
    DC.projects.openConfig(id).then(() => {
      S.preview = false;
      S.previewRes = null;
      S.guiSim = null;
      const pr = document.getElementById('sel-preview-res');
      if (pr) pr.value = '';
      const gs = document.getElementById('sel-gui-scale');
      if (gs) gs.value = '';
      DC.anim && DC.anim.stopAll && DC.anim.stopAll();
      showEditor();
      if (DC.workspaces) DC.workspaces.show('design', false);
      DC.app.refreshAll();
      setTimeout(() => { try { document.getElementById('btn-zoom-fit').click(); } catch (e) {} }, 60);
    });
  }

  function showEditor() {
    if (!DC.projects.active()) { showLauncher(); return; }
    setView('editor');
    renderProjectBar();
    DC.app.refreshAll();
    if (DC.tour && DC.tour.maybeStart) setTimeout(() => { try { DC.tour.maybeStart(); } catch (e) { /* ignore */ } }, 700);
  }

  function renderProjectBar() {
    const bar = document.getElementById('project-bar');
    if (!bar) return;
    const p = DC.projects.active();
    const d = store.doc();
    bar.innerHTML = '';
    if (!p) return;
    const back = btn('← ' + p.name, 'crumb-back', () => DC.launcher.showProject());
    back.title = '返回项目工作区';
    bar.appendChild(back);
    bar.appendChild(el('span', 'crumb-sep', '/'));
    const current = el('span', 'crumb-current', d ? d.name : '未选择配置文件');
    current.title = d ? (d.match === 'custom' ? (d.matchCustom || d.name) : d.match) : '';
    bar.appendChild(current);
  }

  function saveStateText() {
    const auto = DC.prefs ? Number(DC.prefs.get('autosave')) : 600;
    if (!auto) return S.dirty ? '未保存 · 自动保存已关闭' : '已保存 · 自动保存已关闭';
    return S.dirty ? '未保存' : '已保存';
  }

  function refreshSaveState() {
    const s = document.getElementById('save-state');
    if (s) s.textContent = saveStateText();
  }

  /* ---------------- 对话框 ---------------- */
  function modalForm(title, fields, onOk, okText) {
    DC.modal.open({
      title,
      body: (body) => {
        fields.forEach((f) => {
          const row = el('div', 'kv');
          const l = el('label', null, f.label);
          row.appendChild(l);
          let inp;
          if (f.options) {
            inp = el('select', 'select sm');
            f.options.forEach((o) => {
              const op = el('option', null, o.n); op.value = o.v; inp.appendChild(op);
            });
            inp.value = f.value;
          } else {
            inp = el('input');
            inp.type = f.type || 'text';
            inp.value = f.value === undefined ? '' : f.value;
            inp.style.cssText = 'flex:1;max-width:none;height:27px;padding:0 8px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);color:var(--text);font-size:12px;outline:none';
          }
          inp.dataset.k = f.k;
          row.appendChild(inp);
          body.appendChild(row);
          f.__el = inp;
        });
      },
      footer: (foot) => {
        const ok = btn(okText || '确定', 'primary', () => {
          const v = {};
          fields.forEach((f) => { v[f.k] = f.__el.value; });
          DC.modal.close();
          onOk(v);
        });
        foot.appendChild(ok);
        setTimeout(() => { try { fields[0].__el.focus(); } catch (e) {} }, 60);
      }
    });
  }

  async function newProjectDialog() {
    const tpls = await DC.projects.listTemplates().catch(() => []);
    const seedOpts = [
      { v: 'empty', n: '空项目' }, { v: 'backpack', n: '背包模板' }, { v: 'menu', n: '菜单模板' },
      { v: 'shop', n: '商店模板' }, { v: 'quest', n: '任务模板' }, { v: 'hud', n: 'HUD 模板' }
    ].concat(tpls.map((t) => ({ v: 'tpl:' + t.id, n: '项目模板 · ' + t.name })));
    const cw = Math.max(64, Number(DC.prefs ? DC.prefs.get('defaultCanvasW') : 480) || 480);
    const ch = Math.max(64, Number(DC.prefs ? DC.prefs.get('defaultCanvasH') : 270) || 270);
    const cv = cw + 'x' + ch;
    const canvasOpts = [{ v: cv, n: cw + ' × ' + ch }];
    [['480x270', '480 × 270'], ['640x360', '640 × 360'], ['960x540', '960 × 540'], ['1920x1080', '1920 × 1080']]
      .forEach(([v, n]) => { if (v !== cv) canvasOpts.push({ v, n }); });
    modalForm('新建项目', [
      { k: 'name', label: '项目名', value: '新项目' },
      { k: 'desc', label: '描述', value: '' },
      { k: 'seed', label: '起始内容', value: 'empty', options: seedOpts },
      { k: 'canvas', label: '默认画布', value: cv, options: canvasOpts }
    ], async (v) => {
      const [w, h] = v.canvas.split('x').map(Number);
      if (/^tpl:/.test(v.seed)) {
        const p = await DC.projects.createFromTemplate(v.seed.slice(4), v.name.trim() || '新项目');
        if (!p) { DC.toast('模板不存在', 'err'); return; }
        await DC.projects.open(p.id);
        showProject();
        DC.toast('已从模板创建项目', 'ok');
        return;
      }
      const p = await DC.projects.create({ name: v.name.trim() || '新项目', desc: v.desc.trim(), settings: { defaultCanvas: { w, h } } });
      await DC.projects.open(p.id);
      if (v.seed !== 'empty') {
        const d = makeTemplateDoc(v.seed, v.name.trim() || '新项目');
        if (d) {
          const proj = DC.projects.active();
          proj.docs[d.id] = d; proj.order.push(d.id); proj.lastDocId = d.id;
          S.docs = proj.docs; S.order = proj.order; S.active = d.id; S.sel = [];
          if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
          store.resetHistory();
          await DC.projects.saveNow();
        }
      }
      showProject();
      DC.toast('项目已创建', 'ok');
    }, '创建项目');
  }

  function makeTemplateDoc(kind, name) {
    const f = { backpack: DC.templates.backpack, menu: () => DC.templates.menu(name), shop: DC.templates.shop, quest: DC.templates.quest, hud: DC.templates.hud }[kind];
    if (!f) return null;
    const d = f();
    d.name = name || d.name;
    if (d.match === 'custom') d.matchCustom = d.name;
    return d;
  }

  async function createSampleProject() {
    try { await DC.require('samples'); } catch (e) { /* 示例可缺省 */ }
    const p = await DC.projects.create({ name: '示例项目', desc: '背包 + 菜单 + 商店 + HUD，用于快速了解项目结构' });
    await DC.projects.open(p.id);
    ['backpack', 'menu', 'shop', 'hud'].forEach((k) => {
      const d = makeTemplateDoc(k, ({ backpack: '背包', menu: '菜单示例', shop: '商店', hud: 'HUD' })[k]);
      if (!d) return;
      p.docs[d.id] = d; p.order.push(d.id);
    });
    p.lastDocId = p.order[0] || null;
    S.docs = p.docs; S.order = p.order; S.active = p.lastDocId; S.sel = [];
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    store.resetHistory();
    await DC.projects.saveNow();
    showProject();
    DC.toast('示例项目已创建', 'ok');
  }

  function openProjectFile() {
    const inp = el('input'); inp.type = 'file'; inp.accept = '.dcproj,.json';
    inp.onchange = async () => {
      const f = (inp.files || [])[0];
      if (!f) return;
      try {
        await DC.io.importProjectFile(f);
        showProject();
      } catch (e) { DC.toast('打开失败：' + e.message, 'err'); }
    };
    inp.click();
  }

  function importYmlProject() {
    const inp = el('input'); inp.type = 'file'; inp.accept = '.yml,.yaml';
    inp.onchange = async () => {
      const f = (inp.files || [])[0];
      if (!f) return;
      try {
        const text = await f.text();
        const obj = DC.YAML.parse(text);
        const d = DC.io.yamlToDoc(obj, f.name.replace(/\.ya?ml$/i, ''));
        const cv = await DC.io.canvasWizardPrompt(text, d);
        if (cv) d.canvas = cv;
        const p = await DC.projects.create({ name: d.name || '导入项目' });
        await DC.projects.open(p.id);
        p.docs[d.id] = d; p.order.push(d.id); p.lastDocId = d.id;
        S.docs = p.docs; S.order = p.order; S.active = d.id;
        if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
        store.resetHistory();
        await DC.projects.saveNow();
        showProject();
        DC.toast('已导入为项目', 'ok');
        setTimeout(() => DC.io.importReport(d, text), 60);
      } catch (e) { DC.toast('导入失败：' + e.message, 'err'); }
    };
    inp.click();
  }

  function importYmlToProject() {
    const p = DC.projects.active();
    if (!p) return;
    const inp = el('input'); inp.type = 'file'; inp.accept = '.yml,.yaml';
    inp.onchange = async () => {
      const f = (inp.files || [])[0];
      if (!f) return;
      try {
        const text = await f.text();
        const d = DC.io.yamlToDoc(DC.YAML.parse(text), f.name.replace(/\.ya?ml$/i, ''));
        const cv = await DC.io.canvasWizardPrompt(text, d);
        if (cv) d.canvas = cv;
        d.name = DC.projects.uniqueDocName(d.name);
        if (d.match === 'custom' && !d.matchCustom) d.matchCustom = d.name;
        p.docs[d.id] = d; p.order.push(d.id); p.lastDocId = d.id;
        S.docs = p.docs; S.order = p.order; S.active = d.id; S.sel = [];
        if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
        store.resetHistory();
        await DC.projects.saveNow();
        showProject();
        flashConfigCard(d.name);
        DC.toast('已导入配置文件「' + d.name + '」', 'ok');
        setTimeout(() => DC.io.importReport(d, text), 60);
      } catch (e) { DC.toast('导入失败：' + e.message, 'err'); }
    };
    inp.click();
  }

  function importConfigFromOther() {
    const target = DC.projects.active();
    if (!target) return;
    DC.projects.list().then(async (list) => {
      const others = list.filter((p) => p.id !== target.id);
      if (!others.length) { DC.toast('没有其它项目可导入', 'err'); return; }
      const projs = [];
      for (const m of others) {
        const p = await DC.projects.get(m.id);
        if (p) projs.push(p);
      }
      DC.modal.open({
        title: '从其它项目导入配置文件',
        wide: true,
        body: (body) => {
          body.appendChild(DC.modal.hint('只复制配置文件和它引用的素材，不影响源项目。同名配置会自动加后缀。'));
          projs.forEach((p) => {
            const sec = el('div', 'proj-list');
            const head = el('div', 'proj-row');
            head.appendChild(el('b', 'proj-path', p.name));
            head.appendChild(el('span', 'proj-dim', p.order.length + ' 个配置'));
            sec.appendChild(head);
            p.order.forEach((id) => {
              const d = p.docs[id];
              if (!d) return;
              const r = el('div', 'proj-row');
              r.appendChild(el('span', 'proj-path', d.name));
              r.appendChild(el('span', 'proj-dim', d.canvas.w + '×' + d.canvas.h + ' · ' + d.comps.length + ' 组件'));
              r.appendChild(btn('导入', 'xs primary', async () => {
                await copyConfigFromProject(p, d);
                DC.modal.close();
                showProject();
                flashConfigCard(d.name);
              }));
              sec.appendChild(r);
            });
            body.appendChild(sec);
          });
        }
      });
    });
  }

  /* 配置对比：按组件名比较新增/删除/属性变化 */
  function diffDialog() {
    const p = DC.projects.active();
    if (!p || p.order.length < 1) { DC.toast('项目里还没有配置', 'err'); return; }
    const docs = p.order.map((id) => p.docs[id]).filter(Boolean);
    if (docs.length < 2) { DC.toast('至少要有两个配置才能对比', 'err'); return; }
    DC.modal.open({
      title: '配置对比 · ' + p.name,
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('按组件名对比：新增、删除、类型和属性变化。A 是旧版，B 是新版。'));
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:8px';
        const sa = document.createElement('select'); sa.className = 'proj-inp';
        const sb = document.createElement('select'); sb.className = 'proj-inp';
        docs.forEach((d) => {
          const o1 = document.createElement('option'); o1.value = d.id; o1.textContent = d.name; sa.appendChild(o1);
          const o2 = document.createElement('option'); o2.value = d.id; o2.textContent = d.name; sb.appendChild(o2);
        });
        sa.value = docs[Math.max(0, docs.length - 2)].id;
        sb.value = docs[docs.length - 1].id;
        row.appendChild(document.createTextNode('A'));
        row.appendChild(sa);
        row.appendChild(document.createTextNode('→ B'));
        row.appendChild(sb);
        body.appendChild(row);
        const out = document.createElement('div');
        out.style.cssText = 'max-height:48vh;overflow:auto;display:flex;flex-direction:column;gap:5px';
        body.appendChild(out);
        const run = () => {
          const a = p.docs[sa.value], b = p.docs[sb.value];
          if (!a || !b) return;
          const mapA = new Map(a.comps.map((c) => [c.name, c]));
          const mapB = new Map(b.comps.map((c) => [c.name, c]));
          const added = b.comps.filter((c) => !mapA.has(c.name)).map((c) => c.name);
          const removed = a.comps.filter((c) => !mapB.has(c.name)).map((c) => c.name);
          const changed = [];
          b.comps.forEach((cb) => {
            const ca = mapA.get(cb.name);
            if (!ca) return;
            const keys = new Set(Object.keys(ca.p || {}).concat(Object.keys(cb.p || {})));
            const diffs = [];
            keys.forEach((k) => {
              const va = JSON.stringify(ca.p ? ca.p[k] : undefined);
              const vb = JSON.stringify(cb.p ? cb.p[k] : undefined);
              if (va !== vb) diffs.push(k + '：' + (va === undefined ? '（无）' : va) + ' → ' + (vb === undefined ? '（无）' : vb));
            });
            if (ca.type !== cb.type) diffs.unshift('类型：' + ca.type + ' → ' + cb.type);
            if (diffs.length) changed.push({ name: cb.name, diffs });
          });
          const line = (txt, color) => {
            const d = document.createElement('div');
            d.className = 'code-note';
            d.style.cssText = 'white-space:pre-wrap;color:' + color;
            d.textContent = txt;
            out.appendChild(d);
          };
          out.innerHTML = '';
          line('画布：' + a.canvas.w + '×' + a.canvas.h + ' → ' + b.canvas.w + '×' + b.canvas.h
            + '　match：' + (a.match === 'custom' ? a.matchCustom : a.match) + ' → ' + (b.match === 'custom' ? b.matchCustom : b.match),
          'var(--text-dim)');
          line('新增 ' + added.length + ' 个，删除 ' + removed.length + ' 个，属性变化 ' + changed.length + ' 个',
            (added.length || removed.length || changed.length) ? 'var(--accent)' : 'var(--green)');
          if (added.length) line('＋ 新增：' + added.slice(0, 30).join('、') + (added.length > 30 ? '…' : ''), 'var(--green)');
          if (removed.length) line('－ 删除：' + removed.slice(0, 30).join('、') + (removed.length > 30 ? '…' : ''), 'var(--red)');
          changed.slice(0, 40).forEach((c) => line('● ' + c.name + '\n  ' + c.diffs.slice(0, 8).join('\n  '), 'var(--text-dim)'));
          if (changed.length > 40) line('还有 ' + (changed.length - 40) + ' 个组件有变化…', 'var(--muted)');
        };
        sa.onchange = run; sb.onchange = run;
        run();
      }
    });
  }

  /* 发布检查：逐配置 lint + 素材完整性 + 导出清单 */
  function publishCheck() {
    const p = DC.projects.active();
    if (!p) { DC.toast('先打开一个项目', 'err'); return; }
    const issues = [];
    let errs = 0, warns = 0;
    p.order.forEach((id) => {
      const d = p.docs[id];
      if (!d || !DC.io || !DC.io.lint) return;
      const rep = DC.io.lint(d);
      (rep.errors || []).forEach((m) => { errs++; issues.push({ doc: d.name, kind: 'err', msg: m }); });
      (rep.warns || []).forEach((m) => { warns++; issues.push({ doc: d.name, kind: 'warn', msg: m }); });
    });
    const used = DC.io.usedTextures ? DC.io.usedTextures() : [];
    const owned = new Set((DC.assets.listFor ? DC.assets.listFor(p.id) : []).map((a) => a.path));
    const missing = used.filter((x) => !owned.has(x));
    DC.modal.open({
      title: '发布检查 · ' + p.name,
      wide: true,
      body: (body) => {
        const sum = document.createElement('div');
        sum.className = 'code-note';
        sum.textContent = errs
          ? '发现 ' + errs + ' 个必须修正的问题、' + warns + ' 个提醒'
          : (warns ? '没有阻塞问题，' + warns + ' 个提醒' : '配置检查通过，可以打包');
        body.appendChild(sum);
        if (missing.length) {
          const m = document.createElement('div');
          m.className = 'code-note';
          m.style.cssText = 'white-space:pre-wrap;border-color:rgba(255,120,90,.5)';
          m.textContent = '有 ' + missing.length + ' 张贴图不在项目素材里：\n' + missing.slice(0, 10).join('\n')
            + (missing.length > 10 ? '\n…' : '') + '\n打包时这些图不会进客户端，游戏里会白屏。';
          body.appendChild(m);
        }
        if (!issues.length && !missing.length) {
          body.appendChild(DC.modal.hint('服务端：Gui/*.yml + SlotConfig.yml；客户端：材质包 DragonCore/ 下放贴图。改完贴图按 O+P 重载。'));
        }
        issues.slice(0, 50).forEach((it) => {
          const row = document.createElement('div');
          row.className = 'code-note';
          row.style.whiteSpace = 'pre-wrap';
          row.textContent = (it.kind === 'err' ? '［错误］' : '［提醒］') + '「' + it.doc + '」' + it.msg;
          body.appendChild(row);
        });
        if (issues.length > 50) body.appendChild(DC.modal.hint('还有 ' + (issues.length - 50) + ' 条，先修上面这些再看。'));
      },
      footer: (foot) => {
        const go = document.createElement('button');
        go.className = 'btn primary';
        go.textContent = '打开打包导出';
        go.onclick = () => {
          DC.modal.close();
          const el = document.getElementById('btn-zip');
          if (el) el.click();
        };
        foot.appendChild(go);
      }
    });
  }

  async function copyConfigFromProject(srcProject, srcDoc) {
    const target = DC.projects.active();
    if (!target) return;
    const d = JSON.parse(JSON.stringify(srcDoc));
    d.id = DC.store.uid('doc');
    const idMap = {};
    (d.comps || []).forEach((c) => { const old = c.id; c.id = DC.store.uid('c'); idMap[old] = c.id; });
    (d.comps || []).forEach((c) => { if (c.parent && idMap[c.parent]) c.parent = idMap[c.parent]; });
    let name = d.name, i = 2;
    while (Object.keys(target.docs).some((k) => target.docs[k].name === name)) name = d.name + '_' + i++;
    d.name = name;
    if (d.match === 'custom') d.matchCustom = name;
    target.docs[d.id] = d;
    target.order.push(d.id);
    const refs = new Set();
    (d.comps || []).forEach((c) => {
      ['texture', 'textureHovered', 'font'].forEach((k) => {
        const v = c.p[k];
        if (v && typeof v === 'string' && !DC.assets.isColor(v) && !/方法\s*\./.test(v)) refs.add(v);
      });
    });
    for (const a of DC.assets.listFor(srcProject.id)) {
      if (refs.has(a.path)) await DC.assets.put(Object.assign({}, a, { projectId: target.id }));
    }
    S.docs = target.docs;
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    S.order = target.order;
    await DC.projects.saveNow();
    DC.toast('已导入配置文件「' + name + '」', 'ok');
  }

  function newConfigDialog() {
    const p = DC.projects.active();
    if (!p) return;
    modalForm('新建配置文件', [
      { k: 'name', label: '名称', value: '新配置' },
      { k: 'match', label: 'match', value: p.settings.defaultMatch || 'GuiInventory', options: DC.schema.MATCH_PRESETS.map((m) => ({ v: m.v, n: m.n })) },
      { k: 'canvas', label: '画布', value: (p.settings.defaultCanvas.w + 'x' + p.settings.defaultCanvas.h), options: [
        { v: '480x270', n: '480 × 270' }, { v: '640x360', n: '640 × 360' },
        { v: '960x540', n: '960 × 540' }, { v: '1920x1080', n: '1920 × 1080' }
      ] },
      { k: 'tpl', label: '模板', value: 'empty', options: [
        { v: 'empty', n: '空白' }, { v: 'backpack', n: '背包' }, { v: 'menu', n: '菜单' },
        { v: 'shop', n: '商店' }, { v: 'quest', n: '任务' }, { v: 'hud', n: 'HUD' }
      ] }
    ], async (v) => {
      const name = v.name.trim() || '新配置';
      const [w, h] = v.canvas.split('x').map(Number);
      let d;
      if (v.tpl === 'empty') {
        d = await DC.projects.createConfig({ name, match: v.match, canvas: { w, h } });
      } else {
        d = makeTemplateDoc(v.tpl, name);
        if (!d) return;
        d.name = DC.projects.uniqueDocName(name);
        d.match = v.match;
        if (v.match === 'custom') d.matchCustom = d.name;
        d.canvas = { w, h };
        p.docs[d.id] = d; p.order.push(d.id); p.lastDocId = d.id;
        S.docs = p.docs; S.order = p.order; S.active = d.id; S.sel = [];
        if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
        store.resetHistory();
        await DC.projects.saveNow();
      }
      openConfig(d.id);
    }, '创建并打开');
  }

  /* 测试模式：确保有项目并进入编辑器 */
  async function bootstrapTest() {
    let list = await DC.projects.list();
    if (!list.length) {
      const p = await DC.projects.create({ name: '测试项目' });
      await DC.projects.open(p.id);
      const d = DC.templates.backpack();
      const m = DC.templates.menu('菜单示例');
      ['d', 'm'].forEach(() => {});
      p.docs[d.id] = d; p.order.push(d.id);
      p.docs[m.id] = m; p.order.push(m.id);
      p.lastDocId = d.id;
      S.docs = p.docs; S.order = p.order; S.active = d.id; S.sel = [];
      if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
      store.resetHistory();
      await DC.projects.saveNow();
    } else {
      await DC.projects.open(list[0].id);
    }
    showEditor();
  }

  S.view = 'launcher';
  DC.launcher = {
    showLauncher, showProject, showEditor, openProject, openConfig,
    docThumb, projectThumb, projectThumbAsync, docThumbAsync, missingAssets, refreshSaveState, bootstrapTest,
    newProjectDialog, newConfigDialog, createSampleProject, snapshotDialog,
    importConfigFromOther, copyConfigFromProject
  };
})();
