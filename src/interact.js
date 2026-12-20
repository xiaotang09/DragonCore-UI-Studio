/* ===========================================================
   interact.js — 画布交互（选择 / 拖拽 / 缩放 / 吸附 / 框选 / 拖放添加）
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, R = DC.render;

  const st = {
    drag: null,
    guidesEl: null,
    layer: null,
    scrollEl: null,
    pan: null,          // 平移中
    space: false        // 空格是否按住
  };
  st.lastHit = null;    // 双击进组判定
  st.skipQuickEdit = false;  // 这次双击已经用于进组，不要再弹快捷编辑
  /* 焦点在输入框里时，空格是打字，不能当平移键 */
  function isTyping() {
    const ae = document.activeElement;
    if (!ae) return false;
    if (ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT') return true;
    if (ae.tagName === 'INPUT') {
      const t = String(ae.type || 'text').toLowerCase();
      return ['text', 'number', 'search', 'url', 'tel', 'password', 'email'].indexOf(t) >= 0;
    }
    return !!ae.isContentEditable;
  }

  function panCursor(on, dragging) {
    document.body.classList.toggle('panning', !!dragging);
    document.body.classList.toggle('can-pan', !!on);
  }

  function toStage(e) {
    const r = document.getElementById('stage').getBoundingClientRect();
    // 舞台 transform 为 scale(zoom * GUI Scale 模拟倍率)，换算鼠标坐标要一起除掉
    const gui = (!S.exporting && S.guiSim) ? S.guiSim.scale : 1;
    const k = (S.zoom || 1) * gui || 1;
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  }

  /* 冻结的组件不参与任何画布操作，即使被图层多选带上了 */
  function movingSet(ids) {
    const set = new Set();
    ids.forEach((id) => {
      const c = store.byId(id);
      if (c && c.frozen) return;
      set.add(id);
      store.descendantsOf(id).forEach((d) => { if (!d.frozen) set.add(d.id); });
    });
    return Array.from(set);
  }

  function rectOf(c) {
    const b = R.visualBox(c);
    return { x: b.x, y: b.y, w: b.w, h: b.h };
  }

  function bounds(ids) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    ids.forEach((id) => {
      const c = store.byId(id);
      if (!c) return;
      const r = rectOf(c);
      x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y);
      x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h);
    });
    if (!isFinite(x1)) return null;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }

  /* 拖拽引用关系分类（纯函数，便于测试）：
     - roots：不引用「同批被拖动组件」的，负责写 x/y
     - holders：引用了同批组件的（如槽位引用底图），不能写 x/y，
       否则父组件动一次、自己表达式再叠一次 = 松手后双重位移（瞬移），只跟随视觉
     关键：组件引用自己的名字不算依赖。屏幕锚定公式就是 取屏幕宽度/2-自己.width/2，
     若把自引用算成 holder，锚定组件永远不写 x/y，拖拽只动视觉、松手回弹。 */
  function classifyMove(ids, comps) {
    const all = comps || store.comps();
    const byId = new Map();
    all.forEach((c) => { if (c) byId.set(c.id, c); });
    const get = (id) => byId.get(id) || store.byId(id);
    const movedNames = new Set();
    ids.forEach((cid) => {
      const cc = get(cid);
      if (cc && cc.name) movedNames.add(cc.name);
    });
    const reRef = /([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\.(x|y|width|height)/g;
    const refsAny = (c, skipName) => {
      let hit = false;
      ['x', 'y', 'width', 'height'].forEach((k) => {
        const v = c.p[k];
        if (v === undefined || v === '' || hit) return;
        reRef.lastIndex = 0;
        let m;
        while ((m = reRef.exec(String(v)))) {
          if (movedNames.has(m[1]) && m[1] !== skipName) { hit = true; break; }
        }
      });
      return hit;
    };
    const holders = ids.filter((cid) => {
      const cc = get(cid);
      return !!(cc && cc.name && refsAny(cc, cc.name));
    });
    const roots = ids.filter((id) => !holders.includes(id));
    // 选中集之外的引用者（子组件）也要跟随
    const deps = [];
    if (movedNames.size) {
      all.forEach((c) => {
        if (!c || ids.includes(c.id)) return;
        if (refsAny(c, c.name)) deps.push(c.id);
      });
    }
    return { roots, holders, deps };
  }

  /* ---------------- 吸附 ---------------- */
  /* 拖拽期间「其他组件」的位置不变，缓存一次，mousemove 不再重复求值 */
  let snapCache = null;   // { key, others }
  function snapCacheKey(ids) { return (store.doc() ? store.doc().id : '') + '|' + ids.join(','); }

  function snapMove(ids, dx, dy) {
    if (!S.snap) return { dx, dy, guides: [] };
    const moving = movingSet(ids);
    const self = bounds(moving);
    if (!self) return { dx, dy, guides: [] };
    const box = { x: self.x + dx, y: self.y + dy, w: self.w, h: self.h };
    const gui = (!S.exporting && S.guiSim) ? S.guiSim.scale : 1;
    const thr = 5 / ((S.zoom || 1) * gui || 1);
    if (!snapCache || snapCache.key !== snapCacheKey(ids)) {
      const others = [];
      store.comps().forEach((c) => {
        if (moving.includes(c.id)) return;
        if (c.parent && moving.includes(c.parent)) return;
        others.push({ c, r: rectOf(c) });
      });
      snapCache = { key: snapCacheKey(ids), others };
    }
    const others = snapCache.others;

    let bestX = null, bestY = null;
    const vLines = [], hLines = [];

    // A. 与其它组件的边缘 / 中心对齐
    others.forEach(({ r }) => {
      [[r.x, 0], [r.x + r.w / 2, 1], [r.x + r.w, 2]].forEach(([ov]) => {
        [[box.x, 0], [box.x + box.w / 2, 1], [box.x + box.w, 2]].forEach(([mv]) => {
          const d = ov - mv;
          if (Math.abs(d) < thr && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, at: ov };
        });
      });
      [[r.y, 0], [r.y + r.h / 2, 1], [r.y + r.h, 2]].forEach(([ov]) => {
        [[box.y, 0], [box.y + box.h / 2, 1], [box.y + box.h, 2]].forEach(([mv]) => {
          const d = ov - mv;
          if (Math.abs(d) < thr && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at: ov };
        });
      });
    });

    // B. 画布中心 / 边缘（用实际逻辑画布，GUI Scale 模拟时也跟着变）
    const cw = R.canvasW(), ch = R.canvasH();
    [[cw / 2, box.x + box.w / 2], [0, box.x], [cw, box.x + box.w]].forEach(([ov, mv]) => {
      const dd = ov - mv;
      if (Math.abs(dd) < thr && (!bestX || Math.abs(dd) < Math.abs(bestX.d))) bestX = { d: dd, at: ov };
    });
    [[ch / 2, box.y + box.h / 2], [0, box.y], [ch, box.y + box.h]].forEach(([ov, mv]) => {
      const dd = ov - mv;
      if (Math.abs(dd) < thr && (!bestY || Math.abs(dd) < Math.abs(bestY.d))) bestY = { d: dd, at: ov };
    });

    // C. 参考线
    if (DC.guides) {
      [box.x, box.x + box.w / 2, box.x + box.w].forEach((mv) => {
        const s = DC.guides.snap(mv, true, thr);
        if (s && (!bestX || Math.abs(s.delta) < Math.abs(bestX.d))) bestX = { d: s.delta, at: s.at, ref: true };
      });
      [box.y, box.y + box.h / 2, box.y + box.h].forEach((mv) => {
        const s = DC.guides.snap(mv, false, thr);
        if (s && (!bestY || Math.abs(s.delta) < Math.abs(bestY.d))) bestY = { d: s.delta, at: s.at, ref: true };
      });
    }

    // D. 间距吸附（没有精确对齐时，把 1~8px 的缝隙吸到 4px）
    const gapTags = [];
    if (!bestX || Math.abs(bestX.d) > 2) {
      let gapBest = null;
      others.forEach(({ r }) => {
        const overlapY = !(box.y >= r.y + r.h || box.y + box.h <= r.y);
        if (!overlapY) return;
        let gap = null, side = null;
        if (box.x + box.w <= r.x) { gap = r.x - (box.x + box.w); side = 1; }
        else if (box.x >= r.x + r.w) { gap = box.x - (r.x + r.w); side = -1; }
        if (gap === null) return;
        if (gap > 0.5 && gap < 8 && (!gapBest || gap < gapBest.gap)) gapBest = { gap, side, r };
      });
      if (gapBest) {
        const adj = (gapBest.gap - 4) * gapBest.side;
        if (!bestX || Math.abs(adj) < Math.abs(bestX.d)) {
          bestX = { d: adj, at: gapBest.gap, gap: true };
          const r = gapBest.r;
          const cy = (Math.max(box.y, r.y) + Math.min(box.y + box.h, r.y + r.h)) / 2;
          gapTags.push({
            gap: true,
            x: gapBest.side === 1 ? (box.x + box.w + adj + r.x) / 2 : (r.x + r.w + box.x + adj) / 2,
            y: cy,
            text: '4'
          });
        }
      }
    }
    if (!bestY || Math.abs(bestY.d) > 2) {
      let gapBest = null;
      others.forEach(({ r }) => {
        const overlapX = !(box.x >= r.x + r.w || box.x + box.w <= r.x);
        if (!overlapX) return;
        let gap = null, side = null;
        if (box.y + box.h <= r.y) { gap = r.y - (box.y + box.h); side = 1; }
        else if (box.y >= r.y + r.h) { gap = box.y - (r.y + r.h); side = -1; }
        if (gap === null) return;
        if (gap > 0.5 && gap < 8 && (!gapBest || gap < gapBest.gap)) gapBest = { gap, side, r };
      });
      if (gapBest) {
        const adj = (gapBest.gap - 4) * gapBest.side;
        if (!bestY || Math.abs(adj) < Math.abs(bestY.d)) {
          bestY = { d: adj, at: gapBest.gap, gap: true };
          const r = gapBest.r;
          const cx = (Math.max(box.x, r.x) + Math.min(box.x + box.w, r.x + r.w)) / 2;
          gapTags.push({
            gap: true,
            x: cx,
            y: gapBest.side === 1 ? (box.y + box.h + adj + r.y) / 2 : (r.y + r.h + box.y + adj) / 2,
            text: '4'
          });
        }
      }
    }

    if (bestX) { dx += bestX.d; if (!bestX.gap) vLines.push(bestX.at); }
    if (bestY) { dy += bestY.d; if (!bestY.gap) hLines.push(bestY.at); }

    return {
      dx, dy,
      guides: vLines.map((x) => ({ v: true, at: x }))
        .concat(hLines.map((y) => ({ v: false, at: y })))
        .concat(gapTags)
    };
  }

  function drawGuides(list) {
    st.guidesEl.innerHTML = '';
    badge = null;
    list.forEach((g) => {
      if (g.gap) {
        const t = document.createElement('div');
        t.className = 'gap-tag';
        t.textContent = g.text;
        t.style.left = g.x + 'px';
        t.style.top = g.y + 'px';
        t.style.transform = 'translate(-50%,-50%)';
        st.guidesEl.appendChild(t);
        return;
      }
      const d = document.createElement('div');
      d.className = 'guide-line ' + (g.v ? 'v' : 'h');
      if (g.v) d.style.left = g.at + 'px'; else d.style.top = g.at + 'px';
      st.guidesEl.appendChild(d);
    });
  }

  /* 拖拽时的实时数值提示 */
  let badge = null;
  function showBadge(x, y, text) {
    if (!badge || !badge.parentNode) {
      badge = document.createElement('div');
      badge.className = 'drag-badge';
      st.guidesEl.appendChild(badge);
    }
    badge.textContent = text;
    badge.style.left = x + 'px';
    badge.style.top = y + 'px';
  }
  function hideBadge() {
    if (badge && badge.parentNode) badge.remove();
    badge = null;
  }

  /* ---------------- 选择 ---------------- */
  function selectOnly(id) {
    S.sel = id ? [id] : [];
    R.refreshSelection();
    store.emit('sel');
  }
  function toggleSel(id) {
    const i = S.sel.indexOf(id);
    if (i >= 0) S.sel.splice(i, 1); else S.sel.push(id);
    R.refreshSelection();
    store.emit('sel');
  }

  /* ---------------- 指针事件 ---------------- */
  /* 框选过程轻量同步图层面板的选中态，避免每帧重建整个图层列表 */

  /* C4 间距测量：选中 1 个组件后按住 Alt 悬停另一个，显示横/纵间距（Figma 红线） */
  let measureEl = null;
  function clearMeasure() {
    if (measureEl) { measureEl.remove(); measureEl = null; }
  }
  function updateMeasure(e) {
    clearMeasure();
    if (S.preview || S.sim || st.drag || st.pan) return;
    if (!e || !e.altKey || S.sel.length !== 1) return;
    if (!e.target || !e.target.closest) return;
    const hoverEl = e.target.closest('.comp');
    if (!hoverEl) return;
    const hc = store.byId(hoverEl.dataset.id);
    const sc = store.byId(S.sel[0]);
    if (!hc || !sc || hc.id === sc.id) return;
    const a = R.visualBox(sc), b = R.visualBox(hc);
    let dx, fx, tx;
    if (b.x >= a.x + a.w) { dx = b.x - (a.x + a.w); fx = a.x + a.w; tx = b.x; }
    else if (a.x >= b.x + b.w) { dx = a.x - (b.x + b.w); fx = b.x + b.w; tx = a.x; }
    else { dx = (b.x + b.w / 2) - (a.x + a.w / 2); fx = a.x + a.w / 2; tx = b.x + b.w / 2; }
    let dy, fy, ty;
    if (b.y >= a.y + a.h) { dy = b.y - (a.y + a.h); fy = a.y + a.h; ty = b.y; }
    else if (a.y >= b.y + b.h) { dy = a.y - (b.y + b.h); fy = b.y + b.h; ty = a.y; }
    else { dy = (b.y + b.h / 2) - (a.y + a.h / 2); fy = a.y + a.h / 2; ty = b.y + b.h / 2; }
    measureEl = document.createElement('div');
    const mk = (cls, css, txt) => {
      const el = document.createElement('div');
      el.className = 'measure-l ' + cls;
      el.style.cssText = css;
      el.textContent = txt;
      measureEl.appendChild(el);
    };
    mk('mh', 'left:' + Math.min(fx, tx) + 'px;top:' + Math.round((fy + ty) / 2) + 'px;width:' + Math.abs(Math.round(tx - fx)) + 'px', Math.round(dx) + '');
    mk('mv', 'top:' + Math.min(fy, ty) + 'px;left:' + Math.round((fx + tx) / 2) + 'px;height:' + Math.abs(Math.round(ty - fy)) + 'px', Math.round(dy) + '');
    st.guidesEl.appendChild(measureEl);
  }

  /* V2 悬停信息浮签：悬停组件显示 名称 · 类型 · 宽×高（单选自身不显示，已有标签） */
  let hoverTag = null;
  function updateHoverTag(e) {
    if (!hoverTag || !hoverTag.isConnected) {
      hoverTag = document.createElement('div');
      hoverTag.className = 'hover-tag';
      hoverTag.style.display = 'none';
      if (st.guidesEl) st.guidesEl.appendChild(hoverTag);
    }
    const ok = e && e.target && e.target.closest && !e.target.closest('.handle')
      && !S.preview && !S.sim && !st.drag && !st.pan;
    const compEl = ok ? e.target.closest('.comp') : null;
    const c = compEl ? store.byId(compEl.dataset.id) : null;
    if (!c || (S.sel.length === 1 && S.sel[0] === c.id)) { hoverTag.style.display = 'none'; return; }
    const g = R.visualBox(c);
    hoverTag.style.display = 'block';
    hoverTag.textContent = c.name + ' · ' + ((DC.schema.TYPES[c.type] || {}).name || c.type)
      + ' · ' + Math.round(g.w) + '×' + Math.round(g.h);
    const pt = toStage(e);
    hoverTag.style.left = (pt.x + 14) + 'px';
    hoverTag.style.top = (pt.y + 18) + 'px';
  }

  function syncLayerSelection() {
    const sel = new Set(S.sel);
    document.querySelectorAll('#layer-list .layer').forEach((row) => {
      row.classList.toggle('active', sel.has(row.dataset.id));
    });
  }

  function onDown(e) {
    if (S.sim) return;
    /* 预览模式：点组件模拟一次动作反馈（打开GUI / 播放声音会提示去向） */
    if (S.preview) {
      if (e.button === 0) {
        const el = e.target && e.target.closest ? e.target.closest('.comp') : null;
        const c = el ? store.byId(el.dataset.id) : null;
        if (c && DC.app.previewActionHint) DC.app.previewActionHint(c);
      }
      return;
    }
    if (e.button !== 0 && e.button !== 1) return;

    /* 平移画布：中键 或 空格+左键。Alt 让给「拖拽复制」用（Figma 习惯） */
    const wantPan = e.button === 1 || (e.button === 0 && st.space);
    if (wantPan) {
      e.preventDefault();
      e.stopPropagation();
      startPan(e);
      return;
    }

    const layer = st.layer;
    const handleEl = e.target.closest('.handle');
    const compEl = e.target.closest('.comp');

    if (handleEl) {
      e.preventDefault();
      e.stopPropagation();
      const c = store.byId(handleEl.dataset.id);
      if (!c || c.locked || c.frozen) return;
      const pt = toStage(e);
      // 分组缩放：按比例同步组内后代的位置/尺寸（表达式字段保持不动）
      let groupKids = null;
      const gname = c.name;
      if (c.type === 'group' || c.type === 'foreach') {
        groupKids = [];
        const gEsc = String(gname).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const reX = new RegExp(gEsc + '\\.x\\b');
        const reY = new RegExp(gEsc + '\\.y\\b');
        const collect = (pid) => {
          store.comps().filter((k) => k.parent === pid).forEach((k) => {
            const g = R.geomOf(k);
            groupKids.push({
              id: k.id, ox: g.x, oy: g.y, direct: k.parent === c.id,
              refX: reX.test(String(k.p.x)), refY: reY.test(String(k.p.y)),
              hasX: k.p.x !== undefined && k.p.x !== '',
              hasY: k.p.y !== undefined && k.p.y !== '',
              xNum: !R.isExpr(k.p.x), yNum: !R.isExpr(k.p.y),
              wExpr: R.isExpr(k.p.width), hExpr: R.isExpr(k.p.height),
              wVal: R.evalNum(k.p.width, 0, 0), hVal: R.evalNum(k.p.height, 0, 0),
              hasW: k.p.width !== undefined && k.p.width !== '',
              hasH: k.p.height !== undefined && k.p.height !== ''
            });
            if (k.type === 'group' || k.type === 'foreach') collect(k.id);
          });
        };
        collect(c.id);
      }
      st.drag = {
        mode: 'resize', handle: handleEl.dataset.handle, id: c.id,
        start: pt, orig: R.geomOf(c), cx: pt.x, cy: pt.y, moved: false, groupKids, gname,
        // 记录哪些字段是表达式：拖拽缩放不能把表达式改写成数字
        expr: { x: R.isExpr(c.p.x), y: R.isExpr(c.p.y), w: R.isExpr(c.p.width), h: R.isExpr(c.p.height) },
        rawX: c.p.x, rawY: c.p.y,
        rawScale: c.p.scale, scaleExpr: R.isExpr(c.p.scale)
      };
      document.body.style.cursor = getComputedStyle(handleEl).cursor;
      return;
    }

    if (compEl) {
      e.preventDefault();
      const raw = store.byId(compEl.dataset.id);
      if (!raw) return;
      const now = Date.now();
      const dbl = st.lastHit && st.lastHit.id === raw.id && now - st.lastHit.t < 380;
      st.lastHit = { id: raw.id, t: now };
      // Figma 式分组：单击选外层组，双击进入组；进入后子组件直接可选
      const pick = DC.groups ? DC.groups.pick(raw, e, dbl) : { target: raw, stop: false };
      const c = pick.target || raw;
      const id = c.id;
      if (pick.stop) {
        if (e.shiftKey) toggleSel(id); else selectOnly(id);
        // 这次双击被用来进组了：屏蔽随后浏览器补发的 dblclick 快捷编辑
        st.skipQuickEdit = true;
        setTimeout(() => { st.skipQuickEdit = false; }, 450);
        DC.app.refreshAll();
        return;
      }
      if (e.shiftKey) { toggleSel(id); return; }
      if (!S.sel.includes(id)) selectOnly(id);
      if (c.locked) return;

      const ids = movingSet(S.sel);
      const origin = {};
      ids.forEach((cid) => {
        const cc = store.byId(cid);
        if (cc) origin[cid] = { x: cc.p.x, y: cc.p.y };
      });
      const pt = toStage(e);
      const cls = classifyMove(ids, store.comps());
      st.drag = {
        mode: 'move', ids, origin,
        roots: cls.roots, holders: cls.holders, deps: cls.deps,
        start: pt, totalDx: 0, totalDy: 0, moved: false,
        // C3：Alt 拖动 = 拖出副本（真正动起来才复制）。记录原始选区：movingSet 带后代，duplicate 会对组内子组件重复复制
        altDup: e.altKey && !e.shiftKey, duped: false, dupSrc: e.altKey && !e.shiftKey ? S.sel.slice() : null
      };
      snapCache = null;
      return;
    }

    // 空白：框选（shift 追加到已有选择）。进组状态下拖框不退出组，单击空白才退出
    st.lastHit = null;
    const wasInGroup = !!(DC.groups && DC.groups.path().length);
    const baseSel = e.shiftKey ? S.sel.slice() : [];
    if (!e.shiftKey) {
      S.sel = [];
      R.refreshSelection();
      syncLayerSelection();
    }
    const pt = toStage(e);
    st.drag = { mode: 'marquee', start: pt, moved: false, baseSel, wasInGroup };
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;border:1px solid #4ea1ff;background:rgba(78,161,255,.12);pointer-events:none;z-index:9999';
    st.guidesEl.appendChild(box);
    st.drag.boxEl = box;
  }

  function startPan(e) {
    const scroll = st.scrollEl;
    st.drag = null;
    st.pan = {
      x: e.clientX,
      y: e.clientY,
      sl: scroll.scrollLeft,
      st: scroll.scrollTop
    };
    panCursor(true, true);
    document.body.style.cursor = 'grabbing';
  }

  function movePan(e) {
    const scroll = st.scrollEl;
    scroll.scrollLeft = st.pan.sl - (e.clientX - st.pan.x);
    scroll.scrollTop = st.pan.st - (e.clientY - st.pan.y);
  }

  function endPan() {
    st.pan = null;
    document.body.style.cursor = '';
    panCursor(st.space, false);
  }

  function onMove(e) {
    // 平移优先，且不影响组件拖拽状态
    if (st.pan) { movePan(e); return; }

    const pos = document.getElementById('st-pos');
    if (pos && !S.preview) {
      const p = toStage(e);
      pos.textContent = `x: ${Math.round(p.x)}  y: ${Math.round(p.y)}`;
    }
    updateMeasure(e);
    updateHoverTag(e);
    const d = st.drag;
    if (!d) return;
    const pt = toStage(e);
    d.moved = d.moved || Math.abs(pt.x - d.start.x) > 1 || Math.abs(pt.y - d.start.y) > 1;

    if (d.mode === 'move') {
      /* Alt 拖拽复制：拖动超过 2px 才真正复制一份并切换到拖副本（alt 点一下不会误复制） */
      if (d.altDup && !d.duped && d.moved) {
        d.duped = true;
        const src = d.dupSrc && d.dupSrc.length ? d.dupSrc : d.ids;
        const copies = store.duplicate(src);
        if (copies.length) {
          // duplicate 自带 +10 错位，这里归零：副本精确从原地跟手
          copies.forEach((nc) => {
            if (typeof nc.p.x === 'number') nc.p.x -= 10;
            if (typeof nc.p.y === 'number') nc.p.y -= 10;
          });
          d.ids = copies.map((x) => x.id);
          const cls2 = classifyMove(d.ids, store.comps());
          d.roots = cls2.roots; d.holders = cls2.holders; d.deps = cls2.deps;
          d.origin = {};
          d.ids.forEach((cid) => {
            const cc = store.byId(cid);
            if (cc) d.origin[cid] = { x: cc.p.x, y: cc.p.y };
          });
          R.refreshSelection();
          DC.app.refreshAll();
          // refreshAll 可能让画布滚动/舞台矩形变化：起点重新锚定到当前事件，避免 dx 虚增
          d.start = pt;
        }
      }
      let dx = pt.x - d.start.x;
      let dy = pt.y - d.start.y;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const sn = snapMove(d.ids, dx, dy);
      dx = sn.dx; dy = sn.dy;
      drawGuides(sn.guides);
      // 1) 根组件：改写自身 x/y（表达式只在这里叠加位移）
      const roots = d.roots || d.ids;
      roots.forEach((id) => {
        const c = store.byId(id);
        const o = d.origin[id];
        if (!c || !o) return;
        c.p.x = R.shiftExpr(o.x, dx, 'x');
        c.p.y = R.shiftExpr(o.y, dy, 'y');
        const rec = R.nodes.get(id);
        if (rec) {
          const b = R.visualBox(c);
          rec.root.style.left = b.x + 'px';
          rec.root.style.top = b.y + 'px';
        }
      });
      // 2) 被引用组件（选中集内的 holders + 集外的 deps）：只跟随视觉，不改表达式
      const follow = (d.holders || []).concat(d.deps || []);
      if (follow.length) {
        R.invalidateValCache();
        // 链式引用可能多层，迭代两轮让位置收敛
        for (let pass = 0; pass < 2; pass++) {
          follow.forEach((depId) => {
            const dcmp = store.byId(depId);
            const drec = R.nodes.get(depId);
            if (!dcmp || !drec) return;
            const b = R.visualBox(dcmp);
            drec.root.style.left = b.x + 'px';
            drec.root.style.top = b.y + 'px';
          });
          R.invalidateValCache();
        }
      }
      if (d.ids.length === 1) {
        const c0 = store.byId(d.ids[0]);
        if (c0) {
          const g = R.geomOf(c0);
          let extra = '';
          const fmtOff = (n) => (n ? (n > 0 ? '+' + Math.round(n) : '-' + Math.round(-n)) : '');
          const ax = R.parseAnchorOff(c0.p.x, 'x');
          const ay = R.parseAnchorOff(c0.p.y, 'y');
          if (ax) extra += '  ·  ' + (ax.center ? '水平中' + fmtOff(ax.off) : '距右 ' + Math.round(-ax.off));
          if (ay) extra += '  ·  ' + (ay.center ? '垂直中' + fmtOff(ay.off) : '距底 ' + Math.round(-ay.off));
          /* v1.0.0 贴边 / 越界提示 */
          const cd = store.doc();
          if (cd && cd.canvas) {
            if (g.x <= 1) extra += '  ·  贴左缘';
            else if (g.x + g.w >= cd.canvas.w - 1) extra += '  ·  贴右缘';
            if (g.y <= 1) extra += '  ·  贴上缘';
            else if (g.y + g.h >= cd.canvas.h - 1) extra += '  ·  贴下缘';
            if (g.x < -0.5 || g.y < -0.5 || g.x + g.w > cd.canvas.w + 0.5 || g.y + g.h > cd.canvas.h + 0.5) extra += '  ·  超出画布';
          }
          showBadge(pt.x, pt.y, `${R.round(g.x)}, ${R.round(g.y)}   ${R.round(g.w)}×${R.round(g.h)}${extra}`);
        }
      } else {
        const b = bounds(d.ids);
        if (b) showBadge(pt.x, pt.y, `${d.ids.length} 个组件   ${R.round(b.w)}×${R.round(b.h)}`);
      }
      store.emit('liveprop');
    } else if (d.mode === 'resize') {
      const c = store.byId(d.id);
      if (!c) return;
      const o = d.orig;
      const dx = pt.x - d.start.x;
      const dy = pt.y - d.start.y;
      const hnd = d.handle;
      let nx = o.x, ny = o.y, nw = o.w, nh = o.h;
      if (hnd.includes('e')) nw = Math.max(1, o.w + dx);
      if (hnd.includes('s')) nh = Math.max(1, o.h + dy);
      if (hnd.includes('w')) { nw = Math.max(1, o.w - dx); nx = o.x + (o.w - nw); }
      if (hnd.includes('n')) { nh = Math.max(1, o.h - dy); ny = o.y + (o.h - nh); }
      if (e.shiftKey) {
        if (hnd === 'se' || hnd === 'nw' || hnd === 'ne' || hnd === 'sw') {
          const k = Math.max(nw / o.w, nh / o.h);
          nw = o.w * k; nh = o.h * k;
        }
      }
      const ex = d.expr || {};
      if (c.type === 'entity') {
        const baseScale = R.evalNum(d.rawScale, 1, 1);
        let ratio;
        if (hnd === 'se' || hnd === 'nw' || hnd === 'ne' || hnd === 'sw') ratio = Math.max(nw / o.w, nh / o.h);
        else if (hnd.includes('e') || hnd.includes('w')) ratio = nw / o.w;
        else ratio = nh / o.h;
        const nextScale = Math.max(0.05, baseScale * ratio);
        c.p.scale = d.scaleExpr
          ? R.shiftExpr(d.rawScale, nextScale - baseScale, 'scale')
          : R.round(nextScale);
      } else {
        if (!ex.w) c.p.width = R.round(nw);
        if (!ex.h) c.p.height = R.round(nh);
        // 只改被拖动的那条边：从西边缩放不该把 y 的表达式覆盖成数字
        if (hnd.includes('w')) c.p.x = ex.x ? R.shiftExpr(d.rawX, nx - o.x, 'x') : R.round(nx);
        if (hnd.includes('n')) c.p.y = ex.y ? R.shiftExpr(d.rawY, ny - o.y, 'y') : R.round(ny);
      }
      const rec = R.nodes.get(d.id);
      if (rec) {
        const L = R.layoutOf(c);
        rec.root.style.left = L.left + 'px';
        rec.root.style.top = L.top + 'px';
        rec.root.style.width = L.dw + 'px';
        rec.root.style.height = L.dh + 'px';
        rec.inner.style.width = L.w + 'px';
        rec.inner.style.height = L.h + 'px';
      }
      // 分组缩放：子组件按同一比例跟手（表达式字段保持不动）
      if (d.groupKids && d.groupKids.length && o.w > 0 && o.h > 0) {
        const fx = nw / o.w, fy = nh / o.h;
        const r2 = (v) => Math.round(v * 100) / 100;
        d.groupKids.forEach((k) => {
          const kc = store.byId(k.id);
          if (!kc) return;
          if (k.refX) {
            // 引用本组坐标：只缩放偏移，保持「组名.x + 偏移」的联动
            kc.p.x = DC.ops.posJoin(d.gname + '.x', DC.ops.posOff(kc.p.x) * fx);
          } else if (k.xNum && k.hasX) {
            kc.p.x = r2(nx + (k.ox - o.x) * fx);
          }
          if (k.refY) {
            kc.p.y = DC.ops.posJoin(d.gname + '.y', DC.ops.posOff(kc.p.y) * fy);
          } else if (k.yNum && k.hasY) {
            kc.p.y = r2(ny + (k.oy - o.y) * fy);
          }
          if (k.hasW && !k.wExpr) kc.p.width = r2(k.wVal * fx);
          if (k.hasH && !k.hExpr) kc.p.height = r2(k.hVal * fy);
        });
        if (R.scheduleDraw) R.scheduleDraw(); else R.draw();
      }
      showBadge(pt.x, pt.y, c.type === 'entity'
        ? `scale ${R.evalNum(c.p.scale, 1, 1).toFixed(2)} · ${R.round(nw)} × ${R.round(nh)}`
        : `${R.round(nw)} × ${R.round(nh)}`);
      store.emit('liveprop');
    } else if (d.mode === 'marquee') {
      const x1 = Math.min(d.start.x, pt.x), y1 = Math.min(d.start.y, pt.y);
      const x2 = Math.max(d.start.x, pt.x), y2 = Math.max(d.start.y, pt.y);
      Object.assign(d.boxEl.style, { left: x1 + 'px', top: y1 + 'px', width: (x2 - x1) + 'px', height: (y2 - y1) + 'px' });
      const hits = [];
      store.comps().forEach((c) => {
        if (c.frozen) return;   // 冻结组件框选不到
        if (c.p.visible === false || c.p.visible === 'false') return;   // 隐藏组件按 Figma 规则不参与框选
        // 组/循环器只是编辑器标注，没有真实内容：不能用包围盒命中，否则框空白也会选中看不见的大组
        if (c.type === 'group' || c.type === 'foreach') return;
        const r = rectOf(c);
        // Figma 式：拖框完全包住组件才选中，避免轻拖误选大组件
        if (r.x >= x1 && r.y >= y1 && r.x + r.w <= x2 && r.y + r.h <= y2) hits.push(c.id);
      });
      const picked = (DC.groups && DC.groups.marqueePick) ? DC.groups.marqueePick(hits) : hits;
      const base = d.baseSel || [];
      const merged = base.length ? base.concat(picked.filter((id) => base.indexOf(id) < 0)) : picked;
      S.sel = merged;
      // 框选过程只刷新选中态，收尾（onUp）才统一 emit，避免每帧整块 refreshAll 卡顿
      R.refreshSelection();
      syncLayerSelection();
    }
  }

  function onUp() {
    if (st.pan) { endPan(); return; }
    const d = st.drag;
    st.drag = null;
    snapCache = null;
    drawGuides([]);
    hideBadge();
    clearMeasure();
    document.body.style.cursor = '';
    if (!d) return;
    if (d.mode === 'marquee') {
      if (d.boxEl) d.boxEl.remove();
      if (!d.moved && d.wasInGroup && DC.groups) { DC.groups.exitAll(); return; }
      store.emit('sel');
      return;
    }
    if (d.moved) {
      store.pushHistory(d.mode === 'resize' ? '缩放组件' : '移动组件');
      DC.app.refreshAll();
      DC.autosave && DC.autosave();
    }
  }

  /* ---------------- 滚轮 ---------------- */
  function wheelMode() {
    if (DC.prefs) return DC.prefs.get('wheel') || 'zoom';
    try { return localStorage.getItem('dcstudio.wheel') || 'zoom'; } catch (e) { return 'zoom'; }
  }
  function setWheelMode(m) {
    if (DC.prefs) DC.prefs.set('wheel', m);
    else { try { localStorage.setItem('dcstudio.wheel', m); } catch (e) { /* ignore */ } }
    S.wheelMode = m;
    const b = document.getElementById('btn-wheelmode');
    if (b) {
      b.textContent = m === 'zoom' ? '\u{1F5B1}\u2009缩' : '\u2195\u2009滚';
      b.dataset.tip = '滚轮行为 / 当前：<b>' + (m === 'zoom' ? '缩放' : '滚动') + '</b>'
        + '<br>' + (m === 'zoom'
          ? '滚轮直接缩放（以鼠标为中心）<br>Shift+滚轮 左右滚<br>Alt+滚轮 上下滚<br>中键/空格拖动 平移'
          : '滚轮上下滚动<br>Shift+滚轮 左右滚<br>Ctrl+滚轮 缩放<br>中键/空格拖动 平移');
    }
  }

  function zoomAt(clientX, clientY, deltaY) {
    const scroll = st.scrollEl;
    const r = scroll.getBoundingClientRect();
    const mx = clientX - r.left + scroll.scrollLeft;
    const my = clientY - r.top + scroll.scrollTop;
    const old = S.zoom;
    const step = Math.min(0.14, Math.max(0.025, Math.abs(deltaY) * 0.0022));
    const dir = deltaY > 0 ? -1 : 1;
    const nz = Math.max(0.1, Math.min(8, +(old + dir * step).toFixed(3)));
    if (nz === old) return false;
    const k = nz / old;
    S.zoom = nz;
    R.applyZoom();
    scroll.scrollLeft = mx * k - (clientX - r.left);
    scroll.scrollTop = my * k - (clientY - r.top);
    store.emit('zoom');
    return true;
  }

  function onWheel(e) {
    if (S.sim || S.preview) return;
    const scroll = st.scrollEl;
    const mode = S.wheelMode || wheelMode();

    // Shift+滚轮：任何模式下都横向滚
    if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      scroll.scrollLeft += (e.deltaY || e.deltaX);
      return;
    }

    const isCtrl = e.ctrlKey || e.metaKey;
    // 缩放模式：滚轮直接缩放；滚动模式：Ctrl+滚轮缩放
    const wantZoom = isCtrl || (mode === 'zoom' && !e.altKey);

    if (!wantZoom) {
      if (e.altKey && mode === 'zoom') {
        // 缩放模式下 Alt+滚轮 = 上下滚
        e.preventDefault();
        scroll.scrollTop += e.deltaY;
        return;
      }
      return; // 滚动模式交给浏览器原生
    }

    e.preventDefault();
    if (!zoomAt(e.clientX, e.clientY, e.deltaY)) return;
  }

  /* ---------------- 拖放添加 ---------------- */
  function initDrop() {
    const scroll = st.scrollEl;

    document.querySelectorAll('.comp-item').forEach((it) => {
      it.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/dc-type', it.dataset.type);
        e.dataTransfer.effectAllowed = 'copy';
      });
    });

    scroll.addEventListener('dragover', (e) => {
      if (S.sim || S.preview) return;
      if (e.dataTransfer.types.includes('text/dc-type') || e.dataTransfer.types.includes('text/dc-asset') || e.dataTransfer.types.includes('text/dc-preset') || e.dataTransfer.types.includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        scroll.classList.add('dragover');
      }
    });
    scroll.addEventListener('dragleave', (e) => {
      if (e.target === scroll) scroll.classList.remove('dragover');
    });
    scroll.addEventListener('drop', async (e) => {
      e.preventDefault();
      scroll.classList.remove('dragover');
      if (S.sim || S.preview) return;
      const pt = toStage(e);
      const type = e.dataTransfer.getData('text/dc-type');
      const assetPath = e.dataTransfer.getData('text/dc-asset');
      const presetId = e.dataTransfer.getData('text/dc-preset');
      const files = Array.from(e.dataTransfer.files || []);

      if (files.length) {
        const first = files[0];
        const docId = store.doc() ? store.doc().id : null;
        try {
          const a = await DC.assets.addFile(first);
          if (!docId || !store.doc() || store.doc().id !== docId) return;
          const c = store.addComp('texture', {
            x: Math.round(pt.x), y: Math.round(pt.y),
            width: a.w || 64, height: a.h || 64, texture: a.path
          });
          DC.toast(`已导入 ${a.path}`, 'ok');
          DC.app.refreshAll();
        } catch (err) { DC.toast('导入失败: ' + err.message, 'err'); }
        return;
      }
      if (type) {
        const host = foreachAt(pt);
        const c = store.addComp(type, { x: Math.round(pt.x), y: Math.round(pt.y) }, host ? host.id : null);
        if (host) DC.toast(`已放入「${host.name}」，会随重复器一起复制`, 'ok');
        DC.app.refreshAll();
        void c;
      } else if (presetId) {
        const item = DC.presets.get(presetId);
        if (item) DC.presets.instantiate(item, pt.x, pt.y);
      } else if (assetPath) {
        const a = DC.assets.get(assetPath);
        const c = store.addComp('texture', {
          x: Math.round(pt.x), y: Math.round(pt.y),
          width: a ? a.w : 64, height: a ? a.h : 64, texture: assetPath
        });
        DC.app.refreshAll();
      }
    });
  }

  /* 落点是否在某个 foreach 的框里（取最小的那个，支持嵌套） */
  function foreachAt(pt) {
    const d = store.doc();
    if (!d) return null;
    let best = null, bestArea = Infinity;
    d.comps.forEach((c) => {
      if (c.type !== 'foreach') return;
      const g = R.geomOf(c);
      if (g.w <= 0 || g.h <= 0) return;
      if (pt.x >= g.x && pt.x <= g.x + g.w && pt.y >= g.y && pt.y <= g.y + g.h) {
        const area = g.w * g.h;
        if (area < bestArea) { best = c; bestArea = area; }
      }
    });
    return best;
  }

  /* ---------------- 双击快速编辑 ---------------- */
  function quickEdit(c) {
    if (!c) return;
    if (c.type === 'texture') {
      DC.inspector.openAssetPicker((p) => { store.setProp(c.id, 'texture', p); DC.app.refreshAll(); });
      return;
    }
    if (c.type === 'slot') {
      DC.inputDialog({
        title: '槽位名（identifier）', label: '槽位', value: c.p.identifier || '',
        hint: 'container_0 ~ container_45 = 原版背包槽位；其它名字需要写进 SlotConfig.yml 才能用'
      }).then((v) => {
        if (v !== null && v.trim()) { store.setProp(c.id, 'identifier', v.trim()); DC.app.refreshAll(); }
      });
      return;
    }
    if (c.type === 'entity') {
      DC.inputDialog({
        title: '实体源', label: 'entity', value: c.p.entity || 'owner',
        hint: 'owner = 自己 / aim = 鼠标指着 / firstaim = 打开界面时指着，也可以直接填实体 UUID'
      }).then((v) => {
        if (v !== null && v.trim()) { store.setProp(c.id, 'entity', v.trim()); DC.app.refreshAll(); }
      });
      return;
    }
    if (c.type === 'group' || c.type === 'foreach') {
      DC.inputDialog({ title: '重命名', label: '名称', value: c.name }).then((v) => {
        if (v && v.trim()) {
          if (DC.ops && DC.ops.renameComp) DC.ops.renameComp(c, c.name, v.trim());
          else store.patchComp(c.id, { name: store.uniqueName(v.trim(), c) });
          DC.app.refreshAll();
        }
      });
      return;
    }

    const isBox = c.type === 'textbox';
    const key = isBox ? 'text' : 'texts';
    const orig = JSON.stringify(c.p[key] === undefined ? (isBox ? '' : []) : c.p[key]);
    const lines = isBox
      ? [c.p.text || '']
      : (Array.isArray(c.p.texts) ? c.p.texts.slice() : String(c.p.texts || '').split('\n'));

    store.pushHistory();
    DC.modal.open({
      title: '编辑文字 — ' + c.name,
      body: (body) => {
        body.appendChild(DC.modal.hint('一行一句。支持 § 颜色（§c红 §6金 §l粗体 §r重置）与 方法.xxx 表达式。'));
        const ta = document.createElement('textarea');
        ta.className = 'code';
        ta.style.height = '200px';
        ta.value = lines.join('\n');
        ta.spellcheck = false;
        ta.oninput = () => {
          if (isBox) c.p.text = ta.value;
          else c.p.texts = ta.value.split('\n');
          R.draw();
        };
        body.appendChild(ta);
        setTimeout(() => ta.focus(), 60);
      },
      footer: (foot) => {
        const reset = document.createElement('button');
        reset.className = 'btn ghost';
        reset.textContent = '还原';
        reset.onclick = () => {
          c.p[key] = JSON.parse(orig);
          DC.modal.close();
          DC.app.refreshAll();
        };
        const ok = document.createElement('button');
        ok.className = 'btn primary';
        ok.textContent = '完成';
        ok.onclick = () => { DC.modal.close(); DC.app.refreshAll(); DC.autosave(); };
        foot.appendChild(reset);
        foot.appendChild(ok);
      }
    });
  }

  function init() {
    st.layer = document.getElementById('stage-layer');
    st.guidesEl = document.getElementById('stage-guides');
    st.scrollEl = document.getElementById('canvas-scroll');

    st.layer.addEventListener('pointerdown', onDown);
    st.layer.addEventListener('dblclick', (e) => {
      if (S.preview) return;
      if (st.skipQuickEdit) { st.skipQuickEdit = false; return; }
      const compEl = e.target.closest('.comp');
      if (!compEl) return;
      e.preventDefault();
      const c = store.byId(compEl.dataset.id);
      if (!c) return;
      selectOnly(c.id);
      DC.app.refreshAll();
      quickEdit(c);
    });
    // 中键在部分环境不触发 pointerup，补 mousedown 兜底阻止浏览器自动滚动
    st.layer.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    st.layer.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', () => {
      st.space = false;
      onUp();
      document.body.style.cursor = '';
      panCursor(false, false);
    });
    st.scrollEl.addEventListener('wheel', onWheel, { passive: false });
    setWheelMode(wheelMode());

    /* 空格按住 = 临时平移工具（PS / Figma 习惯） */
    document.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || isTyping() || S.preview || S.sim) return;
      if (st.space) return;
      e.preventDefault();
      st.space = true;
      if (!st.pan) panCursor(true, false);
    });
    document.addEventListener('keyup', (e) => {
      if (e.code !== 'Space') return;
      st.space = false;
      if (!st.pan) panCursor(false, false);
    });

    initDrop();
  }

  DC.interact = {
    init, selectOnly, toggleSel, rectOf, bounds, movingSet, toStage, foreachAt, quickEdit,
    classifyMove,
    isDragging: () => !!st.drag || !!st.pan,
    isPanning: () => !!st.pan,
    spaceDown: () => st.space,
    setWheelMode
  };
})();
