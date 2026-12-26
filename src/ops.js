/* ===========================================================
   ops.js — 阵列、批量克隆、层级/锁定、批量属性
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, R = DC.render;

  let copySeq = 1;

  /* 克隆一组组件（含后代），返回新组件数组（未入 store） */
  function cloneMany(ids, dx, dy) {
    const set = new Set();
    ids.forEach((id) => { set.add(id); store.descendantsOf(id).forEach((d) => set.add(d.id)); });
    const list = store.comps().filter((c) => set.has(c.id));
    const used = new Set(store.comps().map((c) => c.name));
    const map = {};
    const nameMap = {};
    const copies = list.map((c) => {
      const nc = JSON.parse(JSON.stringify(c));
      nc.id = store.uid('c');
      map[c.id] = nc.id;
      let base = c.name + '_' + (copySeq++);
      let name = base, i = 2;
      while (used.has(name)) name = base + '_' + i++;
      used.add(name);
      if (name !== c.name) nameMap[c.name] = name;
      nc.name = name;
      // 父组件也在复制范围且坐标引用它时，父组件已经平移过，子组件再平移会双倍
      const par = c.parent ? store.byId(c.parent) : null;
      const followsParent = !!(par && set.has(par.id)
        && (String(c.p.x).indexOf(par.name + '.x') >= 0 || String(c.p.y).indexOf(par.name + '.y') >= 0));
      if (dx && !followsParent) nc.p.x = R.shiftExpr(c.p.x === undefined ? 0 : c.p.x, dx, 'x');
      if (dy && !followsParent) nc.p.y = R.shiftExpr(c.p.y === undefined ? 0 : c.p.y, dy, 'y');
      return nc;
    });
    remapRefs(copies, nameMap);
    copies.forEach((nc) => {
      if (nc.pos && nc.pos.parent && nameMap[nc.pos.parent]) nc.pos.parent = nameMap[nc.pos.parent];
      if (nc.parent && map[nc.parent]) nc.parent = map[nc.parent];
    });
    return copies;
  }

  /* ---------- 组件改名：同步所有表达式 / 动作里的引用 ---------- */
  const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const REF_PROP = '(?:x|y|width|height|scale|alpha|distanceX|distanceY)';

  /* map: {旧名: 新名}；docs 默认当前配置（组件引用只在同一配置文件内有效） */
  function applyRenameMap(map, docs) {
    const olds = Object.keys(map || {}).filter((k) => k && map[k] && k !== map[k]);
    if (!olds.length) return 0;
    olds.sort((a, b) => b.length - a.length);
    const alt = olds.map(escRe).join('|');
    const propRe = new RegExp('(^|[^\\w\\u4e00-\\u9fa5])(' + alt + ')\\.(?=' + REF_PROP + '\\b)', 'g');
    const callRe = new RegExp("(方法\\.(?:设置组件值|取组件值|删除组件|取组件|播放动画|新建组件)\\(\\s*)(['\"])(" + alt + ')\\2', 'g');
    const quoteRe = new RegExp("(['\"])(" + alt + ')\\1', 'g');
    let n = 0;
    const fix = (s) => {
      if (typeof s !== 'string' || !s) return s;
      let out = s.replace(propRe, (m, pre, name) => { n++; return pre + map[name] + '.'; });
      out = out.replace(callRe, (m, pre, q, name) => { n++; return pre + q + map[name] + q; });
      return out;
    };
    // 动作/函数代码里任何引号包裹的旧组件名也替换（自定义函数参数常见）
    const fixCode = (s) => {
      if (typeof s !== 'string' || !s) return s;
      return fix(s).replace(quoteRe, (m, q, name) => { n++; return q + map[name] + q; });
    };
    const list = docs || (store.doc() ? [store.doc()] : []);
    list.forEach((d) => {
      if (!d) return;
      (d.comps || []).forEach((c) => {
        Object.keys(c.p || {}).forEach((k) => {
          if (typeof c.p[k] === 'string') c.p[k] = fix(c.p[k]);
        });
        Object.keys(c.actions || {}).forEach((k) => { c.actions[k] = fixCode(c.actions[k]); });
        if (c.pos && c.pos.parent && map[c.pos.parent]) c.pos.parent = map[c.pos.parent];
      });
      ['funcs', 'funcExtra'].forEach((fk) => {
        Object.keys(d[fk] || {}).forEach((k) => { d[fk][k] = fixCode(d[fk][k]); });
      });
    });
    return n;
  }

  /* 只对给定组件列表做引用改名（克隆/复制时用，不入库） */
  function remapRefs(comps, map) {
    const olds = Object.keys(map || {}).filter((k) => k && map[k] && k !== map[k]);
    if (!olds.length) return 0;
    olds.sort((a, b) => b.length - a.length);
    const alt = olds.map(escRe).join('|');
    const propRe = new RegExp('(^|[^\\w\\u4e00-\\u9fa5])(' + alt + ')\\.(?=' + REF_PROP + '\\b)', 'g');
    let n = 0;
    (comps || []).forEach((c) => {
      Object.keys(c.p || {}).forEach((k) => {
        const v = c.p[k];
        if (typeof v !== 'string' || !v) return;
        c.p[k] = v.replace(propRe, (m, pre, name) => { n++; return pre + map[name] + '.'; });
      });
    });
    return n;
  }

  /* 改名并同步引用；返回最终唯一名 */
  function renameComp(c, oldName, newName) {
    if (!c) return '';
    const old = String(oldName || '').trim();
    const target = String(newName || '').trim();
    if (!target) return c.name;
    const final = store.uniqueName(target, c);
    if (final === old && c.name === old) return final;
    store.transaction(() => {
      c.name = final;
      const map = {};
      if (old) map[old] = final;
      applyRenameMap(map, [store.doc()]);
    }, '重命名组件 ' + (old || c.name) + ' → ' + final);
    return final;
  }

  /* 阵列复制：rows × cols，首格为原位，其余按间距铺开（保留给批量/脚本调用） */
  function arrayCopy(o) {
    const ids = store.selected().map((c) => c.id);
    if (!ids.length) { DC.toast('先选中要阵列的组件', 'err'); return; }
    const rows = Math.max(1, +o.rows || 1);
    const cols = Math.max(1, +o.cols || 1);
    if (rows === 1 && cols === 1) return;
    if ((rows * cols - 1) * ids.length > MAX_ARRAY_COMPS) {
      DC.toast('阵列会创建超过 ' + MAX_ARRAY_COMPS + ' 个组件，请调小行列数或减少选中', 'err');
      return;
    }
    const gx = +o.gapX || 0;
    const gy = +o.gapY || 0;
    const all = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (r === 0 && c === 0) continue;
        all.push(...cloneMany(ids, c * gx, r * gy));
      }
    }
    store.addComps(all, `阵列复制 +${all.length}`);
    DC.app.refreshAll();
    DC.toast(`阵列完成：新增 ${all.length} 个组件`, 'ok');
  }

  /* ---------- 可视化阵列工作台 ---------- */
  const MAX_ARRAY_COMPS = 2000;
  const arrayNum = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

  function slotGaps(box) {
    const slots = store.comps().filter((c) => c.type === 'slot');
    const uniq = (vals) => Array.from(new Set(vals.map((n) => Math.round(n)))).sort((a, b) => a - b);
    const minDiff = (vals) => {
      if (vals.length < 2) return null;
      let m = Infinity;
      for (let i = 1; i < vals.length; i++) {
        const diff = vals[i] - vals[i - 1];
        if (diff > 0 && diff < m) m = diff;
      }
      return Number.isFinite(m) ? m : null;
    };
    const xs = uniq(slots.map((s) => R.evalNum(s.p.x, 0, 0)));
    const ys = uniq(slots.map((s) => R.evalNum(s.p.y, 0, 0)));
    const dx = minDiff(xs), dy = minDiff(ys);
    return {
      gapX: dx === null ? null : Math.round(dx - box.w),
      gapY: dy === null ? null : Math.round(dy - box.h)
    };
  }

  function openArrayWorkbench() {
    const ids = store.selected().map((c) => c.id);
    if (!ids.length) { DC.toast('先选中要阵列的组件', 'err'); return; }
    const box = DC.interact.bounds(ids);
    if (!box) { DC.toast('选中的组件没有可用尺寸', 'err'); return; }
    /* 阵列工作台挂在画布 #stage 上：从资源页左栏工具打开时先回到设计工作区（保留左栏 tab），否则看不到面板与预览 */
    if (DC.app && DC.app.revealDesignForAdd) DC.app.revealDesignForAdd();
    const stage = document.getElementById('stage');
    if (!stage) { arrayCopy({ rows: 2, cols: 2, gapX: box.w, gapY: box.h }); return; }

    const old = document.getElementById('array-ghost');
    if (old) old.remove();

    const ghost = document.createElement('div');
    ghost.id = 'array-ghost';
    ghost.className = 'array-ghost';
    stage.appendChild(ghost);

    const panel = document.createElement('div');
    panel.className = 'array-panel';
    panel.innerHTML = '<div class="array-head"><b>阵列工作台</b><span>实时预览 · Esc 取消</span></div>';

    const mkRow = (label, node) => {
      const row = document.createElement('div');
      row.className = 'array-row';
      const l = document.createElement('label');
      l.textContent = label;
      row.appendChild(l); row.appendChild(node);
      panel.appendChild(row);
      return row;
    };
    const mkNum = (val, min) => {
      const inp = document.createElement('input');
      inp.type = 'number'; inp.value = val;
      if (min !== undefined) inp.min = min;
      inp.className = 'array-inp';
      return inp;
    };

    // 方向
    const dirRow = document.createElement('div');
    dirRow.className = 'array-dir';
    const dirs = [['right', '→ 右'], ['down', '↓ 下'], ['left', '← 左'], ['up', '↑ 上']];
    let dir = 'right';
    const dirBtns = {};
    dirs.forEach(([v, n]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = n;
      b.className = v === dir ? 'on' : '';
      b.onclick = () => {
        dir = v;
        Object.keys(dirBtns).forEach((k) => dirBtns[k].classList.toggle('on', k === v));
        paint();
      };
      dirBtns[v] = b;
      dirRow.appendChild(b);
    });
    panel.appendChild(dirRow);

    const cols = mkNum(3, 1);
    const rows = mkNum(2, 1);
    mkRow('列数（横向）', cols);
    mkRow('行数（纵向）', rows);

    const gapX = mkNum(Math.round(box.w), 0);
    const gapY = mkNum(Math.round(box.h), 0);
    mkRow('水平间距', gapX);
    mkRow('垂直间距', gapY);

    const stagX = mkNum(0);
    const stagY = mkNum(0);
    mkRow('每行错位 X', stagX);
    mkRow('每列错位 Y', stagY);

    const pivot = document.createElement('select');
    pivot.className = 'array-inp';
    [['corner', '以左上角为起点'], ['center', '围绕中心展开']].forEach(([v, n]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = n; pivot.appendChild(o);
    });
    mkRow('起点', pivot);

    const snapRow = document.createElement('div');
    snapRow.className = 'array-snap';
    const snapFit = document.createElement('button');
    snapFit.type = 'button'; snapFit.className = 'btn xs'; snapFit.textContent = '贴合自身尺寸';
    snapFit.onclick = () => {
      gapX.value = Math.round(box.w); gapY.value = Math.round(box.h);
      paint();
    };
    const snapSlot = document.createElement('button');
    snapSlot.type = 'button'; snapSlot.className = 'btn xs'; snapSlot.textContent = '按槽位间距';
    snapSlot.onclick = () => {
      const g = slotGaps(box);
      if (g.gapX === null && g.gapY === null) { DC.toast('画布里没有可参考的槽位阵列', 'err'); return; }
      if (g.gapX !== null) gapX.value = g.gapX;
      if (g.gapY !== null) gapY.value = g.gapY;
      paint();
    };
    snapRow.appendChild(snapFit); snapRow.appendChild(snapSlot);
    panel.appendChild(snapRow);

    const groupRow = document.createElement('label');
    groupRow.className = 'array-group';
    const groupChk = document.createElement('input');
    groupChk.type = 'checkbox';
    const groupName = document.createElement('input');
    groupName.type = 'text'; groupName.className = 'array-inp'; groupName.value = '阵列';
    groupRow.appendChild(groupChk);
    groupRow.appendChild(document.createTextNode(' 阵列后打组'));
    groupRow.appendChild(groupName);
    panel.appendChild(groupRow);

    const info = document.createElement('div');
    info.className = 'array-info';
    panel.appendChild(info);

    const foot = document.createElement('div');
    foot.className = 'array-foot';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'btn'; cancel.textContent = '取消';
    cancel.onclick = close;
    const apply = document.createElement('button');
    apply.type = 'button'; apply.className = 'btn primary'; apply.textContent = '生成阵列';
    apply.onclick = () => {
      const cells = compute();
      if (!cells.length) { DC.toast('行列数都为 1，不需要阵列', 'err'); return; }
      const total = cells.length * ids.length;
      if (total > MAX_ARRAY_COMPS) {
        DC.toast('阵列会创建 ' + total + ' 个组件，超过上限 ' + MAX_ARRAY_COMPS + '，请调小行列数或减少选中', 'err');
        return;
      }
      const all = [];
      cells.forEach((cell) => all.push(...cloneMany(ids, Math.round(cell.dx), Math.round(cell.dy))));
      store.addComps(all, `可视化阵列 +${all.length}`);
      if (groupChk.checked && all.length) {
        S.sel = ids.concat(all.map((c) => c.id));
        DC.app.groupSelection(groupName.value.trim() || '阵列');
      }
      close();
      DC.app.refreshAll();
      DC.toast('阵列完成：新增 ' + all.length + ' 个组件', 'ok');
    };
    foot.appendChild(cancel); foot.appendChild(apply);
    panel.appendChild(foot);
    document.body.appendChild(panel);

    function compute() {
      const cN = Math.max(1, Math.floor(arrayNum(cols.value)));
      const rN = Math.max(1, Math.floor(arrayNum(rows.value)));
      const gx = arrayNum(gapX.value), gy = arrayNum(gapY.value);
      const sx = arrayNum(stagX.value), sy = arrayNum(stagY.value);
      const signX = dir === 'left' ? -1 : 1;
      const signY = dir === 'up' ? -1 : 1;
      const cells = [];
      for (let r = 0; r < rN; r++) {
        for (let c = 0; c < cN; c++) {
          if (r === 0 && c === 0) continue;
          const dx = (c * (box.w + gx) + r * sx) * signX;
          const dy = (r * (box.h + gy) + c * sy) * signY;
          cells.push({ dx, dy, r, c });
        }
      }
      if (pivot.value === 'center' && cells.length) {
        const xs = cells.map((x) => x.dx), ys = cells.map((x) => x.dy);
        const left = Math.min(0, ...xs), right = Math.max(0, ...xs) + box.w;
        const top = Math.min(0, ...ys), bottom = Math.max(0, ...ys) + box.h;
        const shiftX = -((left + right) / 2 - box.w / 2);
        const shiftY = -((top + bottom) / 2 - box.h / 2);
        cells.forEach((x) => { x.dx += shiftX; x.dy += shiftY; });
      }
      return cells;
    }

    function paint() {
      const cells = compute();
      ghost.innerHTML = '';
      cells.forEach((cell, i) => {
        const it = document.createElement('div');
        it.className = 'ag-item';
        it.style.left = (box.x + cell.dx) + 'px';
        it.style.top = (box.y + cell.dy) + 'px';
        it.style.width = Math.max(1, box.w) + 'px';
        it.style.height = Math.max(1, box.h) + 'px';
        const tag = document.createElement('span');
        tag.textContent = String(i + 2);
        it.appendChild(tag);
        ghost.appendChild(it);
      });
      const n = Math.max(1, Math.floor(arrayNum(cols.value))) * Math.max(1, Math.floor(arrayNum(rows.value)));
      info.textContent = '共 ' + n + ' 组（含原位）· 新增 ' + Math.max(0, n - 1) * ids.length + ' 个组件';
    }

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      if (panel.isConnected) panel.remove();
      if (ghost.isConnected) ghost.remove();
    }
    document.addEventListener('keydown', onKey);
    [cols, rows, gapX, gapY, stagX, stagY].forEach((inp) => { inp.oninput = paint; });
    pivot.onchange = paint;
    paint();
  }

  function arrayDialog() {
    openArrayWorkbench();
  }

  /* 层级 */
  function bringFront() {
    const ids = S.sel.slice();
    if (!ids.length) return;
    store.transaction(() => {
      const arr = store.doc().comps;
      ids.forEach((id) => {
        const i = arr.findIndex((c) => c.id === id);
        if (i < 0) return;
        const [c] = arr.splice(i, 1);
        arr.push(c);
      });
    });
    DC.app.refreshAll();
  }
  function sendBack() {
    const ids = S.sel.slice();
    if (!ids.length) return;
    store.transaction(() => {
      const arr = store.doc().comps;
      ids.slice().reverse().forEach((id) => {
        const i = arr.findIndex((c) => c.id === id);
        if (i < 0) return;
        const [c] = arr.splice(i, 1);
        arr.unshift(c);
      });
    });
    DC.app.refreshAll();
  }
  function moveUp() {
    const id = S.sel[0];
    if (!id) return;
    const i = store.comps().findIndex((c) => c.id === id);
    if (i < 0) return;
    store.reorder(id, Math.min(store.comps().length - 1, i + 1));
    DC.app.refreshAll();
  }
  function moveDown() {
    const id = S.sel[0];
    if (!id) return;
    const i = store.comps().findIndex((c) => c.id === id);
    if (i < 0) return;
    store.reorder(id, Math.max(0, i - 1));
    DC.app.refreshAll();
  }

  /* 批量属性 */
  function setAllProp(key, val) {
    const ids = S.sel.slice();
    if (!ids.length) return;
    ids.forEach((id) => {
      const c = store.byId(id);
      if (!c) return;
      if (val === '' || val === null || val === undefined) delete c.p[key];
      else c.p[key] = val;
    });
    store.pushHistory('批量设置 ' + key);
    R.draw();
    DC.inspector.render();
    DC.autosave();
  }

  function nudgeProp(key, delta) {
    const ids = S.sel.slice();
    if (!ids.length) return;
    ids.forEach((id) => {
      const c = store.byId(id);
      if (!c) return;
      c.p[key] = R.shiftExpr(c.p[key] === undefined ? 0 : c.p[key], delta, key);
    });
    store.pushHistory('微调 ' + key);
    R.draw();
    DC.inspector.render();
    DC.autosave();
  }

  function lockSel(v) {
    if (!S.sel.length) return;
    store.transaction(() => S.sel.forEach((id) => { const c = store.byId(id); if (c) c.locked = v; }), v ? '锁定组件' : '解锁组件');
    DC.app.refreshAll();
  }
  function hideSel(v) {
    if (!S.sel.length) return;
    store.transaction(() => S.sel.forEach((id) => { const c = store.byId(id); if (c) c.p.visible = v ? 'false' : undefined; }), v ? '隐藏组件' : '显示组件');
    DC.app.refreshAll();
  }

  /* 粘贴到指定位置 */
  function pasteAt(x, y, clipGetter) {
    const raw = clipGetter && clipGetter();
    if (!raw) return;
    let arr;
    try { arr = JSON.parse(raw); } catch (e) { return; }
    if (!arr.length) return;
    let minX = Infinity, minY = Infinity;
    arr.forEach((c) => {
      const vx = R.evalNum(c.p.x, 0, 0), vy = R.evalNum(c.p.y, 0, 0);
      minX = Math.min(minX, vx); minY = Math.min(minY, vy);
    });
    const dx = x - minX, dy = y - minY;
    const byId = new Map(arr.map((c) => [c.id, c]));
    const map = {};
    const nameMap = {};
    const out = arr.map((c) => {
      const nc = JSON.parse(JSON.stringify(c));
      nc.id = store.uid('c');
      map[c.id] = nc.id;
      nc.name = store.uniqueName(c.name + '_copy');
      if (nc.name !== c.name) nameMap[c.name] = nc.name;
      nc.frozen = false;   // 粘贴出来要能直接操作
      // 父组件也在剪贴板里且坐标引用它时，父组件已平移，子组件再平移会双倍
      const par = c.parent ? byId.get(c.parent) : null;
      const follows = !!(par && (String(c.p.x).indexOf(par.name + '.x') >= 0
        || String(c.p.y).indexOf(par.name + '.y') >= 0));
      if (!follows) {
        nc.p.x = R.shiftExpr(c.p.x === undefined ? 0 : c.p.x, dx, 'x');
        nc.p.y = R.shiftExpr(c.p.y === undefined ? 0 : c.p.y, dy, 'y');
      }
      return nc;
    });
    out.forEach((c) => { if (c.parent && map[c.parent]) c.parent = map[c.parent]; });
    remapRefs(out, nameMap);
    out.forEach((c) => { if (c.pos && c.pos.parent && nameMap[c.pos.parent]) c.pos.parent = nameMap[c.pos.parent]; });
    store.addComps(out, '粘贴 ' + out.length + ' 个组件');
    DC.app.refreshAll();
  }

  /* 复制 / 粘贴样式（只复制视觉相关属性，不动位置尺寸） */
  const STYLE_KEYS = [
    'texture', 'textureHovered', 'textureWidth', 'textureHeight',
    'color', 'font', 'alpha', 'scale', 'center', 'shadow',
    'length', 'drawBackground', 'focused', 'identifier', 'text'
  ];
  let styleClip = null;

  function copyStyle(c) {
    if (!c) return;
    styleClip = {};
    STYLE_KEYS.forEach((k) => { if (c.p[k] !== undefined && c.p[k] !== '') styleClip[k] = c.p[k]; });
    if (Object.keys(styleClip).length) DC.toast('已复制样式：' + Object.keys(styleClip).slice(0, 3).join('、'), 'ok');
  }

  function pasteStyle() {
    if (!styleClip || !S.sel.length) return;
    S.sel.forEach((id) => {
      const c = store.byId(id);
      if (!c) return;
      Object.keys(styleClip).forEach((k) => { c.p[k] = styleClip[k]; });
    });
    store.pushHistory('粘贴样式');
    R.draw();
    DC.inspector.render();
    DC.autosave();
    DC.toast('样式已应用到 ' + S.sel.length + ' 个组件', 'ok');
  }

  function hasStyleClip() { return !!styleClip; }

  /* 拾色器（输入 RGBA） */
  function pickColor(c) {
    if (!c) return;
    DC.inputDialog({
      title: '组件颜色', label: 'RGBA', value: c.p.color || '255,255,255,255',
      hint: 'R,G,B,A 各 0~255，例如 255,122,69,255。纯色贴图也可以直接在「贴图」里填这四个数'
    }).then((v) => {
      if (v && /^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}/.test(v)) {
        store.setProp(c.id, 'color', v.replace(/\s/g, ''));
        DC.app.refreshAll();
      }
    });
  }

  /* ---------- 屏幕对齐 ----------
     生成「方法.取屏幕宽度/高度」表达式，跟游戏分辨率 / GUI 缩放无关，
     任何分辨率下都居中（老 wiki：取屏幕宽度可省略括号，x/y 每帧重算） */
  function scalePart(c) {
    const s = c.p.scale;
    if (s === undefined || s === '' || +s === 1) return '';
    if (R.isExpr(s)) return '*(' + String(s).trim() + ')';
    return '*' + parseFloat(s);
  }
  function screenAlign(kind, ids) {
    const list = (ids || S.sel.slice()).map((id) => store.byId(id)).filter(Boolean)
      .filter((c) => !DC.isEditorOnly(c.type));
    if (!list.length) { DC.toast('先选中要对齐屏幕的组件（编辑器专用组件除外）', 'err'); return; }
    list.forEach((c) => {
      const sp = scalePart(c);
      const W = '方法.取屏幕宽度', H = '方法.取屏幕高度';
      if (kind === 'left') c.p.x = 0;
      else if (kind === 'right') c.p.x = W + '-' + c.name + '.width' + sp;
      else if (kind === 'cx' || kind === 'both') c.p.x = W + '/2-' + c.name + '.width' + sp + '/2';
      if (kind === 'top') c.p.y = 0;
      else if (kind === 'bottom') c.p.y = H + '-' + c.name + '.height' + sp;
      else if (kind === 'cy' || kind === 'both') c.p.y = H + '/2-' + c.name + '.height' + sp + '/2';
    });
    store.pushHistory('屏幕对齐');
    R.draw();
    DC.inspector.render();
    DC.layers.render();
    DC.autosave();
    const label = { cx: '水平居中', cy: '垂直居中', both: '两向居中', left: '贴左缘', right: '贴右缘', top: '贴上缘', bottom: '贴下缘' }[kind] || kind;
    DC.toast('已' + label + ' ' + list.length + ' 个组件（引用它们的子组件会跟着走）', 'ok');
  }

  /* ---------- 屏幕锚定（九宫格 + 偏移） ----------
     用 方法.取屏幕宽度/高度 生成定位公式，任何分辨率 / GUI 缩放都准确 */
  function joinOff(base, off) {
    const n = parseFloat(off) || 0;
    if (!n) return base;
    return base + (n > 0 ? '+' : '-') + Math.abs(n);
  }
  function anchorAxisExpr(c, axis, pos, off) {
    const sp = scalePart(c);
    const name = c.name, W = '方法.取屏幕宽度', H = '方法.取屏幕高度';
    const centered = c.p && (c.p.center === true || c.p.center === 'true');
    if (axis === 'x') {
      if (pos === 'left') return String(parseFloat(off) || 0);
      // 居中文本的 x 本身就是文字中心，不能再减宽度/2
      if (pos === 'center' && c.type === 'label' && centered) return joinOff(W + '/2', off);
      if (pos === 'center') return joinOff(W + '/2-' + name + '.width' + sp + '/2', off);
      return joinOff(W + '-' + name + '.width' + sp, -off);   // right：off = 距右缘内缩
    }
    if (pos === 'top') return String(parseFloat(off) || 0);
    if (pos === 'middle') return joinOff(H + '/2-' + name + '.height' + sp + '/2', off);
    return joinOff(H + '-' + name + '.height' + sp, -off);     // bottom
  }
  function screenAnchor(c, hx, hy, dx, dy) {
    if (hx) c.p.x = anchorAxisExpr(c, 'x', hx, dx);
    if (hy) c.p.y = anchorAxisExpr(c, 'y', hy, dy);
  }

  /* ---------- 定位基准（绝对 / 父组件 / 屏幕） ----------
     编辑器便利层：按基准 + 父组件/锚点 + 偏移生成 x/y 表达式（龙核兼容）。
     状态存组件顶层 c.pos（不进 yml）；偏移从表达式尾缀实时推导，拖动后自动同步。 */
  function posRound(n) { return Math.round((parseFloat(n) || 0) * 100) / 100; }
  /* 基准 + 偏移 → 表达式片段（0 偏移不写尾巴） */
  function posJoin(base, off) {
    const n = posRound(off);
    return base + (n ? (n > 0 ? '+' : '-') + Math.abs(n) : '');
  }
  /* 把数值坐标转成「父组件.x + 偏移」，分组打组/按钮转换都用它 */
  function posMakeParent(c, parentName) {
    const par = store.byName(parentName);
    if (!c || !par) return false;
    if (R.isExpr(c.p.x) || R.isExpr(c.p.y)) return false;
    const ox = R.evalNum(c.p.x, 0, 0) - R.evalNum(par.p.x, 0, 0);
    const oy = R.evalNum(c.p.y, 0, 0) - R.evalNum(par.p.y, 0, 0);
    c.p.x = posJoin(parentName + '.x', ox);
    c.p.y = posJoin(parentName + '.y', oy);
    c.pos = { basis: 'parent', parent: parentName, ax: 'left', ay: 'top' };
    return true;
  }
  function posDefaultParent(c) {
    const d = store.doc();
    if (!d) return '';
    if (c.parent) {
      const par = store.byId(c.parent);
      // 分组也可以当坐标父级：导出时会自动展开成绝对/表达式
      if (par) return par.name;
    }
    const tex = d.comps.find((x) => x.type === 'texture' && x.id !== c.id && !DC.isEditorOnly(x.type));
    if (tex) return tex.name;
    const any = d.comps.find((x) => x.id !== c.id && x.type !== 'group' && !DC.isEditorOnly(x.type));
    return any ? any.name : '';
  }
  function posGet(c) {
    if (c.pos && c.pos.basis) return c.pos;
    const x = String(c.p.x == null ? '' : c.p.x), y = String(c.p.y == null ? '' : c.p.y);
    const screen = /方法\s*\.\s*取屏幕(宽度|高度)/.test(x + ' ' + y);
    const pm = x.match(/^([\w一-龥]+)\.x\b/);
    const parent = (!screen && pm && store.byName(pm[1])) ? pm[1] : '';
    return { basis: screen ? 'screen' : (parent ? 'parent' : 'abs'), parent: parent || posDefaultParent(c), ax: 'center', ay: 'middle' };
  }
  function posOff(expr) {
    const s = String(expr == null ? '' : expr).trim();
    if (/^-?\d+(?:\.\d+)?$/.test(s)) return parseFloat(s);
    const m = s.match(/([+-])\s*(\d+(?:\.\d+)?)\s*$/);
    return m ? parseFloat(m[1] + m[2]) : 0;
  }
  function posApply(c, st, ox, oy) {
    c.pos = { basis: st.basis, parent: st.parent || '', ax: st.ax || 'center', ay: st.ay || 'middle' };
    if (st.basis === 'parent' && st.parent) {
      c.p.x = joinOff(st.parent + '.x', posRound(ox));
      c.p.y = joinOff(st.parent + '.y', posRound(oy));
    } else if (st.basis === 'screen') {
      c.p.x = anchorAxisExpr(c, 'x', st.ax || 'center', posRound(ox));
      c.p.y = anchorAxisExpr(c, 'y', st.ay || 'middle', posRound(oy));
    } else {
      c.p.x = posRound(ox); c.p.y = posRound(oy);
    }
  }
  /* 批量定位：作用域 × 基准 × 父组件/锚点 × 偏移，一次撤销 */
  function posBatchDialog() {
    const d = store.doc();
    const compOpts = (d ? d.comps : []).filter((x) => x.type !== 'group' && !DC.isEditorOnly(x.type)).map((x) => ({ v: x.name, n: x.name }));
    const st = { basis: 'parent', parent: compOpts.length ? compOpts[0].v : '', ax: 'center', ay: 'middle', ox: 0, oy: 0 };
    DC.batch.open({
      title: '批量定位',
      hint: '给一批组件统一设置定位基准。父组件＝以某组件的 x/y 为基准加偏移；屏幕＝按游戏屏幕锚定（分辨率无关）；绝对＝直接写坐标。',
      scopeDefault: S.sel.length ? 'sel' : 'doc',
      state: st,
      config: (box, s, refresh) => {
        const mkRow = (label, node) => { const r = document.createElement('div'); r.className = 'field'; const l = document.createElement('label'); l.textContent = label; r.appendChild(l); const f = document.createElement('div'); f.className = 'fin'; f.appendChild(node); r.appendChild(f); return r; };
        const basisSel = document.createElement('select'); basisSel.className = 'select sm';
        [['parent', '父组件为基准'], ['screen', '屏幕为基准'], ['abs', '绝对坐标']].forEach(([v, n]) => { const o = document.createElement('option'); o.value = v; o.textContent = n; basisSel.appendChild(o); });
        basisSel.value = s.basis;
        const parentSel = document.createElement('select'); parentSel.className = 'select sm';
        compOpts.forEach((o) => { const op = document.createElement('option'); op.value = o.v; op.textContent = o.n; parentSel.appendChild(op); });
        parentSel.value = s.parent;
        const axSel = document.createElement('select'); axSel.className = 'select sm';
        [['left', '左缘'], ['center', '水平居中'], ['right', '右缘']].forEach(([v, n]) => { const o = document.createElement('option'); o.value = v; o.textContent = n; axSel.appendChild(o); });
        axSel.value = s.ax;
        const aySel = document.createElement('select'); aySel.className = 'select sm';
        [['top', '上缘'], ['middle', '垂直居中'], ['bottom', '下缘']].forEach(([v, n]) => { const o = document.createElement('option'); o.value = v; o.textContent = n; aySel.appendChild(o); });
        aySel.value = s.ay;
        const ox = document.createElement('input'); ox.type = 'number'; ox.value = s.ox; ox.className = 'batch-num';
        const oy = document.createElement('input'); oy.type = 'number'; oy.value = s.oy; oy.className = 'batch-num';
        const sync = () => {
          parentSel.parentNode.style.display = s.basis === 'parent' ? '' : 'none';
          axSel.parentNode.style.display = s.basis === 'screen' ? '' : 'none';
          aySel.parentNode.style.display = s.basis === 'screen' ? '' : 'none';
        };
        basisSel.onchange = () => { s.basis = basisSel.value; sync(); refresh(); };
        parentSel.onchange = () => { s.parent = parentSel.value; refresh(); };
        axSel.onchange = () => { s.ax = axSel.value; refresh(); };
        aySel.onchange = () => { s.ay = aySel.value; refresh(); };
        ox.oninput = () => { s.ox = parseFloat(ox.value) || 0; refresh(); };
        oy.oninput = () => { s.oy = parseFloat(oy.value) || 0; refresh(); };
        box.appendChild(mkRow('定位基准', basisSel));
        box.appendChild(mkRow('父组件', parentSel));
        box.appendChild(mkRow('X 锚点', axSel));
        box.appendChild(mkRow('Y 锚点', aySel));
        const offRow = document.createElement('div'); offRow.className = 'field-row';
        const fx = document.createElement('div'); fx.className = 'field'; fx.appendChild(Object.assign(document.createElement('label'), { textContent: 'X 偏移' })); const fxi = document.createElement('div'); fxi.className = 'fin'; fxi.appendChild(ox); fx.appendChild(fxi);
        const fy = document.createElement('div'); fy.className = 'field'; fy.appendChild(Object.assign(document.createElement('label'), { textContent: 'Y 偏移' })); const fyi = document.createElement('div'); fyi.className = 'fin'; fyi.appendChild(oy); fy.appendChild(fyi);
        offRow.appendChild(fx); offRow.appendChild(fy); box.appendChild(offRow);
        sync();
      },
      apply: (list, s) => { list.forEach((c) => posApply(c, s, s.ox, s.oy)); },
      label: '批量定位'
    });
  }

  function screenAnchorDialog() {
    const ids = S.sel.slice();
    if (!ids.length) { DC.toast('先选中要锚定屏幕的组件', 'err'); return; }
    DC.modal.open({
      title: '屏幕锚定 · ' + ids.length + ' 个组件',
      body: (body) => {
        body.appendChild(DC.modal.hint('选一个屏幕锚点 + 偏移像素，生成 方法.取屏幕宽度/高度 定位公式。任何分辨率 / GUI 缩放下位置都准确，编辑器画布尺寸不再影响摆放。'));
        const mkInp = (label, val, tip) => {
          const lb = document.createElement('label');
          lb.className = 'kv';
          lb.style.marginTop = '2px';
          const inp = document.createElement('input');
          inp.type = 'number'; inp.value = val;
          inp.style.cssText = 'width:76px;height:25px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);color:var(--text);font-size:11.5px;outline:none';
          if (tip) inp.dataset.tip = tip;
          lb.appendChild(document.createTextNode(label));
          lb.appendChild(inp);
          body.appendChild(lb);
          return inp;
        };
        const dxInp = mkInp('水平偏移（右/中：右正左负）', 10);
        const dyInp = mkInp('垂直偏移（下/中：下正上负）', 10);

        const grid = document.createElement('div');
        grid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0 4px';
        const cells = [
          ['左上', 'left', 'top'], ['上中', 'center', 'top'], ['右上', 'right', 'top'],
          ['左中', 'left', 'middle'], ['正中', 'center', 'middle'], ['右中', 'right', 'middle'],
          ['左下', 'left', 'bottom'], ['下中', 'center', 'bottom'], ['右下', 'right', 'bottom']
        ];
        cells.forEach(([n, hx, hy]) => {
          const b = document.createElement('button');
          b.className = 'btn xs' + (n === '右下' || n === '右上' ? ' primary' : '');
          b.textContent = n;
          b.onclick = () => apply(hx, hy);
          grid.appendChild(b);
        });
        body.appendChild(grid);

        const quick = document.createElement('div');
        quick.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-top:2px';
        [['原版血量上方（底部居中）', 'center', 'bottom', 0, 39],
         ['原版快捷栏上方（底部居中）', 'center', 'bottom', 0, 22]].forEach(([n, hx, hy, qdx, qdy]) => {
          const b = document.createElement('button');
          b.className = 'btn xs';
          b.textContent = n;
          b.onclick = () => { dxInp.value = qdx; dyInp.value = qdy; apply(hx, hy); };
          quick.appendChild(b);
        });
        body.appendChild(quick);

        const note = h('div', 'code-note');
        note.style.marginTop = '8px';
        note.innerHTML = '「原版血量上方」= 距底 39px（MC 血量行固定位置）。偏移填负数往相反方向挪。'
          + '<br>锚定后<b>直接拖拽组件</b>也行——会自动改写公式里的偏移数字（拖拽提示上会显示「距右 / 距底」），公式结构保持干净。';
        body.appendChild(note);

        function apply(hx, hy) {
          const dx = dxInp.value, dy = dyInp.value;
          let n = 0;
          ids.forEach((id) => {
            const c = store.byId(id);
            if (!c || DC.isEditorOnly(c.type)) return;
            screenAnchor(c, hx, hy, dx, dy);
            n++;
          });
          store.pushHistory('屏幕锚定');
          DC.modal.close();
          DC.app.refreshAll();
          DC.toast('已锚定到屏幕 ' + n + ' 个组件', 'ok');
        }
      }
    });
  }

  /* 冻结：画布上点不到也框选不到，只能从图层面板选中 */
  function freezeSel(v) {
    if (!S.sel.length) { DC.toast('先选中组件', 'err'); return; }
    const ids = S.sel.slice();
    store.transaction(() => {
      ids.forEach((id) => {
        const c = store.byId(id);
        if (c) c.frozen = !!v;
      });
    }, v ? '冻结 ' + ids.length + ' 个组件' : '解冻 ' + ids.length + ' 个组件');
    // 冻完把自己从选中里摘掉，免得手柄还挂在一个点不到的组件上
    if (v) S.sel = [];
    DC.app.refreshAll();
    DC.toast(v ? '已冻结 ' + ids.length + ' 个组件，画布上点不到，可在右侧图层里选' : '已解冻', 'ok');
  }

  /* 批量重命名：统一前缀 + 顺序编号，带实时预览 */
  function batchRename(ids) {
    const list = (ids || S.sel).filter((id) => store.byId(id));
    if (list.length < 2) { DC.toast('至少选中 2 个组件才用得上批量改名', 'err'); return; }
    const first = store.byId(list[0]);
    const guess = String(first.name || '组件').replace(/[\d_\-\s]+$/g, '') || '组件';

    DC.modal.open({
      title: '批量重命名 · ' + list.length + ' 个组件',
      body: (body) => {
        body.appendChild(DC.modal.hint('按下面的规则统一改名。名字会按当前图层次序编号。'));

        const rowA = document.createElement('div');
        rowA.className = 'kv';
        const l1 = document.createElement('label');
        l1.textContent = '前缀';
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.value = guess;
        rowA.appendChild(l1);
        rowA.appendChild(inp);
        body.appendChild(rowA);

        const rowB = document.createElement('div');
        rowB.className = 'kv';
        rowB.style.marginTop = '5px';
        const l2 = document.createElement('label');
        l2.textContent = '起始编号';
        const num = document.createElement('input');
        num.type = 'number';
        num.value = '1';
        num.min = '0';
        rowB.appendChild(l2);
        rowB.appendChild(num);

        const sep = document.createElement('select');
        sep.style.cssText = 'flex:0 0 64px;height:25px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);color:var(--text-dim);font-size:11px;outline:none';
        sep.innerHTML = '<option value="">不加</option><option value="_">_</option><option value="-">-</option>';
        rowB.appendChild(sep);
        body.appendChild(rowB);

        const preview = document.createElement('div');
        preview.className = 'rn-preview';
        body.appendChild(preview);

        const pad = document.createElement('label');
        pad.className = 'chk';
        pad.style.marginTop = '6px';
        pad.innerHTML = '<input type="checkbox" id="rn-pad"> 编号补零到两位（01 / 02）';
        body.appendChild(pad);

        function pickSep() { return sep.value; }

        function paint() {
          const p = inp.value.trim() || '组件';
          const s0 = parseInt(num.value, 10);
          const start = Number.isFinite(s0) ? s0 : 1;
          const usePad = document.getElementById('rn-pad').checked;
          preview.innerHTML = '';
          const head = document.createElement('div');
          head.className = 'rn-head';
          head.textContent = '预览（前 4 个）';
          preview.appendChild(head);
          list.slice(0, 4).forEach((id, i) => {
            const n = start + i;
            const numStr = usePad ? String(n).padStart(2, '0') : String(n);
            const row = document.createElement('div');
            row.className = 'rn-row';
            const oldSpan = document.createElement('span');
            oldSpan.className = 'rn-old';
            oldSpan.textContent = (store.byId(id) || {}).name || '';
            const arrow = document.createElement('span');
            arrow.className = 'rn-arrow';
            arrow.textContent = '→';
            const newSpan = document.createElement('span');
            newSpan.className = 'rn-new';
            newSpan.textContent = p + pickSep() + numStr;
            row.appendChild(oldSpan); row.appendChild(arrow); row.appendChild(newSpan);
            preview.appendChild(row);
          });
          if (list.length > 4) {
            const more = document.createElement('div');
            more.className = 'rn-more';
            more.textContent = '…还有 ' + (list.length - 4) + ' 个';
            preview.appendChild(more);
          }
        }
        [inp, num, sep].forEach((el) => el.addEventListener('input', paint));
        document.getElementById('rn-pad').addEventListener('change', paint);
        paint();

        DC.modal.open.__apply = () => {
          const p = inp.value.trim() || '组件';
          const s0 = parseInt(num.value, 10);
          const start = Number.isFinite(s0) ? s0 : 1;
          const usePad = document.getElementById('rn-pad').checked;
          let n = 0;
          store.transaction(() => {
            // 先把这批临时改成唯一名，避免新名字和还没轮到的旧名字撞车（否则会被迫加 _2）
            const temp = [];
            list.forEach((id) => {
              const c = store.byId(id);
              if (!c) return;
              temp.push({ c, old: c.name });
              c.name = '__rn_tmp_' + c.id;
            });
            const renameMap = {};
            temp.forEach(({ c, old }, i) => {
              const numStr = usePad ? String(start + i).padStart(2, '0') : String(start + i);
              c.name = store.uniqueName(p + pickSep() + numStr, c);
              if (old && old !== c.name) renameMap[old] = c.name;
              n++;
            });
            applyRenameMap(renameMap, [store.doc()]);
          }, '批量重命名 ' + n + ' 个');
          DC.modal.close();
          DC.app.refreshAll();
          DC.toast('已重命名 ' + n + ' 个组件', 'ok');
        };
      },
      footer: (foot) => {
        const c = document.createElement('button');
        c.className = 'btn';
        c.textContent = '取消';
        c.onclick = () => DC.modal.close();
        const ok = document.createElement('button');
        ok.className = 'btn primary';
        ok.textContent = '重命名';
        ok.onclick = () => { const f = DC.modal.open.__apply; if (f) f(); };
        foot.appendChild(c);
        foot.appendChild(ok);
      }
    });
  }

  /* ---------- 动画预设 ----------
     表达式基于 方法.取界面存活时间（官方示例同款写法，可带三元——官方属性表达式有先例），
     编辑器 evalNum 已支持，画布预览会真的动起来 */
  const ANIM_PRESETS = [
    { k: 'fadeIn', name: '淡入', desc: '300ms 从透明渐显', expr: { alpha: '方法.取界面存活时间/300' } },
    { k: 'scaleIn', name: '缩放入场', desc: '300ms 从 40% 弹到原大', expr: { scale: '方法.取界面存活时间<300?0.4+0.6*方法.取界面存活时间/300:1' } },
    { k: 'slideL', name: '右滑入', desc: '300ms 从右侧 30px 滑到原位', expr: { fx: '方法.取界面存活时间<300?(1-方法.取界面存活时间/300)*30:0' } },
    { k: 'slideU', name: '下滑入', desc: '300ms 从下方 24px 滑到原位', expr: { fy: '方法.取界面存活时间<300?(1-方法.取界面存活时间/300)*24:0' } },
    { k: 'float', name: '上下浮动', desc: '持续上下漂 ±3px', expr: { fy: '方法.取界面存活时间%1600/1600*6-3' } },
    { k: 'breath', name: '呼吸闪烁', desc: '透明度 0.55~1 循环', expr: { alpha: '0.55+0.45*方法.取界面存活时间%1200/1200' } },
    { k: 'spin', name: '旋转展示', desc: '绕中心持续旋转', expr: { frotatez: '方法.取界面存活时间/12' } },
    {
      k: 'clear', name: '清除动画', desc: '去掉预设写入的动画字段',
      expr: null,
      apply: (c) => {
        ['alpha', 'scale', 'fx', 'fy', 'frotatez'].forEach((k) => {
          if (String(c.p[k] || '').indexOf('方法.取界面存活时间') >= 0) delete c.p[k];
        });
      }
    }
  ];

  function animPresetDialog() {
    const ids = S.sel.slice();
    if (!ids.length) { DC.toast('先选中要加动画的组件', 'err'); return; }
    DC.modal.open({
      title: '动画预设 · ' + ids.length + ' 个组件',
      body: (body) => {
        body.appendChild(DC.modal.hint('一键写入入场 / 循环动画表达式（基于 方法.取界面存活时间）。画布预览会实时动，进游戏同样生效。会覆盖组件当前对应的属性，Ctrl+Z 可撤销。'));
        const grid = document.createElement('div');
        grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-top:4px';
        ANIM_PRESETS.forEach((p) => {
          const card = document.createElement('div');
          card.style.cssText = 'border:1px solid var(--line);border-radius:8px;padding:10px 12px;cursor:pointer;background:var(--panel-2);transition:.13s';
          card.onmouseenter = () => { card.style.borderColor = 'var(--accent)'; };
          card.onmouseleave = () => { card.style.borderColor = 'var(--line)'; };
          card.innerHTML = '<div style="font-size:12.5px;font-weight:600">' + p.name + '</div>'
            + '<div style="font-size:10.5px;color:var(--text-dim);margin-top:2px">' + p.desc + '</div>';
          card.onclick = () => {
            ids.forEach((id) => {
              const c = store.byId(id);
              if (!c || DC.isEditorOnly(c.type)) return;
              if (p.apply) p.apply(c);
              else Object.keys(p.expr).forEach((k) => { c.p[k] = p.expr[k]; });
            });
            store.pushHistory('动画预设 · ' + p.name);
            DC.modal.close();
            DC.app.refreshAll();
            DC.toast('已套用「' + p.name + '」到 ' + ids.length + ' 个组件', 'ok');
          };
          grid.appendChild(card);
        });
        body.appendChild(grid);
        const tip = document.createElement('div');
        tip.className = 'code-note';
        tip.style.marginTop = '8px';
        tip.innerHTML = '写法与官方示例一致（官方淡入就是 <code>方法.取界面存活时间/700</code>）。想要别的节奏，套用后到属性面板改数字即可（300 = 300 毫秒）；「fx」按钮可插入更复杂的公式。';
        body.appendChild(tip);
      }
    });
  }

  /* O2 等间距分布：选中 ≥3 个顶层组件，按包围盒在首尾之间均匀排开 */
  function distributeSel(axis) {
    const sel = store.selected();
    if (sel.length < 3) { DC.toast('等间距分布需要选中至少 3 个组件', 'err'); return; }
    const roots = sel.filter((c) => !sel.some((p2) => p2.id === c.parent));
    if (roots.length < 3) { DC.toast('有效组件不足 3 个（嵌套子组件跟随父组件）', 'err'); return; }
    const posKey = axis === 'x' ? 'x' : 'y';
    const exprHit = roots.find((c) => R.isExpr(c.p[posKey]));
    if (exprHit) { DC.toast('「' + exprHit.name + '」的 ' + posKey.toUpperCase() + ' 是表达式，不能自动分布；请先转为数值', 'err'); return; }
    const items = roots.map((c) => ({ c, r: DC.interact.rectOf(c) }));
    items.sort((a, b) => a.r[posKey] - b.r[posKey]);
    const first = items[0].r, last = items[items.length - 1].r;
    const sizeKey = axis === 'x' ? 'w' : 'h';
    const span = (last[posKey] + last[sizeKey]) - first[posKey];
    const total = items.reduce((s, it) => s + it.r[sizeKey], 0);
    const gap = items.length > 1 ? (span - total) / (items.length - 1) : 0;
    if (gap < 0) { DC.toast('选中组件有重叠，无法等间距排开', 'err'); return; }
    store.pushHistory('等间距分布（' + (axis === 'x' ? '横' : '竖') + '）');
    let cursor = first[posKey];
    items.forEach((it) => {
      it.c.p[posKey] = Math.round(cursor);
      cursor += it.r[sizeKey] + gap;
    });
    R.draw();
    DC.app.refreshAll();
    DC.autosave();
    DC.toast('已按' + (axis === 'x' ? '横' : '竖') + '向等间距排开 ' + items.length + ' 个组件（间距 ' + Math.round(gap) + 'px）', 'ok');
  }

  DC.ops = {
    cloneMany, arrayCopy, arrayDialog, openArrayWorkbench, bringFront, sendBack, moveUp, moveDown,
    setAllProp, nudgeProp, lockSel, hideSel, pasteAt, freezeSel, batchRename,
    copyStyle, pasteStyle, hasStyleClip, pickColor, screenAlign, animPresetDialog, ANIM_PRESETS,
    screenAnchorDialog, anchorAxisExpr,
    posGet, posApply, posOff, posDefaultParent, posBatchDialog, posJoin, posMakeParent,
    applyRenameMap, remapRefs, renameComp, distributeSel
  };
})();
