/* ===========================================================
   layers.js — 图层面板（z 序 / 排序 / 显隐 / 锁定 / 折叠）
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, R = DC.render, schema = DC.schema;

  const tipEsc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const collapsed = new Set();
  let dragId = null;
  let dragIds = [];
  let autoScrollDir = 0;
  let autoScrollTimer = null;
  let renaming = null;
  let root = null;
  let q = '';
  let filter = 'all';
  let showAllRows = false;
  let capDocId = '';

  const FILTERS = [
    ['all', '全部'], ['hidden', '隐藏'], ['locked', '锁定'], ['frozen', '冻结'],
    ['group', '组'], ['text', '文本'], ['slot', '槽位'], ['texture', '图片']
  ];
  function matchFilter(c) {
    if (filter === 'hidden') return c.p.visible === false || c.p.visible === 'false';
    if (filter === 'locked') return !!c.locked;
    if (filter === 'frozen') return !!c.frozen;
    if (filter === 'group') return c.type === 'group' || c.type === 'foreach';
    if (filter === 'text') return c.type === 'label' || c.type === 'textbox';
    if (filter === 'slot') return c.type === 'slot';
    if (filter === 'texture') return c.type === 'texture';
    return true;
  }

  function rows() {
    const all = store.comps();
    const filtering = !!q || filter !== 'all';
    if (filtering) {
      const ql = q.toLowerCase();
      const hit = (c) => {
        if (filter !== 'all' && !matchFilter(c)) return false;
        return !ql || matches(c, ql);
      };
      return all.filter(hit).map((c) => ({ c, depth: 0 }));
    }
    const out = [];
    // 先按父级分桶，避免每个节点都全表扫描（O(n²) → O(n)）
    const byParent = new Map();
    all.forEach((c) => {
      const k = c.parent || null;
      if (!byParent.has(k)) byParent.set(k, []);
      byParent.get(k).push(c);
    });
    const walk = (pid, depth) => {
      const kids = byParent.get(pid) || [];
      const ordered = depth === 0 ? kids.slice().reverse() : kids;
      ordered.forEach((c) => {
        out.push({ c, depth });
        if (collapsed.has(c.id)) return;
        if (byParent.has(c.id)) walk(c.id, depth + 1);
      });
    };
    walk(null, 0);
    return out;
  }

  function iconOf(type) {
    const t = schema.TYPES[type];
    return t ? t.icon : '▢';
  }

  /* ---------------- 拖拽：插入线 / 归组 / 自动滚动 ---------------- */
  function dropZone(rowEl, e, c) {
    const r = rowEl.getBoundingClientRect();
    const y = e.clientY - r.top;
    const isGroup = c && (c.type === 'group' || c.type === 'foreach');
    if (isGroup && y > r.height * 0.3 && y < r.height * 0.7) return 'into';
    return y < r.height / 2 ? 'before' : 'after';
  }
  function clearDropMarks() {
    if (!root) return;
    root.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach((el) => {
      el.classList.remove('drop-before', 'drop-after', 'drop-into');
    });
  }
  function autoScrollAt(e) {
    if (!root) return 0;
    const r = root.getBoundingClientRect();
    if (e.clientY < r.top + 30) return -1;
    if (e.clientY > r.bottom - 30) return 1;
    return 0;
  }
  function setAutoScroll(dir) {
    autoScrollDir = dir || 0;
    if (autoScrollDir && !autoScrollTimer) {
      autoScrollTimer = setInterval(() => {
        if (!autoScrollDir || !dragId || !root) {
          clearInterval(autoScrollTimer);
          autoScrollTimer = null;
          autoScrollDir = 0;
          return;
        }
        root.scrollTop += autoScrollDir * 12;
      }, 40);
    } else if (!autoScrollDir && autoScrollTimer) {
      clearInterval(autoScrollTimer);
      autoScrollTimer = null;
    }
  }
  function isDescOf(c, id) {
    let cur = c, guard = 0;
    while (cur && cur.parent && guard++ < 100) {
      if (cur.parent === id) return true;
      cur = store.byId(cur.parent);
    }
    return false;
  }
  function stripGroupRef(expr, g, axis) {
    if (!g || expr === undefined || expr === null || expr === '') return expr;
    const esc = String(g.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('(^|[^\\w\\u4e00-\\u9fa5])' + esc + '\\.' + axis + '\\b', 'g');
    let s = String(expr);
    if (!re.test(s)) return expr;
    s = s.replace(re, (m, pre) => pre + '(' + (g.p[axis] === undefined || g.p[axis] === '' ? 0 : g.p[axis]) + ')');
    if (/^[\d+\-*/().\s]+$/.test(s)) {
      const v = R.evalNum(s, 0, NaN);
      if (Number.isFinite(v)) s = Math.round(v * 100) / 100;
    }
    return s;
  }

  /* 把 ids 移到目标位置：into=放进组，before/after=同层插入，targetId=null 放到顶层末尾 */
  function moveDrop(ids, targetId, zone) {
    const list = (ids || []).filter((id) => !!store.byId(id));
    if (!list.length) return;
    const byId = new Map(store.comps().map((c) => [c.id, c]));
    const rootIds = list.filter((id) => {
      const c = byId.get(id);
      let p = c && c.parent;
      let guard = 0;
      while (p && guard++ < 100) {
        if (list.includes(p)) return false;
        const pc = byId.get(p);
        p = pc && pc.parent;
      }
      return !!c;
    });
    if (!rootIds.length) return;
    const moveSet = new Set();
    rootIds.forEach((id) => { moveSet.add(id); store.descendantsOf(id).forEach((d) => moveSet.add(d.id)); });
    const target = targetId ? byId.get(targetId) : null;
    if (target && moveSet.has(target.id)) return;
    if (zone === 'into' && !(target && (target.type === 'group' || target.type === 'foreach'))) zone = 'after';
    const newParentId = zone === 'into' ? target.id : (target ? (target.parent || null) : null);
    const arr = store.doc().comps;
    const moving = arr.filter((c) => moveSet.has(c.id));
    const rest = arr.filter((c) => !moveSet.has(c.id));
    let at = rest.length;
    if (zone === 'into') {
      let last = rest.findIndex((c) => c.id === target.id);
      rest.forEach((c, i) => { if (i > last && isDescOf(c, target.id)) last = i; });
      at = last + 1;
    } else if (target) {
      const ti = rest.findIndex((c) => c.id === target.id);
      if (zone === 'before') at = Math.max(0, ti);
      else {
        let last = ti;
        rest.forEach((c, i) => { if (i > ti && isDescOf(c, target.id)) last = i; });
        at = last + 1;
      }
    }
    store.transaction(() => {
      rootIds.forEach((id) => {
        const c = store.byId(id);
        if (!c) return;
        const oldParent = c.parent ? store.byId(c.parent) : null;
        if (oldParent && oldParent.id !== newParentId && oldParent.type === 'group') {
          // 移出/跨组：先把旧组引用展开，避免坐标继续跟着旧组
          c.p.x = stripGroupRef(c.p.x, oldParent, 'x');
          c.p.y = stripGroupRef(c.p.y, oldParent, 'y');
        }
        c.parent = newParentId || null;
        c.pos = null;
        const np = newParentId ? store.byId(newParentId) : null;
        if (np && np.type === 'group' && DC.ops && DC.ops.posMakeParent) DC.ops.posMakeParent(c, np.name);
      });
      arr.length = 0;
      arr.push(...rest.slice(0, at), ...moving, ...rest.slice(at));
    }, '整理图层');
    S.sel = rootIds;
    if (newParentId) collapsed.delete(newParentId);
    DC.app.refreshAll();
  }

  function nudgeZ(c, dir) {
    const arr = store.comps();
    const i = arr.indexOf(c);
    if (i < 0) return;
    const same = (x) => (x.parent || null) === (c.parent || null);
    let target = null;
    if (dir > 0) {
      for (let j = i + 1; j < arr.length; j++) { if (same(arr[j])) { target = arr[j]; break; } }
      if (target) moveDrop([c.id], target.id, 'after');
    } else {
      for (let j = i - 1; j >= 0; j--) { if (same(arr[j])) { target = arr[j]; break; } }
      if (target) moveDrop([c.id], target.id, 'before');
    }
    if (!target) DC.toast(dir > 0 ? '已经在最顶层' : '已经在最底层', 'ok');
  }

  /* ---------------- 筛选 / 批量 ---------------- */
  function renderFilters() {
    const bar = document.getElementById('layer-filters');
    if (!bar) return;
    bar.innerHTML = '';
    FILTERS.forEach(([k, n]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lf-chip' + (filter === k ? ' active' : '');
      b.textContent = n;
      b.onclick = () => { filter = k; renderFilters(); render(); };
      bar.appendChild(b);
    });
    const wrap = document.createElement('span');
    wrap.className = 'lf-batch';
    [['show', '显'], ['hide', '隐'], ['unlock', '解锁'], ['unfreeze', '解冻']].forEach(([k, n]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lf-chip';
      b.textContent = n;
      b.title = { show: '显示当前列表', hide: '隐藏当前列表', unlock: '解锁当前列表', unfreeze: '解冻当前列表' }[k];
      b.onclick = () => batch(k);
      wrap.appendChild(b);
    });
    bar.appendChild(wrap);
  }
  function setFilter(k) {
    filter = k || 'all';
    renderFilters();
    render();
  }
  function batch(kind) {
    const list = rows().map((r) => r.c);
    if (!list.length) { DC.toast('当前筛选没有组件', 'err'); return; }
    store.transaction(() => {
      list.forEach((c) => {
        if (kind === 'show') delete c.p.visible;
        else if (kind === 'hide') c.p.visible = 'false';
        else if (kind === 'unlock') c.locked = false;
        else if (kind === 'unfreeze') c.frozen = false;
      });
    }, '批量图层操作');
    DC.app.refreshAll();
  }

  /* ---------------- 智能整理建议 ---------------- */
  function commonPrefix(a, b) {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return a.slice(0, i);
  }
  function tidySuggestions() {
    const items = store.comps().filter((c) => !c.parent && c.type !== 'group'
      && !(DC.isEditorOnly && DC.isEditorOnly(c.type)));
    const clusters = [];
    items.forEach((c) => {
      const base = String(c.name).replace(/_[a-z]+$/i, '');
      if (base.length < 2) return;
      for (const g of clusters) {
        const p = commonPrefix(g.prefix, base);
        if (p.length >= 2) {
          g.prefix = p;
          g.items.push(c);
          return;
        }
      }
      clusters.push({ prefix: base, items: [c] });
    });
    return clusters.filter((g) => g.items.length >= 2)
      .map((g) => ({
        name: g.prefix.replace(/[_\d]+$/, '') || g.prefix,
        ids: g.items.map((c) => c.id),
        names: g.items.map((c) => c.name)
      }))
      .sort((a, b) => b.ids.length - a.ids.length);
  }
  function applyTidy(groups) {
    let n = 0;
    (groups || []).forEach((s) => {
      if (!s.ids || s.ids.length < 2) return;
      S.sel = s.ids.slice();
      DC.app.groupSelection(s.name);
      n++;
    });
    S.sel = [];
    DC.app.refreshAll();
    DC.toast('已应用 ' + n + ' 条整理建议', 'ok');
  }
  function openTidy() {
    const sug = tidySuggestions();
    if (!sug.length) { DC.toast('没有可整理的组件（需要同前缀的顶层组件 ≥2 个）', 'ok'); return; }
    DC.modal.open({
      title: '整理建议',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('按名称前缀把顶层组件归组；只移动组件、不改变相对 z 序，可撤销。'));
        const box = document.createElement('div');
        box.className = 'tidy-list';
        sug.forEach((s, i) => {
          const row = document.createElement('label');
          row.className = 'tidy-row';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = true;
          cb.dataset.i = String(i);
          row.appendChild(cb);
          const span = document.createElement('span');
          span.textContent = '「' + s.name + '」 → ' + s.ids.length + ' 个：'
            + s.names.slice(0, 3).join('、') + (s.names.length > 3 ? '…' : '');
          row.appendChild(span);
          box.appendChild(row);
        });
        body.appendChild(box);
        DC.modal._tidyPick = () => Array.from(box.querySelectorAll('input[type="checkbox"]'))
          .filter((x) => x.checked).map((x) => sug[Number(x.dataset.i)]);
      },
      footer: (foot) => {
        const cancel = document.createElement('button');
        cancel.className = 'btn';
        cancel.textContent = '取消';
        cancel.onclick = () => DC.modal.close();
        const apply = document.createElement('button');
        apply.className = 'btn primary';
        apply.textContent = '应用选中';
        apply.onclick = () => {
          const picked = DC.modal._tidyPick ? DC.modal._tidyPick() : sug;
          DC.modal.close();
          applyTidy(picked);
        };
        foot.appendChild(cancel);
        foot.appendChild(apply);
      }
    });
  }

  function render() {
    if (!root) return;
    // 选中子组件时自动展开祖先分组（可在设置里关闭）
    if (!q && DC.prefs && DC.prefs.get('autoExpandLayers')) {
      S.sel.forEach((id) => {
        let c = store.byId(id);
        let guard = 0;
        while (c && c.parent && guard++ < 80) {
          collapsed.delete(c.parent);
          c = store.byId(c.parent);
        }
      });
    }
    root.innerHTML = '';
    const curDoc = store.doc();
    if (curDoc && curDoc.id !== capDocId) { capDocId = curDoc.id; showAllRows = false; }
    const list = rows();
    // v1.0.0 虚拟滚动：超过 VLIMIT 行只渲染视口窗口（固定行高 26px）+ 上下占位
    const VLIMIT = 120;
    const ROW_H = 26;
    const virtual = !q && list.length > VLIMIT;
    let renderList = list;
    let padTop = 0, padBottom = 0, wantScroll = null;
    root.classList.toggle('virtual', virtual);
    root.dataset.total = String(list.length);
    if (virtual) {
      if (curDoc && curDoc.id !== capDocId) { capDocId = curDoc.id; root.scrollTop = 0; }
      const vh = root.clientHeight || 420;
      const view = Math.max(12, Math.ceil(vh / ROW_H) + 16);
      let start = Math.max(0, Math.floor((root.scrollTop || 0) / ROW_H) - 6);
      const selIdx = list.findIndex((x) => S.sel.includes(x.c.id));
      if (selIdx >= 0 && (selIdx < start || selIdx >= start + view)) {
        start = Math.max(0, Math.min(list.length - view, selIdx - 6));
        wantScroll = start * ROW_H;
      }
      const end = Math.min(list.length, start + view);
      renderList = list.slice(start, end);
      padTop = start * ROW_H;
      padBottom = (list.length - end) * ROW_H;
    }
    if (!list.length) {
      if (q) {
        const e = document.createElement('div');
        e.className = 'hint';
        e.style.padding = '12px 8px';
        e.textContent = '没有匹配「' + q + '」的组件';
        root.appendChild(e);
      } else {
        root.innerHTML = '<div class="hint" style="padding:12px 8px">暂无组件。从左侧组件库添加，或直接拖图进画布。</div>';
      }
      return;
    }
    if (padTop) { const pd = document.createElement('div'); pd.className = 'vlist-pad'; pd.style.height = padTop + 'px'; root.appendChild(pd); }
    renderList.forEach(({ c, depth }) => {
      const row = document.createElement('div');
      row.className = 'layer' + (S.sel.includes(c.id) ? ' active' : '') + (c.off ? ' off' : '');
      row.dataset.id = c.id;
      row.dataset.depth = String(depth);
      row.dataset.type = c.type;
      if (depth) row.classList.add('is-child');
      row.draggable = true;
      row.classList.toggle('is-frozen', !!c.frozen);
      const tinfo = schema.TYPES[c.type] || {};
      const gg = R.geomOf(c);
      row.dataset.tip = `<b>${tipEsc(c.name)}</b>\n类型：${tipEsc(tinfo.name || c.type)}${c.p.identifier ? ' · 槽位 ' + tipEsc(c.p.identifier) : ''}`
        + `\n位置：${R.round(gg.x)}, ${R.round(gg.y)}　尺寸：${R.round(gg.w)}×${R.round(gg.h)}`
        + `${c.locked ? '\n已锁定（仍可选中）' : ''}${c.frozen ? '\n❄ 已冻结（画布上点不到）' : ''}${(c.p.visible === false || c.p.visible === 'false') ? '\n已隐藏' : ''}${c.masterId ? '\n母版实例' : ''}${c.comment ? '\n备注：' + tipEsc(String(c.comment).slice(0, 60)) : ''}`;
      if (depth) { row.style.paddingLeft = 5 + depth * 12 + 'px'; }

      const hasKids = store.childrenOf(c.id).length > 0;
      const tw = document.createElement('span');
      tw.className = 'twist';
      tw.textContent = hasKids ? (collapsed.has(c.id) ? '▶' : '▼') : '';
      if (hasKids) tw.onclick = (e) => {
        e.stopPropagation();
        if (collapsed.has(c.id)) collapsed.delete(c.id); else collapsed.add(c.id);
        render();
      };
      row.appendChild(tw);

      const ic = document.createElement('span');
      ic.className = 'l-ico';
      ic.textContent = iconOf(c.type);
      row.appendChild(ic);

      const nm = document.createElement('span');
      nm.className = 'l-name';
      if (renaming === c.id) {
        const inp = document.createElement('input');
        inp.value = c.name;
        inp.onclick = (e) => e.stopPropagation();
        inp.onblur = () => { commitName(c, inp.value); };
        inp.onkeydown = (e) => {
          if (e.key === 'Enter') inp.blur();
          if (e.key === 'Escape') { renaming = null; render(); }
          e.stopPropagation();
        };
        nm.appendChild(inp);
        setTimeout(() => { inp.focus(); inp.select(); }, 0);
      } else {
        nm.textContent = c.name;
      }
      nm.ondblclick = (e) => { e.stopPropagation(); renaming = c.id; render(); };
      row.appendChild(nm);

      const eye = document.createElement('span');
      eye.className = 'l-act';
      eye.textContent = c.p.visible === false || c.p.visible === 'false' ? '◌' : '◉';
      eye.title = '显示/隐藏';
      eye.onclick = (e) => {
        e.stopPropagation();
        const off = c.p.visible === false || c.p.visible === 'false';
        store.setProp(c.id, 'visible', off ? '' : 'false');
        DC.app.refreshAll();
      };
      row.appendChild(eye);

      const lock = document.createElement('span');
      lock.className = 'l-act';
      lock.textContent = c.locked ? '🔒' : '🔓';
      lock.title = '锁定';
      lock.onclick = (e) => { e.stopPropagation(); store.patchComp(c.id, { locked: !c.locked }); DC.app.refreshAll(); };
      row.appendChild(lock);

      const fz = document.createElement('span');
      fz.className = 'l-act' + (c.frozen ? ' on' : '');
      fz.textContent = '❄';
      fz.title = c.frozen
        ? '已冻结：画布上点不到也框选不到，只能在这里选中。点一下解冻'
        : '冻结：画布上完全点不到、框选也选不到，只能从图层选中';
      fz.onclick = (e) => {
        e.stopPropagation();
        const next = !c.frozen;
        store.patchComp(c.id, { frozen: next });
        // 冻结后画布上不能再操作，把选中状态摘掉；解冻不受影响
        if (next) S.sel = S.sel.filter((id) => id !== c.id);
        DC.app.refreshAll();
      };
      row.appendChild(fz);

      const up = document.createElement('span');
      up.className = 'l-act l-z';
      up.textContent = '↑';
      up.title = '上移一层（更高 z）';
      up.onclick = (e) => { e.stopPropagation(); nudgeZ(c, 1); };
      row.appendChild(up);
      const dn = document.createElement('span');
      dn.className = 'l-act l-z';
      dn.textContent = '↓';
      dn.title = '下移一层（更低 z）';
      dn.onclick = (e) => { e.stopPropagation(); nudgeZ(c, -1); };
      row.appendChild(dn);

      row.onclick = (e) => {
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          DC.interact.toggleSel(c.id);
          return;
        }
        // 只重绘画布和面板，不重建整个图层列表，否则双击进组会因行被替换而失效
        S.sel = [c.id];
        R.draw();
        const sel = new Set(S.sel);
        root.querySelectorAll('.layer').forEach((r) => r.classList.toggle('active', sel.has(r.dataset.id)));
        DC.inspector.render();
        DC.app.updateStatus();
      };
      if (c.type === 'group' || c.type === 'foreach') {
        row.ondblclick = (e) => {
          if (e.target.closest('.l-name') || e.target.closest('.l-act')) return; // 名称双击重命名 / 图标双击不误触
          e.stopPropagation();
          DC.groups.enter(c.id);
        };
      }
      row.oncontextmenu = (e) => {
        e.preventDefault();
        if (!S.sel.includes(c.id)) DC.interact.selectOnly(c.id);
        DC.app.refreshAll();
        const hasMulti = S.sel.length > 1;
        const allLocked = store.selected().every((x) => x.locked);
        const allFrozen = store.selected().every((x) => x.frozen);
        const allHidden = store.selected().every((x) => x.p.visible === false || x.p.visible === 'false');
        DC.ctxmenu.show(e.clientX, e.clientY, [
          { label: '重命名', hint: '双击', act: () => { renaming = c.id; render(); } },
          ...((c.type === 'group' || c.type === 'foreach')
            ? [{ label: '进入组编辑', hint: '双击图层行', act: () => DC.groups.enter(c.id) },
              { label: '选中组内全部', act: () => { S.sel = store.descendantsOf(c.id).map((d) => d.id); DC.app.refreshAll(); } }]
            : []),
          ...(c.parent ? [{ label: '移出分组', hint: '移到组外同层', act: () => moveDrop([c.id], c.parent, 'after') }] : []),
          { label: '选中同级', act: () => {
            S.sel = store.comps().filter((x) => (x.parent || null) === (c.parent || null)).map((x) => x.id);
            DC.app.refreshAll();
          } },
          { divider: true },
          { label: '复制', hint: 'Ctrl+C', act: () => { document.getElementById('btn-dup-comp').click(); } },
          { label: '原位粘贴一份', hint: 'Ctrl+D', act: () => { store.duplicate(S.sel); DC.app.refreshAll(); } },
          { label: '阵列复制…', hint: 'Ctrl+Shift+D', act: () => DC.ops.arrayDialog() },
          { divider: true },
          { label: '置于顶层', hint: 'Ctrl+]', act: () => DC.ops.bringFront() },
          { label: '置于底层', hint: 'Ctrl+[', act: () => DC.ops.sendBack() },
          { divider: true },
          { label: allLocked ? '解锁' : '锁定', hint: 'Ctrl+L（仍可选中）', act: () => DC.ops.lockSel(!allLocked) },
          { label: allFrozen ? '解冻' : '冻结', hint: 'Ctrl+Shift+L（画布上点不到）', act: () => DC.ops.freezeSel(!allFrozen) },
          { label: allHidden ? '显示' : '隐藏', hint: 'Ctrl+H', act: () => DC.ops.hideSel(!allHidden) },
          { label: '打组', hint: 'Ctrl+G', disabled: !hasMulti, act: () => document.getElementById('btn-group').click() },
          { divider: true },
          { label: '删除', hint: 'Del', danger: true, act: () => { store.removeComps(S.sel); DC.app.refreshAll(); } }
        ]);
      };

      row.ondragstart = (e) => {
        dragId = c.id;
        dragIds = (S.sel.includes(c.id) && S.sel.length > 1) ? S.sel.slice() : [c.id];
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', c.id);
        row.classList.add('dragging');
      };
      row.ondragover = (e) => {
        if (!dragId || dragId === c.id || dragIds.includes(c.id)) return;
        e.preventDefault();
        e.stopPropagation();
        clearDropMarks();
        row.classList.add('drop-' + dropZone(row, e, c));
        setAutoScroll(autoScrollAt(e));
      };
      row.ondragleave = (e) => {
        if (e.target === row) row.classList.remove('drop-before', 'drop-after', 'drop-into');
      };
      row.ondrop = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!dragId || dragId === c.id || dragIds.includes(c.id)) return;
        const zone = dropZone(row, e, c);
        const ids = dragIds.length ? dragIds.slice() : [dragId];
        clearDropMarks();
        setAutoScroll(0);
        dragId = null; dragIds = [];
        moveDrop(ids, c.id, zone);
      };
      row.ondragend = () => {
        dragId = null; dragIds = [];
        clearDropMarks();
        setAutoScroll(0);
        root.querySelectorAll('.dragging').forEach((el) => el.classList.remove('dragging'));
      };

      root.appendChild(row);
    });
    if (padBottom) { const pd = document.createElement('div'); pd.className = 'vlist-pad'; pd.style.height = padBottom + 'px'; root.appendChild(pd); }
    if (wantScroll != null) root.scrollTop = wantScroll;
  }

  function commitName(c, v) {
    const name = (v || '').trim();
    renaming = null;
    if (!name || name === c.name) { render(); return; }
    if (DC.ops && DC.ops.renameComp) DC.ops.renameComp(c, c.name, name);
    else store.patchComp(c.id, { name: store.uniqueName(name, c) });
    DC.app.refreshAll();
  }

  /* 回车：跳到画布上第一个匹配的组件 */
  function jumpToFirstHit() {
    if (!q) { DC.toast('先输入要查找的名字', 'err'); return; }
    const hit = store.comps().filter((c) => matches(c, q))[0];
    if (!hit) { DC.toast('没有匹配「' + q + '」的组件', 'err'); return; }
    DC.interact.selectOnly(hit.id);
    DC.app.refreshAll();
    const el = document.querySelector('.comp[data-id="' + hit.id + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    DC.toast('已定位到「' + hit.name + '」', 'ok');
  }

  function matches(c, query) {
    const ql = String(query || '').toLowerCase();
    if (!ql) return false;
    const tm = ql.match(/^type:([\w\u4e00-\u9fa5]+)$/);
    if (tm) {
      const name = String((schema.TYPES[c.type] || {}).name || '').toLowerCase();
      return String(c.type).toLowerCase() === tm[1] || name.indexOf(tm[1]) >= 0;
    }
    if (ql[0] === '#') return String(c.p.identifier || '').toLowerCase().indexOf(ql.slice(1)) >= 0;
    return c.name.toLowerCase().indexOf(ql) >= 0
      || String(c.p.identifier || '').toLowerCase().indexOf(ql) >= 0
      || String((schema.TYPES[c.type] || {}).name || '').toLowerCase().indexOf(ql) >= 0
      || String(c.type).toLowerCase().indexOf(ql) >= 0;
  }

  function init() {
    root = document.getElementById('layer-list');
    const inp = document.getElementById('layer-q');
    const clr = document.getElementById('btn-layer-clear');
    if (inp) {
      inp.addEventListener('input', () => {
        q = inp.value.trim();
        render();
        DC.app.markSearchHit(q);
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { inp.value = ''; q = ''; DC.app.clearSearchHit(); render(); inp.blur(); }
        if (e.key === 'Enter') { e.preventDefault(); jumpToFirstHit(); }
        e.stopPropagation();
      });
    }
    if (clr) {
      clr.onclick = () => { if (inp) inp.value = ''; q = ''; DC.app.clearSearchHit(); render(); };
    }
    if (root && !root.__vscroll) {
      root.__vscroll = true;
      root.addEventListener('scroll', () => {
        if (!root.classList.contains('virtual') || root.__vraf) return;
        root.__vraf = requestAnimationFrame(() => { root.__vraf = 0; try { render(); } catch (e) { /* ignore */ } });
      });
    }

    // 筛选条 + 批量按钮
    const searchRow = document.querySelector('.layer-search');
    if (searchRow && !document.getElementById('layer-filters')) {
      const bar = document.createElement('div');
      bar.id = 'layer-filters';
      bar.className = 'layer-filters';
      searchRow.parentNode.insertBefore(bar, searchRow.nextSibling);
    }
    renderFilters();

    // 「整理」按钮（按名称前缀给分组建议）
    const actions = document.querySelector('#pane-layers .pane-actions');
    if (actions && !document.getElementById('btn-layer-tidy')) {
      const b = document.createElement('button');
      b.id = 'btn-layer-tidy';
      b.className = 'btn xs';
      b.textContent = '整理';
      b.title = '按名称前缀给出分组建议（可勾选应用）';
      b.onclick = openTidy;
      actions.insertBefore(b, actions.firstChild);
    }

    // 拖到列表空白处：移到顶层末尾；靠近上下边缘自动滚动
    if (root) {
      root.addEventListener('dragover', (e) => {
        if (!dragId) return;
        e.preventDefault();
        setAutoScroll(autoScrollAt(e));
      });
      root.addEventListener('dragleave', (e) => {
        if (e.target === root) { clearDropMarks(); setAutoScroll(0); }
      });
      root.addEventListener('drop', (e) => {
        if (!dragId) return;
        e.preventDefault();
        const ids = dragIds.length ? dragIds.slice() : [dragId];
        clearDropMarks();
        setAutoScroll(0);
        dragId = null; dragIds = [];
        moveDrop(ids, null, 'root');
      });
    }
  }

  DC.layers = {
    init, render, rows, jumpToFirstHit, matches, moveDrop, nudgeZ, batch, setFilter,
    renderFilters, tidySuggestions, applyTidy, openTidy,
    getFilter: () => filter,
    search: (v) => { q = v || ''; render(); DC.app.markSearchHit(q); }
  };
})();
