/* ===========================================================
   findreplace.js — 全局查找 / 替换（Ctrl+F 浮动查找条）
   范围：文本(tip) / 组件名 / 槽位名 identifier / 全部属性(含表达式)
   =========================================================== */
(function () {
  const DC = window.DC;
  const store = DC.store;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s === undefined || s === null ? '' : s);
  const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escHtml = (s) => esc(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let barEl = null;

  function scopeDocs() {
    const all = $('repl-all-docs');
    if (all && all.checked) return store.docList();
    const d = store.doc();
    return d ? [d] : [];
  }

  /* 范围开关（查找条里的勾选；元素不存在时给安全默认值） */
  function readScopes() {
    const g = (id, dft) => { const el = $(id); return el ? !!el.checked : dft; };
    return {
      text: g('fr-sc-text', true),
      name: g('fr-sc-name', true),
      ident: g('fr-sc-ident', true),
      all: g('fr-sc-all', false),
      cs: g('fr-sc-case', false)
    };
  }

  /* 返回 [{doc, comp, key, idx, text, where}] */
  function search(q, scopeOpt) {
    const out = [];
    if (!q) return out;
    const sc = scopeOpt || readScopes();
    const needle = sc.cs ? String(q) : String(q).toLowerCase();
    const has = (s) => (sc.cs ? String(s) : String(s).toLowerCase()).indexOf(needle) >= 0;
    const push = (doc, comp, key, idx, text, where) => out.push({ doc, comp, key, idx, text: esc(text), where });

    scopeDocs().forEach((d) => {
      (d.comps || []).forEach((c) => {
        /* 组件名（改名时同步搬移表达式引用） */
        if ((sc.name || sc.all) && has(c.name)) push(d, c, 'name', -1, c.name, c.name + ' · 组件名');
        /* 槽位名 identifier */
        if ((sc.ident || sc.all) && c.p && c.p.identifier !== undefined && c.p.identifier !== null && has(c.p.identifier)) {
          push(d, c, 'identifier', -1, c.p.identifier, c.name + ' · 槽位名');
        }
        /* 文本类：texts / text / tip（全部属性时不再重复收集） */
        if ((sc.text && !sc.all) || sc.all) {
          ['text', 'texts', 'tip'].forEach((k) => {
            const v = c.p[k];
            if (v === undefined || v === null) return;
            if (Array.isArray(v)) {
              v.forEach((line, i) => { if (has(line)) push(d, c, k, i, line, c.name + ' · ' + k); });
            } else if (has(v)) {
              push(d, c, k, -1, v, c.name + ' · ' + k);
            }
          });
        }
        /* 全部属性：任意字符串属性（含 x/y/width 等表达式字段） */
        if (sc.all) {
          Object.keys(c.p).forEach((k) => {
            if (k === 'identifier') return;
            const v = c.p[k];
            if (Array.isArray(v)) {
              v.forEach((line, i) => { if (typeof line === 'string' && has(line)) push(d, c, k, i, line, c.name + ' · ' + k); });
            } else if (typeof v === 'string' && has(v)) {
              push(d, c, k, -1, v, c.name + ' · ' + k);
            }
          });
        }
        /* 动作 / Functions（文本与全部属性范围都收） */
        if (sc.text || sc.all) {
          Object.keys(c.actions || {}).forEach((k) => {
            const v = c.actions[k];
            if (has(v)) push(d, c, 'act:' + k, -1, v, c.name + ' · ' + k + ' 动作');
          });
        }
      });
      if (sc.text || sc.all) {
        Object.keys(d.funcs || {}).forEach((k) => {
          const v = d.funcs[k];
          if (has(v)) push(d, null, 'func:' + k, -1, v, 'Functions.' + k);
        });
      }
    });
    return out;
  }

  function render(list, q) {
    const box = $('find-result');
    if (!box) return;
    box.innerHTML = '';
    if (!q) { box.innerHTML = '<div class="fr-empty">输入要查找的内容；范围与界面可在下方勾选</div>'; return; }
    if (!list.length) { box.innerHTML = '<div class="fr-empty">没有找到「' + escHtml(q) + '」</div>'; return; }

    const head = document.createElement('div');
    head.className = 'fr-head';
    const byDoc = {};
    list.forEach((h) => { byDoc[h.doc.name] = (byDoc[h.doc.name] || 0) + 1; });
    head.textContent = '共 ' + list.length + ' 处 · ' + Object.keys(byDoc).map((k) => k + ' ' + byDoc[k]).join('，');
    box.appendChild(head);

    list.slice(0, 80).forEach((h) => {
      const r = document.createElement('div');
      r.className = 'fr-row';
      const idx = (sc_cs() ? h.text : h.text.toLowerCase()).indexOf(sc_cs() ? String(q) : String(q).toLowerCase());
      const pre = escHtml(h.text.slice(Math.max(0, idx - 12), idx));
      const hit = escHtml(h.text.slice(idx, idx + String(q).length));
      const post = escHtml(h.text.slice(idx + String(q).length, idx + String(q).length + 26));
      r.innerHTML = '<b>' + escHtml(h.where) + '</b>'
        + '<span class="fr-text">' + (idx > 12 ? '…' : '') + pre + '<em>' + hit + '</em>' + post + '</span>';
      r.dataset.tip = '<b>' + escHtml(h.doc.name) + '</b><br>' + escHtml(h.where) + '<br><em>点击跳到该组件</em>';
      r.onclick = () => {
        jumpTo(h);
      };
      box.appendChild(r);
    });
    if (list.length > 80) {
      const more = document.createElement('div');
      more.className = 'fr-empty';
      more.textContent = '还有 ' + (list.length - 80) + ' 处未列出';
      box.appendChild(more);
    }
  }
  function sc_cs() { const el = $('fr-sc-case'); return el ? !!el.checked : false; }

  function jumpTo(h) {
    /* 从「逻辑与数据」的查找结果/变量引用跳转时必须先回设计画布，确保选中的组件可见 */
    if (DC.app && DC.app.revealDesignForAdd) { try { DC.app.revealDesignForAdd(); } catch (e) { /* ignore */ } }
    DC.S.active = h.doc.id;
    DC.S.sel = h.comp ? [h.comp.id] : [];
    DC.app.refreshAll();
    DC.app.syncDocSelect();
    if (h.comp) {
      setTimeout(() => {
        try {
          const el = document.querySelector('.comp[data-id="' + h.comp.id + '"]');
          if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } catch (e) { /* ignore */ }
      }, 40);
    }
  }

  function doFind() {
    const q = ($('find-text') || {}).value || '';
    render(search(q), q);
  }

  /* 名字冲突时生成唯一名（同界面内比对，跨界面允许重名） */
  function uniqueNameIn(d, want, self) {
    const used = new Set((d.comps || []).filter((c) => c !== self).map((c) => c.name));
    if (!used.has(want)) return want;
    let i = 2;
    while (used.has(want + i)) i++;
    return want + i;
  }

  function replaceAll() {
    const q = ($('find-text') || {}).value || '';
    const to = ($('repl-text') || {}).value || '';
    if (!q) { DC.toast('先输入要查找的内容', 'err'); return 0; }
    const sc = readScopes();
    const hits = search(q, sc);
    if (!hits.length) { DC.toast('没有命中，无需替换', 'err'); return 0; }

    const re = new RegExp(escRe(q), sc.cs ? 'g' : 'gi');
    const doRepl = (s) => String(s).replace(re, to);
    let n = 0;
    const renamed = [];   // {doc, old, final} 用于同步表达式引用

    /* 跨界面写入走事务：撤销栈的差量化依赖 store 的脏标记（O1） */
    store.transaction(() => {
      hits.forEach((h) => {
        if (h.key.indexOf('func:') === 0) {
          const k = h.key.slice(5);
          h.doc.funcs[k] = doRepl(h.doc.funcs[k]); n++;
        } else if (h.key.indexOf('act:') === 0) {
          const k = h.key.slice(4);
          h.comp.actions[k] = doRepl(h.comp.actions[k]); n++;
        } else if (h.key === 'name') {
          const old = h.comp.name;
          const target = doRepl(old);
          if (!target.trim()) return;              // 改成空名等于删除，跳过防呆
          const final = uniqueNameIn(h.doc, target.trim(), h.comp);
          if (final !== old) {
            h.comp.name = final;
            renamed.push({ doc: h.doc, old, final });
            n++;
          }
        } else if (h.key === 'identifier') {
          h.comp.p.identifier = doRepl(h.comp.p.identifier); n++;
        } else if (Array.isArray(h.comp.p[h.key])) {
          h.comp.p[h.key][h.idx] = doRepl(h.comp.p[h.key][h.idx]); n++;
        } else {
          h.comp.p[h.key] = doRepl(h.comp.p[h.key]); n++;
        }
      });

      /* 改过名的组件：同界面内把 旧名.x 之类引用搬过来 */
      renamed.forEach((r) => {
        const map = {}; map[r.old] = r.final;
        if (DC.ops && DC.ops.remapRefs) DC.ops.remapRefs(r.doc.comps, map);
        if (r.doc.funcs) {
          const alt = escRe(r.old);
          const refRe = new RegExp('(^|[^\\w\\u4e00-\\u9fa5])(' + alt + ')\\.', 'g');
          Object.keys(r.doc.funcs).forEach((k) => { r.doc.funcs[k] = r.doc.funcs[k].replace(refRe, (m, pre) => pre + r.final + '.'); });
        }
      });
    }, '替换 "' + q + '" → "' + to + '"');

    render(search(q, sc), q);
    DC.app.refreshAll();
    DC.autosave && DC.autosave();
    DC.toast('已替换 ' + n + ' 处' + (renamed.length ? '（含改名 ' + renamed.length + ' 个并同步引用）' : ''), 'ok');
    return n;
  }

  /* ---------------- Ctrl+F 浮动查找条 ---------------- */
  function buildBar() {
    if (barEl) return barEl;
    barEl = document.createElement('div');
    barEl.className = 'findbar';
    barEl.id = 'findbar';
    barEl.innerHTML =
      '<div class="fb-row">'
      + '<input id="find-text" type="text" placeholder="查找：文本 / 组件名 / 槽位名 / 表达式…" autocomplete="off">'
      + '<button class="btn sm" id="btn-find">查找</button>'
      + '<button class="btn sm ghost fb-close" title="关闭 (Esc)">✕</button>'
      + '</div>'
      + '<div class="fb-row">'
      + '<input id="repl-text" type="text" placeholder="替换为…（留空=删除）" autocomplete="off">'
      + '<button class="btn sm primary" id="btn-replace">全部替换</button>'
      + '</div>'
      + '<div class="fb-row fb-scopes">'
      + '<label class="chk sm"><input type="checkbox" id="fr-sc-text" checked> 文本</label>'
      + '<label class="chk sm"><input type="checkbox" id="fr-sc-name" checked> 名称</label>'
      + '<label class="chk sm"><input type="checkbox" id="fr-sc-ident" checked> 槽位名</label>'
      + '<label class="chk sm"><input type="checkbox" id="fr-sc-all"> 全部属性(含表达式)</label>'
      + '<label class="chk sm"><input type="checkbox" id="fr-sc-case"> 区分大小写</label>'
      + '<label class="chk sm"><input type="checkbox" id="repl-all-docs" checked> 全部界面</label>'
      + '</div>'
      + '<div id="find-result" class="find-result fb-result"></div>';
    document.body.appendChild(barEl);

    barEl.querySelector('.fb-close').onclick = close;
    $('btn-find').onclick = doFind;
    $('btn-replace').onclick = replaceAll;
    const inp = $('find-text');
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); doFind(); }
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      e.stopPropagation();
    });
    $('repl-text').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); replaceAll(); }
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      e.stopPropagation();
    });
    ['fr-sc-text', 'fr-sc-name', 'fr-sc-ident', 'fr-sc-all', 'fr-sc-case', 'repl-all-docs'].forEach((id) => {
      $(id).addEventListener('change', doFind);
    });
    render([], '');
    return barEl;
  }

  function open(prefill) {
    buildBar();
    barEl.classList.add('open');
    if (typeof prefill === 'string' && prefill) $('find-text').value = prefill;
    doFind();
    setTimeout(() => { try { $('find-text').focus(); $('find-text').select(); } catch (e) { /* ignore */ } }, 30);
  }
  function close() { if (barEl) barEl.classList.remove('open'); }
  function isOpen() { return !!(barEl && barEl.classList.contains('open')); }
  function toggle() { isOpen() ? close() : open(); }

  function init() {
    buildBar();
    const f = $('btn-find'), r = $('btn-replace');
    if (f) f.onclick = doFind;
    if (r) r.onclick = replaceAll;
    const launcher = $('btn-open-findbar');
    if (launcher) launcher.onclick = () => open();
  }

  DC.findReplace = { init, search, render, doFind, replaceAll, open, close, toggle, isOpen, jumpTo };
})();
