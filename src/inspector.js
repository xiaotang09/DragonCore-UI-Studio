/* ===========================================================
   inspector.js — 属性面板（按类型动态表单 / 文档属性 / 动作编辑）
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, R = DC.render, schema = DC.schema, assets = DC.assets;

  let root = null;
  const openState = {};
  const funcOpen = new Map();

  const $ = (id) => document.getElementById(id);
  /* 拼进 innerHTML 的动态文本（match / identifier 等，可能来自导入 YML）统一转义 */
  const escHtml = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const h = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };

  /* ---------------- 基础控件 ---------------- */
  function ruleBadge(rule) {
    if (!rule || !rule.label) return null;
    const badge = h('span', 'rule-badge', rule.label);
    badge.tabIndex = 0;
    badge.setAttribute('role', 'note');
    badge.title = rule.hint || '官方规则';
    badge.setAttribute('aria-label', rule.hint || ('官方规则：' + rule.label));
    return badge;
  }
  function row(labelText, node, hint, rule) {
    const f = h('div', 'field');
    const l = h('label', null, labelText);
    if (hint) l.title = hint;
    if (rule) {
      const labelBox = h('div', 'field-label');
      labelBox.appendChild(l);
      labelBox.appendChild(ruleBadge(rule));
      f.appendChild(labelBox);
    } else {
      f.appendChild(l);
    }
    const box = h('div', 'fin');
    box.appendChild(node);
    if (node && node.__fx) box.appendChild(node.__fx);
    if (node && node.__fxState) box.appendChild(node.__fxState);
    f.appendChild(box);
    return f;
  }
  function row2(labelA, nodeA, labelB, nodeB, rules) {
    const f = h('div', 'field-row');
    [ [labelA, nodeA], [labelB, nodeB] ].forEach(([lb, nd], i) => {
      const ff = h('div', 'field');
      const label = h('label', null, lb);
      const rule = rules && rules[i];
      if (rule) {
        const labelBox = h('div', 'field-label');
        labelBox.appendChild(label);
        labelBox.appendChild(ruleBadge(rule));
        ff.appendChild(labelBox);
      } else {
        ff.appendChild(label);
      }
      const box = h('div', 'fin'); box.appendChild(nd);
      if (nd && nd.__fx) box.appendChild(nd.__fx);
      if (nd && nd.__fxState) box.appendChild(nd.__fxState);
      ff.appendChild(box);
      f.appendChild(ff);
    });
    return f;
  }

  /* 三段式历史：focus 记下编辑前快照 → 首次输入把它入栈 → blur 把最终状态入栈。
     结果：连敲 10 个字只有 1 条历史，undo 一次正好回到动手之前 */
  function bindFieldHistory(el, label) {
    let before = null;
    el.addEventListener('focus', () => { before = store.snapshot(); });
    el.addEventListener('input', () => {
      if (before !== null) { store.pushSnapshot(before, label || '编辑属性'); before = null; }
    });
    el.addEventListener('blur', () => {
      if (before === null) store.pushHistory(label || '编辑属性');
      before = null;
    });
  }

  function inputText(val, onInput, opts) {
    opts = opts || {};
    const inp = h('input');
    inp.type = 'text';
    inp.value = val === undefined || val === null ? '' : val;
    if (opts.cls) inp.className = opts.cls;
    if (opts.placeholder) inp.placeholder = opts.placeholder;
    bindFieldHistory(inp, opts.label);
    inp.addEventListener('input', () => onInput(inp.value, inp));
    if (opts.expr && R.isExpr(val)) inp.classList.add('expr');
    if (opts.expr) inp.__fx = fxButton(inp, opts.axis);
    if (opts.expr) {
      /* C2 表达式角标：值是表达式时亮起，一眼分清「数字还是公式」，点击可转成当前数值 */
      const bd = h('span', 'fx-state', 'ƒ');
      bd.title = '当前是表达式：游戏里会按公式动态计算。点击把它转成当前数值（撤销 Ctrl+Z）';
      bd.style.display = R.isExpr(val) ? '' : 'none';
      bd.onclick = (e) => {
        e.preventDefault();
        const v = String(inp.value || '').trim();
        if (!R.isExpr(v)) return;
        const n = R.evalNum(v, store.selected()[0] || 0, NaN);
        if (!Number.isFinite(n)) { DC.toast('这个表达式算不出数值，先检查一下再转', 'err'); return; }
        inp.value = String(Math.round(n * 100) / 100);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        DC.toast('已转为数值 ' + inp.value, 'ok');
      };
      inp.addEventListener('input', () => { bd.style.display = R.isExpr(inp.value) ? '' : 'none'; });
      inp.__fxState = bd;
    }
    return inp;
  }

  /* C1 拖拽调值：在字段标签上按住左右拖（Shift ×10），或悬停滚轮 ±1。
     表达式字段自动禁用（不能把公式拖成数字），需要先点 ƒ 角标转数值。 */
  const SCRUB_FRAC = new Set(['scale', 'alpha', 'fscale']);
  function bindScrub(fieldEl, inp, opts) {
    opts = opts || {};
    const label = fieldEl.querySelector(':scope > .field-label > label') || fieldEl.querySelector(':scope > label');
    if (!label) return;
    const frac = opts.frac || SCRUB_FRAC.has(opts.key);
    const get = () => {
      if (R.isExpr(inp.value)) return null;
      const n = parseFloat(inp.value);
      return Number.isFinite(n) ? n : null;
    };
    const apply = (n) => {
      inp.value = String(n);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const stepOf = (ev) => (ev.shiftKey ? 10 : 1) * (frac ? 0.05 : 1);
    const snap = (n) => (frac ? Math.round(n * 100) / 100 : Math.round(n));
    const wheelH = (e) => {
      const base = get();
      if (base === null) return;
      e.preventDefault();
      apply(snap(base + (e.deltaY < 0 ? stepOf(e) : -stepOf(e))));
      store.pushHistory('滚轮调值 ' + (opts.key || ''));
      DC.autosave();
    };
    label.classList.add('scrubbable');
    if (!opts.noWheel) {
      label.addEventListener('wheel', wheelH, { passive: false });
      inp.addEventListener('wheel', wheelH, { passive: false });
    }
    label.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const base = get();
      if (base === null) return;   // 表达式 / 非数值：不拖
      e.preventDefault();
      const startX = e.clientX;
      const prevCursor = document.body.style.cursor;
      let moved = false;
      const move = (ev) => {
        const dx = ev.clientX - startX;
        if (!moved && Math.abs(dx) < 2) return;
        moved = true;
        apply(snap(base + dx * stepOf(ev)));
        document.body.style.cursor = 'ew-resize';
      };
      const finish = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', finish);
        document.removeEventListener('pointercancel', finish);
        document.body.style.cursor = prevCursor;
        if (moved) { store.pushHistory('拖拽调值 ' + (opts.key || '')); DC.autosave(); }
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', finish);
      document.addEventListener('pointercancel', finish);
    });
  }
  function bindScrubRow(rowEl, pairs) {
    /* pairs: [{inp, key}] 按 .field 顺序对应（row2 里两格） */
    const fs = rowEl.querySelectorAll(':scope > .field');
    pairs.forEach((p, i) => { if (fs[i]) bindScrub(fs[i], p.inp, p); });
  }

  /* fx：往输入框里插组件引用，不用记组件名 */
  function fxButton(inp, axis) {
    const b = h('button', 'fx-btn', 'fx');
    b.type = 'button';
    b.dataset.tip = '插入引用或<b>屏幕锚定</b><br>比如 <code>背包背景.x+8</code>、<code>方法.取屏幕宽度/2-宽度/2</code>';
    b.onclick = (e) => { e.preventDefault(); openFxPicker(inp, axis); };
    return b;
  }

  /* 纯函数：把值片段 token 插到 before/after 之间，按上下文补 + 运算符，
     杜绝「134方法.取屏幕宽度」「背包背景.x方法.取屏幕宽度」这类缺运算符的非法拼接。
     仅当插入点两侧都是「值结尾/值开头」时才补运算符；已有运算符或空位则不补。 */
  function spliceToken(before, token, after) {
    const b = String(before), a = String(after), t = String(token);
    const bTrim = b.replace(/\s+$/, '');
    const aTrim = a.replace(/^\s+/, '');
    const VALUE_END = /[\w\u4e00-\u9fa5.)\]]$/;
    const VALUE_START = /^[\w\u4e00-\u9fa5.(]/;
    let ins = t;
    if (VALUE_END.test(bTrim) && VALUE_START.test(t)) ins = '+' + ins;
    if (VALUE_END.test(t) && VALUE_START.test(aTrim)) ins = ins + '+';
    return b + ins + a;
  }

  function insertAt(inp, text, pos) {
    const v = String(inp.value || '');
    const at = (typeof pos === 'number' && pos >= 0) ? pos : v.length;
    const before = v.slice(0, at), after = v.slice(at);
    const merged = spliceToken(before, text, after);
    inp.value = merged;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    const caret = before.length + (merged.length - before.length - after.length);
    try { inp.focus(); inp.selectionStart = inp.selectionEnd = caret; } catch (err) { /* ignore */ }
  }

  /* 覆盖整个值（屏幕锚定用：整体定位，不是插入片段） */
  function replaceAll(inp, text) {
    inp.value = text;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    try { inp.focus(); inp.selectionStart = inp.selectionEnd = text.length; } catch (err) { /* ignore */ }
  }

  function openFxPicker(inp, axis) {
    const pos = typeof inp.selectionStart === 'number' ? inp.selectionStart : String(inp.value || '').length;
    const d = store.doc();
    const self = store.selected()[0];
    const comps = (d ? d.comps : []).filter((c) => !self || c.id !== self.id);
    DC.modal.open({
      title: axis ? '插入引用 / 屏幕锚定' : '插入引用',
      body: (body) => {
        body.appendChild(DC.modal.hint('点一项插到光标位置。龙核会在运行时按目标组件的实际值计算。'));

        /* 屏幕锚定（X/Y 输入框专用）：选一个屏幕锚点，直接替换整个值 */
        if (axis && self) {
          const sec = document.createElement('div');
          sec.style.cssText = 'border:1px solid rgba(255,122,69,.35);background:rgba(255,122,69,.06);border-radius:7px;padding:8px 9px;margin-bottom:8px';
          const title = document.createElement('div');
          title.style.cssText = 'font-size:10.5px;color:var(--accent);margin-bottom:6px;font-weight:600';
          title.textContent = '屏幕锚定 · 任何分辨率 / GUI 缩放都准确（直接替换当前值）';
          sec.appendChild(title);

          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap';
          const offInp = document.createElement('input');
          offInp.type = 'number';
          offInp.value = '0';
          offInp.title = '距边缘 / 中心的偏移像素，可负数';
          offInp.style.cssText = 'width:64px;height:24px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);color:var(--text);font-size:11px;padding:0 6px;outline:none';
          row.appendChild(document.createTextNode('偏移'));
          row.appendChild(offInp);
          const poses = axis === 'x'
            ? [['贴左缘', 'left'], ['水平居中', 'center'], ['贴右缘', 'right']]
            : [['贴上缘', 'top'], ['垂直居中', 'middle'], ['贴下缘', 'bottom']];
          poses.forEach(([n, p]) => {
            const b = document.createElement('button');
            b.className = 'btn xs' + (p === 'center' || p === 'middle' ? ' primary' : '');
            b.textContent = n;
            b.dataset.tip = '生成公式后仍可再拖拽微调（偏移会自动改写）';
            b.onclick = () => {
              const expr = DC.ops.anchorAxisExpr(self, axis, p, offInp.value || 0);
              replaceAll(inp, expr);
              DC.modal.close();
              DC.toast('已锚定：' + expr, 'ok');
            };
            row.appendChild(b);
          });
          sec.appendChild(row);
          body.appendChild(sec);
        }

        const quick = document.createElement('div');
        quick.className = 'fx-quick';
        [['w', '画布宽'], ['h', '画布高'], ['w/2', '水平居中'], ['h/2', '垂直居中'],
         ['方法.取屏幕宽度', '屏幕宽'], ['方法.取屏幕高度', '屏幕高']].forEach(([code, label]) => {
          const b = document.createElement('button');
          b.className = 'btn xs';
          b.textContent = label;
          b.dataset.tip = '<code>' + code + '</code><br>取屏幕宽度在游戏里 = 真实屏幕宽（按 GUI 缩放换算），编辑器里按画布尺寸模拟';
          b.onclick = () => { insertAt(inp, code, pos); DC.modal.close(); };
          quick.appendChild(b);
        });
        body.appendChild(quick);

        if (!comps.length) {
          body.appendChild(DC.modal.hint('画布里还没有别的组件。'));
          return;
        }

        const wrap = document.createElement('div');
        wrap.className = 'fx-list';
        comps.forEach((c) => {
          const rowEl = document.createElement('div');
          rowEl.className = 'fx-row';
          const t = schema.TYPES[c.type] || {};
          rowEl.innerHTML = '<span class="fx-ico">' + (t.icon || '▢') + '</span><span class="fx-name">'
            + String(c.name).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]))
            + '</span>'
            + '<span class="fx-type">' + (t.name || c.type) + '</span>';
          const props = document.createElement('span');
          props.className = 'fx-props';
          ['x', 'y', 'width', 'height'].forEach((k) => {
            const b = document.createElement('button');
            b.className = 'fx-prop';
            b.textContent = k === 'width' ? 'width' : k === 'height' ? 'height' : k;
            /* 组件名原样拼入即可，tooltip 渲染时统一转义 */
            b.dataset.tip = '<code>' + c.name + '.' + k + '</code>';
            b.onclick = (e) => {
              e.stopPropagation();
              insertAt(inp, c.name + '.' + k, pos);
              DC.modal.close();
            };
            props.appendChild(b);
          });
          rowEl.appendChild(props);
          wrap.appendChild(rowEl);
        });
        body.appendChild(wrap);
      }
    });
  }

  function inputNum(val, onInput, opts) {
    opts = opts || {};
    const inp = h('input');
    inp.type = 'number';
    inp.value = val === undefined || val === null ? '' : val;
    bindFieldHistory(inp, opts.label);
    inp.addEventListener('input', () => onInput(inp.value === '' ? '' : Number(inp.value), inp));
    return inp;
  }

  /* 和类型属性里的布尔字段保持同一套外观（滑动开关） */
  function switchRow(label, val, onChange, hint) {
    const wrap = h('div', 'switch');
    const lb = h('label', null, label);
    if (hint) lb.title = hint;
    lb.dataset.tip = hint || '';
    wrap.appendChild(lb);
    wrap.appendChild(toggle(val, onChange));
    return wrap;
  }

  function toggle(val, onChange) {
    const c = h('input');
    c.type = 'checkbox';
    c.checked = !(val === false || val === 'false');
    c.addEventListener('change', () => { store.pushHistory(); onChange(c.checked); });
    return c;
  }

  function selectBox(val, options, onChange) {
    const s = h('select');
    options.forEach((o) => {
      const op = h('option', null, o.n || o);
      op.value = o.v !== undefined ? o.v : o;
      s.appendChild(op);
    });
    s.value = val === undefined ? '' : val;
    s.addEventListener('change', () => { store.pushHistory(); onChange(s.value); });
    return s;
  }

  /* C6 分区折叠状态记忆：同名分区记住展开/收起（跨重启） */
  function foldKey(title) { return 'dcstudio.insp.' + title; }
  function categoryOf(title) {
    if (['界面属性', '隐藏 HUD', '额外槽位 SlotConfig', '常用操作', '高级字段', '裁剪与滚动', '备注 / 评论'].indexOf(title) >= 0) return 'advanced';
    if (['动作 actions', '可见与交互', 'Functions 触发器'].indexOf(title) >= 0) return 'interaction';
    if (title === '缩放与动画') return 'animation';
    if (['悬浮提示 tip'].indexOf(title) >= 0 || / 属性$/.test(title)) return 'appearance';
    return 'layout';
  }
  function groupEl(title, open, build) {
    let saved = null;
    try { saved = localStorage.getItem(foldKey(title)); } catch (e) { /* ignore */ }
    const isOpen = saved === null ? open : saved === '1';
    const g = h('div', 'is-group' + (isOpen ? '' : ' collapsed'));
    g.dataset.inspCategory = categoryOf(title);
    const head = h('div', 'is-head');
    head.appendChild(h('span', 'tw', '▼'));
    head.appendChild(h('span', null, title));
    head.onclick = () => {
      g.classList.toggle('collapsed');
      try { localStorage.setItem(foldKey(title), g.classList.contains('collapsed') ? '0' : '1'); } catch (e) { /* ignore */ }
    };
    g.appendChild(head);
    const body = h('div', 'is-body');
    build(body);
    g.appendChild(body);
    return g;
  }

  /* ---------------- 通用字段 ---------------- */
  function buildField(f, c, onChange) {
    const val = c.p[f.k];
    const set = (v) => { c.p[f.k] = v === '' || v === null ? undefined : v; afterEdit(c); };
    const softSet = (v) => { c.p[f.k] = v === '' ? undefined : v; R.draw(); store.emit('liveprop'); };

    if (f.t === 'bool') {
      const wrap = h('div', 'switch');
      const lb = h('label', null, f.label);
      if (f.hint) lb.title = f.hint;
      wrap.appendChild(lb);
      const cur = val === undefined ? f.def : val;
      wrap.appendChild(toggle(cur, (v) => {
        // 默认 false 的字段：开启必须写 true；默认 true 的字段：开启删键即可
        if (v) set(f.def === false ? 'true' : '');
        else set(f.def === false ? '' : 'false');
        onChange();
      }));
      const badge = ruleBadge(f.rule);
      if (badge) wrap.appendChild(badge);
      return wrap;
    }
    if (f.t === 'combo') {
      /* 输入框 + 候选下拉：既能选 owner/aim/firstaim，也能直接填 UUID */
      const box = h('div', 'fin');
      box.style.display = 'flex';
      box.style.gap = '4px';
      const inp = inputText(val, (v) => softSet(v), { placeholder: f.hint || '' });
      const dl = document.createElement('datalist');
      dl.id = 'dl-' + c.id + '-' + f.k;
      (f.opts || []).forEach((o) => {
        const op = document.createElement('option');
        op.value = o.v;
        op.label = o.n || o.v;
        dl.appendChild(op);
      });
      inp.setAttribute('list', dl.id);
      box.appendChild(inp);
      box.appendChild(dl);
      return row(f.label, box, f.hint, f.rule);
    }
    if (f.t === 'select') {
      const opts = (f.opts || []).map((o) => (typeof o === 'string' ? { v: o, n: o } : o));
      const sb = selectBox(val, [{ v: '', n: '—' }].concat(opts), (v) => { set(v); onChange(); });
      if (val !== undefined && !opts.some((o) => o.v === val)) {
        const op = h('option', null, val); op.value = val; sb.appendChild(op); sb.value = val;
      }
      return row(f.label, sb, f.hint, f.rule);
    }
    if (f.t === 'color') {
      const box = h('div', 'fin');
      box.style.display = 'flex';
      box.style.gap = '5px';
      const inp = inputText(val, (v) => softSet(v), { cls: '', placeholder: '255,255,255,255' });
      // 色块 = HSV 调色盘入口（含透明度），RGBA 文本仍可手改
      const sw = h('button', 'color-native color-swatch-btn');
      sw.type = 'button';
      sw.title = '打开调色盘';
      sw.style.background = hexFromRgba(val, '#ffffff');
      inp.addEventListener('input', () => { sw.style.background = hexFromRgba(inp.value, '#ffffff'); });
      sw.onclick = () => {
        openHsvPicker({
          title: f.label || '颜色',
          showAlpha: true,
          initial: hexFromRgba(inp.value, '#ffffff'),
          alpha: alphaOf(inp.value),
          hint: '整段文字的基础色：拖动 H / S / V 调颜色，A 调透明度，也可以「屏幕取色」。只给某几个字上色请用文本行下方的 A 按钮。',
          clearLabel: '恢复默认白色',
          onApply: (hex, a) => {
            const rgb = rgbaFromHex(hex, a);
            inp.value = rgb;
            sw.style.background = hex;
            softSet(rgb);
            store.pushHistory('设置文字色');
            DC.autosave && DC.autosave();
          },
          onClear: () => {
            inp.value = '255,255,255,255';
            sw.style.background = '#ffffff';
            softSet('255,255,255,255');
            store.pushHistory('重置文字色');
            DC.autosave && DC.autosave();
          }
        });
      };
      box.appendChild(inp);
      box.appendChild(sw);
      const theme = (S.project && S.project.theme) || [];
      if (theme.length && DC.project && DC.project.mcRgb) {
        const pal = h('div', 'color-pal');
        theme.forEach((t) => {
          const dot = h('span', 'color-dot');
          dot.title = t.name + ' ' + t.code;
          dot.style.background = DC.project.mcHex(t.code) || '#fff';
          dot.onclick = () => {
            const rgb = DC.project.mcRgb(t.code);
            if (!rgb) return;
            inp.value = rgb;
            sw.style.background = DC.project.mcHex(t.code) || '#fff';
            softSet(rgb);
          };
          pal.appendChild(dot);
        });
        box.appendChild(pal);
      }
      return row(f.label, box, f.hint || '整段文字的基础色（R,G,B,A）。想只给某几个字上色：在文本行里选中文字，点行尾「A」选颜色即可，不用手写 & 或 § 颜色码。', f.rule);
    }
    /* 字体字段：可以直接输，也可以从素材库里挑一个已导入的 ttf */
    if (f.k === 'font') {
      const box = h('div', 'fin');
      box.style.display = 'flex';
      box.style.gap = '4px';
      const inp = inputText(val, (v) => softSet(v), { placeholder: 'xxx.ttf 或 素材路径' });
      const fonts = assets.list().filter((a) => a.font);
      const sb = h('select');
      sb.style.cssText = 'flex:0 0 54px;height:23px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);color:var(--text-dim);font-size:10px;outline:none';
      sb.innerHTML = '<option value="">字体…</option>'
        + fonts.map((a) => '<option value="' + a.path + '">' + (a.name || a.path) + '</option>').join('');
      if (!fonts.length) sb.dataset.tip = '素材库里还没有字体<br>把 .ttf 拖到左侧「素材」面板即可';
      sb.onchange = () => {
        if (!sb.value) return;
        inp.value = sb.value;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        sb.value = '';
      };
      box.appendChild(inp);
      box.appendChild(sb);
      return row(f.label, box, f.hint, f.rule);
    }
    if (f.t === 'asset') {
      const box = h('div', 'fin');
      box.style.display = 'flex';
      box.style.gap = '4px';
      const inp = inputText(val, (v) => { softSet(v); refreshThumb(); }, { placeholder: '路径/xx.png 或 255,255,255,255' });
      const pick = h('button', 'btn xs', '▾');
      pick.style.flex = '0 0 auto';
      pick.onclick = () => openAssetPicker((path) => { c.p[f.k] = path; R.draw(); onChange(); });
      /* 纯色贴图：DragonCore 支持 "R,G,B,A" 直接当贴图画色块 */
      const solid = h('button', 'btn xs ghost', '纯色');
      solid.style.flex = '0 0 auto';
      solid.title = '把这张贴图设为纯色色块（值形如 255,255,255,255，游戏直接画色块，不用图片文件）';
      solid.onclick = () => {
        const cur = c.p[f.k];
        const isCurColor = DC.assets.isColor(cur);
        openHsvPicker({
          title: f.label + ' · 纯色',
          showAlpha: true,
          initial: isCurColor ? hexFromRgba(cur, '#ffffff') : '#ffffff',
          alpha: isCurColor ? alphaOf(cur) : 255,
          hint: '选一个颜色，写回「R,G,B,A」形式的贴图值；想换回图片直接在左边填路径或点 ▾。',
          clearLabel: '恢复白色',
          onApply: (hex, a) => {
            const rgb = rgbaFromHex(hex, a);
            c.p[f.k] = rgb;
            inp.value = rgb;
            softSet(rgb);
            store.pushHistory('贴图设为纯色');
            DC.autosave && DC.autosave();
            refreshThumb();
            R.draw();
          },
          onClear: () => {
            c.p[f.k] = '255,255,255,255';
            inp.value = '255,255,255,255';
            softSet('255,255,255,255');
            store.pushHistory('贴图设为纯色');
            DC.autosave && DC.autosave();
            refreshThumb();
            R.draw();
          }
        });
      };
      const sw = h('div');
      sw.style.cssText = 'width:22px;height:22px;border-radius:4px;border:1px solid var(--line);flex:0 0 22px;background:repeating-conic-gradient(#222 0 25%,#181818 0 50%) 0 0/8px 8px;background-size:contain;background-repeat:no-repeat;background-position:center';
      const refreshThumb = () => {
        const v = c.p[f.k];
        const u = assets.url(v);
        if (u) { sw.style.backgroundImage = `url("${u}")`; return; }
        // 纯色值（255,255,255,255）：色板直接显示这个颜色
        const path = R.texturePreviewPath ? R.texturePreviewPath(v) : v;
        if (assets.isColor(path)) {
          sw.style.backgroundImage = 'linear-gradient(' + R.cssColor(path, 'transparent') + ',' + R.cssColor(path, 'transparent') + ')';
          return;
        }
        sw.style.backgroundImage = '';
      };
      refreshThumb();
      box.appendChild(inp); box.appendChild(pick); box.appendChild(solid); box.appendChild(sw);
      return row(f.label, box, f.hint, f.rule);
    }
    if (f.t === 'tags') {
      return tipsField(f, c, onChange);
    }
    if (f.t === 'textarea') {
      const ta = h('textarea');
      ta.value = val === undefined ? '' : val;
      ta.addEventListener('focus', () => store.pushHistory());
      ta.addEventListener('input', () => softSet(ta.value));
      return row(f.label, ta, f.hint, f.rule);
    }
    // text / num / numexpr
    const isExprType = f.t === 'numexpr';
    const inp = inputText(val, (v) => {
      softSet(v);
      inp.classList.toggle('expr', isExprType && R.isExpr(v));
    }, { placeholder: f.hint || '' });
    if (isExprType && R.isExpr(val)) inp.classList.add('expr');
    if (f.t === 'num') { inp.type = 'number'; }
    // 图片组件的叠加文字也给它一个快捷变量按钮
    if (f.t === 'text' && f.k === 'text' && c.type === 'texture') {
      const box = h('div', 'fin');
      box.style.display = 'flex';
      box.style.gap = '4px';
      const vb = h('button', 'tip-var', '{}');
      vb.title = '插入快捷变量';
      vb.onclick = () => openTextVarPicker((expr) => setLineVar(inp, expr));
      box.appendChild(inp);
      box.appendChild(vb);
      return row(f.label, box, f.hint, f.rule);
    }
    const fRow = row(f.label, inp, f.hint, f.rule);
    if (f.t === 'num' || f.t === 'numexpr') bindScrub(fRow, inp, { key: f.k });
    return fRow;
  }

  /* ---------------- 颜色工具 / 文本局部上色 ---------------- */
  const COLOR_SWATCHES = [
    ['白', '#FFFFFF'], ['黑', '#000000'], ['深灰', '#555555'], ['灰', '#AAAAAA'],
    ['红', '#FF5555'], ['深红', '#AA0000'], ['金', '#FFAA00'], ['黄', '#FFFF55'],
    ['绿', '#55FF55'], ['深绿', '#00AA00'], ['青', '#55FFFF'], ['深青', '#00AAAA'],
    ['蓝', '#5555FF'], ['深蓝', '#0000AA'], ['紫', '#FF55FF'], ['深紫', '#AA00AA']
  ];
  const VAR_CN = {
    vault_eco_balance: '金币', playerpoints_points: '点卷', playerpoints: '点卷',
    player_health: '血量', player_max_health: '最大血量', player_name: '玩家名'
  };

  function alphaOf(v) {
    const p = String(v === undefined || v === null ? '' : v).split(',');
    const a = parseFloat(p[3]);
    return Number.isFinite(a) ? Math.max(0, Math.min(255, a)) : 255;
  }
  function hexFromRgba(v, fallback) {
    const p = String(v === undefined || v === null ? '' : v).split(',').map((x) => parseFloat(x));
    if (p.length >= 3 && p.slice(0, 3).every((x) => Number.isFinite(x))) {
      return '#' + p.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
    }
    return fallback || '#ffffff';
  }
  function rgbaFromHex(hex, alpha) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha === undefined ? 255 : alpha].join(',');
  }
  /* 表达式行的可读预览：金币:«金币»（帮助确认变量确实插进去了） */
  function textPreview(s) {
    let t = String(s || '');
    try { t = R.displayText(t); } catch (e) { /* ignore */ }
    t = t.replace(/\{([^}]+)\}/g, (m, n) => '«' + (VAR_CN[n] || n) + '»');
    t = t.replace(/方法\s*\.[\w\u4e00-\u9fa5]+(\([^)]*\))?/g, '«动态文本»');
    return t.replace(/[{}]/g, '').trim();
  }

  /* ---------- HSV 调色盘 ---------- */
  const RECENT_KEY = 'dc.colorRecent';
  let RECENT_COLORS = [];
  try {
    const saved = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    RECENT_COLORS = Array.isArray(saved)
      ? saved.filter((x) => /^#[0-9a-f]{6}$/i.test(String(x))).slice(0, 8)
      : [];
  } catch (e) { RECENT_COLORS = []; }
  function rememberColor(hex) {
    const c = String(hex || '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(c)) return;
    RECENT_COLORS = [c].concat(RECENT_COLORS.filter((x) => x !== c)).slice(0, 8);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(RECENT_COLORS)); } catch (e) { /* ignore */ }
  }
  function hsvToRgb(hh, ss, vv) {
    const h6 = (((hh % 360) + 360) % 360) / 60;
    const c = vv * ss, x = c * (1 - Math.abs((h6 % 2) - 1)), m = vv - c;
    let r = 0, g = 0, b = 0;
    if (h6 < 1) { r = c; g = x; }
    else if (h6 < 2) { r = x; g = c; }
    else if (h6 < 3) { g = c; b = x; }
    else if (h6 < 4) { g = x; b = c; }
    else if (h6 < 5) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let hh = 0;
    if (d) {
      if (max === r) hh = ((g - b) / d) % 6;
      else if (max === g) hh = (b - r) / d + 2;
      else hh = (r - g) / d + 4;
      hh *= 60;
      if (hh < 0) hh += 360;
    }
    return [hh, max ? d / max : 0, max];
  }
  const hx2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  function rgbToHex(r, g, b) { return '#' + hx2(r) + hx2(g) + hx2(b); }
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /* 完整 HSV 调色盘：H/S/V + 透明度（基础文字色用）+ 预设/最近使用 */
  function openHsvPicker(opt) {
    opt = opt || {};
    const start = hexToRgb(opt.initial) || [255, 255, 255];
    const hsv = rgbToHsv(start[0], start[1], start[2]);
    let hh = hsv[0], ss = hsv[1], vv = hsv[2];
    let aa = opt.alpha === undefined ? 255 : Math.max(0, Math.min(255, opt.alpha));

    DC.modal.open({
      title: opt.title || '调色盘',
      body: (body) => {
        body.appendChild(DC.modal.hint(opt.hint || '拖动 H / S / V 滑块调色，A 调透明度；最近使用会记住选过的颜色。'));

        const top = h('div', 'hsv-top');
        const preview = h('div', 'hsv-preview');
        const info = h('div', 'hsv-info');
        const hexTxt = h('div', 'hsv-hex');
        const rgbTxt = h('div', 'hsv-rgb');
        info.appendChild(hexTxt);
        info.appendChild(rgbTxt);
        top.appendChild(preview);
        top.appendChild(info);
        body.appendChild(top);

        // 预设色
        const pal = h('div', 'text-color-pal');
        COLOR_SWATCHES.forEach(([n, c]) => {
          const b = h('button', 'text-color-dot');
          b.type = 'button';
          b.title = n + ' ' + c;
          b.style.background = c;
          b.onclick = () => setHex(c);
          pal.appendChild(b);
        });
        body.appendChild(pal);

        function mkSlider(label, max, val, cls) {
          const row = h('div', 'hsv-row');
          row.appendChild(h('label', null, label));
          const r = document.createElement('input');
          r.type = 'range';
          r.min = 0; r.max = max; r.step = 1;
          r.value = val;
          r.className = 'hsv-range ' + (cls || '');
          const num = h('span', 'hsv-num', String(val));
          r.oninput = () => {
            const n = +r.value;
            num.textContent = String(n);
            if (cls === 'hsv-h') hh = n;
            else if (cls === 'hsv-s') ss = n / 100;
            else if (cls === 'hsv-v') vv = n / 100;
            else aa = n;
            paint();
          };
          row.appendChild(r);
          row.appendChild(num);
          body.appendChild(row);
          return r;
        }

        const hRange = mkSlider('H 色相', 360, Math.round(hh), 'hsv-h');
        const sRange = mkSlider('S 饱和', 100, Math.round(ss * 100), 'hsv-s');
        const vRange = mkSlider('V 明度', 100, Math.round(vv * 100), 'hsv-v');
        const aRange = opt.showAlpha ? mkSlider('A 透明', 255, aa, 'hsv-a') : null;

        function paint() {
          const [r, g, b] = hsvToRgb(hh, ss, vv);
          const hex = rgbToHex(r, g, b);
          if (opt.showAlpha) {
            preview.style.background = 'linear-gradient(45deg,#2a2f37 25%,transparent 25%,transparent 75%,#2a2f37 75%),linear-gradient(45deg,#2a2f37 25%,#1a1e24 25%,#1a1e24 75%,#2a2f37 75%)';
            preview.style.backgroundSize = '10px 10px';
            preview.style.backgroundPosition = '0 0,5px 5px';
            preview.style.backgroundColor = 'rgba(' + r + ',' + g + ',' + b + ',' + (aa / 255) + ')';
          } else {
            preview.style.background = hex;
          }
          hexTxt.textContent = hex.toUpperCase();
          rgbTxt.textContent = opt.showAlpha ? [r, g, b, aa].join(',') : [r, g, b].join(',');
          sRange.style.background = 'linear-gradient(90deg,' + rgbToHex.apply(null, hsvToRgb(hh, 0, vv)) + ',' + rgbToHex.apply(null, hsvToRgb(hh, 1, vv)) + ')';
          vRange.style.background = 'linear-gradient(90deg,#000,' + rgbToHex.apply(null, hsvToRgb(hh, 1, 1)) + ')';
          if (aRange) aRange.style.background = 'linear-gradient(90deg,rgba(' + r + ',' + g + ',' + b + ',0),' + hex + ')';
        }

        function setHex(hex) {
          const rgb = hexToRgb(hex);
          if (!rgb) return;
          const nh = rgbToHsv(rgb[0], rgb[1], rgb[2]);
          hh = nh[0]; ss = nh[1]; vv = nh[2];
          hRange.value = Math.round(hh);
          sRange.value = Math.round(ss * 100);
          vRange.value = Math.round(vv * 100);
          paint();
        }

        // 最近使用
        if (RECENT_COLORS.length) {
          const rr = h('div', 'hsv-recent');
          rr.appendChild(h('span', 'hsv-recent-lab', '最近'));
          RECENT_COLORS.forEach((c) => {
            const b = h('button', 'text-color-dot sm');
            b.type = 'button';
            b.title = c;
            b.style.background = c;
            b.onclick = () => setHex(c);
            rr.appendChild(b);
          });
          body.appendChild(rr);
        }

        const foot = h('div', 'hsv-foot');
        /* 屏幕取色：Chromium 内置 EyeDropper（Electron 33 支持），可从屏幕任意位置取色 */
        if (window.EyeDropper) {
          const pickBtn = h('button', 'btn', '屏幕取色');
          pickBtn.title = '从屏幕任意位置取一个颜色（点「取色」后移动鼠标对准颜色再点击）';
          pickBtn.onclick = async () => {
            try {
              const res = await new window.EyeDropper().open();
              if (res && res.sRGBHex) setHex(res.sRGBHex);
            } catch (e) { /* 用户按 Esc 取消，不打扰 */ }
          };
          foot.appendChild(pickBtn);
        }
        const clear = h('button', 'btn', opt.clearLabel || '恢复默认');
        clear.onclick = () => { DC.modal.close(); if (opt.onClear) opt.onClear(); };
        const apply = h('button', 'btn primary', '应用');
        apply.onclick = () => {
          const [r, g, b] = hsvToRgb(hh, ss, vv);
          const hex = rgbToHex(r, g, b);
          rememberColor(hex);
          DC.modal.close();
          if (opt.onApply) opt.onApply(hex, aa);
        };
        foot.appendChild(clear);
        foot.appendChild(apply);
        body.appendChild(foot);

        paint();
      }
    });
  }

  /* 文本局部上色：调色盘 → §#RRGGBB */
  function openTextColorPicker(onPick) {
    openHsvPicker({
      title: '文字颜色',
      showAlpha: false,
      hint: '先选中要上色的文字，再调颜色；点「应用」会自动写入 §#RRGGBB 颜色码，不需要手写 & 加数字或字母。',
      clearLabel: '清除格式（§r）',
      onApply: (hex) => onPick('§#' + hex.slice(1).toLowerCase()),
      onClear: () => onPick('§r')
    });
  }

  /* 找出 合并文本 / 合并加入文本 里直接作为参数的字符串字面量内容范围（不含引号） */
  function exprLiteralRanges(s) {
    const out = [];
    const re = /方法\s*\.\s*(?:合并文本|合并加入文本)\s*\(/g;
    let m;
    while ((m = re.exec(s))) {
      let i = re.lastIndex;
      let depth = 0;
      let expectArg = true;
      while (i < s.length) {
        const ch = s[i];
        if (ch === ')' && depth === 0) break;
        if (ch === '(') { depth++; i++; continue; }
        if (ch === ')') { depth--; i++; continue; }
        if (ch === ',' && depth === 0) { expectArg = true; i++; continue; }
        if (ch === "'" || ch === '"') {
          const q = ch;
          let j = i + 1;
          while (j < s.length) {
            if (s[j] === '\\') { j += 2; continue; }
            if (s[j] === q) break;
            j++;
          }
          if (j < s.length) {
            if (expectArg && depth === 0) out.push({ start: i + 1, end: j });
            i = j + 1;
            expectArg = false;
            continue;
          }
          break;
        }
        if (depth === 0 && !/\s/.test(ch)) expectArg = false;
        i++;
      }
      re.lastIndex = i + 1;
    }
    return out;
  }

  /* 在一段显示文字里加/取消格式码：保留前面的颜色码，避免颜色把加粗重置掉 */
  function wrapLiteralContent(content, code, isColor) {
    const c = String(content || '');
    if (isColor) {
      const m = c.match(/^(?:§#?[0-9a-fA-F]{6}|§[0-9a-fk-or])+/i);
      const body = m ? c.slice(m[0].length) : c;
      return code + body + (body.slice(-2) === '§r' ? '' : '§r');
    }
    const m = c.match(/^((?:§#?[0-9a-fA-F]{6}|§[0-9a-fk-or])+)/i);
    const prefix = m ? m[1] : '';
    let body = c.slice(prefix.length);
    if (body.indexOf(code) === 0 && body.slice(-2) === '§r') body = body.slice(code.length, -2);
    else body = code + body;
    return prefix + body + (body.slice(-2) === '§r' ? '' : '§r');
  }

  /* 格式/颜色只作用于「显示文字」：
     普通文本直接包裹选中内容；表达式只改引号里的字面量，绝不把 § 写到方法表达式外面 */
  function applyCodeSmart(ta, start, end, code, opt) {
    opt = opt || {};
    if (!(end > start)) { DC.toast('先在输入框里选中要' + (opt.label || '修改') + '的文字', 'err'); return; }
    const v = String(ta.value || '');
    if (!isExprLine(v)) {
      const sel = v.slice(start, end);
      const nextSel = (sel.indexOf(code) === 0 && sel.slice(-2) === '§r')
        ? sel.slice(code.length, -2)
        : code + sel + '§r';
      ta.value = v.slice(0, start) + nextSel + v.slice(end);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      setTimeout(() => {
        try { ta.focus(); ta.setSelectionRange(start, start + nextSel.length); } catch (err) { /* ignore */ }
      }, 0);
      return;
    }
    const ranges = exprLiteralRanges(v);
    const hits = ranges.filter((r) => r.end > start && r.start < end);
    if (!hits.length) {
      DC.toast('选中的是表达式代码，不是显示文字；请选中引号里的文字再加格式', 'err');
      return;
    }
    let next = v;
    let caret = end;
    hits.sort((a, b) => b.start - a.start).forEach((r) => {
      const whole = start <= r.start && end >= r.end;
      const a0 = whole ? r.start : Math.max(r.start, start);
      const a1 = whole ? r.end : Math.min(r.end, end);
      const wrapped = wrapLiteralContent(next.slice(a0, a1), code, !!opt.isColor);
      next = next.slice(0, a0) + wrapped + next.slice(a1);
      caret = a0 + wrapped.length;
    });
    ta.value = next;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    setTimeout(() => {
      try { ta.focus(); ta.setSelectionRange(caret, caret); } catch (err) { /* ignore */ }
    }, 0);
  }

  /* 格式码只允许作用于选中的文字；再点一次可取消 */
  function applyFormatCode(ta, start, end, code, label) {
    applyCodeSmart(ta, start, end, code, { label });
  }

  function applyColorCode(ta, start, end, code) {
    applyCodeSmart(ta, start, end, code, { isColor: true, label: '上色' });
  }

  function afterEdit(c) {
    R.draw();
    DC.layers.render();
    store.emit('liveprop');
    DC.autosave && DC.autosave();
  }

  /* 槽位名下拉：原版 container_0~45 + 已登记拓展槽 + 新建自定义名 */
  function slotIdField(c) {
    const doc = store.doc();
    const cur = String(c.p.identifier || '');
    const reg = (doc && doc.slotConfig) ? Object.keys(doc.slotConfig).filter((k) => !/^container_/i.test(k)) : [];
    const wrap = h('div', 'field');
    const labelBox = h('div', 'field-label');
    labelBox.appendChild(h('label', null, '槽位名'));
    labelBox.appendChild(ruleBadge(schema.RULES.frame));
    wrap.appendChild(labelBox);
    const box = h('div', 'fin');
    const sel = h('select'); sel.className = 'select sm slot-id-sel';
    if (!cur) { const o0 = h('option', null, '（未设置）'); o0.value = ''; sel.appendChild(o0); }
    const g1 = h('optgroup'); g1.label = '原版背包槽 container_';
    for (let i = 0; i <= 45; i++) { const o = h('option', null, 'container_' + i); o.value = 'container_' + i; g1.appendChild(o); }
    sel.appendChild(g1);
    if (reg.length) { const g2 = h('optgroup'); g2.label = '已登记拓展槽'; reg.forEach((n) => { const o = h('option', null, n); o.value = n; g2.appendChild(o); }); sel.appendChild(g2); }
    const isKnown = cur && (/^container_/i.test(cur) || reg.indexOf(cur) >= 0);
    if (cur && !isKnown) { const oc = h('option', null, cur + '（自定义）'); oc.value = cur; sel.appendChild(oc); }
    const g3 = h('optgroup'); g3.label = '拓展槽';
    const onew = h('option', null, '＋ 新建自定义名…'); onew.value = '__new__'; g3.appendChild(onew);
    sel.appendChild(g3);
    sel.value = cur;
    sel.onchange = () => {
      if (sel.value === '__new__') {
        DC.inputDialog({ title: '新建拓展槽名', label: '槽位名', hint: '拓展槽要登记到 SlotConfig.yml 才能放物品；建后可在下方「去登记」' }).then((n) => {
          const id = n ? n.trim() : '';
          if (id && !/[\s:'"\\]/.test(id)) { store.setProp(c.id, 'identifier', id); DC.app.refreshAll(); }
          else {
            if (id) DC.toast('槽位名不能含空格、冒号、引号或反斜杠', 'err');
            sel.value = cur;
          }
        });
      } else { store.setProp(c.id, 'identifier', sel.value); DC.app.refreshAll(); }
    };
    box.appendChild(sel);
    wrap.appendChild(box);
    return wrap;
  }

  /* 槽位网格批量生成（行×列自动命名/定位，可锚定父组件） */
  function slotGridDialog() {
    const d = store.doc();
    const sel = store.selected();
    const anchorComp = sel.length === 1 && sel[0].type !== 'slot' ? sel[0] : null;
    const comps = (d ? d.comps : []).filter((x) => x.type !== 'group' && !DC.isEditorOnly(x.type));
    const st = { cols: 9, rows: 3, gap: 18, size: 18, startId: 9, prefix: 'container_', scale: true, bg: true, anchor: anchorComp ? anchorComp.name : '' };
    DC.modal.open({
      title: '批量生成槽位网格',
      body: (body) => {
        body.appendChild(DC.modal.hint('按行×列批量生成槽位，自动命名（前缀+编号）与定位。选一个非槽位组件作锚点时，网格相对它摆放（父组件联动）。'));
        const num = (val, set) => { const i = h('input'); i.type = 'number'; i.value = val; i.className = 'basis-num'; i.oninput = () => set(parseFloat(i.value) || 0); return i; };
        body.appendChild(row2('列数', num(st.cols, (v) => st.cols = v), '行数', num(st.rows, (v) => st.rows = v)));
        body.appendChild(row2('间距', num(st.gap, (v) => st.gap = v), '槽位尺寸', num(st.size, (v) => st.size = v)));
        body.appendChild(row2('起始编号', num(st.startId, (v) => st.startId = v), '名称前缀', (() => { const i = h('input'); i.type = 'text'; i.value = st.prefix; i.oninput = () => st.prefix = i.value; return i; })()));
        const anchorSel = h('select'); anchorSel.className = 'select sm';
        const o0 = h('option', null, '不锚定（画布居中）'); o0.value = ''; anchorSel.appendChild(o0);
        comps.forEach((x) => { const o = h('option', null, x.name); o.value = x.name; anchorSel.appendChild(o); });
        anchorSel.value = st.anchor; anchorSel.onchange = () => st.anchor = anchorSel.value;
        const af = h('div', 'field'); af.appendChild(h('label', null, '锚点组件')); const ab = h('div', 'fin'); ab.appendChild(anchorSel); af.appendChild(ab); body.appendChild(af);
        body.appendChild(switchRow('缩放 1.55', st.scale, (v) => st.scale = v, '槽位放大到 1.55 倍，匹配常见背包贴图'));
        body.appendChild(switchRow('生成格子底', st.bg, (v) => st.bg = v, '在网格下铺一层半透明底'));
      },
      footer: (foot) => {
        const b = h('button', 'btn primary', '生成');
        b.onclick = () => {
          const anchor = st.anchor ? store.byName(st.anchor) : null;
          DC.templates.genGrid({
            cols: st.cols, rows: st.rows, gap: st.gap, size: st.size,
            startId: st.startId, prefix: st.prefix, scale: st.scale, bg: st.bg,
            anchor, ox: 8, oy: 8,
            x: Math.round((d ? d.canvas.w : 480) / 2 - 81), y: Math.round((d ? d.canvas.h : 270) / 2 - 54)
          });
          DC.modal.close(); DC.app.refreshAll();
        };
        foot.appendChild(b);
      }
    });
  }

  /* ---------------- tip / texts 多行 ---------------- */
  /* 文本快捷变量：插入时按行内容自动包装成 合并文本，避免手写括号/引号出错 */
  function textVarGroups() {
    const groups = [
      { n: '玩家（内置方法）', vars: [
        ['玩家名', '方法.玩家名'], ['血量', '方法.玩家血量'], ['最大血量', '方法.玩家最大血量'],
        ['等级', '方法.玩家等级'], ['经验', '方法.玩家经验'], ['饱食度', '方法.玩家饱食度'],
        ['氧气值', '方法.玩家氧气值'], ['坐标 X', '方法.玩家坐标x']
      ] },
      { n: '经济 / PAPI（键名按服改）', vars: [
        ['金币 Vault', "方法.取变量('vault_eco_balance')"], ['点券 PlayerPoints', "方法.取变量('playerpoints_points')"],
        ['PAPI 玩家名', "方法.取变量('player_name')"], ['自定义 PAPI…', "方法.取变量('变量名')"],
        ['SX 称号', "方法.取变量('SXchenghao_use')"], ['头顶称号', "方法.取变量('title_display')"]
      ] },
      { n: 'SX 属性（示例，键名按服改）', vars: [
        ['攻击力', "方法.取变量('sx_damage')"], ['防御力', "方法.取变量('sx_defense')"],
        ['暴击率', "方法.取变量('sx_crit')"], ['暴击伤害', "方法.取变量('sx_critDamage')"],
        ['命中率', "方法.取变量('sx_hitRate')"], ['吸血', "方法.取变量('sx_lifeSteal')"],
        ['攻速', "方法.取变量('sx_attackSpeed')"], ['移速', "方法.取变量('sx_moveSpeed')"]
      ] },
      { n: 'AP 属性（示例，键名按服改）', vars: [
        ['AP 属性变量…', "方法.取变量('ap_属性名')"], ['AP 攻击力', "方法.取变量('ap_attack')"],
        ['AP 防御力', "方法.取变量('ap_defense')"]
      ] },
      { n: '项目常量', vars: [] },
      { n: '组件属性', vars: [] },
      { n: '脚本变量（改名字）', vars: [
        ['局部变量', '局部变量.变量名'], ['界面变量', '界面变量.变量名'],
        ['全局变量', '全局变量.变量名'], ['界面变量简写', '$变量名']
      ] }
    ];
    const p = S.project || {};
    (p.constants || []).forEach((k) => {
      if (k && k.name) groups.find((g) => g.n === '项目常量').vars.push([k.name, '{{' + k.name + '}}']);
    });
    (store.doc() ? store.doc().comps || [] : []).forEach((c) => {
      if (!c || !c.name || c.id === S.sel[0]) return;
      const g = groups.find((x) => x.n === '组件属性');
      g.vars.push([c.name + '.x', c.name + '.x']);
      g.vars.push([c.name + '.y', c.name + '.y']);
      g.vars.push([c.name + '.width', c.name + '.width']);
      g.vars.push([c.name + '.height', c.name + '.height']);
      g.vars.push([c.name + '.scale', c.name + '.scale']);
      g.vars.push([c.name + '.alpha', c.name + '.alpha']);
    });
    return groups.filter((g) => g.vars.length);
  }

  function openTextVarPicker(onPick) {
    DC.modal.open({
      title: '文本快捷变量',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('选择变量后会自动插入当前行；如果这一行已有普通文字，会自动包装成 方法.合并文本(...)。经济 / SX / AP 的键名按你服务器的变量名改，并在 Functions.open 里先 方法.更新变量值。'));
        const search = document.createElement('input');
        search.className = 'proj-inp';
        search.placeholder = '搜索变量：金币 / 血量 / 攻击 / 常量…';
        body.appendChild(search);
        const list = document.createElement('div');
        list.className = 'var-panel';
        body.appendChild(list);
        const groups = textVarGroups();
        const paint = () => {
          list.innerHTML = '';
          const q = search.value.trim().toLowerCase();
          let any = false;
          groups.forEach((g) => {
            const vars = g.vars.filter(([n, ex]) => !q || n.toLowerCase().indexOf(q) >= 0 || ex.toLowerCase().indexOf(q) >= 0);
            if (!vars.length) return;
            any = true;
            list.appendChild(h('div', 'var-cat', g.n));
            const grid = h('div', 'var-grid');
            vars.forEach(([n, ex]) => {
              const b = h('button', 'var-btn');
              b.appendChild(h('b', null, n));
              b.appendChild(h('small', null, ex));
              b.onclick = () => {
                try { onPick(ex); } catch (err) {
                  DC.toast('插入变量失败：' + (err && err.message ? err.message : err), 'err');
                } finally {
                  DC.modal.close();
                }
              };
              grid.appendChild(b);
            });
            list.appendChild(grid);
          });
          if (!any) list.appendChild(h('div', 'var-empty', '没有匹配的变量'));
        };
        search.addEventListener('input', paint);
        paint();
        const custom = h('div', 'var-custom');
        const ci = document.createElement('input');
        ci.className = 'proj-inp';
        ci.placeholder = "自定义表达式，例如 方法.取变量('my_var')";
        const cb = h('button', 'btn xs', '插入');
        cb.onclick = () => {
          if (!ci.value.trim()) return;
          try { onPick(ci.value.trim()); } catch (err) {
            DC.toast('插入变量失败：' + (err && err.message ? err.message : err), 'err');
          } finally {
            DC.modal.close();
          }
        };
        custom.appendChild(ci); custom.appendChild(cb);
        body.appendChild(custom);
      }
    });
  }

  /* 判断整行是不是已经是表达式（不只是 方法. 开头；脚本变量/组件属性/常量也算） */
  function isExprLine(s) {
    const t = String(s || '').trim();
    if (!t) return false;
    if (t.indexOf('方法.') >= 0) return true;
    if (/^\{\{[^{}]+\}\}$/.test(t)) return true;
    if (/^\$[\w\u4e00-\u9fa5]+$/.test(t)) return true;
    if (/^(局部变量|界面变量|全局变量)\.[\w\u4e00-\u9fa5]+$/.test(t)) return true;
    if (/^[\w\u4e00-\u9fa5]+\.(x|y|width|height|scale|alpha|visible|text)(\s*[+\-*/]\s*[\d.]+)?$/.test(t)) return true;
    return false;
  }

  /* 把变量表达式插进一行文本：空行直插；普通文字自动包合并文本；已有表达式自动追加参数 */
  function buildVarLine(line, pos, expr) {
    if (!line.trim()) return expr;
    if (line.indexOf('方法.合并文本(') >= 0) {
      const idx = line.lastIndexOf(')');
      return idx >= 0 ? line.slice(0, idx) + ',' + expr + line.slice(idx) : line + ',' + expr;
    }
    // 整行已经是表达式（含之前插入的裸变量）时，不能再当成普通文字加引号
    if (isExprLine(line)) return '方法.合并文本(' + line + ',' + expr + ')';
    const esc = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const before = esc(line.slice(0, pos));
    const after = esc(line.slice(pos));
    const args = [];
    if (before) args.push("'" + before + "'");
    args.push(expr);
    if (after) args.push("'" + after + "'");
    return '方法.合并文本(' + args.join(',') + ')';
  }

  /* 插入后把光标放到变量表达式后面（不是行尾），让输入框滚动到变量位置 */
  function placeCaretAtToken(inp, value, token) {
    const at = value.indexOf(token);
    const caret = at >= 0 ? at + token.length : value.length;
    try {
      inp.focus();
      inp.setSelectionRange(caret, caret);
    } catch (e) { /* ignore */ }
  }

  function setLineVar(inp, expr) {
    const line = String(inp.value || '');
    const pos = inp.selectionStart === null || inp.selectionStart === undefined ? line.length : inp.selectionStart;
    const next = buildVarLine(line, pos, expr);
    inp.value = next;
    inp.classList.add('expr');
    inp.title = next;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    placeCaretAtToken(inp, next, expr);
  }

  function insertTextVar(inp, arr, i, c, f, softRefresh, expr) {
    const line = String(inp.value || '');
    store.pushHistory('插入文本变量');
    const pos = inp.selectionStart === null || inp.selectionStart === undefined ? line.length : inp.selectionStart;
    const next = buildVarLine(line, pos, expr);
    inp.value = next;
    inp.classList.add('expr');
    inp.title = next;
    arr[i] = next;
    c.p[f.k] = arr.slice();
    softRefresh();
    // 弹窗关闭后再恢复焦点/光标（弹窗拿走了焦点，立即 focus 会被覆盖）
    setTimeout(() => {
      const live = inp.isConnected ? inp
        : document.querySelectorAll('#inspector .tip-editor .tip-line .tip-inp')[i];
      if (live) placeCaretAtToken(live, String(live.value || next), expr);
    }, 0);
  }

  function tipsField(f, c, onChange) {
    const wrap = h('div', 'fin');
    const box = h('div', 'tip-editor');
    let arr = c.p[f.k];
    if (typeof arr === 'string') arr = arr.split('\n');
    if (!Array.isArray(arr)) arr = [];

    const rebuild = () => {
      box.innerHTML = '';
      const addLine = () => { arr.push(''); c.p[f.k] = arr.slice(); rebuild(); softRefresh(); };
      arr.forEach((line, i) => {
        const item = h('div', 'tip-item');
        const r = h('div', 'tip-line');
        // 多行自适应输入框：完整表达式换行显示，不再被单行输入框截断
        const ta = document.createElement('textarea');
        ta.className = 'tip-inp';
        ta.rows = 1;
        ta.spellcheck = false;
        ta.value = line === undefined || line === null ? '' : line;
        bindFieldHistory(ta, '编辑文本');
        const pv = h('div', 'tip-preview');
        const fmtBtns = [];
        const syncSel = () => {
          const has = ta.selectionEnd > ta.selectionStart;
          fmtBtns.forEach((bt) => { bt.disabled = !has; });
        };
        const grow = () => {
          ta.style.height = 'auto';
          ta.style.height = Math.min(150, Math.max(26, ta.scrollHeight || 26)) + 'px';
        };
        const sync = (v) => {
          ta.classList.toggle('expr', isExprLine(v));
          ta.title = v;
          const show = isExprLine(v) || /§/.test(v);
          if (show) {
            const txt = textPreview(v);
            pv.style.display = '';
            try { pv.innerHTML = R.mcHtml('预览：' + txt, R.cssColor(c.p.color, '#ffffff')); }
            catch (e) { pv.textContent = '预览：' + txt; }
          } else {
            pv.style.display = 'none';
            pv.innerHTML = '';
          }
        };
        ta.addEventListener('input', () => {
          arr[i] = ta.value;
          c.p[f.k] = arr.slice();
          sync(ta.value);
          softRefresh();
          grow();
        });
        ta.addEventListener('keydown', (e) => {
          if (e.isComposing) return;
          if (e.key === 'Enter') { e.preventDefault(); addLine(); }
        });
        ['select', 'keyup', 'mouseup', 'focus', 'input'].forEach((ev) => {
          ta.addEventListener(ev, () => setTimeout(syncSel, 0));
        });

        const vb = h('button', 'tip-var', '{}');
        vb.title = '插入快捷变量';
        vb.onclick = () => {
          try { ta.focus(); } catch (e) { /* ignore */ }
          openTextVarPicker((expr) => insertTextVar(ta, arr, i, c, f, softRefresh, expr));
        };

        // 格式工具条：B 加粗 / I 斜体 / U 下划线 / S 删除线 / A 调色盘
        const bar = h('div', 'tip-formats');
        [
          ['B', '§l', '加粗', 'fmt-b'],
          ['I', '§o', '斜体', 'fmt-i'],
          ['U', '§n', '下划线', 'fmt-u'],
          ['S', '§m', '删除线', 'fmt-s']
        ].forEach(([txt, code, label, cls]) => {
          const b = h('button', 'tip-fmt ' + cls, txt);
          b.type = 'button';
          b.dataset.fmt = code;
          b.title = '选中文字后点这里' + label + '；再点一次取消';
          b.disabled = true;
          b.onmousedown = (e) => { e.preventDefault(); };
          b.onclick = () => applyFormatCode(ta, ta.selectionStart, ta.selectionEnd, code, label);
          fmtBtns.push(b);
          bar.appendChild(b);
        });
        const ab = h('button', 'tip-color', 'A');
        ab.type = 'button';
        ab.title = '选中文字后点这里上色';
        ab.disabled = true;
        ab.onmousedown = (e) => { e.preventDefault(); };
        ab.onclick = () => {
          const s = ta.selectionStart, e = ta.selectionEnd;
          if (e <= s) { DC.toast('先在输入框里选中要上色的文字', 'err'); return; }
          openTextColorPicker((code) => applyColorCode(ta, s, e, code));
        };
        fmtBtns.push(ab);
        bar.appendChild(ab);

        const del = h('button', null, '✕');
        del.onclick = () => { arr.splice(i, 1); c.p[f.k] = arr.slice(); rebuild(); softRefresh(); };
        r.appendChild(ta); r.appendChild(vb); r.appendChild(del);
        item.appendChild(r);
        item.appendChild(bar);
        item.appendChild(pv);
        box.appendChild(item);
        sync(line);
        setTimeout(() => { grow(); syncSel(); }, 0);
      });
      const add = h('button', 'add-line', '+ 添加一行');
      add.onclick = addLine;
      box.appendChild(add);
    };
    const softRefresh = () => { R.draw(); store.emit('liveprop'); };
    rebuild();
    wrap.appendChild(box);
    return row(f.label, wrap, f.hint, f.rule);
  }

  /* ---------------- actions ---------------- */
  /* ---------------- 动作编辑器 ---------------- */
  /* 常用动作一键生成；textarea 仍可手写任意脚本（DIY 不受限） */
  const ACTION_TEMPLATES = [
    { n: '关闭界面', build: () => '方法.关闭界面;' },
    {
      n: '打开界面…',
      ask: { title: '打开界面', label: '界面名', hint: '自定义界面的 match 名，或者 /core opengui 用的名字' },
      build: (v) => "方法.打开gui('" + v.replace(/'/g, "\\'") + "');"
    },
    {
      n: '游戏提示…',
      ask: { title: '聊天栏提示', label: '文本', value: '操作成功', hint: '只给自己看的一行字，支持 § 颜色' },
      build: (v) => "方法.消息('" + v.replace(/'/g, "\\'") + "');"
    },
    {
      n: '玩家发言…',
      ask: { title: '以玩家身份发送', label: '内容', hint: '发送聊天或指令，如 /spawn、/pay 玩家 100' },
      build: (v) => "方法.聊天('" + v.replace(/'/g, "\\'") + "');"
    },
    { n: '改组件…', custom: 'setcomp' },
    {
      n: '关闭HUD…',
      ask: { title: '关闭 HUD', label: 'HUD 名', hint: 'hud 文件的文件名（不带 .yml）' },
      build: (v) => "方法.关闭HUD('" + v.replace(/'/g, "\\'") + "');"
    }
  ];

  /* ---------------- 选择式动作目录 ---------------- */
  /* 分类目录 + 引导表单：选动作 → 填参数 → 生成代码插到光标处。
     下方 DIY 文本框始终保留，可手写任意脚本，不受目录限制。 */
  const actQ = (s) => "'" + String(s === undefined || s === null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
  const actNum = (v, def) => { const n = parseFloat(v); return Number.isFinite(n) ? n : def; };
  const actIsNum = (v) => /^-?\d*\.?\d+$/.test(String(v).trim());
  const ATTR_OPTS = ['visible', 'alpha', 'scale', 'text', 'x', 'y', 'width', 'height', 'texture', 'identifier']
    .map((a) => ({ v: a, n: a }));
  const ACTION_CATALOG = [
    // 界面
    { n: '关闭界面', cat: '界面', d: '关闭当前界面', fields: [], build: () => '方法.关闭界面;' },
    { n: '打开界面', cat: '界面', d: '打开一个龙核界面', fields: [{ k: 'gui', label: '界面名', t: 'text', ph: '背包 / 自定义菜单名' }], build: (v) => '方法.打开gui(' + actQ(v.gui) + ');' },
    { n: '打开HUD', cat: '界面', d: '以 HUD 形式打开', fields: [{ k: 'hud', label: 'HUD 名', t: 'text', ph: 'hud 文件名' }], build: (v) => '方法.打开HUD(' + actQ(v.hud) + ');' },
    { n: '关闭HUD', cat: '界面', d: '关闭指定 HUD', fields: [{ k: 'hud', label: 'HUD 名', t: 'text' }], build: (v) => '方法.关闭HUD(' + actQ(v.hud) + ');' },
    { n: '重载界面', cat: '界面', d: '重建组件（动态建组件后必调）', fields: [], build: () => '方法.重载界面;' },
    { n: '打开二级界面', cat: '界面', d: '在主界面上叠加二级界面', fields: [{ k: 'gui', label: '二级界面名', t: 'text' }], build: (v) => '方法.打开二级界面(' + actQ(v.gui) + ');' },
    { n: '返回游戏', cat: '界面', d: '关闭当前界面回到游戏', fields: [], build: () => '方法.返回游戏;' },
    { n: '退出游戏', cat: '界面', d: '退出当前服务器 / 存档', fields: [], build: () => '方法.退出游戏;' },
    { n: '游戏选项', cat: '界面', d: '打开 ESC 的选项页', fields: [], build: () => '方法.游戏选项;' },
    // 消息 / 声音
    { n: '游戏提示', cat: '消息声音', d: '聊天栏显示一行字（仅自己可见）', fields: [{ k: 'msg', label: '文本', t: 'text', def: '操作成功', hint: '支持 § 颜色码' }], build: (v) => '方法.消息(' + actQ(v.msg) + ');' },
    { n: '玩家发言', cat: '消息声音', d: '以玩家身份发聊天 / 指令', fields: [{ k: 'msg', label: '内容', t: 'text', ph: '/spawn 或聊天文本' }], build: (v) => '方法.聊天(' + actQ(v.msg) + ');' },
    { n: '播放声音', cat: '消息声音', d: '播放一个音效或 ogg 文件（单参数，返回值可给停止音乐）', fields: [{ k: 'sound', label: '音效名 / xxx.ogg', t: 'text', def: 'entity.player.levelup' }], build: (v) => '方法.播放声音(' + actQ(v.sound) + ');' },
    { n: '标题 Title', cat: '消息声音', d: '屏幕中央大标题（tick：20=1秒）', fields: [{ k: 'main', label: '主标题', t: 'text' }, { k: 'sub', label: '副标题', t: 'text' }, { k: 'fadeIn', label: '淡入', t: 'num', def: 10 }, { k: 'stay', label: '持续', t: 'num', def: 40 }, { k: 'fadeOut', label: '淡出', t: 'num', def: 10 }], build: (v) => '方法.title(' + actQ(v.main) + ',' + actQ(v.sub) + ',' + actNum(v.fadeIn, 10) + ',' + actNum(v.stay, 40) + ',' + actNum(v.fadeOut, 10) + ');' },
    { n: 'ActionBar', cat: '消息声音', d: '物品栏上方的短提示', fields: [{ k: 'msg', label: '文本', t: 'text' }], build: (v) => '方法.actionbar(' + actQ(v.msg) + ');' },
    { n: '停止全部音乐', cat: '消息声音', d: '停止本界面播放过的全部音乐', fields: [], build: () => '方法.停止全部音乐();' },
    { n: '打开网页', cat: '消息声音', d: '用浏览器打开一个 URL', fields: [{ k: 'url', label: '网址', t: 'text', def: 'https://' }], build: (v) => '方法.打开网页(' + actQ(v.url) + ');' },
    { n: '调试输出', cat: '消息声音', d: '输出到客户端 log，排查用', fields: [{ k: 'msg', label: '文本', t: 'text' }], build: (v) => '方法.调试输出(' + actQ(v.msg) + ');' },
    { n: '打开聊天栏', cat: '消息声音', d: '打开聊天栏并预填文本', fields: [{ k: 'msg', label: '预填文本', t: 'text' }], build: (v) => '方法.打开聊天栏(' + actQ(v.msg) + ');' },
    // 组件
    { n: '改组件属性', cat: '组件', d: '运行时修改组件属性', fields: [{ k: 'comp', label: '组件', t: 'comp' }, { k: 'attr', label: '属性', t: 'select', opts: ATTR_OPTS, def: 'visible' }, { k: 'val', label: '值', t: 'text', def: '0', hint: '数字直接写，文本自动加引号' }], build: (v) => '方法.设置组件值(' + actQ(v.comp) + ',' + actQ(v.attr) + ',' + (actIsNum(v.val) ? String(v.val).trim() : actQ(v.val)) + ');' },
    { n: '读组件属性', cat: '组件', d: '读取组件属性值（表达式）', fields: [{ k: 'comp', label: '组件', t: 'comp' }, { k: 'attr', label: '属性', t: 'select', opts: ATTR_OPTS, def: 'text' }], build: (v) => '方法.取组件值(' + actQ(v.comp) + ',' + actQ(v.attr) + ')' },
    { n: '显示/隐藏组件', cat: '组件', d: '切换组件可见性', fields: [{ k: 'comp', label: '组件', t: 'comp' }, { k: 'show', label: '操作', t: 'select', opts: [{ v: '1', n: '显示' }, { v: '0', n: '隐藏' }], def: '1' }], build: (v) => '方法.设置组件值(' + actQ(v.comp) + ",'visible'," + (v.show === '0' ? '0' : '1') + ');' },
    { n: '新建组件', cat: '组件', d: '运行时动态新建组件', fields: [{ k: 'name', label: '组件名', t: 'text', ph: '一张图片_texture', hint: '名字带类型后缀；建完要 方法.重载界面' }, { k: 'ext', label: '继承节点', t: 'text', def: '', hint: 'extends 节点名，可留空' }], build: (v) => '方法.新建组件(' + actQ(v.name) + (String(v.ext).trim() ? ',' + actQ(v.ext) : '') + ');' },
    { n: '删除组件', cat: '组件', d: '按名称删除组件（传组件对象）', fields: [{ k: 'name', label: '组件名', t: 'text' }, { k: 'prefix', label: '匹配方式', t: 'select', opts: [{ v: '0', n: '完整匹配' }, { v: '1', n: '按名称前缀批量删' }], def: '0' }], build: (v) => '方法.删除组件(方法.取组件(' + actQ(v.name) + '),' + actQ(v.name) + ',' + (v.prefix === '1' ? '1' : '0') + ');' },
    // 槽位 / 物品
    { n: '删除物品', cat: '槽位物品', d: '删除客户端缓存的拓展槽位物品', fields: [{ k: 'slot', label: '槽位名', t: 'text' }, { k: 'prefix', label: '匹配方式', t: 'select', opts: [{ v: '0', n: '完整匹配' }, { v: '1', n: '按名称前缀批量删' }], def: '0' }], build: (v) => '方法.删除物品(' + actQ(v.slot) + ',' + (v.prefix === '1' ? '1' : '0') + ');' },
    { n: '模拟点击槽位', cat: '槽位物品', d: '模拟一次槽位点击（左/右/中键）', fields: [{ k: 'slot', label: '槽位ID', t: 'text', ph: 'container_0 / 自定义槽位' }, { k: 'btn', label: '鼠标', t: 'select', opts: [{ v: '0', n: '左键' }, { v: '1', n: '右键' }, { v: '2', n: '中键' }], def: '0' }, { k: 'type', label: '点击类型', t: 'select', opts: ['PICKUP', 'QUICK_MOVE', 'SWAP', 'CLONE', 'THROW', 'QUICK_CRAFT', 'PICKUP_ALL'].map((x) => ({ v: x, n: x })), def: 'PICKUP' }, { k: 'hide', label: '隐藏手中物品', t: 'select', opts: [{ v: '0', n: '否' }, { v: '1', n: '是' }], def: '0' }], build: (v) => '方法.模拟点击槽位(' + actQ(v.slot) + ',' + actNum(v.btn, 0) + ',' + actQ(v.type) + ',' + (v.hide === '1' ? '1' : '0') + ');' },
    // 变量
    { n: '设置变量', cat: '变量', d: '写入 / 修改变量值', fields: [{ k: 'name', label: '变量名', t: 'text' }, { k: 'val', label: '值', t: 'text', def: '0' }], build: (v) => '方法.设置变量值(' + actQ(v.name) + ',' + (actIsNum(v.val) ? String(v.val).trim() : actQ(v.val)) + ');' },
    { n: '更新变量', cat: '变量', d: '向服务端刷新变量缓存（逗号分隔多个）', fields: [{ k: 'name', label: '变量名', t: 'text', hint: '可逗号分隔多个；建议写在 Functions.open' }], build: (v) => {
      const names = String(v.name || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean);
      return '方法.更新变量值(' + (names.length ? names.map(actQ).join(',') : "''") + ');';
    } },
    { n: '读取变量', cat: '变量', d: '读客户端缓存的变量值', fields: [{ k: 'name', label: '变量名', t: 'text' }], build: (v) => '方法.取变量(' + actQ(v.name) + ')' },
    // 控制逻辑
    { n: '延时', cat: '控制逻辑', d: '延时执行（异步函数里做节奏）', fields: [{ k: 'ms', label: '毫秒', t: 'num', def: 1000 }], build: (v) => '方法.延时(' + actNum(v.ms, 1000) + ');' },
    { n: '执行方法', cat: '控制逻辑', d: '调用 Functions 自定义函数', fields: [{ k: 'fn', label: '函数名', t: 'text', ph: 'Functions 里的函数名' }], build: (v) => '方法.执行方法(' + actQ(v.fn) + ');' },
    { n: '异步执行方法', cat: '控制逻辑', d: '异步调用，不阻塞当前脚本', fields: [{ k: 'fn', label: '函数名', t: 'text' }], build: (v) => '方法.异步执行方法(' + actQ(v.fn) + ');' },
    { n: '条件判断', cat: '控制逻辑', d: 'if 条件成立时执行', fields: [{ k: 'cond', label: '条件', t: 'text', def: "方法.取变量('名') == 1" }, { k: 'body', label: '成立时执行', t: 'area', def: "方法.消息('成立');" }], build: (v) => 'if(' + (String(v.cond).trim() || 'true') + '){\n' + (v.body || '') + '\n}' },
    { n: '循环', cat: '控制逻辑', d: '龙核 loop(n,{...})；计数用 局部变量.index（0 开始，不会自动递增）', fields: [{ k: 'n', label: '次数', t: 'num', def: 10 }, { k: 'body', label: '每次执行', t: 'area', def: "方法.消息(方法.合并文本('第',局部变量.index,'次'));" }], build: (v) => '局部变量.index=0;\nloop(' + actNum(v.n, 10) + ',{\n' + (v.body || '') + '\n局部变量.index=局部变量.index+1;\n});' },
    // 动画
    { n: '播放动画', cat: '动画', d: '属性过渡动画（9 参数）', fields: [{ k: 'comp', label: '组件', t: 'comp' }, { k: 'attr', label: '属性', t: 'select', opts: ['fscale', 'alpha', 'x', 'y', 'width', 'height', 'scale'].map((a) => ({ v: a, n: a })), def: 'fscale' }, { k: 'from', label: '初始值', t: 'num', def: 1 }, { k: 'to', label: '最终值', t: 'num', def: 5 }, { k: 'hold', label: '保持(ms)', t: 'num', def: 1000 }, { k: 'wait', label: '等待(ms)', t: 'num', def: 0 }, { k: 'dur', label: '过渡(ms)', t: 'num', def: 500 }, { k: 'ease', label: '曲线', t: 'select', opts: ['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_OUT'].map((a) => ({ v: a, n: a })), def: 'EASE_IN_OUT' }], build: (v) => '方法.播放动画(' + actQ(v.comp) + ',' + actQ(v.attr) + ',' + actNum(v.from, 1) + ',' + actNum(v.to, 5) + ',' + actNum(v.hold, 1000) + ',false,' + actNum(v.wait, 0) + ',' + actNum(v.dur, 500) + ',' + actQ(v.ease) + ');' },
    { n: '入场缩放', cat: '动画', d: '组件从 0 放大入场', fields: [{ k: 'comp', label: '组件', t: 'comp' }, { k: 'to', label: '目标缩放', t: 'num', def: 1 }], build: (v) => '方法.播放动画(' + actQ(v.comp) + ",'fscale',0," + actNum(v.to, 1) + ',0,true,0,300,\'EASE_OUT\');' }
  ];
  const ACT_FIELD_CSS = 'flex:1;max-width:none;min-width:0;height:26px;padding:0 8px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);color:var(--text);font-size:11.5px;outline:none';
  const ACT_AREA_CSS = 'flex:1;max-width:none;min-width:0;min-height:56px;padding:5px 8px;border-radius:4px;background:#0d1015;border:1px solid var(--line);color:#c8d6e8;font-size:11px;font-family:ui-monospace,Consolas,monospace;outline:none;resize:vertical';

  /* 引导表单：按字段类型渲染控件 + 实时预览生成代码。
     opts（可选，供逻辑编排复用）：
       vals     初始参数（编辑已有动作块时回填）
       onSave   提供时主按钮改为「保存」，回调 vals 而非插入代码
       saveText 保存按钮文案
       title    弹窗标题前缀
       hideBack 隐藏「返回动作列表」
       catalogOpts 返回按钮重新打开目录时透传的 opts */
  function actionFormDialog(entry, cb, opts) {
    opts = opts || {};
    const d = store.doc();
    const comps = d ? d.comps.filter((x) => x.type !== 'group') : [];
    const vals = {};
    (entry.fields || []).forEach((f) => { vals[f.k] = f.def !== undefined ? f.def : ''; });
    if (opts.vals) Object.keys(opts.vals).forEach((k) => { vals[k] = opts.vals[k]; });
    DC.modal.open({
      title: (opts.title || '插入动作') + ' · ' + entry.n,
      wide: true,
      onClose: opts.onClose || null,
      body: (body) => {
        body.appendChild(DC.modal.hint(entry.d || ''));
        if (!opts.hideBack) {
          const back = h('button', 'btn xs ghost', '← 返回动作列表');
          back.style.alignSelf = 'flex-start';
          back.onclick = () => actionCatalogDialog(cb, opts.catalogOpts);
          body.appendChild(back);
        }
        const pv = h('pre', 'act-form-preview');
        function preview() {
          let code = '';
          try { code = entry.build(vals); } catch (e) { code = '（参数有误）'; }
          pv.textContent = code;
        }
        (entry.fields || []).forEach((f) => {
          const row = h('div', 'kv');
          const l = h('label', null, f.label);
          if (f.hint) l.title = f.hint;
          row.appendChild(l);
          let el;
          if (f.t === 'select') {
            el = h('select');
            (f.opts || []).forEach((o) => { const op = document.createElement('option'); op.value = o.v; op.textContent = o.n; el.appendChild(op); });
            el.value = vals[f.k];
            el.style.cssText = ACT_FIELD_CSS;
          } else if (f.t === 'comp') {
            el = h('select');
            comps.forEach((x) => { const op = document.createElement('option'); op.value = x.name; op.textContent = x.name; el.appendChild(op); });
            if (!comps.length) { const op = document.createElement('option'); op.value = ''; op.textContent = '（画布暂无组件）'; el.appendChild(op); }
            if (vals[f.k]) el.value = vals[f.k];
            vals[f.k] = el.value;
            el.style.cssText = ACT_FIELD_CSS;
          } else if (f.t === 'area') {
            el = h('textarea');
            el.value = vals[f.k];
            el.style.cssText = ACT_AREA_CSS;
          } else {
            el = h('input');
            el.type = f.t === 'num' ? 'number' : 'text';
            el.value = vals[f.k];
            if (f.ph) el.placeholder = f.ph;
            el.style.cssText = ACT_FIELD_CSS;
          }
          const sync = () => { vals[f.k] = el.value; preview(); };
          el.addEventListener('input', sync);
          el.addEventListener('change', sync);
          row.appendChild(el);
          body.appendChild(row);
        });
        body.appendChild(h('div', 'act-form-pvlabel', '生成预览'));
        body.appendChild(pv);
        preview();
        const ins = h('button', 'btn primary block', opts.onSave ? (opts.saveText || '保存') : '插入到光标处');
        ins.style.marginTop = '4px';
        ins.onclick = () => {
          if (opts.onSave) { opts.onSave(vals); DC.modal.close(); return; }
          let code = '';
          try { code = entry.build(vals); } catch (e) { code = ''; }
          DC.modal.close();
          if (code) cb(code);
        };
        body.appendChild(ins);
      }
    });
  }

  /* 分类目录选择器：6 大类，点一项进入引导表单。
     opts（可选）：onPick(entry) 点项直接回调（积木编排用）；exclude 排除的动作名；
       title/hint 自定义文案；onClose 关闭回调。 */
  function actionCatalogDialog(cb, opts) {
    opts = opts || {};
    const exclude = opts.exclude || [];
    const pool = ACTION_CATALOG.filter((e) => exclude.indexOf(e.n) < 0);
    const cats = [];
    pool.forEach((e) => { if (cats.indexOf(e.cat) < 0) cats.push(e.cat); });
    DC.modal.open({
      title: opts.title || '选择动作',
      wide: true,
      onClose: opts.onClose || null,
      body: (body) => {
        body.appendChild(DC.modal.hint(opts.hint || '点一个动作 → 填参数 → 插入到光标处。也可关闭本窗口，直接在文本框手写任意脚本（DIY 不受限）。'));
        cats.forEach((cat) => {
          const sec = h('div', 'act-cat');
          sec.appendChild(h('div', 'act-cat-title', cat));
          const grid = h('div', 'act-cat-grid');
          pool.filter((e) => e.cat === cat).forEach((e) => {
            const b = h('button', 'act-cat-item');
            b.appendChild(h('span', 'act-cat-name', e.n));
            b.appendChild(h('span', 'act-cat-desc', e.d || ''));
            b.onclick = () => { if (opts.onPick) opts.onPick(e); else actionFormDialog(e, cb); };
            grid.appendChild(b);
          });
          sec.appendChild(grid);
          body.appendChild(sec);
        });
      }
    });
  }

  function insertActionCode(ta, code) {
    const pos = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
    const before = ta.value.slice(0, pos);
    const txt = (before && !/\n$/.test(before) ? '\n' : '') + code;
    ta.value = before + txt + ta.value.slice(pos);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    try { ta.focus(); ta.selectionStart = ta.selectionEnd = pos + txt.length; } catch (e) { /* ignore */ }
  }

  /* ---------------- B：智能手写补全 ---------------- */
  /* 常用方法签名提示（仅用于悬停提示，参数以官方 wiki 为准） */
  const METHOD_SIG = {
    '消息': "方法.消息('文本')",
    '聊天': "方法.聊天('文本或指令')",
    '播放声音': "方法.播放声音('音效名或 xxx.ogg')",
    '播放音乐': "方法.播放音乐('音乐名')",
    '停止全部音乐': "方法.停止全部音乐()",
    '设置组件值': "方法.设置组件值('组件名', '属性', 值)",
    '取组件值': "方法.取组件值('组件名', '属性')",
    '播放动画': "方法.播放动画('组件名','属性',初始,最终,保持ms,固定,等待ms,过渡ms,'曲线')",
    '打开gui': "方法.打开gui('界面文件名，不带 .yml')",
    '打开HUD': "方法.打开HUD('hud文件名，不带 .yml')",
    '关闭HUD': "方法.关闭HUD('hud文件名，不带 .yml')",
    '打开二级界面': "方法.打开二级界面('界面文件名，不带 .yml')",
    '设置变量值': "方法.设置变量值('变量名', 值)",
    '更新变量值': "方法.更新变量值('变量名1','变量名2',...)",
    '取变量': "方法.取变量('变量名')",
    '删除变量': "方法.删除变量('变量名', 前缀1/0)",
    '延时': "方法.延时(毫秒)",
    '执行方法': "方法.执行方法('函数名')",
    '异步执行方法': "方法.异步执行方法('函数名')",
    '新建组件': "方法.新建组件('组件名', 'extends节点')",
    '删除组件': "方法.删除组件(方法.取组件('组件名'), '组件名', 前缀1/0)",
    'title': "方法.title('主标题','副标题',淡入tick,持续tick,淡出tick)",
    'actionbar': "方法.actionbar('文本')",
    '调试输出': "方法.调试输出('文本')",
    '打开网页': "方法.打开网页('https://...')",
    '模拟点击槽位': "方法.模拟点击槽位('槽位ID', 鼠标0/1/2, 'PICKUP', 隐藏0/1)",
    '删除物品': "方法.删除物品('槽位名', 前缀1/0)",
    '合并文本': "方法.合并文本('片段1', 片段2, ...)",
    '取文本长度': "方法.取文本长度('文本')",
    '取文本宽度': "方法.取文本宽度('文本')",
    '到整数': "方法.到整数(数字)",
    '取物品名': "方法.取物品名(物品)",
    '取物品数': "方法.取物品数(物品)",
    '关闭界面': "方法.关闭界面;",
    '重载界面': "方法.重载界面;"
  };

  /* 纯函数：根据光标前文本判断补全上下文（方法名 / 组件名）。
     返回 { type, items, tokenStart, token } 或 null。 */
  function assistContext(text, pos) {
    const before = String(text).slice(0, pos);
    let m = before.match(/方法\.(设置组件值|取组件值|播放动画|新建组件|删除组件)\(\s*'([^']*)$/);
    if (m) {
      const d = store.doc();
      const comps = d ? d.comps.filter((x) => x.type !== 'group').map((x) => x.name) : [];
      const q = m[2].toLowerCase();
      const items = comps.filter((n) => n.toLowerCase().indexOf(q) >= 0);
      return { type: 'comp', items, tokenStart: pos - m[2].length, token: m[2] };
    }
    m = before.match(/方法\.([\w一-龥]*)$/);
    if (m) {
      const q = (m[1] || '').toLowerCase();
      const items = schema.KNOWN_METHODS.filter((n) => n.toLowerCase().indexOf(q) === 0);
      return { type: 'method', items, tokenStart: pos - (m[1] || '').length, token: m[1] || '' };
    }
    return null;
  }

  /* 纯函数：检测「缺运算符拼接」。在已剥离字符串字面量的文本上扫描。
     A：值结尾（数字/中文/)/]）紧接「方法.方法名」——排除「组件名.属性」这种合法引用（属性名 lookahead）。
     B：数字紧接中文标识符（如 134方法 / 134背包）。
     返回 [{index, snippet}]，按位置去重。合法表达式不会命中。 */
  function findMissingOperators(stripped) {
    const out = [], seen = {};
    const push = (idx, sn) => { if (!seen[idx]) { seen[idx] = true; out.push({ index: idx, snippet: sn }); } };
    const reA = /[0-9\u4e00-\u9fa5)\]]\s*方法\.(?!(?:x|y|width|height|scale|alpha|distanceX|distanceY)\b)/g;
    const reB = /[0-9]\s*[\u4e00-\u9fa5]/g;
    let m;
    while ((m = reA.exec(stripped))) push(m.index, m[0]);
    while ((m = reB.exec(stripped))) push(m.index, m[0]);
    return out;
  }

  /* 纯函数：实时校验。先剥离字符串字面量再扫描，避免把文本里的「方法.x」误报。
     返回 { unknown:[未知名], bracketsOk:括号是否配对, missingOps:[缺运算符拼接] }。 */
  function checkCode(text) {
    const known = {};
    schema.KNOWN_METHODS.forEach((n) => { known[n.toLowerCase()] = true; });
    const stripped = String(text).replace(/'(?:\\.|[^'\\])*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');
    const unknown = [];
    const re = /(?:co\|\s*)?方法\s*\.\s*([\w一-龥]+)/g;
    let m;
    while ((m = re.exec(stripped))) {
      const name = m[1];
      if (!known[name.toLowerCase()] && unknown.indexOf(name) < 0) unknown.push(name);
    }
    const pairs = { ')': '(', ']': '[', '}': '{' };
    const stack = [];
    let ok = true;
    for (let i = 0; i < stripped.length; i++) {
      const ch = stripped[i];
      if (ch === '(' || ch === '[' || ch === '{') stack.push(ch);
      else if (ch === ')' || ch === ']' || ch === '}') { if (stack.pop() !== pairs[ch]) { ok = false; break; } }
    }
    if (stack.length) ok = false;
    return { unknown, bracketsOk: ok, missingOps: findMissingOperators(stripped) };
  }

  /* 给 DIY 文本框挂上：方法/组件补全下拉 + 签名提示 + 实时校验行 */
  function attachCodeAssist(ta, wrap) {
    wrap.classList.add('code-assist');
    const drop = h('div', 'ca-drop'); drop.hidden = true;
    const hint = h('div', 'ca-hint');
    const sig = h('span', 'ca-sig');
    const status = h('span', 'ca-status');
    hint.appendChild(sig); hint.appendChild(status);
    wrap.appendChild(drop); wrap.appendChild(hint);
    let items = [], active = -1, ctx = null, suppress = false;

    function closeDrop() { drop.hidden = true; drop.innerHTML = ''; items = []; active = -1; ctx = null; }
    function paint() { Array.prototype.forEach.call(drop.children, (el, i) => { el.className = 'ca-item' + (i === active ? ' active' : ''); }); }
    function refresh() {
      const before = ta.value.slice(0, ta.selectionStart);
      const sm = before.match(/方法\.([\w一-龥]+)\s*\([^)]*$/);
      let sigText = '';
      if (sm) { const key = Object.keys(METHOD_SIG).find((k) => k.toLowerCase() === sm[1].toLowerCase()); if (key) sigText = METHOD_SIG[key]; }
      sig.textContent = sigText;
      if (!ta.value.trim()) { status.textContent = ''; status.className = 'ca-status'; return; }
      const r = checkCode(ta.value);
      const msgs = [];
      if (!r.bracketsOk) msgs.push('括号不配对');
      if (r.unknown.length) msgs.push('未知方法: ' + r.unknown.join(', '));
      if (r.missingOps.length) msgs.push('缺运算符拼接: ' + r.missingOps.map((x) => x.snippet).join(', '));
      if (msgs.length) { status.textContent = msgs.join('；'); status.className = 'ca-status warn'; }
      else { status.textContent = '检查通过'; status.className = 'ca-status ok'; }
    }
    function accept(i) {
      if (!ctx || i < 0 || i >= items.length) return;
      const name = items[i];
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, ctx.tokenStart);
      const after = ta.value.slice(pos);
      ta.value = before + name + after;
      const np = before.length + name.length;
      ta.selectionStart = ta.selectionEnd = np;
      suppress = true;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      closeDrop();
      try { ta.focus(); } catch (e) { /* ignore */ }
      refresh();
    }
    function openDrop(context) {
      ctx = context;
      items = context.items.slice(0, 30);
      if (!items.length) { closeDrop(); return; }
      active = 0;
      drop.innerHTML = '';
      items.forEach((name, i) => {
        const it = h('div', 'ca-item' + (i === active ? ' active' : ''));
        it.textContent = (context.type === 'method' ? '方法.' : '') + name;
        it.onmousedown = (e) => { e.preventDefault(); accept(i); };
        drop.appendChild(it);
      });
      drop.style.top = (ta.offsetHeight + 2) + 'px';
      drop.hidden = false;
    }
    function update() {
      if (suppress) { suppress = false; refresh(); return; }
      refresh();
      const context = assistContext(ta.value, ta.selectionStart);
      if (context && context.items.length) openDrop(context); else closeDrop();
    }
    ta.addEventListener('input', update);
    ta.addEventListener('click', () => { refresh(); closeDrop(); });
    ta.addEventListener('keydown', (e) => {
      if (drop.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; paint(); }
      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); accept(active); }
      else if (e.key === 'Escape') { e.preventDefault(); closeDrop(); }
    });
    ta.addEventListener('blur', () => { setTimeout(closeDrop, 120); });
    refresh();
  }

  /* ---------------- D：逻辑流块编排 ---------------- */
  const FLOW_TAG = { action: '动作', if: '条件', loop: '循环', delay: '延时', custom: '代码' };
  /* 纯函数：把单个积木块（含嵌套子块）生成缩进代码 */
  function flowGenNode(node, ind) {
    const pad = new Array(ind + 1).join('  ');
    if (node.type === 'action') {
      let code = '';
      try { code = node.entry.build(node.vals); } catch (e) { code = ''; }
      return code.split('\n').map((l) => pad + l).join('\n');
    }
    if (node.type === 'delay') return pad + '方法.延时(' + actNum(node.ms, 1000) + ');';
    if (node.type === 'custom') return String(node.code || '').split('\n').map((l) => pad + l).join('\n');
    if (node.type === 'if') {
      const inner = node.children.map((c) => flowGenNode(c, ind + 1)).filter(Boolean).join('\n');
      return pad + 'if(' + (String(node.cond).trim() || 'true') + '){\n' + inner + '\n' + pad + '}';
    }
    if (node.type === 'loop') {
      const inner = node.children.map((c) => flowGenNode(c, ind + 1)).filter(Boolean).join('\n');
      return pad + '局部变量.index=0;\n' + pad + 'loop(' + actNum(node.n, 10) + ',{\n' + inner + '\n' + pad + '局部变量.index=局部变量.index+1;\n' + pad + '});';
    }
    return '';
  }
  function flowGen(root) {
    return (root.children || []).map((c) => flowGenNode(c, 0)).filter(Boolean).join('\n');
  }

  /* 积木编排器。DC.modal 为单实例，子弹窗（选动作/填参数）通过 onClose=reopen
     在关闭后带着同一棵 root 重新打开编排器，实现「打开子弹窗 → 返回」而不丢模型。 */
  function logicFlowDialog(cb, existingRoot) {
    const root = existingRoot || { type: 'root', children: [] };
    const reopen = () => logicFlowDialog(cb, root);
    const lbl = (t) => h('label', 'flow-lbl', t);

    function openBlockPicker(after) {
      const catOpts = {
        title: '选择动作块',
        exclude: ['条件判断', '循环', '延时'],
        hint: '选一个动作作为积木块。条件 / 循环 / 延时请用编排器里的专用块。',
        onClose: reopen,
        onPick: (entry) => {
          const vals = {};
          (entry.fields || []).forEach((f) => { vals[f.k] = f.def !== undefined ? f.def : ''; });
          actionFormDialog(entry, null, {
            title: '动作块', vals, saveText: '确定', catalogOpts: catOpts, onClose: reopen,
            onSave: (v) => { after(entry, v); }
          });
        }
      };
      actionCatalogDialog(null, catOpts);
    }

    DC.modal.open({
      title: '逻辑编排',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('用积木块搭逻辑：动作 / 条件 / 循环 / 延时 / 自定义代码，可嵌套、可上下排序。右侧实时预览生成的脚本，点「插入到光标处」写入。'));
        const layout = h('div', 'flow-layout');
        const left = h('div', 'flow-tree');
        const right = h('div', 'flow-side');
        const treeBody = h('div', 'flow-treebody');
        left.appendChild(treeBody);
        const pv = h('pre', 'act-form-preview flow-preview');
        const ins = h('button', 'btn primary block', '插入到光标处');
        ins.style.marginTop = '6px';
        right.appendChild(h('div', 'act-form-pvlabel', '生成预览'));
        right.appendChild(pv); right.appendChild(ins);
        layout.appendChild(left); layout.appendChild(right);
        body.appendChild(layout);

        function preview() { pv.textContent = flowGen(root) || '（空）'; }
        function addBar(container, arr) {
          const bar = h('div', 'flow-addbar');
          const mk = (label, fn) => { const b = h('button', 'btn xs', label); b.onclick = () => { fn(); rerender(); }; bar.appendChild(b); };
          mk('＋动作', () => openBlockPicker((e, v) => arr.push({ type: 'action', entry: e, vals: v })));
          mk('＋条件', () => arr.push({ type: 'if', cond: 'true', children: [] }));
          mk('＋循环', () => arr.push({ type: 'loop', n: 10, children: [] }));
          mk('＋延时', () => arr.push({ type: 'delay', ms: 1000 }));
          mk('＋代码', () => arr.push({ type: 'custom', code: '' }));
          container.appendChild(bar);
        }
        function renderNode(node, arr, idx, container, depth) {
          const wrap = h('div', 'flow-node flow-' + node.type);
          wrap.style.marginLeft = (depth * 14) + 'px';
          const head = h('div', 'flow-node-head');
          head.appendChild(h('span', 'flow-tag', FLOW_TAG[node.type] || node.type));
          const up = h('button', 'flow-ctl', '↑'); up.title = '上移'; up.disabled = idx === 0;
          up.onclick = () => { if (idx > 0) { arr.splice(idx, 1); arr.splice(idx - 1, 0, node); rerender(); } };
          const down = h('button', 'flow-ctl', '↓'); down.title = '下移'; down.disabled = idx === arr.length - 1;
          down.onclick = () => { if (idx < arr.length - 1) { arr.splice(idx, 1); arr.splice(idx + 1, 0, node); rerender(); } };
          const del = h('button', 'flow-ctl danger', '✕'); del.title = '删除块';
          del.onclick = () => { arr.splice(idx, 1); rerender(); };
          head.appendChild(up); head.appendChild(down); head.appendChild(del);
          wrap.appendChild(head);
          const bodyEl = h('div', 'flow-node-body');
          if (node.type === 'action') {
            bodyEl.appendChild(h('span', 'flow-summary', node.entry.n));
            const edit = h('button', 'btn xs', '编辑');
            edit.onclick = () => actionFormDialog(node.entry, null, {
              title: '编辑动作块', vals: node.vals, saveText: '保存', hideBack: true, onClose: reopen,
              onSave: (v) => { node.vals = v; }
            });
            bodyEl.appendChild(edit);
          } else if (node.type === 'if') {
            const inp = h('input', 'flow-input'); inp.value = node.cond; inp.placeholder = "条件，如 方法.取变量('x') == 1";
            inp.oninput = () => { node.cond = inp.value; preview(); };
            bodyEl.appendChild(lbl('条件')); bodyEl.appendChild(inp);
          } else if (node.type === 'loop') {
            const inp = h('input', 'flow-input'); inp.type = 'number'; inp.value = node.n;
            inp.oninput = () => { node.n = inp.value; preview(); };
            bodyEl.appendChild(lbl('次数')); bodyEl.appendChild(inp);
          } else if (node.type === 'delay') {
            const inp = h('input', 'flow-input'); inp.type = 'number'; inp.value = node.ms;
            inp.oninput = () => { node.ms = inp.value; preview(); };
            bodyEl.appendChild(lbl('毫秒')); bodyEl.appendChild(inp);
          } else if (node.type === 'custom') {
            const ta = h('textarea', 'flow-code'); ta.value = node.code; ta.placeholder = '手写任意脚本（DIY）';
            ta.oninput = () => { node.code = ta.value; preview(); };
            bodyEl.appendChild(ta);
          }
          wrap.appendChild(bodyEl);
          if (node.type === 'if' || node.type === 'loop') {
            const kids = h('div', 'flow-children');
            addBar(kids, node.children);
            node.children.forEach((c, i) => renderNode(c, node.children, i, kids, depth + 1));
            wrap.appendChild(kids);
          }
          container.appendChild(wrap);
        }
        function rerender() {
          treeBody.innerHTML = '';
          addBar(treeBody, root.children);
          root.children.forEach((n, i) => renderNode(n, root.children, i, treeBody, 0));
          preview();
        }
        ins.onclick = () => { const code = flowGen(root); DC.modal.close(); if (code && cb) cb(code); };
        rerender();
      }
    });
  }

  /* 改组件属性：选组件 + 属性 + 值 → 方法.设置组件值 */
  function actionsEditor(c) {
    const box = h('div', 'actions-editor');
    if (!c.actions) c.actions = {};
    let activeTa = null;          // 最近聚焦的脚本框：共享常用条的插入目标
    const taByKey = {};           // 事件键 → 该行 textarea（添加动作后定位新行用）
    const rebuild = () => {
      box.innerHTML = '';
      Object.keys(taByKey).forEach((k) => { delete taByKey[k]; });
      const keys = Object.keys(c.actions);
      keys.forEach((k) => {
        const r = h('div', 'action-row');
        const head = h('div', 'ah');
        const sel = h('select');
        schema.ACTIONS.forEach((a) => {
          const o = document.createElement('option');
          o.value = a;
          o.textContent = a + ' · ' + (schema.ACTION_DESC[a] || '');
          sel.appendChild(o);
        });
        if (schema.ACTIONS.indexOf(k) < 0) {
          // 导入的未知动作键：显示为自定义键，避免 select 空白后一改就丢脚本
          const o = document.createElement('option');
          o.value = k;
          o.textContent = k + ' · 自定义动作键（原样导出）';
          sel.appendChild(o);
        }
        sel.value = k;
        sel.dataset.tip = '<b>' + k + '</b>\n' + (schema.ACTION_DESC[k] || '导入的自定义动作键，原样导出');
        sel.onchange = () => {
          const v = sel.value;
          if (v === k) return;
          const v2 = c.actions[k];
          delete c.actions[k];
          if (v) {
            /* 撞键：目标键已有脚本时按行合并，不无声覆盖 */
            if (c.actions[v] && String(c.actions[v]).trim()) {
              c.actions[v] = String(c.actions[v]).replace(/\s*$/, '') + '\n' + v2;
            } else c.actions[v] = v2;
          }
          store.pushHistory('动作事件改名 ' + k + ' → ' + v);
          rebuild();
          DC.autosave && DC.autosave();
        };
        sel.style.flex = '1';
        sel.style.minWidth = '0';
        const rule = ruleBadge(schema.ACTION_RULES[k]);
        if (rule) head.appendChild(rule);
        const del = h('button', null, '✕');
        del.title = '删除这个动作';
        del.onclick = () => { delete c.actions[k]; store.pushHistory(); rebuild(); DC.autosave && DC.autosave(); };
        head.appendChild(sel); head.appendChild(del);
        const ta = h('textarea');
        ta.value = c.actions[k] || '';
        ta.placeholder = "方法.消息('hello');";
        ta.addEventListener('focus', () => { store.pushHistory(); activeTa = ta; });
        const emptyHint = h('div', 'act-empty-hint', '（空脚本：导出时会被忽略）');
        const refreshEmpty = () => { emptyHint.style.display = String(ta.value || '').trim() ? 'none' : ''; };
        ta.addEventListener('input', () => {
          c.actions[k] = ta.value;
          DC.autosave && DC.autosave();
          refreshEmpty();
        });
        refreshEmpty();
        taByKey[k] = ta;

        // 每行入口收敛：插入动作…（目录）/ 积木编排…，手写脚本框带补全
        const toolbar = h('div', 'act-toolbar');
        const catBtn = h('button', 'btn xs', '选择动作…');
        catBtn.title = '从分类目录选动作，填参数生成代码插入本行';
        catBtn.onclick = () => { activeTa = ta; actionCatalogDialog((code) => insertActionCode(ta, code)); };
        toolbar.appendChild(catBtn);
        const flowBtn = h('button', 'btn xs', '逻辑编排…');
        flowBtn.title = '用积木块搭嵌套逻辑（条件 / 循环 / 延时 / 动作 / 自定义代码）';
        flowBtn.onclick = () => { activeTa = ta; logicFlowDialog((code) => insertActionCode(ta, code)); };
        toolbar.appendChild(flowBtn);
        toolbar.appendChild(h('span', 'act-diy-hint', '或在下方手写脚本（DIY，带补全）'));
        const caWrap = h('div', 'code-assist');
        caWrap.appendChild(ta);
        attachCodeAssist(ta, caWrap);
        r.appendChild(head); r.appendChild(toolbar); r.appendChild(caWrap); r.appendChild(emptyHint);
        box.appendChild(r);
      });

      // 共享常用条（只在有动作时出现）：点一下填参数，插入当前活动行，不再每行重复一套
      if (keys.length) {
        const quick = h('div', 'act-quick');
        quick.appendChild(h('span', 'act-diy-hint', '常用：'));
        ACTION_TEMPLATES.forEach((tpl) => {
          const b = h('button', 'btn xs ghost', tpl.n);
          b.onclick = () => {
            const target = (activeTa && activeTa.isConnected) ? activeTa : taByKey[keys[0]];
            if (!target) return;
            const insert = (code) => insertActionCode(target, code);
            if (tpl.custom === 'setcomp') {
              const entry = ACTION_CATALOG.find((e) => e.n === '改组件属性');
              if (entry) { actionFormDialog(entry, insert); return; }
            }
            if (!tpl.ask) { insert(tpl.build()); return; }
            DC.inputDialog(Object.assign({ okText: '插入' }, tpl.ask)).then((v) => {
              if (v === null || !v.trim()) return;
              insert(tpl.build(v.trim()));
            });
          };
          quick.appendChild(b);
        });
        box.appendChild(quick);
      }

      const add = h('button', 'add-line', '+ 添加动作');
      add.onclick = () => addActionDialog(c, rebuild);
      box.appendChild(add);
    };

    /* 添加动作：先选挂在哪个事件上（排除已用、带中文说明），可顺手从目录带一段代码；
       不再盲目创建空 key。全部事件都用完时明确提示。
       放在 actionsEditor 内部：要访问本实例的 taByKey / activeTa。 */
    function addActionDialog(c, rebuild) {
      const free = schema.ACTIONS.filter((a) => !(a in (c.actions || {})));
      if (!free.length) {
        DC.toast('全部 ' + schema.ACTIONS.length + ' 个动作事件都已经有脚本了', 'warn');
        return;
      }
      let pick = free[0];
      DC.modal.open({
        title: '添加动作 · 选择事件',
        body: (body) => {
          body.appendChild(DC.modal.hint('动作挂在事件上：click=任意键点击，click_left / click_right=左右键，wheel=滚轮，create / remove=组件创建 / 销毁时，preRender / postRender=每帧……选一个事件，再放脚本进去。'));
          const list = h('div', 'add-key-list');
          free.forEach((a) => {
            const b = h('button', 'set-nav-item' + (a === pick ? ' on' : ''));
            b.style.cssText = 'width:100%;text-align:left;margin-bottom:4px;padding:7px 10px';
            const t = h('span', 'add-key-name');
            t.appendChild(h('b', null, a));
            t.appendChild(h('small', null, ' ' + (schema.ACTION_DESC[a] || '')));
            const rule = ruleBadge(schema.ACTION_RULES[a]);
            if (rule) t.appendChild(rule);
            b.appendChild(t);
            b.onclick = () => {
              pick = a;
              list.querySelectorAll('.on').forEach((x) => x.classList.remove('on'));
              b.classList.add('on');
            };
            list.appendChild(b);
          });
          body.appendChild(list);
        },
        footer: (foot) => {
          const cancel = h('button', 'btn', '取消');
          cancel.onclick = () => DC.modal.close();
          foot.appendChild(cancel);
          const empty = h('button', 'btn', '创建空脚本');
          empty.onclick = () => {
            c.actions[pick] = '';
            store.pushHistory();
            DC.modal.close();
            rebuild();
            DC.autosave && DC.autosave();
          };
          foot.appendChild(empty);
          const withCat = h('button', 'btn primary', '创建并从目录插入…');
          withCat.onclick = () => {
            c.actions[pick] = '';
            store.pushHistory();
            DC.modal.close();
            rebuild();
            DC.autosave && DC.autosave();
            setTimeout(() => {
              const ta = taByKey[pick];
              if (!ta) return;
              activeTa = ta;
              actionCatalogDialog((code) => insertActionCode(ta, code));
            }, 60);
          };
          foot.appendChild(withCat);
        }
      });
    }
    rebuild();
    return box;
  }

  /* ---------------- 锚定 ---------------- */
  /* 按客户端换算画布：分辨率 ÷ GUI 缩放 = 逻辑屏，可顺带等比缩放组件 */
  function fitClientApply(d, w, hh, scaleComps) {
    const sx = w / d.canvas.w, sy = hh / d.canvas.h;
    store.pushHistory('画布匹配客户端 ' + d.canvas.w + '×' + d.canvas.h + ' → ' + w + '×' + hh);
    if (scaleComps && (sx !== 1 || sy !== 1)) {
      d.comps.forEach((c) => {
        ['x', 'y', 'width', 'height'].forEach((k) => {
          const v = c.p[k];
          if (v === undefined || v === '' || R.isExpr(v)) return;   // 公式（居中/贴边）不动
          const n = parseFloat(v);
          if (Number.isFinite(n)) c.p[k] = R.round(k === 'x' || k === 'width' ? n * sx : n * sy);
        });
      });
    }
    d.canvas = { w, h: hh };
  }

  function fitClientDialog(d) {
    const RES = [
      { v: '1920x1080', n: '1920 × 1080 (1080p)' },
      { v: '2560x1440', n: '2560 × 1440 (2K)' },
      { v: '1366x768', n: '1366 × 768' },
      { v: '1280x720', n: '1280 × 720 (720p)' },
      { v: '3840x2160', n: '3840 × 2160 (4K)' }
    ];
    let res = '1920x1080';
    let gs = '3';

    DC.modal.open({
      title: '匹配客户端 · ' + (d.name || '界面'),
      body: (body) => {
        body.appendChild(DC.modal.hint('游戏里组件的坐标按「逻辑屏」计算：逻辑屏 = 屏幕分辨率 ÷ GUI 缩放。画布改成逻辑屏尺寸后，编辑器里摆哪游戏里就在哪。'));

        const selRes = selectBox(res, RES, () => {});
        body.appendChild(row('屏幕分辨率', selRes));
        const selGs = selectBox(gs, ['1', '2', '3', '4', '5'].map((v) => ({ v, n: '缩放 ' + v })), () => {});
        body.appendChild(row('GUI 缩放（视频设置里那个）', selGs));

        const calc = h('div', 'code-note');
        calc.style.margin = '4px 0';
        body.appendChild(calc);

        const chk = document.createElement('label');
        chk.className = 'chk';
        chk.innerHTML = '<input type="checkbox" checked> 同时按比例缩放已有组件的位置和尺寸（居中/贴边公式不动）';
        body.appendChild(chk);

        const upd = () => {
          const [rw, rh] = selRes.value.split('x').map(Number);
          const g = Math.max(1, +selGs.value);
          const w = Math.floor(rw / g), hh = Math.floor(rh / g);
          calc.innerHTML = '逻辑屏 = ' + rw + ' ÷ ' + g + ' = <b style="color:var(--accent)">' + w + ' × ' + hh + '</b>'
            + '（当前画布 ' + d.canvas.w + ' × ' + d.canvas.h + '）';
          return { w, h: hh };
        };
        selRes.onchange = upd; selGs.onchange = upd;
        upd();

        const btn = h('button', 'btn primary block', '应用：画布改为逻辑屏尺寸');
        btn.style.marginTop = '8px';
        btn.onclick = () => {
          const { w, h: hh } = upd();
          const scaleComps = chk.querySelector('input').checked;
          const from = d.canvas.w + '×' + d.canvas.h;
          fitClientApply(d, w, hh, scaleComps);
          DC.modal.close();
          DC.app.refreshAll();
          DC.toast('画布已从 ' + from + ' 改为 ' + w + '×' + hh + (scaleComps ? '，组件已等比缩放' : ''), 'ok');
        };
        body.appendChild(btn);
      }
    });
  }

  /* ---------------- 素材选择 ---------------- */
  function openAssetPicker(cb) {
    DC.modal.open({
      title: '选择贴图',
      wide: false,
      body: (body) => {
        const list = assets.list();
        if (!list.length) {
          body.appendChild(h('div', 'code-note', '素材库为空。把 PNG 拖到左侧「素材」页，或用画布直接拖入。'));
          return;
        }
        const grid = h('div', 'asset-grid');
        list.forEach((a) => {
          const it = h('div', 'asset-item');
          const img = h('img'); img.src = a.dataUrl;
          const nm = h('div', 'an', a.path);
          it.appendChild(img); it.appendChild(nm);
          it.onclick = () => { cb(a.path); DC.modal.close(); };
          grid.appendChild(it);
        });
        body.appendChild(grid);
      }
    });
  }

  /* ---------------- 裁剪与滚动：可视化视口编辑 ---------------- */
  let cropOverlay = null, cropSync = null, cropCleanup = null;
  let viewportCleanup = null;
  function closeCanvasCrop() {
    if (cropOverlay && cropOverlay.isConnected) cropOverlay.remove();
    cropOverlay = null; cropSync = null;
    document.body.classList.remove('crop-mode');
    if (cropCleanup) { try { cropCleanup(); } catch (e) { /* ignore */ } cropCleanup = null; }
  }
  function cleanupViewportEditor() {
    if (viewportCleanup) {
      const fn = viewportCleanup;
      viewportCleanup = null;
      try { fn(); } catch (e) { /* ignore */ }
    } else {
      closeCanvasCrop();
    }
  }

  function viewportEditor(c) {
    const wrap = h('div', 'vp-wrap');
    const num = (v, d) => R.evalNum(v, 0, d === undefined ? 0 : d);
    const r2 = (v) => Math.round(v * 100) / 100;
    const px = (v) => (Math.round(v * 100) / 100) + 'px';
    const box = () => ({ x: num(c.p.x), y: num(c.p.y), w: num(c.p.width), h: num(c.p.height) });
    function clip() {
      const b = box(), lw = num(c.p.limitWidth), lh = num(c.p.limitHeight);
      const active = lw > 0 && lh > 0;
      return {
        x: active ? num(c.p.limitX) : b.x, y: active ? num(c.p.limitY) : b.y,
        w: active ? lw : (b.w || 40), h: active ? lh : (b.h || 40), active
      };
    }

    wrap.appendChild(h('div', 'code-note',
      '蓝框＝裁剪视口，只露出框内部分。拖边角改大小、拖框体改位置；子组件坐标写 视口名.distanceY+偏移（横向 distanceX）即可跟随滚动。游戏里裁剪是组件级的，勾选「同步子组件」会把同一裁剪区写到引用本视口的组件。'));
    const clipWarn = h('div', 'code-note');
    clipWarn.style.display = 'none';
    const clipWarnText = h('span');
    const clipWarnFix = h('button', 'btn xs', '清除裁剪');
    clipWarnFix.type = 'button';
    clipWarnFix.style.marginLeft = '6px';
    clipWarnFix.onclick = () => {
      ['limitX', 'limitY', 'limitWidth', 'limitHeight'].forEach((k) => { delete c.p[k]; });
      store.pushHistory('清除裁剪');
      R.draw();
      DC.autosave && DC.autosave();
      paint();
      syncRaw();
    };
    clipWarn.appendChild(clipWarnText);
    clipWarn.appendChild(clipWarnFix);
    wrap.appendChild(clipWarn);

    const stage = h('div', 'vp-stage');
    const comp = h('div', 'vp-comp');
    const clipEl = h('div', 'vp-clip');
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach((m) => {
      const hd = h('div', 'vp-h vp-h-' + m); hd.dataset.drag = m; clipEl.appendChild(hd);
    });
    stage.appendChild(comp); stage.appendChild(clipEl);
    wrap.appendChild(stage);

    const legend = h('div', 'vp-legend');
    legend.appendChild(h('span', 'vp-lg-comp', '组件范围'));
    legend.appendChild(h('span', 'vp-lg-clip', '裁剪视口'));
    wrap.appendChild(legend);
    const read = h('div', 'vp-read'); wrap.appendChild(read);

    /* 数值精细面板：X/Y/宽/高 + 九宫格锚点 + 内容/滚动辅助 */
    const numWrap = h('div', 'vp-nums');
    const numInputs = {};
    function numField(label, k) {
      const f = h('div', 'vp-num');
      f.appendChild(h('label', null, label));
      const inp = inputNum(c.p[k] === undefined ? '' : c.p[k], (v) => {
        if (v === '' || v === null) delete c.p[k];
        else c.p[k] = v;
        // 不在单个字段输入时清空整组：用户按 X→Y→宽→高 顺序输入时，前面的空值不能把后面写好的值清掉
        R.draw(); paint(); syncScroll(); DC.autosave();
      }, { label: '裁剪' + label });
      bindFieldHistory(inp, '裁剪' + label);
      numInputs[k] = inp;
      f.appendChild(inp);
      return f;
    }
    numWrap.appendChild(numField('X', 'limitX'));
    numWrap.appendChild(numField('Y', 'limitY'));
    numWrap.appendChild(numField('宽', 'limitWidth'));
    numWrap.appendChild(numField('高', 'limitHeight'));
    wrap.appendChild(numWrap);

    const anchorRow = h('div', 'vp-anchor');
    [['↖', 0, 0], ['↑', 1, 0], ['↗', 2, 0],
     ['←', 0, 1], ['·', 1, 1], ['→', 2, 1],
     ['↙', 0, 2], ['↓', 1, 2], ['↘', 2, 2]].forEach(([icon, ai, aj]) => {
      const b = h('button', 'vp-anchor-btn', icon);
      b.type = 'button';
      b.title = '把裁剪区对齐到组件' + ['左', '中', '右'][ai] + ['上', '中', '下'][aj];
      b.onclick = () => {
        const b2 = box(), cl = clip();
        let x = cl.x, y = cl.y;
        if (ai === 0) x = b2.x;
        else if (ai === 1) x = b2.x + (b2.w - cl.w) / 2;
        else x = b2.x + b2.w - cl.w;
        if (aj === 0) y = b2.y;
        else if (aj === 1) y = b2.y + (b2.h - cl.h) / 2;
        else y = b2.y + b2.h - cl.h;
        c.p.limitX = r2(x); c.p.limitY = r2(y);
        c.p.limitWidth = r2(cl.w); c.p.limitHeight = r2(cl.h);
        applyLimitsToFollowers();
        store.pushHistory('对齐裁剪区'); R.draw(); DC.autosave(); paint(); syncNums(); syncRaw();
      };
      anchorRow.appendChild(b);
    });
    wrap.appendChild(anchorRow);

    const tools = h('div', 'vp-tools');
    const mkTool = (txt, fn, tip) => {
      const b = h('button', 'btn xs', txt);
      b.type = 'button';
      if (tip) b.title = tip;
      b.onclick = fn;
      tools.appendChild(b);
      return b;
    };
    mkTool('裁剪到内容', () => {
      const bb = contentBounds();
      if (!bb) { DC.toast('这个组件下面没有子组件/跟随组件', 'err'); return; }
      c.p.limitX = r2(bb.x); c.p.limitY = r2(bb.y);
      c.p.limitWidth = r2(bb.w); c.p.limitHeight = r2(bb.h);
      applyLimitsToFollowers();
      store.pushHistory('裁剪到内容'); R.draw(); DC.autosave(); paint(); syncNums(); syncRaw(); syncScroll();
    }, '把裁剪区设为所有子组件/滚动跟随组件的范围');
    mkTool('裁剪到选中子组件', () => {
      const others = store.selected().filter((x) => x.id !== c.id);
      if (!others.length) { DC.toast('先按住 Shift 选中子组件', 'err'); return; }
      const r = DC.interact.bounds(others.map((x) => x.id));
      if (!r) return;
      c.p.limitX = r2(r.x); c.p.limitY = r2(r.y);
      c.p.limitWidth = r2(r.w); c.p.limitHeight = r2(r.h);
      applyLimitsToFollowers();
      store.pushHistory('裁剪到选中子组件'); R.draw(); DC.autosave(); paint(); syncNums(); syncRaw(); syncScroll();
    }, '按住 Shift 选中子组件后，用它们的范围做裁剪区');
    mkTool('复制裁剪到同类', () => {
      const ids = store.selected().filter((x) => x.id !== c.id && x.type === c.type);
      if (!ids.length) { DC.toast('先按住 Shift 选中同类型组件', 'err'); return; }
      store.transaction(() => {
        ids.forEach((x) => {
          x.p.limitX = c.p.limitX; x.p.limitY = c.p.limitY;
          x.p.limitWidth = c.p.limitWidth; x.p.limitHeight = c.p.limitHeight;
        });
      }, '复制裁剪区');
      R.draw(); DC.autosave(); paint(); syncRaw();
    }, '把当前裁剪区复制给选中的同类型组件');
    mkTool('画布上裁剪', () => {
      openCanvasCrop();
    }, '在主画布上直接拖框裁剪，方向键 1px、Shift+方向键 10px 微调');
    wrap.appendChild(tools);

    const padRow = h('div', 'vp-pad');
    padRow.appendChild(h('span', 'vp-pad-lab', '内边距'));
    const padInp = document.createElement('input');
    padInp.type = 'number'; padInp.className = 'vp-pad-inp'; padInp.value = '0'; padInp.min = '0';
    const padApply = h('button', 'btn xs', '收缩');
    padApply.type = 'button';
    padApply.onclick = () => {
      const p = Math.max(0, parseFloat(padInp.value) || 0);
      if (!p) return;
      const cl = clip();
      const x = cl.x + p, y = cl.y + p;
      const w = Math.max(4, cl.w - p * 2), hh = Math.max(4, cl.h - p * 2);
      c.p.limitX = r2(x); c.p.limitY = r2(y); c.p.limitWidth = r2(w); c.p.limitHeight = r2(hh);
      store.pushHistory('裁剪内边距'); R.draw(); DC.autosave(); paint(); syncNums(); syncRaw();
    };
    padRow.appendChild(padInp); padRow.appendChild(padApply);
    wrap.appendChild(padRow);

    const PH = 150; let V = null, drag = null;
    function view() {
      const PW = stage.clientWidth || 264, PAD = 16;
      const b = box(), cl = clip();
      const x0 = Math.min(b.x, cl.x), y0 = Math.min(b.y, cl.y);
      const x1 = Math.max(b.x + b.w, cl.x + cl.w), y1 = Math.max(b.y + b.h, cl.y + cl.h);
      const ww = Math.max(1, x1 - x0), hh = Math.max(1, y1 - y0);
      const scale = Math.min((PW - PAD * 2) / ww, (PH - PAD * 2) / hh);
      return { scale, ox: (PW - ww * scale) / 2 - x0 * scale, oy: (PH - hh * scale) / 2 - y0 * scale };
    }
    function paint(forceV) {
      V = forceV || view();
      const b = box(), cl = clip(), s = V.scale;
      comp.style.left = px(V.ox + b.x * s); comp.style.top = px(V.oy + b.y * s);
      comp.style.width = px(Math.max(0, b.w * s)); comp.style.height = px(Math.max(0, b.h * s));
      clipEl.style.left = px(V.ox + cl.x * s); clipEl.style.top = px(V.oy + cl.y * s);
      clipEl.style.width = px(Math.max(2, cl.w * s)); clipEl.style.height = px(Math.max(2, cl.h * s));
      clipEl.classList.toggle('inactive', !cl.active);
      clipEl.classList.toggle('masked', cl.active);
      read.textContent = cl.active
        ? '裁剪区 ' + r2(cl.x) + ',' + r2(cl.y) + ' · ' + r2(cl.w) + '×' + r2(cl.h)
        : '未设裁剪区 — 拖动蓝框即可创建';
      const covers = cl.x <= b.x + 1 && cl.y <= b.y + 1
        && cl.x + cl.w >= b.x + b.w - 1 && cl.y + cl.h >= b.y + b.h - 1;
      clipWarn.style.display = (cl.active && !covers) ? '' : 'none';
      if (cl.active && !covers) {
        clipWarnText.textContent = '注意：当前裁剪区没有覆盖整个组件，游戏内只会显示裁剪框内的部分。';
      }
      syncNums();
      if (cropSync) cropSync();
    }

    /* 数值输入框跟随拖动/匹配按钮同步 */
    function syncNums() {
      Object.keys(numInputs).forEach((k) => {
        const inp = numInputs[k];
        if (!inp || document.activeElement === inp) return;
        const v = c.p[k];
        inp.value = v === undefined || v === null ? '' : v;
      });
    }

    /* 子组件 + 滚动跟随组件的整体范围 */
    function contentBounds() {
      const name = String(c.name || '');
      const list = store.comps().filter((x) => {
        if (x === c) return false;
        if (x.parent === c.id) return true;
        const vals = Object.keys(x.p || {}).map((k) => x.p[k]).filter((v) => typeof v === 'string');
        return vals.some((v) => v.indexOf(name + '.distanceX') >= 0 || v.indexOf(name + '.distanceY') >= 0);
      });
      if (!list.length) return null;
      return DC.interact.bounds(list.map((x) => x.id));
    }

    /* ---------- 画布直接裁剪 ---------- */
    function openCanvasCrop() {
      closeCanvasCrop();
      const main = document.getElementById('stage');
      if (!main) { DC.toast('画布还没准备好', 'err'); return; }
      const b0 = box();
      if (!(num(c.p.limitWidth) > 0 && num(c.p.limitHeight) > 0)) {
        c.p.limitX = b0.x; c.p.limitY = b0.y; c.p.limitWidth = b0.w; c.p.limitHeight = b0.h;
        R.draw(); paint(); syncRaw();
      }
      const overlay = h('div', 'crop-ghost');
      const hud = h('div', 'crop-hud');
      overlay.appendChild(hud);
      ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach((m) => {
        const hd = h('div', 'crop-h crop-h-' + m);
        hd.dataset.drag = m;
        overlay.appendChild(hd);
      });
      const done = h('button', 'crop-close', '完成');
      done.type = 'button';
      done.onclick = () => closeCanvasCrop();
      overlay.appendChild(done);
      main.appendChild(overlay);
      cropOverlay = overlay;
      document.body.classList.add('crop-mode');
      const slots = store.comps().filter((x) => x.type === 'slot').map((x) => DC.interact.rectOf(x));
      const clipNow = () => ({ x: num(c.p.limitX), y: num(c.p.limitY), w: num(c.p.limitWidth), h: num(c.p.limitHeight) });
      cropSync = () => {
        const cl = clipNow();
        overlay.style.left = cl.x + 'px';
        overlay.style.top = cl.y + 'px';
        overlay.style.width = Math.max(4, cl.w) + 'px';
        overlay.style.height = Math.max(4, cl.h) + 'px';
        hud.textContent = r2(cl.x) + ',' + r2(cl.y) + ' · ' + r2(cl.w) + '×' + r2(cl.h);
      };
      const zoom = () => (S.zoom || 1) * (S.guiSim ? S.guiSim.scale : 1);
      const snapTo = (v, cands, tol) => {
        let best = v, bd = tol + 1;
        cands.forEach((cv) => {
          const d = Math.abs(v - cv);
          if (d < bd) { bd = d; best = cv; }
        });
        return bd <= tol ? best : v;
      };
      const cands = () => {
        const bx = box();
        const cx = [bx.x, bx.x + bx.w], cy = [bx.y, bx.y + bx.h];
        slots.forEach((r) => { cx.push(r.x, r.x + r.w); cy.push(r.y, r.y + r.h); });
        return { cx, cy };
      };
      let drag = null;
      const onMove = (e) => {
        if (!drag) return;
        const s = zoom();
        const dx = (e.clientX - drag.px) / s, dy = (e.clientY - drag.py) / s;
        const st = drag.start, m = drag.mode;
        let x = st.x, y = st.y, w = st.w, hh = st.h;
        if (m === 'move') { x += dx; y += dy; }
        else {
          if (m.indexOf('w') >= 0) { x += dx; w -= dx; }
          if (m.indexOf('e') >= 0) w += dx;
          if (m.indexOf('n') >= 0) { y += dy; hh -= dy; }
          if (m.indexOf('s') >= 0) hh += dy;
        }
        if (w < 4) { if (m.indexOf('w') >= 0) x = st.x + st.w - 4; w = 4; }
        if (hh < 4) { if (m.indexOf('n') >= 0) y = st.y + st.h - 4; hh = 4; }
        const cc = cands(), tol = 4;
        if (m === 'move') {
          x = snapTo(x, cc.cx, tol); y = snapTo(y, cc.cy, tol);
        } else {
          if (m.indexOf('w') >= 0) x = snapTo(x, cc.cx, tol);
          if (m.indexOf('e') >= 0) x = snapTo(x + w, cc.cx, tol) - w;
          if (m.indexOf('n') >= 0) y = snapTo(y, cc.cy, tol);
          if (m.indexOf('s') >= 0) y = snapTo(y + hh, cc.cy, tol) - hh;
        }
        c.p.limitX = r2(x); c.p.limitY = r2(y); c.p.limitWidth = r2(w); c.p.limitHeight = r2(hh);
        applyLimitsToFollowers();
        R.draw(); paint(); syncRaw(); syncScroll();
      };
      const finishDrag = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        if (!drag) return;
        drag = null;
        store.pushHistory('画布裁剪'); DC.autosave();
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); closeCanvasCrop(); return; }
        const map = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        if (!map[e.key]) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const cl = clipNow();
        c.p.limitX = r2(cl.x + map[e.key][0] * step);
        c.p.limitY = r2(cl.y + map[e.key][1] * step);
        applyLimitsToFollowers();
        R.draw(); paint(); syncRaw(); syncScroll();
      };
      const onDown = (e, mode) => {
        e.preventDefault(); e.stopPropagation();
        finishDrag();
        const cl = clipNow();
        drag = { mode, px: e.clientX, py: e.clientY, start: { x: cl.x, y: cl.y, w: cl.w, h: cl.h } };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', finishDrag, { once: true });
        window.addEventListener('pointercancel', finishDrag, { once: true });
      };
      overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay || e.target === hud) onDown(e, 'move'); });
      Array.prototype.forEach.call(overlay.querySelectorAll('.crop-h'), (hd) => {
        hd.addEventListener('pointerdown', (e) => onDown(e, hd.dataset.drag));
      });
      document.addEventListener('keydown', onKey);
      cropCleanup = () => {
        finishDrag();
        document.removeEventListener('keydown', onKey);
      };
      cropSync();
      syncNums();
    }

    function onDown(e, mode) {
      e.preventDefault(); e.stopPropagation();
      const cl = clip();
      drag = { mode, px: e.clientX, py: e.clientY, start: { x: cl.x, y: cl.y, w: cl.w, h: cl.h }, V: view() };
      try { stage.setPointerCapture(e.pointerId); } catch (_) {}
    }
    function followers() {
      const name = String(c.name || '');
      if (!name) return [];
      return store.comps().filter((x) => {
        if (x === c) return false;
        const vals = Object.keys(x.p || {}).map((k) => x.p[k]).filter((v) => typeof v === 'string');
        return vals.some((v) => v.indexOf(name + '.distanceX') >= 0 || v.indexOf(name + '.distanceY') >= 0);
      });
    }
    function applyLimitsToFollowers() {
      if (!syncChk.checked) return 0;
      const lx = c.p.limitX, ly = c.p.limitY, lw = c.p.limitWidth, lh = c.p.limitHeight;
      let n = 0;
      followers().forEach((x) => {
        x.p.limitX = lx; x.p.limitY = ly; x.p.limitWidth = lw; x.p.limitHeight = lh;
        n++;
      });
      return n;
    }
    function removeLimitsFromFollowers(prev) {
      let n = 0;
      followers().forEach((x) => {
        const same = String(x.p.limitX) === String(prev.lx) && String(x.p.limitY) === String(prev.ly)
          && String(x.p.limitWidth) === String(prev.lw) && String(x.p.limitHeight) === String(prev.lh);
        if (same) {
          delete x.p.limitX; delete x.p.limitY; delete x.p.limitWidth; delete x.p.limitHeight;
          n++;
        }
      });
      return n;
    }
    function onMove(e) {
      if (!drag) return;
      const s = drag.start, vv = drag.V, m = drag.mode;
      const dwx = (e.clientX - drag.px) / vv.scale, dwy = (e.clientY - drag.py) / vv.scale;
      let x = s.x, y = s.y, w = s.w, h = s.h;
      if (m === 'move') { x = s.x + dwx; y = s.y + dwy; }
      else {
        if (m.indexOf('w') >= 0) { x = s.x + dwx; w = s.w - dwx; }
        if (m.indexOf('e') >= 0) { w = s.w + dwx; }
        if (m.indexOf('n') >= 0) { y = s.y + dwy; h = s.h - dwy; }
        if (m.indexOf('s') >= 0) { h = s.h + dwy; }
      }
      if (w < 4) { if (m.indexOf('w') >= 0) x = s.x + s.w - 4; w = 4; }
      if (h < 4) { if (m.indexOf('n') >= 0) y = s.y + s.h - 4; h = 4; }
      c.p.limitX = r2(x); c.p.limitY = r2(y); c.p.limitWidth = r2(w); c.p.limitHeight = r2(h);
      applyLimitsToFollowers();
      R.draw(); paint(vv); syncRaw();
    }
    function onUp(e) {
      if (!drag) return;
      drag = null;
      try { stage.releasePointerCapture(e.pointerId); } catch (_) {}
      store.pushHistory('裁剪视口'); DC.autosave(); paint(); syncScroll();
    }
    clipEl.addEventListener('pointerdown', (e) => { if (e.target === clipEl) onDown(e, 'move'); });
    Array.prototype.forEach.call(clipEl.querySelectorAll('.vp-h'), (hd) => {
      hd.addEventListener('pointerdown', (e) => onDown(e, hd.dataset.drag));
    });
    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerup', onUp);
    stage.addEventListener('pointercancel', onUp);

    const bar = h('div', 'vp-bar');
    const fill = h('button', 'btn xs', '匹配组件尺寸');
    fill.onclick = () => {
      const b = box();
      c.p.limitX = r2(b.x); c.p.limitY = r2(b.y); c.p.limitWidth = r2(b.w); c.p.limitHeight = r2(b.h);
      if (c.p.minDistanceY === undefined || c.p.minDistanceY === '') c.p.minDistanceY = 0;
      if (c.p.maxDistanceY === undefined || c.p.maxDistanceY === '') c.p.maxDistanceY = -100;
      applyLimitsToFollowers();
      store.pushHistory('匹配组件尺寸'); R.draw(); DC.autosave(); paint(); syncRaw(); syncScroll();
    };
    const clear = h('button', 'btn xs', '清除裁剪');
    clear.onclick = () => {
      closeCanvasCrop();
      const prev = { lx: c.p.limitX, ly: c.p.limitY, lw: c.p.limitWidth, lh: c.p.limitHeight };
      ['limitX', 'limitY', 'limitWidth', 'limitHeight'].forEach((k) => { delete c.p[k]; });
      removeLimitsFromFollowers(prev);
      store.pushHistory('清除裁剪'); R.draw(); DC.autosave(); paint(); syncRaw();
    };
    const reset = h('button', 'btn xs', '重置滚动');
    reset.onclick = () => {
      if (S.scroll) { delete S.scroll[c.id + '|distanceX']; delete S.scroll[c.id + '|distanceY']; }
      R.draw(); syncScroll();
    };
    const syncChk = h('input'); syncChk.type = 'checkbox'; syncChk.checked = true;
    const syncLab = h('label', 'chk');
    syncLab.style.cssText = 'font-size:10.5px;color:var(--text-dim);white-space:nowrap';
    syncLab.appendChild(syncChk);
    syncLab.appendChild(document.createTextNode(' 同步子组件'));
    bar.appendChild(fill); bar.appendChild(clear); bar.appendChild(reset); bar.appendChild(syncLab);
    wrap.appendChild(bar);
    if (R.isExpr(c.p.x) || R.isExpr(c.p.y) || R.isExpr(c.p.width) || R.isExpr(c.p.height)) {
      wrap.appendChild(h('div', 'code-note', '注意：组件的坐标/尺寸是表达式，裁剪值会写成固定数值，可能失去与父组件的联动。'));
    }

    const scrollSyncs = [];
    function scrollSection(ax, title) {
      const sec = h('div', 'vp-scroll');
      sec.appendChild(h('div', 'vp-scroll-h', title));
      const minK = 'minDistance' + ax, maxK = 'maxDistance' + ax, curK = 'distance' + ax;
      const nums = h('div', 'vp-scroll-nums');
      const minInp = inputText(c.p[minK], (v) => { c.p[minK] = v; DC.autosave(); sync(); syncRaw(); }, { placeholder: '最小' });
      const maxInp = inputText(c.p[maxK], (v) => { c.p[maxK] = v; DC.autosave(); sync(); syncRaw(); }, { placeholder: '最大' });
      nums.appendChild(minInp); nums.appendChild(h('span', 'vp-tilde', '~')); nums.appendChild(maxInp);
      sec.appendChild(nums);
      const slider = h('input', 'vp-slider'); slider.type = 'range'; slider.step = '1';
      const pv = h('span', 'vp-pv', '0');
      const srow = h('div', 'vp-slider-row'); srow.appendChild(slider); srow.appendChild(pv);
      sec.appendChild(srow);
      function sync() {
        const lo = num(c.p[minK]), hi = num(c.p[maxK]);
        const a = Math.min(lo, hi), b2 = Math.max(lo, hi);
        slider.min = a; slider.max = b2 === a ? a + 1 : b2;
        const sk = c.id + '|' + curK;
        const cur = S.scroll && typeof S.scroll[sk] === 'number' ? S.scroll[sk] : num(c.p[curK]);
        slider.value = Math.max(+slider.min, Math.min(+slider.max, cur));
        pv.textContent = slider.value;
      }
      slider.addEventListener('input', () => {
        S.scroll = S.scroll || {}; S.scroll[c.id + '|' + curK] = +slider.value;
        pv.textContent = slider.value; R.draw();
      });
      sync(); scrollSyncs.push(sync);
      return sec;
    }
    wrap.appendChild(scrollSection('Y', '纵向滚动 distanceY（拖动预览）'));
    wrap.appendChild(scrollSection('X', '横向滚动 distanceX（拖动预览）'));

    /* 滚动容器一体化：自动范围 + 把选中子组件绑定到 distanceX/Y */
    const scrollTools = h('div', 'vp-tools');
    const mkS = (txt, fn, tip) => {
      const b = h('button', 'btn xs', txt);
      b.type = 'button';
      if (tip) b.title = tip;
      b.onclick = fn;
      scrollTools.appendChild(b);
    };
    mkS('自动滚动范围', () => {
      const cb = contentBounds();
      if (!cb) { DC.toast('这个组件下面没有子组件/跟随组件', 'err'); return; }
      const cl = clip();
      c.p.minDistanceY = 0;
      c.p.maxDistanceY = r2(Math.min(0, -(cb.h - cl.h)));
      c.p.minDistanceX = 0;
      c.p.maxDistanceX = r2(Math.min(0, -(cb.w - cl.w)));
      store.pushHistory('自动滚动范围'); R.draw(); DC.autosave(); paint(); syncScroll(); syncRaw();
      DC.toast('已按内容高度设置滚动范围', 'ok');
    }, '内容比视口大时，自动设置上下/左右可滚动范围');
    mkS('绑定选中子组件', () => {
      const others = store.selected().filter((x) => x.id !== c.id);
      if (!others.length) { DC.toast('先按住 Shift 选中要滚动的子组件', 'err'); return; }
      const b = box();
      store.transaction(() => {
        others.forEach((x) => {
          const r = DC.interact.rectOf(x);
          const ox = r.x - b.x, oy = r.y - b.y;
          x.p.x = c.name + '.x+' + c.name + '.distanceX+' + r2(ox);
          x.p.y = c.name + '.y+' + c.name + '.distanceY+' + r2(oy);
          x.p.limitX = c.p.limitX; x.p.limitY = c.p.limitY;
          x.p.limitWidth = c.p.limitWidth; x.p.limitHeight = c.p.limitHeight;
        });
      }, '绑定滚动子组件');
      R.draw(); DC.autosave(); paint(); syncScroll(); syncRaw();
      DC.toast('已把 ' + others.length + ' 个子组件绑定到滚动位移', 'ok');
    }, '按住 Shift 选中子组件后，把它们的坐标改成 视口.distanceX/Y+偏移');
    wrap.appendChild(scrollTools);
    wrap.appendChild(h('div', 'code-note', '滚动容器：先「匹配组件尺寸」建视口 → 选中视口和子组件点「绑定选中子组件」→「自动滚动范围」。游戏里拖动视口就会带动子组件。'));
    function syncScroll() { scrollSyncs.forEach((f) => f()); }

    const advT = h('button', 'btn xs block vp-adv-t', '原始数值（高级）');
    const adv = h('div', 'vp-adv'); adv.style.display = 'none';
    advT.onclick = () => { adv.style.display = adv.style.display === 'none' ? '' : 'none'; };
    const rawInputs = {};
    function rawInput(k) {
      const inp = inputText(c.p[k], (v) => { c.p[k] = v; R.draw(); DC.autosave(); paint(); syncScroll(); }, {});
      rawInputs[k] = inp; return inp;
    }
    adv.appendChild(row('裁剪X', rawInput('limitX'), '官方【*】：每帧重新计算', schema.RULES.frame));
    adv.appendChild(row('裁剪Y', rawInput('limitY'), '官方【*】：每帧重新计算', schema.RULES.frame));
    adv.appendChild(row('裁剪宽', rawInput('limitWidth'), '官方【*】：每帧重新计算', schema.RULES.frame));
    adv.appendChild(row('裁剪高', rawInput('limitHeight'), '官方【*】：每帧重新计算', schema.RULES.frame));
    adv.appendChild(row2('minY', rawInput('minDistanceY'), 'maxY', rawInput('maxDistanceY'), [schema.RULES.frame, schema.RULES.frame]));
    adv.appendChild(row('distanceY', rawInput('distanceY'), '官方【/】：初始化时计算一次', schema.RULES.init));
    adv.appendChild(row2('minX', rawInput('minDistanceX'), 'maxX', rawInput('maxDistanceX'), [schema.RULES.frame, schema.RULES.frame]));
    adv.appendChild(row('distanceX', rawInput('distanceX'), '官方【/】：初始化时计算一次', schema.RULES.init));
    function syncRaw() {
      Object.keys(rawInputs).forEach((k) => {
        const inp = rawInputs[k];
        if (inp && document.activeElement !== inp) inp.value = c.p[k] === undefined ? '' : c.p[k];
      });
    }
    wrap.appendChild(advT); wrap.appendChild(adv);

    const ro = window.ResizeObserver ? new ResizeObserver(() => { if (stage.isConnected && !drag) paint(); }) : null;
    if (ro) ro.observe(stage);
    viewportCleanup = () => {
      closeCanvasCrop();
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerup', onUp);
      stage.removeEventListener('pointercancel', onUp);
      if (ro) ro.disconnect();
    };
    paint(); syncScroll();
    return wrap;
  }

  /* ---------------- 组件面板 ---------------- */
  function renderComp(c) {
    root.innerHTML = '';
    if (c && c.p) {
      const lw = R.evalNum(c.p.limitWidth, 0, 0), lh = R.evalNum(c.p.limitHeight, 0, 0);
      if (lw > 0 && lh > 0) {
        const lx = R.evalNum(c.p.limitX, 0, 0), ly = R.evalNum(c.p.limitY, 0, 0);
        const bx = R.evalNum(c.p.x, 0, 0), by = R.evalNum(c.p.y, 0, 0);
        const bw = R.evalNum(c.p.width, 0, 0), bh = R.evalNum(c.p.height, 0, 0);
        const covers = lx <= bx + 1 && ly <= by + 1 && lx + lw >= bx + bw - 1 && ly + lh >= by + bh - 1;
        if (!covers) {
          const warn = h('div', 'code-note',
            '该组件设置了裁剪区，游戏内只会显示裁剪框内的部分；不想裁剪请点右边的「清除裁剪」。');
          const fix = h('button', 'btn xs', '清除裁剪');
          fix.type = 'button';
          fix.style.marginLeft = '6px';
          fix.onclick = () => {
            ['limitX', 'limitY', 'limitWidth', 'limitHeight'].forEach((k) => { delete c.p[k]; });
            store.pushHistory('清除裁剪');
            R.draw();
            DC.autosave && DC.autosave();
            DC.app.refreshAll();
            if (DC.toast) DC.toast('已清除裁剪，实时同步后重载界面生效', 'ok');
          };
          warn.appendChild(fix);
          root.appendChild(warn);
        }
      }
    }
    const t = schema.TYPES[c.type] || {};

    const head = h('div', 'is-group');
    const headBody = h('div', 'is-body');
    let nameBefore = c.name;
    const nameInp = inputText(c.name, (v) => {
      c.name = v;
      R.draw();
      store.emit('liveprop');
      DC.autosave && DC.autosave();
    });
    nameInp.addEventListener('focus', () => { nameBefore = c.name; });
    nameInp.addEventListener('blur', () => {
      if (/[\r\n\t]/.test(c.name)) {
        c.name = nameBefore;
        DC.toast('组件名不能包含换行或制表符', 'err');
        DC.app.refreshAll();
        return;
      }
      const target = c.name.trim() || store.nextName(t.name || '组件');
      // 改名时同步所有引用（表达式、动作里的组件名）
      const final = DC.ops && DC.ops.renameComp ? DC.ops.renameComp(c, nameBefore, target) : store.uniqueName(target, c);
      c.name = final;
      nameBefore = final;
      DC.app.refreshAll();
    });
    headBody.appendChild(row('名称', nameInp));
    headBody.appendChild(row('类型', (() => {
      const d = h('div');
      d.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:11px;color:var(--text-dim)';
      d.innerHTML = `<span style="font-size:13px">${t.icon || '▢'}</span><span>${t.name || c.type}</span><span style="color:var(--muted);font-family:monospace;font-size:10px">type: ${t.yml || '-'}</span>`;
      return d;
    })()));
    head.appendChild(headBody);
    root.appendChild(head);

    // 位置与尺寸
    root.appendChild(groupEl('位置与尺寸', true, (body) => {
      const st0 = DC.ops.posGet(c);
      let basis = st0.basis;
      let parent = st0.parent || DC.ops.posDefaultParent(c);
      let ax = st0.ax || 'center', ay = st0.ay || 'middle';
      let ox = DC.ops.posOff(c.p.x), oy = DC.ops.posOff(c.p.y);
      let advanced = basis === 'abs' && (R.isExpr(c.p.x) || R.isExpr(c.p.y));

      const seg = h('div', 'basis-seg');
      const dyn = h('div', 'basis-dyn');
      const noteBox = h('div');
      const prev = h('div', 'code-note basis-preview');
      const segBtns = {};

      function paintPreview() { prev.textContent = 'X = ' + (c.p.x == null ? '' : c.p.x) + '    Y = ' + (c.p.y == null ? '' : c.p.y); }
      function commit() { R.draw(); DC.layers.render(); store.emit('liveprop'); DC.autosave(); paintPreview(); }
      function applyGen() { DC.ops.posApply(c, { basis, parent, ax, ay }, ox, oy); commit(); }
      function paintSeg() { Object.keys(segBtns).forEach((k) => segBtns[k].classList.toggle('active', k === basis && !advanced)); }
      function setBasis(b) {
        basis = b; advanced = false; advBtn.classList.remove('active');
        ox = DC.ops.posOff(c.p.x); oy = DC.ops.posOff(c.p.y);
        store.pushHistory('定位基准'); applyGen(); renderDyn(); paintSeg();
      }
      [['abs', '绝对'], ['parent', '父组件'], ['screen', '屏幕']].forEach(([k, n]) => {
        const b = h('button', 'btn xs basis-btn', n); b.type = 'button';
        b.onclick = () => setBasis(k); segBtns[k] = b; seg.appendChild(b);
      });
      const advBtn = h('button', 'btn xs basis-adv', '高级表达式'); advBtn.type = 'button';
      advBtn.classList.toggle('active', advanced);
      advBtn.onclick = () => { advanced = !advanced; advBtn.classList.toggle('active', advanced); renderDyn(); paintSeg(); };
      seg.appendChild(advBtn);
      body.appendChild(seg);
      body.appendChild(dyn);
      body.appendChild(noteBox);

      /* 分组关系说明：分组只用于整理 + 一起拖动；坐标基准仍由四种模式决定，导出时组名展开 */
      function paintGroupNote() {
        noteBox.innerHTML = '';
        const par = c.parent ? store.byId(c.parent) : null;
        if (!par || (par.type !== 'group' && par.type !== 'foreach')) return;
        const tip = par.type === 'group'
          ? '所属分组：' + par.name + '。拖动分组会带动组内组件；坐标可选绝对/父组件/屏幕，导出时分组名会自动展开（龙核没有分组组件）。'
          : '所属重复器：' + par.name + '。坐标可选绝对/父组件/屏幕，导出时重复器内部组件写作 body。';
        noteBox.appendChild(h('div', 'code-note', tip));
        if (par.type === 'group' && basis === 'abs' && !advanced) {
          const b = h('button', 'btn xs', '坐标改为相对分组');
          b.type = 'button';
          b.title = '写入 ' + par.name + '.x + 偏移，拖动分组时坐标自动联动';
          b.onclick = () => {
            store.pushHistory('相对分组坐标');
            if (DC.ops.posMakeParent(c, par.name)) {
              basis = 'parent'; parent = par.name; advanced = false;
              advBtn.classList.remove('active');
              ox = DC.ops.posOff(c.p.x); oy = DC.ops.posOff(c.p.y);
              commit(); renderDyn(); paintSeg();
            }
          };
          noteBox.appendChild(b);
        }
      }

      function numInp(val, onnum) {
        const i = h('input'); i.type = 'number'; i.value = val; i.className = 'basis-num';
        i.addEventListener('input', () => onnum(parseFloat(i.value) || 0));
        return i;
      }
      function sel(val, opts, onch) {
        const s = h('select'); s.className = 'select sm';
        opts.forEach(([v, n]) => { const o = h('option', null, n); o.value = v; s.appendChild(o); });
        s.value = val; s.addEventListener('change', () => onch(s.value)); return s;
      }
      function fld(label, node) { const f = h('div', 'field'); f.appendChild(h('label', null, label)); const bx = h('div', 'fin'); bx.appendChild(node); f.appendChild(bx); return f; }

      function renderDyn() {
        dyn.innerHTML = '';
        if (advanced) {
          const xAdv = inputText(c.p.x, (v) => { c.p.x = v; commit(); }, { expr: true, axis: 'x' });
          const yAdv = inputText(c.p.y, (v) => { c.p.y = v; commit(); }, { expr: true, axis: 'y' });
          const rAdv = row2('X', xAdv, 'Y', yAdv, [schema.RULES.frame, schema.RULES.frame]);
          bindScrubRow(rAdv, [{ inp: xAdv, key: 'x' }, { inp: yAdv, key: 'y' }]);
          dyn.appendChild(rAdv);
          paintGroupNote();
          return;
        }
        if (basis === 'parent') {
          const d = store.doc();
          const opts = (d ? d.comps : []).filter((x) => x.id !== c.id
            && (!DC.isEditorOnly(x.type) || x.type === 'group')).map((x) => [x.name, x.name]);
          if (opts.length && !opts.some((o) => o[0] === parent)) parent = opts[0][0];
          dyn.appendChild(fld('父组件', sel(parent, opts.length ? opts : [['', '（无可选组件）']], (v) => { parent = v; store.pushHistory('定位父组件'); applyGen(); })));
          const xOff = numInp(ox, (v) => { ox = v; applyGen(); });
          const yOff = numInp(oy, (v) => { oy = v; applyGen(); });
          const rOff = row2('X偏移', xOff, 'Y偏移', yOff);
          bindScrubRow(rOff, [{ inp: xOff, key: 'x偏移' }, { inp: yOff, key: 'y偏移' }]);
          dyn.appendChild(rOff);
        } else if (basis === 'screen') {
          dyn.appendChild(row2('X锚', sel(ax, [['left', '左缘'], ['center', '居中'], ['right', '右缘']], (v) => { ax = v; store.pushHistory('屏幕锚点'); applyGen(); }),
            'Y锚', sel(ay, [['top', '上缘'], ['middle', '居中'], ['bottom', '下缘']], (v) => { ay = v; store.pushHistory('屏幕锚点'); applyGen(); })));
          const xOff = numInp(ox, (v) => { ox = v; applyGen(); });
          const yOff = numInp(oy, (v) => { oy = v; applyGen(); });
          const rOff = row2('X偏移', xOff, 'Y偏移', yOff);
          bindScrubRow(rOff, [{ inp: xOff, key: 'x偏移' }, { inp: yOff, key: 'y偏移' }]);
          dyn.appendChild(rOff);
        } else {
          const xAbs = numInp(DC.ops.posOff(c.p.x), (v) => { c.p.x = v; c.pos = { basis: 'abs', parent, ax, ay }; commit(); });
          const yAbs = numInp(DC.ops.posOff(c.p.y), (v) => { c.p.y = v; c.pos = { basis: 'abs', parent, ax, ay }; commit(); });
          const rAbs = row2('X', xAbs, 'Y', yAbs, [schema.RULES.frame, schema.RULES.frame]);
          bindScrubRow(rAbs, [{ inp: xAbs, key: 'x' }, { inp: yAbs, key: 'y' }]);
          dyn.appendChild(rAbs);
        }
        paintGroupNote();
      }
      renderDyn(); paintSeg();

      const wInp = inputText(c.p.width, (v) => { c.p.width = v; R.draw(); store.emit('liveprop'); DC.autosave(); }, { expr: true });
      const hInp = inputText(c.p.height, (v) => { c.p.height = v; R.draw(); store.emit('liveprop'); DC.autosave(); }, { expr: true });
      const rWH = row2('宽', wInp, '高', hInp, [schema.RULES.frame, schema.RULES.frame]);
      bindScrubRow(rWH, [{ inp: wInp, key: 'width' }, { inp: hInp, key: 'height' }]);
      body.appendChild(rWH);
      body.appendChild(prev); paintPreview();

      const btns = h('div');
      btns.style.cssText = 'display:flex;gap:4px;margin-top:2px';
      const bc = h('button', 'btn xs', '屏幕居中');
      bc.dataset.tip = '按<b>游戏屏幕</b>两向居中：写入 方法.取屏幕宽度/2-宽度/2 这类表达式，<br>和分辨率 / GUI 缩放无关，换机器也不会偏。撤销 Ctrl+Z';
      bc.onclick = () => DC.ops.screenAlign('both');
      const bb = h('button', 'btn xs', '批量定位…');
      bb.dataset.tip = '对一批组件统一设置定位基准 / 父组件 / 偏移，一次撤销';
      bb.onclick = () => DC.ops.posBatchDialog();
      btns.appendChild(bc); btns.appendChild(bb);
      body.appendChild(btns);
    }));

    // 类型属性
    if ((t.fields || []).length) {
      const normal = t.fields.filter((f) => !f.adv);
      const adv = t.fields.filter((f) => f.adv);
      root.appendChild(groupEl(t.name + ' 属性', true, (body) => {
        normal.forEach((f) => {
          if (c.type === 'slot' && f.k === 'identifier') { body.appendChild(slotIdField(c)); return; }
          body.appendChild(buildField(f, c, () => DC.app.refreshAll()));
        });
        if (c.type === 'slot') {
          const doc = store.doc();
          const id = String(c.p.identifier || '');
          const registered = !!id && doc.slotConfig && doc.slotConfig[id] !== undefined;
          const isContainer = /^container_/i.test(id);
          const tipBox = h('div', 'slot-reg' + (isContainer || registered ? ' ok' : ' warn'));
          if (!id) {
            tipBox.innerHTML = '先在上方填 <b>identifier</b>（槽位名）';
          } else if (isContainer) {
            tipBox.innerHTML = '<code>' + escHtml(id) + '</code> 是原版背包槽，不需要登记';
          } else if (registered) {
            tipBox.innerHTML = '<code>' + escHtml(id) + '</code> 已登记。'
              + '<button class="btn xs" data-edit="' + escHtml(id) + '">编辑规则</button>';
          } else {
            tipBox.innerHTML = '<b>未登记</b>：这个槽位名进游戏放不进物品。'
              + '<button class="btn xs primary" data-edit="' + escHtml(id) + '">去登记</button>';
          }
          const eb = tipBox.querySelector('[data-edit]');
          if (eb) eb.onclick = () => {
            if (DC.app.openSlotCfgEditor) DC.app.openSlotCfgEditor(registered ? id : '');
            else DC.toast('编辑器未就绪', 'err');
          };
          body.appendChild(tipBox);
          const gb = h('button', 'btn xs block', '▦ 批量生成槽位网格…');
          gb.style.marginTop = '6px';
          gb.dataset.tip = '行×列批量生成槽位，自动命名与定位，可锚定父组件';
          gb.onclick = () => slotGridDialog();
          body.appendChild(gb);
        }
      }));
      if (adv.length) {
        root.appendChild(groupEl('高级字段', false, (body) => {
          adv.forEach((f) => body.appendChild(buildField(f, c, () => DC.app.refreshAll())));
        }));
      }
    }

    // 提示
    root.appendChild(groupEl('悬浮提示 tip', false, (body) => {
      body.appendChild(tipsField({ k: 'tip', label: '内容' }, c, () => DC.app.refreshAll()));
    }));

    // 动作（有动作时默认展开，折叠记忆仍以用户手动切换为准）
    root.appendChild(groupEl('动作 actions', !!(c.actions && Object.keys(c.actions).length), (body) => {
      body.appendChild(actionsEditor(c));
    }));

    // 定位/滚动
    root.appendChild(groupEl('裁剪与滚动', false, (body) => {
      body.appendChild(viewportEditor(c));
    }));

    // 备注 / 评论 + 母版信息
    root.appendChild(groupEl('备注 / 评论', false, (body) => {
      if (c.masterId) {
        const mp = DC.projects && DC.projects.active ? DC.projects.active() : null;
        const mm = (mp && mp.masters) || {};
        const m = mm[c.masterId];
        body.appendChild(h('div', 'code-note', '母版实例：' + (m ? m.name : '（母版已删除，保留当前样式）')));
      }
      const ta = document.createElement('textarea');
      ta.className = 'proj-code';
      ta.style.height = '54px';
      ta.value = c.comment || '';
      ta.placeholder = '给这个组件留备注，导出 yml 不会包含';
      ta.oninput = () => {
        c.comment = ta.value.trim() || undefined;
        DC.autosave();
      };
      body.appendChild(ta);
    }));

    // 高级
    root.appendChild(groupEl('缩放与动画', false, (body) => {
      const bAnim = h('button', 'btn xs block', '✨ 关键帧动画编辑器（多通道 / 时间轴）');
      bAnim.style.marginBottom = '6px';
      bAnim.dataset.tip = '逐通道关键帧：时间、值、缓动；播放使用编辑器虚拟时间，导出生成 方法.取界面存活时间 表达式';
      bAnim.onclick = () => DC.anim.open();
      body.appendChild(bAnim);
      if (c.anim && c.anim.tracks) {
        const n = Object.keys(c.anim.tracks).reduce((s, k) => s + c.anim.tracks[k].length, 0);
        body.appendChild(h('div', 'code-note', '已有关键帧：' + Object.keys(c.anim.tracks).length + ' 个通道 / ' + n + ' 个关键帧，时长 ' + c.anim.duration + 'ms' + (c.anim.loop ? ' · 循环' : '')));
      }
      body.appendChild(row2('缩放', inputText(c.p.scale === undefined ? '1' : c.p.scale, (v) => { c.p.scale = v; R.draw(); store.emit('liveprop'); DC.autosave(); }, { expr: true }),
        '透明', inputText(c.p.alpha === undefined ? '1' : c.p.alpha, (v) => { c.p.alpha = v; R.draw(); store.emit('liveprop'); DC.autosave(); }, { expr: true }), [schema.RULES.frame, schema.RULES.frame]));
      body.appendChild(h('div', 'code-note', '以下 f* 属性只影响绘制，不改变点击范围'));
      [['fscale', '动画缩放'], ['frotatex', '旋转X'], ['frotatey', '旋转Y'], ['frotatez', '旋转Z'], ['fx', '偏移X'], ['fy', '偏移Y']].forEach(([k, l]) => {
        body.appendChild(row(l, inputText(c.p[k], (v) => { c.p[k] = v; R.draw(); DC.autosave(); }, {}), '仅显示效果，不影响点击判定', schema.RULES.visual));
      });
    }));

    root.appendChild(groupEl('可见与交互', false, (body) => {
      body.appendChild(row('可见', toggle(c.p.visible, (v) => { if (v) delete c.p.visible; else c.p.visible = 'false'; DC.app.refreshAll(); }), 'false 时组件不显示，也点不到', schema.RULES.frame));
      body.appendChild(row('可交互', toggle(c.p.enable, (v) => { if (v) delete c.p.enable; else c.p.enable = 'false'; DC.app.refreshAll(); }), 'false 时仍显示但鼠标点不动', schema.RULES.frame));

      body.appendChild(h('div', 'code-note', '下面两项只影响编辑器，不写进 yml：'));
      body.appendChild(switchRow('锁定', c.locked, (v) => {
        store.patchComp(c.id, { locked: v });
        DC.app.refreshAll();
      }, '锁定后画布上仍可选中，但拖不动，防止手滑改位置'));
      body.appendChild(switchRow('冻结', c.frozen, (v) => {
        store.patchComp(c.id, { frozen: v });
        if (v) S.sel = [];
        DC.app.refreshAll();
        DC.toast(v ? '已冻结：画布上点不到，只能从右侧图层选中' : '已解冻', 'ok');
      }, '冻结后画布上完全没反应：点不到、框选选不到，只能从右侧图层选中'));
      if (c.frozen) {
        const tip = h('div', 'frozen-tip');
        tip.innerHTML = '❄ 这个组件已冻结，画布上点不到它。<br>要改位置请先在这里关掉「冻结」。';
        body.appendChild(tip);
      }
    }));

    root.appendChild(groupEl('分组', false, (body) => {
      const b1 = h('button', 'btn xs block', '移入分组…');
      b1.onclick = () => moveToGroup(c);
      const b2 = h('button', 'btn xs block', '解除分组');
      b2.style.marginTop = '4px';
      b2.onclick = () => { store.patchComp(c.id, { parent: null }); DC.app.refreshAll(); };
      body.appendChild(b1); body.appendChild(b2);
      if (c.type === 'group' || c.type === 'foreach') {
        const b3 = h('button', 'btn xs block', '进入组编辑');
        b3.style.marginTop = '4px';
        b3.onclick = () => { if (DC.groups) DC.groups.enter(c.id); };
        const b4 = h('button', 'btn xs block', '重新包边');
        b4.style.marginTop = '4px';
        b4.onclick = () => { if (DC.groups) DC.groups.fit(c.id); };
        body.appendChild(b3); body.appendChild(b4);
      }
    }));
  }

  function moveToGroup(c) {
    const groups = store.comps().filter((x) => x.type === 'group' || x.type === 'foreach');
    DC.modal.open({
      title: '移入分组',
      body: (body) => {
        if (!groups.length) {
          body.appendChild(h('div', 'code-note', '还没有分组。选中多个组件后按 Ctrl+G 打组。'));
          return;
        }
        const sel = selectBox(c.parent || '', [{ v: '', n: '（顶层）' }].concat(groups.map((g) => ({ v: g.id, n: g.name }))), () => {});
        body.appendChild(row('目标分组', sel));
        const btn = h('button', 'btn primary', '确定');
        btn.style.marginTop = '6px';
        btn.onclick = () => { store.patchComp(c.id, { parent: sel.value || null }); DC.modal.close(); DC.app.refreshAll(); };
        body.appendChild(btn);
      }
    });
  }

  /* ---------------- 多选 ---------------- */
  function renderMulti(sel) {
    root.innerHTML = '';

    const head = h('div');
    head.style.cssText = 'padding:8px 6px 6px;font-size:11.5px;color:var(--text-dim)';
    head.innerHTML = `已选中 <b style="color:var(--accent)">${sel.length}</b> 个组件`;
    root.appendChild(head);

    const bulk = (label, key, ph) => {
      const inp = h('input');
      inp.type = 'text';
      inp.placeholder = ph || '统一值';
      inp.style.cssText = 'width:100%;height:23px;padding:0 6px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);font-size:11.5px;outline:none';
      inp.onchange = () => { if (inp.value !== '') DC.ops.setAllProp(key, inp.value); };
      return row(label, inp);
    };

    root.appendChild(groupEl('批量修改', true, (body) => {
      body.appendChild(bulk('宽', 'width', 'px'));
      body.appendChild(bulk('高', 'height', 'px'));
      body.appendChild(bulk('缩放', 'scale', '1'));
      body.appendChild(bulk('不透明', 'alpha', '0~1'));
      if (sel.every((c) => c.type === 'texture')) {
        const b = h('button', 'btn xs block', '统一替换贴图…');
        b.onclick = () => openAssetPicker((p) => { DC.ops.setAllProp('texture', p); DC.app.refreshAll(); });
        body.appendChild(b);
      }
      if (sel.every((c) => c.type === 'label')) {
        const cbox = h('div');
        cbox.style.cssText = 'display:flex;gap:4px;align-items:center';
        const cinp = h('input');
        cinp.type = 'text';
        cinp.placeholder = '255,255,255,255';
        cinp.style.cssText = 'flex:1;min-width:0;height:23px;padding:0 6px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);font-size:11.5px;outline:none';
        cinp.onchange = () => { if (cinp.value !== '') DC.ops.setAllProp('color', cinp.value); };
        const csw = h('button', 'color-native color-swatch-btn');
        csw.type = 'button';
        csw.title = '打开调色盘批量设置文字色';
        csw.onclick = () => {
          openHsvPicker({
            title: '批量文字色',
            showAlpha: true,
            hint: '给选中的全部文本组件设置同一个文字色。',
            clearLabel: '恢复默认白色',
            onApply: (hex, a) => { DC.ops.setAllProp('color', rgbaFromHex(hex, a)); DC.app.refreshAll(); },
            onClear: () => { DC.ops.setAllProp('color', '255,255,255,255'); DC.app.refreshAll(); }
          });
        };
        cbox.appendChild(cinp);
        cbox.appendChild(csw);
        body.appendChild(row('颜色', cbox));
      }
      body.appendChild(bulk('槽位名前缀', 'identifier', 'container_'));
    }));

    root.appendChild(groupEl('对齐分布', true, (body) => {
      const ops = [
        ['左对齐', 'left'], ['水平居中', 'cx'], ['右对齐', 'right'],
        ['顶对齐', 'top'], ['垂直居中', 'cy'], ['底对齐', 'bottom'],
        ['水平等距', 'distx'], ['垂直等距', 'disty']
      ];
      const grid = h('div');
      grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px';
      ops.forEach(([n, k]) => {
        const b = h('button', 'btn xs', n);
        b.onclick = () => { align(sel, k); DC.app.refreshAll(); };
        grid.appendChild(b);
      });
      body.appendChild(grid);
    }));

    root.appendChild(groupEl('屏幕对齐 · 分辨率无关', false, (body) => {
      body.appendChild(h('div', 'code-note',
        '用 方法.取屏幕宽度/高度 生成公式，游戏里任何分辨率 / GUI 缩放都保持位置。适合底图、面板这类「锚点」组件，子组件引用它会自动跟着走。'));
      const bAnchor = h('button', 'btn xs block primary', '🖥 屏幕锚定（九宫格 + 偏移）…');
      bAnchor.style.marginBottom = '6px';
      bAnchor.onclick = () => DC.ops.screenAnchorDialog();
      body.appendChild(bAnchor);
      const ops = [
        ['贴左缘', 'left'], ['水平居中', 'cx'], ['贴右缘', 'right'],
        ['贴上缘', 'top'], ['垂直居中', 'cy'], ['贴下缘', 'bottom'],
        ['两向居中', 'both']
      ];
      const grid = h('div');
      grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px';
      ops.forEach(([n, k]) => {
        const b = h('button', 'btn xs' + (k === 'both' ? ' primary' : ''), n);
        b.onclick = () => DC.ops.screenAlign(k);
        grid.appendChild(b);
      });
      body.appendChild(grid);
    }));

    root.appendChild(groupEl('常用操作', true, (body) => {
      const mk = (label, fn) => {
        const b = h('button', 'btn xs block', label);
        b.style.marginBottom = '4px';
        b.onclick = fn;
        return b;
      };
      body.appendChild(mk('阵列复制…', () => DC.ops.arrayDialog()));
      body.appendChild(mk('打组', () => $('btn-group').click()));
      body.appendChild(mk('锁定 / 解锁', () => DC.ops.lockSel(!sel.every((c) => c.locked))));
      body.appendChild(mk('冻结 / 解冻', () => DC.ops.freezeSel(!sel.every((c) => c.frozen))));
      body.appendChild(mk('批量重命名…', () => DC.ops.batchRename()));
      body.appendChild(mk('隐藏 / 显示', () => DC.ops.hideSel(!sel.every((c) => c.p.visible === false || c.p.visible === 'false'))));
      body.appendChild(mk('删除', () => { store.removeComps(S.sel); DC.app.refreshAll(); }));
    }));
  }

  function align(list, kind) {
    const rects = list.map((c) => ({ c, g: R.geomOf(c) }));
    if (!rects.length) return;
    /* 表达式坐标保护（与画布拖拽 interact.shiftExpr 同一策略）：
       求不出值的「待定」组件不参与对齐（基准就是错的）；
       可求值的表达式用 shiftExpr 平移保持联动，数字坐标按增量改写 */
    const isResolvable = (c, k) => typeof c.p[k] === 'number' || R.evalNumCheck(c.p[k], 0).ok;
    const movable = rects.filter(({ c }) => isResolvable(c, 'x') && isResolvable(c, 'y'));
    if (!movable.length) return;
    const x1 = Math.min(...movable.map((r) => r.g.x));
    const x2 = Math.max(...movable.map((r) => r.g.x + r.g.w * r.g.s));
    const y1 = Math.min(...movable.map((r) => r.g.y));
    const y2 = Math.max(...movable.map((r) => r.g.y + r.g.h * r.g.s));
    const moveX = (r, target) => {
      const delta = Math.round((target - r.g.x) * 100) / 100;
      if (!delta) return;
      r.c.p.x = R.shiftExpr(r.c.p.x, delta, 'x');
    };
    const moveY = (r, target) => {
      const delta = Math.round((target - r.g.y) * 100) / 100;
      if (!delta) return;
      r.c.p.y = R.shiftExpr(r.c.p.y, delta, 'y');
    };
    if (kind === 'distx') {
      const sorted = movable.slice().sort((a, b) => a.g.x - b.g.x);
      const total = sorted.reduce((s, r) => s + r.g.w * r.g.s, 0);
      const gap = (x2 - x1 - total) / Math.max(1, sorted.length - 1);
      let cur = x1;
      sorted.forEach((r) => { moveX(r, cur); cur += r.g.w * r.g.s + gap; });
    } else if (kind === 'disty') {
      const sorted = movable.slice().sort((a, b) => a.g.y - b.g.y);
      const total = sorted.reduce((s, r) => s + r.g.h * r.g.s, 0);
      const gap = (y2 - y1 - total) / Math.max(1, sorted.length - 1);
      let cur = y1;
      sorted.forEach((r) => { moveY(r, cur); cur += r.g.h * r.g.s + gap; });
    } else {
      movable.forEach((r) => {
        const g = r.g;
        if (kind === 'left') moveX(r, x1);
        if (kind === 'right') moveX(r, x2 - g.w * g.s);
        if (kind === 'cx') moveX(r, (x1 + x2) / 2 - g.w * g.s / 2);
        if (kind === 'top') moveY(r, y1);
        if (kind === 'bottom') moveY(r, y2 - g.h * g.s);
        if (kind === 'cy') moveY(r, (y1 + y2) / 2 - g.h * g.s / 2);
      });
    }
    store.pushHistory();
  }

  /* ---------------- 文档面板 ---------------- */
  const HUD_LIST = ['HELMET', 'PORTAL', 'CROSSHAIRS', 'BOSSHEALTH', 'BOSSINFO', 'ARMOR', 'HEALTH', 'FOOD', 'AIR', 'HOTBAR', 'EXPERIENCE', 'TEXT', 'HEALTHMOUNT', 'JUMPBAR', 'CHAT', 'PLAYER_LIST', 'DEBUG', 'POTION_ICONS', 'SUBTITLES', 'FPS_GRAPH', 'VIGNETTE'];

  /* 键集 = Minecraft Forge RenderGameOverlayEvent.ElementType（原版 HUD 叠加层）。
     官方样例 samples/Gui/huds.yml 确认 HEALTH/FOOD/ARMOR/EXPERIENCE/HOTBAR。
     x/y 为模拟屏幕上的百分比定位；full=全屏叠加效果（虚线框，靠边摆放）。 */
  const HUD_META = {
    HELMET:       { cn: '头盔遮挡',   desc: '南瓜头等头盔的第一人称遮挡模糊', x: 10, y: 34, full: true },
    PORTAL:       { cn: '传送门扭曲', desc: '下界传送门的紫色扭曲叠加',       x: 10, y: 44, full: true },
    VIGNETTE:     { cn: '屏幕暗角',   desc: '屏幕四周的暗角渐变叠加',         x: 10, y: 54, full: true },
    TEXT:         { cn: '叠加文本',   desc: '演示/旁观/睡觉等屏幕叠加提示文字', x: 90, y: 34, full: true },
    CROSSHAIRS:   { cn: '准星',       desc: '屏幕中心的十字准星',             x: 50, y: 46 },
    BOSSHEALTH:   { cn: 'Boss血条',   desc: '屏幕顶部的 Boss 血量条',         x: 50, y: 12 },
    BOSSINFO:     { cn: 'Boss名称',   desc: 'Boss 血条上方的名称信息',        x: 50, y: 4 },
    ARMOR:        { cn: '护甲值',     desc: '快捷栏左上方的护甲条',           x: 30, y: 76 },
    HEALTH:       { cn: '血量',       desc: '快捷栏左上方的红心血量',         x: 30, y: 85 },
    FOOD:         { cn: '饥饿值',     desc: '快捷栏右上方的鸡腿饥饿条',       x: 70, y: 85 },
    AIR:          { cn: '氧气气泡',   desc: '水下时右上方的氧气气泡',         x: 70, y: 76 },
    HOTBAR:       { cn: '快捷栏',     desc: '屏幕底部中央的物品快捷栏',       x: 50, y: 93 },
    EXPERIENCE:   { cn: '经验条',     desc: '快捷栏上方的绿色经验条与等级',   x: 50, y: 85 },
    HEALTHMOUNT:  { cn: '坐骑血量',   desc: '骑乘时右上方坐骑血量（替代饥饿）', x: 86, y: 85 },
    JUMPBAR:      { cn: '坐骑跳跃条', desc: '骑乘时中央跳跃蓄力条（替代经验）', x: 50, y: 76 },
    CHAT:         { cn: '聊天框',     desc: '左下方的聊天消息框',             x: 14, y: 64 },
    PLAYER_LIST:  { cn: '玩家列表',   desc: '按 Tab 显示的玩家列表',          x: 50, y: 27 },
    DEBUG:        { cn: '调试屏幕',   desc: 'F3 调试信息（坐标/朝向等）',     x: 12, y: 6 },
    POTION_ICONS: { cn: '药水图标',   desc: '右上角的药水效果图标',           x: 88, y: 6 },
    SUBTITLES:    { cn: '字幕',       desc: '右下方的声音字幕',               x: 86, y: 64 },
    FPS_GRAPH:    { cn: 'FPS图表',    desc: 'F3 的帧率/调试图表',             x: 12, y: 16 }
  };

  /* 可视化屏幕点选 + 中文名列表 + 全选/清空/反选；chips 与列表双向同步。
     不用 store.transaction（它 emit('all') 会重建面板），改 pushHistory+autosave+本地 sync。 */
  function hudPicker(body, d) {
    if (!Array.isArray(d.hideHud)) d.hideHud = [];
    const isOff = (k) => d.hideHud.includes(k);
    const unknown = () => d.hideHud.filter((k) => !HUD_LIST.includes(k));
    const commit = () => { store.pushHistory('隐藏 HUD'); DC.autosave(); sync(); };
    const toggle = (k, off) => {
      const i = d.hideHud.indexOf(k);
      if (off && i < 0) d.hideHud.push(k);
      if (!off && i >= 0) d.hideHud.splice(i, 1);
      commit();
    };

    const wrap = h('div', 'hud-picker');
    const bar = h('div', 'hud-bar');
    const count = h('span', 'hud-count');
    bar.appendChild(count);
    const mkBtn = (txt, fn) => { const b = h('button', 'btn xs', txt); b.onclick = fn; return b; };
    bar.appendChild(mkBtn('隐藏全部', () => { d.hideHud = unknown().concat(HUD_LIST); commit(); }));
    bar.appendChild(mkBtn('全部显示', () => { d.hideHud = unknown(); commit(); }));
    bar.appendChild(mkBtn('反选', () => { d.hideHud = unknown().concat(HUD_LIST.filter((k) => !isOff(k))); commit(); }));
    wrap.appendChild(bar);

    const screen = h('div', 'hud-screen');
    const chips = {};
    HUD_LIST.forEach((k) => {
      const m = HUD_META[k];
      const chip = h('button', 'hud-chip' + (m.full ? ' full' : ''));
      chip.style.left = m.x + '%';
      chip.style.top = m.y + '%';
      chip.textContent = m.cn;
      chip.dataset.hud = k;
      chip.onclick = () => toggle(k, !isOff(k));
      screen.appendChild(chip);
      chips[k] = chip;
    });
    wrap.appendChild(screen);
    const customBar = h('div');
    customBar.style.cssText = 'display:flex;gap:5px;margin:6px 0';
    const ci = h('input', 'proj-inp');
    ci.placeholder = '龙核 HUD 文件名（不带 .yml）';
    const ab = h('button', 'btn xs', '添加 HUD');
    ab.onclick = () => {
      const v = ci.value.trim();
      if (!v) return;
      if (!d.hideHud.includes(v)) { d.hideHud.push(v); commit(); ci.value = ''; }
    };
    customBar.appendChild(ci); customBar.appendChild(ab);
    wrap.appendChild(customBar);
    /* 项目 HUD 文件候选：hideHud 除 21 枚举外也可填本项目其它 HUD 界面的文件名（不带 .yml）。
       点选加入 hideHud；加进去后出现在下方自定义列表（可 ✕ 移除） */
    const projBar = h('div');
    projBar.style.cssText = 'font-size:9.5px;color:var(--muted);margin:2px 0';
    projBar.textContent = '项目 HUD 文件（点选隐藏，再次点击恢复）：';
    wrap.appendChild(projBar);
    const projList = h('div');
    projList.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;margin-bottom:4px';
    const hudDocs = store.docList().filter((x) => x && x.match === 'hud' && x.id !== d.id);
    if (!hudDocs.length) {
      projList.appendChild(h('span', 'code-note', '本项目还没有其它 HUD 界面。可以先建一个 match=hud 的界面，再来这里点选。'));
    }
    hudDocs.forEach((hd) => {
      const nm = String(hd.name || '').replace(/\.ya?ml$/i, '');
      const chip = h('button', 'hud-chip' + (isOff(nm) ? ' off' : ''));
      chip.textContent = nm;
      chip.title = (isOff(nm) ? '已隐藏 — 点击恢复显示' : '点击加入 hideHud，打开 HUD 时隐藏这个项目界面');
      chip.onclick = () => {
        toggle(nm, !isOff(nm));
        chip.classList.toggle('off', isOff(nm));
        chip.title = (isOff(nm) ? '已隐藏 — 点击恢复显示' : '点击加入 hideHud，打开 HUD 时隐藏这个项目界面');
      };
      projList.appendChild(chip);
    });
    wrap.appendChild(projList);
    const customList = h('div');
    customList.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;margin-bottom:4px';
    wrap.appendChild(customList);
    wrap.appendChild(h('div', 'code-note', '点屏幕上的名字即可隐藏对应原版 HUD（变红=已隐藏）；虚线框为全屏叠加效果。也可以填龙核 HUD 文件名隐藏自定义 HUD。'));

    const list = h('div', 'hud-list');
    const boxes = {};
    HUD_LIST.forEach((k) => {
      const m = HUD_META[k];
      const lab = h('label', 'hud-item');
      const ck = h('input'); ck.type = 'checkbox';
      ck.onchange = () => toggle(k, ck.checked);
      lab.appendChild(ck);
      lab.appendChild(h('span', 'hud-cn', m.cn));
      lab.appendChild(h('span', 'hud-key', k));
      list.appendChild(lab);
      boxes[k] = ck;
    });
    wrap.appendChild(list);

    function sync() {
      const n = HUD_LIST.filter(isOff).length;
      const ex = unknown().length;
      count.textContent = '已隐藏 ' + n + ' / ' + HUD_LIST.length + (ex ? '（另有 ' + ex + ' 项自定义）' : '');
      HUD_LIST.forEach((k) => {
        const off = isOff(k), m = HUD_META[k];
        chips[k].classList.toggle('off', off);
        chips[k].title = m.cn + ' (' + k + ')\n' + m.desc + '\n' + (off ? '已隐藏 — 点击恢复显示' : '显示中 — 点击隐藏');
        boxes[k].checked = off;
        boxes[k].parentNode.classList.toggle('off', off);
        boxes[k].parentNode.title = k + ' — ' + m.desc;
      });
      customList.innerHTML = '';
      unknown().forEach((k) => {
        const tag = h('button', 'btn xs', k + ' ✕');
        tag.title = '点击移除这个自定义 HUD';
        tag.onclick = () => { d.hideHud = d.hideHud.filter((x) => x !== k); commit(); };
        customList.appendChild(tag);
      });
    }
    sync();
    body.appendChild(wrap);
  }

  /* 触发器常用模板（方法名均在 KNOWN_METHODS 内，不会触发 lint 误报） */
  const FUNC_TEMPLATES = [
    { n: '开启定时刷新（open 用）', code: "方法.异步执行方法('每300毫秒更新变量');" },
    { n: '定时刷新变量循环（自定义函数）', code: "方法.更新变量值('player_health','player_max_health','player_food_level');\n方法.延时(300);\n方法.异步执行方法('每300毫秒更新变量');" },
    { n: '打开时初始化变量', code: "方法.更新变量值('a','b');" },
    { n: '条件分支', code: "if(方法.取变量('x') == 1){\n  方法.消息('达成');\n}" },
    { n: '延时后执行', code: "方法.延时(1000);\n方法.消息('一秒后');" },
    { n: '按键判断（keyPress 用）', code: "if(方法.取当前按下键 == 'W'){\n  方法.消息('按了W');\n}" },
    { n: '滚轮判断（wheel 用）', code: "if(方法.取滚轮值 > 0){\n  方法.消息('向上滚');\n}" },
    { n: '聊天消息判断（message 用）', code: "if(方法.取当前消息 == '你好'){\n  方法.消息('收到问候');\n}" }
  ];

  /* 单个触发器编辑器：代码模式（手写+补全+实时校验）/ 积木模式（逻辑编排）双模 + 模板插入。
     标题行可点击收起；内容为空时默认收起，避免一屏堆十几个空编辑器。
     o = { name, desc, get(), set(code), onDelete? } */
  function funcTriggerEditor(o) {
    const curDoc = store.doc();
    const key = (curDoc ? curDoc.id : '') + '|' + String(o.name || '');
    const wrap = h('div', 'func-ed');
    wrap.dataset.fkey = key;

    const head = h('div', 'func-head');
    head.title = '点击展开 / 收起';
    head.appendChild(h('span', 'f-tw', '▼'));
    head.appendChild(h('span', 'func-name', o.name));
    const hasCode = !!String(o.get() || '').trim();
    if (hasCode) head.appendChild(h('span', 'func-dot'));
    if (o.desc) {
      const ds = h('span', 'func-desc', o.desc);
      ds.title = o.desc;
      head.appendChild(ds);
    }
    const rule = ruleBadge(o.rule);
    if (rule) head.appendChild(rule);
    if (o.onDelete) {
      const del = h('button', 'btn xs ghost', '删除');
      del.onclick = (e) => { e.stopPropagation(); o.onDelete(); };
      head.appendChild(del);
    }
    wrap.appendChild(head);

    const body = h('div', 'func-body');
    wrap.appendChild(body);

    const seg = h('div', 'basis-seg func-seg');
    const codeBtn = h('button', 'btn xs basis-btn active', '代码');
    const flowBtn = h('button', 'btn xs basis-btn', '积木');
    seg.appendChild(codeBtn); seg.appendChild(flowBtn);
    body.appendChild(seg);

    const codePanel = h('div', 'func-panel');
    const ta = h('textarea', 'func-code');
    ta.value = o.get() || '';
    ta.addEventListener('focus', () => store.pushHistory());
    ta.addEventListener('input', () => { o.set(ta.value); DC.autosave(); paintPreview(); });
    const caWrap = h('div', 'code-assist');
    caWrap.appendChild(ta);
    attachCodeAssist(ta, caWrap);
    codePanel.appendChild(caWrap);
    body.appendChild(codePanel);

    const flowPanel = h('div', 'func-panel'); flowPanel.hidden = true;
    const pv = h('pre', 'func-preview');
    const openFlow = h('button', 'btn xs block', '打开逻辑编排…');
    openFlow.title = '用积木块搭嵌套逻辑（条件/循环/延时/动作/自定义代码），生成脚本插入代码模式';
    openFlow.onclick = () => logicFlowDialog((code) => { insertActionCode(ta, code); setMode('code'); });
    flowPanel.appendChild(pv); flowPanel.appendChild(openFlow);
    flowPanel.appendChild(h('div', 'code-note', '积木生成的脚本插入代码模式光标处；切到「代码」可继续手写（带补全与校验）。'));
    body.appendChild(flowPanel);

    const bar = h('div', 'func-bar');
    const tpl = h('select', 'func-tpl');
    tpl.appendChild(h('option', null, '插入模板…'));
    FUNC_TEMPLATES.forEach((t, i) => { const op = h('option', null, t.n); op.value = String(i); tpl.appendChild(op); });
    tpl.onchange = () => { const t = FUNC_TEMPLATES[+tpl.value]; if (t) insertActionCode(ta, t.code); tpl.value = ''; };
    bar.appendChild(tpl);
    const clr = h('button', 'btn xs ghost', '清空');
    clr.onclick = () => { store.pushHistory(); ta.value = ''; o.set(''); DC.autosave(); paintPreview(); };
    bar.appendChild(clr);
    body.appendChild(bar);

    function setOpen(open) {
      wrap.classList.toggle('collapsed', !open);
      funcOpen.set(key, open);
    }
    setOpen(funcOpen.has(key) ? !!funcOpen.get(key) : !!String(o.get() || '').trim());
    head.onclick = (e) => {
      if (e.target.closest('.btn')) return;
      setOpen(wrap.classList.contains('collapsed'));
    };

    function paintPreview() { pv.textContent = o.get() || '（空）'; }
    function setMode(m) {
      const code = m === 'code';
      codePanel.hidden = !code; flowPanel.hidden = code;
      codeBtn.classList.toggle('active', code); flowBtn.classList.toggle('active', !code);
      if (!code) paintPreview();
    }
    codeBtn.onclick = () => setMode('code');
    flowBtn.onclick = () => setMode('flow');
    paintPreview();
    return wrap;
  }

  /* 展开 / 收起全部触发器（记忆状态，切换界面后仍保持） */
  function setAllFuncOpen(open) {
    if (!root) return;
    root.querySelectorAll('.func-ed').forEach((el) => {
      el.classList.toggle('collapsed', !open);
      if (el.dataset.fkey) funcOpen.set(el.dataset.fkey, open);
    });
  }

  function renderDoc() {
    root.innerHTML = '';
    const d = store.doc();
    if (!d) { root.innerHTML = '<div class="empty-state">没有打开的界面</div>'; return; }

    root.appendChild(groupEl('界面文件', true, (body) => {
      // 文件名：只影响导出的 .yml 叫什么，敲字时不重建面板
      const nameInp = inputText(d.name, (v) => {
        const old = d.name;
        d.name = v;
        if (d.match === 'custom' && (!d.matchCustom || d.matchCustom === old)) d.matchCustom = v;
        if (DC.app.updateDocbar) DC.app.updateDocbar();
        DC.autosave();
      }, { placeholder: '背包' });
      nameInp.addEventListener('blur', () => { DC.app.refreshAll(); });
      body.appendChild(row('文件名', nameInp));

      // match：一个输入框搞定，下拉做快捷填充
      const curMatch = d.match === 'custom' ? (d.matchCustom || d.name) : d.match;
      const desc = h('div', 'code-note');
      const fillDesc = (v) => {
        const p = schema.MATCH_PRESETS.find((x) => x.v === v);
        const ev = escHtml(v);
        if (p) desc.innerHTML = p.d;
        else desc.innerHTML = `服务端用 <code>/core opengui &lt;玩家&gt; &lt;${ev || '界面名'}&gt;</code>，动作里用 <code>方法.打开GUI('${ev || '界面名'}')</code> 打开`;
      };
      fillDesc(d.match === 'custom' ? (d.matchCustom || d.name) : d.match);

      const matchInp = inputText(curMatch, (v) => {
        const t = v.trim();
        const preset = schema.MATCH_PRESETS.find((p) => p.v === t);
        if (preset) { d.match = t; d.matchCustom = ''; }
        else { d.match = 'custom'; d.matchCustom = t; }
        fillDesc(preset ? t : t);
        if (DC.app.updateDocbar) DC.app.updateDocbar();
        DC.autosave();
      }, { placeholder: 'GuiInventory / MyShop / 箱子界面名' });
      matchInp.addEventListener('blur', () => { DC.app.refreshAll(); });

      const matchRow = h('div');
      matchRow.style.cssText = 'display:flex;gap:4px;flex:1;min-width:0';
      const presetSel = document.createElement('select');
      presetSel.style.cssText = 'flex:0 0 72px;height:23px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);color:var(--text-dim);font-size:10.5px;outline:none;cursor:pointer';
      presetSel.innerHTML = '<option value="">预设…</option>'
        + schema.MATCH_PRESETS.map((p) => `<option value="${p.v}">${p.n}</option>`).join('');
      presetSel.dataset.tip = '从常用值里挑一个直接填入<br>背包 <code>GuiInventory</code>　ESC <code>GuiIngameMenu</code>　常驻层 <code>hud</code>';
      presetSel.onchange = () => {
        const v = presetSel.value;
        if (!v) return;
        presetSel.value = '';
        let val;
        if (v === 'custom') {
          val = d.matchCustom || d.name;
          d.match = 'custom';
          d.matchCustom = val;
        } else {
          val = v;
          d.match = v;
          d.matchCustom = '';
        }
        matchInp.value = val;
        fillDesc(v === 'custom' ? val : v);
        if (DC.app.updateDocbar) DC.app.updateDocbar();
        DC.app.syncDocSelect();
        DC.app.refreshCanvas();
        DC.autosave();
      };
      matchRow.appendChild(matchInp);
      matchRow.appendChild(presetSel);

      body.appendChild(row('匹配 match', matchRow));
      desc.style.margin = '-2px 0 3px 74px';
      desc.style.lineHeight = '1.6';
      body.appendChild(desc);

      const fitBtn = h('button', 'btn xs', '匹配客户端');
      fitBtn.dataset.tip = '按 <b>屏幕分辨率 ÷ GUI 缩放</b> 算出游戏逻辑屏尺寸，改成画布尺寸<br>这样编辑器里摆的位置 = 游戏里显示的位置（可顺带等比缩放组件）';
      fitBtn.onclick = () => fitClientDialog(d);
      body.appendChild(row2('宽', inputNum(d.canvas.w, (v) => { d.canvas.w = v || 480; R.draw(); DC.autosave(); }),
        '高', inputNum(d.canvas.h, (v) => { d.canvas.h = v || 270; R.draw(); DC.autosave(); })));
      body.appendChild(fitBtn);
      body.appendChild(h('div', 'code-note', 'HUD / 贴角组件要摆准位置：画布尺寸必须等于游戏逻辑屏 = 分辨率 ÷ GUI 缩放（如 1080p ÷ 缩放3 = 640×360）。居中/贴边表达式则不受影响。'));
      const tplKeys = Object.keys(DC.templates.NAMES);
      const tplSel = selectBox(tplKeys[0], tplKeys.map((k) => ({ v: k, n: DC.templates.NAMES[k] })), () => {});
      tplSel.style.flex = '1';
      const tplBtn = h('button', 'btn xs', '套用');
      tplBtn.onclick = async () => {
        const nm = DC.templates.NAMES[tplSel.value];
        const ok = await DC.confirm(
          '将「' + d.name + '」重置为「' + nm + '」布局？\n\n'
          + '· 当前 ' + d.comps.length + ' 个组件会被清空\n'
          + '· 文件名保留，撤销可以找回',
          { danger: true, okText: '套用并清空' }
        );
        if (!ok) return;
        DC.templates.applyToCurrent(tplSel.value);
      };
      const tplBox = h('div');
      tplBox.style.cssText = 'display:flex;gap:4px;flex:1;min-width:0';
      tplBox.appendChild(tplSel);
      tplBox.appendChild(tplBtn);
      body.appendChild(row('套用模板', tplBox));

      const mkBtns = (onPick, onClear, extra) => {
        const box = h('div');
        box.style.cssText = 'display:flex;gap:4px';
        const b1 = h('button', 'btn xs', '选择');
        b1.onclick = onPick;
        const b2 = h('button', 'btn xs ghost', '清除');
        b2.onclick = onClear;
        box.appendChild(b1); box.appendChild(b2);
        if (extra) box.appendChild(extra);
        return box;
      };
      body.appendChild(row('底图', mkBtns(
        () => openAssetPicker((p) => { d.bgAsset = p; R.draw(); DC.autosave(); }),
        () => { d.bgAsset = null; R.draw(); DC.autosave(); }
      )));
      const refToggle = h('button', 'btn xs' + (S.showRef ? ' on' : ''), S.showRef ? '显示中' : '已隐藏');
      refToggle.onclick = () => { S.showRef = !S.showRef; R.draw(); DC.app.refreshAll(); };
      body.appendChild(row('参考图', mkBtns(
        () => openAssetPicker((p) => { d.refAsset = p; S.showRef = true; R.draw(); DC.app.refreshAll(); }),
        () => { d.refAsset = null; R.draw(); DC.autosave(); },
        refToggle
      )));
    }));

    root.appendChild(groupEl('界面属性', false, (body) => {
      body.appendChild(h('div', 'code-note', '鼠标悬停在字段名上可查看说明。留空 = 不写入 yml，使用龙核默认值。'));
      schema.DOC_PROPS.forEach((f) => {
        const v = d.props[f.k];
        if (f.t === 'bool') {
          body.appendChild(row(f.label, toggle(v, (nv) => {
            if (nv) d.props[f.k] = 'true'; else delete d.props[f.k];
            DC.autosave();
          }), f.hint, f.rule));
        } else {
          body.appendChild(row(f.label, inputText(v, (nv) => { if (nv === '') delete d.props[f.k]; else d.props[f.k] = nv; DC.autosave(); }, { placeholder: f.hint || '' }), f.hint, f.rule));
        }
      });
      // import：把别的界面文件的组件并进来（yml 顶层 import: 列表）
      body.appendChild(row('导入界面', inputText((d.imports || []).join(','), (nv) => {
        const arr = String(nv).split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
        if (arr.length) d.imports = arr; else delete d.imports;
        DC.autosave();
      }, { placeholder: '界面文件名，多个用逗号分隔（不含 .yml）' }), '等价于 yml 顶层 import: 列表', schema.RULES.filename));
    }));

    root.appendChild(groupEl('隐藏 HUD', false, (body) => {
      hudPicker(body, d);
    }));

    root.appendChild(groupEl('Functions 触发器', false, (body) => {
      if (!d.funcs) d.funcs = {};
      if (!d.funcExtra) d.funcExtra = {};
      body.appendChild(h('div', 'code-note', '每个触发器有「代码」（手写+补全+实时校验）与「积木」（逻辑编排）两种模式。内容为空的默认收起，点标题展开。'));
      const wikiRow = h('div', 'btn-toggle-group wiki-actions');
      const checkBtn = h('button', 'btn xs', '按 Wiki 方法表检查');
      checkBtn.type = 'button';
      checkBtn.onclick = () => {
        const rep = DC.io.lint(d);
        if (!rep.errors.length && !rep.warns.length) {
          DC.toast('检查通过：方法名、括号、槽位都没问题', 'ok');
          return;
        }
        DC.modal.open({
          title: 'Wiki 对照检查 · ' + (d.name || '界面'),
          wide: true,
          body: (bd) => {
            if (rep.errors.length) {
              const e1 = h('div', 'code-note');
              e1.style.whiteSpace = 'pre-wrap';
              e1.textContent = '必须修正：\n' + rep.errors.join('\n');
              bd.appendChild(e1);
            }
            if (rep.warns.length) {
              const w1 = h('div', 'code-note');
              w1.style.whiteSpace = 'pre-wrap';
              w1.textContent = '提醒：\n' + rep.warns.join('\n');
              bd.appendChild(w1);
            }
            bd.appendChild(DC.modal.hint('方法名对照官方 wiki 方法表；如果用的是新版新增方法，可以忽略「不在官方列表」这一条。'));
          }
        });
      };
      const guideBtn = h('button', 'btn xs', '打开指令 / 方法手册');
      guideBtn.type = 'button';
      guideBtn.onclick = () => { if (DC.help && DC.help.open) DC.help.open(); };
      const wikiImport = h('button', 'btn xs', '导入 Wiki 方法表…');
      wikiImport.type = 'button';
      wikiImport.title = '选择官方 Wiki 导出的 JSON（methods / actions / funcs 数组），导入后补全检查与下拉';
      wikiImport.onclick = () => {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = '.json,application/json';
        inp.onchange = async () => {
          const f = (inp.files || [])[0];
          if (!f) return;
          try {
            const r = DC.wiki.importJson(await f.text());
            DC.toast('Wiki 表已导入：方法 ' + r.methods + ' · 动作 ' + r.actions + ' · Functions ' + r.funcs, 'ok');
            render();
          } catch (e) { DC.toast('导入失败：' + e.message, 'err'); }
        };
        inp.click();
      };
      const wikiUrl = h('button', 'btn xs', '从 URL 更新 Wiki');
      wikiUrl.type = 'button';
      wikiUrl.title = '从远程 JSON 更新方法/动作/Functions 名称；需要允许跨域或使用本地服务';
      wikiUrl.onclick = async () => {
        let saved = '';
        try { saved = localStorage.getItem('dc.wikiUrl') || ''; } catch (e) { /* ignore */ }
        const url = await DC.inputDialog({ title: 'Wiki 方法表 URL', label: 'JSON 地址', value: saved, hint: 'JSON 格式：{ "methods": [...] }（字符串数组或 {name, params} 结构化条目）' });
        if (!url || !url.trim()) return;
        try {
          const res = await fetch(url.trim(), { cache: 'no-store' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const text = await res.text();
          // 簇10：只提示差异，不自动改表——先比对方法名（新增/移除），确认后才导入
          let w = null;
          try { w = JSON.parse(text); } catch (e) { throw new Error('返回内容不是合法 JSON：' + e.message); }
          const arr = Array.isArray(w) ? w : ((w && w.methods) || []);
          const names = arr.map((x) => (typeof x === 'string' ? x.trim() : (x && x.name))).filter(Boolean);
          const cur = DC.wiki.current();
          const curNames = (cur.methods || []).map((x) => (typeof x === 'string' ? x : (x && x.name))).filter(Boolean);
          const curSet = new Set(curNames);
          const nextSet = new Set(names);
          const add = names.filter((n) => !curSet.has(n));
          const del = curNames.filter((n) => !nextSet.has(n));
          const brief = (list) => list.length ? '（' + list.slice(0, 6).join('、') + (list.length > 6 ? '…' : '') + '）' : '';
          const okGo = await DC.confirm('与当前 Wiki 表相比：方法新增 ' + add.length + ' 个' + brief(add)
            + '，移除 ' + del.length + ' 个' + brief(del)
            + '。导入后 lint 与联想会用新表（内置快照仍兜底）。确认导入？', { okText: '确认导入' });
          if (!okGo) return;
          const r = DC.wiki.importJson(text);
          try { localStorage.setItem('dc.wikiUrl', url.trim()); } catch (e) { /* ignore */ }
          DC.toast('Wiki 已更新：方法 ' + r.methods + ' · 动作 ' + r.actions + ' · Functions ' + r.funcs, 'ok');
          render();
        } catch (e) { DC.toast('更新失败：' + e.message + '（可改用「导入 Wiki 方法表…」）', 'err'); }
      };
      wikiRow.appendChild(checkBtn);
      wikiRow.appendChild(guideBtn);
      wikiRow.appendChild(wikiImport);
      wikiRow.appendChild(wikiUrl);
      body.appendChild(wikiRow);

      const total = schema.FUNCS.length + Object.keys(d.funcExtra).length;
      const bulk = h('div', 'func-bulk');
      bulk.appendChild(h('span', 'code-note', total + ' 个触发器 · 点标题展开/收起'));
      const openAll = h('button', 'btn xs ghost', '展开全部');
      openAll.onclick = () => setAllFuncOpen(true);
      const closeAll = h('button', 'btn xs ghost', '收起全部');
      closeAll.onclick = () => setAllFuncOpen(false);
      bulk.appendChild(openAll);
      bulk.appendChild(closeAll);
      body.appendChild(bulk);

      schema.FUNCS.forEach((k) => {
        body.appendChild(funcTriggerEditor({
          name: k, desc: schema.FUNC_DESC[k] || '', rule: schema.FUNC_RULES[k],
          get: () => d.funcs[k] || '',
          set: (v) => { d.funcs[k] = v; }
        }));
      });

      /* 自定义函数：官方配置常用（如背包的「每秒更新变量」），配合 方法.异步执行方法('名字') */
      body.appendChild(h('div', 'code-note', '自定义函数（方法.异步执行方法(\'名字\') 调用，官方背包的「每秒更新变量」就是这种）。导入时自动保留，不会再丢。'));
      Object.keys(d.funcExtra).forEach((k) => {
        body.appendChild(funcTriggerEditor({
          name: 'ƒ ' + k, desc: '自定义函数',
          get: () => d.funcExtra[k] || '',
          set: (v) => { d.funcExtra[k] = v; },
          onDelete: () => { store.pushHistory(); delete d.funcExtra[k]; DC.autosave(); render(); }
        }));
      });
      const addFn = h('button', 'btn xs block', '＋ 新建自定义函数（异步循环用）');
      addFn.onclick = async () => {
        const n = await DC.inputDialog({
          title: '新建自定义函数', label: '函数名', value: '每秒更新变量',
          hint: '配合 方法.异步执行方法(\'名字\') 使用，常见写法：先 方法.更新变量值(...)，再 方法.延时(1000)，最后 方法.异步执行方法(\'自己\') 循环'
        });
        if (!n || !n.trim()) return;
        const nm = n.trim();
        store.pushHistory();
        d.funcExtra[nm] = d.funcExtra[nm] || ("方法.延时(1000);\n方法.异步执行方法('" + nm + "');");
        DC.autosave();
        render();
      };
      body.appendChild(addFn);
    }));

    root.appendChild(groupEl('额外槽位 SlotConfig', false, (body) => {
      const note = h('div', 'code-note', '非 container_ 开头的槽位需要在这里登记，否则物品放不进去。');
      body.appendChild(note);
      const btn = h('button', 'btn xs block', '打开槽位配置');
      btn.onclick = () => $('btn-add-slotcfg').click();
      body.appendChild(btn);
    }));
  }

  /* ---------------- 入口 ---------------- */
  /* 焦点保护：正在输入时推迟重建，否则面板重绘会把输入框换掉，光标直接丢失 */
  let pendingRender = false;
  function fieldFocused() {
    const ae = document.activeElement;
    if (!ae || !root || !root.contains(ae)) return false;
    if (ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT') return true;
    if (ae.tagName === 'INPUT') {
      const t = String(ae.type || 'text').toLowerCase();
      // 复选框/单选框/按钮点完就该立刻重绘，只有文本类输入才需要保护
      return ['text', 'number', 'search', 'url', 'tel', 'password', 'email'].indexOf(t) >= 0;
    }
    return false;
  }
  let lastRenderSig = null;
  function render() {
    if (!root) return;
    const sel = store.selected();
    /* 选中内容变化时必须立即重建：延迟保护只服务于「同一选区的重渲染」（如拖动调值时
       不丢输入焦点）。否则在脚本文本框打字时用键盘切选中/切配置，面板会停留旧选区、
       编辑写到错误的组件上。签名 = 选区 id 集 + 活动文档 id，多选集合变化、文档切换都算变化。 */
    const sig = sel.map((c) => c.id).join(',') + '#' + (store.doc() ? store.doc().id : '');
    const changed = sig !== lastRenderSig;
    if (fieldFocused() && !changed) {
      pendingRender = true;
      const ae = document.activeElement;
      if (!ae.__dcGuard) {
        ae.__dcGuard = true;
        ae.addEventListener('blur', () => {
          ae.__dcGuard = false;
          if (pendingRender) { pendingRender = false; setTimeout(() => { try { render(); } catch (e) {} }, 0); }
        }, { once: true });
      }
      return;
    }
    pendingRender = false;
    lastRenderSig = sig;
    cleanupViewportEditor();
    if (!sel.length) renderDoc();
    else if (sel.length > 1) renderMulti(sel);
    else renderComp(sel[0]);
    refreshInspectorTabs();
  }

  /* C6 属性筛选：按关键词只显示命中的分区（分区标题 / 字段名 / 当前值都参与匹配） */
  let inspQuery = '';
  let filterBar = null;
  let inspectorTabs = null;
  let activeInspectorTab = 'layout';
  const INSP_TABS = [
    ['layout', '布局'], ['appearance', '外观'], ['interaction', '交互'], ['animation', '动画'], ['advanced', '高级']
  ];
  try { activeInspectorTab = localStorage.getItem('dcstudio.insp.tab') || 'layout'; } catch (e) { /* ignore */ }
  if (!INSP_TABS.some(([key]) => key === activeInspectorTab)) activeInspectorTab = 'layout';

  function applyInspFilter(q) {
    if (!root) return;
    inspQuery = String(q || '').trim();
    const query = inspQuery.toLowerCase();
    root.querySelectorAll(':scope > .is-group').forEach((g) => {
      const matches = !query || (g.textContent || '').toLowerCase().indexOf(query) >= 0;
      g.style.display = matches ? '' : 'none';
      g.classList.toggle('outside-tab', !query && !!g.dataset.inspCategory && g.dataset.inspCategory !== activeInspectorTab);
    });
  }

  function refreshInspectorTabs() {
    if (!inspectorTabs) { applyInspFilter(inspQuery); return; }
    const sel = store.selected();
    const actions = sel.reduce((n, c) => n + Object.keys(c.actions || {}).length, 0);
    const animations = sel.filter((c) => c.anim && c.anim.tracks && Object.keys(c.anim.tracks).length).length;
    inspectorTabs.querySelectorAll('[data-insp-tab]').forEach((tab) => {
      const on = tab.dataset.inspTab === activeInspectorTab;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
      const badge = tab.querySelector('.insp-tab-badge');
      if (badge) {
        const count = tab.dataset.inspTab === 'interaction' ? actions : tab.dataset.inspTab === 'animation' ? animations : 0;
        badge.textContent = count ? String(count) : '';
        badge.hidden = !count;
      }
    });
    applyInspFilter(inspQuery);
  }

  function setInspectorTab(name) {
    if (!INSP_TABS.some(([key]) => key === name)) return;
    activeInspectorTab = name;
    try { localStorage.setItem('dcstudio.insp.tab', name); } catch (e) { /* ignore */ }
    refreshInspectorTabs();
  }

  function init() {
    root = $('inspector');
    inspectorTabs = document.createElement('div');
    inspectorTabs.className = 'inspector-tabs';
    inspectorTabs.setAttribute('role', 'tablist');
    inspectorTabs.setAttribute('aria-label', '属性分类');
    INSP_TABS.forEach(([key, label]) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'inspector-tab';
      tab.dataset.inspTab = key;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', 'inspector');
      tab.appendChild(document.createTextNode(label));
      const badge = document.createElement('span');
      badge.className = 'insp-tab-badge';
      badge.hidden = true;
      tab.appendChild(badge);
      tab.onclick = () => setInspectorTab(key);
      tab.onkeydown = (e) => {
        const i = INSP_TABS.findIndex(([k]) => k === activeInspectorTab);
        let next = i;
        if (e.key === 'ArrowRight') next = (i + 1) % INSP_TABS.length;
        else if (e.key === 'ArrowLeft') next = (i - 1 + INSP_TABS.length) % INSP_TABS.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = INSP_TABS.length - 1;
        else return;
        e.preventDefault();
        setInspectorTab(INSP_TABS[next][0]);
        const target = inspectorTabs.querySelector('[data-insp-tab="' + INSP_TABS[next][0] + '"]');
        if (target) target.focus();
      };
      inspectorTabs.appendChild(tab);
    });
    if (root.parentNode) root.parentNode.insertBefore(inspectorTabs, root);
    /* 过滤框放在属性面板头部下方、内容上方；渲染重建不丢输入 */
    filterBar = document.createElement('div');
    filterBar.className = 'insp-filter';
    const finp = document.createElement('input');
    finp.type = 'text';
    finp.placeholder = '筛选属性：identifier / 宽 / 颜色…';
    finp.autocomplete = 'off';
    finp.addEventListener('input', () => applyInspFilter(finp.value));
    finp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { finp.value = ''; applyInspFilter(''); }
      if (e.key === 'Enter') { e.preventDefault(); applyInspFilter(finp.value); }
    });
    const fclr = document.createElement('button');
    fclr.type = 'button';
    fclr.className = 'btn xs ghost';
    fclr.textContent = '✕';
    fclr.title = '清除筛选';
    fclr.onclick = () => { finp.value = ''; applyInspFilter(''); };
    filterBar.appendChild(finp);
    filterBar.appendChild(fclr);
    if (root.parentNode) root.parentNode.insertBefore(filterBar, root);
    render();
  }

  DC.inspector = { init, render, actionsEditor, openAssetPicker, fitClientApply, actionCatalogDialog, ACTION_CATALOG, attachCodeAssist, logicFlowDialog, METHOD_SIG, assistContext, checkCode, flowGen, spliceToken, findMissingOperators, align, openHsvPicker, hexFromRgba, rgbaFromHex, alphaOf, HUD_LIST };
})();
