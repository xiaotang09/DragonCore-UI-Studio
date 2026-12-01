/* ===========================================================
   batch.js — 统一批量面板（作用域 × 操作 × 预览 × 一次撤销）
   各功能区通过 DC.batch.open({...}) 复用同一套作用域选择与预览。
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  const store = DC.store, S = DC.S;

  const isPlayable = (c) => c && !DC.isEditorOnly(c.type);

  /* 槽位改名：同步搬移所属配置文件的 slotConfig 规则，避免留下孤儿键 */
  function renameSlotId(c, name) {
    const old = c.p.identifier;
    if (old === name) return;
    c.p.identifier = name;
    if (!old) return;
    for (const d of store.docList()) {
      if (!d.comps || d.comps.indexOf(c) < 0) continue;
      const cfg = d.slotConfig || (d.slotConfig = {});
      if (Object.prototype.hasOwnProperty.call(cfg, old)) {
        if (cfg[name] === undefined) cfg[name] = cfg[old];
        delete cfg[old];
      }
      break;
    }
  }

  /* 批量改名前的重名检查：作用域外的槽位名 + 本批内部重复都算冲突 */
  function slotNameConflict(targets2, names) {
    const batch = new Set(targets2);
    const used = new Set();
    store.docList().forEach((d) => (d.comps || []).forEach((c) => {
      if (c.type === 'slot' && c.p.identifier && !batch.has(c)) used.add(String(c.p.identifier));
    }));
    const seen = new Set();
    for (const n of names) {
      if (used.has(n) || seen.has(n)) return n;
      seen.add(n);
    }
    return '';
  }

  /* 解析作用域 → 组件数组（跨界面时含其它 doc 的组件） */
  function targets(scope) {
    const out = [];
    const addDoc = (d, filt) => { if (!d) return; d.comps.forEach((c) => { if (isPlayable(c) && (!filt || filt(c))) out.push(c); }); };
    const docs = scope.allDocs ? store.docList() : [store.doc()];
    if (scope.mode === 'sel') { store.selected().forEach((c) => { if (isPlayable(c)) out.push(c); }); }
    else if (scope.mode === 'doc') { addDoc(store.doc()); }
    else if (scope.mode === 'all') { store.docList().forEach((d) => addDoc(d)); }
    else if (scope.mode === 'type') { docs.forEach((d) => addDoc(d, (c) => c.type === scope.type)); }
    else if (scope.mode === 'name') { const q = String(scope.name || '').toLowerCase(); if (q) docs.forEach((d) => addDoc(d, (c) => c.name.toLowerCase().indexOf(q) >= 0)); }
    return out;
  }

  const TYPES = [
    { v: 'texture', n: '贴图 texture' }, { v: 'label', n: '文本 label' }, { v: 'slot', n: '槽位 slot' },
    { v: 'textbox', n: '输入框 textbox' }, { v: 'entity', n: '实体 entity' }, { v: 'hit', n: '热区 hit' },
    { v: 'foreach', n: '循环 foreach' }, { v: 'import', n: '导入 import' }, { v: 'embed', n: '内嵌 embed' }
  ];

  function mkSelect(val, options, onChange) {
    const s = document.createElement('select');
    s.className = 'select sm';
    options.forEach((o) => { const op = document.createElement('option'); op.value = o.v; op.textContent = o.n; s.appendChild(op); });
    s.value = val;
    s.addEventListener('change', () => onChange(s.value));
    return s;
  }

  /* 通用批量面板。
     opts: { title, hint, scopeDefault, typeDefault, state,
             config(box, state, refresh), count(list, state), apply(list, state),
             label, applyText } */
  function open(opts) {
    const scope = { mode: opts.scopeDefault || 'sel', allDocs: false, type: opts.typeDefault || 'texture', name: '' };
    const state = opts.state ? JSON.parse(JSON.stringify(opts.state)) : {};
    let list = [];
    let prev = null;
    let refresh = () => {};

    DC.modal.open({
      title: opts.title || '批量操作',
      wide: true,
      body: (body) => {
        if (opts.hint) body.appendChild(DC.modal.hint(opts.hint));

        const scopeBox = document.createElement('div');
        scopeBox.className = 'batch-scope';
        const lab = document.createElement('span'); lab.className = 'batch-lab'; lab.textContent = '作用域';
        scopeBox.appendChild(lab);
        const modeSel = mkSelect(scope.mode, [
          { v: 'sel', n: '选中的组件' }, { v: 'doc', n: '当前配置文件' }, { v: 'all', n: '当前项目全部配置文件' },
          { v: 'type', n: '按类型' }, { v: 'name', n: '按名称包含' }
        ], (v) => { scope.mode = v; syncScope(); refresh(); });
        scopeBox.appendChild(modeSel);

        const typeSel = mkSelect(scope.type, TYPES, (v) => { scope.type = v; refresh(); });
        const nameInp = document.createElement('input');
        nameInp.type = 'text'; nameInp.className = 'batch-name'; nameInp.placeholder = '名称关键字';
        nameInp.addEventListener('input', () => { scope.name = nameInp.value; refresh(); });
        const allChk = document.createElement('label'); allChk.className = 'chk batch-all';
        const allInp = document.createElement('input'); allInp.type = 'checkbox';
        allInp.addEventListener('change', () => { scope.allDocs = allInp.checked; refresh(); });
        allChk.appendChild(allInp); allChk.appendChild(document.createTextNode(' 跨界面'));
        scopeBox.appendChild(typeSel); scopeBox.appendChild(nameInp); scopeBox.appendChild(allChk);
        body.appendChild(scopeBox);

        function syncScope() {
          typeSel.style.display = scope.mode === 'type' ? '' : 'none';
          nameInp.style.display = scope.mode === 'name' ? '' : 'none';
          allChk.style.display = (scope.mode === 'type' || scope.mode === 'name') ? '' : 'none';
        }
        syncScope();

        const cfgBox = document.createElement('div'); cfgBox.className = 'batch-cfg';
        body.appendChild(cfgBox);

        prev = document.createElement('div'); prev.className = 'batch-preview';
        body.appendChild(prev);

        refresh = function () {
          list = targets(scope);
          const n = opts.count ? opts.count(list, state) : list.length;
          const cross = (scope.mode === 'all' || scope.allDocs) ? '（项目内跨配置文件）' : '';
          const sample = list.slice(0, 5).map((c) => c.name).join('、') + (list.length > 5 ? ' …' : '');
          const dup = {};
          list.filter((c) => c.type === 'slot').forEach((c) => {
            const k = String(c.p.identifier || '');
            if (k) dup[k] = (dup[k] || 0) + 1;
          });
          const dupNames = Object.keys(dup).filter((k) => dup[k] > 1);
          let msg = '将影响 ' + n + ' 个组件' + cross + (sample ? '：' + sample : '');
          if (dupNames.length) msg += '　⚠ 槽位名重复：' + dupNames.slice(0, 3).join('、');
          prev.textContent = msg;
          prev.classList.toggle('empty', n === 0);
        };
        if (opts.config) opts.config(cfgBox, state, refresh);
        refresh();
      },
      footer: (foot) => {
        const apply = document.createElement('button');
        apply.className = 'btn primary'; apply.textContent = opts.applyText || '应用';
        apply.onclick = () => {
          list = targets(scope);
          if (!list.length) { DC.toast('没有匹配的组件', 'err'); return; }
          let done = true;
          store.transaction(() => { if (opts.apply(list, state) === false) done = false; }, opts.label || '批量操作');
          if (!done) return;
          DC.app.refreshAll();
          DC.toast('已批量处理 ' + list.length + ' 个组件（Ctrl+Z 可一次撤销）', 'ok');
          DC.modal.close();
        };
        foot.appendChild(apply);
      }
    });
  }

  /* ---------------- 统一批量面板（#28） ---------------- */
  function mkRow(label, node) {
    const r = document.createElement('div');
    r.className = 'field';
    const l = document.createElement('label'); l.textContent = label; r.appendChild(l);
    const f = document.createElement('div'); f.className = 'fin'; f.appendChild(node); r.appendChild(f);
    return r;
  }
  function hubSelect(val, opts, onChange) {
    const s = document.createElement('select');
    s.className = 'select sm';
    opts.forEach(([v, n]) => { const o = document.createElement('option'); o.value = v; o.textContent = n; s.appendChild(o); });
    s.value = val;
    s.onchange = () => onChange(s.value);
    return s;
  }
  function mkText(val, onChange, ph) {
    const i = document.createElement('input');
    i.type = 'text'; i.value = val; if (ph) i.placeholder = ph;
    i.oninput = () => onChange(i.value);
    return i;
  }

  function openGeneric() {
    DC.batch.open({
      title: '批量设置属性',
      hint: '把同一个属性值写到作用域内所有组件。键名直接写 yml 字段名，如 scale / alpha / texture / font。',
      scopeDefault: S.sel.length ? 'sel' : 'doc',
      state: { key: 'scale', value: '1' },
      config: (box, s) => {
        const keys = ['x', 'y', 'width', 'height', 'scale', 'alpha', 'texture', 'text', 'color', 'font',
          'visible', 'enable', 'limitX', 'limitY', 'limitWidth', 'limitHeight', 'minDistanceY', 'maxDistanceY'];
        box.appendChild(mkRow('属性', hubSelect(s.key, keys.map((k) => [k, k]), (v) => { s.key = v; })));
        box.appendChild(mkRow('值', mkText(s.value, (v) => { s.value = v; }, '留空 = 删除该属性')));
      },
      apply: (list, s) => {
        if (!s.key) return;
        list.forEach((c) => {
          if (s.value === '') delete c.p[s.key];
          else c.p[s.key] = s.value;
        });
      },
      label: '批量设置属性'
    });
  }

  function openCrop() {
    DC.batch.open({
      title: '批量裁剪与滚动',
      hint: '做滚动框：先按组件自身范围建裁剪区，再给统一的滚动上下限。子组件坐标写 视口名.distanceY+偏移 即可跟随滚动。',
      scopeDefault: S.sel.length ? 'sel' : 'doc',
      state: { mode: 'fit', minY: '0', maxY: '-100', lx: '', ly: '', lw: '', lh: '' },
      config: (box, s) => {
        box.appendChild(mkRow('方式', hubSelect(s.mode, [['fit', '匹配各组件自身尺寸'], ['clear', '清除裁剪区'], ['custom', '自定义数值']], (v) => { s.mode = v; })));
        box.appendChild(mkRow('minY', mkText(s.minY, (v) => { s.minY = v; })));
        box.appendChild(mkRow('maxY', mkText(s.maxY, (v) => { s.maxY = v; })));
        ['lx:裁剪X', 'ly:裁剪Y', 'lw:裁剪宽', 'lh:裁剪高'].forEach((pair) => {
          const [k, n] = pair.split(':');
          box.appendChild(mkRow(n, mkText(s[k], (v) => { s[k] = v; })));
        });
      },
      apply: (list, s) => {
        list.forEach((c) => {
          if (s.mode === 'clear') {
            ['limitX', 'limitY', 'limitWidth', 'limitHeight'].forEach((k) => { delete c.p[k]; });
            return;
          }
          if (s.mode === 'fit') {
            c.p.limitX = c.p.x; c.p.limitY = c.p.y;
            c.p.limitWidth = c.p.width; c.p.limitHeight = c.p.height;
          } else {
            const map = { lx: 'limitX', ly: 'limitY', lw: 'limitWidth', lh: 'limitHeight' };
            Object.keys(map).forEach((k) => {
              if (s[k] === '') delete c.p[map[k]];
              else c.p[map[k]] = s[k];
            });
          }
          if (s.minY !== '') c.p.minDistanceY = s.minY;
          if (s.maxY !== '') c.p.maxDistanceY = s.maxY;
        });
      },
      label: '批量裁剪'
    });
  }

  function openSlotNaming() {
    DC.batch.open({
      title: '批量槽位名',
      hint: '给作用域内的槽位组件统一编号，比如 container_0、container_1……。只影响 slot 类型组件。',
      scopeDefault: S.sel.length ? 'sel' : 'doc',
      state: { prefix: 'container_', start: '0', step: '1' },
      count: (list) => list.filter((c) => c.type === 'slot').length,
      config: (box, s) => {
        box.appendChild(mkRow('前缀', mkText(s.prefix, (v) => { s.prefix = v; })));
        box.appendChild(mkRow('起始编号', mkText(s.start, (v) => { s.start = v; })));
        box.appendChild(mkRow('步长', mkText(s.step, (v) => { s.step = v; })));
      },
      apply: (list, s) => {
        const start = parseInt(s.start, 10) || 0;
        const step = parseInt(s.step, 10) || 1;
        const slots = list.filter((c) => c.type === 'slot');
        const names = slots.map((c, i) => s.prefix + (start + i * step));
        const bad = slotNameConflict(slots, names);
        if (bad) { DC.toast('批量槽位名与现有槽位重复：' + bad + '，请调整前缀或起始编号', 'err'); return false; }
        slots.forEach((c, i) => renameSlotId(c, names[i]));
      },
      label: '批量槽位名'
    });
  }

  function openExtraSlots() {
    DC.batch.open({
      title: '批量登记额外槽位',
      hint: '把选中的槽位改成自定义名字并登记到 SlotConfig（非 container_ 开头的槽位必须登记）。限制条件一行一条。',
      scopeDefault: S.sel.length ? 'sel' : 'doc',
      state: { prefix: 'extra_', start: '1', step: '1', limit: '' },
      count: (list) => list.filter((c) => c.type === 'slot').length,
      config: (box, s) => {
        box.appendChild(mkRow('前缀', mkText(s.prefix, (v) => { s.prefix = v; })));
        box.appendChild(mkRow('起始编号', mkText(s.start, (v) => { s.start = v; })));
        box.appendChild(mkRow('限制条件', mkText(s.limit, (v) => { s.limit = v; }, 'lorecontains|绑定 / permission|x.y.z')));
      },
      apply: (list, s) => {
        const start = parseInt(s.start, 10) || 1;
        const limit = String(s.limit || '').split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
        const slots = list.filter((c) => c.type === 'slot');
        const names = slots.map((c, i) => s.prefix + (start + i));
        const bad = slotNameConflict(slots, names);
        if (bad) { DC.toast('批量槽位名与现有槽位重复：' + bad + '，请调整前缀或起始编号', 'err'); return false; }
        slots.forEach((c, i) => {
          renameSlotId(c, names[i]);
          let doc = store.doc();
          store.docList().some((d) => { if (d.comps.indexOf(c) >= 0) { doc = d; return true; } return false; });
          if (doc) {
            doc.slotConfig = doc.slotConfig || {};
            doc.slotConfig[names[i]] = { limit: limit.slice() };
          }
        });
      },
      label: '批量登记额外槽位'
    });
  }

  function openTransform() {
    DC.batch.open({
      title: '批量缩放 / 透明 / 显隐',
      hint: '留空的项不修改。适合统一放大按钮、统一淡出隐藏一组装饰。',
      scopeDefault: S.sel.length ? 'sel' : 'doc',
      state: { scale: '', alpha: '', visible: '', enable: '' },
      config: (box, s) => {
        box.appendChild(mkRow('缩放', mkText(s.scale, (v) => { s.scale = v; }, '留空不改')));
        box.appendChild(mkRow('透明', mkText(s.alpha, (v) => { s.alpha = v; }, '0~1')));
        box.appendChild(mkRow('可见', hubSelect(s.visible, [['', '不改变'], ['show', '显示'], ['hide', '隐藏']], (v) => { s.visible = v; })));
        box.appendChild(mkRow('可交互', hubSelect(s.enable, [['', '不改变'], ['on', '可交互'], ['off', '禁止交互']], (v) => { s.enable = v; })));
      },
      apply: (list, s) => {
        list.forEach((c) => {
          if (s.scale !== '') c.p.scale = s.scale;
          if (s.alpha !== '') c.p.alpha = s.alpha;
          if (s.visible === 'hide') c.p.visible = 'false';
          if (s.visible === 'show') delete c.p.visible;
          if (s.enable === 'off') c.p.enable = 'false';
          if (s.enable === 'on') delete c.p.enable;
        });
      },
      label: '批量缩放/透明'
    });
  }

  function openHub() {
    const cards = [
      { n: '通用属性', d: '把同一个属性值写到所有组件', f: openGeneric },
      { n: '位置与尺寸', d: '统一基准 / 父子级 / 屏幕锚定', f: () => DC.ops.posBatchDialog() },
      { n: '动画曲线', d: '批量套用淡入 / 滑入 / 浮动', f: () => DC.anim.batchDialog() },
      { n: '裁剪与滚动', d: '批量建裁剪视口 + 滚动范围', f: openCrop },
      { n: '槽位名', d: 'container_ 统一编号', f: openSlotNaming },
      { n: '额外槽位登记', d: '自定义槽位名 + SlotConfig', f: openExtraSlots },
      { n: '缩放 / 透明 / 显隐', d: '统一视觉状态', f: openTransform }
    ];
    DC.modal.open({
      title: '批量操作中心',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('所有批量操作共用同一套作用域（选中 / 当前界面 / 所有界面 / 按类型 / 按名称），带预览且只产生一次撤销。'));
        const grid = document.createElement('div');
        grid.className = 'batch-hub';
        cards.forEach((c) => {
          const card = document.createElement('div');
          card.className = 'batch-card';
          card.innerHTML = '<b>' + c.n + '</b><span>' + c.d + '</span>';
          card.onclick = () => { DC.modal.close(); setTimeout(() => c.f(), 0); };
          grid.appendChild(card);
        });
        body.appendChild(grid);
      }
    });
  }

  DC.batch = { open, targets, openHub, openGeneric, openCrop, openSlotNaming, openExtraSlots, openTransform };
})();