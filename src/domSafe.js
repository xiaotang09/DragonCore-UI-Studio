/* ===========================================================
   domSafe.js — 统一安全 DOM 辅助
   原则：用户/导入数据只走 textContent；需要 HTML 转义时使用 escapeHtml。
   本模块不提供 innerHTML / insertAdjacentHTML 之类的解析入口。
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function append(parent, tag, className, text) {
    const node = el(tag, className, text);
    parent.appendChild(node);
    return node;
  }

  function clear(node) {
    if (!node) return;
    if (typeof node.replaceChildren === 'function') node.replaceChildren();
    else node.textContent = '';
  }

  DC.domSafe = Object.freeze({ escapeHtml, el, append, clear });
})();
