/* ===========================================================
   guides.js — 画布参考线（可拖动 / 吸附 / 随文档保存）
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, R = DC.render;

  let layer = null;
  const els = new Map();
  let seq = 1;

  function list() {
    const d = store.doc();
    if (!d) return [];
    if (!Array.isArray(d.guides)) d.guides = [];
    return d.guides;
  }

  function ensureLayer() {
    if (!layer) layer = document.getElementById('stage-refs');
  }

  function add(v, at) {
    const d = store.doc();
    if (!d) return null;
    if (!Array.isArray(d.guides)) d.guides = [];
    const g = {
      id: 'g' + (seq++) + Date.now().toString(36).slice(-3),
      v: !!v,
      at: Math.round(at === undefined ? (v ? d.canvas.w / 2 : d.canvas.h / 2) : at)
    };
    store.pushHistory(v ? '添加竖参考线' : '添加横参考线');
    d.guides.push(g);
    render();
    DC.autosave();
    return g;
  }

  function remove(id) {
    const d = store.doc();
    if (!d || !Array.isArray(d.guides)) return;
    store.pushHistory('删除参考线');
    d.guides = d.guides.filter((g) => g.id !== id);
    render();
    DC.autosave();
  }

  async function clear() {
    const d = store.doc();
    if (!d || !d.guides || !d.guides.length) { DC.toast('当前界面没有参考线', 'err'); return; }
    if (!(await DC.confirm('清除全部 ' + d.guides.length + ' 条参考线？', { danger: true, okText: '清除' }))) return;
    store.pushHistory('清除参考线');
    d.guides = [];
    render();
    DC.autosave();
  }

  function label(g, el) {
    let tag = el.querySelector('.ref-tag');
    if (!tag) {
      tag = document.createElement('div');
      tag.className = 'ref-tag';
      el.appendChild(tag);
    }
    tag.textContent = g.at;
    return tag;
  }

  function bind(g, el) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      const stage = document.getElementById('stage');
      const rect = stage.getBoundingClientRect();
      const zoom = S.zoom || 1;
      store.pushHistory('移动参考线');
      let moved = false;

      const move = (ev) => {
        moved = true;
        const v = g.v
          ? (ev.clientX - rect.left) / zoom
          : (ev.clientY - rect.top) / zoom;
        g.at = Math.round(v);
        el.style[g.v ? 'left' : 'top'] = g.at + 'px';
        label(g, el);
      };
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        if (!moved) return;
        const d = store.doc();
        const max = g.v ? d.canvas.w : d.canvas.h;
        if (g.at < -6 || g.at > max + 6) {
          remove(g.id);
          DC.toast('参考线已移出画布并删除', 'ok');
        } else {
          DC.autosave();
        }
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });

    el.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      e.preventDefault();
      remove(g.id);
    });

    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      DC.ctxmenu.show(e.clientX, e.clientY, [
        { label: '输入位置…', act: async () => {
          const n = await DC.inputDialog({ title: '参考线位置', label: (g.v ? 'X' : 'Y') + ' 坐标（像素）', value: String(g.at) });
          const num = parseFloat(n);
          if (!Number.isFinite(num)) return;
          store.pushHistory('移动参考线');
          g.at = Math.round(num);
          render();
          DC.autosave();
        } },
        { label: '在此处加一条' + (g.v ? '竖' : '横') + '线', act: () => add(g.v, g.at + 18) },
        { label: '删除这条参考线', danger: true, act: () => remove(g.id) }
      ]);
    });
  }

  /* C10 从标尺拖出参考线：按住顶部/左侧标尺往画布拖，落点生成参考线 */
  function bindRulers() {
    const pairs = [
      // 顶部标尺（x 轴刻度）拖出竖参考线；左侧标尺（y 轴）拖出横参考线
      [document.querySelector('.stage-ruler-x'), true],
      [document.querySelector('.stage-ruler-y'), false]
    ];
    pairs.forEach(([elm, vert]) => {
      if (!elm) return;
      elm.addEventListener('pointerdown', (e0) => {
        if (e0.button !== 0) return;
        e0.preventDefault();
        e0.stopPropagation();
        const stage = document.getElementById('stage');
        const layer = document.getElementById('stage-refs');
        if (!stage || !layer) return;
        const rect = stage.getBoundingClientRect();
        const zoom = S.zoom || 1;
        const atOf = (ev) => Math.round(((vert ? ev.clientY : ev.clientX) - (vert ? rect.top : rect.left)) / zoom);
        const ghost = document.createElement('div');
        ghost.className = 'ref-line ' + (vert ? 'v' : 'h');
        layer.appendChild(ghost);
        const setGhost = (ev) => { ghost.style[vert ? 'left' : 'top'] = atOf(ev) + 'px'; };
        setGhost(e0);
        const move = (ev) => setGhost(ev);
        const up = (ev) => {
          document.removeEventListener('pointermove', move);
          document.removeEventListener('pointerup', up);
          ghost.remove();
          const d = store.doc();
          if (!d) return;
          const at = atOf(ev);
          const max = vert ? d.canvas.w : d.canvas.h;
          if (at < -6 || at > max + 6) return;
          add(vert, at);
          DC.toast('已添加' + (vert ? '竖' : '横') + '参考线 @' + at, 'ok');
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
      });
    });
  }

  function render() {
    ensureLayer();
    if (!layer) return;
    const d = store.doc();
    if (!d) { layer.innerHTML = ''; return; }
    const gs = list();
    const seen = new Set();

    gs.forEach((g) => {
      seen.add(g.id);
      let el = els.get(g.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'ref-line ' + (g.v ? 'v' : 'h');
        el.dataset.id = g.id;
        layer.appendChild(el);
        els.set(g.id, el);
        bind(g, el);
      }
      el.style[g.v ? 'left' : 'top'] = g.at + 'px';
      el.style[g.v ? 'top' : 'left'] = '';
      label(g, el);
    });

    els.forEach((el, id) => {
      if (!seen.has(id)) { el.remove(); els.delete(id); }
    });
  }

  function clearCache() {
    els.clear();
    if (layer) layer.innerHTML = '';
  }

  /* 吸附：返回调整后的值 + 命中的参考线 */
  function snap(v, isVertical, threshold) {
    const gs = list().filter((g) => g.v === isVertical);
    if (!gs.length) return null;
    const thr = threshold === undefined ? 4 : threshold;
    let best = null;
    gs.forEach((g) => {
      const d = g.at - v;
      if (Math.abs(d) <= thr && (!best || Math.abs(d) < Math.abs(best.delta))) {
        best = { delta: d, at: g.at, id: g.id };
      }
    });
    return best;
  }

  function init() {
    ensureLayer();
    bindRulers();
    DC.store.listen((evt) => {
      if (evt === 'doc' || evt === 'all') render();
    });
  }

  DC.guides = { init, render, add, remove, clear, list, snap, clearCache, els };
})();
