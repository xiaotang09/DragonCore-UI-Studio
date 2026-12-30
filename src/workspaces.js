/* ===========================================================
   workspaces.js — 五个工作区的外壳导航与状态摘要
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S;
  const $ = (id) => document.getElementById(id);
  const h = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const ORDER = ['design', 'assets', 'logic', 'run', 'release'];
  const META = {
    design: { title: '设计', actions: [['btn-new', '新建'], ['btn-import', '导入'], ['btn-export', '导出'], ['btn-zip', '打包']] },
    assets: { title: '资源', actions: [['btn-add-img', '导入素材'], ['btn-pack-import', '材质包补缺'], ['__project:textures', '项目资源']] },
    logic: { title: '逻辑与数据', actions: [['btn-open-findbar', '查找替换'], ['__project:constants', '项目数据']] },
    run: { title: '运行测试', actions: [['btn-sim', '运行面板'], ['btn-code', '打开方式'], ['__workspace:release', '发布检查']] },
    release: { title: '检查与发布', actions: [['btn-release', '发布检查'], ['btn-export', '导出 YML'], ['btn-zip', '项目发布包'], ['btn-project', '项目工作区']] }
  };
  let current = 'design';
  let leftTab = 'comps';
  let logicTab = 'vars';
  let initialized = false;

  function text(id, value) {
    const e = $(id);
    if (e) e.textContent = String(value);
  }

  function setLeftTab(name) {
    if (name !== 'comps' && name !== 'assets' && name !== 'tools') return;
    leftTab = name;
    document.querySelectorAll('#left-tabs .tab').forEach((tab) => {
      const on = tab.dataset.tab === name;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('.tab-body').forEach((body) => { body.hidden = body.dataset.body !== name; });
    if (name === 'assets') DC.app.renderAssets();
    if (name === 'tools' && DC.app.renderSlotCfg) DC.app.renderSlotCfg();
  }

  /* 「逻辑与数据」工作台：变量与引用内嵌在页面里直接可用；共享数据 / 规则与工具分 tab 收纳，不再满屏按钮 */
  function renderLogicPanel() {
    if (current !== 'logic') return;
    if (logicTab === 'vars') {
      const box = $('ws-vars-workbench');
      if (box && DC.vars && typeof DC.vars.mount === 'function') {
        try { DC.vars.mount(box); }
        catch (e) { box.textContent = '变量扫描失败：' + ((e && e.message) || e); }
      }
    }
  }

  function setLogicTab(name) {
    if (name !== 'vars' && name !== 'data' && name !== 'tools') name = 'vars';
    logicTab = name;
    const tabs = Array.from(document.querySelectorAll('#ws-logic-tabs [data-logic-tab]'));
    tabs.forEach((b) => {
      const on = b.dataset.logicTab === name;
      b.classList.toggle('primary', on);
      b.classList.toggle('ghost', !on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('#workspace-logic [data-logic-panel]').forEach((p) => { p.hidden = p.dataset.logicPanel !== name; });
    renderLogicPanel();
  }

  function runCommand(command, source) {
    if (!command) return;
    if (command.indexOf('__project:') === 0) {
      const tab = command.slice(10);
      if (DC.project && DC.project.openSettings) DC.project.openSettings(tab);
      return;
    }
    if (command.indexOf('__workspace:') === 0) {
      show(command.slice(12));
      return;
    }
    const target = $(command);
    if (target) target.click();
    else if (source) DC.toast('入口暂不可用：' + command, 'err');
  }

  function paintContext() {
    const root = $('workspace-context');
    if (!root) return;
    root.innerHTML = '';
    META[current].actions.forEach(([command, label]) => {
      const b = h('button', 'btn sm', label);
      b.type = 'button';
      b.dataset.command = command;
      b.onclick = () => runCommand(command, b);
      root.appendChild(b);
    });
  }

  function projectStats() {
    const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
    const docs = p && p.docs ? Object.keys(p.docs).map((id) => p.docs[id]).filter(Boolean) : [];
    let comps = 0, actions = 0, animated = 0;
    const paths = new Set();
    docs.forEach((d) => {
      comps += (d.comps || []).length;
      actions += Object.keys(d.funcs || {}).length;
      (d.comps || []).forEach((c) => {
        actions += Object.keys(c.actions || {}).length;
        if (c.anim && c.anim.tracks && Object.keys(c.anim.tracks).length) animated++;
        ['texture', 'textureHovered', 'font', 'bgAsset', 'refAsset'].forEach((key) => {
          const value = key === 'bgAsset' || key === 'refAsset' ? d[key] : c.p && c.p[key];
          if (typeof value === 'string' && value.trim() && !DC.assets.isColor(value) && !/方法\s*\./.test(value)) paths.add(value.trim());
        });
      });
    });
    const assets = p && DC.assets.listFor ? DC.assets.listFor(p.id) : [];
    const missing = p && DC.assets.missingProjectPaths ? DC.assets.missingProjectPaths(p).length : 0;
    return { p, docs, comps, actions, animated, assets, missing, refs: paths.size };
  }

  function paintAssetList(assets) {
    const root = $('ws-asset-list');
    if (!root) return;
    root.innerHTML = '';
    if (!assets.length) {
      const empty = h('div', 'ws-empty');
      empty.appendChild(h('b', null, '还没有项目素材'));
      empty.appendChild(h('span', null, '导入贴图或字体后，可拖入画布或从材质包补缺。'));
      root.appendChild(empty);
      return;
    }
    assets.slice().sort((a, b) => {
      const d = (Number(b.added) || 0) - (Number(a.added) || 0);
      return d !== 0 ? d : String(a.path || '').localeCompare(String(b.path || ''));
    }).slice(0, 8).forEach((a) => {
      const row = h('div', 'ws-asset-row');
      if (!a.font && a.dataUrl) {
        const img = h('img');
        img.src = a.dataUrl;
        img.alt = '';
        row.appendChild(img);
      } else row.appendChild(h('span', 'ws-file-mark', a.font ? 'T' : 'F'));
      const info = h('div');
      info.appendChild(h('b', null, a.name || a.path || '未命名素材'));
      info.appendChild(h('span', null, a.path || ''));
      row.appendChild(info);
      root.appendChild(row);
    });
  }

  function paintRuntime() {
    const root = $('ws-runtime-status');
    if (!root) return;
    root.innerHTML = '';
    if (!DC.runtime || !DC.runtime.state) {
      root.appendChild(h('p', null, '浏览器预览不提供真实运行环境'));
      return;
    }
    const st = DC.runtime.state;
    const rows = [
      ['服务端', st.server && st.server.running ? (st.server.ready ? '运行中' : '启动中') : '未启动'],
      ['客户端', st.client && st.client.running ? '运行中' : '未启动'],
      ['运行库', st.root || '未配置'],
      ['最近部署', st.deploy && st.deploy.at ? new Date(st.deploy.at).toLocaleString() : '尚无记录']
    ];
    rows.forEach(([label, value]) => {
      const row = h('div', 'ws-status-row');
      row.appendChild(h('span', null, label));
      row.appendChild(h('b', null, value));
      root.appendChild(row);
    });
  }

  function refresh() {
    if (!initialized) return;
    const stats = projectStats();
    text('ws-doc-count', stats.docs.length);
    text('ws-action-count', stats.actions);
    text('ws-anim-count', stats.animated);
    text('ws-assets-count', stats.assets.length);
    text('ws-asset-refs', stats.refs);
    text('ws-assets-missing', stats.missing);
    /* 只重画当前真正可见的工作区的重列表，切换工作区时 show() 会再刷新；
       避免隐藏页面上的缩略图在每次事务里反复重建 */
    if (current === 'assets') paintAssetList(stats.assets);
    if (current === 'run') paintRuntime();
    if (current === 'logic') renderLogicPanel();
    if (current === 'assets' && DC.assetHub && typeof DC.assetHub.refresh === 'function') {
      try { DC.assetHub.refresh(); } catch (e) { /* ignore */ }
    }
    const preview = $('btn-preview-quick');
    if (preview) {
      preview.classList.toggle('on', !!S.preview);
      preview.setAttribute('aria-pressed', S.preview ? 'true' : 'false');
    }
    const empty = $('canvas-empty');
    const noDoc = !DC.store.doc();
    if (empty) empty.hidden = !noDoc;
    const scroll = $('canvas-scroll');
    if (scroll) scroll.classList.toggle('no-doc', noDoc);
  }

  function show(name, persist) {
    if (!initialized || ORDER.indexOf(name) < 0) return;
    current = name;
    document.body.dataset.workspace = name;
    document.body.classList.toggle('workspace-wide', name === 'logic' || name === 'run' || name === 'release');
    document.querySelectorAll('[data-workspace]').forEach((tab) => {
      const on = tab.dataset.workspace === name;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
    });
    ORDER.forEach((key) => { const page = $('workspace-' + key); if (page) page.hidden = key !== name; });
    const docbar = document.querySelector('.docbar');
    if (docbar) docbar.hidden = name !== 'design';
    const right = document.querySelector('.right.panel');
    if (right) right.hidden = name !== 'design';
    /* 顶部工作区 → 左栏 tab 的单向联动保留（进入资源自动打开素材等）；
       左栏 tab 自己只切左栏局部内容，不再反向切顶部工作区（详见 app.js 左栏事件） */
    if (name === 'assets') setLeftTab('assets');
    else if (name === 'design') setLeftTab('comps');
    else if (name === 'logic') setLeftTab('tools');
    paintContext();
    if (persist !== false && DC.prefs) DC.prefs.set('activeWorkspace', name);
    if (name === 'design' && DC.render && DC.render.draw) setTimeout(() => { try { DC.render.draw(); } catch (e) {} }, 0);
    refresh();
    if (DC.selbar) DC.selbar.refresh();
  }

  function init() {
    const nav = $('workspace-nav');
    if (!nav || initialized) return;
    initialized = true;
    ORDER.forEach((name) => {
      const tab = nav.querySelector('[data-workspace="' + name + '"]');
      if (!tab) return;
      tab.id = 'workspace-tab-' + name;
      tab.tabIndex = name === current ? 0 : -1;
      tab.onclick = () => show(name);
      tab.onkeydown = (e) => {
        let next = ORDER.indexOf(current);
        if (e.key === 'ArrowRight') next = (next + 1) % ORDER.length;
        else if (e.key === 'ArrowLeft') next = (next - 1 + ORDER.length) % ORDER.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = ORDER.length - 1;
        else return;
        e.preventDefault();
        show(ORDER[next]);
        const target = nav.querySelector('[data-workspace="' + ORDER[next] + '"]');
        if (target) target.focus();
      };
    });
    document.querySelectorAll('[data-command]').forEach((b) => { b.onclick = () => runCommand(b.dataset.command, b); });
    document.querySelectorAll('[data-workspace-target]').forEach((b) => { b.onclick = () => show(b.dataset.workspaceTarget); });
    document.querySelectorAll('[data-project-tab]').forEach((b) => { b.onclick = () => runCommand('__project:' + b.dataset.projectTab, b); });
    document.querySelectorAll('[data-runtime-action]').forEach((b) => {
      b.onclick = async () => {
        if (!DC.runtime) return;
        const fn = DC.runtime[b.dataset.runtimeAction];
        if (typeof fn !== 'function') return;
        try { await fn(); } catch (e) { if (DC.toast) DC.toast('打开失败：' + (e && e.message || e), 'err'); }
      };
    });
    document.querySelectorAll('[data-project-action="export-project"]').forEach((b) => {
      b.onclick = () => { if (DC.io && DC.io.exportProjectFile) DC.io.exportProjectFile(); };
    });
    document.querySelectorAll('[data-project-action="snapshots"]').forEach((b) => {
      b.onclick = () => { if (DC.launcher && DC.launcher.snapshotDialog) DC.launcher.snapshotDialog(); };
    });
    const logicTabs = Array.from(document.querySelectorAll('#ws-logic-tabs [data-logic-tab]'));
    logicTabs.forEach((b, idx) => {
      b.onclick = () => setLogicTab(b.dataset.logicTab);
      b.onkeydown = (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? logicTabs.length - 1
          : (idx + (e.key === 'ArrowRight' ? 1 : logicTabs.length - 1)) % logicTabs.length;
        logicTabs[next].focus();
        setLogicTab(logicTabs[next].dataset.logicTab);
      };
    });
    setLogicTab(logicTab);
    const search = $('btn-command-search');
    if (search) search.onclick = () => { if (DC.cmdk) DC.cmdk.open(); };
    const saved = DC.prefs ? DC.prefs.get('activeWorkspace') : 'design';
    show(ORDER.indexOf(saved) >= 0 ? saved : 'design', false);
  }

  DC.workspaces = { init, show, refresh, current: () => current, stats: projectStats, setLeftTab, leftTab: () => leftTab, setLogicTab, logicTab: () => logicTab };
})();
