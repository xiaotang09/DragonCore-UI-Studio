/* ===========================================================
   project.js — 项目共享层：常量 / 配色 / 字体 / 共享槽位 / 函数库 / 默认设置
   常量写法：在任意表达式或文本里写 {{常量名}}，导出时按模式解析：
     literal → 直接写数值/文本
     var     → 方法.取变量('常量名')
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store;

  function newProject(name) {
    if (DC.projects && DC.projects.blankProject) return DC.projects.blankProject(name);
    return {
      name: name || '未命名项目',
      settings: { defaultCanvas: { w: 480, h: 270 }, defaultMatch: 'GuiInventory' },
      constants: [], theme: [], tokens: [], fonts: [], sharedSlots: {}, funcLib: [], textures: [],
      docs: {}, order: [], lastDocId: null
    };
  }

  function normalize(p) {
    if (DC.projects && DC.projects.normalizeProject) return DC.projects.normalizeProject(p);
    const d = newProject(p && p.name);
    if (!p || typeof p !== 'object') return d;
    Object.assign(d, p);
    return d;
  }

  if (!S.project) S.project = newProject('未命名项目');

  const get = () => {
    if (!S.project) S.project = newProject('未命名项目');
    return S.project;
  };

  const findConst = (name) => get().constants.find((c) => c.name === name) || null;
  const findColor = (name) => get().theme.find((c) => c.name === name) || null;

  // 只有这些字段允许写 方法.取变量；坐标/尺寸等数值字段必须导出字面量
  const EXPR_KEYS = new Set(['text', 'texts', 'tip', 'actions', 'Functions']);

  /* 展开 {{名字}}：eval=编辑器预览（统一用字面量），export=导出（遵守绑定模式） */
  function constExpand(text, mode, key) {
    if (typeof text !== 'string' || text.indexOf('{{') < 0) return text;
    const allowVar = key === undefined || EXPR_KEYS.has(String(key));
    let s = text;
    for (let pass = 0; pass < 6 && s.indexOf('{{') >= 0; pass++) {
      const next = s.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (m, raw) => {
        const name = String(raw).trim();
        const k = findConst(name);
        if (k) {
          const v = k.value === undefined ? '' : String(k.value);
          if (mode === 'export' && k.mode === 'var' && allowVar) return "方法.取变量('" + name + "')";
          return v;
        }
        const col = findColor(name);
        if (col) return col.code;
        const toks = get().tokens || [];
        const tk = toks.find((x) => x && x.name === name);
        if (tk) return String(tk.value === undefined ? '' : tk.value);
        return m;
      });
      if (next === s) break;
      s = next;
    }
    return s;
  }

  /* 深拷贝并替换所有字符串值（导出前调用）
     expr=true 表示当前位于 text/texts/tip/actions/Functions 等可执行表达式里 */
  function resolveDeep(v, mode, key, expr) {
    if (typeof v === 'string') return constExpand(v, mode || 'export', expr ? 'text' : key);
    if (Array.isArray(v)) return v.map((x) => resolveDeep(x, mode, key, expr));
    if (v && typeof v === 'object') {
      const o = {};
      Object.keys(v).forEach((k) => {
        const childExpr = expr || k === 'Functions' || k === 'actions';
        o[k] = resolveDeep(v[k], mode, k, childExpr);
      });
      return o;
    }
    return v;
  }

  /* 当前界面文字/动作/函数里用到的「绑定变量」常量，导出时自动注入更新调用 */
  function varConstantsUsed(d) {
    const set = new Set();
    if (!d) return [];
    const scan = (v) => {
      if (typeof v !== 'string') return;
      const re = /\{\{\s*([^{}]+?)\s*\}\}/g;
      let m;
      while ((m = re.exec(v))) {
        const c = findConst(String(m[1]).trim());
        if (c && c.mode === 'var') set.add(c.name);
      }
    };
    (d.comps || []).forEach((c) => {
      scan(c.p && c.p.text);
      const texts = c.p && c.p.texts;
      if (Array.isArray(texts)) texts.forEach(scan);
      else scan(texts);
      if (c.p && Array.isArray(c.p.tip)) c.p.tip.forEach(scan);
      Object.keys(c.actions || {}).forEach((k2) => scan(c.actions[k2]));
    });
    ['funcs', 'funcExtra'].forEach((fk) => {
      Object.keys(d[fk] || {}).forEach((k2) => scan(d[fk][k2]));
    });
    return Array.from(set);
  }

  /* 共享槽位：合并进某界面的 slotConfig（界面自己的规则优先） */
  function mergeSharedSlots(doc) {
    const shared = get().sharedSlots || {};
    if (!doc) return;
    doc.slotConfig = doc.slotConfig || {};
    Object.keys(shared).forEach((name) => {
      if (!doc.slotConfig[name]) doc.slotConfig[name] = JSON.parse(JSON.stringify(shared[name]));
    });
  }

  function applySharedSlotsToAll() {
    let n = 0;
    store.docList().forEach((d) => { mergeSharedSlots(d); n++; });
    return n;
  }

  /* 共享函数库：合并进某界面的 Functions（已有同名函数不覆盖） */
  function mergeFuncLib(doc) {
    const lib = get().funcLib || [];
    if (!doc || !lib.length) return 0;
    doc.funcs = doc.funcs || {};
    doc.funcExtra = doc.funcExtra || {};
    let n = 0;
    lib.forEach((f) => {
      if (!f.name || !String(f.code || '').trim()) return;
      if (doc.funcs[f.name] !== undefined || doc.funcExtra[f.name] !== undefined) return;
      if (DC.schema.FUNCS.includes(f.name)) doc.funcs[f.name] = f.code;
      else doc.funcExtra[f.name] = f.code;
      n++;
    });
    return n;
  }

  function applyFuncLibToAll() {
    let n = 0;
    store.docList().forEach((d) => { n += mergeFuncLib(d); });
    return n;
  }

  /* ---------------- 设置界面 ---------------- */
  const el = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const btn = (txt, cls, onClick) => {
    const b = el('button', 'btn ' + (cls || 'xs'), txt);
    b.onclick = onClick;
    return b;
  };
  const inp = (val, onInput, ph, cls) => {
    const i = el('input', cls);
    i.type = 'text';
    i.value = val === undefined || val === null ? '' : val;
    if (ph) i.placeholder = ph;
    i.addEventListener('input', () => onInput(i.value));
    return i;
  };

  function tabBar(tabs, active, onPick) {
    const bar = el('div', 'proj-tabs');
    bar.setAttribute('role', 'tablist');
    tabs.forEach((t) => {
      const b = el('button', 'proj-tab' + (t.k === active ? ' active' : ''), t.n);
      b.type = 'button';
      b.dataset.tab = t.k;
      if (t.g) {
        b.dataset.group = t.g;
        b.title = t.g;
      }
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', t.k === active ? 'true' : 'false');
      b.onclick = () => {
        Array.prototype.forEach.call(bar.children, (x) => {
          x.classList.toggle('active', x === b);
          x.setAttribute('aria-selected', x === b ? 'true' : 'false');
        });
        onPick(t.k);
      };
      bar.appendChild(b);
    });
    return bar;
  }

  function rowBox() {
    const r = el('div', 'proj-row');
    return r;
  }

  function openSettings(startTab) {
    const p = get();
    let cur = startTab || 'constants';
    const content = el('div', 'proj-content');
    const tabs = [
      { k: 'constants', n: '常量/数值表', g: '共享数据' }, { k: 'theme', n: '主题配色', g: '共享数据' },
      { k: 'fonts', n: '字体', g: '共享数据' }, { k: 'slots', n: '共享槽位', g: '共享规则' },
      { k: 'funcs', n: '共享函数', g: '共享规则' }, { k: 'defaults', n: '项目与默认', g: '项目' },
      { k: 'textures', n: '贴图素材', g: '资源' }, { k: 'library', n: '全局资源库', g: '资源' }
    ];

    /* 项目设置改动：把「修改前」的共享层压入主历史，Ctrl+Z 可撤销 */
    const sharedSnapshot = () => JSON.parse(JSON.stringify({
      name: p.name, desc: p.desc, icon: p.icon, color: p.color,
      settings: p.settings, constants: p.constants, theme: p.theme, fonts: p.fonts,
      sharedSlots: p.sharedSlots, slotRegistry: p.slotRegistry, slotScript: p.slotScript,
      funcLib: p.funcLib, textures: p.textures
    }));
    let lastShared = sharedSnapshot();
    let editingShared = null;
    const saveNoHistory = () => {
      lastShared = sharedSnapshot();
      DC['autosave']();
      try { DC.render.draw(); } catch (e) { /* ignore */ }
    };
    const save = () => {
      // 输入框已按 focus 压过「修改前」快照，连续输入不再逐字压栈
      if (!editingShared) {
        store.pushProjectHistory(lastShared, '项目设置');
        lastShared = sharedSnapshot();
      } else {
        lastShared = sharedSnapshot();
      }
      DC['autosave']();
      try { DC.render.draw(); } catch (e) { /* ignore */ }
    };
    // 输入类控件按 focus 分组：一次编辑只产生一条历史
    content.addEventListener('focusin', (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
        if (!editingShared) {
          editingShared = lastShared;
          store.pushProjectHistory(editingShared, '项目设置');
        }
      }
    });
    content.addEventListener('focusout', (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) editingShared = null;
    });

    const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    function walkExprs(fn) {
      (p.docs ? Object.keys(p.docs) : []).forEach((id) => {
        const d = p.docs[id];
        (d.comps || []).forEach((c) => {
          Object.keys(c.p || {}).forEach((k) => {
            const v = c.p[k];
            if (typeof v === 'string') c.p[k] = fn(v);
            else if (Array.isArray(v)) c.p[k] = v.map((x) => (typeof x === 'string' ? fn(x) : x));
          });
          Object.keys(c.actions || {}).forEach((k) => { c.actions[k] = fn(String(c.actions[k] || '')); });
        });
        ['funcs', 'funcExtra'].forEach((fk) => {
          Object.keys(d[fk] || {}).forEach((k) => { d[fk][k] = fn(String(d[fk][k] || '')); });
        });
      });
      (p.funcLib || []).forEach((f) => { f.code = fn(String(f.code || '')); });
    }
    function renameConstant(oldName, newName) {
      if (!oldName || !newName || oldName === newName) return 0;
      const re = new RegExp('\\{\\{\\s*' + escRe(oldName) + '\\s*\\}\\}', 'g');
      let n = 0;
      walkExprs((s) => {
        const out = s.replace(re, () => { n++; return '{{' + newName + '}}'; });
        return out;
      });
      return n;
    }
    function constRefs(name) {
      const re = new RegExp('\\{\\{\\s*' + escRe(name) + '\\s*\\}\\}', 'g');
      let n = 0;
      walkExprs((s) => { const m = s.match(re); if (m) n += m.length; return s; });
      return n;
    }

    function renderConstants() {
      content.innerHTML = '';
      content.appendChild(DC.modal.hint('在任意表达式或文本里写 {{常量名}}。字面量＝直接写数值；绑定变量＝文本/提示/动作里写成 方法.取变量(\'常量名\')，导出时自动在 Functions.open 注入 更新变量值。坐标/尺寸等数值字段始终按字面量导出。改名字会自动替换所有引用。'));
      p.constants.forEach((c, i) => {
        const r = rowBox();
        const nameInp = inp(c.name, () => {}, '名称', 'proj-inp name');
        nameInp.dataset.old = c.name;
        nameInp.addEventListener('focus', () => { nameInp.dataset.old = c.name; });
        nameInp.addEventListener('blur', () => {
          const old = nameInp.dataset.old;
          const nv = nameInp.value.trim();
          if (!nv || nv === old) { nameInp.value = old; return; }
          const n = renameConstant(old, nv);
          c.name = nv;
          save();
          renderConstants();
          if (n) DC.toast('已更新 ' + n + ' 处引用', 'ok');
        });
        r.appendChild(nameInp);
        r.appendChild(inp(c.value, (v) => { c.value = v; save(); }, '数值/表达式', 'proj-inp'));
        const refs = el('span', 'proj-dim', constRefs(c.name) + ' 处引用');
        r.appendChild(refs);
        r.appendChild(btn('复制', 'xs ghost', () => {
          try { navigator.clipboard.writeText('{{' + c.name + '}}'); DC.toast('已复制 {{' + c.name + '}}', 'ok'); } catch (e) {}
        }));
        const sel = el('select', 'proj-sel');
        [['literal', '字面量'], ['var', '绑定变量']].forEach(([v, n]) => {
          const o = el('option', null, n); o.value = v; sel.appendChild(o);
        });
        sel.value = c.mode;
        sel.onchange = () => { c.mode = sel.value; save(); };
        r.appendChild(sel);
        r.appendChild(btn('删除', 'xs ghost', async () => {
          const ok = await DC.confirm('删除常量「' + c.name + '」？\n\n引用它的表达式会变成未解析的 {{' + c.name + '}}。', { danger: true, okText: '删除' });
          if (!ok) return;
          p.constants.splice(i, 1); save(); renderConstants();
        }));
        content.appendChild(r);
      });
      content.appendChild(btn('+ 新增常量', 'sm primary', () => {
        p.constants.push({ id: 'k' + Date.now(), name: '常量' + (p.constants.length + 1), value: '0', mode: 'literal', desc: '' });
        save(); renderConstants();
      }));
    }

    const rgbaCss = (v) => {
      const m = String(v === undefined || v === null ? '' : v).trim().match(/^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(\d{1,3}))?$/);
      if (!m) return '';
      return 'rgba(' + m[1] + ',' + m[2] + ',' + m[3] + ',' + (m[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(m[4]) / 255))) + ')';
    };
    /* v1.0.0 F-04：设计令牌改值时，按需同步所有「值等于旧值」的字体/颜色字段（一次事务、可撤销） */
    const propagateToken = (oldVal, newVal, tname) => {
      const docs = (S.order || []).map((id) => S.docs[id]).filter(Boolean);
      let n = 0;
      if (!oldVal || oldVal === newVal) return 0;
      store.transaction(() => {
        docs.forEach((d) => {
          ['bgAsset', 'refAsset'].forEach((k) => { if (typeof d[k] === 'string' && d[k].trim() === oldVal.trim()) { d[k] = newVal; n++; } });
          (d.comps || []).forEach((c) => {
            if (!c || !c.p) return;
            ['color', 'texture', 'textureHovered', 'bgAsset', 'refAsset'].forEach((k) => {
              const v = c.p[k];
              if (typeof v === 'string' && v.trim() === oldVal.trim()) { c.p[k] = newVal; n++; }
            });
          });
        });
      }, '设计令牌「' + tname + '」改值同步 ' + n + ' 处');
      if (n) {
        try { DC.store.invalidateDocPool(); } catch (e) { /* ignore */ }
        if (DC.app && DC.app.refreshAll) DC.app.refreshAll();
        if (DC.autosave) DC.autosave();
      }
      return n;
    };

    function renderTheme() {
      content.innerHTML = '';
      content.appendChild(DC.modal.hint('命名颜色可写进文本/提示：{{颜色名}} → 导出为 § 颜色码。'));
      p.theme.forEach((c, i) => {
        const r = rowBox();
        r.appendChild(inp(c.name, (v) => { c.name = v; save(); }, '颜色名', 'proj-inp name'));
        r.appendChild(inp(c.code, (v) => { c.code = v; save(); }, '§c', 'proj-inp'));
        const sw = el('span', 'proj-swatch');
        sw.style.background = mcHex(c.code) || 'transparent';
        r.appendChild(sw);
        r.appendChild(btn('删除', 'xs ghost', async () => {
          const ok = await DC.confirm('删除命名颜色「' + c.name + '」？', { danger: true, okText: '删除' });
          if (!ok) return;
          p.theme.splice(i, 1); save(); renderTheme();
        }));
        content.appendChild(r);
      });
      content.appendChild(btn('+ 新增颜色', 'sm primary', () => {
        p.theme.push({ id: 't' + Date.now(), name: '颜色' + (p.theme.length + 1), code: '§f' });
        save(); renderTheme();
      }));

      /* ---- v1.0.0 F-04 项目设计令牌 ---- */
      content.appendChild(el('h4', 'proj-sec-title', '设计令牌（可复用于任意字段）'));
      content.appendChild(DC.modal.hint('在任意字段写 {{令牌名}}（如 color 填 {{主色}}、width 填 {{按钮宽}}）：编辑器预览与导出都会替换成下面的值；改令牌值时可同步更新所有同值字段。'));
      if (!Array.isArray(p.tokens)) p.tokens = [];
      p.tokens.forEach((tk, i) => {
        const r = rowBox();
        r.appendChild(inp(tk.name || '', (v) => { tk.name = String(v || '').trim(); save(); }, '令牌名', 'proj-inp name'));
        const kindSel = el('select', 'select sm');
        [['color', '颜色 RGBA'], ['size', '尺寸 px'], ['radius', '圆角 px']].forEach(([v, n]) => {
          const o = el('option', null, n); o.value = v; kindSel.appendChild(o);
        });
        kindSel.value = tk.kind || 'color';
        kindSel.onchange = () => { tk.kind = kindSel.value; save(); renderTheme(); };
        r.appendChild(kindSel);
        const oldVal = String(tk.value === undefined ? '' : tk.value);
        const valInp = inp(oldVal, async (v) => {
          const nv = String(v === undefined ? '' : v).trim();
          tk.value = nv;
          save();
          if (oldVal && nv !== oldVal) {
            const okSync = await DC.confirm('设计令牌「' + (tk.name || '未命名') + '」从 ' + oldVal + ' 改为 ' + nv + '。\n\n是否同时把所有组件里值等于旧值的颜色 / 贴图字段一起更新？（写 {{' + (tk.name || '令牌') + '}} 的字段本来就会自动生效）', { okText: '同步更新同值字段' });
            if (okSync) {
              const n = propagateToken(oldVal, nv, tk.name || '未命名');
              DC.toast(n ? '已同步更新 ' + n + ' 处同值字段' : '没有找到值等于旧值的字段（引用 {{令牌}} 的仍会自动生效）', 'ok');
            }
            renderTheme();
          }
        }, tk.kind === 'color' ? '255,122,69,255' : '16', 'proj-inp');
        r.appendChild(valInp);
        if ((tk.kind || 'color') === 'color') {
          const sw = el('span', 'proj-swatch');
          sw.style.background = rgbaCss(tk.value) || 'transparent';
          r.appendChild(sw);
        }
        r.appendChild(btn('删除', 'xs ghost', async () => {
          const okd = await DC.confirm('删除设计令牌「' + (tk.name || '未命名') + '」？已写 {{' + (tk.name || '令牌') + '}} 的字段将不再替换。', { danger: true, okText: '删除' });
          if (!okd) return;
          p.tokens.splice(i, 1); save(); renderTheme();
        }));
        content.appendChild(r);
      });
      content.appendChild(btn('+ 新增令牌', 'sm primary', () => {
        if (!Array.isArray(p.tokens)) p.tokens = [];
        p.tokens.push({ id: 'tk' + Date.now(), name: '令牌' + (p.tokens.length + 1), kind: 'color', value: '255,122,69,255' });
        save(); renderTheme();
      }));
    }

    function renderFonts() {
      content.innerHTML = '';
      content.appendChild(DC.modal.hint('字体文件放素材库后，在「字体」里登记为项目共享资源；文字组件的 font 字段填文件名即可。'));
      const fonts = (DC.assets && DC.assets.list ? DC.assets.list() : []).filter((a) => a.font);
      const box = el('div', 'proj-list');
      if (!fonts.length) box.appendChild(el('div', 'code-note', '素材库里没有字体文件。到左侧「素材」页导入 .ttf / .otf。'));
      fonts.forEach((a) => {
        const r = el('div', 'proj-row');
        r.appendChild(el('span', 'proj-path', a.path));
        const has = p.fonts.indexOf(a.path) >= 0;
        r.appendChild(btn(has ? '已共享' : '加入共享', 'xs ' + (has ? 'ghost' : 'primary'), () => {
          if (has) p.fonts = p.fonts.filter((x) => x !== a.path);
          else p.fonts.push(a.path);
          save(); renderFonts();
        }));
        r.appendChild(btn('应用到选中文本', 'xs', () => {
          const sel = store.selected().filter((c) => c.type === 'label' || c.type === 'textbox');
          if (!sel.length) { DC.toast('先选中文本或输入框组件', 'err'); return; }
          store.pushHistory('应用字体');
          sel.forEach((c) => { c.p.font = a.path; });
          try { DC.render.draw(); } catch (e) {}
          saveNoHistory();
          DC.toast('已应用到 ' + sel.length + ' 个组件', 'ok');
        }));
        box.appendChild(r);
      });
      content.appendChild(box);
    }

    function renderSlots() {
      content.innerHTML = '';
      content.appendChild(DC.modal.hint('共享槽位规则会导出到 SlotConfig.yml，并自动合并进所有界面。字段语义与官方 SlotConfig 一致。'));
      const names = Object.keys(p.sharedSlots || {});
      const box = el('div', 'proj-list');
      if (!names.length) box.appendChild(el('div', 'code-note', '还没有共享槽位规则。可从当前界面导入，或到「工具 → SlotConfig」逐条编辑界面规则。'));
      names.forEach((n) => {
        const r = el('div', 'proj-row');
        r.appendChild(el('span', 'proj-path', n));
        const lim = (p.sharedSlots[n] && p.sharedSlots[n].limit) || [];
        r.appendChild(el('span', 'proj-dim', lim.join(' / ') || '无限制'));
        r.appendChild(btn('编辑', 'xs', () => editSharedSlot(n)));
        r.appendChild(btn('删除', 'xs ghost', async () => {
          const ok = await DC.confirm('删除共享槽位规则「' + n + '」？\n\n已合并到界面的规则不会被撤销。', { danger: true, okText: '删除' });
          if (!ok) return;
          delete p.sharedSlots[n]; save(); renderSlots();
        }));
        box.appendChild(r);
      });
      content.appendChild(box);
      const r = el('div', 'proj-row');
      r.appendChild(btn('从当前界面导入全部', 'sm', () => {
        const d = store.doc();
        if (!d) return;
        p.sharedSlots = p.sharedSlots || {};
        Object.keys(d.slotConfig || {}).forEach((n) => { p.sharedSlots[n] = JSON.parse(JSON.stringify(d.slotConfig[n])); });
        save(); renderSlots();
        DC.toast('已导入 ' + Object.keys(d.slotConfig || {}).length + ' 条槽位规则', 'ok');
      }));
      r.appendChild(btn('应用到全部界面', 'sm primary', () => {
        store.pushHistory('应用共享槽位');
        const n = applySharedSlotsToAll();
        saveNoHistory(); DC.toast('已合并到 ' + n + ' 个界面', 'ok');
      }));
      r.appendChild(btn('清空', 'sm ghost', async () => {
        const ok = await DC.confirm('清空全部共享槽位规则？', { danger: true, okText: '清空' });
        if (!ok) return;
        p.sharedSlots = {}; save(); renderSlots();
      }));
      content.appendChild(r);
    }

    function editSharedSlot(name) {
      const rule = JSON.parse(JSON.stringify(p.sharedSlots[name] || { limit: [] }));
      DC.modal.open({
        title: '共享槽位 · ' + name,
        wide: true,
        body: (body) => {
          body.appendChild(DC.modal.hint('限制条件按官方 SlotConfig 语义：lorecontains|文本 / lore|整行 / permission|权限 / skin|皮肤。一行一条。'));
          const c1 = el('label', 'chk');
          const a1 = el('input'); a1.type = 'checkbox'; a1.checked = !!rule.attribute;
          c1.appendChild(a1); c1.appendChild(document.createTextNode(' attribute（属性槽）'));
          const c2 = el('label', 'chk');
          const a2 = el('input'); a2.type = 'checkbox'; a2.checked = !!rule.skin;
          c2.appendChild(a2); c2.appendChild(document.createTextNode(' skin（需要付费时装）'));
          body.appendChild(c1); body.appendChild(c2);
          const ta = el('textarea', 'proj-code');
          ta.style.minHeight = '120px';
          ta.value = (rule.limit || []).join('\n');
          body.appendChild(ta);
          DC.modal.open.__save = () => {
            p.sharedSlots[name] = {
              attribute: !!a1.checked,
              skin: !!a2.checked,
              limit: ta.value.split('\n').map((x) => x.trim()).filter(Boolean)
            };
            save();
            DC.toast('已保存共享槽位规则', 'ok');
          };
        },
        footer: (foot) => {
          const ok = el('button', 'btn primary', '保存');
          ok.onclick = () => { DC.modal.open.__save(); DC.modal.close(); renderSlots(); };
          foot.appendChild(ok);
        }
      });
    }

    function renderFuncs() {
      content.innerHTML = '';
      content.appendChild(DC.modal.hint('共享函数会合并进所有界面的 Functions（已有同名函数不覆盖）。常用于刷新变量、公共工具函数。'));
      p.funcLib.forEach((f, i) => {
        const r = el('div', 'proj-func');
        r.appendChild(inp(f.name, (v) => { f.name = v; save(); }, '函数名', 'proj-inp name'));
        const ta = el('textarea', 'proj-code');
        ta.value = f.code || '';
        ta.placeholder = '方法.设置变量值(\'x\',1)';
        ta.addEventListener('input', () => { f.code = ta.value; save(); });
        r.appendChild(ta);
        const bar = el('div', 'proj-row');
        bar.appendChild(btn('插入当前界面', 'xs', () => {
          const d = store.doc();
          if (!d) return;
          store.pushHistory('插入共享函数');
          if (DC.schema.FUNCS.includes(f.name)) d.funcs[f.name] = f.code;
          else d.funcExtra[f.name] = f.code;
          saveNoHistory();
          DC.toast('已插入「' + f.name + '」', 'ok');
        }));
        bar.appendChild(btn('删除', 'xs ghost', async () => {
          const ok = await DC.confirm('删除共享函数「' + f.name + '」？', { danger: true, okText: '删除' });
          if (!ok) return;
          p.funcLib.splice(i, 1); save(); renderFuncs();
        }));
        r.appendChild(bar);
        content.appendChild(r);
      });
      const r = el('div', 'proj-row');
      r.appendChild(btn('+ 新增函数', 'sm primary', () => {
        p.funcLib.push({ id: 'f' + Date.now(), name: '公共函数' + (p.funcLib.length + 1), code: '' });
        save(); renderFuncs();
      }));
      r.appendChild(btn('应用到当前界面', 'sm', () => {
        const d = store.doc();
        if (!d) return;
        store.pushHistory('应用共享函数');
        const n = mergeFuncLib(d);
        saveNoHistory(); DC.toast('已写入 ' + n + ' 个函数', 'ok');
      }));
      r.appendChild(btn('应用到全部界面', 'sm primary', () => {
        store.pushHistory('应用共享函数');
        const n = applyFuncLibToAll();
        saveNoHistory(); DC.toast('已写入 ' + n + ' 个函数', 'ok');
      }));
      content.appendChild(r);
    }

    function renderDefaults() {
      content.innerHTML = '';
      content.appendChild(DC.modal.hint('新建界面时使用的默认画布尺寸与 match。'));
      const r1 = el('div', 'proj-row');
      r1.appendChild(el('span', 'proj-lab', '项目名'));
      r1.appendChild(inp(p.name, (v) => { p.name = v; save(); }, '', 'proj-inp'));
      content.appendChild(r1);
      const r2 = el('div', 'proj-row');
      r2.appendChild(el('span', 'proj-lab', '默认画布'));
      r2.appendChild(inp(p.settings.defaultCanvas.w, (v) => { p.settings.defaultCanvas.w = +v || 480; save(); }, '宽', 'proj-inp sm'));
      r2.appendChild(el('span', 'proj-dim', '×'));
      r2.appendChild(inp(p.settings.defaultCanvas.h, (v) => { p.settings.defaultCanvas.h = +v || 270; save(); }, '高', 'proj-inp sm'));
      content.appendChild(r2);
      const r3 = el('div', 'proj-row');
      r3.appendChild(el('span', 'proj-lab', '默认 match'));
      const sel = el('select', 'proj-sel');
      (DC.schema.MATCH_PRESETS || []).forEach((m) => {
        const o = el('option', null, m.n); o.value = m.v; sel.appendChild(o);
      });
      if (!(DC.schema.MATCH_PRESETS || []).some((m) => m.v === p.settings.defaultMatch)) {
        const o = el('option', null, p.settings.defaultMatch); o.value = p.settings.defaultMatch; sel.appendChild(o);
      }
      sel.value = p.settings.defaultMatch;
      sel.onchange = () => { p.settings.defaultMatch = sel.value; save(); };
      r3.appendChild(sel);
      content.appendChild(r3);
      // 兼容模式（老版本保护）：未实测触发器/动作（Functions.sub_close / actions.all）按错误阻断导出
      const r4 = el('div', 'proj-row');
      r4.appendChild(el('span', 'proj-lab', '兼容模式'));
      const chkLab = el('label', 'chk');
      const chk = el('input');
      chk.type = 'checkbox';
      chk.checked = p.settings.legacySafeMode === true;
      chk.onchange = () => { p.settings.legacySafeMode = chk.checked; save(); };
      chkLab.appendChild(chk);
      chkLab.appendChild(document.createTextNode(' 老版本龙核保护：用到未实测触发器/动作（Functions.sub_close、actions.all）时按错误阻断导出，默认只提醒'));
      r4.appendChild(chkLab);
      content.appendChild(r4);
      // 参数签名检查（簇10）：方法实参个数少于官方 wiki 快照时 lint 提醒
      const r5 = el('div', 'proj-row');
      r5.appendChild(el('span', 'proj-lab', '参数检查'));
      const chk5Lab = el('label', 'chk');
      const chk5 = el('input');
      chk5.type = 'checkbox';
      chk5.checked = p.settings.paramSigLint !== false;
      chk5.onchange = () => { p.settings.paramSigLint = chk5.checked; save(); };
      chk5Lab.appendChild(chk5);
      chk5Lab.appendChild(document.createTextNode(' 方法实参个数少于官方 wiki 快照时提醒（个别方法有可选参数属正常；默认开）'));
      r5.appendChild(chk5Lab);
      content.appendChild(r5);

      const bar = el('div', 'proj-row');
      bar.appendChild(btn('导出共享层模板', 'sm', () => {
        const tpl = {
          v: 1,
          name: p.name,
          settings: { defaultCanvas: p.settings.defaultCanvas, defaultMatch: p.settings.defaultMatch },
          constants: p.constants, theme: p.theme, fonts: p.fonts,
          sharedSlots: p.sharedSlots, slotRegistry: p.slotRegistry, slotScript: p.slotScript,
          funcLib: p.funcLib, textures: p.textures
        };
        const name = String(p.name || '项目').replace(/[\\/:*?"<>|]/g, '_') + '-共享层.json';
        if (window.electronAPI && window.electronAPI.saveFile) {
          window.electronAPI.saveFile({ title: '导出共享层模板', defaultPath: name, content: JSON.stringify(tpl, null, 1), filters: [{ name: '共享层模板', extensions: ['json'] }] })
            .then((r) => { if (r.ok) DC.toast('已导出共享层模板', 'ok'); });
        } else {
          try { DC.io.download(name, JSON.stringify(tpl, null, 1), 'application/json'); DC.toast('已导出共享层模板', 'ok'); } catch (e) {}
        }
      }));
      bar.appendChild(btn('导入共享层模板', 'sm', () => {
        const file = el('input'); file.type = 'file'; file.accept = '.json';
        file.onchange = async () => {
          const f = (file.files || [])[0];
          if (!f) return;
          try {
            const t = JSON.parse(await f.text());
            if (Array.isArray(t.constants)) p.constants = t.constants;
            if (Array.isArray(t.theme)) p.theme = t.theme;
            if (Array.isArray(t.fonts)) p.fonts = t.fonts;
            if (t.sharedSlots) p.sharedSlots = Object.assign({}, p.sharedSlots, t.sharedSlots);
            if (Array.isArray(t.funcLib)) p.funcLib = t.funcLib;
            if (Array.isArray(t.textures)) p.textures = t.textures;
            if (t.settings) Object.assign(p.settings, t.settings);
            save();
            renderDefaults();
            DC.toast('共享层模板已导入', 'ok');
          } catch (e) { DC.toast('导入失败：' + e.message, 'err'); }
        };
        file.click();
      }));
      content.appendChild(bar);
    }

    function textureUsage() {
      const use = {};
      const missing = new Set();
      Object.keys(p.docs || {}).forEach((id) => {
        const d = p.docs[id];
        (d.comps || []).forEach((c) => {
          ['texture', 'textureHovered'].forEach((k) => {
            const v = c.p[k];
            if (!v || typeof v !== 'string') return;
            if (DC.assets.isColor(v) || /方法\s*\./.test(v)) return;
            use[v] = (use[v] || 0) + 1;
            if (!DC.assets.get(v)) missing.add(v);
          });
        });
      });
      return { use, missing: Array.from(missing) };
    }

    function renderTextures() {
      content.innerHTML = '';
      content.appendChild(DC.modal.hint('项目贴图素材按项目隔离，可推送到全局资源库供其它工程复用。'));
      const list = (DC.assets && DC.assets.list ? DC.assets.list() : []);
      const tu = textureUsage();
      if (tu.missing.length) {
        const warn = el('div', 'code-note warn');
        warn.style.color = 'var(--red)';
        warn.textContent = '缺失素材 ' + tu.missing.length + ' 个：' + tu.missing.slice(0, 8).join('、') + (tu.missing.length > 8 ? ' …' : '');
        content.appendChild(warn);
      }
      const box = el('div', 'proj-list');
      if (!list.length) box.appendChild(el('div', 'code-note', '素材库为空。到左侧「素材」页导入 PNG / TTF。'));
      list.slice(0, 300).forEach((a) => {
        const r = el('div', 'proj-row');
        if (!a.font) {
          const img = el('img', 'lib-thumb');
          img.src = a.dataUrl;
          r.appendChild(img);
        }
        r.appendChild(el('span', 'proj-path', a.path));
        r.appendChild(el('span', 'proj-dim', a.font ? '字体' : (a.w + '×' + a.h)));
        r.appendChild(el('span', 'proj-dim', '引用 ' + (tu.use[a.path] || 0) + ' 次'));
        r.appendChild(btn('推送', 'xs ghost', async () => {
          try {
            await DC.library.init();
            await DC.library.push([a.path]);
            DC.toast('已推送到全局资源库', 'ok');
          } catch (e) { DC.toast('推送失败：' + e.message, 'err'); }
        }));
        box.appendChild(r);
      });
      content.appendChild(box);
      const bar = el('div', 'proj-row');
      bar.appendChild(btn('导入素材…', 'sm primary', () => {
        const file = el('input'); file.type = 'file'; file.multiple = true;
        file.accept = 'image/png,image/jpeg,image/gif,image/webp,.ttf,.otf,.woff,.woff2';
        file.onchange = async () => {
          let imported = 0;
          const failed = [];
          for (const f of Array.from(file.files || [])) {
            try { await DC.assets.addFile(f); imported++; }
            catch (e) {
              failed.push(f.name);
              if (DC.diag) DC.diag.push('assets', '项目素材导入失败：' + f.name, e && e.stack);
            }
          }
          renderTextures();
          try { DC.render.draw(); }
          catch (e) { if (DC.diag) DC.diag.push('ui', '项目素材导入后重绘失败', e && e.stack); }
          if (imported) DC.toast('导入 ' + imported + ' 个素材', 'ok');
          if (failed.length) DC.toast(failed.length + ' 个素材导入失败，详见诊断', 'warn');
        };
        file.click();
      }));
      bar.appendChild(btn('推送全部到全局库', 'sm', async () => {
        if (!DC.library) return;
        await DC.library.init();
        const n = await DC.library.push(list.map((a) => a.path));
        DC.toast('已推送 ' + n + ' 个素材到全局资源库', 'ok');
        if (cur === 'library') renderLibrary();
      }));
      bar.appendChild(btn('从全局库拉取全部', 'sm', async () => {
        if (!DC.library) return;
        await DC.library.init();
        const items = DC.library.list();
        const n = await DC.library.pull(items.map((x) => x.path));
        DC.toast('已拉取 ' + n + ' 个素材', 'ok');
        renderTextures(); try { DC.render.draw(); } catch (e) {}
      }));
      content.appendChild(bar);
    }

    function renderLibrary() {
      content.innerHTML = '';
      content.appendChild(DC.modal.hint('全局资源库独立于当前项目，跨项目共享贴图 / 字体，按内容 hash 去重。资源包导出为 ZIP，可发给别人。'));
      let q = '';
      const search = el('input', 'proj-inp');
      search.placeholder = '搜索路径 / 来源项目…';
      search.addEventListener('input', () => { q = search.value.trim().toLowerCase(); paintList(); });
      content.appendChild(search);
      const box = el('div', 'proj-list');
      const paintList = () => {
        box.innerHTML = '';
        let items = DC.library ? DC.library.list() : [];
        if (q) items = items.filter((a) => (a.path + ' ' + (a.project || '') + ' ' + (a.tags || []).join(' ')).toLowerCase().indexOf(q) >= 0);
        if (!items.length) box.appendChild(el('div', 'code-note', q ? '没有匹配的素材。' : '全局库为空。先在上面的「贴图素材」里推送，或导入资源包。'));
        items.slice(0, 300).forEach((a) => {
          const r = el('div', 'proj-row');
          if (!a.font) { const img = el('img', 'lib-thumb'); img.src = a.dataUrl; r.appendChild(img); }
          r.appendChild(el('span', 'proj-path', a.path));
          r.appendChild(el('span', 'proj-dim', (a.project || '') + (a.hash ? ' · ' + a.hash.slice(0, 6) : '')));
          const tagInp = el('input', 'proj-inp sm');
          tagInp.style.flex = '0 0 88px';
          tagInp.placeholder = '标签';
          tagInp.value = (a.tags || []).join(',');
          tagInp.onchange = async () => {
            const tags = tagInp.value.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
            await DC.library.setTags(a.path, tags);
            paintList();
          };
          r.appendChild(tagInp);
          r.appendChild(btn('拉取', 'xs', async () => {
            try { await DC.library.pull([a.path]); DC.toast('已拉取 ' + a.path, 'ok'); }
            catch (e) { DC.toast('拉取失败：' + e.message, 'err'); }
          }));
          r.appendChild(btn('删除', 'xs ghost', async () => {
            const ok = await DC.confirm('从全局资源库删除「' + a.path + '」？\n\n已拉取到项目的素材不会受影响。', { danger: true, okText: '删除' });
            if (!ok) return;
            await DC.library.remove(a.path);
            paintList();
          }));
          box.appendChild(r);
        });
      };
      content.appendChild(box);
      const bar = el('div', 'proj-row');
      bar.appendChild(btn('导出资源包 ZIP', 'sm primary', async () => {
        try { await DC.library.exportZip(); } catch (e) { DC.toast('导出失败：' + e.message, 'err'); }
      }));
      bar.appendChild(btn('导入资源包…', 'sm', () => {
        const file = el('input'); file.type = 'file'; file.accept = '.zip';
        file.onchange = async () => {
          const f = (file.files || [])[0];
          if (!f) return;
          try {
            const n = await DC.library.importZip(f);
            DC.toast('已导入 ' + n + ' 个素材', 'ok');
            paintList(); try { DC.render.draw(); } catch (e) {}
          } catch (e) { DC.toast('导入失败：' + e.message, 'err'); }
        };
        file.click();
      }));
      content.appendChild(bar);
      if (DC.library) DC.library.init().then(paintList).catch(paintList);
      else paintList();
    }

    const renderers = {
      constants: renderConstants, theme: renderTheme, fonts: renderFonts, slots: renderSlots,
      funcs: renderFuncs, defaults: renderDefaults, textures: renderTextures, library: renderLibrary
    };

    // 撤销/重做后刷新当前页签（只在 restore 事件触发，避免输入时重建面板）
    const stopRestore = store.listen((evt) => {
      if (evt !== 'restore') return;
      const fn = renderers[cur];
      if (fn) { try { fn(); } catch (e) { /* ignore */ } }
    });
    DC.modal.open({
      title: '项目设置 · ' + (p.name || '未命名项目'),
      wide: true,
      onClose: () => { try { stopRestore(); } catch (e) { /* ignore */ } },
      body: (body) => {
        body.appendChild(tabBar(tabs, cur, (k) => { cur = k; renderers[k](); }));
        content.style.cssText = 'display:flex;flex-direction:column;gap:8px;min-height:300px;max-height:60vh;overflow:auto;padding:2px';
        body.appendChild(content);
        renderers[cur]();
      }
    });
  }

  const MC_HEX = {
    '0': '#000000', '1': '#0000aa', '2': '#00aa00', '3': '#00aaaa', '4': '#aa0000', '5': '#aa00aa',
    '6': '#ffaa00', '7': '#aaaaaa', '8': '#555555', '9': '#5555ff', a: '#55ff55', b: '#55ffff',
    c: '#ff5555', d: '#ff55ff', e: '#ffff55', f: '#ffffff'
  };
  function mcHex(code) {
    const m = String(code || '').match(/[§&]([0-9a-f])/i);
    return m ? MC_HEX[m[1].toLowerCase()] : null;
  }
  function mcRgb(code) {
    const hex = mcHex(code);
    if (!hex) return null;
    const n = parseInt(hex.slice(1), 16);
    return ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',255';
  }

  DC.project = {
    newProject, normalize, get, constExpand, resolveDeep, varConstantsUsed,
    mergeSharedSlots, applySharedSlotsToAll, mergeFuncLib, applyFuncLibToAll,
    openSettings, mcHex, mcRgb
  };
})();
