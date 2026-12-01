/* ===========================================================
   tooltip.js — 全局悬停提示（接管 title，支持 HTML 与多行）
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  let el = null;
  let timer = null;
  let cur = null;
  let delay = 320;

  function ensure() {
    if (el) return el;
    el = document.createElement('div');
    el.className = 'ui-tip';
    document.body.appendChild(el);
    return el;
  }

  function hide() {
    clearTimeout(timer);
    cur = null;
    if (el) el.classList.remove('on');
  }

  function place(x, y) {
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    let px = x + 16, py = y + 20;
    if (px + w > window.innerWidth - 10) px = x - w - 14;
    if (py + h > window.innerHeight - 10) py = y - h - 12;
    el.style.left = Math.max(6, px) + 'px';
    el.style.top = Math.max(6, py) + 'px';
  }

  function show(text, x, y) {
    ensure();
    if (!text) return;
    /* 提示内容可能拼入组件名 / 槽位名 / 表达式（来自导入 YML，不可信）：
       先全量转义，再只放行 <b> <br> <em> <code> 四种格式标记 */
    el.innerHTML = String(text)
      .replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]))
      .replace(/&lt;(\/?)(b|br|em|code)\s*\/?&gt;/g, (m, sl, tag) => '<' + sl + tag + '>')
      .replace(/\n/g, '<br>');
    el.classList.add('on');
    place(x, y);
  }

  function tipOf(node) {
    if (!node) return '';
    if (node.dataset && node.dataset.tip) return node.dataset.tip;
    if (node.hasAttribute && node.hasAttribute('title')) {
      const t = node.getAttribute('title');
      node.dataset.tip = t;
      node.removeAttribute('title');
      return t;
    }
    return '';
  }

  function init() {
    document.addEventListener('mouseover', (e) => {
      const node = e.target.closest ? e.target.closest('[data-tip],[title]') : null;
      if (!node) { hide(); return; }
      const text = tipOf(node);
      if (!text) { hide(); return; }
      if (cur === node) return;
      cur = node;
      clearTimeout(timer);
      const x = e.clientX, y = e.clientY;
      timer = setTimeout(() => {
        if (cur === node) show(tipOf(node), x, y);
      }, delay);
    }, true);

    document.addEventListener('mousemove', (e) => {
      if (!cur || !el || !el.classList.contains('on')) return;
      place(e.clientX, e.clientY);
    }, true);

    document.addEventListener('mousedown', hide, true);
    document.addEventListener('mouseleave', hide, true);
    document.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
  }

  DC.tip = { init, hide, show };
})();
