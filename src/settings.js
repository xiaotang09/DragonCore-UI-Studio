/* ===========================================================
   settings.js — 编辑器设置（外观 / 画布 / 编辑行为 / 动画 / 导出 / 存储）
   仅保存在本机，不写入项目，也不影响导出的内容
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const P = DC.prefs;

  const el = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const btn = (txt, cls, onClick) => {
    const b = el('button', 'btn ' + (cls || 'xs'), txt);
    if (onClick) b.onclick = onClick;
    return b;
  };

  const SECTION_KEYS = {
    appear: ['theme', 'mode', 'accent', 'font', 'density', 'radius', 'motion', 'bg'],
    canvas: ['grid', 'gridSize', 'checker', 'rulers', 'scaleAnchor', 'sel', 'wheel', 'snap'],
    editor: ['autoExpandLayers', 'exprHighlight', 'defaultCanvasW', 'defaultCanvasH', 'defaultMatch'],
    anim: ['animDuration', 'animEase'],
    export: ['exportAssets'],
    storage: ['autosave', 'snapshotMax', 'importMode'],
    keys: [],
    mcp: [],
    about: []
  };
  const SECTIONS = [
    { k: 'appear', n: '外观', icon: 'theme', d: '主题、字号、密度、动效' },
    { k: 'canvas', n: '画布', icon: 'grid', d: '网格、棋盘格、标尺、吸附' },
    { k: 'editor', n: '编辑器', icon: 'design', d: '默认值、图层、表达式' },
    { k: 'anim', n: '动画', icon: 'spark', d: '关键帧默认时长与缓动' },
    { k: 'export', n: '导出', icon: 'down', d: '项目包素材策略' },
    { k: 'storage', n: '存储', icon: 'folder', d: '自动保存、快照、导入策略' },
    { k: 'keys', n: '快捷键', icon: 'key', d: '常用快捷键速查' },
    { k: 'mcp', n: 'AI 连接', icon: 'spark', d: '内置 MCP、权限、视觉与活动' },
    { k: 'about', n: '关于', icon: 'info', d: '版本、数据目录、重置' }
  ];

  let root = null;
  let opened = false;
  let prevView = 'editor';
  let searchInput = null;
  let previewName = null;
  let previewNote = null;
  let mainEl = null;
  let navEl = null;
  let prevPreview = false;
  let prevSim = false;

  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  const themeOf = (k) => P.THEMES.find((x) => x.k === k) || P.THEMES[0];

  /* ---------------- 控件 ---------------- */
  function seg(parent, pref, opts) {
    const box = el('div', 'seg');
    box.dataset.pref = pref;
    opts.forEach((o) => {
      const b = el('button', null, o.n);
      b.dataset.v = String(o.v);
      if (String(P.get(pref)) === String(o.v)) b.classList.add('on');
      b.onclick = () => P.set(pref, o.v);
      box.appendChild(b);
    });
    parent.appendChild(box);
    return box;
  }

  function toggle(parent, pref, text) {
    const lab = el('label', 'sw');
    const inp = el('input');
    inp.type = 'checkbox';
    inp.dataset.pref = pref;
    inp.checked = !!P.get(pref);
    inp.onchange = () => P.set(pref, inp.checked);
    lab.appendChild(inp);
    if (text) lab.appendChild(el('span', null, text));
    parent.appendChild(lab);
    return lab;
  }

  function selectPref(parent, pref, opts) {
    const sel = el('select', 'select sm');
    sel.dataset.pref = pref;
    opts.forEach((o) => {
      const op = el('option', null, o.n);
      op.value = String(o.v);
      sel.appendChild(op);
    });
    sel.value = String(P.get(pref));
    sel.onchange = () => {
      const raw = sel.value;
      const hit = opts.find((o) => String(o.v) === raw);
      P.set(pref, hit ? hit.v : raw);
    };
    parent.appendChild(sel);
    return sel;
  }

  function numPref(parent, pref, min, max, step) {
    const inp = el('input', 'set-num');
    inp.type = 'number';
    inp.dataset.pref = pref;
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step || 1);
    inp.value = String(P.get(pref));
    inp.onchange = () => {
      let v = Number(inp.value);
      if (!isFinite(v)) v = P.DEFAULTS[pref];
      v = Math.max(min, Math.min(max, v));
      inp.value = String(v);
      P.set(pref, v);
    };
    parent.appendChild(inp);
    return inp;
  }

  function row(parent, label, desc, control, keywords) {
    const r = el('div', 'set-row');
    r.dataset.q = (label + ' ' + (desc || '') + ' ' + (keywords || '')).toLowerCase();
    const info = el('div', 'set-row-info');
    info.appendChild(el('b', null, label));
    if (desc) info.appendChild(el('span', null, desc));
    r.appendChild(info);
    const ctl = el('div', 'set-row-ctl');
    if (control) ctl.appendChild(control);
    r.appendChild(ctl);
    parent.appendChild(r);
    return r;
  }

  function section(main, key, title, desc) {
    const sec = el('section', 'set-sec');
    sec.dataset.sec = key;
    const head = el('div', 'set-sec-head');
    const t = el('div');
    t.appendChild(el('h3', null, title));
    if (desc) t.appendChild(el('p', null, desc));
    head.appendChild(t);
    const keys = SECTION_KEYS[key] || [];
    if (keys.length) {
      const rb = btn('恢复本页默认', 'xs ghost', async () => {
        const ok = await DC.confirm('把「' + title + '」恢复为默认值？', { okText: '恢复' });
        if (!ok) return;
        P.reset(keys);
        render();
        DC.toast('已恢复「' + title + '」默认值', 'ok');
      });
      rb.classList.add('set-sec-reset');
      head.appendChild(rb);
    }
    sec.appendChild(head);
    const body = el('div', 'set-sec-body');
    sec.appendChild(body);
    main.appendChild(sec);
    return body;
  }

  function mediaRow(parent, label, desc, build, keywords) {
    const r = el('div', 'set-row set-row-block');
    r.dataset.q = (label + ' ' + (desc || '') + ' ' + (keywords || '')).toLowerCase();
    const info = el('div', 'set-row-info');
    info.appendChild(el('b', null, label));
    if (desc) info.appendChild(el('span', null, desc));
    r.appendChild(info);
    const ctl = el('div', 'set-row-ctl set-row-ctl-block');
    build(ctl);
    r.appendChild(ctl);
    parent.appendChild(r);
    return r;
  }

  /* ---------------- 主题画廊 ---------------- */
  function themeCard(t) {
    const c = el('button', 'theme-card');
    c.dataset.theme = t.k;
    c.classList.toggle('on', P.get('theme') === t.k);
    const sw = (P.resolvedMode() === 'light' && t.swLight) ? t.swLight : t.sw;
    const pv = el('span', 'tc-preview');
    const bar = el('i', 'tc-bar');
    bar.style.background = sw[0];
    const body = el('i', 'tc-body');
    body.style.background = sw[2];
    const side = el('i', 'tc-side');
    side.style.background = sw[1];
    pv.appendChild(bar); pv.appendChild(body); pv.appendChild(side);
    c.appendChild(pv);
    c.appendChild(el('b', null, t.n));
    c.appendChild(el('small', null, t.d));
    c.onclick = () => P.set('theme', t.k);
    return c;
  }

  /* ---------------- 实时预览 ---------------- */
  function previewHtml() {
    const iconHref = (document.querySelector('link[rel~="icon"]') || {}).href || 'build/icon.png';
    return [
      '<div class="set-side-title">实时预览<span id="set-preview-name"></span></div>',
      '<div class="sp-window">',
      '  <div class="sp-bar"><span class="sp-brand"><img class="sp-brand-img" src="' + iconHref + '" alt=""></span><span class="sp-tab on">背包</span><span class="sp-tab">商店</span><span class="sp-sp"></span><span class="sp-btn"></span><span class="sp-btn primary"></span></div>',
      '  <div class="sp-body">',
      '    <div class="sp-left"><i></i><i></i><i></i><i></i><i></i></div>',
      '    <div class="sp-canvas"><span class="sp-comp a"></span><span class="sp-comp b"></span><span class="sp-comp c"></span><span class="sp-comp d"></span></div>',
      '    <div class="sp-right"><i></i><i></i><i></i><i></i></div>',
      '  </div>',
      '  <div class="sp-status"><span></span><span class="sp-status-sp"></span><span></span></div>',
      '</div>',
      '<div class="set-side-note" id="set-preview-note"></div>'
    ].join('');
  }

  function updatePreviewInfo() {
    if (!root || !opened) return;
    const t = themeOf(P.get('theme'));
    const rm = P.resolvedMode();
    if (previewName) previewName.textContent = ' · ' + t.n;
    if (previewNote) {
      previewNote.textContent = t.n + ' · ' + (rm === 'light' ? '浅色' : '深色')
        + (P.get('mode') === 'auto' ? '（跟随系统）' : '')
        + (P.get('accent') ? ' · 自定义强调色 ' + P.get('accent') : '');
    }
    const info = document.getElementById('set-theme-info');
    if (info) {
      info.innerHTML = '';
      const card = el('div', 'set-theme-info');
      const dot = el('i', 'set-theme-dot');
      dot.style.background = 'var(--accent)';
      card.appendChild(dot);
      const txt = el('div');
      txt.appendChild(el('b', null, t.n));
      txt.appendChild(el('span', null, t.d));
      card.appendChild(txt);
      info.appendChild(card);
    }
  }

  function refreshActive() {
    if (!root) return;
    root.querySelectorAll('.seg[data-pref]').forEach((box) => {
      const v = String(P.get(box.dataset.pref));
      Array.prototype.forEach.call(box.children, (b) => b.classList.toggle('on', b.dataset.v === v));
    });
    root.querySelectorAll('.theme-card').forEach((c) => {
      c.classList.toggle('on', c.dataset.theme === P.get('theme'));
      const t = P.THEMES.find((x) => x.k === c.dataset.theme);
      if (!t) return;
      const sw = (P.resolvedMode() === 'light' && t.swLight) ? t.swLight : t.sw;
      const bars = c.querySelectorAll('.tc-preview i');
      if (bars.length >= 3) {
        bars[0].style.background = sw[0];
        bars[1].style.background = sw[2];
        bars[2].style.background = sw[1];
      }
    });
    root.querySelectorAll('input[data-pref]').forEach((inp) => {
      if (document.activeElement === inp) return;
      if (inp.type === 'checkbox') inp.checked = !!P.get(inp.dataset.pref);
      else inp.value = P.get(inp.dataset.pref);
    });
    root.querySelectorAll('select[data-pref]').forEach((sel) => {
      if (document.activeElement !== sel) sel.value = String(P.get(sel.dataset.pref));
    });
    updatePreviewInfo();
  }

  /* ---------------- 各分区 ---------------- */
  function paintAppear(main) {
    const b = section(main, 'appear', '外观', '主题包决定整体配色，明暗模式决定深浅；所有修改立即生效。');
    mediaRow(b, '主题包', P.THEMES.length + ' 套风格，每套都有深色和浅色两版。', (ctl) => {
      const gal = el('div', 'theme-grid');
      P.THEMES.forEach((t) => gal.appendChild(themeCard(t)));
      ctl.appendChild(gal);
    }, '主题 皮肤 配色 赤龙 青霜 黑金 日月 薄荷 樱花');

    row(b, '明暗模式', '跟随系统时会随操作系统的深色/浅色自动切换。', (() => {
      const w = el('div');
      seg(w, 'mode', [{ v: 'dark', n: '深色' }, { v: 'light', n: '浅色' }, { v: 'auto', n: '跟随系统' }]);
      return w;
    })(), '深色 浅色 自动 系统');

    row(b, '强调色', '默认跟随主题；也可以选一个固定主色。', (() => {
      const w = el('div', 'set-accent');
      const follow = btn('跟随主题', 'xs' + (P.get('accent') ? '' : ' on'), () => P.set('accent', ''));
      follow.classList.add('set-follow');
      w.appendChild(follow);
      ['#ff7a45', '#38bdf8', '#d9a441', '#7c8cff', '#3ecf8e', '#f2555a'].forEach((hex) => {
        const d = el('button', 'accent-dot');
        d.title = hex;
        d.style.background = hex;
        d.classList.toggle('on', String(P.get('accent')).toLowerCase() === hex.toLowerCase());
        d.onclick = () => P.set('accent', hex);
        w.appendChild(d);
      });
      const pick = el('input', 'accent-pick');
      pick.type = 'color';
      pick.value = P.get('accent') || '#ff7a45';
      pick.onchange = () => P.set('accent', pick.value);
      w.appendChild(pick);
      return w;
    })(), '主色 强调色 自定义 取色');

    row(b, '界面字号', '调整常用文字大小，不改变画布缩放。', (() => {
      const w = el('div');
      seg(w, 'font', [{ v: 'small', n: '小' }, { v: 'standard', n: '标准' }, { v: 'large', n: '大' }]);
      return w;
    })(), '字号 字体 大小');

    row(b, '界面密度', '紧凑适合小屏，舒适适合大屏。', (() => {
      const w = el('div');
      seg(w, 'density', [{ v: 'compact', n: '紧凑' }, { v: 'standard', n: '标准' }, { v: 'comfortable', n: '舒适' }]);
      return w;
    })(), '密度 间距 行高 紧凑');

    row(b, '圆角', '控件和卡片的圆角大小。', (() => {
      const w = el('div');
      seg(w, 'radius', [{ v: 'sharp', n: '直角' }, { v: 'small', n: '小' }, { v: 'large', n: '大' }]);
      return w;
    })(), '圆角 直角 卡片');

    row(b, '界面动效', '关闭后所有过渡和弹出动画立即结束。', (() => {
      const w = el('div');
      toggle(w, 'motion');
      return w;
    })(), '动效 动画 过渡 减少动态');

    row(b, '背景质感', '只影响启动器和设置页的背景。', (() => {
      const w = el('div');
      seg(w, 'bg', [{ v: 'plain', n: '纯色' }, { v: 'grid', n: '网格' }, { v: 'texture', n: '纹理' }]);
      return w;
    })(), '背景 质感 网格 纹理');

    row(b, '对比度自检', '按 WCAG 2.1 检查当前主题的正文、按钮与语义色是否易读（AA 级）。', (() => {
      const w = el('div');
      w.appendChild(btn('运行自检', 'xs', () => {
        if (!DC.ui || !DC.ui.auditContrast) { DC.toast('对比度模块未加载', 'err'); return; }
        const res = DC.ui.auditContrast();
        const bad = res.filter((r) => !r.ok);
        DC.modal.open({
          title: '对比度自检 · ' + (bad.length ? bad.length + ' 项未达标' : '全部通过'),
          body: (body) => {
            body.appendChild(DC.modal.hint('当前主题：' + P.get('theme') + ' · ' + P.resolvedMode() + '。普通文字阈值 4.5:1，图形与大字 3:1。'));
            const tb = el('table', 'contrast-table');
            const head = el('tr');
            ['项目', '对比度', '要求', '结果'].forEach((n) => head.appendChild(el('th', null, n)));
            tb.appendChild(head);
            res.forEach((r) => {
              const tr = el('tr');
              tr.appendChild(el('td', null, r.name));
              tr.appendChild(el('td', null, r.ratio.toFixed(2) + ':1'));
              tr.appendChild(el('td', null, r.need.toFixed(1) + ':1'));
              tr.appendChild(el('td', r.ok ? 'ct-ok' : 'ct-bad', r.ok ? '通过' : '不达标'));
              tb.appendChild(tr);
            });
            body.appendChild(tb);
          }
        });
      }));
      return w;
    })(), '对比度 无障碍 可读性 检查 配色');
  }

  function paintCanvas(main) {
    const b = section(main, 'canvas', '画布', '这些设置只影响编辑时的显示，不会写进导出的 YML。');
    row(b, '显示网格', '画布上的辅助对齐网格。', (() => { const w = el('div'); toggle(w, 'grid'); return w; })(), '网格 辅助线 对齐');
    row(b, '网格大小', '网格间距（像素）。', (() => {
      const w = el('div');
      selectPref(w, 'gridSize', [{ v: 8, n: '8 px' }, { v: 12, n: '12 px' }, { v: 16, n: '16 px' }, { v: 18, n: '18 px' }, { v: 24, n: '24 px' }, { v: 32, n: '32 px' }]);
      return w;
    })(), '网格 大小 间距');
    row(b, '透明棋盘格', '画布底色显示为棋盘格，方便看透明贴图。', (() => { const w = el('div'); toggle(w, 'checker'); return w; })(), '棋盘格 透明 背景');
    row(b, '标尺刻度', '在画布顶部和左侧显示刻度线。', (() => { const w = el('div'); toggle(w, 'rulers'); return w; })(), '标尺 刻度 尺寸');
    row(b, 'scale 缩放锚点', '龙核客户端按左上角缩放（x/y 为左上角，缩放后向右下延伸）。只影响编辑器预览，不写入 YML。', (() => {
      const w = el('div');
      seg(w, 'scaleAnchor', [{ v: 'topleft', n: '左上角（默认·与游戏一致）' }, { v: 'center', n: '中心' }]);
      return w;
    })(), 'scale 缩放 锚点 中心 左上');
    row(b, '选中框样式', '高对比样式在浅色项目背景上更清楚。', (() => {
      const w = el('div');
      seg(w, 'sel', [{ v: 'accent', n: '主色' }, { v: 'high', n: '高对比' }]);
      return w;
    })(), '选中 选框 高对比');
    row(b, '滚轮行为', '缩放模式滚轮直接缩放；滚动模式按 Ctrl 才缩放。', (() => {
      const w = el('div');
      seg(w, 'wheel', [{ v: 'zoom', n: '缩放' }, { v: 'scroll', n: '滚动' }]);
      return w;
    })(), '滚轮 缩放 滚动');
    row(b, '拖动吸附', '拖动组件时自动吸附到网格和其他组件边缘。', (() => { const w = el('div'); toggle(w, 'snap'); return w; })(), '吸附 对齐 拖动');
  }

  function paintEditor(main) {
    const b = section(main, 'editor', '编辑器', '新建项目/配置时的默认值，以及面板行为。');
    row(b, '新建项目默认画布', '宽 × 高（逻辑像素），只影响之后新建的项目。', (() => {
      const w = el('div', 'set-inline');
      numPref(w, 'defaultCanvasW', 64, 4096, 1);
      w.appendChild(el('span', 'set-x', '×'));
      numPref(w, 'defaultCanvasH', 64, 4096, 1);
      return w;
    })(), '画布 默认 尺寸 宽 高');
    row(b, '新建项目默认 match', '新项目的默认界面类型。', (() => {
      const w = el('div');
      const opts = ((DC.schema && DC.schema.MATCH_PRESETS) || []).map((m) => ({ v: m.v, n: m.n }));
      if (!opts.length) opts.push({ v: 'GuiInventory', n: 'GuiInventory' });
      selectPref(w, 'defaultMatch', opts);
      return w;
    })(), 'match 默认 界面类型');
    row(b, '自动展开图层', '选中子组件时自动展开它的父级分组。', (() => { const w = el('div'); toggle(w, 'autoExpandLayers'); return w; })(), '图层 分组 展开');
    row(b, '表达式高亮', '属性里的表达式用青色等宽字体显示。', (() => { const w = el('div'); toggle(w, 'exprHighlight'); return w; })(), '表达式 高亮 颜色 等宽');
  }

  function paintAnim(main) {
    const b = section(main, 'anim', '动画', '新建关键帧动画时的默认值。');
    row(b, '默认时长', '毫秒；新建动画轨道时使用。', (() => { const w = el('div', 'set-inline'); numPref(w, 'animDuration', 50, 60000, 50); w.appendChild(el('span', 'set-unit', 'ms')); return w; })(), '动画 时长 毫秒 关键帧');
    row(b, '默认缓动', '新建关键帧时使用的缓动曲线。', (() => {
      const w = el('div');
      selectPref(w, 'animEase', [
        { v: 'linear', n: '线性' }, { v: 'easeOut', n: '缓出' }, { v: 'easeIn', n: '缓入' },
        { v: 'easeInOut', n: '缓入缓出' }, { v: 'smooth', n: '平滑' }, { v: 'step', n: '跳变' }
      ]);
      return w;
    })(), '动画 缓动 曲线');
  }

  function paintExport(main) {
    const b = section(main, 'export', '导出', '只影响工具生成的包，不改变 YAML 内容。');
    row(b, '项目包包含素材', '关闭后 .dcproj 体积更小，但换机器打开会缺少贴图。', (() => { const w = el('div'); toggle(w, 'exportAssets'); return w; })(), '导出 项目包 素材 贴图 dcproj');
  }

  function paintStorage(main) {
    const b = section(main, 'storage', '存储', '自动保存和本地备份策略。');
    row(b, '自动保存间隔', '停止操作后多久写入本地存储；关闭后只能手动保存。', (() => {
      const w = el('div');
      selectPref(w, 'autosave', [{ v: 300, n: '0.3 秒' }, { v: 600, n: '0.6 秒' }, { v: 1500, n: '1.5 秒' }, { v: 3000, n: '3 秒' }, { v: 0, n: '关闭' }]);
      return w;
    })(), '自动保存 间隔 存储');
    row(b, '快照保留数量', '每个项目最多保留多少份本地快照。', (() => {
      const w = el('div');
      selectPref(w, 'snapshotMax', [{ v: 10, n: '10 份' }, { v: 20, n: '20 份' }, { v: 50, n: '50 份' }]);
      return w;
    })(), '快照 备份 数量');
    row(b, '导入同 ID 项目', '打开已有同 ID 的 .dcproj 时的默认行为。', (() => {
      const w = el('div');
      seg(w, 'importMode', [{ v: 'ask', n: '每次询问' }, { v: 'overwrite', n: '覆盖' }, { v: 'copy', n: '另存副本' }]);
      return w;
    })(), '导入 项目 覆盖 副本');

    const info = el('div', 'set-storage');
    const paint = () => {
      const st = DC.storageInfo ? DC.storageInfo() : { bytes: 0, limit: 0, pct: 0, backups: 0 };
      const mb = (n) => (n / 1048576).toFixed(1);
      info.innerHTML = '';
      info.appendChild(el('span', null, '已用 ' + mb(st.bytes) + ' MB'
        + (st.limit ? ' / ' + mb(st.limit) + ' MB（' + st.pct + '%）' : '')
        + ' · 快照 ' + (st.backups || 0) + ' 份'));
      info.appendChild(btn('刷新占用', 'xs ghost', async () => {
        if (DC.refreshStorage) await DC.refreshStorage();
        paint();
      }));
      info.appendChild(btn('清理应急草稿', 'xs ghost', async () => {
        const ok = await DC.confirm('删除上次异常退出时留下的应急草稿？', { danger: true, okText: '删除' });
        if (!ok) return;
        try { localStorage.removeItem('dcstudio.emergency'); } catch (e) { /* ignore */ }
        DC.toast('应急草稿已清理', 'ok');
      }));
    };
    paint();
    mediaRow(b, '本地存储', '工程与素材保存在本机 IndexedDB，不会上传。', (ctl) => ctl.appendChild(info), '存储 占用 空间 缓存');
  }

  function paintKeys(main) {
    /* O4 快捷键自定义：点「修改」按下新组合；改完写 prefs 并同步主进程菜单标签 */
    const info = (DC.app && DC.app.keymapInfo) ? DC.app.keymapInfo() : { defs: {}, map: {} };
    const b = section(main, 'keys', '快捷键', '点「修改」后直接按下新组合（Esc 取消），「重置」恢复默认。');
    const km = info.map || {};
    const setCombo = (e) => {
      const parts = [];
      if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);
      return parts.join('+');
    };
    const syncMain = (next) => {
      try { if (window.electronAPI && window.electronAPI.setKeymap) window.electronAPI.setKeymap(next); } catch (e) { /* ignore */ }
    };
    const comboOf = (id) => km[id] || (info.defs[id] && info.defs[id].def) || '（无）';
    Object.keys(info.defs).forEach((id) => {
      const def = info.defs[id];
      const ctl = el('div', 'set-inline');
      const code = el('code', 'set-path', comboOf(id));
      code.style.minWidth = '90px';
      code.style.display = 'inline-block';
      ctl.appendChild(code);
      const mb = btn('修改', 'xs', () => {
        let handler = null;
        DC.modal.open({
          title: '修改快捷键 · ' + def.label,
          onClose: () => { if (handler) { window.removeEventListener('keydown', handler, true); handler = null; } },
          body: (body) => {
            body.appendChild(DC.modal.hint('直接按下新组合（可带 Ctrl / Alt / Shift，或单个键）。Esc 取消。'));
          }
        });
        handler = (e) => {
          e.preventDefault();
          e.stopPropagation();
          document.removeEventListener('keydown', handler, true);
          handler = null;
          if (e.key === 'Escape') { DC.modal.close(); return; }
          const combo = setCombo(e);
          const clash = Object.keys(info.defs).find((k2) => k2 !== id && comboOf(k2) === combo);
          if (clash) {
            DC.modal.close();
            DC.toast('「' + combo + '」已被「' + (info.defs[clash].label || clash) + '」占用，先改掉那个再试', 'err');
            return;
          }
          const next = Object.assign({}, km);
          next[id] = combo;
          DC.prefs.set('keymap', next);
          syncMain(next);
          DC.modal.close();
          DC.toast('已改：' + def.label + ' → ' + combo, 'ok');
          if (DC.settings) DC.settings.open();
        };
        window.addEventListener('keydown', handler, true);
      });
      ctl.appendChild(mb);
      ctl.appendChild(btn('重置', 'xs ghost', () => {
        const next = Object.assign({}, km);
        delete next[id];
        DC.prefs.set('keymap', next);
        syncMain(next);
        DC.toast('已恢复「' + def.label + '」默认快捷键', 'ok');
        if (DC.settings) DC.settings.open();
      }));
      row(b, def.label, '动作标识：' + id, ctl, '快捷键 键盘 ' + def.label + ' ' + comboOf(id));
    });
  }

  function paintMcp(main) {
    const b = section(main, 'mcp', 'AI 连接 (MCP)', '内置在程序里的 MCP 服务端：让外部 AI 客户端直接操作当前编辑器。所有工具调用在本机完成，不经过网络。');
    if (DC.mcpPanel && DC.mcpPanel.render) DC.mcpPanel.render(b);
    else b.appendChild(el('div', 'set-sub', 'MCP 面板模块未加载'));
  }

  function paintAbout(main) {
    const b = section(main, 'about', '关于', '版本信息与全局设置管理。');
    row(b, '版本', '当前运行版本。', (() => el('b', 'set-ver', DC.VERSION || '—'))(), '版本 关于');
    row(b, '作者', '工具作者与开发方式。', (() => {
      const w = el('div', 'set-inline');
      w.appendChild(el('b', null, 'xiaotang09'));
      w.appendChild(el('span', 'set-sub', ' · AI 辅助开发'));
      return w;
    })(), '作者 关于 开发 联系');
    row(b, 'QQ 交流群', '点击群号复制；入群备注「龙核编辑器」。', (() => {
      const w = el('div', 'set-inline');
      [['一群', '576471141'], ['二群', '812711815'], ['三群', '427125271']].forEach(([n, num]) => {
        const btnEl = btn(n + ' · ' + num, 'xs ghost', async () => {
          try { await navigator.clipboard.writeText(num); DC.toast('已复制群号 ' + num + '（' + n + '）', 'ok'); }
          catch (e) { DC.toast('群号（' + n + '）：' + num, 'ok'); }
        });
        btnEl.type = 'button';
        btnEl.title = '点击复制群号';
        w.appendChild(btnEl);
      });
      return w;
    })(), 'QQ 群 交流 群号 复制 反馈');
    row(b, '数据目录', '工程数据所在的本地目录。', (() => {
      const v = (window.electronAPI && window.electronAPI.userData) || '浏览器 localStorage / IndexedDB';
      return el('code', 'set-path', v);
    })(), '数据目录 路径 存储');
    row(b, '设置文件', '把当前设置导出成 JSON，或从 JSON 导入。', (() => {
      const w = el('div', 'set-inline');
      w.appendChild(btn('导出设置', 'xs', exportPrefs));
      w.appendChild(btn('导入设置', 'xs', importPrefs));
      return w;
    })(), '设置 导出 导入 json 备份');
    row(b, '恢复默认', '把所有设置恢复为初始值，不影响项目和素材。', (() => {
      const w = el('div');
      w.appendChild(btn('全部恢复默认', 'xs', async () => {
        const ok = await DC.confirm('把所有设置恢复为默认值？\n\n项目数据和素材不会被删除。', { danger: true, okText: '恢复默认' });
        if (!ok) return;
        P.reset();
        render();
        DC.toast('已恢复全部默认设置', 'ok');
      }));
      return w;
    })(), '重置 恢复 默认');
    row(b, '面板布局', '左右栏宽度、折叠状态会记住；可一键恢复默认布局。', (() => {
      const w = el('div');
      w.appendChild(btn('恢复默认布局', 'xs', () => {
        try {
          localStorage.removeItem('dcstudio.layout');
          Object.keys(localStorage).filter((k) => k.indexOf('dcstudio.insp') === 0).forEach((k) => localStorage.removeItem(k));
        } catch (e) { /* ignore */ }
        if (DC.app && DC.app.resetLayout) DC.app.resetLayout();
        DC.toast('已恢复默认布局', 'ok');
      }));
      return w;
    })(), '布局 面板 宽度 折叠 重置');
  }

  async function exportPrefs() {
    try {
      const name = 'DragonCore-设置-' + new Date().toISOString().slice(0, 10) + '.json';
      const text = P.toJSON();
      if (window.electronAPI && window.electronAPI.saveFile) {
        const bytes = new TextEncoder().encode(text);
        let bin = '';
        bytes.forEach((b) => { bin += String.fromCharCode(b); });
        const r = await window.electronAPI.saveFile({
          title: '导出设置',
          defaultPath: name,
          base64: btoa(bin),
          filters: [{ name: 'JSON 设置', extensions: ['json'] }]
        });
        if (r && r.ok) DC.toast('设置已导出：' + r.path, 'ok');
        else if (r && r.error) DC.toast('导出失败：' + r.error, 'err');
        return;
      }
      const blob = new Blob([text], { type: 'application/json' });
      DC.io.download(name, blob);
      DC.toast('设置已导出', 'ok');
    } catch (e) { DC.toast('导出设置失败：' + e.message, 'err'); }
  }

  function importPrefs() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async () => {
      const f = (inp.files || [])[0];
      if (!f) return;
      try {
        const text = await f.text();
        const ok = await DC.confirm('导入设置会覆盖当前外观和行为设置，继续？', { okText: '导入' });
        if (!ok) return;
        P.fromJSON(text);
        render();
        DC.toast('设置已导入', 'ok');
      } catch (e) {
        DC.toast('导入失败：' + e.message, 'err');
      }
    };
    inp.click();
  }

  /* ---------------- 页面 ---------------- */
  function render() {
    root = document.getElementById('view-settings');
    if (!root) return;
    root.innerHTML = '';
    root.classList.add('set-view');

    const top = el('div', 'set-top');
    top.appendChild(btn('返回', 'xs ghost', close));
    top.appendChild(el('b', 'set-title', '编辑器设置'));
    top.appendChild(el('span', 'set-sub', '只影响本机编辑体验，不写入项目，也不影响导出的 YML'));
    const search = el('input', 'set-search');
    search.type = 'text';
    search.placeholder = '搜索设置，如「主题」「网格」「快照」…';
    searchInput = search;
    top.appendChild(search);
    top.appendChild(btn('恢复全部默认', 'xs ghost', async () => {
      const ok = await DC.confirm('把所有设置恢复为默认值？\n\n项目数据和素材不会被删除。', { danger: true, okText: '恢复默认' });
      if (!ok) return;
      P.reset();
      render();
      DC.toast('已恢复全部默认设置', 'ok');
    }));
    const closeBtn = btn('关闭', 'xs ghost set-close', close);
    closeBtn.title = '关闭设置';
    top.appendChild(closeBtn);
    root.appendChild(top);

    const wrap = el('div', 'set-wrap');
    const nav = el('nav', 'set-nav');
    navEl = nav;
    SECTIONS.forEach((s) => {
      const b = el('button', 'set-nav-item');
      b.dataset.target = s.k;
      const navIco = el('span', 'set-nav-ico');
      if (window.DCIcons) navIco.appendChild(window.DCIcons.node(s.icon));
      else navIco.textContent = s.icon;
      b.appendChild(navIco);
      const t = el('span', 'set-nav-txt');
      t.appendChild(el('b', null, s.n));
      t.appendChild(el('small', null, s.d));
      b.appendChild(t);
      b.onclick = () => {
        const sec = main.querySelector('[data-sec="' + s.k + '"]');
        if (sec) main.scrollTo({ top: sec.offsetTop - 2, behavior: 'smooth' });
      };
      nav.appendChild(b);
    });
    wrap.appendChild(nav);

    const main = el('main', 'set-main');
    mainEl = main;
    paintAppear(main);
    paintCanvas(main);
    paintEditor(main);
    paintAnim(main);
    paintExport(main);
    paintStorage(main);
    paintKeys(main);
    paintMcp(main);
    paintAbout(main);
    const empty = el('div', 'set-empty', '没有匹配的设置项，换个关键词试试。');
    empty.style.display = 'none';
    main.appendChild(empty);
    main.onscroll = markActiveNav;
    wrap.appendChild(main);

    const side = el('aside', 'set-side');
    const pv = el('div', 'set-side-card');
    pv.innerHTML = previewHtml();
    side.appendChild(pv);
    const info = el('div', 'set-side-card');
    info.innerHTML = '<div class="set-side-title">当前主题</div><div id="set-theme-info"></div>';
    side.appendChild(info);
    const tip = el('div', 'set-side-card set-side-tip');
    tip.innerHTML = '<b>提示</b><p>切换主题或字号后，右侧预览会立即变化。画布本身保持中性底色，避免影响你对贴图颜色的判断。</p>';
    side.appendChild(tip);
    wrap.appendChild(side);
    root.appendChild(wrap);

    previewName = document.getElementById('set-preview-name');
    previewNote = document.getElementById('set-preview-note');
    updatePreviewInfo();

    search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      let any = false;
      main.querySelectorAll('.set-sec').forEach((sec) => {
        let visible = 0;
        sec.querySelectorAll('.set-row').forEach((r) => {
          const hit = !q || (r.dataset.q || '').indexOf(q) >= 0;
          r.style.display = hit ? '' : 'none';
          r.classList.toggle('q-hit', !!q && hit);
          if (hit) visible++;
        });
        const title = (sec.querySelector('h3') || {}).textContent || '';
        const show = !q || visible > 0 || title.toLowerCase().indexOf(q) >= 0;
        sec.style.display = show ? '' : 'none';
        if (show && (!q || visible)) any = true;
      });
      empty.style.display = any ? 'none' : '';
      markActiveNav();
    };
    search.onkeydown = (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const first = Array.prototype.slice.call(main.querySelectorAll('.set-row'))
        .filter((r) => r.style.display !== 'none')[0];
      if (!first) return;
      first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      first.classList.add('q-jump');
      setTimeout(() => first.classList.remove('q-jump'), 600);
    };
    setTimeout(markActiveNav, 0);
  }

  function markActiveNav() {
    if (!opened || !mainEl || !navEl) return;
    const secs = Array.prototype.slice.call(mainEl.querySelectorAll('.set-sec'))
      .filter((s) => s.style.display !== 'none');
    let cur = secs[0] || null;
    const top = mainEl.scrollTop + 10;
    secs.forEach((s) => { if (s.offsetTop <= top) cur = s; });
    navEl.querySelectorAll('.set-nav-item').forEach((b) => {
      b.classList.toggle('on', !!(cur && b.dataset.target === cur.dataset.sec));
    });
  }

  /* ---------------- 视图切换 ---------------- */
  function open() {
    if (opened) return;
    if (DC.runtime && DC.runtime.isOpen && DC.runtime.isOpen()) {
      try { DC.runtime.close(); } catch (e) { /* ignore */ }
    }
    prevView = (S.view && S.view !== 'settings') ? S.view : 'editor';
    opened = true;
    prevPreview = false;
    prevSim = false;
    if (prevView === 'editor') {
      prevPreview = !!S.preview;
      prevSim = !!(DC.sim && DC.sim.isActive && DC.sim.isActive());
      if (prevSim) { try { DC.sim.exit(); } catch (e) { /* ignore */ } }
      if (prevPreview) {
        S.preview = false;
        document.body.classList.remove('preview');
        try { if (DC.anim && DC.anim.stopAll) DC.anim.stopAll(); } catch (e) { /* ignore */ }
      }
    }
    document.body.classList.remove('view-editor', 'view-launcher', 'view-project');
    document.body.classList.add('view-settings');
    S.view = 'settings';
    try { if (DC.modal) DC.modal.close(); } catch (e) { /* ignore */ }
    render();
    setTimeout(() => { if (searchInput) searchInput.focus(); }, 60);
  }

  function close() {
    if (!opened) return;
    opened = false;
    document.body.classList.remove('view-settings');
    const wasPreview = prevPreview;
    const wasSim = prevSim;
    prevPreview = false;
    prevSim = false;
    try {
      if (prevView === 'launcher') DC.launcher.showLauncher();
      else if (prevView === 'project') DC.launcher.showProject();
      else {
        S.view = 'editor';
        document.body.classList.add('view-editor');
        try { DC.app.refreshAll(); } catch (e) { /* ignore */ }
        if (wasSim) {
          try { DC.sim.enter(); } catch (e) { /* ignore */ }
        } else if (wasPreview) {
          S.preview = true;
          document.body.classList.add('preview');
          try { if (DC.anim && DC.anim.startAll) DC.anim.startAll(); } catch (e) { /* ignore */ }
        }
      }
    } catch (e) { /* 恢复失败也不许留下 view-settings 类：保证设置页一定消失 */
      document.body.classList.remove('view-settings', 'view-launcher', 'view-project');
      document.body.classList.add('view-editor');
      S.view = 'editor';
    }
  }

  /* 外部切换视图（launcher.setView / 打开工程 / 拖入文件等）时调用：
     只清状态不恢复视图，让外部目标视图顺利显示，避免两个视图类并存 */
  function abort() {
    if (!opened) return;
    opened = false;
    prevPreview = false;
    prevSim = false;
    document.body.classList.remove('view-settings');
  }

  const isOpen = () => opened;

  /* ---------------- 顶栏主题快速面板 ---------------- */
  function toggleThemePop(anchor) {
    const old = document.getElementById('theme-pop');
    if (old) { old.remove(); return; }
    const pop = el('div', 'theme-pop');
    pop.id = 'theme-pop';
    const head = el('div', 'tp-head');
    head.appendChild(el('b', null, '主题'));
    head.appendChild(btn('设置…', 'xs ghost', () => { closePop(); open(); }));
    pop.appendChild(head);
    const gal = el('div', 'tp-grid');
    const repaint = () => {
      pop.querySelectorAll('.tp-card').forEach((c) => {
        const t = P.THEMES.find((x) => x.k === c.dataset.theme);
        if (!t) return;
        const sw = (P.resolvedMode() === 'light' && t.swLight) ? t.swLight : t.sw;
        c.querySelectorAll('.tp-sw i').forEach((d, i) => { d.style.background = sw[i]; });
        c.classList.toggle('on', P.get('theme') === t.k);
      });
    };
    P.THEMES.forEach((t) => {
      const c = el('button', 'tp-card');
      c.dataset.theme = t.k;
      c.classList.toggle('on', P.get('theme') === t.k);
      const sw = el('span', 'tp-sw');
      const colors = (P.resolvedMode() === 'light' && t.swLight) ? t.swLight : t.sw;
      colors.forEach((hex) => { const i = el('i'); i.style.background = hex; sw.appendChild(i); });
      c.appendChild(sw);
      c.appendChild(el('b', null, t.n));
      c.onclick = () => {
        P.set('theme', t.k);
        repaint();
      };
      gal.appendChild(c);
    });
    pop.appendChild(gal);
    const modes = el('div', 'seg tp-modes');
    [{ v: 'dark', n: '深色' }, { v: 'light', n: '浅色' }, { v: 'auto', n: '跟随系统' }].forEach((m) => {
      const b = el('button', null, m.n);
      b.classList.toggle('on', P.get('mode') === m.v);
      b.onclick = () => {
        P.set('mode', m.v);
        Array.prototype.forEach.call(modes.children, (x) => x.classList.toggle('on', x === b));
        repaint();
      };
      modes.appendChild(b);
    });
    pop.appendChild(modes);
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.top = Math.max(8, r.bottom + 8) + 'px';
    pop.style.right = Math.max(8, window.innerWidth - r.right) + 'px';

    const closePop = () => {
      pop.remove();
      document.removeEventListener('pointerdown', onDoc, true);
      document.removeEventListener('keydown', onKey, true);
    };
    const onDoc = (e) => {
      if (!pop.isConnected) { closePop(); return; }   // 孤儿监听自清理（同步开→关的残留）
      if (!pop.contains(e.target) && e.target !== anchor) closePop();
    };
    const onKey = (e) => {
      if (!pop.isConnected) { closePop(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); }
    };
    setTimeout(() => {
      if (!pop.isConnected) return;   // 装监听前 pop 已被同步关闭：不装，避免孤儿监听吞事件
      document.addEventListener('pointerdown', onDoc, true);
      document.addEventListener('keydown', onKey, true);
    }, 0);
  }

  P.onChange(() => {
    if (!opened) return;
    refreshActive();
  });

  DC.settings = { open, close, abort, isOpen, render, toggleThemePop };
})();
