/* ===========================================================
   tour.js — v1.0.0 首次上手 3 步引导
   只在用户首次进入编辑器且存在组件时出现一次；Esc / 跳过均记为完成
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  const DONE_KEY = 'dcstudio.tourDone';
  const STEPS = [
    {
      target: '.left [data-body="comps"]',
      fallback: '#comp-grid',
      title: '1 / 3 · 从组件库添加',
      desc: '点击组件卡片直接放到画布中央，或拖到画布指定位置。进阶组件收在下方「更多组件」里。'
    },
    {
      target: '#pane-props',
      title: '2 / 3 · 在属性面板精修',
      desc: '布局、外观、交互、动画、高级五个分类集中在这里；字段左侧按住拖动可微调数值，写表达式会自动识别。'
    },
    {
      target: '#btn-run-quick',
      title: '3 / 3 · 去真实环境验证',
      desc: '点「测试运行」或按 F5：按五步流程部署项目、启动服务端和客户端，检查完再回来继续改。'
    }
  ];
  let active = false;
  let idx = 0;
  let overlay = null;

  function $(sel) { return document.querySelector(sel); }
  function done() {
    try { localStorage.setItem(DONE_KEY, '1'); } catch (e) { /* ignore */ }
  }
  function stop() {
    active = false;
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    document.removeEventListener('keydown', onKey, true);
  }
  function onKey(e) {
    if (!active) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); stop(); }
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); next(); }
  }
  function targetOf(step) {
    let t = step.target ? $(step.target) : null;
    if (!t && step.fallback) t = $(step.fallback);
    return t;
  }
  function paint() {
    if (!active) return;
    let step = STEPS[idx];
    let target = targetOf(step);
    // 目标不存在（面板被折叠 / 窄屏隐藏）时跳到下一步；全部没有则结束
    let guard = 0;
    while ((!target || !target.getClientRects().length) && guard++ < STEPS.length) {
      idx++;
      if (idx >= STEPS.length) { done(); stop(); return; }
      step = STEPS[idx];
      target = targetOf(step);
    }
    if (!target) { done(); stop(); return; }
    if (overlay) overlay.remove();
    overlay = document.createElement('div');
    overlay.className = 'tour-overlay';
    const r = target.getBoundingClientRect();
    const pad = 6;
    const spot = document.createElement('div');
    spot.className = 'tour-spot';
    spot.style.left = Math.max(0, r.left - pad) + 'px';
    spot.style.top = Math.max(0, r.top - pad) + 'px';
    spot.style.width = Math.min(window.innerWidth, r.width + pad * 2) + 'px';
    spot.style.height = Math.min(window.innerHeight, r.height + pad * 2) + 'px';
    overlay.appendChild(spot);

    const card = document.createElement('div');
    card.className = 'tour-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', step.title);
    const h = document.createElement('b');
    h.textContent = step.title;
    const p = document.createElement('p');
    p.textContent = step.desc;
    const foot = document.createElement('div');
    foot.className = 'tour-foot';
    const dots = document.createElement('span');
    dots.className = 'tour-dots';
    dots.textContent = STEPS.map((_, i) => (i === idx ? '●' : '○')).join(' ');
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'btn xs ghost';
    skip.textContent = '跳过';
    skip.onclick = () => { done(); stop(); };
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'btn xs primary';
    go.textContent = idx === STEPS.length - 1 ? '开始使用' : '下一步';
    go.onclick = () => next();
    foot.appendChild(dots); foot.appendChild(skip); foot.appendChild(go);
    card.appendChild(h); card.appendChild(p); card.appendChild(foot);
    // 卡片尽量贴近高亮区域：优先放右侧，空间不足放下方/上方
    const cw = 300;
    let left = r.right + pad + 14;
    let top = Math.max(12, Math.min(window.innerHeight - 170, r.top));
    if (left + cw > window.innerWidth - 12) {
      left = Math.max(12, Math.min(window.innerWidth - cw - 12, r.left + r.width / 2 - cw / 2));
      top = r.bottom + pad + 12;
      if (top + 150 > window.innerHeight) top = Math.max(12, r.top - 160);
    }
    card.style.left = Math.round(left) + 'px';
    card.style.top = Math.round(top) + 'px';
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    if (!overlay.__keyBound) {
      overlay.__keyBound = true;
      document.addEventListener('keydown', onKey, true);
    }
    setTimeout(() => { try { go.focus(); } catch (e) { /* ignore */ } }, 0);
  }
  function next() {
    if (!active) return;
    idx++;
    if (idx >= STEPS.length) { done(); stop(); return; }
    paint();
  }
  function start() {
    if (active) return;
    if (!document.body.classList.contains('view-editor')) return;
    active = true;
    idx = 0;
    paint();
  }
  function maybeStart() {
    if (window.__DC_NO_ONBOARD) return;
    let finished = false;
    try { finished = localStorage.getItem(DONE_KEY) === '1'; } catch (e) { /* ignore */ }
    if (finished) return;
    if (!document.body.classList.contains('view-editor')) return;
    const d = DC.store && DC.store.doc ? DC.store.doc() : null;
    if (!d || !d.comps || !d.comps.length) return; // 空界面不打扰，等有内容再引导
    start();
  }

  DC.tour = { start, stop, next, maybeStart, isActive: () => active };
})();
