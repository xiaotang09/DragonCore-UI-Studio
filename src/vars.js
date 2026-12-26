/* ===========================================================
   vars.js — 变量与引用管理器（簇14）
   纯分析 + 跨界面重命名：扫描不改工程数据；重命名走 store.transaction 一次提交。
   扫描范围：comps 的 actions / texts / text / tip / 表达式字段 + doc.funcs / funcExtra。
   变量形态（对齐官方 wiki「变量」页与官方样例）：
   - 方法.设置变量值('X', …)   写入
   - 方法.删除变量('X')        删除
   - 方法.取变量('X') / {X} / $X   读取
   - 方法.更新变量值('X','Y')  向服务端刷新缓存（读之前必须刷新过，否则一直空）
   {data} / {index} 是 foreach 内部占位，不算变量。
   =========================================================== */
(function () {
  const DC = window.DC;
  const store = DC.store;
  const safeEl = (tag, cls, text) => {
    if (DC.domSafe && DC.domSafe.el) return DC.domSafe.el(tag, cls, text);
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };

  const EXPR_KEYS = ['x', 'y', 'width', 'height', 'scale', 'alpha', 'visible', 'enable',
    'fscale', 'fx', 'fy', 'frotatex', 'frotatey', 'frotatez',
    'texture', 'textureHovered', 'text', 'texts',
    'limitX', 'limitY', 'limitWidth', 'limitHeight',
    'minDistanceX', 'maxDistanceX', 'minDistanceY', 'maxDistanceY', 'distanceX', 'distanceY'];
  const NAME_OK = /^[A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*$/;
  /* foreach 占位与 PAPI 原样输出不算自定义变量 */
  const PLACEHOLDER_SKIP = { data: 1, index: 1 };

  let cache = null;
  if (store && store.listen) {
    store.listen((evt) => {
      if (evt === 'doc' || evt === 'all' || evt === 'restore') cache = null;
    });
  }

  /* 扫描全项目。返回 {vars: {名: {writes/reads/dels/refreshes 引用清单 + 状态标记}}, docs}。
     结果带缓存：store 任何改动事件即失效 */
  function scanProject() {
    if (cache) return cache;
    const docs = store.docList();
    const vars = {};
    const get = (n) => (vars[n] = vars[n] || { name: n, writes: [], reads: [], dels: [], refreshes: [] });
    const scanText = (d, text, where) => {
      const s = String(text === undefined || text === null ? '' : text);
      if (!s) return;
      let m;
      const reW = /方法\s*\.\s*设置变量值\s*\(\s*['"]([^'"]+)['"]/g;
      while ((m = reW.exec(s))) get(m[1]).writes.push({ doc: d.name, docId: d.id, where });
      const reD = /方法\s*\.\s*删除变量\s*\(\s*['"]([^'"]+)['"]/g;
      while ((m = reD.exec(s))) get(m[1]).dels.push({ doc: d.name, docId: d.id, where });
      const reR = /方法\s*\.\s*取变量\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
      while ((m = reR.exec(s))) get(m[1]).reads.push({ doc: d.name, docId: d.id, where });
      const reV = /方法\s*\.\s*取变量值\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
      while ((m = reV.exec(s))) get(m[1]).reads.push({ doc: d.name, docId: d.id, where });
      const reF = /方法\s*\.\s*更新变量值\s*\(([^()]*)\)/g;
      while ((m = reF.exec(s))) {
        String(m[1]).replace(/['"]/g, '').split(/[,，]/).map((x) => x.trim()).filter(Boolean)
          .forEach((n) => { if (n) get(n).refreshes.push({ doc: d.name, docId: d.id, where }); });
      }
      const reP = /\{([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\}/g;
      while ((m = reP.exec(s))) {
        if (!PLACEHOLDER_SKIP[m[1]]) get(m[1]).reads.push({ doc: d.name, docId: d.id, where: where + ' · {占位}' });
      }
      const reDollar = /\$([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)/g;
      while ((m = reDollar.exec(s))) {
        if (!PLACEHOLDER_SKIP[m[1]]) get(m[1]).reads.push({ doc: d.name, docId: d.id, where: where + ' · $简写' });
      }
    };
    docs.forEach((d) => {
      (d.comps || []).forEach((c) => {
        Object.keys(c.actions || {}).forEach((k) => scanText(d, c.actions[k], '「' + c.name + '」的 ' + k));
        EXPR_KEYS.forEach((k) => {
          const v = c.p[k];
          if (v === undefined || v === '') return;
          if (Array.isArray(v)) v.forEach((x, i) => scanText(d, x, '「' + c.name + '」的 ' + k + '[' + i + ']'));
          else scanText(d, v, '「' + c.name + '」的 ' + k);
        });
      });
      Object.keys(d.funcs || {}).forEach((k) => scanText(d, d.funcs[k], 'Functions.' + k));
      Object.keys(d.funcExtra || {}).forEach((k) => scanText(d, d.funcExtra[k], 'Functions.' + k));
    });
    Object.keys(vars).forEach((n) => {
      const v = vars[n];
      v.written = v.writes.length > 0;
      v.read = v.reads.length > 0;
      v.refreshed = v.refreshes.length > 0;
      v.writeOnly = v.written && !v.read && !v.refreshed && !v.dels.length;   // 只写不读
      v.readNoSource = v.read && !v.written && !v.refreshed;                   // 只读、没写入也没刷新 → 游戏里一直空
    });
    cache = { vars, docs };
    return cache;
  }

  /* 概览（发布检查面板用） */
  function stats() {
    const sc = scanProject();
    const all = Object.values(sc.vars);
    return {
      total: all.length,
      readNoSource: all.filter((v) => v.readNoSource).length,
      writeOnly: all.filter((v) => v.writeOnly).length
    };
  }

  /* 引用行点击跳转：找引用所在界面的同名组件（找不到就只切界面） */
  function jumpRef(ref) {
    if (!DC.findReplace || !DC.findReplace.jumpTo) return;
    const doc = store.docList().find((d) => d.id === ref.docId) || store.docList().find((d) => d.name === ref.doc);
    if (!doc) return;
    /* 从逻辑页 / 变量管理器点引用时，先切回设计工作区，否则选中了组件却看不到 */
    if (DC.app && DC.app.revealDesignForAdd) { try { DC.app.revealDesignForAdd(); } catch (e) { /* ignore */ } }
    let comp = null;
    const nm = /「([^」]+)」/.exec(ref.where || '');
    if (nm) comp = (doc.comps || []).find((c) => c.name === nm[1]) || null;
    DC.findReplace.jumpTo({ doc, comp });
  }

  /* 跨界面重命名变量：设置变量值/取变量/取变量值/删除变量/更新变量值 的引号实参、
     {X} 占位、$X 简写 全部同步。返回替换处数（0=没找到旧名） */
  function renameVar(oldName, newName) {
    const o = String(oldName || '').trim();
    const n = String(newName || '').trim();
    if (!o || !n || o === n) return 0;
    if (!NAME_OK.test(n)) throw new Error('新名字只能用中文/字母/数字/下划线，且不能以数字开头');
    if (n === 'data' || n === 'index') throw new Error('data / index 是 foreach 内部占位，不能用作变量名');
    let count = 0;
    /* 变量方法的引号实参替换：引号感知的括号配对扫描（支持嵌套调用，如
       设置变量值('金币', 方法.取变量('金币')+1) 里里外外都要换）。
       非变量方法只带过左括号继续往里扫，保证合并文本('金币') 这类展示文本不被误改 */
    const VAR_FN = { 设置变量值: 1, 取变量: 1, 取变量值: 1, 删除变量: 1, 更新变量值: 1 };
    const replCalls = (str) => {
      let out = '';
      let i = 0;
      while (i < str.length) {
        const rest = str.slice(i);
        const m = /方法\s*\.\s*([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*\(/.exec(rest);
        if (!m) { out += rest; break; }
        const open = i + m.index + m[0].length - 1;  // '(' 位置
        out += str.slice(i, open + 1);
        i = open + 1;
        if (!VAR_FN[m[1]]) continue;  // 非变量方法：继续往里找嵌套调用
        let depth = 1;
        let seg = '';
        while (i < str.length && depth > 0) {
          const ch = str[i];
          if (ch === '"' || ch === "'") {
            let k = i + 1, lit = '';
            while (k < str.length && str[k] !== ch) { lit += str[k]; k++; }
            if (k >= str.length) { seg += str.slice(i); i = str.length; break; }
            if (lit === o) { seg += ch + n + ch; count++; } else { seg += str.slice(i, k + 1); }
            i = k + 1;
            continue;
          }
          if (ch === '(' || ch === '{' || ch === '[') depth++;
          if (ch === ')' || ch === '}' || ch === ']') {
            depth--;
            if (depth === 0) break;
          }
          seg += ch;
          i++;
        }
        out += seg;
        if (depth === 0 && i < str.length) { out += str[i]; i++; }  // 带上配对右括号
      }
      return out;
    };
    const replPlaceholders = (str) => str
      .replace(new RegExp('\\{' + o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\}', 'g'), () => { count++; return '{' + n + '}'; })
      .replace(new RegExp('\\$' + o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w\\u4e00-\\u9fa5])', 'g'), () => { count++; return '$' + n; });
    store.transaction(() => {
      store.docList().forEach((d) => {
        (d.comps || []).forEach((c) => {
          Object.keys(c.actions || {}).forEach((k) => {
            const v = String(c.actions[k] || '');
            const nv = replPlaceholders(replCalls(v));
            if (nv !== v) { c.actions[k] = nv; }
          });
          EXPR_KEYS.forEach((k) => {
            const v = c.p[k];
            if (v === undefined || v === '') return;
            if (Array.isArray(v)) {
              c.p[k] = v.map((x) => replPlaceholders(replCalls(String(x))));
            } else {
              const nv = replPlaceholders(replCalls(String(v)));
              if (nv !== v) c.p[k] = nv;
            }
          });
        });
        Object.keys(d.funcs || {}).forEach((k) => {
          const v = String(d.funcs[k] || '');
          const nv = replPlaceholders(replCalls(v));
          if (nv !== v) d.funcs[k] = nv;
        });
        Object.keys(d.funcExtra || {}).forEach((k) => {
          const v = String(d.funcExtra[k] || '');
          const nv = replPlaceholders(replCalls(v));
          if (nv !== v) d.funcExtra[k] = nv;
        });
      });
    }, '重命名变量 ' + o + ' → ' + n);
    return count;
  }

  /* 变量清单视图：弹窗管理器与「逻辑与数据」工作台共用。
     container 内渲染 顶部统计/搜索/重新扫描 + 变量列表；数据签名未变时跳过重绘，输入搜索不会丢焦点。 */
  function renderManager(container, opts) {
    const o = opts || {};
    if (!container) return;
    const sc = scanProject();
    const names = Object.keys(sc.vars).sort((a, b) => {
      const va = sc.vars[a], vb = sc.vars[b];
      return (vb.readNoSource - va.readNoSource) || (vb.reads.length - va.reads.length) || a.localeCompare(b);
    });
    const bad = names.filter((n) => sc.vars[n].readNoSource).length;
    const wo = names.filter((n) => sc.vars[n].writeOnly).length;
    const sig = names.map((n) => {
      const v = sc.vars[n];
      return n + ':' + v.writes.length + ',' + v.reads.length + ',' + v.refreshes.length + ',' + v.dels.length + ',' + (v.readNoSource ? 1 : 0) + ',' + (v.writeOnly ? 1 : 0) + ','
        + [].concat(v.writes, v.reads, v.refreshes, v.dels).map((r) => (r.docId || '') + (r.where || '')).join('|');
    }).join('\n');
    if (!o.force && container.dataset.vrSig === sig && container.querySelector('.vr-top')) return;
    const oldSearch = container.querySelector('.vr-search');
    const keepQuery = o.query !== undefined ? String(o.query) : (oldSearch ? oldSearch.value : '');
    container.dataset.vrSig = sig;
    container.innerHTML = '';

    const top = document.createElement('div');
    top.className = 'vr-top';
    const sum = document.createElement('span');
    sum.className = 'vr-sum';
    sum.textContent = '共 ' + names.length + ' 个变量 · 只读没来源 ' + bad + ' · 只写不读 ' + wo;
    top.appendChild(sum);
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'vr-search';
    search.placeholder = '搜索变量名 / 界面 / 组件…';
    search.setAttribute('aria-label', '搜索变量');
    search.value = keepQuery;
    top.appendChild(search);
    const rescan = document.createElement('button');
    rescan.type = 'button'; rescan.className = 'btn xs'; rescan.textContent = '重新扫描';
    rescan.onclick = () => renderManager(container, { inModal: o.inModal, onChanged: o.onChanged, force: true });
    top.appendChild(rescan);
    container.appendChild(top);

    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.style.marginBottom = '8px';
    hint.textContent = names.length
      ? '扫描全项目的动作、文本、表达式与 Functions。点变量展开引用；点引用直接跳到对应组件并切回设计画布；每个变量右侧可一键重命名（全项目同步）。'
      : "还没有扫到任何变量。写一句 方法.设置变量值('金币', 100) 或文本里用 {金币}，再回到这里查看。";
    container.appendChild(hint);

    const list = document.createElement('div');
    list.className = 'vr-list';
    container.appendChild(list);
    const empty = document.createElement('div');
    empty.className = 'vr-empty';
    empty.textContent = '没有匹配的变量';
    empty.style.display = 'none';
    container.appendChild(empty);

    names.forEach((nm) => {
      const v = sc.vars[nm];
      const sec = document.createElement('div');
      sec.className = 'vr-var';
      const refs = [].concat(v.writes, v.reads, v.refreshes, v.dels);
      sec.dataset.q = (nm + ' ' + refs.map((r) => (r.doc || '') + ' ' + (r.where || '')).join(' ')).toLowerCase();
      const head = document.createElement('div');
      head.className = 'vr-head' + (v.readNoSource ? ' vr-bad' : '');
      const nmEl = document.createElement('b');
      nmEl.textContent = nm;
      head.appendChild(nmEl);
      const cnt = document.createElement('span');
      cnt.className = 'vr-cnt';
      cnt.textContent = '写 ' + v.writes.length + ' · 读 ' + v.reads.length + ' · 刷新 ' + v.refreshes.length + (v.dels.length ? ' · 删 ' + v.dels.length : '');
      head.appendChild(cnt);
      if (v.readNoSource) { const t = document.createElement('span'); t.className = 'vr-tag'; t.textContent = '只读没来源'; head.appendChild(t); }
      if (v.writeOnly) { const t = document.createElement('span'); t.className = 'vr-tag dim'; t.textContent = '只写不读'; head.appendChild(t); }
      const ren = document.createElement('button');
      ren.type = 'button'; ren.className = 'btn xs ghost vr-act'; ren.textContent = '重命名';
      ren.title = '全项目同步重命名「' + nm + '」';
      ren.onclick = (e) => {
        e.stopPropagation();
        renameVarPrompt(nm, () => renderManager(container, { inModal: o.inModal, onChanged: o.onChanged, force: true, query: search.value }));
      };
      head.appendChild(ren);
      head.title = '点击展开 / 收起引用清单';
      const refBox = document.createElement('div');
      refBox.className = 'vr-refs';
      refBox.style.display = 'none';
      let openState = false;
      head.onclick = () => {
        openState = !openState;
        if (openState && !refBox.childNodes.length) {
          v.writes.forEach((r) => refBox.appendChild(refRow(r, '写', 'vr-w', o.inModal)));
          v.reads.forEach((r) => refBox.appendChild(refRow(r, '读', 'vr-r', o.inModal)));
          v.refreshes.forEach((r) => refBox.appendChild(refRow(r, '刷', 'vr-f', o.inModal)));
          v.dels.forEach((r) => refBox.appendChild(refRow(r, '删', 'vr-d', o.inModal)));
        }
        refBox.style.display = openState ? 'block' : 'none';
      };
      sec.appendChild(head); sec.appendChild(refBox);
      list.appendChild(sec);
    });

    const apply = () => {
      const q = search.value.trim().toLowerCase();
      let visible = 0;
      list.querySelectorAll('.vr-var').forEach((sec) => {
        const on = !q || (sec.dataset.q || '').indexOf(q) >= 0;
        sec.style.display = on ? '' : 'none';
        if (on) visible++;
      });
      empty.style.display = visible ? 'none' : '';
    };
    search.addEventListener('input', apply);
    if (keepQuery) apply();
  }

  async function renameVarPrompt(oldName, done) {
    const old = String(oldName || '').trim();
    if (!old) return;
    const newName = await DC.inputDialog({ title: '重命名变量「' + old + '」', label: '新名字（全项目同步替换）', value: old });
    if (!newName || !String(newName).trim()) return;
    const nn = String(newName).trim();
    if (nn === old) return;
    try {
      const n = renameVar(old, nn);
      if (!n) { DC.toast('没找到引用（名字可能有转义）', 'warn'); return; }
      DC.toast('已重命名：' + old + ' → ' + nn + '（替换 ' + n + ' 处）', 'ok');
      if (typeof done === 'function') done(n);
    } catch (e) {
      DC.toast('重命名失败：' + ((e && e.message) || e), 'err');
    }
  }

  function managerDialog() {
    const names = Object.keys(scanProject().vars);
    DC.modal.open({
      title: '变量与引用 · ' + names.length + ' 个变量',
      wide: true,
      body: (body) => {
        const box = document.createElement('div');
        box.className = 'vr-modal';
        body.appendChild(box);
        renderManager(box, { inModal: true });
      },
      footer: (foot) => {
        const closeBtn = document.createElement('button');
        closeBtn.className = 'btn sm primary';
        closeBtn.textContent = '关闭';
        closeBtn.onclick = () => DC.modal.close();
        foot.appendChild(closeBtn);
      }
    });
  }

  function refRow(r, kind, cls, inModal) {
    const row = document.createElement('div');
    row.className = 'sd-file';
    const k = document.createElement('span'); k.className = 'vr-kind ' + cls; k.textContent = kind; row.appendChild(k);
    const b = document.createElement('b'); b.textContent = r.doc; row.appendChild(b);
    const w = document.createElement('span'); w.className = 'sd-dim'; w.textContent = r.where; row.appendChild(w);
    row.onclick = () => {
      if (inModal) { try { DC.modal.close(); } catch (e) { /* ignore */ } }
      jumpRef(r);
    };
    row.style.cursor = 'pointer';
    row.title = '点击跳到这个组件';
    return row;
  }

  DC.vars = { scanProject, stats, renameVar, managerDialog, jumpRef, mount: renderManager, renameVarPrompt };
})();
