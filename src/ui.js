/* ===========================================================
   ui.js — v1.0.0 通用界面原语：空状态 / 骨架屏 / 错误卡片 /
   toast 队列去重 / 相对时间 / 工具条浮层（视图、预览、缩放菜单）
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  const $ = (id) => document.getElementById(id);

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }

  function iconNode(name, cls) {
    if (window.DCIcons && window.DCIcons.icon) return window.DCIcons.icon(name, cls || '');
    return null;
  }

  /* ---------------- 空状态 / 骨架 / 错误卡 ---------------- */
  function emptyState(opt) {
    const o = opt || {};
    const box = el('div', 'ui-empty' + (o.compact ? ' compact' : ''));
    const mark = iconNode(o.icon || 'info', '18');
    if (mark) {
      const ic = el('span', 'ui-empty-ico');
      ic.appendChild(mark);
      box.appendChild(ic);
    }
    box.appendChild(el('b', 'ui-empty-title', o.title || '这里还没有内容'));
    if (o.desc) box.appendChild(el('span', 'ui-empty-desc', o.desc));
    if (o.actions && o.actions.length) {
      const row = el('div', 'ui-empty-actions');
      o.actions.forEach((a) => {
        if (!a) return;
        const b = el('button', 'btn sm' + (a.primary ? ' primary' : ''), a.label || '');
        b.type = 'button';
        if (a.onClick) b.onclick = a.onClick;
        row.appendChild(b);
      });
      box.appendChild(row);
    }
    return box;
  }

  function skeleton(rows) {
    const n = Math.max(1, Math.min(12, rows || 3));
    const box = el('div', 'ui-skeleton');
    box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < n; i++) {
      const r = el('div', 'ui-skel-row');
      r.style.width = (60 + ((i * 37) % 38)) + '%';
      box.appendChild(r);
    }
    return box;
  }

  function errorCard(opt) {
    const o = opt || {};
    const box = el('div', 'ui-err-card');
    box.setAttribute('role', 'alert');
    box.appendChild(el('b', null, o.title || '操作没有完成'));
    if (o.detail) box.appendChild(el('p', null, o.detail));
    const row = el('div', 'ui-err-actions');
    (o.actions || []).forEach((a) => {
      if (!a) return;
      const b = el('button', 'btn xs' + (a.primary ? ' primary' : ''), a.label || '');
      b.type = 'button';
      if (a.onClick) b.onclick = a.onClick;
      row.appendChild(b);
    });
    if (DC.help) {
      const d = el('button', 'btn xs ghost', '查看诊断');
      d.type = 'button';
      d.onclick = () => { try { DC.help.open('diag'); } catch (e) { /* ignore */ } };
      row.appendChild(d);
    }
    box.appendChild(row);
    return box;
  }

  /* ---------------- Toast：去重 + 排队上限 ---------------- */
  const recentToasts = new Map();
  function toast(msg, kind) {
    const root = $('toast-root');
    if (!root) return;
    const text = String(msg === undefined || msg === null ? '' : msg);
    const now = Date.now();
    const last = recentToasts.get(text);
    if (last && now - last < 1500) return;
    recentToasts.set(text, now);
    if (recentToasts.size > 40) {
      for (const [k, t] of recentToasts) { if (now - t > 8000) recentToasts.delete(k); }
    }
    const live = Array.from(root.querySelectorAll('.toast'));
    while (live.length >= 3) { const old = live.shift(); if (old && old.parentNode) old.remove(); }
    const t = el('div', 'toast ' + (kind || ''), text);
    t.setAttribute('role', kind === 'err' ? 'alert' : 'status');
    root.appendChild(t);
    const life = kind === 'err' ? 3200 : 2200;
    setTimeout(() => {
      t.style.transition = 'opacity var(--dur-fast) var(--ease),transform var(--dur-fast) var(--ease)';
      t.style.opacity = '0';
      t.style.transform = 'translateY(4px)';
      setTimeout(() => t.remove(), 180);
    }, life);
  }

  /* ---------------- 相对时间 ---------------- */
  function relativeTime(ts) {
    const t = Number(ts);
    if (!Number.isFinite(t) || t <= 0) return '';
    const now = Date.now();
    const diff = now - t;
    const d = new Date(t);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (diff >= -60000 && diff < 60000) return '刚刚';
    if (diff >= 60000 && diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const day0 = today.getTime();
    if (t >= day0 && t < day0 + 86400000) return '今天 ' + hh + ':' + mm;
    if (t >= day0 - 86400000 && t < day0) return '昨天 ' + hh + ':' + mm;
    const sameYear = d.getFullYear() === today.getFullYear();
    return (sameYear ? '' : d.getFullYear() + '年') + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hh + ':' + mm;
  }

  /* ---------------- 工具条浮层 ---------------- */
  const pops = [];
  function closePops(except) {
    pops.forEach((p) => {
      if (p === except) return;
      if (p.pop) p.pop.hidden = true;
      if (p.btn) p.btn.setAttribute('aria-expanded', 'false');
      p.btn && p.btn.classList.remove('on');
    });
  }
  function bindPop(btnId, popId) {
    const btn = $(btnId), pop = $(popId);
    if (!btn || !pop) return null;
    const p = { btn, pop };
    pops.push(p);
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const willOpen = pop.hidden;
      closePops(p);
      pop.hidden = !willOpen;
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      btn.classList.toggle('on', willOpen);
    });
    pop.addEventListener('click', (e) => e.stopPropagation());
  }

  /* 缩放快捷菜单（挂到状态栏右侧百分比按钮） */
  let zoomMenu = null;
  function closeZoomMenu() {
    if (zoomMenu) { zoomMenu.remove(); zoomMenu = null; }
    const b = $('st-zoom');
    if (b) b.setAttribute('aria-expanded', 'false');
  }
  function openZoomMenu() {
    const btn = $('st-zoom');
    if (!btn) return;
    if (zoomMenu) { closeZoomMenu(); return; }
    closePops(null);
    const menu = el('div', 'zoom-menu');
    menu.setAttribute('role', 'menu');
    [['50%', 0.5], ['75%', 0.75], ['100%', 1], ['125%', 1.25], ['150%', 1.5], ['200%', 2]].forEach(([label, v]) => {
      const item = el('button', 'zoom-menu-item', label);
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.onclick = () => {
        const S = DC.S;
        if (S && DC.render) {
          S.zoom = Math.max(0.1, Math.min(4, v));
          DC.render.applyZoom();
        }
        closeZoomMenu();
      };
      menu.appendChild(item);
    });
    const sep = el('div', 'zoom-menu-sep');
    menu.appendChild(sep);
    const fit = el('button', 'zoom-menu-item', '适应窗口（Ctrl+0）');
    fit.type = 'button';
    fit.setAttribute('role', 'menuitem');
    fit.onclick = () => {
      const f = $('btn-zoom-fit');
      closeZoomMenu();
      if (f) f.click();
    };
    menu.appendChild(fit);
    document.body.appendChild(menu);
    const r = btn.getBoundingClientRect();
    menu.style.position = 'fixed';
    menu.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
    menu.style.bottom = (window.innerHeight - r.top + 6) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    zoomMenu = menu;
    const first = menu.querySelector('button');
    if (first) setTimeout(() => { try { first.focus(); } catch (e) { /* ignore */ } }, 0);
  }

  function syncWheelLabel() {
    const lab = $('wheelmode-label');
    if (!lab) return;
    const mode = DC.S && DC.S.wheelMode === 'scroll' ? 'scroll' : 'zoom';
    lab.textContent = mode === 'zoom' ? '滚轮：缩放' : '滚轮：滚动';
  }

  let inited = false;
  function init() {
    if (inited) return;
    inited = true;
    bindPop('btn-view-pop', 'view-pop');
    bindPop('btn-preview-pop', 'preview-pop');
    const z = $('st-zoom');
    if (z) {
      z.addEventListener('click', (e) => { e.stopPropagation(); openZoomMenu(); });
      z.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openZoomMenu(); }
      });
    }
    document.addEventListener('mousedown', (e) => {
      if (zoomMenu && !zoomMenu.contains(e.target) && e.target !== $('st-zoom')) closeZoomMenu();
      const inside = pops.some((p) => p.pop.contains(e.target) || p.btn.contains(e.target));
      if (!inside) closePops(null);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (zoomMenu) { closeZoomMenu(); return; }
      const open = pops.find((p) => !p.pop.hidden);
      if (open) { closePops(null); if (open.btn && open.btn.focus) open.btn.focus(); }
    }, true);
    const wm = $('btn-wheelmode');
    if (wm) wm.addEventListener('click', () => setTimeout(syncWheelLabel, 0));
    syncWheelLabel();
  }

  /* ---------------- 对比度审计（WCAG 2.1） ---------------- */
  function parseColor(str) {
    const s = String(str || '').trim().toLowerCase();
    let m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    if (m) {
      let h = m[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    }
    m = s.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      return [p[0] || 0, p[1] || 0, p[2] || 0, p.length > 3 ? p[3] : 1];
    }
    // color-mix(in srgb, 颜色A 百分比, 颜色B [百分比])
    m = s.match(/^color-mix\(\s*in\s+srgb\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*(.+?)(?:\s+([\d.]+)%)?\s*\)$/);
    if (m) {
      const a = parseColor(m[1]), b = parseColor(m[3]);
      if (!a || !b) return null;
      const pa = Math.max(0, Math.min(1, parseFloat(m[2]) / 100));
      return [0, 1, 2].map((i) => Math.round(a[i] * pa + b[i] * (1 - pa)));
    }
    return null;
  }
  function relLum(c) {
    if (!c) return 0;
    const lin = c.slice(0, 3).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  }
  function ratio(fg, bg) {
    const a = relLum(fg), b = relLum(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }
  function cssVar(name) {
    try { return getComputedStyle(document.body || document.documentElement).getPropertyValue(name).trim(); }
    catch (e) { return ''; }
  }
  function mixHex(hex, base, pct) {
    const a = parseColor(hex), b = parseColor(base);
    if (!a || !b) return null;
    return [0, 1, 2].map((i) => Math.round(a[i] * pct + b[i] * (1 - pct)));
  }
  function auditContrast() {
    const v = (n) => cssVar(n);
    const panel = parseColor(v('--panel'));
    const panel2 = parseColor(v('--panel-2'));
    const canvas = parseColor(v('--stage-bg')) || panel;
    const accent = parseColor(v('--accent'));
    const pairs = [
      ['正文 / 面板', parseColor(v('--text')), panel, 4.5],
      ['次要文字 / 面板', parseColor(v('--text-dim')), panel, 4.5],
      ['弱化文字 / 面板', parseColor(v('--muted')), panel, 4.5],
      ['强调色文字 / 面板', parseColor(v('--accent-text')) || (accent ? mixHex(v('--accent'), (document.documentElement.dataset.mode === 'light' ? '#000000' : '#ffffff'), (document.documentElement.dataset.mode === 'light' ? 0.78 : 0.55)) : null), panel, 4.5],
      ['主按钮文字 / 主色', parseColor(v('--on-accent')), accent, 4.5],
      ['错误文字 / 面板', parseColor(v('--danger-text')) || parseColor('#ff9a9a'), panel, 4.5],
      ['警告色 / 面板', parseColor(v('--warn')) || parseColor('#f0b45a'), panel, 3.0],
      ['成功色 / 面板', parseColor(v('--green')) || parseColor('#3ecf8e'), panel, 3.0],
      ['表达式色 / 输入框', parseColor(v('--expr')), parseColor(v('--field-bg')) || panel2, 4.5],
      ['文字 / 画布底', parseColor(v('--text')), canvas, 4.5]
    ];
    return pairs.map(([name, fg, bg, need]) => {
      const r = fg && bg ? ratio(fg, bg) : 0;
      return { name, ratio: Math.round(r * 100) / 100, need, ok: r >= need };
    });
  }

  DC.ui = { emptyState, skeleton, errorCard, toast, relativeTime, init, bindPop, closePops, syncWheelLabel, auditContrast, parseColor, ratio };
})();
