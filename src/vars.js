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

  /* 管理器面板：变量清单 + 读写计数 + 状态标记 + 展开引用跳转 + 重命名 */
  function managerDialog() {
    const sc = scanProject();
    const names = Object.keys(sc.vars).sort((a, b) => {
      const va = sc.vars[a], vb = sc.vars[b];
      return (vb.readNoSource - va.readNoSource) || (vb.reads.length - va.reads.length) || a.localeCompare(b);
    });
    DC.modal.open({
      title: '变量与引用 · ' + names.length + ' 个变量',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('扫描所有 动作/文本/表达式/Functions 里的 设置变量值 / 取变量 / {占位} / $简写 / 更新变量值。点引用行跳到对应组件；「只读没来源」的变量在游戏里会一直显示空。'));
        if (!names.length) {
          body.appendChild(DC.modal.hint('还没扫到任何变量。写一句 方法.设置变量值(\'金币\', 100) 或文本里用 {金币} 再来看。'));
        }
        names.forEach((nm) => {
          const v = sc.vars[nm];
          const sec = document.createElement('div');
          sec.className = 'vr-var';
          const head = document.createElement('div');
          head.className = 'vr-head' + (v.readNoSource ? ' vr-bad' : '');
          head.appendChild(safeEl('b', '', nm));
          head.appendChild(safeEl('span', 'vr-cnt', '写 ' + v.writes.length + ' · 读 ' + v.reads.length
            + ' · 刷新 ' + v.refreshes.length + (v.dels.length ? ' · 删 ' + v.dels.length : '')));
          if (v.readNoSource) head.appendChild(safeEl('span', 'vr-tag', '只读没来源'));
          if (v.writeOnly) head.appendChild(safeEl('span', 'vr-tag dim', '只写不读'));
          head.title = '点击展开引用清单';
          const list = document.createElement('div');
          list.className = 'vr-refs';
          list.style.display = 'none';
          let openState = false;
          head.onclick = () => {
            openState = !openState;
            if (openState && !list.childNodes.length) {
              v.writes.forEach((r) => list.appendChild(refRow(r, '写', 'vr-w')));
              v.reads.forEach((r) => list.appendChild(refRow(r, '读', 'vr-r')));
              v.refreshes.forEach((r) => list.appendChild(refRow(r, '刷', 'vr-f')));
              v.dels.forEach((r) => list.appendChild(refRow(r, '删', 'vr-d')));
            }
            list.style.display = openState ? 'block' : 'none';
          };
          sec.appendChild(head);
          sec.appendChild(list);
          body.appendChild(sec);
        });
      },
      footer: (foot) => {
        const ren = document.createElement('button');
        ren.className = 'btn sm';
        ren.textContent = '重命名变量…';
        ren.onclick = async () => {
          const oldName = await DC.inputDialog({ title: '重命名变量', label: '现在的名字' });
          if (!oldName || !oldName.trim()) return;
          if (!sc.vars[oldName.trim()]) { DC.toast('没有扫到这个变量：' + oldName, 'err'); return; }
          const newName = await DC.inputDialog({ title: '重命名变量', label: '改成', value: oldName.trim() });
          if (!newName || !newName.trim() || newName.trim() === oldName.trim()) return;
          try {
            const n = renameVar(oldName.trim(), newName.trim());
            DC.modal.close();
            DC.toast(n ? '已替换 ' + n + ' 处引用' : '没找到引用（名字可能有转义）', n ? 'ok' : 'warn');
          } catch (e) {
            DC.toast('重命名失败：' + e.message, 'err');
          }
        };
        const closeBtn = document.createElement('button');
        closeBtn.className = 'btn sm primary';
        closeBtn.textContent = '关闭';
        closeBtn.onclick = () => DC.modal.close();
        foot.appendChild(ren);
        foot.appendChild(closeBtn);
      }
    });
  }

  function refRow(r, kind, cls) {
    const row = document.createElement('div');
    row.className = 'sd-file';
    row.appendChild(safeEl('span', 'vr-kind ' + cls, kind));
    row.appendChild(safeEl('b', '', r.doc));
    row.appendChild(safeEl('span', 'sd-dim', r.where));
    row.onclick = () => jumpRef(r);
    row.style.cursor = 'pointer';
    row.title = '点击跳转';
    return row;
  }

  DC.vars = { scanProject, stats, renameVar, managerDialog, jumpRef };
})();
