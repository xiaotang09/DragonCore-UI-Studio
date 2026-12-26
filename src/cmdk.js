/* ===========================================================
   cmdk.js — 命令面板 2.0（v1.0.0 从 app.js 独立成模块）
   分组 / 最近使用 / 统一搜索（界面·组件·素材·设置）/ 内联参数
   =========================================================== */
(function () {
  const DC = window.DC;
  const $ = (id) => document.getElementById(id);
  const S = DC.S, R = DC.render, store = DC.store, schema = DC.schema;
  const copyStyle = () => DC.app.copyStyle();
  const pasteStyle = () => DC.app.pasteStyle();
  const saveAsMaster = () => DC.app.saveAsMaster();
  const openMasterLibrary = () => DC.app.openMasterLibrary();
  const detachMaster = () => DC.app.detachMaster();
  const backupAllProjects = () => { if (DC.app && DC.app.backupAll) DC.app.backupAll(); };

  let cmdkEl = null;
  let cmdkReturnFocus = null;
  const CMDK_RECENT_KEY = 'dcstudio.cmdkRecent';
  const SETTING_HINTS = [
    ['主题包与明暗模式', '主题'], ['界面字号', '字号'], ['界面密度', '密度'], ['圆角', '圆角'], ['界面动效', '动效'],
    ['背景质感', '背景'], ['画布网格与吸附', '网格'], ['标尺刻度', '标尺'], ['滚轮行为', '滚轮'], ['自动保存间隔', '自动保存'],
    ['快照保留数量', '快照'], ['对比度自检', '对比度'], ['快捷键', '快捷键'], ['恢复默认布局', '布局'], ['关于与诊断', '关于']
  ];
  function cmdkRecents() {
    try {
      const a = JSON.parse(localStorage.getItem(CMDK_RECENT_KEY) || '[]');
      return Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 8) : [];
    } catch (e) { return []; }
  }
  function cmdkRemember(label) {
    if (!label) return;
    try {
      localStorage.setItem(CMDK_RECENT_KEY, JSON.stringify([label].concat(cmdkRecents().filter((x) => x !== label)).slice(0, 8)));
    } catch (e) { /* ignore */ }
  }
  function cmdkGroupOf(label, keys) {
    const s = label + ' ' + keys;
    if (/测试运行|运行|部署|启动|服务端|客户端|F5|sim|runtime|控制台/.test(s)) return '运行';
    if (/导出|打包|备份|发布|检查|zip|export|release|mockup/.test(s)) return '交付';
    if (/添加|组件|打组|解组|阵列|母版|收藏|模板/.test(s)) return '组件';
    if (/帮助|设置|主题|专注|网格|吸附|缩放|适应|面板|命令|更新/.test(s)) return '视图与设置';
    return '编辑';
  }
  function cmdkCommands() {
    const list = [];
    const add = (label, keys, run, keyText) => list.push({ label, keys, run, keyText: keyText || '', group: cmdkGroupOf(label, keys) });
    const click = (id) => { const el = $(id); if (el) el.click(); };
    add('保存当前项目', 'save', () => { if (DC.saveNow) DC.saveNow(); else if (DC.autosave) DC.autosave(); });
    add('撤销', 'undo', () => { if (store.undo()) DC.app.refreshAll(); }, 'Ctrl+Z');
    add('重做', 'redo', () => { if (store.redo()) DC.app.refreshAll(); }, 'Ctrl+Y');
    add('复制选中组件', 'duplicate copy', () => { store.duplicate(S.sel); DC.app.refreshAll(); }, 'Ctrl+D');
    add('复制样式', 'style copy', () => copyStyle(), 'Ctrl+Shift+C');
    add('粘贴样式', 'style paste', () => pasteStyle(), 'Ctrl+Shift+V');
    add('保存为组件母版', 'master', () => saveAsMaster());
    add('打开母版库 / 插入母版', 'master library', () => openMasterLibrary());
    add('断开母版实例', 'master detach', () => detachMaster());
    add('删除选中组件', 'delete', () => { if (S.sel.length) { store.removeComps(S.sel); DC.app.refreshAll(); } }, 'Del');
    add('全选', 'select all', () => { S.sel = store.comps().filter((c) => !c.frozen).map((c) => c.id); R.refreshSelection(); DC.app.refreshAll(); }, 'Ctrl+A');
    add('打组', 'group', () => DC.app.groupSelection(), 'Ctrl+G');
    add('解组', 'ungroup', () => DC.app.ungroupSelection());
    add('阵列工作台', 'array 阵列', () => DC.ops.openArrayWorkbench());
    add('适应画布', 'fit zoom', () => click('btn-zoom-fit'));
    add('切换吸附', 'snap', () => {
      S.snap = !S.snap;
      const c = $('chk-snap'); if (c) c.checked = S.snap;
      if (DC.prefs) DC.prefs.set('snap', S.snap);
      DC.toast('吸附已' + (S.snap ? '开启' : '关闭'), 'ok');
    });
    add('切换网格', 'grid', () => {
      S.grid = !S.grid;
      const c = $('chk-grid'); if (c) c.checked = S.grid;
      if (DC.prefs) DC.prefs.set('grid', S.grid);
      R.draw();
    });
    add('专注模式（收起/展开侧栏）', 'focus', () => { if (DC.app.focusMode) DC.app.focusMode(); }, 'Ctrl+Shift+F');
    add('打开测试运行', 'sim f5 runtime', () => click('btn-sim'), 'F5');
    add('导出 YML', 'export yml', () => click('btn-export'));
    add('打包导出', 'zip export', () => click('btn-zip'));
    add('导出白模', 'mockup ai', () => click('btn-mockup'));
    add('导出只读设计稿 HTML', 'preview html design export', () => { if (DC.exportPreview) DC.exportPreview.exportDialog(); });
    add('素材体检', 'asset doctor unused duplicate', () => { if (DC.assetDoctor) DC.assetDoctor.openDialog(); });
    add('发布检查', 'release audit check', () => { if (DC.audit) DC.audit.releaseWizard(); });
    add('跳转关系图', 'jump graph links', () => { if (DC.audit) DC.audit.jumpGraphDialog(); });
    add('变量与引用管理器', 'variables refs manager', () => { if (DC.vars) DC.vars.managerDialog(); });
    add('组件收藏夹', 'favorites components', () => { DC.require('favorites').then(() => { if (DC.favorites) DC.favorites.managerDialog(); }).catch((e) => DC.toast('收藏模块加载失败：' + e.message, 'err')); });
    add('界面模板库', 'ui templates library', () => { if (DC.uiTpl) DC.uiTpl.uiTplDialog(); });
    add('备份全部项目', 'backup export all', () => backupAllProjects());
    add('批量操作中心', 'batch', () => click('btn-batch'), 'Ctrl+B');
    add('项目设置', 'project settings', () => click('btn-project'));
    add('AI 连接 (MCP) 设置', 'mcp ai 连接', () => { if (DC.settings) { DC.settings.open(); setTimeout(() => { const sec = document.querySelector('#view-settings .set-sec[data-sec="mcp"]'); if (sec) sec.scrollIntoView({ block: 'start' }); }, 90); } });
    add('打开设置', 'settings', () => click('btn-settings'), 'Ctrl+,');
    add('检查更新', 'update version', () => { if (DC.update) DC.update.check(); });
    add('切换主题', 'theme', () => { if (DC.app.cycleTheme) DC.app.cycleTheme(); });
    add('操作历史', 'history undo', () => click('btn-history'));
    add('帮助与语法速查', 'help wiki', () => { if (DC.help) DC.help.toggle(); }, 'F1 / ?');
    add('官方界面规则', 'official rules 官方规则', () => { if (DC.help) DC.help.open('rules'); });
    add('新建配置文件', 'new config', () => click('btn-new'), 'Ctrl+N');
    add('返回项目中心', 'project center', () => { if (DC.launcher && DC.launcher.showLauncher) DC.launcher.showLauncher(); });
    Object.keys(schema.TYPES).forEach((k) => {
      const t = schema.TYPES[k];
      add('添加' + t.name, 'add ' + k + ' ' + (t.tag || ''), () => {
        const d = store.doc();
        if (!d) return;
        const w = (t.def && t.def.width) || 20, h = (t.def && t.def.height) || 20;
        store.addComp(k, { x: Math.round(d.canvas.w / 2 - w / 2), y: Math.round(d.canvas.h / 2 - h / 2) });
        DC.app.refreshAll();
      });
    });
    return list;
  }

  /* v1.0.0 统一搜索：一条输入同时查命令、界面、当前界面组件、素材、设置项与内联参数 */
  function cmdkSearchExtra(raw) {
    const out = [];
    if (!raw) return out;
    const ql = raw.toLowerCase();
    let m = raw.match(/^(?:主题|theme)\s+(\S+)$/i);
    if (m && DC.prefs) {
      const key = m[1].toLowerCase();
      const t = DC.prefs.THEMES.find((x) => x.k === key || x.n.indexOf(m[1]) >= 0 || x.n.toLowerCase().indexOf(key) >= 0);
      if (t) out.push({ label: '切换主题包：' + t.n, kind: '参数', group: '直接执行', keyText: 'Enter', run: () => { DC.prefs.set('theme', t.k); DC.toast('主题包已切换：' + t.n, 'ok'); } });
    }
    m = raw.match(/^(?:字号|font)\s+(\S+)$/i);
    if (m && DC.prefs) {
      const map = { 小: 'small', 标准: 'standard', 大: 'large', small: 'small', standard: 'standard', large: 'large' };
      const f = map[m[1]];
      if (f) out.push({ label: '界面字号：' + ({ small: '小', standard: '标准', large: '大' }[f]), kind: '参数', group: '直接执行', keyText: 'Enter', run: () => { DC.prefs.set('font', f); DC.toast('界面字号已切换', 'ok'); } });
    }
    m = raw.match(/^(?:缩放|zoom)\s+(\d{1,3})%?$/i);
    if (m) {
      const v = Math.max(10, Math.min(400, Number(m[1]))) / 100;
      out.push({ label: '画布缩放：' + Math.round(v * 100) + '%', kind: '参数', group: '直接执行', keyText: 'Enter', run: () => { S.zoom = v; R.applyZoom(); if (DC.app.updateStatus) DC.app.updateStatus(); } });
    }
    try {
      store.docList().forEach((d) => {
        if (d && String(d.name).toLowerCase().indexOf(ql) >= 0) {
          out.push({ label: '打开界面：' + d.name, kind: '界面', group: '界面', keyText: '', run: () => { DC.launcher.openConfig(d.id); } });
        }
      });
    } catch (e) { /* ignore */ }
    try {
      const d = store.doc();
      let hits = 0;
      if (d && d.comps) d.comps.forEach((c) => {
        if (!c || hits >= 6 || String(c.name).toLowerCase().indexOf(ql) < 0) return;
        hits++;
        out.push({ label: '选中组件：' + c.name + '（' + c.type + '）', kind: '组件', group: '组件定位', keyText: '', run: () => {
          if (DC.workspaces) DC.workspaces.show('design', false);
          S.sel = [c.id];
          R.draw();
          DC.layers.render();
          DC.inspector.render();
          if (DC.app.updateStatus) DC.app.updateStatus();
          const selRow = document.querySelector('#layer-list .layer[data-id="' + c.id + '"]');
          if (selRow && selRow.scrollIntoView) selRow.scrollIntoView({ block: 'center' });
        } });
      });
    } catch (e) { /* ignore */ }
    try {
      const assets = DC.assets && DC.assets.list ? DC.assets.list() : [];
      assets.filter((a) => a && String(a.path || '').toLowerCase().indexOf(ql) >= 0).slice(0, 5).forEach((a) => {
        out.push({ label: '素材：' + a.path, kind: '素材', group: '素材', keyText: '', run: () => {
          if (DC.workspaces) DC.workspaces.show('assets', false);
          const inp = $('asset-q');
          if (inp) { inp.value = a.path; inp.dispatchEvent(new Event('input')); }
        } });
      });
    } catch (e) { /* ignore */ }
    try {
      if (DC.settings && DC.settings.open && DC.settings.isOpen && !DC.settings.isOpen()) {
        SETTING_HINTS.forEach(([label, kw]) => {
          if (label.toLowerCase().indexOf(ql) >= 0 || kw.toLowerCase().indexOf(ql) >= 0) {
            out.push({ label: '设置：' + label, kind: '设置', group: '设置', keyText: '', run: () => {
              DC.settings.open();
              setTimeout(() => {
                const si = document.querySelector('#view-settings .set-search');
                if (si) { si.value = kw.split(' ')[0]; si.dispatchEvent(new Event('input')); si.focus(); }
              }, 80);
            } });
          }
        });
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  function openCmdk() {
    if (!cmdkEl) cmdkReturnFocus = document.activeElement;
    if (cmdkEl) { cmdkEl.remove(); cmdkEl = null; }
    const wrap = document.createElement('div');
    wrap.className = 'cmdk-root';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', '命令与全局搜索');
    wrap.innerHTML = '<div class="cmdk-box"><input class="cmdk-inp" placeholder="搜索命令、界面、组件、素材、设置，或输入「主题 极光」「缩放 150」"><div class="cmdk-list"></div><div class="cmdk-foot">↑↓ 选择 · Enter 执行 · Esc 关闭 · Ctrl+K 随时打开</div></div>';
    document.body.appendChild(wrap);
    cmdkEl = wrap;
    const inp = wrap.querySelector('.cmdk-inp');
    const list = wrap.querySelector('.cmdk-list');
    let items = [], idx = 0;
    const close = () => {
      if (cmdkEl) { cmdkEl.remove(); cmdkEl = null; }
      if (cmdkReturnFocus && cmdkReturnFocus.isConnected && cmdkReturnFocus.focus) cmdkReturnFocus.focus();
      cmdkReturnFocus = null;
    };
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      if (e.key !== 'Tab') return;
      const focusable = Array.from(wrap.querySelectorAll('input, button, [tabindex]:not([tabindex="-1"])')).filter((node) => !node.disabled);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    const paintSel = () => {
      Array.prototype.forEach.call(list.querySelectorAll('.cmdk-item'), (row) => {
        const on = Number(row.dataset.idx) === idx;
        row.classList.toggle('on', on);
        if (on && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
      });
    };
    const run = (i) => {
      const c = items[i];
      if (c && c.kind === '命令') cmdkRemember(c.label);
      close();
      if (c) setTimeout(() => { try { c.run(); } catch (e) { DC.toast('执行失败：' + e.message, 'err'); } }, 20);
    };
    const groupAll = (rawList) => {
      const order = [], map = new Map();
      rawList.forEach((it) => {
        if (!map.has(it.group)) { map.set(it.group, []); order.push(it.group); }
        map.get(it.group).push(it);
      });
      const out = [];
      order.forEach((g) => map.get(g).forEach((it) => out.push(Object.assign({ _groupStart: g }, it))));
      return out;
    };
    const build = () => {
      const raw = inp.value.trim();
      const q = raw.toLowerCase();
      const all = cmdkCommands().map((c) => Object.assign({ kind: '命令' }, c));
      let base;
      if (!q) {
        const recents = cmdkRecents();
        const recentItems = recents.map((lab) => all.find((c) => c.label === lab)).filter(Boolean).map((c) => Object.assign({}, c, { group: '最近使用' }));
        const rest = all.filter((c) => recents.indexOf(c.label) < 0);
        base = groupAll(recentItems.concat(rest));
      } else {
        base = all.filter((c) => (c.label + ' ' + c.keys).toLowerCase().indexOf(q) >= 0);
      }
      const extra = cmdkSearchExtra(raw);
      const cmdCap = q ? 24 : 40;
      items = groupAll(extra.slice(0, 14).concat(base.slice(0, cmdCap))).slice(0, 44);
      idx = Math.max(0, Math.min(idx, items.length - 1));
      list.innerHTML = '';
      if (!items.length) {
        list.innerHTML = '<div class="cmdk-empty">没有匹配的命令、界面、组件或素材</div>';
        return;
      }
      let lastGroup = null;
      items.forEach((c, i) => {
        if (c._groupStart && c._groupStart !== lastGroup) {
          lastGroup = c._groupStart;
          const gh = document.createElement('div');
          gh.className = 'cmdk-group';
          gh.textContent = lastGroup;
          list.appendChild(gh);
        }
        const row = document.createElement('div');
        row.className = 'cmdk-item' + (i === idx ? ' on' : '');
        row.dataset.idx = String(i);
        const nm = document.createElement('span');
        nm.className = 'cmdk-name';
        nm.textContent = c.label;
        row.appendChild(nm);
        if (c.kind && c.kind !== '命令') {
          const kd = document.createElement('span');
          kd.className = 'cmdk-kind';
          kd.textContent = c.kind;
          row.appendChild(kd);
        }
        if (c.keyText) {
          const kb = document.createElement('span');
          kb.className = 'cmdk-key';
          kb.textContent = c.keyText;
          row.appendChild(kb);
        }
        row.onmouseenter = () => { idx = i; paintSel(); };
        row.onclick = () => run(i);
        list.appendChild(row);
      });
    };
    inp.addEventListener('input', () => { idx = 0; build(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) { idx = (idx + 1) % items.length; paintSel(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { idx = (idx - 1 + items.length) % items.length; paintSel(); } }
      else if (e.key === 'Enter') { e.preventDefault(); run(idx); }
    });
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
    build();
    setTimeout(() => { try { inp.focus(); } catch (e) { /* ignore */ } }, 20);
  }
  DC.cmdk = { open: openCmdk, recents: cmdkRecents };

})();
