/* ===========================================================
   prefs.js — 全局外观与行为偏好（不写入项目，不影响导出内容）
   主题模型：4 个主题包 × 深色/浅色，mode=auto 时跟随系统
   存储：localStorage / dcstudio.prefs；旧 dcstudio.theme 自动迁移
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  const KEY = 'dcstudio.prefs';

  const THEMES = [
    { k: 'forge', n: '赤龙锻炉', d: '暗色精修 · 橙色主调', sw: ['#ff7a45', '#ff9a6b', '#12151b'], swLight: ['#e2662c', '#f0a279', '#ffffff'] },
    { k: 'frost', n: '青霜工作台', d: '冷蓝专业 · 高密度', sw: ['#38bdf8', '#22d3ee', '#111823'], swLight: ['#0284c7', '#7dd3fc', '#ffffff'] },
    { k: 'dragon', n: '龙鳞黑金', d: '黑金匠造 · 强辨识', sw: ['#d9a441', '#f0c674', '#121214'], swLight: ['#9a6a12', '#c9a45a', '#fffdf7'] },
    { k: 'sunmoon', n: '日月', d: '日蚀 / 晨曦 双生', sw: ['#7c8cff', '#4c6ef5', '#151922'], swLight: ['#4c6ef5', '#93a4ff', '#fffdf9'] },
    { k: 'mint', n: '薄荷工坊', d: '清爽绿松 · 长时间编辑', sw: ['#2dd4a7', '#5eead4', '#0f1a18'], swLight: ['#0f9f7a', '#6ee7c7', '#ffffff'] },
    { k: 'sakura', n: '樱花夜', d: '粉紫柔光 · 展示友好', sw: ['#f472b6', '#f9a8d4', '#1a1216'], swLight: ['#db2777', '#f9a8d4', '#fff7fa'] },
    { k: 'graphite', n: '石墨', d: '中性灰蓝 · 长时间对稿', sw: ['#9db4d0', '#5d6f85', '#12151a'], swLight: ['#3f5a7c', '#8aa2bf', '#ffffff'] },
    { k: 'aurora', n: '极光', d: '青紫强调 · 演示友好', sw: ['#a78bfa', '#6d5bd0', '#111422'], swLight: ['#6d28d9', '#a78bfa', '#ffffff'] }
  ];

  const DEFAULTS = {
    theme: 'forge',
    mode: 'dark',
    accent: '',
    font: 'standard',
    density: 'standard',
    radius: 'small',
    motion: true,
    bg: 'plain',
    grid: true,
    gridSize: 18,
    checker: true,
    rulers: false,
    scaleAnchor: 'topleft',
    sel: 'accent',
    wheel: 'zoom',
    snap: true,
    autoExpandLayers: true,
    exprHighlight: true,
    animDuration: 600,
    animEase: 'linear',
    autosave: 600,
    snapshotMax: 20,
    importMode: 'ask',
    exportAssets: true,
    defaultCanvasW: 480,
    defaultCanvasH: 270,
    defaultMatch: 'GuiInventory',
    activeWorkspace: 'design',
    keymap: {},
    previewVarsByDoc: {}
  };

  const ENUMS = {
    theme: THEMES.map((t) => t.k),
    mode: ['dark', 'light', 'auto'],
    font: ['small', 'standard', 'large'],
    density: ['compact', 'standard', 'comfortable'],
    radius: ['sharp', 'small', 'large'],
    bg: ['plain', 'grid', 'texture'],
    sel: ['accent', 'high'],
    wheel: ['zoom', 'scroll'],
    scaleAnchor: ['center', 'topleft'],
    animEase: ['linear', 'easeOut', 'easeIn', 'easeInOut', 'smooth', 'step'],
    importMode: ['ask', 'overwrite', 'copy'],
    activeWorkspace: ['design', 'assets', 'logic', 'run', 'release']
  };
  const RANGES = {
    gridSize: [4, 64],
    animDuration: [50, 60000],
    autosave: [0, 120000],
    snapshotMax: [1, 100],
    defaultCanvasW: [64, 4096],
    defaultCanvasH: [64, 4096]
  };
  const BOOLS = ['motion', 'grid', 'checker', 'rulers', 'snap', 'autoExpandLayers', 'exprHighlight', 'exportAssets'];

  const listeners = [];
  const onChange = (fn) => { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); };
  const emit = (k) => listeners.forEach((f) => { try { f(k); } catch (e) { /* ignore */ } });

  function hexRgb(hex) {
    const s = String(hex || '').replace('#', '');
    if (s.length === 3) {
      const r = parseInt(s[0] + s[0], 16), g = parseInt(s[1] + s[1], 16), b = parseInt(s[2] + s[2], 16);
      return [r, g, b].every((n) => isFinite(n)) ? [r, g, b] : null;
    }
    if (s.length !== 6) return null;
    const n = parseInt(s, 16);
    if (!isFinite(n)) return null;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /* 导入/读取都走这里：枚举白名单、数值范围、布尔归一 */
  function sanitize(raw) {
    const out = {};
    Object.keys(DEFAULTS).forEach((k) => {
      let v = (raw && raw[k] !== undefined && raw[k] !== null) ? raw[k] : DEFAULTS[k];
      if (ENUMS[k]) {
        v = String(v);
        if (ENUMS[k].indexOf(v) < 0) v = DEFAULTS[k];
      } else if (RANGES[k]) {
        v = Number(v);
        if (!isFinite(v)) v = DEFAULTS[k];
        v = Math.max(RANGES[k][0], Math.min(RANGES[k][1], Math.round(v)));
      } else if (BOOLS.indexOf(k) >= 0) {
        v = v === 'false' ? false : !!v;
      } else if (k === 'accent') {
        v = String(v || '');
        if (v && !hexRgb(v)) v = '';
      } else if (k === 'defaultMatch') {
        v = String(v || '');
        if (!v) v = DEFAULTS[k];
      } else if (k === 'keymap') {
        // 快捷键映射：{ 动作id: 'Ctrl+Shift+K' }，只收字符串值
        if (!v || typeof v !== 'object' || Array.isArray(v)) v = {};
        const clean = {};
        Object.keys(v).forEach((kk) => { if (typeof v[kk] === 'string' && v[kk].trim()) clean[kk] = v[kk].trim(); });
        v = clean;
      } else if (k === 'previewVarsByDoc') {
        // 预览变量（按界面 id 保存，仅编辑器预览用，不写入项目 YML）
        if (!v || typeof v !== 'object' || Array.isArray(v)) v = {};
        const clean = {};
        Object.keys(v).forEach((docId) => {
          const rec = v[docId];
          if (!rec || typeof rec !== 'object') return;
          const vars = {}, player = {};
          if (rec.vars && typeof rec.vars === 'object') Object.keys(rec.vars).forEach((kk) => {
            const vv = rec.vars[kk];
            if (vv !== undefined && vv !== null && (typeof vv === 'string' || typeof vv === 'number' || typeof vv === 'boolean')) vars[kk] = vv;
          });
          if (rec.player && typeof rec.player === 'object') Object.keys(rec.player).forEach((kk) => {
            const vv = rec.player[kk];
            if (vv !== undefined && vv !== null && (typeof vv === 'string' || typeof vv === 'number' || typeof vv === 'boolean')) player[kk] = vv;
          });
          clean[docId] = { vars: vars, player: player };
        });
        v = clean;
      } else if (typeof DEFAULTS[k] === 'string') {
        v = String(v);
      }
      out[k] = v;
    });
    return out;
  }

  function systemLight() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches); } catch (e) { return false; }
  }
  const resolvedMode = () => (prefs.mode === 'auto' ? (systemLight() ? 'light' : 'dark') : prefs.mode);

  function read() {
    let raw = null;
    let had = false;
    try {
      raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      had = !!raw && typeof raw === 'object' && !Array.isArray(raw);
    } catch (e) { raw = null; }
    if (!had) {
      raw = {};
      // 旧版只有 dcstudio.theme / dcstudio.wheel，迁移成默认主题包 + 对应模式
      let oldTheme = 'dark';
      try { oldTheme = localStorage.getItem('dcstudio.theme') || 'dark'; } catch (e) { /* ignore */ }
      if (['dark', 'light', 'auto'].indexOf(oldTheme) >= 0) raw.mode = oldTheme;
      let oldWheel = '';
      try { oldWheel = localStorage.getItem('dcstudio.wheel') || ''; } catch (e) { /* ignore */ }
      if (['zoom', 'scroll'].indexOf(oldWheel) >= 0) raw.wheel = oldWheel;
    }
    // 龙核客户端 label 按左上角缩放：旧版默认存的 center 一次性迁到 topleft，否则预览与游戏错位
    let anchorMigrated = false;
    try { anchorMigrated = localStorage.getItem('dcstudio.scaleAnchorMigrated') === '1'; } catch (e) { /* ignore */ }
    if (!anchorMigrated) {
      if (raw && raw.scaleAnchor === 'center') raw.scaleAnchor = 'topleft';
      try { localStorage.setItem('dcstudio.scaleAnchorMigrated', '1'); } catch (e) { /* ignore */ }
    }
    const out = sanitize(raw);
    if (!had) { try { localStorage.setItem(KEY, JSON.stringify(out)); } catch (e) { /* ignore */ } }
    // 迁移完成后清掉旧键，避免以后误读
    try {
      localStorage.removeItem('dcstudio.theme');
      localStorage.removeItem('dcstudio.wheel');
    } catch (e) { /* ignore */ }
    return out;
  }

  let prefs = read();
  let saveFailed = false;

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
      saveFailed = false;
    } catch (e) {
      if (saveFailed) return;
      saveFailed = true;
      if (DC.diag && DC.diag.push) DC.diag.push('storage', '设置保存失败：' + ((e && e.message) || e));
      if (DC.toast) DC.toast('设置无法写入本地存储，重启后会恢复默认', 'err');
    }
  }

  /* 强调色上的文字颜色：浅主色用深字，深主色用白字 */
  function onAccentOf(hex) {
    const rgb = hexRgb(hex);
    if (!rgb) return '';
    const lin = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    const L = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    return L > 0.18 ? '#201008' : '#ffffff';
  }

  function updateThemeBtn() {
    const th = document.getElementById('btn-theme');
    if (!th) return;
    const t = THEMES.find((x) => x.k === prefs.theme) || THEMES[0];
    const rm = resolvedMode();
    const iconName = prefs.mode === 'auto' ? 'theme' : (rm === 'light' ? 'moon' : 'theme');
    if (window.DCIcons) th.innerHTML = window.DCIcons.svg(iconName);
    th.classList.toggle('is-light', rm === 'light');
    th.setAttribute('aria-label', '主题：' + t.n + ' · ' + (rm === 'light' ? '浅色' : '深色'));
    th.dataset.tip = '主题：<b>' + t.n + ' · ' + (rm === 'light' ? '浅色' : '深色') + '</b>'
      + (prefs.mode === 'auto' ? '（跟随系统）' : '')
      + '<br>点一下快速切换主题包与明暗<br><em>只影响界面外观，不影响导出的内容</em>';
  }

  function apply() {
    const root = document.documentElement;
    const b = document.body;
    const rm = resolvedMode();
    if (root) {
      root.dataset.theme = prefs.theme;
      root.dataset.mode = rm;
      root.classList.toggle('theme-light', rm === 'light');
    }
    if (b) {
      b.dataset.theme = prefs.theme;
      b.dataset.mode = rm;
      b.dataset.font = prefs.font;
      b.dataset.density = prefs.density;
      b.dataset.radius = prefs.radius;
      b.dataset.motion = prefs.motion ? 'on' : 'off';
      b.dataset.bg = prefs.bg;
      b.dataset.sel = prefs.sel;
      b.dataset.checker = prefs.checker ? 'on' : 'off';
      b.dataset.rulers = prefs.rulers ? 'on' : 'off';
      b.dataset.expr = prefs.exprHighlight ? 'on' : 'off';
      b.classList.toggle('theme-light', rm === 'light');
    }
    const grid = Math.max(4, Number(prefs.gridSize) || 18) + 'px';
    [root, b].forEach((el) => {
      if (!el) return;
      el.style.setProperty('--stage-grid-size', grid);
      const rgb = hexRgb(prefs.accent);
      if (rgb) {
        el.style.setProperty('--accent', prefs.accent);
        el.style.setProperty('--accent-rgb', rgb.join(','));
        const on = onAccentOf(prefs.accent);
        if (on) el.style.setProperty('--on-accent', on);
      } else {
        el.style.removeProperty('--accent');
        el.style.removeProperty('--accent-rgb');
        el.style.removeProperty('--on-accent');
      }
    });
    DC.themeMode = prefs.mode;
    updateThemeBtn();
    emit('apply');
  }

  function set(k, v) {
    if (!(k in DEFAULTS)) return;
    const next = sanitize(Object.assign({}, prefs, { [k]: v }));
    if (next[k] === prefs[k]) return;
    prefs = next;
    save();
    apply();
    emit(k);
  }

  function patch(obj) {
    const next = sanitize(Object.assign({}, prefs, obj || {}));
    let changed = false;
    Object.keys(DEFAULTS).forEach((k) => { if (next[k] !== prefs[k]) changed = true; });
    if (!changed) return;
    prefs = next;
    save();
    apply();
    emit('patch');
  }

  function reset(keys) {
    if (Array.isArray(keys) && keys.length) {
      const next = Object.assign({}, prefs);
      keys.forEach((k) => { if (k in DEFAULTS) next[k] = DEFAULTS[k]; });
      prefs = sanitize(next);
    } else {
      prefs = Object.assign({}, DEFAULTS);
    }
    save();
    apply();
    emit('reset');
  }

  function toJSON() {
    return JSON.stringify(Object.assign({ v: 1 }, prefs), null, 2);
  }

  function fromJSON(text) {
    let raw;
    try { raw = JSON.parse(String(text || '')); } catch (e) { throw new Error('不是有效的 JSON'); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('设置内容为空');
    prefs = sanitize(raw);
    save();
    apply();
    emit('import');
    return true;
  }

  // 跟随系统：只在 auto 模式下响应
  try {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onSys = () => { if (prefs.mode === 'auto') apply(); };
    if (mq.addEventListener) mq.addEventListener('change', onSys);
    else if (mq.addListener) mq.addListener(onSys);
  } catch (e) { /* ignore */ }

  const api = {
    KEY, DEFAULTS, THEMES,
    get: (k) => prefs[k],
    all: () => Object.assign({}, prefs),
    set, patch, reset, apply, save, onChange,
    resolvedMode, toJSON, fromJSON, hexRgb, sanitize, onAccentOf
  };
  DC.prefs = api;

  // 脚本在 body 末尾执行：先落地偏好，避免首屏闪一下默认主题
  apply();
})();
