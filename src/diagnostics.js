/* ===========================================================
   diagnostics.js — 错误收集、运行环境、异常退出检测
   必须最先加载：要在其它模块抛错之前挂上监听
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});

  DC.VERSION = '1.2.0';

  /* v1.0.0 性能打点：启动分段与最近一次渲染耗时 */
  const PERF_T0 = (typeof window.__dcT0 === 'number') ? window.__dcT0 : ((window.performance && performance.now) ? performance.now() : 0);
  const marks = [];
  let renderMs = 0;
  function mark(name, extra) {
    try {
      const at = Math.round((performance.now() - PERF_T0) * 10) / 10;
      marks.push(Object.assign({ name, at }, extra || {}));
      if (marks.length > 24) marks.shift();
    } catch (e) { /* ignore */ }
  }
  function setRenderMs(ms) {
    const n = Number(ms);
    if (Number.isFinite(n) && n >= 0) renderMs = Math.round(n * 100) / 100;
  }

  const MAX = 40;
  const errors = [];
  const SESSION_KEY = 'dcstudio.session';
  const IGNORE = /ResizeObserver|Script error\.?$|The user aborted a request|AbortError/;

  let installed = false;
  let initialized = false;
  let beforeUnloadHandler = null;
  let lastCrash = null;

  function push(type, msg, stack) {
    const m = String(msg === undefined || msg === null ? '' : msg);
    // 用户主动取消的 AbortError 可忽略；存储事务 abort 属于关键失败，必须保留。
    if (!m || (IGNORE.test(m) && type !== 'storage')) return;
    errors.push({
      at: Date.now(),
      type,
      msg: m.slice(0, 400),
      stack: stack ? String(stack).split('\n').slice(0, 6).join('\n') : ''
    });
    if (errors.length > MAX) errors.shift();
    try { paintBadge(); } catch (e) { /* ignore */ }
  }

  function install() {
    if (installed) return;
    installed = true;

    window.addEventListener('error', (e) => {
      // 资源加载失败（img/script）也会走这里，e.error 为空时只记消息
      push('error', e.message || (e.target && e.target.src ? '资源加载失败 ' + e.target.src : ''), e.error && e.error.stack);
    });

    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason;
      push('promise', r && (r.message || r), r && r.stack);
    });

    // 方便其它模块主动上报
    window.__dcLogError = push;
  }

  /* ---------------- 异常退出检测 ---------------- */
  function handleBeforeUnload() {
    try { localStorage.removeItem(SESSION_KEY); }
    catch (e) { push('storage', '清理异常退出检测状态失败', e && e.stack); }
  }

  function beginSession() {
    try {
      const prev = localStorage.getItem(SESSION_KEY);
      if (prev) {
        const t = parseInt(prev, 10);
        lastCrash = Number.isFinite(t) ? t : 0;
      }
      localStorage.setItem(SESSION_KEY, String(Date.now()));
    } catch (e) {
      push('storage', '异常退出检测不可用（localStorage 不可用）', e && e.stack);
    }
    if (!beforeUnloadHandler) {
      beforeUnloadHandler = handleBeforeUnload;
      window.addEventListener('beforeunload', beforeUnloadHandler);
    }
  }

  function endSession() {
    try { localStorage.removeItem(SESSION_KEY); }
    catch (e) { push('storage', '结束会话时清理检测状态失败', e && e.stack); }
    if (beforeUnloadHandler) {
      window.removeEventListener('beforeunload', beforeUnloadHandler);
      beforeUnloadHandler = null;
    }
  }

  /* ---------------- 环境信息 ---------------- */
  function env() {
    let docs = 0, comps = 0;
    try {
      const list = DC.store ? DC.store.docList() : [];
      docs = list.length;
      comps = list.reduce((n, d) => n + ((d.comps || []).length), 0);
    } catch (e) { push('ui', '读取诊断环境中的界面统计失败', e && e.stack); }

    let store = {};
    try { store = DC.storageInfo ? DC.storageInfo() : {}; }
    catch (e) { push('storage', '读取诊断环境中的存储统计失败', e && e.stack); }

    const api = window.electronAPI || {};
    return {
      version: DC.VERSION,
      desktop: !!api.isDesktop,
      electron: (api.versions && api.versions.electron) || '—',
      chrome: (api.versions && api.versions.chrome) || '—',
      node: (api.versions && api.versions.node) || '—',
      userData: api.userData || '',
      ua: navigator.userAgent,
      platform: navigator.platform,
      docs,
      comps,
      storageKB: store.bytes ? Math.round(store.bytes / 1024) : 0,
      backups: store.backups || 0,
      theme: (function () {
        try {
          const p = JSON.parse(localStorage.getItem('dcstudio.prefs') || '{}');
          return (p.theme || 'forge') + '/' + (p.mode || 'dark');
        } catch (e) { push('runtime-config', '读取诊断环境中的主题配置失败', e && e.stack); return '?'; }
      })()
    };
  }

  function report() {
    const e = env();
    const L = [];
    L.push('===== DragonCore UI Studio 诊断信息 =====');
    L.push('版本      : ' + e.version);
    L.push('运行模式  : ' + (e.desktop ? '桌面版' : '浏览器'));
    L.push('Electron  : ' + e.electron + '  Chromium ' + e.chrome);
    L.push('平台      : ' + e.platform);
    L.push('界面 / 组件: ' + e.docs + ' 个界面，' + e.comps + ' 个组件');
    L.push('本地存档  : ' + e.storageKB + ' KB，备份 ' + e.backups + ' 份');
    L.push('主题      : ' + e.theme);
    if (e.userData) L.push('数据目录  : ' + e.userData);
    L.push('时间      : ' + new Date().toLocaleString());
    if (lastCrash) {
      L.push('上次退出  : 异常（' + new Date(lastCrash).toLocaleString() + '）');
    }
    const bootToReady = (function () { const m = marks.find((x) => x.name === 'boot:ready'); return m ? m.at : null; })();
    L.push('启动耗时  : ' + (bootToReady == null ? '未记录' : bootToReady + ' ms'));
    L.push('最近重绘  : ' + (renderMs ? renderMs + ' ms' : '未记录'));
    L.push('');
    L.push('----- 最近捕获的错误（' + errors.length + '）-----');
    if (!errors.length) {
      L.push('（没有捕获到错误）');
    } else {
      errors.slice().reverse().forEach((x, i) => {
        L.push('[' + (i + 1) + '] ' + new Date(x.at).toLocaleTimeString() + '  ' + x.type);
        L.push('    ' + x.msg);
        if (x.stack) L.push(x.stack.split('\n').map((l) => '    ' + l).join('\n'));
      });
    }
    return L.join('\n');
  }

  async function copyReport() {
    const txt = report();
    try {
      await navigator.clipboard.writeText(txt);
      if (DC.toast) DC.toast('诊断信息已复制，粘贴给对方即可', 'ok');
      return true;
    } catch (e) {
      push('clipboard', '复制诊断信息失败', e && e.stack);
      if (DC.toast) DC.toast('复制失败，请手动全选', 'err');
      return false;
    }
  }

  function clear() {
    errors.length = 0;
    try { paintBadge(); } catch (e) { /* ignore */ }
  }

  /* 顶栏的小红点：有错误时提醒一下（不打扰） */
  function paintBadge() {
    const b = document.getElementById('err-badge');
    if (!b) return;
    b.textContent = errors.length ? String(errors.length) : '';
    b.classList.toggle('on', errors.length > 0);
    b.dataset.tip = errors.length
      ? '捕获到 ' + errors.length + ' 条错误<br>按 F1 → 诊断 查看并复制'
      : '没有捕获到错误';
  }

  function init() {
    if (initialized) return;
    initialized = true;
    install();
    beginSession();
    paintBadge();
  }

  function perf() {
    let storage = {};
    try { storage = DC.storageInfo ? DC.storageInfo() : {}; } catch (e) { /* ignore */ }
    return {
      version: DC.VERSION,
      bootMs: (function () { const m = marks.find((x) => x.name === 'boot:ready'); return m ? m.at : null; })(),
      renderMs,
      marks: marks.slice(),
      storage: { bytes: storage.bytes || 0, backups: storage.backups || 0, pct: storage.pct || 0 },
      ui: (function () {
        try {
          return {
            theme: document.documentElement.dataset.theme || '',
            mode: document.documentElement.dataset.mode || '',
            font: document.body.dataset.font || '',
            density: document.body.dataset.density || '',
            width: window.innerWidth,
            height: window.innerHeight,
            dpr: window.devicePixelRatio || 1
          };
        } catch (e) { return {}; }
      })()
    };
  }

  function perfReport() {
    let docStats = [];
    try {
      if (DC.store && DC.store.docList) {
        docStats = DC.store.docList().map((d) => ({
          name: d && d.name,
          comps: (d && d.comps ? d.comps.length : 0),
          actions: (d && d.comps ? d.comps.reduce((n, c) => n + Object.keys((c && c.actions) || {}).length, 0) : 0)
        }));
      }
    } catch (e) { /* ignore */ }
    return Object.assign({ at: new Date().toISOString(), docs: docStats, errors: errors.slice() }, perf());
  }

  DC.diag = {
    init, push, env, report, copyReport, clear, paintBadge,
    mark, setRenderMs, perf, perfReport,
    errors: () => errors.slice(),
    lastCrash: () => lastCrash,
    endSession,
    hasCrash: () => !!lastCrash
  };
})();
