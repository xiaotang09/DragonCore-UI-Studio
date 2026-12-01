/* ===========================================================
   presets.js — 组件预设（把调好的按钮/格子存下来复用）
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  const KEY = 'dcstudio.presets';
  let list = [];
  const subs = [];
  const emit = () => subs.forEach((f) => f());

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) list = [];
    } catch (e) { list = []; }
    return list;
  }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* 容量满忽略 */ }
    emit();
  }

  function add(name, c) {
    if (!c) return null;
    const item = {
      id: 'p' + Date.now().toString(36),
      name: (name || c.name || '预设').trim(),
      type: c.type,
      p: JSON.parse(JSON.stringify(c.p || {})),
      actions: JSON.parse(JSON.stringify(c.actions || {}))
    };
    list.push(item);
    persist();
    return item;
  }

  function remove(id) {
    list = list.filter((x) => x.id !== id);
    persist();
  }

  function get(id) { return list.find((x) => x.id === id) || null; }
  function all() { return list; }
  function onChange(fn) { subs.push(fn); }

  /* 把预设实例化到画布 */
  function instantiate(item, x, y) {
    if (!item) return null;
    const p = JSON.parse(JSON.stringify(item.p || {}));
    if (x !== undefined) p.x = Math.round(x);
    if (y !== undefined) p.y = Math.round(y);
    const c = DC.store.addComp(item.type, p);
    if (item.actions && Object.keys(item.actions).length) {
      c.actions = JSON.parse(JSON.stringify(item.actions));
    }
    DC.app && DC.app.refreshAll();
    return c;
  }

  DC.presets = { load, add, remove, get, all, onChange, instantiate };
})();
