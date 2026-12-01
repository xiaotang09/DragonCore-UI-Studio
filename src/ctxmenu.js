/* ===========================================================
   ctxmenu.js — 右键菜单
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  let el = null;

  function hide() {
    if (el) { el.remove(); el = null; }
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', hide);
  }
  function onDocDown(e) { if (el && !el.contains(e.target)) hide(); }
  function onKey(e) { if (e.key === 'Escape') hide(); }

  function show(x, y, items) {
    hide();
    el = document.createElement('div');
    el.className = 'ctxmenu';

    items.forEach((it) => {
      if (it.divider) {
        const d = document.createElement('div');
        d.className = 'ctxmenu-sep';
        el.appendChild(d);
        return;
      }
      const row = document.createElement('div');
      row.className = 'ctxmenu-item' + (it.disabled ? ' disabled' : '') + (it.danger ? ' danger' : '');
      const l = document.createElement('span');
      l.textContent = it.label;
      row.appendChild(l);
      if (it.hint) {
        const h = document.createElement('span');
        h.className = 'hint';
        h.textContent = it.hint;
        row.appendChild(h);
      }
      if (it.sub) {
        const arrow = document.createElement('span');
        arrow.className = 'hint';
        arrow.textContent = '▸';
        row.appendChild(arrow);
      }
      row.onclick = (e) => {
        e.stopPropagation();
        if (it.disabled) return;
        hide();
        if (it.act) it.act();
      };
      el.appendChild(row);
    });

    document.body.appendChild(el);
    const w = el.offsetWidth, h = el.offsetHeight;
    const px = Math.min(x, window.innerWidth - w - 8);
    const py = Math.min(y, window.innerHeight - h - 8);
    el.style.left = Math.max(4, px) + 'px';
    el.style.top = Math.max(4, py) + 'px';

    setTimeout(() => {
      document.addEventListener('mousedown', onDocDown, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('blur', hide);
    }, 0);
  }

  DC.ctxmenu = { show, hide };
})();
