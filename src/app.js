/* ===========================================================
   app.js — 装配、模态框、快捷键、自动保存
   =========================================================== */
(function () {
  const DC = window.DC;
  const S = DC.S, store = DC.store, R = DC.render, schema = DC.schema;

  const $ = (id) => document.getElementById(id);
  const diag = (type, msg, e) => {
    if (DC.diag && DC.diag.push) DC.diag.push(type, msg, e && e.stack);
  };

  /* 拼进 innerHTML 的动态文本统一走这里转义（组件名 / match / 素材路径都可能来自导入的 YML） */
  const escHtml = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  /* ---------------- Toast ---------------- */
  DC.toast = function (msg, kind) {
    const root = $('toast-root');
    const t = document.createElement('div');
    t.className = 'toast ' + (kind || '');
    t.textContent = msg;
    root.appendChild(t);
    setTimeout(() => { t.style.transition = 'opacity .25s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 280); }, 2100);
  };

  /* ---------------- Modal ---------------- */
  const mroot = $('modal-root');
  let modalReturnFocus = null;
  DC.modal = {
    _onClose: null,
    open(opt) {
      // 上一个弹窗没走 close() 就被覆盖时，先跑它的清理回调（否则动画预览等会停在半路）
      if (this._onClose) {
        const prev = this._onClose;
        this._onClose = null;
        try { prev(); } catch (e) { diag('ui', '上一个模态框清理回调执行失败', e); }
      }
      if (!mroot.classList.contains('open')) modalReturnFocus = document.activeElement;
      this._onClose = opt.onClose || null;
      mroot.innerHTML = '';
      const m = document.createElement('div');
      m.className = 'modal' + (opt.wide ? ' wide' : '');
      m.setAttribute('role', 'dialog');
      m.setAttribute('aria-modal', 'true');
      const head = document.createElement('div');
      head.className = 'modal-head';
      const h3 = document.createElement('h3');
      h3.id = 'modal-title';
      h3.textContent = opt.title || '';
      m.setAttribute('aria-labelledby', h3.id);
      const x = document.createElement('button');
      x.className = 'x';
      x.type = 'button';
      x.setAttribute('aria-label', '关闭对话框');
      x.textContent = '✕';
      x.onclick = () => DC.modal.close();
      head.appendChild(h3); head.appendChild(x);
      m.appendChild(head);

      const body = document.createElement('div');
      body.className = 'modal-body';
      m.appendChild(body);

      const foot = document.createElement('div');
      foot.className = 'modal-foot';
      const closeBtn = document.createElement('button');
      closeBtn.className = 'btn';
      closeBtn.textContent = '关闭';
      closeBtn.onclick = () => DC.modal.close();
      foot.appendChild(closeBtn);
      m.appendChild(foot);

      mroot.appendChild(m);
      mroot.classList.add('open');
      if (opt.body) opt.body(body);
      if (opt.footer) opt.footer(foot);
      setTimeout(() => {
        if (!mroot.classList.contains('open')) return;
        const target = body.querySelector('[autofocus], input:not([type="hidden"]), select, textarea, button') || x;
        if (target && target.focus) target.focus();
      }, 0);
    },
    close() {
      mroot.classList.remove('open');
      mroot.innerHTML = '';
      const f = this._onClose;
      this._onClose = null;
      if (f) { try { f(); } catch (e) { diag('ui', '模态框清理回调执行失败', e); } }
      if (modalReturnFocus && modalReturnFocus.isConnected && modalReturnFocus.focus) modalReturnFocus.focus();
      modalReturnFocus = null;
    },
    hint(text) {
      const d = document.createElement('div');
      d.className = 'code-note';
      d.textContent = text;
      return d;
    }
  };
  mroot.addEventListener('mousedown', (e) => { if (e.target === mroot) DC.modal.close(); });
  mroot.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusable = Array.from(mroot.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((node) => node.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  /* ---------------- 自定义确认框（Electron 的 window.confirm 不可靠） ---------------- */
  DC.confirm = function (msg, opt) {
    opt = opt || {};
    return new Promise((resolve) => {
      let settled = false;
      const done = (v) => {
        if (settled) return;
        settled = true;
        DC.modal.close();
        resolve(v);
      };
      DC.modal.open({
        title: opt.title || '请确认',
        onClose: () => done(false),
        body: (body) => {
          const p = document.createElement('div');
          p.style.cssText = 'font-size:12.5px;line-height:1.9;color:var(--text);white-space:pre-wrap';
          p.textContent = msg;
          body.appendChild(p);
        },
        footer: (foot) => {
          const c = document.createElement('button');
          c.className = 'btn';
          c.textContent = '取消';
          c.onclick = () => done(false);
          const o = document.createElement('button');
          o.className = 'btn ' + (opt.danger ? 'danger' : 'primary');
          o.textContent = opt.okText || (opt.danger ? '删除' : '确定');
          o.onclick = () => done(true);
          foot.appendChild(c);
          foot.appendChild(o);
          setTimeout(() => { try { o.focus(); } catch (e) {} }, 60);
        }
      });
    });
  };

  /* ---------------- 通用输入弹窗（Electron 不支持 window.prompt） ---------------- */
  DC.inputDialog = function (opt) {
    opt = opt || {};
    return new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (settled) return; settled = true; DC.modal.close(); resolve(v); };
      DC.modal.open({
        title: opt.title || '输入',
        onClose: () => done(null),
        body: (body) => {
          if (opt.hint) body.appendChild(DC.modal.hint(opt.hint));
          const row = document.createElement('div');
          row.className = 'kv';
          if (opt.label) {
            const l = document.createElement('label');
            l.textContent = opt.label;
            row.appendChild(l);
          }
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.style.cssText = 'flex:1;max-width:none;height:27px;padding:0 8px;border-radius:4px;background:var(--panel-3);border:1px solid var(--line);color:var(--text);font-size:12px;outline:none';
          inp.value = opt.value === undefined || opt.value === null ? '' : String(opt.value);
          inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); done(inp.value); }
          });
          row.appendChild(inp);
          body.appendChild(row);
          setTimeout(() => { try { inp.focus(); inp.select(); } catch (e) { /* ignore */ } }, 50);
          DC.inputDialog.__read = () => inp.value;
        },
        footer: (foot) => {
          const c = document.createElement('button');
          c.className = 'btn';
          c.textContent = '取消';
          c.onclick = () => done(null);
          const o = document.createElement('button');
          o.className = 'btn primary';
          o.textContent = opt.okText || '确定';
          o.onclick = () => done(DC.inputDialog.__read ? DC.inputDialog.__read() : '');
          foot.appendChild(c);
          foot.appendChild(o);
        }
      });
    });
  };

  /* ---------------- 持久化 ---------------- */
  const SAVE_KEY = 'dcstudio.project';
  const BAK_KEYS = ['dcstudio.project.bak1', 'dcstudio.project.bak2', 'dcstudio.project.bak3'];
  const SAVE_LIMIT = 4.2 * 1024 * 1024;   // localStorage 通常 5MB，留余量
  let saveTimer = null;
  let lastRotate = 0;
  let lastSaveWarn = 0;
  S.savedAt = 0;

  const errText = (e) => (e && e.message) || String(e || '未知错误');
  function reportSaveFailure(e, prefix) {
    S.dirty = true;
    try { if (DC.launcher && DC.launcher.refreshSaveState) DC.launcher.refreshSaveState(); }
    catch (e) { diag('ui', '保存失败后刷新状态显示失败', e); }
    const msg = (prefix || '保存失败：') + errText(e);
    const err = (e && typeof e === 'object') ? e : new Error(msg);
    try { err.__dcSaveReported = true; } catch (_) { /* DOMException 可能不可扩展 */ }
    diag('storage', msg, e);
    if (DC.toast) DC.toast(msg, 'err');
    return err;
  }

  function serializeProject() {
    return JSON.stringify({ v: 2, docs: S.docs, order: S.order, active: S.active, project: S.project, at: Date.now() });
  }

  /* 主存档退位成 bak1，旧 bak1→bak2，bak2→bak3。最多保留 3 代 */
  function rotateBackups(raw) {
    try {
      for (let i = BAK_KEYS.length - 1; i > 0; i--) {
        const prev = localStorage.getItem(BAK_KEYS[i - 1]);
        if (prev) localStorage.setItem(BAK_KEYS[i], prev);
      }
      localStorage.setItem(BAK_KEYS[0], raw);
    } catch (e) { diag('storage', '旧版存档备份轮转失败，主存档继续', e); }
  }

  function warnOnce(msg) {
    if (Date.now() - lastSaveWarn < 60000) return;
    lastSaveWarn = Date.now();
    DC.toast(msg, 'err');
  }

  function doSave() {
    let raw;
    try { raw = serializeProject(); }
    catch (e) { reportSaveFailure(e, '工程数据异常，无法保存：'); return false; }

    const size = raw.length * 2;
    if (size > SAVE_LIMIT) {
      const msg = `工程约 ${(size / 1048576).toFixed(1)}MB，超出浏览器存储上限，自动存档已停用。请按 Ctrl+S 保存为 .dcproj 文件`;
      diag('storage', msg);
      warnOnce(msg);
      return false;
    }

    let prev = '';
    try { prev = localStorage.getItem(SAVE_KEY); }
    catch (e) { reportSaveFailure(e, '读取本地存档失败：'); return false; }
    try {
      if (prev && Date.now() - lastRotate > 60000) { rotateBackups(prev); lastRotate = Date.now(); }
      localStorage.setItem(SAVE_KEY, raw);
      S.savedAt = Date.now();
      return true;
    } catch (e) {
      // 配额不足：牺牲备份，保住当前数据
      try {
        BAK_KEYS.forEach((k) => localStorage.removeItem(k));
        localStorage.setItem(SAVE_KEY, raw);
        S.savedAt = Date.now();
        return true;
      } catch (e2) {
        reportSaveFailure(e2, '本地存储已满，自动存档失败。请按 Ctrl+S 保存为文件：');
        return false;
      }
    }
  }

  DC.autosave = function () {
    S.dirty = true;
    if (DC.projects && DC.projects.autosave) DC.projects.autosave();
    else { clearTimeout(saveTimer); saveTimer = setTimeout(doSave, 500); }
    DC.launcher && DC.launcher.refreshSaveState && DC.launcher.refreshSaveState();
    // 测试运行：编辑后实时把当前项目的子项目同步到共享服务端（不自动 reload）
    if (DC.runtime && DC.runtime.scheduleSync) DC.runtime.scheduleSync();
  };
  DC.saveNow = function () {
    const r = (DC.projects && DC.projects.active()) ? DC.projects.saveNow() : doSave();
    if (r && r.then) {
      r.then(() => {
        if (Date.now() - lastStorageAt > 5000) {
          refreshStorage().catch((e) => diag('storage', '保存后刷新存储用量失败', e));
        }
      }).catch((e) => {
        if (!e || !e.__dcSaveReported) reportSaveFailure(e);
      });
    }
    return r;
  };

  /* 预览模式：进入时自动播放所有 c.anim，退出时恢复静态布局 */
  function setPreview(v) {
    if (v && S.sim) return;   // 模拟中不要再叠一层预览
    S.preview = !!v;
    if (S.preview) {
      if (DC.anim && DC.anim.startAll) DC.anim.startAll();
    } else if (DC.anim && DC.anim.stopAll) {
      DC.anim.stopAll();
    }
    DC.app.refreshAll();
  }

  function parseProject(raw) {
    const o = JSON.parse(raw);
    if (!o || o.v !== 2 || !o.docs || !Object.keys(o.docs).length) return null;
    return o;
  }

  /* 依次尝试主存档与 3 份备份，坏哪个跳过哪个 */
  function loadProject() {
    const keys = [SAVE_KEY].concat(BAK_KEYS);
    for (let i = 0; i < keys.length; i++) {
      const raw = localStorage.getItem(keys[i]);
      if (!raw) continue;
      let o;
      try { o = parseProject(raw); }
      catch (e) { diag('storage', '旧版存档损坏，尝试下一份备份：' + keys[i], e); continue; }
      if (!o) continue;
      S.docs = o.docs;
      if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
      S.order = (o.order || []).filter((id) => o.docs[id]);
      if (!S.order.length) S.order = Object.keys(o.docs);
      S.active = S.order.indexOf(o.active) >= 0 ? o.active : S.order[0];
      if (o.project && DC.project) S.project = DC.project.normalize(o.project);
      else if (DC.project) S.project = DC.project.newProject('未命名项目');
      S.sel = [];
      if (i > 0) setTimeout(() => DC.toast(`主存档损坏，已从第 ${i} 份备份恢复`, 'warn'), 600);
      return true;
    }
    return false;
  }

  /* 存档健康度：真实 IndexedDB 用量（navigator.storage.estimate），不是估算值 */
  const storageCache = { bytes: 0, limit: 0, pct: 0, backups: 0 };
  let lastStorageAt = 0;
  async function refreshStorage() {
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        storageCache.bytes = e.usage || 0;
        storageCache.limit = e.quota || 0;
        storageCache.pct = e.quota ? Math.min(100, Math.round((e.usage || 0) / e.quota * 100)) : 0;
      }
    } catch (err) { diag('storage', '读取浏览器存储用量失败', err); }
    if (DC.projects && DC.projects.countSnapshots) {
      try { storageCache.backups = await DC.projects.countSnapshots(); }
      catch (e) { diag('storage', '读取本地快照数量失败', e); }
    }
    lastStorageAt = Date.now();
    return DC.storageInfo();
  }
  DC.storageInfo = function () {
    return {
      bytes: storageCache.bytes,
      limit: storageCache.limit,
      pct: storageCache.pct,
      backups: storageCache.backups,
      savedAt: S.savedAt
    };
  };
  DC.refreshStorage = refreshStorage;

  /* 关窗应急草稿：上次 IndexedDB 没写完时，下次启动询问恢复 */
  async function maybeRestoreEmergency() {
    if (window.__DC_NO_ONBOARD) return false;
    let raw = '';
    try { raw = localStorage.getItem('dcstudio.emergency') || ''; }
    catch (e) { diag('storage', '读取应急草稿失败', e); return false; }
    if (!raw) return false;
    let e = null;
    try { e = JSON.parse(raw); }
    catch (err) { e = null; diag('storage', '应急草稿损坏，无法恢复', err); }
    if (!e || !e.projectId || !e.docs || !Array.isArray(e.order)) {
      try { localStorage.removeItem('dcstudio.emergency'); }
      catch (err) { diag('storage', '清理无效应急草稿失败', err); }
      return false;
    }
    let p = null;
    try { p = await DC.projects.get(e.projectId); }
    catch (err) { p = null; diag('storage', '读取应急草稿对应项目失败', err); }
    if (!p || e.at <= (p.updatedAt || 0) + 1000) {
      try { localStorage.removeItem('dcstudio.emergency'); }
      catch (err) { diag('storage', '清理过期应急草稿失败', err); }
      return false;
    }
    const ok = await DC.confirm(
      '检测到上次退出前的未保存修改（' + new Date(e.at).toLocaleString() + '）。\n\n恢复会覆盖项目当前内容；取消则丢弃这份应急草稿。',
      { okText: '恢复' }
    );
    try { localStorage.removeItem('dcstudio.emergency'); }
    catch (err) { diag('storage', '清理已处理应急草稿失败', err); }
    if (!ok) return false;
    await DC.projects.open(e.projectId);
    const ap = DC.projects.active();
    if (!ap) return false;
    ap.docs = e.docs;
    ap.order = e.order;
    ap.lastDocId = e.active;
    const activeId = e.order.indexOf(e.active) >= 0 ? e.active : (e.order[0] || null);
    ap.lastDocId = activeId;
    S.docs = ap.docs; S.order = ap.order; S.active = activeId; S.sel = [];
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    store.resetHistory();
    await DC.projects.saveNow();
    DC.launcher.showEditor();
    DC.toast('已恢复上次未保存的修改', 'ok');
    return true;
  }

  /* ---------------- 首次引导 ---------------- */
  function showOnboard(crashed) {
    DC.modal.open({
      title: '欢迎使用龙核UI编辑器',
      wide: true,
      onClose: () => { try { localStorage.setItem('dcstudio.onboarded', '1'); } catch (e) { diag('storage', '记录首次引导状态失败', e); } },
      body: (body) => {
        const wrap = document.createElement('div');
        wrap.className = 'onboard';
        wrap.innerHTML = ''
          + '<div class="onboard-hero">'
          + '<h3>项目 → 配置文件 → 编辑</h3>'
          + '<p>先建项目，再在项目里建配置文件。每个配置文件对应一个 Gui/*.yml，共享常量、素材和槽位规则都归属项目。</p>'
          + '</div>'
          + '<div class="onboard-steps">'
          + '<div class="onboard-step"><div class="onboard-num">1</div>'
          + '<div class="onboard-txt"><b>新建项目</b>'
          + '<span>项目是顶层容器；可以选空白，也可以直接带背包 / 菜单 / 商店 / HUD 模板。</span></div></div>'
          + '<div class="onboard-step"><div class="onboard-num">2</div>'
          + '<div class="onboard-txt"><b>在项目里新建配置文件</b>'
          + '<span>一个配置文件就是一个界面（Gui yml）。项目工作区能看到所有配置文件的缩略图。</span></div></div>'
          + '<div class="onboard-step"><div class="onboard-num">3</div>'
          + '<div class="onboard-txt"><b>编辑、预览、导出</b>'
          + '<span>摆好组件后按 F5 打开测试运行：部署到真实服务端，再用 PCL/HMCL 进入测试；导出打包得到服务端 Gui/*.yml 与材质。</span></div></div>'
          + '</div>';
        body.appendChild(wrap);

        if (crashed) {
          const n = document.createElement('div');
          n.className = 'hd-note';
          n.style.marginTop = '10px';
          n.textContent = '上次似乎没有正常关闭，已自动从最近的备份恢复。如果发现最近的改动丢了，按 F1 → 诊断 能看到详情。';
          body.appendChild(n);
        }

        body.appendChild(DC.modal.hint('随时按 F1 打开完整帮助：组件说明、动作触发器、常用方法、排错。'));
      },
      footer: (foot) => {
        const skip = document.createElement('button');
        skip.className = 'btn';
        skip.textContent = '直接开始';
        skip.onclick = () => { try { localStorage.setItem('dcstudio.onboarded', '1'); } catch (e) { diag('storage', '记录首次引导状态失败', e); } DC.modal.close(); };
        const go = document.createElement('button');
        go.className = 'btn primary';
        go.textContent = '新建项目';
        go.onclick = () => { try { localStorage.setItem('dcstudio.onboarded', '1'); } catch (e) { diag('storage', '记录首次引导状态失败', e); } DC.modal.close(); DC.launcher.newProjectDialog(); };
        foot.appendChild(skip);
        foot.appendChild(go);
      }
    });
  }

  /* ---------------- 异常退出提示 ---------------- */
  function showCrashTip() {
    const at = DC.diag.lastCrash();
    DC.modal.open({
      title: '上次没有正常关闭',
      body: (body) => {
        const p = document.createElement('div');
        p.style.cssText = 'font-size:12px;line-height:1.9;color:var(--text)';
        p.innerHTML = (at ? '检测到 ' + new Date(at).toLocaleString() + ' 那次是异常退出（崩溃或被强制结束）。<br><br>' : '')
          + '已经自动从最近的备份恢复了工程。<br>'
          + '如果发现最近的改动丢了，可以按 <b>F1 → 诊断</b> 复制诊断信息，把报错发给开发者。';
        body.appendChild(p);
      },
      footer: (foot) => {
        const ok = document.createElement('button');
        ok.className = 'btn primary';
        ok.textContent = '知道了';
        ok.onclick = () => DC.modal.close();
        const diag = document.createElement('button');
        diag.className = 'btn';
        diag.textContent = '看诊断信息';
        diag.onclick = () => {
          DC.modal.close();
          if (DC.help) {
            DC.help.open();
            const t = document.querySelector('#help-drawer .hd-tabs button[data-tab="diag"]');
            if (t) t.click();
          }
        };
        foot.appendChild(diag);
        foot.appendChild(ok);
      }
    });
  }

  /* ---------------- 画布搜索命中高亮 ---------------- */
  function markSearchHit(query) {
    const q = String(query || '').trim();
    document.querySelectorAll('.comp.search-hit').forEach((el) => el.classList.remove('search-hit'));
    if (!q) return;
    const ids = store.comps().filter((c) => DC.layers.matches(c, q)).map((c) => c.id);
    ids.forEach((id) => {
      const el = document.querySelector('.comp[data-id="' + id + '"]');
      if (el) el.classList.add('search-hit');
    });
  }
  function clearSearchHit() {
    document.querySelectorAll('.comp.search-hit').forEach((el) => el.classList.remove('search-hit'));
  }

  /* ---------------- 主题（由 prefs 统一管理） ---------------- */
  function openThemeMenu(anchor) {
    if (DC.settings && DC.settings.toggleThemePop) DC.settings.toggleThemePop(anchor);
  }
  /* 兼容旧调用：只切换明暗模式，主题包保持当前选择 */
  function applyTheme(t) {
    if (!DC.prefs) return;
    const mode = ['dark', 'light', 'auto'].indexOf(t) >= 0 ? t : 'dark';
    DC.prefs.set('mode', mode);
  }
  function cycleTheme() {
    if (!DC.prefs) return;
    const seq = ['dark', 'light', 'auto'];
    const next = seq[(seq.indexOf(DC.prefs.get('mode')) + 1) % seq.length];
    DC.prefs.set('mode', next);
  }

  /* ---------------- 选中/状态 ---------------- */
  function updateStatus() {
    const d = store.doc();
    $('st-doc').textContent = d ? (d.name + '.yml') : '—';
    const sel = store.selected();
    $('st-sel').textContent = sel.length === 0 ? '未选中' : sel.length === 1 ? sel[0].name : `${sel.length} 个组件`;
    $('st-count').textContent = d ? d.comps.length + ' 个组件' : '0 个组件';
    /* U4 状态栏增强：选中组件坐标快读 + 画布尺寸 */
    const si = $('st-selinfo');
    const siSep = $('sb-selinfo-sep');
    if (si) {
      if (sel.length === 1) {
        const g = R.visualBox(sel[0]);
        si.textContent = Math.round(g.x) + ', ' + Math.round(g.y) + ' · ' + Math.round(g.w) + '×' + Math.round(g.h);
        if (siSep) siSep.hidden = false;
      } else {
        si.textContent = '';
        if (siSep) siSep.hidden = true;
      }
    }
    const sc = $('st-canvas');
    if (sc) sc.textContent = d ? (d.canvas.w + '×' + d.canvas.h) : '';
    $('btn-undo').disabled = !store.canUndo();
    $('btn-redo').disabled = !store.canRedo();
    const zl = $('zoom-label');
    if (zl) zl.textContent = Math.round(S.zoom * 100) + '%';
    $('btn-preview').classList.toggle('on', !!S.preview);
    const previewQuick = $('btn-preview-quick');
    if (previewQuick) {
      previewQuick.classList.toggle('on', !!S.preview);
      previewQuick.setAttribute('aria-pressed', S.preview ? 'true' : 'false');
    }
  }

  function refreshAll() {
    if (DC.groups) { DC.groups.reset(); DC.groups.refreshCrumb(); }
    R.draw();
    try {
      const q = (document.getElementById('layer-q') || {}).value;
      if (q && q.trim()) markSearchHit(q);
    } catch (e) { diag('ui', '界面搜索高亮刷新失败', e); }
    if (DC.guides) DC.guides.render();
    if (DC.runtime && DC.runtime.refresh) DC.runtime.refresh();
    if (DC.sim && DC.sim.isActive()) DC.sim.refresh();
    DC.layers.render();
    DC.inspector.render();
    renderDocTabs();
    try { renderSlotCfg(); }
    catch (e) { diag('ui', '槽位配置页刷新失败', e); }
    updateStatus();
    if (DC.launcher) DC.launcher.refreshSaveState();
    if (DC.workspaces) DC.workspaces.refresh();
  }
  function refreshCanvas() {
    R.draw();
    if (DC.guides) DC.guides.render();
    DC.layers.render();
    renderDocTabs();
    updateStatus();
  }

  function syncDocSelect() {
    renderDocTabs();
  }

  async function deleteDoc(d) {
    if (!d) return;
    if (store.S.order.length <= 1) {
      const p = DC.projects && DC.projects.active();
      if (!p) {
        DC.toast('至少保留一个界面，不能删除最后一个', 'err');
        return;
      }
      const ok = await DC.confirm('删除配置文件「' + d.name + '」？\n\n项目会变成空项目，可以再新建配置文件。', { danger: true, okText: '删除' });
      if (!ok) return;
      delete p.docs[d.id];
      p.order = p.order.filter((x) => x !== d.id);
      p.lastDocId = null;
      S.docs = p.docs; S.order = p.order; S.active = null; S.sel = [];
      if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
      store.resetHistory();
      await DC.projects.saveNow();
      DC.launcher.showProject();
      DC.toast('已删除配置文件「' + d.name + '」', 'ok');
      return;
    }
    const n = d.comps ? d.comps.length : 0;
    const ok = await DC.confirm(
      '删除界面「' + d.name + '」？\n\n'
      + '· 该界面的 ' + n + ' 个组件、参考线、槽位规则会一并删除\n'
      + '· 撤销可以找回（Ctrl+Z）',
      { danger: true, okText: '删除界面' }
    );
    if (!ok) return;
    const nm = d.name;
    store.removeDoc(d.id);
    DC.app.refreshAll();
    renderDocTabs();
    DC.toast('已删除界面「' + nm + '」', 'ok');
  }

  function renderDocTabs() {
    const box = $('doc-tabs');
    if (!box) return;
    box.innerHTML = '';
    store.docList().forEach((d) => {
      const tab = document.createElement('div');
      tab.className = 'doc-tab' + (d.id === S.active ? ' active' : '');
      const tag = d.match === 'GuiInventory' ? '🎒' : d.match === 'hud' ? '📊' : d.match === 'GuiIngameMenu' ? '⎋' : '🪟';
      const ico = document.createElement('span');
      ico.className = 'dt-ico';
      ico.textContent = tag;
      const nm = document.createElement('span');
      nm.className = 'dt-name';
      nm.textContent = d.name;
      const x = document.createElement('span');
      x.className = 'dt-x';
      x.textContent = '✕';
      x.onclick = async (e) => {
        e.stopPropagation();
        await deleteDoc(d);
      };
      tab.appendChild(ico); tab.appendChild(nm); tab.appendChild(x);
      tab.addEventListener('auxclick', (e) => {   // 中键关闭标签（C8）
        if (e.button !== 1) return;
        e.preventDefault();
        x.onclick({ stopPropagation() {} });
      });
      tab.onclick = () => {
        if (d.id === S.active) return;
        S.active = d.id;
        S.sel = [];
        store.resetHistory();
        if (S.activeProject) S.activeProject.lastDocId = d.id;
        DC.autosave();
        DC.app.refreshAll();
        renderDocTabs();
      };
      tab.oncontextmenu = (e) => {
        e.preventDefault();
        DC.ctxmenu.show(e.clientX, e.clientY, [
          { label: '重命名…', act: () => {
            DC.inputDialog({ title: '重命名界面', label: '界面名', value: d.name }).then((n) => {
              if (n && n.trim()) {
                d.name = n.trim();
                if (d.match === 'custom') d.matchCustom = d.name;
                renderDocTabs(); DC.app.refreshAll(); DC.autosave();
              }
            });
          } },
          { label: '复制此界面', act: () => { $('btn-dup-doc').click(); } },
          { divider: true },
          { label: '删除此界面', danger: true, act: () => x.onclick({ stopPropagation() {} }) }
        ]);
      };
      box.appendChild(tab);
    });

    updateDocbar();
    const sel = $('canvas-size');
    const d = store.doc();
    if (sel && d) {
      sel.value = ['480x270', '640x360', '960x540', '1920x1080'].includes(d.canvas.w + 'x' + d.canvas.h)
        ? d.canvas.w + 'x' + d.canvas.h : 'custom';
    }
    $('chk-grid').checked = !!S.grid;
    $('chk-snap').checked = S.snap !== false;
  }

  function updateDocbar() {
    const info = $('docbar-info');
    const d = store.doc();
    if (!info) return;
    if (!d) { info.textContent = ''; return; }
    const match = d.match === 'custom' ? (d.matchCustom || d.name) : d.match;
    info.innerHTML = `match: <b style="color:var(--accent)">${escHtml(match || '（未设置）')}</b>   ·   ${d.canvas.w}×${d.canvas.h}   ·   ${d.comps.length} 组件`;
  }

  /* ---------------- 样式复制 / 粘贴 ---------------- */
  const STYLE_KEYS = ['color', 'font', 'fontSize', 'shadow', 'center', 'length', 'alpha', 'scale',
    'textureHovered', 'tip', 'textAlign', 'lineHeight', 'bold'];
  let styleClip = null;
  function copyStyle() {
    const c = store.selected()[0];
    if (!c) { DC.toast('先选中一个组件', 'err'); return; }
    const p = {};
    STYLE_KEYS.forEach((k) => { if (c.p[k] !== undefined) p[k] = JSON.parse(JSON.stringify(c.p[k])); });
    styleClip = { type: c.type, name: c.name, p };
    DC.toast('已复制「' + c.name + '」的样式 · 选中目标后按 Ctrl+Shift+V', 'ok');
  }
  function pasteStyle() {
    const sel = store.selected();
    if (!styleClip) { DC.toast('还没有复制样式（先选中组件按 Ctrl+Shift+C）', 'err'); return; }
    if (!sel.length) { DC.toast('先选中要套用样式的组件', 'err'); return; }
    let n = 0;
    store.transaction(() => {
      sel.forEach((c) => {
        if (c.type !== styleClip.type) return;
        Object.keys(styleClip.p).forEach((k) => { c.p[k] = JSON.parse(JSON.stringify(styleClip.p[k])); });
        n++;
      });
    }, '粘贴样式');
    if (!n) { DC.toast('选中的组件类型和复制的样式不一致', 'err'); return; }
    DC.app.refreshAll();
    DC.toast('已把样式套用到 ' + n + ' 个组件', 'ok');
  }

  /* ---------------- 组件母版 / 实例 ---------------- */
  // identifier 是槽位的实例身份（SlotConfig 键名，须唯一），不属于母版共享样式
  const MASTER_KEYS = STYLE_KEYS.concat(['texture', 'texts', 'text']);
  const cloneVal = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
  function masterMap() {
    const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
    if (!p) return null;
    if (!p.masters || typeof p.masters !== 'object') p.masters = {};
    return p.masters;
  }
  function snapshotMaster(c) {
    const p = {};
    MASTER_KEYS.forEach((k) => { if (c.p[k] !== undefined) p[k] = cloneVal(c.p[k]); });
    return {
      type: c.type,
      p,
      actions: cloneVal(c.actions || {}),
      w: Math.max(1, R.evalNum(c.p.width, 0, 24)),
      h: Math.max(1, R.evalNum(c.p.height, 0, 24))
    };
  }
  async function saveAsMaster() {
    const c = store.selected()[0];
    if (!c) { DC.toast('先选中一个组件', 'err'); return; }
    const mm = masterMap();
    if (!mm) { DC.toast('先打开项目', 'err'); return; }
    const name = await DC.inputDialog({ title: '保存为组件母版', label: '母版名', value: c.name, hint: '母版保存颜色/字体/贴图/文字/动作等样式；插入的实例会跟随母版更新' });
    if (!name || !name.trim()) return;
    const id = store.uid('master');
    mm[id] = Object.assign({ id, name: name.trim(), createdAt: Date.now() }, snapshotMaster(c));
    if (DC.projects.saveNow) await DC.projects.saveNow();
    DC.toast('已保存母版「' + name.trim() + '」', 'ok');
  }
  function insertMasterById(id) {
    const mm = masterMap();
    const m = mm && mm[id];
    const d = store.doc();
    if (!m || !d) return;
    const patch = cloneVal(m.p);
    delete patch.identifier; // 兼容旧母版：identifier 不随母版插入，避免槽位编号重复
    patch.width = patch.width !== undefined ? patch.width : m.w;
    patch.height = patch.height !== undefined ? patch.height : m.h;
    patch.x = Math.round(d.canvas.w / 2 - m.w / 2);
    patch.y = Math.round(d.canvas.h / 2 - m.h / 2);
    // 与实例属性一起进同一条撤销记录，避免插入后改名/动作不在历史里
    const c = store.createComp(m.type, patch);
    c.masterId = id;
    c.name = store.uniqueName(m.name);
    if (m.actions && Object.keys(m.actions).length) c.actions = cloneVal(m.actions);
    store.addComps([c], '插入母版实例');
    DC.app.refreshAll();
    DC.autosave();
    DC.toast('已插入母版实例「' + m.name + '」', 'ok');
  }
  function propagateMaster(id) {
    const mm = masterMap();
    const m = mm && mm[id];
    const p = DC.projects && DC.projects.active ? DC.projects.active() : null;
    if (!m || !p || !p.docs) return 0;
    let n = 0;
    Object.keys(p.docs).forEach((k) => {
      (p.docs[k].comps || []).forEach((c) => {
        if (c.masterId !== id) return;
        MASTER_KEYS.forEach((pk) => { if (m.p[pk] !== undefined) c.p[pk] = cloneVal(m.p[pk]); });
        c.actions = cloneVal(m.actions || {});
        n++;
      });
    });
    if (n) { DC.app.refreshAll(); DC.autosave(); }
    return n;
  }
  function updateMasterFromSelection(id) {
    const c = store.selected()[0];
    const mm = masterMap();
    const m = mm && mm[id];
    if (!m) return;
    if (!c) { DC.toast('先选中一个实例组件', 'err'); return; }
    Object.assign(m, snapshotMaster(c));
    const n = propagateMaster(id);
    if (DC.projects.saveNow) DC.projects.saveNow();
    DC.toast('母版已更新，同步 ' + n + ' 个实例', 'ok');
  }
  function detachMaster() {
    const sel = store.selected().filter((c) => c.masterId);
    if (!sel.length) { DC.toast('选中的不是母版实例', 'err'); return; }
    store.transaction(() => { sel.forEach((c) => { delete c.masterId; }); }, '断开母版');
    DC.app.refreshAll();
    DC.autosave();
    DC.toast('已断开 ' + sel.length + ' 个实例', 'ok');
  }
  function openMasterLibrary() {
    const mm = masterMap();
    if (!mm) { DC.toast('先打开项目', 'err'); return; }
    const p = DC.projects.active();
    const countOf = (id) => {
      let n = 0;
      Object.keys(p.docs || {}).forEach((k) => (p.docs[k].comps || []).forEach((c) => { if (c.masterId === id) n++; }));
      return n;
    };
    DC.modal.open({
      title: '组件母版库',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('母版保存样式/贴图/文字/动作；插入的实例会跟随母版更新，位置和尺寸仍可单独改。'));
        const add = document.createElement('button');
        add.className = 'btn sm primary';
        add.textContent = '＋ 把当前选中存为母版';
        add.style.marginBottom = '8px';
        add.onclick = () => { DC.modal.close(); saveAsMaster(); };
        body.appendChild(add);
        const list = Object.keys(mm);
        if (!list.length) { body.appendChild(DC.modal.hint('还没有母版。选中一个组件，点上面的按钮创建。')); return; }
        list.forEach((id) => {
          const m = mm[id];
          const row = document.createElement('div');
          row.className = 'proj-row';
          row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 8px;border-bottom:1px solid var(--line-soft)';
          const nm = document.createElement('div');
          nm.style.cssText = 'flex:1;min-width:0';
          nm.innerHTML = '<b style="font-size:11.5px">' + String(m.name).replace(/[&<>"]/g, '') + '</b>'
            + '<div style="font-size:9.5px;color:var(--muted)">' + m.type + ' · ' + countOf(id) + ' 个实例</div>';
          row.appendChild(nm);
          const mkBtn = (txt, cls, fn) => {
            const b = document.createElement('button');
            b.className = 'btn xs ' + (cls || '');
            b.textContent = txt;
            b.onclick = fn;
            row.appendChild(b);
          };
          mkBtn('插入', 'primary', () => { DC.modal.close(); insertMasterById(id); });
          mkBtn('用选中更新', '', () => updateMasterFromSelection(id));
          mkBtn('删除', 'danger', async () => {
            if (!(await DC.confirm('删除母版「' + m.name + '」？实例会保留当前样式但不再跟随。', { danger: true, okText: '删除' }))) return;
            delete mm[id];
            if (DC.projects.saveNow) DC.projects.saveNow();
            DC.modal.close();
            openMasterLibrary();
          });
          body.appendChild(row);
        });
      }
    });
  }

  /* C12 预览模式点击组件：模拟一次动作反馈 */
  function previewActionHint(c) {
    const acts = Object.keys(c.actions || {}).filter((k) => String(c.actions[k] || '').trim());
    if (!acts.length) { DC.toast('预览 · 「' + c.name + '」没有配置动作', 'ok'); return; }
    const parts = acts.map((k) => {
      let v = String(c.actions[k]).trim();
      const m = v.match(/方法\s*\.\s*打开(GUI|HUD)\(\s*['"]([^'"]+)['"]/);
      if (m) v = '打开' + m[1] + ' → ' + m[2];
      return k + ': ' + v.slice(0, 48);
    });
    DC.toast('预览 · ' + c.name + '：' + parts.join(' ｜ '), 'ok');
  }

  DC.app = { refreshAll, refreshCanvas, updateStatus, syncDocSelect, updateDocbar, openThemeMenu, applyTheme, cycleTheme, markSearchHit, clearSearchHit, openSlotCfgEditor, renderSlotCfg, renderAssets, groupSelection, ungroupSelection, fitGroup, copyStyle, pasteStyle, saveAsMaster, insertMasterById, openMasterLibrary, updateMasterFromSelection, detachMaster, previewActionHint, atlasSlicerDialog, keymapInfo: () => ({ defs: KEYDEFS, map: keymapGet() }) };

  /* ---------------- 组件库 ---------------- */
  const BASIC_TYPES = ['texture', 'label', 'slot', 'textbox', 'entity', 'hit'];
  const ADV_TYPES = ['group', 'foreach', 'import', 'embed'];

  function paletteItem(k) {
    const t = schema.TYPES[k];
    const it = document.createElement('div');
    it.className = 'comp-item';
    it.dataset.type = k;
    it.draggable = true;
    it.innerHTML = `<div class="ci-ico">${t.icon}</div><div class="ci-name">${t.name}</div><div class="ci-tag">${t.yml || 'editor'}</div>`;
    it.dataset.tip = `<b>${t.name}</b> · <code>${t.yml || '编辑器专用'}</code>\n${t.desc || ''}\n点击添加，或直接拖到画布上指定位置`;
    it.onclick = () => {
      const d = store.doc();
      const cx = Math.round(d.canvas.w / 2 - (t.def.width || 20) / 2);
      const cy = Math.round(d.canvas.h / 2 - (t.def.height || 20) / 2);
      store.addComp(k, { x: cx, y: cy });
      DC.app.refreshAll();
    };
    it.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/dc-type', k);
      e.dataTransfer.effectAllowed = 'copy';
    });
    return it;
  }

  function renderPalette() {
    const grid = $('comp-grid');
    grid.innerHTML = '';
    BASIC_TYPES.forEach((k) => grid.appendChild(paletteItem(k)));

    const more = document.createElement('div');
    more.style.cssText = 'grid-column:1/-1;margin-top:6px';
    const head = document.createElement('div');
    head.style.cssText = 'font-size:10.5px;color:var(--muted);cursor:pointer;user-select:none;padding:2px 0;display:flex;align-items:center;gap:4px';
    head.innerHTML = '<span class="tw">▸</span> 更多组件（进阶）';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:none;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px';
    ADV_TYPES.forEach((k) => wrap.appendChild(paletteItem(k)));
    head.onclick = () => {
      const on = wrap.style.display === 'none';
      wrap.style.display = on ? 'grid' : 'none';
      head.querySelector('.tw').textContent = on ? '▾' : '▸';
    };
    more.appendChild(head);
    more.appendChild(wrap);
    grid.appendChild(more);

    // 我的预设
    const preHead = document.createElement('div');
    preHead.style.cssText = 'grid-column:1/-1;margin-top:9px;padding-top:7px;border-top:1px solid var(--line-soft);font-size:10.5px;color:var(--muted);display:flex;justify-content:space-between;align-items:center';
    preHead.innerHTML = '<span>我的预设</span><span style="font-size:9px;opacity:.75">右键组件可保存</span>';
    grid.appendChild(preHead);

    const pre = DC.presets.all();
    if (!pre.length) {
      const e = document.createElement('div');
      e.className = 'hint';
      e.style.gridColumn = '1/-1';
      e.style.lineHeight = '1.7';
      e.textContent = '还没有预设。调好一个按钮/格子后，在画布上右键 →「保存为预设」。';
      grid.appendChild(e);
    } else {
      pre.forEach((item) => {
        const it = document.createElement('div');
        it.className = 'comp-item';
        it.draggable = true;
        it.dataset.preset = item.id;
        it.innerHTML = `<div class="ci-ico" style="color:var(--accent)">★</div><div class="ci-name">${String(item.name || '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]))}</div><div class="ci-tag">${String(item.type || '').replace(/[&<>"]/g, '')}</div>`;
        it.onclick = () => {
          const d = store.doc();
          DC.presets.instantiate(item, d.canvas.w / 2 - 20, d.canvas.h / 2 - 20);
        };
        it.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/dc-preset', item.id);
          e.dataTransfer.effectAllowed = 'copy';
        });
        it.oncontextmenu = (e) => {
          e.preventDefault();
          DC.ctxmenu.show(e.clientX, e.clientY, [
            { label: '删除预设「' + item.name + '」', danger: true, act: () => { DC.presets.remove(item.id); renderPalette(); } }
          ]);
        };
        grid.appendChild(it);
      });
    }
  }

  /* ---------------- 素材库 ---------------- */
  /* 统计每个素材被多少个组件的贴图 / 字体字段引用 */
  function assetUsage() {
    const map = Object.create(null);
    store.docList().forEach((d) => {
      (d.comps || []).forEach((c) => {
        ['texture', 'textureHovered', 'font'].forEach((k) => {
          const v = c.p[k];
          if (typeof v === 'string' && v) map[v] = (map[v] || 0) + 1;
        });
      });
    });
    return map;
  }

  let assetQuery = '';
  let assetGroup = '';
  const picked = new Set();

  function groupOf(path) {
    const i = String(path || '').lastIndexOf('/');
    return i > 0 ? path.slice(0, i) : '（根目录）';
  }

  function plusPickToggle(path) {
    if (picked.size === 1 && picked.has(path)) picked.clear();
    else { picked.clear(); picked.add(path); }
  }

  function paintPicked() {
    const bar = $('asset-picked');
    const n = $('asset-picked-n');
    if (!bar || !n) return;
    bar.hidden = picked.size === 0;
    n.textContent = '已选 ' + picked.size + ' 个';
  }

  /* N1 图集切片：把一张拼好的大图按行列等分切开，每片入库成独立素材 */
  async function atlasSlicerDialog(a) {
    if (a.font) { DC.toast('字体没法切片', 'err'); return; }
    const url = DC.assets.url(a.path);
    if (!url) { DC.toast('素材读不出来', 'err'); return; }
    const img = new Image();
    try {
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('图片解码失败')); img.src = url; });
    } catch (err) {
      const msg = '图集图片解码失败：' + errText(err);
      diag('assets', msg, err);
      DC.toast(msg, 'err');
      return;
    }
    const W = img.naturalWidth, H = img.naturalHeight;
    const base = String(a.path).replace(/\.[a-z0-9]+$/i, '');
    let cols = Math.max(1, Math.min(32, Math.round(W / 16)));
    let rows = 1;

    DC.modal.open({
      title: '图集切片 · ' + a.path + '（' + W + '×' + H + '）',
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('按行列等分切割，每片自动存进素材库（命名 ' + base + '_r行c列）。贴纸图集建议一行一片；图标图集按原行列填。'));

        const mk = (tag, cls, txt) => {
          const e2 = document.createElement(tag);
          if (cls) e2.className = cls;
          if (txt !== undefined) e2.textContent = txt;
          return e2;
        };
        const numIn = (label, val, min, max, onch) => {
          const f = mk('label', 'chk');
          f.appendChild(document.createTextNode(label + ' '));
          const i = mk('input'); i.type = 'number'; i.min = min; i.max = max; i.value = val;
          i.style.cssText = 'width:64px;background:var(--panel-2);border:1px solid var(--line);border-radius:4px;color:var(--text);padding:2px 5px';
          i.oninput = () => onch(Math.max(min, Math.min(max, parseInt(i.value, 10) || min)));
          f.appendChild(i);
          return f;
        };

        const bar = mk('div', 'proj-row');
        const cv = mk('canvas');
        cv.width = Math.min(900, W); cv.height = Math.round(cv.width * H / W);
        const ctx = cv.getContext('2d');
        const paint = () => {
          ctx.clearRect(0, 0, cv.width, cv.height);
          ctx.drawImage(img, 0, 0, cv.width, cv.height);
          ctx.strokeStyle = 'rgba(255,143,107,.9)';
          ctx.lineWidth = 1;
          for (let i = 1; i < cols; i++) {
            const x = Math.round(cv.width * i / cols) + 0.5;
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, cv.height); ctx.stroke();
          }
          for (let j = 1; j < rows; j++) {
            const y = Math.round(cv.height * j / rows) + 0.5;
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cv.width, y); ctx.stroke();
          }
        };
        bar.appendChild(numIn('列数', cols, 1, 64, (v) => { cols = v; paint(); }));
        bar.appendChild(numIn('行数', rows, 1, 64, (v) => { rows = v; paint(); }));
        const info = mk('span', 'hint', '');
        const paintInfo = () => {
          info.textContent = '每片约 ' + Math.floor(W / cols) + '×' + Math.floor(H / rows)
            + ' px，共 ' + (cols * rows) + ' 片';
        };
        paintInfo();
        bar.appendChild(info);
        body.appendChild(bar);
        body.appendChild(cv);
        paint();

        body.appendChild(mk('div', 'code-note', '切片只新增素材，不影响原图；重复切片会覆盖同名列。'));
      },
      footer: (foot) => {
        const go = document.createElement('button');
        go.className = 'btn sm primary';
        go.textContent = '切片入库（' + (cols * rows) + ' 片）';
        go.onclick = async () => {
          go.disabled = true;
          let n = 0;
          const fail = [];
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const sx = Math.floor(W * c / cols), sy = Math.floor(H * r / rows);
              const sw = Math.floor(W * (c + 1) / cols) - sx;
              const sh = Math.floor(H * (r + 1) / rows) - sy;
              if (sw <= 0 || sh <= 0) continue;
              const cc = document.createElement('canvas');
              cc.width = sw; cc.height = sh;
              cc.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
              const path = base + '_r' + (r + 1) + 'c' + (c + 1) + '.png';
              try {
                await DC.assets.put({ path, name: path.split('/').pop(), dataUrl: cc.toDataURL('image/png'), w: sw, h: sh });
                n++;
              } catch (err) {
                fail.push(path);
                diag('assets', '图集切片写入失败：' + path, err);
              }
            }
          }
          DC.modal.close();
          renderAssets();
          R.draw();
          if (fail.length) DC.toast('切片完成 ' + n + ' 片，' + fail.length + ' 片失败：' + fail[0], 'err');
          else DC.toast('已切出 ' + n + ' 片素材（' + base + '_r1c1 起命名）', 'ok');
        };
        foot.appendChild(go);
        foot.appendChild((() => { const b = document.createElement('button'); b.className = 'btn sm ghost'; b.textContent = '取消'; b.onclick = () => DC.modal.close(); return b; })());
      }
    });
  }

  /* O5 一键备份：全部项目各导出一份 .dcproj 到选定文件夹 */
  async function backupAllProjects() {
    const api = window.electronAPI;
    if (!api || !api.backupAll) { DC.toast('桌面版才有文件夹选择对话框', 'err'); return; }
    await DC.projects.saveNow();
    const metas = DC.projects.list();
    if (!metas.length) { DC.toast('还没有项目可备份', 'err'); return; }
    DC.toast('正在打包 ' + metas.length + ' 个项目…', 'ok');
    const files = [];
    const stamp = new Date().toISOString().slice(0, 10);
    try {
      for (const meta of metas) {
        const p = await DC.projects.get(meta.id);
        if (!p) continue;
        const entries = await DC.io.buildProjectFiles(p);
        const blob = DC.io.makeZip(entries);
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) {
          bin += String.fromCharCode.apply(null, buf.subarray(i, Math.min(buf.length, i + 0x8000)));
        }
        const safe = (p.name || meta.name || '项目').replace(/[\\/:*?"<>|]/g, '_');
        files.push({ name: safe + '_' + stamp + '.dcproj', base64: btoa(bin) });
      }
    } catch (err) {
      diag('projects', '备份全部项目失败', err);
      DC.toast('备份失败：' + err.message, 'err');
      return;
    }
    let r;
    try { r = await api.backupAll({ files }); }
    catch (err) {
      diag('projects', '备份全部项目写入失败：' + errText(err), err);
      DC.toast('备份失败：' + errText(err), 'err');
      return;
    }
    if (!r || !r.ok) {
      if (r && r.canceled) return;
      diag('projects', '备份全部项目写入失败：' + ((r && r.error) || '未知错误'));
      DC.toast('备份失败：' + ((r && r.error) || '未知错误'), 'err');
      return;
    }
    if (r.fails && r.fails.length) {
      diag('projects', '部分项目备份失败：' + r.fails.map((x) => (x && (x.name || x.error)) || String(x)).join('；'));
      DC.toast('已备份 ' + r.n + ' 个项目到 ' + r.dir + '（' + r.fails.length + ' 个失败）', 'err');
    } else DC.toast('已备份 ' + r.n + ' 个项目到 ' + r.dir, 'ok');
  }

  function renderAssets() {
    const grid = $('asset-grid');
    if (!grid) return;
    grid.innerHTML = '';
    const q = (assetQuery || '').toLowerCase();
    const usage = assetUsage();
    const all = DC.assets.list();

    // 目录分组下拉
    const selG = $('asset-group');
    if (selG) {
      const gs = {};
      all.forEach((a) => { const g = groupOf(a.path); gs[g] = (gs[g] || 0) + 1; });
      const keys = Object.keys(gs).sort();
      const want = '<option value="">全部（' + all.length + '）</option>'
        + keys.map((g) => '<option value="' + escHtml(g) + '">' + escHtml(g) + '（' + gs[g] + '）</option>').join('');
      if (selG.dataset.sig !== want) {
        selG.dataset.sig = want;
        selG.innerHTML = want;
      }
      selG.value = assetGroup;
      if (selG.value !== assetGroup) assetGroup = '';
    }

    let list = all;
    if (assetGroup) list = list.filter((a) => groupOf(a.path) === assetGroup);
    if (q) list = list.filter((a) => a.path.toLowerCase().indexOf(q) >= 0);
    paintPicked();

    if (!list.length) {
      const e = document.createElement('div');
      e.className = 'asset-empty';
      e.textContent = q
        ? '没有匹配「' + assetQuery + '」的素材'
        : '还没有素材。点「导入素材」或把 PNG / TTF 拖进来。';
      grid.appendChild(e);
      return;
    }

    list.forEach((a) => {
      const used = usage[a.path] || 0;
      const it = document.createElement('div');
      it.className = 'asset-item' + (used ? '' : ' unused');
      it.draggable = true;
      it.dataset.tip = '<b>' + a.path + '</b><br>'
        + (a.font ? '字体文件' : a.w + ' × ' + a.h)
        + '<br>' + (used ? '被 ' + used + ' 个组件使用' : '未被使用')
        + '<br><em>拖到画布 / 双击放到中央；右键更多操作</em>';

      let thumb;
      if (a.font) {
        thumb = document.createElement('div');
        thumb.className = 'asset-font';
        thumb.textContent = 'Aa';
        try {
          const fam = DC.render.fontFamily(a.path);
          if (fam) thumb.style.fontFamily = '"' + fam + '", sans-serif';
        } catch (e) { diag('assets', '素材字体预览设置失败：' + a.path, e); }
      } else {
        thumb = document.createElement('img');
        thumb.loading = 'lazy';
        thumb.decoding = 'async';
        thumb.src = a.dataUrl;
      }

      const nm = document.createElement('div');
      nm.className = 'an';
      nm.textContent = a.name || a.path;

      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '✕';
      del.dataset.tip = used ? '有 ' + used + ' 个组件在用它' : '删除这个素材';
      del.onclick = async (e) => {
        e.stopPropagation();
        const label = a.name || a.path;
        const msg = used
          ? '素材「' + label + '」正被 ' + used + ' 个组件使用，删除后这些组件会缺图。确定删除？'
          : '删除素材「' + label + '」？删除后无法撤销。';
        const yes = await DC.confirm(msg, { danger: true, okText: '删除' });
        if (!yes) return;
        await DC.assets.remove(a.path);
        renderAssets();
        R.draw();
      };

      it.appendChild(thumb);
      it.appendChild(nm);
      it.appendChild(del);

      if (used) {
        const b = document.createElement('span');
        b.className = 'badge-use';
        b.textContent = used;
        it.appendChild(b);
      }

      if (picked.has(a.path)) it.classList.add('picked');
      it.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey) {
          if (picked.has(a.path)) picked.delete(a.path); else picked.add(a.path);
        } else if (e.shiftKey) {
          picked.add(a.path);
        } else {
          plusPickToggle(a.path);
        }
        it.classList.toggle('picked', picked.has(a.path));
        paintPicked();
      });

      it.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/dc-asset', a.path);
        e.dataTransfer.effectAllowed = 'copy';
      });

      it.ondblclick = () => {
        if (a.font) { DC.toast('字体不能直接放到画布，请在文字组件的「字体」里填 ' + a.path, 'ok'); return; }
        const d = store.doc();
        store.addComp('texture', {
          x: Math.round(d.canvas.w / 2 - a.w / 2), y: Math.round(d.canvas.h / 2 - a.h / 2),
          width: a.w, height: a.h, texture: a.path
        });
        DC.app.refreshAll();
      };

      it.oncontextmenu = (e) => {
        e.preventDefault();
        const items = [];
        items.push({
          label: '选中使用它的 ' + (used || 0) + ' 个组件',
          disabled: !used,
          act: () => {
            const ids = [];
            store.docList().forEach((d) => {
              (d.comps || []).forEach((c) => {
                if (['texture', 'textureHovered', 'font'].some((k) => c.p[k] === a.path)) ids.push({ d, id: c.id });
              });
            });
            if (!ids.length) return;
            S.active = ids[0].d.id;
            S.sel = ids.filter((x) => x.d.id === S.active).map((x) => x.id);
            DC.app.refreshAll();
            DC.app.syncDocSelect();
            DC.toast('已选中 ' + S.sel.length + ' 个组件', 'ok');
          }
        });
        if (!a.font) {
          items.push({
            label: '替换为另一张图…',
            disabled: !used,
            act: () => {
              const others = DC.assets.list().filter((x) => x.path !== a.path && !x.font);
              if (!others.length) { DC.toast('没有别的图片可替换', 'err'); return; }
              DC.modal.open({
                title: '把「' + a.path + '」换成…',
                body: (body) => {
                  body.appendChild(DC.modal.hint('替换后所有引用它的组件会一起改成新图，位置尺寸不变。'));
                  const g = document.createElement('div');
                  g.className = 'asset-grid';
                  others.forEach((o) => {
                    const item = document.createElement('div');
                    item.className = 'asset-item';
                    const im = document.createElement('img');
                    im.src = o.dataUrl;
                    const nn = document.createElement('div');
                    nn.className = 'an';
                    nn.textContent = o.name || o.path;
                    item.appendChild(im); item.appendChild(nn);
                    item.onclick = () => {
                      let n = 0;
                      store.transaction(() => {
                        store.docList().forEach((dd) => {
                          (dd.comps || []).forEach((c) => {
                            ['texture', 'textureHovered'].forEach((k) => {
                              if (c.p[k] === a.path) { c.p[k] = o.path; n++; }
                            });
                          });
                        });
                      }, '替换贴图');
                      DC.modal.close();
                      renderAssets();
                      DC.app.refreshAll();
                      DC.toast('已替换 ' + n + ' 处', 'ok');
                    };
                    g.appendChild(item);
                  });
                  body.appendChild(g);
                }
              });
            }
          });
        }
        items.push({ sep: true });
        if (!a.font) {
          items.push({
            label: '图集切片…',
            hint: '按行列切开拼图，每片入库',
            act: () => atlasSlicerDialog(a)
          });
        }
        items.push({
          label: '复制路径',
          act: () => {
            try { navigator.clipboard.writeText(a.path); DC.toast('已复制 ' + a.path, 'ok'); }
            catch (err) { DC.toast('复制失败', 'err'); }
          }
        });
        items.push({
          label: '删除素材',
          danger: true,
          act: async () => {
            const ok = await DC.confirm(
              '删除素材「' + a.path + '」？' + (used ? '\n\n有 ' + used + ' 个组件正在用它，删除后会变成占位框。' : ''),
              { danger: true, okText: '删除' }
            );
            if (!ok) return;
            await DC.assets.remove(a.path);
            renderAssets();
            R.draw();
          }
        });
        DC.ctxmenu.show(e.clientX, e.clientY, items);
      };

      grid.appendChild(it);
    });
  }

  async function addImages(files) {
    let n = 0;
    const failed = [];
    for (const f of files) {
      try { await DC.assets.addFile(f); n++; }
      catch (e) { failed.push(f.name); diag('assets', '导入素材失败：' + f.name, e); }
    }
    renderAssets();
    if (n) DC.toast(`导入 ${n} 个素材`, 'ok');
    if (failed.length) DC.toast(failed.length + ' 个素材导入失败，详见诊断', 'warn');
  }

  /* ---------------- SlotConfig ---------------- */
  /* 每条额外槽位规则被哪些组件引用 */
  function slotUsageMap() {
    const map = Object.create(null);
    store.docList().forEach((dd) => {
      (dd.comps || []).forEach((c) => {
        if (c.type !== 'slot' || !c.p.identifier) return;
        const id = String(c.p.identifier);
        map[id] = (map[id] || 0) + 1;
      });
    });
    return map;
  }

  function renderSlotCfg() {
    const box = $('slotcfg-list');
    if (!box) return;
    const d = store.doc();
    if (!d) { box.innerHTML = ''; return; }
    if (!d.slotConfig) d.slotConfig = {};
    const usage = slotUsageMap();
    const keys = Object.keys(d.slotConfig);
    box.innerHTML = '';

    if (!keys.length) {
      const e = document.createElement('div');
      e.className = 'hint';
      e.innerHTML = '还没有登记任何额外槽位。<br><br>'
        + '<b style="color:var(--text)">什么时候需要？</b><br>'
        + '槽位名以 <code>container_</code> 开头（原版背包槽）<b>不需要</b>登记。'
        + '自己起的名字（如 <code>armor_head</code>、<code>shop_0</code>）必须在这里登记，否则游戏里放不进物品。';
      box.appendChild(e);
      const b = document.createElement('button');
      b.className = 'btn sm block';
      b.textContent = '+ 新增第一条';
      b.onclick = () => openSlotCfgEditor('');
      box.appendChild(b);
      return;
    }

    keys.forEach((k) => {
      const row = document.createElement('div');
      row.className = 'slotcfg-row2';
      const used = usage[k] || 0;
      const rule = d.slotConfig[k];
      const conds = (rule.limit || []).length;

      const nm = document.createElement('span');
      nm.className = 'sr-name';
      nm.textContent = k || '(空名字)';
      row.appendChild(nm);

      const meta = document.createElement('span');
      meta.className = 'sr-meta';
      meta.textContent = (used ? used + ' 个组件' : '未使用')
        + (conds ? ' · ' + conds + ' 条件' : '')
        + (rule.attribute ? ' · 装备' : '')
        + (rule.skin ? ' · 皮肤' : '');
      row.appendChild(meta);

      const edit = document.createElement('button');
      edit.className = 'sr-btn';
      edit.textContent = '编辑';
      edit.onclick = (e) => { e.stopPropagation(); openSlotCfgEditor(k); };
      row.appendChild(edit);

      const del = document.createElement('button');
      del.className = 'sr-btn danger';
      del.textContent = '✕';
      del.onclick = async (e) => {
        e.stopPropagation();
        const ok = await DC.confirm('删除槽位规则「' + k + '」？' + (used ? '\n有 ' + used + ' 个组件在用这个名字。' : ''), { danger: true, okText: '删除' });
        if (!ok) return;
        delete d.slotConfig[k];
        renderSlotCfg();
        DC.autosave();
        DC.toast('已删除 ' + k, 'ok');
      };
      row.appendChild(del);

      row.onclick = () => openSlotCfgEditor(k);
      row.dataset.tip = '<b>' + k + '</b><br>' + (used ? used + ' 个组件使用' : '没有组件使用')
        + (conds ? '<br>显示条件 ' + conds + ' 条' : '<br>无条件限制') + '<br><em>点击整行或「编辑」打开编辑器</em>';
      box.appendChild(row);
    });

    const tools = document.createElement('div');
    tools.className = 'slotcfg-tools';
    const clean = document.createElement('button');
    clean.className = 'btn xs ghost';
    clean.textContent = '清理 container_ 残留';
    clean.dataset.tip = '<b>container_</b> 开头的槽位是原版背包槽，不需要登记<br>早期版本会把它们写进来，点这个一次清掉';
    clean.onclick = async () => {
      const junk = keys.filter((k) => /^container_/i.test(k));
      if (!junk.length) { DC.toast('没有 container_ 残留，很干净', 'ok'); return; }
      const ok = await DC.confirm('删除 ' + junk.length + ' 条 container_ 开头的规则？\n它们本来就不需要登记，删掉不影响游戏。', { okText: '清理' });
      if (!ok) return;
      junk.forEach((k) => delete d.slotConfig[k]);
      renderSlotCfg();
      DC.autosave();
      DC.toast('已清理 ' + junk.length + ' 条', 'ok');
    };
    tools.appendChild(clean);
    box.appendChild(tools);
  }

  /* 弹窗编辑器：空间足够，边填边存 */
  /* ---- 额外槽位 limit 条件：官方 samples/SlotConfig.yml 的 5 种 Script 前缀 + 裸文本 ---- */
  const SLOT_LIMIT_TYPES = [
    { v: 'lorecontains', n: 'lore包含', lore: true, hint: '物品某行 lore 包含该文本即可放入' },
    { v: 'lore', n: 'lore整行', lore: true, hint: '物品需有一整行 lore 恰好等于该文本' },
    { v: 'permission', n: '玩家权限', lore: false, hint: '玩家需拥有该权限节点才可放入' },
    { v: 'skin', n: '时装类型', lore: false, hint: '物品时装类型须等于该值（*=任意；需龙之时装付费版）' },
    { v: 'emptyslot', n: '互斥空槽', lore: false, hint: '仅当指定槽位为空时才可放入（填槽位名）' },
    { v: '', n: '裸文本', lore: true, hint: '不带前缀，按默认 lore 匹配' }
  ];
  const SLOT_PRESETS = [
    { n: 'lore包含（带颜色）', rows: [{ type: 'lorecontains', val: '§d神秘' }] },
    { n: 'lore整行精确', rows: [{ type: 'lore', val: '吊坠' }] },
    { n: '权限限制', rows: [{ type: 'permission', val: 'essentials.use' }] },
    { n: '时装槽（任意时装）', rows: [{ type: 'skin', val: '*' }], skin: true },
    { n: '互斥槽', rows: [{ type: 'emptyslot', val: '额外槽位1' }] }
  ];
  const MC_CODES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f', 'k', 'l', 'm', 'n', 'o', 'r'];
  function parseLimit(s) {
    const i = String(s).indexOf('|');
    if (i > 0) {
      const t = String(s).slice(0, i);
      if (SLOT_LIMIT_TYPES.some((x) => x.v === t)) return { type: t, val: String(s).slice(i + 1) };
    }
    return { type: '', val: String(s) };
  }
  function buildLimit(type, val) { return type ? type + '|' + val : val; }
  /* 纯函数：按官方 Script 语义客户端预演 lore 类条件（&→§、lorecontains 去空格）；其余服务端判定 */
  function evalLimitRule(row, loreLines) {
    const val = String(row.val).replace(/&/g, '§');
    if (row.type === 'permission' || row.type === 'skin' || row.type === 'emptyslot') return { status: 'server' };
    const lines = loreLines.map((l) => String(l));
    if (row.type === 'lore') return { status: lines.some((l) => l === val) ? 'pass' : 'fail' };
    const stripped = lines.map((l) => l.replace(/ /g, ''));
    return { status: stripped.some((l) => l.includes(val)) ? 'pass' : 'fail' };
  }

  function openSlotCfgEditor(key) {
    const d = store.doc();
    if (!d.slotConfig) d.slotConfig = {};
    const isNew = !key || !d.slotConfig[key];
    const rule = d.slotConfig[key] || { limit: [], attribute: false, skin: false };
    const usage = slotUsageMap();

    DC.modal.open({
      title: isNew ? '新增额外槽位' : '编辑额外槽位 · ' + key,
      wide: true,
      body: (body) => {
        body.appendChild(DC.modal.hint('额外槽位 = 自己起名字的槽位。登记后服务端才知道这个槽位能放什么。'));
        const projBar = document.createElement('div');
        projBar.style.cssText = 'display:flex;align-items:center;gap:8px;margin:4px 0 8px';
        const projNote = document.createElement('span');
        projNote.style.cssText = 'font-size:10.5px;color:var(--text-dim);flex:1';
        projNote.textContent = '保存后会同步到项目共享栏位注册表；也可以去「额外栏位」工作区统一管理。';
        const projBtn = document.createElement('button');
        projBtn.className = 'btn xs';
        projBtn.textContent = '打开项目栏位';
        projBtn.onclick = () => { DC.modal.close(); if (DC.slots) DC.slots.openWorkspace(); };
        projBar.appendChild(projNote); projBar.appendChild(projBtn);
        body.appendChild(projBar);

        const rowName = document.createElement('div');
        rowName.className = 'kv';
        rowName.innerHTML = '<label>槽位名</label>';
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.value = isNew ? suggestName() : key;
        inp.placeholder = '如 armor_head / shop_0';
        inp.dataset.tip = '规则建议用英文+下划线<br>不要和别的槽位重名<br><code>container_</code> 开头的名字不需要登记';
        rowName.appendChild(inp);
        body.appendChild(rowName);

        body.appendChild(DC.modal.hint('显示条件：物品需满足这些限制才放得进来，留空 = 什么都放。lore 类可用 § 颜色码（& 会自动转 §）。'));
        let limitRows = (rule.limit || []).map(parseLimit);
        let mode = 'struct';
        let lastLore = null;

        const seg = document.createElement('div'); seg.className = 'basis-seg';
        const bStruct = document.createElement('button'); bStruct.className = 'btn xs basis-btn active'; bStruct.textContent = '结构化';
        const bDiy = document.createElement('button'); bDiy.className = 'btn xs basis-btn'; bDiy.textContent = '源码 DIY';
        seg.appendChild(bStruct); seg.appendChild(bDiy);
        body.appendChild(seg);

        const structPanel = document.createElement('div');
        const rowsBox = document.createElement('div');
        structPanel.appendChild(rowsBox);
        const addBar = document.createElement('div'); addBar.style.cssText = 'display:flex;gap:6px;margin:4px 0;align-items:center';
        const addBtn = document.createElement('button'); addBtn.className = 'btn xs'; addBtn.textContent = '＋ 添加条件';
        addBtn.onclick = () => { limitRows.push({ type: 'lorecontains', val: '' }); paintRows(); };
        addBar.appendChild(addBtn);
        const presetSel = document.createElement('select'); presetSel.className = 'func-tpl'; presetSel.style.flex = '1';
        presetSel.appendChild(new Option('插入预设…', ''));
        SLOT_PRESETS.forEach((p, i) => presetSel.appendChild(new Option(p.n, String(i))));
        presetSel.onchange = () => {
          const p = SLOT_PRESETS[+presetSel.value];
          if (p) { p.rows.forEach((r) => limitRows.push({ type: r.type, val: r.val })); if (p.skin) { const scb = sw.querySelector('input[data-flag="skin"]'); if (scb) scb.checked = true; } paintRows(); }
          presetSel.value = '';
        };
        addBar.appendChild(presetSel);
        structPanel.appendChild(addBar);
        const pal = document.createElement('div'); pal.className = 'mc-pal';
        const palLab = document.createElement('span'); palLab.className = 'mc-pal-lab'; palLab.textContent = '§颜色:';
        pal.appendChild(palLab);
        MC_CODES.forEach((cd) => { const b = document.createElement('button'); b.className = 'mc-code'; b.textContent = '§' + cd; b.title = '插入 §' + cd; b.onclick = () => insertCode('§' + cd); pal.appendChild(b); });
        structPanel.appendChild(pal);
        body.appendChild(structPanel);

        const ta = document.createElement('textarea');
        ta.className = 'code';
        ta.style.height = '92px';
        ta.value = (rule.limit || []).join('\n');
        ta.placeholder = '一行一条，如：\nlorecontains|§d神秘项链\npermission|essentials.use';
        ta.hidden = true;
        body.appendChild(ta);

        const pvWrap = document.createElement('div');
        pvWrap.appendChild(DC.modal.hint('匹配预演：填一段测试 lore（一行一条），看每条 lore 条件是否放行；权限/时装/互斥为服务端判定。'));
        const loreTa = document.createElement('textarea'); loreTa.className = 'code'; loreTa.style.height = '48px'; loreTa.placeholder = '测试物品 lore，一行一条';
        pvWrap.appendChild(loreTa);
        const pvOut = document.createElement('div'); pvOut.className = 'slot-preview';
        pvWrap.appendChild(pvOut);
        body.appendChild(pvWrap);
        loreTa.addEventListener('input', paintPreview);

        function insertCode(code) {
          const el = mode === 'diy' ? ta : (lastLore && rowsBox.contains(lastLore) ? lastLore : rowsBox.querySelector('input'));
          if (!el) return;
          const pos = el.selectionStart || 0;
          el.value = el.value.slice(0, pos) + code + el.value.slice(pos);
          el.selectionStart = el.selectionEnd = pos + code.length;
          el.dispatchEvent(new Event('input'));
          try { el.focus(); } catch (e) { /* ignore */ }
        }
        function paintRows() {
          rowsBox.innerHTML = '';
          limitRows.forEach((r, idx) => {
            const row = document.createElement('div'); row.className = 'slot-cond';
            const sel = document.createElement('select');
            SLOT_LIMIT_TYPES.forEach((t) => sel.appendChild(new Option(t.n, t.v)));
            sel.value = r.type;
            sel.onchange = () => { r.type = sel.value; paintPreview(); };
            const inp = document.createElement('input'); inp.type = 'text'; inp.value = r.val; inp.placeholder = '条件值';
            const meta = SLOT_LIMIT_TYPES.find((t) => t.v === r.type);
            inp.title = meta ? meta.hint : '';
            if (meta && meta.lore) inp.addEventListener('focus', () => { lastLore = inp; });
            inp.oninput = () => { r.val = inp.value; paintPreview(); };
            const del = document.createElement('button'); del.className = 'btn xs ghost'; del.textContent = '✕';
            del.onclick = () => { limitRows.splice(idx, 1); paintRows(); };
            row.appendChild(sel); row.appendChild(inp); row.appendChild(del);
            rowsBox.appendChild(row);
          });
          paintPreview();
        }
        function currentLimit() {
          if (mode === 'diy') return ta.value.split('\n').map((x) => x.trim()).filter(Boolean);
          return limitRows.filter((r) => String(r.val).trim() !== '').map((r) => buildLimit(r.type, String(r.val).trim()));
        }
        function paintPreview() {
          const lines = loreTa.value.split('\n').filter((x) => x.trim() !== '');
          const rows = mode === 'diy' ? ta.value.split('\n').map((x) => x.trim()).filter(Boolean).map(parseLimit) : limitRows;
          pvOut.innerHTML = '';
          if (!rows.length) { pvOut.textContent = '（无条件 = 什么都放）'; return; }
          rows.forEach((r) => {
            const res = evalLimitRule(r, lines);
            const div = document.createElement('div');
            div.className = 'slot-pv ' + res.status;
            div.textContent = (res.status === 'pass' ? '✓ 放行  ' : res.status === 'fail' ? '✗ 拦截  ' : '◐ 服务端判定  ') + buildLimit(r.type, r.val);
            pvOut.appendChild(div);
          });
        }
        function setMode(m) {
          mode = m;
          const st = m === 'struct';
          structPanel.hidden = !st; ta.hidden = st;
          bStruct.classList.toggle('active', st); bDiy.classList.toggle('active', !st);
          if (st) { limitRows = ta.value.split('\n').map((x) => x.trim()).filter(Boolean).map(parseLimit); paintRows(); }
          else { ta.value = limitRows.filter((r) => String(r.val).trim() !== '').map((r) => buildLimit(r.type, String(r.val).trim())).join('\n'); }
          paintPreview();
        }
        bStruct.onclick = () => setMode('struct');
        bDiy.onclick = () => setMode('diy');
        paintRows();

        const sw = document.createElement('div');
        sw.style.cssText = 'display:flex;gap:18px;margin-top:8px;flex-wrap:wrap';
        [['attribute', '装备栏位（只收装备）'], ['skin', '跟随物品皮肤']].forEach(([k, label]) => {
          const item = document.createElement('label');
          item.className = 'chk';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = rule[k] === true || rule[k] === 'true';
          cb.dataset.flag = k;
          item.appendChild(cb);
          item.appendChild(document.createTextNode(label));
          sw.appendChild(item);
        });
        body.appendChild(sw);

        const used = usage[key] || 0;
        if (!isNew && used) {
          const u = document.createElement('div');
          u.className = 'code-note';
          u.style.marginTop = '8px';
          u.innerHTML = '当前有 <b>' + used + '</b> 个组件用这个名字：'
            + store.docList().flatMap((dd) => (dd.comps || []).filter((c) => String(c.p.identifier) === String(key)).map((c) => c.name)).slice(0, 5).join('、')
            + (used > 5 ? ' 等' : '');
          body.appendChild(u);
        }

        body.appendChild(DC.modal.hint('写完点「保存」立即生效，会写进导出的 SlotConfig.yml。'));

        function suggestName() {
          const sel = store.selected();
          if (sel.length === 1 && sel[0].type === 'slot' && sel[0].p.identifier) return String(sel[0].p.identifier);
          let n = 'custom_slot', i = 2;
          while (d.slotConfig[n]) n = 'custom_slot' + i++;
          return n;
        }

        DC.modal.open.__applySlot = () => {
          const name = inp.value.trim();
          if (!name) { DC.toast('槽位名不能为空', 'err'); return false; }
          if (/[\/:*?"<>|\s]/.test(name)) { DC.toast('槽位名不能有空格和 \\/:*?"<>| 这些字符', 'err'); return false; }
          if (name !== key && d.slotConfig[name]) { DC.toast('已经有叫「' + name + '」的规则了', 'err'); return false; }

          store.transaction(() => {
            if (!isNew && name !== key) delete d.slotConfig[key];
            const flags = {};
            sw.querySelectorAll('input[data-flag]').forEach((cb) => { flags[cb.dataset.flag] = cb.checked; });
            d.slotConfig[name] = {
              limit: currentLimit(),
              attribute: flags.attribute,
              skin: flags.skin
            };
            // 改名时同步所有引用旧名字的组件，避免引用断掉
            if (!isNew && name !== key) {
              store.docList().forEach((dd) => {
                (dd.comps || []).forEach((cmp) => {
                  if (cmp.type === 'slot' && String(cmp.p.identifier) === String(key)) cmp.p.identifier = name;
                });
              });
            }
          }, (isNew ? '新增' : '修改') + '槽位规则 ' + name);

          // 同步到项目共享栏位注册表，避免单界面规则和「额外栏位」两套数据分叉
          if (DC.slots && DC.slots.syncRule && d.slotConfig[name]) {
            try { DC.slots.syncRule(name, d.slotConfig[name]); }
            catch (e) {
              const msg = '槽位规则未同步到项目注册表：' + errText(e);
              diag('projects', msg, e);
              DC.toast(msg, 'warn');
            }
          }
          renderSlotCfg();
          DC.autosave();
          DC.app.refreshAll();
          DC.toast('已保存 ' + name, 'ok');
          return true;
        };
      },
      footer: (foot) => {
        const c = document.createElement('button');
        c.className = 'btn';
        c.textContent = '取消';
        c.onclick = () => DC.modal.close();
        const del = document.createElement('button');
        del.className = 'btn danger';
        del.textContent = '删除规则';
        del.style.marginRight = 'auto';
        del.onclick = async () => {
          if (isNew) { DC.modal.close(); return; }
          const ok = await DC.confirm('删除槽位规则「' + key + '」？', { danger: true, okText: '删除' });
          if (!ok) return;
          delete d.slotConfig[key];
          renderSlotCfg();
          DC.autosave();
          DC.modal.close();
          DC.toast('已删除 ' + key, 'ok');
        };
        const save = document.createElement('button');
        save.className = 'btn primary';
        save.textContent = '保存';
        save.onclick = () => { const f = DC.modal.open.__applySlot; if (f && f() !== false) DC.modal.close(); };
        foot.appendChild(del);
        foot.appendChild(c);
        foot.appendChild(save);
      }
    });
  }

  /* ---------------- 分组（Figma 式进入/退出） ---------------- */
  function groupChain(c) {
    const out = [];
    let cur = c;
    let guard = 0;
    while (cur && cur.parent && guard++ < 80) {
      const p = store.byId(cur.parent);
      if (!p) break;
      if (p.type === 'group' || p.type === 'foreach') out.unshift(p);
      cur = p;
    }
    return out;
  }
  function groupPath() {
    if (!Array.isArray(S.groupPath)) S.groupPath = [];
    return S.groupPath;
  }
  function groupIsDescendant(c, groupId) {
    let cur = c, guard = 0;
    while (cur && cur.parent && guard++ < 80) {
      if (cur.parent === groupId) return true;
      cur = store.byId(cur.parent);
      if (!cur) return false;
    }
    return false;
  }
  function groupChildUnder(e, groupId) {
    try {
      const els = document.elementsFromPoint(e.clientX, e.clientY);
      for (const el of els) {
        const comp = el.closest && el.closest('.comp');
        if (!comp) continue;
        const c = store.byId(comp.dataset.id);
        if (c && c.id !== groupId && groupIsDescendant(c, groupId)) return c;
      }
    } catch (err) { /* ignore */ }
    return null;
  }
  /* 返回 { target, stop }；stop=true 表示双击进入组，不要继续拖拽 */
  function groupPick(raw, e, dbl) {
    const path = groupPath();
    const active = path[path.length - 1] || null;
    const chain = groupChain(raw);
    if (!active) {
      if (!chain.length) return { target: raw, stop: false };
      const outer = chain[0];
      if (dbl) {
        path.push(outer.id);
        const child = groupChildUnder(e, outer.id);
        return { target: child || outer, stop: true };
      }
      return { target: outer, stop: false };
    }
    if (chain.some((g) => g.id === active)) {
      if (dbl && (raw.type === 'group' || raw.type === 'foreach') && raw.id !== active) {
        path.push(raw.id);
        const child = groupChildUnder(e, raw.id);
        return { target: child || raw, stop: true };
      }
      return { target: raw, stop: false };
    }
    // 点到当前组外面：退出编辑，选中它的外层组/组件
    S.groupPath = [];
    return { target: chain.length ? chain[0] : raw, stop: false };
  }
  function enterGroup(id) {
    const g = store.byId(id);
    if (!g || (g.type !== 'group' && g.type !== 'foreach')) return;
    const path = groupPath();
    if (path.includes(id)) return;
    path.push(id);
    S.sel = [id];
    DC.app.refreshAll();
    DC.toast('进入分组：' + g.name + '（Esc 退出）', 'ok');
  }
  function exitGroup() {
    const path = groupPath();
    if (!path.length) return false;
    const id = path.pop();
    if (store.byId(id)) S.sel = [id];
    DC.app.refreshAll();
    return true;
  }
  function exitAllGroups() {
    if (!groupPath().length) return false;
    S.groupPath = [];
    DC.app.refreshAll();
    return true;
  }
  function refreshGroupCrumb() {
    const old = document.getElementById('group-crumb');
    if (old) old.remove();
    const path = groupPath().filter((id) => store.byId(id));
    if (!path.length) return;
    const wrap = document.getElementById('canvas-scroll');
    if (!wrap) return;
    const bar = document.createElement('div');
    bar.id = 'group-crumb';
    bar.className = 'group-crumb';
    const root = document.createElement('button');
    root.className = 'gc-chip';
    root.textContent = '顶层';
    root.onclick = () => { S.groupPath = []; DC.app.refreshAll(); };
    bar.appendChild(root);
    path.forEach((id, i) => {
      const g = store.byId(id);
      if (!g) return;
      const sep = document.createElement('span');
      sep.className = 'gc-sep';
      sep.textContent = '›';
      bar.appendChild(sep);
      const b = document.createElement('button');
      b.className = 'gc-chip' + (i === path.length - 1 ? ' active' : '');
      b.textContent = g.name;
      b.onclick = () => { S.groupPath = path.slice(0, i + 1); S.sel = [id]; DC.app.refreshAll(); };
      bar.appendChild(b);
    });
    const hint = document.createElement('span');
    hint.className = 'gc-hint';
    hint.textContent = '双击进组 · Esc 退出';
    bar.appendChild(hint);
    wrap.appendChild(bar);
  }
  function groupSelection(name) {
    const sel = store.selected();
    if (sel.length < 2) { DC.toast('至少选中 2 个组件', 'err'); return; }
    // onclick 会把事件对象传进来，只接受真正的字符串组名
    const gname = (typeof name === 'string' && name.trim()) ? name.trim() : '分组';
    const ids = sel.map((c) => c.id);
    const set = new Set();
    ids.forEach((id) => { set.add(id); store.descendantsOf(id).forEach((d) => set.add(d.id)); });
    const arr = Array.from(set).map((id) => store.byId(id)).filter(Boolean);
    const rects = arr.map((c) => DC.interact.rectOf(c));
    const x1 = Math.min(...rects.map((r) => r.x));
    const y1 = Math.min(...rects.map((r) => r.y));
    const x2 = Math.max(...rects.map((r) => r.x + r.w));
    const y2 = Math.max(...rects.map((r) => r.y + r.h));
    const g = store.createComp('group', {
      x: Math.round(x1), y: Math.round(y1),
      width: Math.max(1, Math.round(x2 - x1)), height: Math.max(1, Math.round(y2 - y1))
    });
    g.name = store.uniqueName(gname);
    // 插到最早被选中组件的位置，保证导出平铺时 z 序不变
    const list = store.doc().comps;
    const idxs = ids.map((id) => list.indexOf(store.byId(id))).filter((i) => i >= 0);
    const at = idxs.length ? Math.min(...idxs) : list.length;
    store.transaction(() => {
      list.splice(at, 0, g);
      ids.forEach((id) => {
        const c = store.byId(id);
        if (!c) return;
        c.parent = g.id;
        // 数值坐标转成「组名.x + 偏移」：面板显示父组件基准，拖动分组时真正联动
        if (DC.ops && DC.ops.posMakeParent) DC.ops.posMakeParent(c, g.name);
      });
    }, '打组');
    S.groupPath = [];
    S.sel = [g.id];
    DC.app.refreshAll();
    DC.toast('已打组：双击组框进入编辑', 'ok');
  }

  function ungroupSelection() {
    const sel = store.selected().filter((c) => c.type === 'group' || c.type === 'foreach');
    if (!sel.length) { DC.toast('请选中分组', 'err'); return; }
    const removedIds = new Set(sel.map((g) => g.id));
    const kids = [];
    store.transaction(() => {
      sel.forEach((g) => {
        store.comps().forEach((c) => {
          if (c.parent === g.id) {
            // 解组后组会消失：把「组名.x/y/width/height」展开成绝对/表达式（多层组一起解也能展开）
            c.p.x = resolveRemovedGroupRefs(c.p.x, removedIds, 'x');
            c.p.y = resolveRemovedGroupRefs(c.p.y, removedIds, 'y');
            c.p.width = resolveRemovedGroupRefs(c.p.width, removedIds, 'width');
            c.p.height = resolveRemovedGroupRefs(c.p.height, removedIds, 'height');
            c.pos = null;
            c.parent = null;
            kids.push(c.id);
          }
        });
      });
      const ids = new Set(sel.map((g) => g.id));
      store.doc().comps = store.comps().filter((c) => !ids.has(c.id));
    }, '解组');
    S.groupPath = groupPath().filter((id) => store.byId(id));
    S.sel = kids;
    DC.app.refreshAll();
  }

  /* 解组/导出用：展开被移除分组的坐标引用（可递归处理多层组） */
  const escRefName = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function resolveRemovedGroupRefs(expr, removedIds, axis) {
    if (expr === undefined || expr === null || expr === '') return expr;
    let s = String(expr);
    for (let pass = 0; pass < 10; pass++) {
      let changed = false;
      store.comps().forEach((g) => {
        if (!removedIds.has(g.id)) return;
        const re = new RegExp('(^|[^\\w\\u4e00-\\u9fa5])' + escRefName(g.name) + '\\.' + axis + '\\b', 'g');
        if (!re.test(s)) return;
        const rep = (g.p[axis] === undefined || g.p[axis] === '') ? '0' : g.p[axis];
        s = s.replace(re, (m, pre) => { changed = true; return pre + '(' + rep + ')'; });
      });
      if (!changed) break;
    }
    if (/^[\d+\-*/().\s]+$/.test(s)) {
      const v = DC.render.evalNum(s, 0, NaN);
      if (Number.isFinite(v)) s = Math.round(v * 100) / 100;
    }
    return s;
  }

  /* 重新按子组件包边（组框手动调整后可用） */
  function fitGroup(id) {
    const g = store.byId(id);
    if (!g) return;
    const kids = store.comps().filter((c) => c.parent === id);
    if (!kids.length) return;
    const rects = kids.map((c) => DC.interact.rectOf(c));
    const x1 = Math.min(...rects.map((r) => r.x));
    const y1 = Math.min(...rects.map((r) => r.y));
    const x2 = Math.max(...rects.map((r) => r.x + r.w));
    const y2 = Math.max(...rects.map((r) => r.y + r.h));
    const newX = Math.round(x1), newY = Math.round(y1);
    const dx = newX - R.evalNum(g.p.x, 0, 0);
    const dy = newY - R.evalNum(g.p.y, 0, 0);
    g.p.x = newX; g.p.y = newY;
    g.p.width = Math.max(1, Math.round(x2 - x1));
    g.p.height = Math.max(1, Math.round(y2 - y1));
    // 组框移位后，引用本组的子组件要反向补偿偏移，保持画面位置不变
    if (dx || dy) {
      const esc = String(g.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const refs = (v, axis) => new RegExp(esc + '\\.' + axis + '\\b').test(String(v));
      kids.forEach((c) => {
        if (dx && refs(c.p.x, 'x')) c.p.x = R.shiftExpr(c.p.x, -dx, 'x');
        if (dy && refs(c.p.y, 'y')) c.p.y = R.shiftExpr(c.p.y, -dy, 'y');
      });
    }
    store.pushHistory('重新包边分组');
    DC.app.refreshAll();
  }

  function resetGroupPath() {
    if (!Array.isArray(S.groupPath)) { S.groupPath = []; return; }
    S.groupPath = S.groupPath.filter((id) => !!store.byId(id));
  }

  /* 框选归并（Figma 式）：
     - 未进入组时，命中组内子组件 → 只选最外层组，避免组和子组件同时被选
     - 已进入某组时，命中该组内组件 → 选该组下的直接子组件（可能是嵌套组）
     - 命中组外组件 → 仍选最外层组
     组/循环器本身没有渲染内容，框选不会用它们的包围盒命中（interact 里已跳过）。 */
  function marqueePick(ids) {
    const path = groupPath();
    const active = path[path.length - 1] || null;
    const out = [];
    const seen = new Set();
    (ids || []).forEach((id) => {
      const c = store.byId(id);
      if (!c) return;
      const chain = groupChain(c);   // 外层在前
      let target = c;
      if (active) {
        if (chain.some((g) => g.id === active)) {
          let cur = c;
          let guard = 0;
          while (cur && cur.parent && cur.parent !== active && guard++ < 80) cur = store.byId(cur.parent);
          target = cur && cur.parent === active ? cur : c;
        } else {
          target = chain.length ? chain[0] : c;
        }
      } else {
        target = chain.length ? chain[0] : c;
      }
      if (seen.has(target.id)) return;
      seen.add(target.id);
      out.push(target.id);
    });
    return out;
  }

  DC.groups = {
    chain: groupChain, path: groupPath, pick: groupPick, enter: enterGroup,
    exit: exitGroup, exitAll: exitAllGroups, refreshCrumb: refreshGroupCrumb,
    fit: fitGroup, reset: resetGroupPath, isDescendant: groupIsDescendant,
    marqueePick
  };

  /* ---------------- 剪贴板 ---------------- */
  let clip = null;
  function copySel() {
    const sel = store.selected();
    if (!sel.length) return;
    const ids = new Set(sel.map((c) => c.id));
    sel.forEach((c) => store.descendantsOf(c.id).forEach((d) => ids.add(d.id)));
    clip = JSON.stringify(store.comps().filter((c) => ids.has(c.id)));
    DC.toast(`已复制 ${ids.size} 个组件`, 'ok');
  }
  function pasteClip() {
    if (!clip) return;
    let arr;
    try { arr = JSON.parse(clip); } catch (e) { return; }
    const map = {};
    const nameMap = {};
    const out = arr.map((c) => {
      const nc = JSON.parse(JSON.stringify(c));
      nc.id = store.uid('c');
      nc.name = store.uniqueName(c.name + '_copy');
      if (nc.name !== c.name) nameMap[c.name] = nc.name;
      map[c.id] = nc.id;
      return nc;
    });
    out.forEach((c) => { if (c.parent && map[c.parent]) c.parent = map[c.parent]; });
    if (DC.ops && DC.ops.remapRefs) DC.ops.remapRefs(out, nameMap);
    out.forEach((c) => { if (c.pos && c.pos.parent && nameMap[c.pos.parent]) c.pos.parent = nameMap[c.pos.parent]; });
    store.addComps(out);
    DC.app.refreshAll();
  }

  /* ---------------- 快捷键（O4 可自定义） ---------------- */
  /* 键位表：id → 默认组合。设置页可改，改完写 prefs.keymap 并同步主进程菜单标签 */
  const KEYDEFS = {
    newDoc: { def: 'Ctrl+N', label: '新建界面' },
    exportYml: { def: 'Ctrl+S', label: '导出 YML' },
    saveProject: { def: 'Ctrl+Shift+S', label: '保存工程' },
    openProject: { def: 'Ctrl+O', label: '打开工程' },
    undo: { def: 'Ctrl+Z', label: '撤销' },
    redo: { def: 'Ctrl+Shift+Z', label: '重做' },
    find: { def: 'Ctrl+F', label: '全局查找替换' },
    cmdk: { def: 'Ctrl+K', label: '命令面板' },
    settings: { def: 'Ctrl+,', label: '打开设置' },
    preview: { def: 'P', label: '预览模式' },
    selectAll: { def: 'Ctrl+A', label: '全选' },
    copy: { def: 'Ctrl+C', label: '复制组件' },
    paste: { def: 'Ctrl+V', label: '粘贴组件' },
    duplicate: { def: 'Ctrl+D', label: '原位复制' },
    array: { def: 'Ctrl+Shift+D', label: '阵列复制' },
    group: { def: 'Ctrl+G', label: '打组' },
    lockToggle: { def: 'Ctrl+L', label: '锁定 / 解锁' },
    freezeToggle: { def: 'Ctrl+Shift+L', label: '冻结 / 解冻' },
    hideToggle: { def: 'Ctrl+H', label: '隐藏 / 显示' },
    front: { def: 'Ctrl+]', label: '置于顶层' },
    back: { def: 'Ctrl+[', label: '置于底层' },
    del: { def: 'Delete', label: '删除选中' }
  };
  function keymapGet() {
    const km = DC.prefs ? DC.prefs.get('keymap') : null;
    return (km && typeof km === 'object') ? km : {};
  }
  function comboStr(e) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);
    return parts.join('+');
  }
  function hitKey(e, id) {
    const want = keymapGet()[id] || KEYDEFS[id].def;
    if (!want) return false;
    const parts = String(want).split('+').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!parts.length) return false;
    const key = parts.pop();
    const needCtrl = parts.indexOf('ctrl') >= 0 || parts.indexOf('cmd') >= 0;
    const needAlt = parts.indexOf('alt') >= 0;
    const needShift = parts.indexOf('shift') >= 0;
    if (needCtrl !== (e.ctrlKey || e.metaKey)) return false;
    if (needAlt !== !!e.altKey) return false;
    if (needShift !== !!e.shiftKey) return false;
    const ek = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
    return ek === key;
  }
  function keymapSync() {
    try {
      if (window.electronAPI && window.electronAPI.setKeymap) {
        const r = window.electronAPI.setKeymap(keymapGet());
        if (r && r.then) r.catch((e) => diag('ui', '同步快捷键到主进程失败', e));
      }
    } catch (e) { diag('ui', '同步快捷键到主进程失败', e); }
  }

  /* ---------------- 快捷键 ---------------- */
  function bindKeys() {
    document.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      const editing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
      const mod = e.ctrlKey || e.metaKey;
      const mroot = document.getElementById('modal-root');
      const modalOpen = !!(mroot && mroot.classList.contains('open'));

      // 弹窗优先吃 Esc：不要在设置页里把弹窗丢下直接退出设置
      if (modalOpen && e.key === 'Escape') {
        e.preventDefault();
        DC.modal.close();
        return;
      }
      // 弹窗打开时屏蔽编辑器快捷键，避免在弹窗里按 Ctrl+Z / Ctrl+S 改到画布
      if (modalOpen) return;

      if (S.view === 'settings' || (DC.settings && DC.settings.isOpen())) {
        if (e.key === 'Escape') { e.preventDefault(); if (DC.settings) DC.settings.close(); return; }
        if (mod && e.key === ',') { e.preventDefault(); if (DC.settings) DC.settings.close(); }
        return;
      }
      // 测试运行工作台打开时让出编辑快捷键：
      // 否则控制台里选中文字按 Ctrl+C 会去复制画布组件（Escape / F5 由工作台自己处理）
      const rtRoot = document.getElementById('runtime-panel');
      if (rtRoot && !rtRoot.hidden) return;
      // 模拟 / 预览：只留退出与帮助，编辑快捷键一律屏蔽，避免误删误改工程
      if (S.sim || S.preview) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (S.sim && DC.sim) DC.sim.handleEscape();
          else setPreview(false);
          return;
        }
        if (e.key === 'F1' || e.key === '?') {
          e.preventDefault();
          if (DC.help) DC.help.toggle();
          return;
        }
        if (S.preview && e.key.toLowerCase() === 'p' && !mod) {
          e.preventDefault();
          setPreview(false);
        }
        return;
      }
      if (hitKey(e, 'settings')) { e.preventDefault(); if (DC.settings) DC.settings.open(); return; }
      if (hitKey(e, 'cmdk')) { e.preventDefault(); openCmdk(); return; }
      if (hitKey(e, 'find')) { e.preventDefault(); if (DC.findReplace) DC.findReplace.open(); return; }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); if (DC.app.focusMode) DC.app.focusMode(); return; }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'c') { e.preventDefault(); copyStyle(); return; }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'v') { e.preventDefault(); pasteStyle(); return; }
      if (mod && e.key.toLowerCase() === 'b' && !e.shiftKey) { e.preventDefault(); if (DC.app.toggleFold) DC.app.toggleFold('l'); return; }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'b') { e.preventDefault(); if (DC.app.toggleFold) DC.app.toggleFold('r'); return; }
      if (hitKey(e, 'saveProject')) { e.preventDefault(); DC.io.saveProject(); return; }
      if (hitKey(e, 'openProject')) { e.preventDefault(); DC.io.openProject(); return; }
      if (hitKey(e, 'exportYml')) { e.preventDefault(); DC.io.exportDialog(); return; }
      if (hitKey(e, 'newDoc')) { e.preventDefault(); newConfigOrProject(); return; }
      if (hitKey(e, 'redo')) { e.preventDefault(); if (store.redo()) DC.app.refreshAll(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); if (store.redo()) DC.app.refreshAll(); return; }
      if (hitKey(e, 'undo')) { e.preventDefault(); if (store.undo()) DC.app.refreshAll(); return; }
      /* C8 Ctrl+Tab 循环切换配置文件（输入框里也生效） */
      if (mod && e.key === 'Tab') {
        e.preventDefault();
        const order = store.docList();
        if (order.length < 2) return;
        const i = order.findIndex((x) => x.id === S.active);
        const nx = order[(i + (e.shiftKey ? -1 : 1) + order.length) % order.length];
        S.active = nx.id; S.sel = [];
        store.resetHistory();
        if (S.activeProject) S.activeProject.lastDocId = nx.id;
        DC.autosave();
        DC.app.refreshAll();
        renderDocTabs();
        return;
      }
      if (editing) return;

      /* C5 Tab / Shift+Tab 在顶层组件间循环选中 */
      if (e.key === 'Tab') {
        e.preventDefault();
        const top = store.comps().filter((x) => !x.frozen && !x.parent);
        if (!top.length) return;
        const cur = S.sel.length ? top.findIndex((x) => x.id === S.sel[0]) : -1;
        const idx = cur < 0 ? (e.shiftKey ? top.length - 1 : 0)
          : (cur + (e.shiftKey ? -1 : 1) + top.length) % top.length;
        if (DC.interact) DC.interact.selectOnly(top[idx].id);
        DC.app.refreshAll();
        return;
      }

      if (hitKey(e, 'selectAll')) {
        e.preventDefault();
        S.sel = store.comps().filter((c) => !c.frozen).map((c) => c.id);
        R.refreshSelection(); DC.app.refreshAll();
        const fz = store.comps().filter((c) => c.frozen).length;
        if (fz) DC.toast('已跳过 ' + fz + ' 个冻结组件', 'ok');
        return;
      }
      if (hitKey(e, 'copy')) { e.preventDefault(); copySel(); return; }
      if (hitKey(e, 'paste')) { e.preventDefault(); pasteClip(); return; }
      if (mod && e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        if (S.sel.length === 1) DC.ops.copyStyle(store.byId(S.sel[0]));
        return;
      }
      if (mod && e.altKey && e.key.toLowerCase() === 'v') { e.preventDefault(); DC.ops.pasteStyle(); return; }
      if (hitKey(e, 'array')) { e.preventDefault(); DC.ops.arrayDialog(); return; }
      if (hitKey(e, 'duplicate')) { e.preventDefault(); store.duplicate(S.sel); DC.app.refreshAll(); return; }
      if (hitKey(e, 'group')) { e.preventDefault(); groupSelection(); return; }
      if (hitKey(e, 'front')) { e.preventDefault(); DC.ops.bringFront(); return; }
      if (hitKey(e, 'back')) { e.preventDefault(); DC.ops.sendBack(); return; }
      if (hitKey(e, 'freezeToggle')) {
        e.preventDefault();
        const allFrozen = S.sel.length && store.selected().every((c) => c.frozen);
        DC.ops.freezeSel(!allFrozen); return;
      }
      if (hitKey(e, 'lockToggle')) {
        e.preventDefault();
        const allLocked = S.sel.length && store.selected().every((c) => c.locked);
        const allFrozen = S.sel.length && store.selected().every((c) => c.frozen);
        DC.ops.lockSel(!allLocked); return;
      }
      if (hitKey(e, 'hideToggle')) {
        e.preventDefault();
        const allHidden = S.sel.length && store.selected().every((c) => c.p.visible === false || c.p.visible === 'false');
        DC.ops.hideSel(!allHidden); return;
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/') || e.key === 'F1') {
        e.preventDefault();
        if (DC.help) DC.help.toggle(); else helpDialog();
        return;
      }
      if (e.key === 'Escape' && DC.help && DC.help.isOpen()) { DC.help.close(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace' || hitKey(e, 'del')) {
        if (S.sel.length) { e.preventDefault(); store.removeComps(S.sel); DC.app.refreshAll(); }
        return;
      }
      if (e.key === 'Escape') {
        if (S.preview) { setPreview(false); return; }
        if (DC.anim && DC.anim.closeDock && DC.anim.closeDock()) return;
        if (DC.groups && DC.groups.exit()) return;
        S.sel = []; R.refreshSelection(); DC.app.refreshAll(); return;
      }
      if (hitKey(e, 'preview')) {
        setPreview(!S.preview); return;
      }
      if (e.key.startsWith('Arrow')) {
        if (!S.sel.length) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const moveIds = new Set(S.sel);
        S.sel.forEach((id) => store.descendantsOf(id).forEach((d) => moveIds.add(d.id)));
        // 引用了同批移动组件的子组件不写坐标，否则父组件 + 偏移会叠加成双倍位移
        const cls = DC.interact && DC.interact.classifyMove
          ? DC.interact.classifyMove(Array.from(moveIds), store.comps())
          : { roots: Array.from(moveIds) };
        const roots = new Set(cls.roots);
        moveIds.forEach((id) => {
          if (!roots.has(id)) return;
          const c = store.byId(id);
          if (!c || c.locked) return;
          c.p.x = R.shiftExpr(c.p.x, dx, 'x');
          c.p.y = R.shiftExpr(c.p.y, dy, 'y');
        });
        store.pushHistory();
        R.draw();
        DC.inspector.render();
        DC.autosave();
      }
    });
  }

  /* ---------------- 尺寸对话框 ---------------- */
  function canvasSizeDialog() {
    const d = store.doc();
    DC.modal.open({
      title: '画布尺寸',
      body: (body) => {
        body.appendChild(DC.modal.hint('龙核界面坐标 = 游戏窗口除以 GUI 缩放。1080p 全屏 / 缩放3 → 640×360；720p → 480×270。'));
        const w = document.createElement('input'); w.type = 'number'; w.value = d.canvas.w;
        const h = document.createElement('input'); h.type = 'number'; h.value = d.canvas.h;
        const r1 = document.createElement('div'); r1.className = 'kv';
        const l1 = document.createElement('label'); l1.textContent = '宽度';
        r1.appendChild(l1); r1.appendChild(w);
        const r2 = document.createElement('div'); r2.className = 'kv';
        const l2 = document.createElement('label'); l2.textContent = '高度';
        r2.appendChild(l2); r2.appendChild(h);
        body.appendChild(r1); body.appendChild(r2);
        const ok = document.createElement('button');
        ok.className = 'btn primary';
        ok.textContent = '应用';
        ok.onclick = () => {
          d.canvas.w = Math.max(64, +w.value || 480);
          d.canvas.h = Math.max(64, +h.value || 270);
          DC.modal.close(); DC.app.refreshAll(); DC.autosave();
        };
        body.appendChild(ok);
      }
    });
  }

  /* ---------------- 帮助 ---------------- */
  function helpDialog() {
    const rows = [
      ['x / y', '左上角坐标，可用算式：背包背景.x+138.5'],
      ['width / height', '组件宽高，负数会自动翻转'],
      ['scale', '整体缩放（中心缩放），槽位常用 1.55'],
      ['alpha', '不透明度 0~1'],
      ['texture', '贴图路径 或 颜色 "255,255,255,255"'],
      ['textureHovered', '鼠标悬浮时切换的贴图'],
      ['texts', '多行文本，支持 方法.取变量(\'x\')'],
      ['identifier', '槽位名 container_0~45 或自定义'],
      ['tip', '悬浮提示，可多行，支持 § 颜色'],
      ['visible', 'false 隐藏，表达式可动态控制'],
      ['limit*', '裁剪区域，超出部分不显示（做滚动框）'],
      ['distance*', '可拖动位移范围，配合 min/max 使用']
    ];
    const acts = schema.ACTIONS.map((a) => [a, '']).slice(0, 15);
    DC.modal.open({
      title: '语法速查',
      wide: true,
      body: (body) => {
        const g = document.createElement('div');
        g.className = 'help-grid';
        const c1 = document.createElement('div');
        c1.className = 'help-col';
        c1.innerHTML = '<h4>组件属性</h4><table>' + rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('') + '</table>';
        const c2 = document.createElement('div');
        c2.className = 'help-col';
        c2.innerHTML = '<h4>actions 触发器</h4><table>' + acts.map(([a]) => `<tr><td>${a}</td><td>鼠标/生命周期事件</td></tr>`).join('') + '</table>'
          + '<h4 style="margin-top:10px">常用方法</h4><table>'
          + ['方法.关闭界面', '方法.打开GUI(\'名字\')', '方法.消息(\'hi\')', '方法.取变量(\'papi\') / 方法.更新变量值(\'papi\')',
             '方法.设置组件值(\'组件\',\'alpha\',0.5)', '方法.执行方法(\'xxx\') / 方法.异步执行方法(\'xxx\')',
             '方法.播放动画(\'组件\',\'fscale\',1,2,500)', '方法.重载界面']
            .map((m) => `<tr><td>${m}</td><td>完整表见 F1 → 方法</td></tr>`).join('') + '</table>';
        g.appendChild(c1); g.appendChild(c2);
        body.appendChild(g);
        body.appendChild(DC.modal.hint('完整方法表见 wiki.yumc.pw/zh/Dragon/DragonCore'));
      }
    });
  }

  /* ---------------- 绑定 ---------------- */
  function newConfigOrProject() {
    if (DC.projects && DC.projects.active()) DC.templates.wizard();
    else if (DC.launcher) DC.launcher.newProjectDialog();
  }

  function bindUI() {
    $('btn-new').onclick = newConfigOrProject;
    $('btn-import').onclick = () => DC.io.importDialog();
    $('btn-export').onclick = () => DC.io.exportDialog();
    const bm = $('btn-mockup');
    if (bm) bm.onclick = () => DC.mockup.exportDialog();
    $('btn-zip').onclick = () => DC.io.exportZip();
    const bp = $('btn-project');
    if (bp) bp.onclick = () => DC.launcher.showProject();
    const bb = $('btn-batch');
    if (bb) bb.onclick = () => DC.batch.openHub();
    const br = $('btn-release');
    if (br) br.onclick = () => { if (DC.audit) DC.audit.releaseWizard(); };
    const bjg = $('btn-jumpgraph');
    if (bjg) bjg.onclick = () => { if (DC.audit) DC.audit.jumpGraphDialog(); };
    const bvars = $('btn-vars');
    if (bvars) bvars.onclick = () => { if (DC.vars) DC.vars.managerDialog(); };
    const bfav = $('btn-favorites');
    if (bfav) bfav.onclick = () => { if (DC.favorites) DC.favorites.managerDialog(); };
    const buitpl = $('btn-uitpl');
    if (buitpl) buitpl.onclick = () => { if (DC.uiTpl) DC.uiTpl.uiTplDialog(); };
    const simBtn = $('btn-sim');
    if (simBtn && DC.runtime) simBtn.onclick = () => DC.runtime.toggle();
    $('btn-code').onclick = () => DC.io.openCodeDialog();
    $('btn-help').onclick = () => { if (DC.help) DC.help.toggle(); else helpDialog(); };

    const eb = $('err-badge');
    if (eb) eb.onclick = () => {
      if (DC.help) {
        DC.help.open();
        const t = document.querySelector('#help-drawer .hd-tabs button[data-tab="diag"]');
        if (t) t.click();
      }
    };

    /* 九宫格切图 */
    const s9 = $('btn-slice9');
    if (s9) s9.onclick = () => {
      const c = S.sel.length === 1 ? store.byId(S.sel[0]) : null;
      if (!c || c.type !== 'texture') { DC.toast('先在画布上选中一个图片组件', 'err'); return; }
      if (!c.p.texture || DC.assets.isColor(c.p.texture)) { DC.toast('这个组件还没设贴图（或贴图是纯色）', 'err'); return; }
      if (DC.assets.isFont(c.p.texture)) { DC.toast('这是字体文件，不是贴图', 'err'); return; }
      const tb = Math.max(0, parseInt(($('s9-tb') || {}).value, 10) || 0);
      const lr = Math.max(0, parseInt(($('s9-lr') || {}).value, 10) || 0);
      if (!tb && !lr) { DC.toast('上下和左右至少要有一个大于 0', 'err'); return; }
      const parts = DC.render.slice9(c, tb, lr, tb, lr);
      if (!parts.length) { DC.toast('切图失败，检查贴图尺寸与原图宽高', 'err'); return; }
      const oldName = c.name;
      store.transaction(() => {
        const d = store.doc();
        d.comps = d.comps.filter((x) => x.id !== c.id);
        parts.forEach((p) => d.comps.push(p));
      }, '九宫格切图 ' + oldName);
      S.sel = parts.map((p) => p.id);
      DC.app.refreshAll();
      DC.toast('已把「' + oldName + '」切成 9 块，Ctrl+Z 可撤销', 'ok');
    };

    /* 主题快速面板 */
    const th = $('btn-theme');
    if (th) th.onclick = () => openThemeMenu(th);
    const st = $('btn-settings');
    if (st) st.onclick = () => { if (DC.settings) DC.settings.open(); };

    const wm = $('btn-wheelmode');
    if (wm) wm.onclick = () => {
      const next = (S.wheelMode || 'zoom') === 'zoom' ? 'scroll' : 'zoom';
      DC.interact.setWheelMode(next);
      DC.toast(next === 'zoom' ? '滚轮 = 缩放（Shift 左右滚，Alt 上下滚）' : '滚轮 = 滚动（Ctrl+滚轮缩放）', 'ok');
    };

    // 跟随系统由 prefs.js 的 media query 监听处理

    $('btn-undo').onclick = () => { if (store.undo()) DC.app.refreshAll(); };
    $('btn-redo').onclick = () => { if (store.redo()) DC.app.refreshAll(); };
    const hb = $('btn-history');
    if (hb) hb.onclick = showHistory;
    $('btn-preview').onclick = () => { setPreview(!S.preview); };

    $('btn-dup-comp').onclick = () => { store.duplicate(S.sel); DC.app.refreshAll(); };
    $('btn-del-comp').onclick = () => { if (S.sel.length) { store.removeComps(S.sel); DC.app.refreshAll(); } };
    $('btn-group').onclick = groupSelection;
    $('btn-ungroup').onclick = ungroupSelection;

    const bnt = $('btn-new-tab');
    if (bnt) bnt.onclick = newConfigOrProject;
    $('btn-del-doc').onclick = () => { deleteDoc(store.doc()); };
    $('btn-dup-doc').onclick = () => {
      const d = JSON.parse(JSON.stringify(store.doc()));
      d.id = store.uid('doc');
      d.name = d.name + '_copy';
      if (d.match === 'custom') d.matchCustom = d.name;
      store.S.docs[d.id] = d;
      store.S.order.push(d.id);
      store.S.active = d.id;
      store.resetHistory();
      DC.app.refreshAll();
      DC.app.syncDocSelect();
    };

    $('canvas-size').onchange = (e) => {
      const v = e.target.value;
      if (v === 'custom') { canvasSizeDialog(); return; }
      const [w, h] = v.split('x').map(Number);
      const d = store.doc();
      d.canvas = { w, h };
      DC.app.refreshAll();
      DC.autosave();
    };
    const gh = $('btn-guide-h'), gv = $('btn-guide-v'), gc = $('btn-guide-clear');
    if (gh && DC.guides) gh.onclick = () => DC.guides.add(false);
    if (gv && DC.guides) gv.onclick = () => DC.guides.add(true);
    if (gc && DC.guides) gc.onclick = () => DC.guides.clear();

    $('chk-grid').onchange = (e) => { S.grid = e.target.checked; if (DC.prefs) DC.prefs.set('grid', S.grid); R.draw(); };
    $('chk-snap').onchange = (e) => { S.snap = e.target.checked; if (DC.prefs) DC.prefs.set('snap', S.snap); };

    $('btn-zoom-in').onclick = () => { S.zoom = Math.min(4, +(S.zoom + 0.1).toFixed(2)); R.applyZoom(); updateStatus(); };
    $('btn-zoom-out').onclick = () => { S.zoom = Math.max(0.1, +(S.zoom - 0.1).toFixed(2)); R.applyZoom(); updateStatus(); };
    $('btn-zoom-fit').onclick = () => {
      const d = store.doc();
      if (!d) return;
      const wrap = $('canvas-scroll');
      const z = Math.min((wrap.clientWidth - 130) / R.frameW(), (wrap.clientHeight - 130) / R.frameH());
      S.zoom = Math.max(0.1, Math.min(4, +z.toFixed(2)));
      R.applyZoom(); updateStatus();
    };
    const prSel = $('sel-preview-res');
    const guiSel = $('sel-gui-scale');
    if (prSel) prSel.onchange = () => {
      const [w, h] = String(prSel.value || '').split('x').map(Number);
      S.previewRes = (w > 0 && h > 0) ? { w, h } : null;
      S.guiSim = null;
      if (guiSel) guiSel.value = '';
      R.invalidateValCache(); R.applyZoom(); R.draw();
      $('btn-zoom-fit').click();
      DC.toast(S.previewRes ? ('分辨率预览：' + w + '×' + h) : '已恢复设计分辨率', 'ok');
    };
    if (guiSel) guiSel.onchange = () => {
      const v = guiSel.value;
      if (!v) {
        S.guiSim = null;
      } else {
        const parts = v.split('x');
        const sw = Number(parts[0]), sh = Number(parts[1]);
        let sc = Number(parts[2]);
        if (parts[2] === 'auto') {
          // Minecraft 自动 GUI Scale：在 320×240 逻辑下限内取最大整数倍
          sc = 1;
          for (let s = 4; s >= 1; s--) { if (sw / s >= 320 && sh / s >= 240) { sc = s; break; } }
        }
        if (sw > 0 && sh > 0 && sc > 0) S.guiSim = { screenW: sw, screenH: sh, scale: sc };
      }
      if (S.guiSim) { S.previewRes = null; if (prSel) prSel.value = ''; }
      R.invalidateValCache(); R.applyZoom(); R.draw();
      $('btn-zoom-fit').click();
      DC.toast(S.guiSim ? ('GUI Scale 模拟：' + S.guiSim.screenW + '×' + S.guiSim.screenH + ' / ' + S.guiSim.scale + 'x，逻辑 ' + R.canvasW() + '×' + R.canvasH()) : '已关闭 GUI Scale 模拟', 'ok');
    };

    $('btn-set-bg').onclick = () => {
      const d = store.doc();
      DC.inspector.openAssetPicker((p) => { d.bgAsset = p; R.draw(); DC.autosave(); });
    };
    $('btn-clear-bg').onclick = () => { const d = store.doc(); d.bgAsset = null; R.draw(); DC.autosave(); };

    $('btn-add-img').onclick = () => $('file-img').click();
    const bpk = $('btn-pack-import');
    if (bpk) bpk.onclick = () => { if (DC.assets.importFromPack) DC.assets.importFromPack(); };
    const bba = $('btn-backup-all');
    if (bba) bba.onclick = () => backupAllProjects();
    const aq = $('asset-q');
    if (aq) {
      aq.addEventListener('input', () => {
        assetQuery = aq.value.trim();
        picked.clear();
        renderAssets();
      });
    }

    const ag = $('asset-group');
    if (ag) ag.onchange = () => { assetGroup = ag.value; picked.clear(); renderAssets(); };

    const dp = $('btn-del-picked');
    if (dp) dp.onclick = async () => {
      if (!picked.size) return;
      const n = picked.size;
      const used = [...picked].filter((p) => (assetUsage()[p] || 0) > 0).length;
      const ok = await DC.confirm(
        '删除选中的 ' + n + ' 个素材？' + (used ? '\n\n其中 ' + used + ' 个正被组件使用，删掉后会变成占位框。' : ''),
        { danger: true, okText: '删除 ' + n + ' 个' }
      );
      if (!ok) return;
      for (const p of [...picked]) {
        try { await DC.assets.remove(p); }
        catch (e) { diag('assets', '删除选中素材失败：' + p, e); }
      }
      picked.clear();
      renderAssets();
      R.draw();
      DC.toast('已删除 ' + n + ' 个素材', 'ok');
    };

    const cp2 = $('btn-clear-picked');
    if (cp2) cp2.onclick = () => { picked.clear(); renderAssets(); };
    $('file-img').onchange = (e) => { addImages(Array.from(e.target.files || [])); e.target.value = ''; };
    $('btn-clear-assets').onclick = async () => {
      if (!(await DC.confirm('清空整个素材库？\n已经放进画布的组件不会删除，但会退化成占位框。', { danger: true, okText: '清空素材' }))) return;
      await DC.assets.clear();
      renderAssets();
      R.draw();
      DC.toast('素材库已清空', 'ok');
    };

    // tab 切换
    document.querySelectorAll('#left-tabs .tab').forEach((t) => {
      t.onclick = () => {
        if (DC.workspaces && t.dataset.tab === 'tools') { DC.workspaces.show('logic'); return; }
        if (DC.workspaces && t.dataset.tab === 'comps' && DC.workspaces.current() !== 'design') DC.workspaces.show('design');
        if (DC.workspaces && t.dataset.tab === 'assets' && DC.workspaces.current() !== 'assets') DC.workspaces.show('assets');
        document.querySelectorAll('#left-tabs .tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        document.querySelectorAll('.tab-body').forEach((b) => { b.hidden = b.dataset.body !== t.dataset.tab; });
        if (t.dataset.tab === 'assets') renderAssets();
        if (t.dataset.tab === 'tools') renderSlotCfg();
      };
    });

    // 素材拖入左侧面板
    const ap = document.querySelector('[data-body="assets"]');
    ['dragover', 'dragenter'].forEach((ev) => ap.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); }));
    ap.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (e.dataTransfer.files.length) addImages(Array.from(e.dataTransfer.files));
    });

    // 生成网格
    const arrayBtn = $('btn-array');
    if (arrayBtn) arrayBtn.onclick = () => DC.ops.arrayDialog();

    $('btn-gen-grid').onclick = () => {
      const sel = store.selected();
      const anchor = sel.length === 1 ? sel[0] : null;
      const d = store.doc();
      DC.templates.genGrid({
        cols: +$('grid-cols').value, rows: +$('grid-rows').value,
        gap: +$('grid-gap').value, size: +$('grid-size').value,
        startId: +$('grid-start').value, prefix: $('grid-prefix').value,
        scale: $('grid-scale').checked, bg: $('grid-bg').checked,
        anchor, ox: 8, oy: 8,
        x: Math.round(d.canvas.w / 2 - 81), y: Math.round(d.canvas.h / 2 - 54)
      });
      DC.app.refreshAll();
    };

    $('btn-add-slotcfg').onclick = () => { openSlotCfgEditor(''); };

    // 画布右键菜单
    $('stage-layer').addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const compEl = e.target.closest('.comp');
      if (compEl) {
        const id = compEl.dataset.id;
        if (!S.sel.includes(id)) { DC.interact.selectOnly(id); DC.app.refreshAll(); }
      }
      const pt = DC.interact.toStage(e);
      const has = S.sel.length > 0;
      const allLocked = has && store.selected().every((c) => c.locked);
      const allFrozen = has && store.selected().every((c) => c.frozen);
      const allHidden = has && store.selected().every((c) => c.p.visible === false || c.p.visible === 'false');
      const items = [];

      if (has) {
        items.push({ label: '复制', hint: 'Ctrl+C', act: copySel });
        items.push({ label: '原位粘贴一份', hint: 'Ctrl+D', act: () => { store.duplicate(S.sel); DC.app.refreshAll(); } });
        items.push({ label: '复制到此处', act: () => { copySel(); setTimeout(() => DC.ops.pasteAt(pt.x, pt.y, () => clip), 10); } });
        items.push({ divider: true });
        items.push({ label: '阵列复制…', hint: 'Ctrl+Shift+D', act: DC.ops.arrayDialog });
        items.push({
          label: '屏幕居中', hint: '分辨率无关',
          act: () => DC.ops.screenAlign('both')
        });
        items.push({
          label: '屏幕锚定…', hint: '九宫格+偏移',
          act: () => DC.ops.screenAnchorDialog()
        });
        items.push({
          label: '复制样式', hint: 'Ctrl+Alt+C',
          act: () => { if (S.sel.length === 1) DC.ops.copyStyle(store.byId(S.sel[0])); }
        });
        items.push({
          label: '缩放到选中', hint: '快速放大查看',
          act: () => { if (R.zoomToSel) R.zoomToSel(); }
        });
        items.push({
          label: '粘贴样式', hint: 'Ctrl+Alt+V', disabled: !DC.ops.hasStyleClip(),
          act: () => DC.ops.pasteStyle()
        });
        if (S.sel.length === 1) {
          items.push({
            label: '保存为预设…',
            act: () => {
              const c = store.byId(S.sel[0]);
              DC.inputDialog({ title: '保存为预设', label: '预设名称', value: c.name }).then((n) => {
                if (n && n.trim()) {
                  DC.presets.add(n.trim(), c);
                  renderPalette();
                  DC.toast('已保存预设「' + n.trim() + '」', 'ok');
                }
              });
            }
          });
        }
        items.push({ divider: true });
        items.push({ label: '置于顶层', hint: 'Ctrl+]', act: DC.ops.bringFront });
        items.push({ label: '置于底层', hint: 'Ctrl+[', act: DC.ops.sendBack });
        items.push({ divider: true });
        items.push({ label: allLocked ? '解锁' : '锁定', hint: 'Ctrl+L · 仍可选中', act: () => DC.ops.lockSel(!allLocked) });
        items.push({ label: allFrozen ? '解冻' : '冻结', hint: 'Ctrl+Shift+L · 画布上点不到', act: () => DC.ops.freezeSel(!allFrozen) });
        items.push({ label: allHidden ? '显示' : '隐藏', hint: 'Ctrl+H', act: () => DC.ops.hideSel(!allHidden) });
        if (S.sel.length > 1) {
          items.push({ label: '打组', hint: 'Ctrl+G', act: groupSelection });
          items.push({ label: '批量重命名…', act: () => DC.ops.batchRename() });
          items.push({ divider: true });
          items.push({ label: '等间距分布（横）', hint: '按包围盒在首尾之间均匀排开', act: () => DC.ops.distributeSel('x') });
          items.push({ label: '等间距分布（竖）', act: () => DC.ops.distributeSel('y') });
        }
        items.push({ divider: true });
        items.push({ label: '复制样式', hint: 'Ctrl+Shift+C', act: copyStyle });
        items.push({ label: '粘贴样式', hint: 'Ctrl+Shift+V', act: pasteStyle });
        items.push({ label: '复制动画', hint: '取选中组件的关键帧动画', act: () => { if (DC.anim) DC.anim.copyAnim(); } });
        items.push({ label: '粘贴动画', hint: '贴到选中组件（可多选）', act: () => { if (DC.anim) DC.anim.pasteAnim(); } });
        items.push({ label: '存选中为收藏…', hint: '簇16 组件收藏夹', act: () => { if (DC.favorites) DC.favorites.saveSelectedDialog(); } });
        items.push({ label: '当前界面存为模板…', hint: '簇16 界面模板库', act: () => { if (DC.uiTpl) DC.uiTpl.saveCurrentAsDialog(); } });
        items.push({ label: '保存为组件母版…', act: saveAsMaster });
        items.push({ label: '母版库 / 插入母版…', act: openMasterLibrary });
        if (store.selected().some((c) => c.masterId)) {
          items.push({ label: '断开母版', act: detachMaster });
        }
        items.push({ divider: true });
        items.push({ label: '删除', hint: 'Del', danger: true, act: () => { store.removeComps(S.sel); DC.app.refreshAll(); } });
      } else {
        items.push({ label: '粘贴', hint: 'Ctrl+V', disabled: !clip, act: () => DC.ops.pasteAt(pt.x, pt.y, () => clip) });
        items.push({ label: '全选', hint: 'Ctrl+A', act: () => { S.sel = store.comps().filter((c) => !c.frozen).map((c) => c.id); R.refreshSelection(); DC.app.refreshAll(); } });
        items.push({ divider: true });
        items.push({ label: '生成槽位网格…', act: () => {
          document.querySelector('[data-tab="tools"]').click();
          setTimeout(() => {
            const btn = document.getElementById('btn-gen-grid');
            const card = btn && btn.closest('.tool-card');
            if (!card) return;
            card.scrollIntoView({ block: 'center' });
            card.classList.remove('flash-card'); void card.offsetWidth; card.classList.add('flash-card');
            setTimeout(() => card.classList.remove('flash-card'), 1500);
          }, 40);
        } });
        /* O3 参考图：开关 / 透明度 / 剪贴板截图直接贴成参考图 */
        items.push({ label: S.showRef ? '隐藏参考图' : '显示参考图', act: () => { S.showRef = !S.showRef; R.draw(); DC.autosave(); } });
        if (S.showRef) {
          [0.25, 0.55, 0.8].forEach((o) => {
            items.push({
              label: (Math.abs((S.refOpacity == null ? 0.55 : S.refOpacity) - o) < 0.01 ? '● ' : '○ ')
                + '参考图不透明度 ' + Math.round(o * 100) + '%',
              act: () => { S.refOpacity = o; if (DC.prefs) DC.prefs.set('refOpacity', o); R.draw(); }
            });
          });
        }
        items.push({
          label: '粘贴截图为参考图',
          hint: '先在游戏里截图，再选这项；对 HUD 对位很好用',
          disabled: !(navigator.clipboard && navigator.clipboard.read),
          act: async () => {
            try {
              const clipItems = await navigator.clipboard.read();
              let done = false;
              for (const cit of clipItems) {
                const type = cit.types.find((t) => /^image\//.test(t));
                if (!type) continue;
                const blob = await cit.getType(type);
                const dataUrl = await new Promise((res, rej) => {
                  const fr = new FileReader();
                  fr.onload = () => res(fr.result);
                  fr.onerror = () => rej(new Error('读取失败'));
                  fr.readAsDataURL(blob);
                });
                const path = '参考图/截图_' + Date.now().toString(36) + '.png';
                const size = await DC.assets.imageSize(dataUrl);
                await DC.assets.put({ path, name: path.split('/').pop(), dataUrl, w: size.w, h: size.h });
                const d2 = store.doc();
                if (d2) {
                  d2.refAsset = path;
                  S.showRef = true;
                  if (S.refOpacity == null) S.refOpacity = 0.55;
                  R.draw();
                  DC.autosave();
                }
                DC.toast('已把剪贴板截图设为参考图（透明度可在右键菜单调）', 'ok');
                done = true;
                break;
              }
              if (!done) DC.toast('剪贴板里没有图片', 'err');
            } catch (err) {
              const msg = '读取剪贴板失败：' + errText(err);
              diag('assets', msg, err);
              DC.toast(msg, 'err');
            }
          }
        });
      }
      DC.ctxmenu.show(e.clientX, e.clientY, items);
    });

    // 全局拖图 / 拖工程文件
    window.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      if (e.target.closest('#canvas-scroll') || e.target.closest('[data-body="assets"]')) return;
      if (e.dataTransfer.files && e.dataTransfer.files.length) {
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files);
        const docs = files.filter((f) => /\.(yml|yaml|dcproj)$/i.test(f.name));
        const imgs = files.filter((f) => !/\.(yml|yaml|dcproj)$/i.test(f.name));
        // 界面 / 工程文件优先处理
        if (docs.length) {
          e.stopPropagation();
          (async () => {
            try { for (const f of docs) { await DC.io.importDroppedFile(f); } }
            catch (err) { diag('projects', '导入拖入的工程文件失败：' + errText(err), err); DC.toast('导入工程文件失败：' + errText(err), 'err'); }
          })();
        }
        if (imgs.length) addImages(imgs);
      }
    });
  }

  /* ---------------- 操作历史（C13：右侧停靠面板，不挡编辑） ---------------- */
  let histDock = null;
  function showHistory() {
    if (histDock) { histDock.querySelector('.hist-x').click(); return; }

    histDock = document.createElement('aside');
    histDock.className = 'hist-dock';
    histDock.innerHTML =
      '<div class="hd-head"><b>操作历史</b><span class="hist-n"></span>'
      + '<button class="btn xs ghost hist-x" title="关闭 (Esc)">✕</button></div>'
      + '<input type="text" class="hist-q" placeholder="搜索操作名，比如「阵列」「删除」「粘贴」…" autocomplete="off">'
      + '<div class="hist-box"></div>'
      + '<div class="hist-empty hist-empty2"></div>'
      + (store.historyTrimmed && store.historyTrimmed() ? '<div class="hist-trim">历史已按 24MB 上限裁剪最旧的步骤。</div>' : '');
    document.body.appendChild(histDock);

    let query = '';
    const box = histDock.querySelector('.hist-box');
    const emptyEl = histDock.querySelector('.hist-empty2');
    const search = histDock.querySelector('.hist-q');

    function paint() {
      if (!histDock) return;
      const list = store.historyList();
      histDock.querySelector('.hist-n').textContent = list.length ? '共 ' + list.length + ' 步' : '';
      box.innerHTML = '';
      const q = query.trim().toLowerCase();
      const view = q ? list.filter((h) => String(h.label).toLowerCase().indexOf(q) >= 0) : list;
      emptyEl.textContent = (q && !view.length) ? ('没有匹配「' + query + '」的操作') : '';
      emptyEl.style.display = (q && !view.length) ? 'block' : 'none';
      view.forEach((h) => {
        const row = document.createElement('div');
        row.className = 'hist-row' + (h.current ? ' current' : '');
        const idx = document.createElement('span');
        idx.className = 'hi';
        idx.textContent = h.index;
        const lb = document.createElement('span');
        lb.className = 'hl';
        lb.textContent = h.label;
        row.appendChild(idx);
        row.appendChild(lb);
        if (h.current) {
          const tag = document.createElement('span');
          tag.className = 'hn';
          tag.textContent = '当前';
          row.appendChild(tag);
        }
        row.onclick = () => {
          if (store.gotoHistory(h.index)) {
            DC.app.refreshAll();
            paint();
            DC.toast('已回到第 ' + h.index + ' 步：' + h.label, 'ok');
          }
        };
        box.appendChild(row);
      });
      if (q && view.length) {
        const tip = document.createElement('div');
        tip.className = 'hist-count';
        tip.textContent = '命中 ' + view.length + ' / ' + list.length + ' 步';
        box.appendChild(tip);
      }
      const cur = view.find((h) => h.current);
      if (cur) {
        setTimeout(() => {
          const rows = box.querySelectorAll('.hist-row');
          const i = view.findIndex((h) => h.current);
          if (rows[i]) rows[i].scrollIntoView({ block: 'nearest' });
        }, 30);
      }
    }

    const offHistory = store.listen((evt) => { if (evt === 'history' && histDock) paint(); });
    histDock.querySelector('.hist-x').onclick = () => {
      offHistory();
      if (histDock) { histDock.remove(); histDock = null; }
    };
    search.addEventListener('input', () => { query = search.value; paint(); });
    search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); histDock.querySelector('.hist-x').click(); } e.stopPropagation(); });
    paint();
    setTimeout(() => { try { search.focus(); } catch (e) { /* ignore */ } }, 40);
  }

  /* ---------------- 桌面版集成 ---------------- */
  async function fileFromBase64(name, base64) {
    // 大工程包不要用 atob（会额外占一份字符串内存），交给浏览器异步解码
    const res = await fetch('data:application/octet-stream;base64,' + base64);
    const buf = await res.arrayBuffer();
    return new File([buf], name || 'project.dcproj', { type: 'application/zip' });
  }

  function initDesktop() {
    if (!window.electronAPI) return;
    document.body.classList.add('is-desktop');
    window.electronAPI.onMenu((action, payload) => {
      const map = {
        new: () => newConfigOrProject(),
        import: () => DC.io.importDialog(),
        export: () => DC.io.exportDialog(),
        zip: () => DC.io.exportZip(),
        'save-project': () => DC.io.saveProject(false),
        'save-project-as': () => DC.io.saveProject(true),
        'open-project': () => DC.io.openProject(),
        'open-recent': async () => {
          const r = await window.electronAPI.openRecent(payload);
          if (!r || !r.ok) {
            const msg = '打开失败：' + ((r && r.error) || '未知错误');
            diag('projects', msg);
            DC.toast(msg, 'err');
            return;
          }
          try {
            S.lastProject = r.path;
            if (r.base64) {
              // 新版 .dcproj 是 ZIP，还原成 File 后走统一导入流程
              await DC.io.importProjectFile(await fileFromBase64(r.name, r.base64));
            } else {
              const o = JSON.parse(r.content);
              await DC.io.applyProjectObject(o, r.name);
            }
          } catch (e) {
            const msg = '打开失败：' + errText(e);
            diag('projects', msg, e);
            DC.toast(msg, 'err');
          }
        },
        'open-project-buffer': async (p) => {
          if (!p || !p.base64) return;
          try {
            S.lastProject = p.path || S.lastProject;
            await DC.io.importProjectFile(await fileFromBase64(p.name, p.base64));
          } catch (e) {
            const msg = '打开失败：' + errText(e);
            diag('projects', msg, e);
            DC.toast(msg, 'err');
          }
        },
        'flush-save': async () => {
          // 关窗前先写一份应急草稿：万一 IndexedDB 没写完就被结束，下次可恢复
          try {
            if (S.activeProjectId && S.docs && S.order.length) {
              localStorage.setItem('dcstudio.emergency', JSON.stringify({
                at: Date.now(), projectId: S.activeProjectId,
                docs: S.docs, order: S.order, active: S.active
              }));
            }
          } catch (e) { diag('storage', '关窗应急草稿写入失败', e); }
          try {
            const saved = await DC.saveNow();
            if (S.activeProject && saved === false) {
              const msg = '保存失败，已取消关闭。请检查存储空间后重试';
              diag('storage', msg);
              DC.toast(msg, 'err');
              return;
            }
          } catch (e) {
            if (!e || !e.__dcSaveReported) diag('storage', '关窗前保存失败：' + errText(e), e);
            DC.toast('保存失败，已取消关闭：' + errText(e), 'err');
            return;
          }
          try { if (window.electronAPI.flushDone) await window.electronAPI.flushDone(); }
          catch (e) { diag('desktop', '通知主进程关窗完成失败', e); }
        },
        undo: () => { if (store.undo()) DC.app.refreshAll(); },
        redo: () => { if (store.redo()) DC.app.refreshAll(); },
        copy: copySel,
        paste: pasteClip,
        dup: () => { store.duplicate(S.sel); DC.app.refreshAll(); },
        array: () => DC.ops.arrayDialog(),
        group: groupSelection,
        ungroup: ungroupSelection,
        'select-all': () => { S.sel = store.comps().filter((c) => !c.frozen).map((c) => c.id); R.refreshSelection(); DC.app.refreshAll(); },
        'lock-toggle': () => { const allLocked = S.sel.length && store.selected().every((c) => c.locked); DC.ops.lockSel(!allLocked); },
        freeze: () => { const allFrozen = S.sel.length && store.selected().every((c) => c.frozen); DC.ops.freezeSel(!allFrozen); },
        delete: () => { if (S.sel.length) { store.removeComps(S.sel); DC.app.refreshAll(); } },
        front: () => DC.ops.bringFront(),
        back: () => DC.ops.sendBack(),
        'zoom-in': () => $('btn-zoom-in').click(),
        'zoom-out': () => $('btn-zoom-out').click(),
        'zoom-fit': () => $('btn-zoom-fit').click(),
        'toggle-grid': () => { S.grid = !S.grid; $('chk-grid').checked = S.grid; if (DC.prefs) DC.prefs.set('grid', S.grid); R.draw(); },
        'toggle-snap': () => { S.snap = !S.snap; $('chk-snap').checked = S.snap; if (DC.prefs) DC.prefs.set('snap', S.snap); },
        preview: () => { setPreview(!S.preview); },
        help: () => { if (DC.help) DC.help.toggle(); else helpDialog(); },
        code: () => DC.io.openCodeDialog()
      };
      if (map[action]) map[action](payload);
    });
  }

  /* ---------------- 命令面板（Ctrl+K） ---------------- */
  let cmdkEl = null;
  let cmdkReturnFocus = null;
  function cmdkCommands() {
    const list = [];
    const add = (label, keys, run, keyText) => list.push({ label, keys, run, keyText: keyText || '' });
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
    add('发布检查', 'release audit check', () => { if (DC.audit) DC.audit.releaseWizard(); });
    add('跳转关系图', 'jump graph links', () => { if (DC.audit) DC.audit.jumpGraphDialog(); });
    add('变量与引用管理器', 'variables refs manager', () => { if (DC.vars) DC.vars.managerDialog(); });
    add('组件收藏夹', 'favorites components', () => { if (DC.favorites) DC.favorites.managerDialog(); });
    add('界面模板库', 'ui templates library', () => { if (DC.uiTpl) DC.uiTpl.uiTplDialog(); });
    add('备份全部项目', 'backup export all', () => backupAllProjects());
    add('批量操作中心', 'batch', () => click('btn-batch'), 'Ctrl+B');
    add('项目设置', 'project settings', () => click('btn-project'));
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

  function openCmdk() {
    if (!cmdkEl) cmdkReturnFocus = document.activeElement;
    if (cmdkEl) { cmdkEl.remove(); cmdkEl = null; }
    const wrap = document.createElement('div');
    wrap.className = 'cmdk-root';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', '命令搜索');
    wrap.innerHTML = '<div class="cmdk-box"><input class="cmdk-inp" placeholder="输入命令：添加组件 / 导出 / 模拟 / 阵列…"><div class="cmdk-list"></div><div class="cmdk-foot">↑↓ 选择 · Enter 执行 · Esc 关闭 · Ctrl+K 随时打开</div></div>';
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
      Array.prototype.forEach.call(list.children, (row, i) => {
        row.classList.toggle('on', i === idx);
        if (i === idx && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
      });
    };
    const run = (i) => {
      const c = items[i];
      close();
      if (c) setTimeout(() => { try { c.run(); } catch (e) { DC.toast('执行失败：' + e.message, 'err'); } }, 20);
    };
    const build = () => {
      const q = inp.value.trim().toLowerCase();
      items = cmdkCommands().filter((c) => !q || (c.label + ' ' + c.keys).toLowerCase().indexOf(q) >= 0).slice(0, 40);
      idx = Math.max(0, Math.min(idx, items.length - 1));
      list.innerHTML = '';
      if (!items.length) { list.innerHTML = '<div class="cmdk-empty">没有匹配的命令</div>'; return; }
      items.forEach((c, i) => {
        const row = document.createElement('div');
        row.className = 'cmdk-item' + (i === idx ? ' on' : '');
        const nm = document.createElement('span');
        nm.className = 'cmdk-name';
        nm.textContent = c.label;
        row.appendChild(nm);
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
  DC.cmdk = { open: openCmdk };

  /* ---------------- 版本检查（可选远程清单） ---------------- */
  function verParts(v) { return String(v || '').replace(/^v/i, '').split(/[.\-+]/).map((n) => parseInt(n, 10) || 0); }
  DC.update = {
    current: () => DC.VERSION || '0.0.0',
    async check() {
      const cur = DC.VERSION || '0.0.0';
      let url = '';
      try { url = localStorage.getItem('dc.updateUrl') || ''; }
      catch (e) { diag('update', '读取更新清单地址失败', e); }
      if (!url) {
        DC.modal.open({
          title: '检查更新 · 当前 v' + cur,
          body: (body) => {
            body.appendChild(DC.modal.hint('这是便携版，直接下载新版 ZIP 覆盖即可。'));
            body.appendChild(DC.modal.hint('如需自动检查，把更新清单 URL 写进 localStorage.dc.updateUrl，JSON 格式：{ "version": "2.8.0", "url": "下载页", "notes": "更新内容" }'));
          }
        });
        return;
      }
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const j = await res.json();
        const a = verParts(cur), b = verParts(j.version);
        let newer = false;
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
          const x = a[i] || 0, y = b[i] || 0;
          if (y > x) { newer = true; break; }
          if (y < x) break;
        }
        if (!newer) { DC.toast('已是最新版本 v' + cur, 'ok'); return; }
        DC.modal.open({
          title: '发现新版 v' + j.version,
          body: (body) => {
            body.appendChild(DC.modal.hint('当前 v' + cur + ' → 新版 v' + j.version));
            if (j.notes) {
              const n = document.createElement('div');
              n.className = 'code-note';
              n.style.whiteSpace = 'pre-wrap';
              n.textContent = String(j.notes);
              body.appendChild(n);
            }
          },
          footer: (foot) => {
            if (!j.url) return;
            const go = document.createElement('button');
            go.className = 'btn primary';
            go.textContent = '打开下载页';
            go.onclick = () => { try { window.open(j.url, '_blank'); } catch (e) { diag('update', '打开更新下载页失败', e); } };
            foot.appendChild(go);
          }
        });
      } catch (e) {
        diag('update', '检查更新失败：' + errText(e), e);
        DC.toast('检查更新失败：' + e.message, 'err');
      }
    }
  };

  /* ---------------- 启动 ---------------- */
  /* ---------------- 布局自定义：侧栏拖宽 / 折叠（持久化） ---------------- */
  const LAYOUT_KEY = 'dcstudio.layout';
  let layoutState = { lw: 232, rw: 306, fl: false, fr: false };
  let layoutInited = false;

  function applyLayout() {
    const root = document.documentElement;
    // 折叠时变量按 0 算，把手 calc 定位和 grid 模板保持一致
    root.style.setProperty('--lw', (layoutState.fl ? 0 : layoutState.lw) + 'px');
    root.style.setProperty('--rw', (layoutState.fr ? 0 : layoutState.rw) + 'px');
    document.body.classList.toggle('fold-left', !!layoutState.fl);
    document.body.classList.toggle('fold-right', !!layoutState.fr);
  }
  function saveLayout() {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layoutState)); }
    catch (e) { diag('storage', '保存界面布局失败', e); }
  }

  function initLayout() {
    if (layoutInited) return;
    layoutInited = true;
    try {
      const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}');
      if (Number.isFinite(saved.lw)) layoutState.lw = saved.lw;
      if (Number.isFinite(saved.rw)) layoutState.rw = saved.rw;
      layoutState.fl = !!saved.fl;
      layoutState.fr = !!saved.fr;
    } catch (e) { diag('storage', '读取界面布局失败，使用默认布局', e); }
    applyLayout();

    /* 把手图标：展开时朝内（点击收起），折叠时朝外（点击展开） */
    const paintTabs = () => {
      const fl = $('fold-l'), fr = $('fold-r');
      if (fl) fl.textContent = layoutState.fl ? '›' : '‹';
      if (fr) fr.textContent = layoutState.fr ? '‹' : '›';
    };
    paintTabs();

    /* 拖拽：pointer capture，拖到小于阈值松手直接折叠 */
    const dragSide = (el, side) => {
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        el.setPointerCapture(e.pointerId);
        document.body.classList.add('resizing');
        el.classList.add('active');
        const startX = e.clientX;
        const startW = side === 'l' ? layoutState.lw : layoutState.rw;
        let curW = startW;
        const move = (ev) => {
          const dx = ev.clientX - startX;
          let w = side === 'l' ? startW + dx : startW - dx;
          w = Math.max(120, Math.min(520, w));
          curW = w;
          if (side === 'l') layoutState.lw = w; else layoutState.rw = w;
          applyLayout();
        };
        const up = () => {
          document.body.classList.remove('resizing');
          el.classList.remove('active');
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
          // 拖到很窄 → 吸附折叠；否则保持
          if (curW < 150) {
            if (side === 'l') { layoutState.lw = 232; layoutState.fl = true; }
            else { layoutState.rw = 306; layoutState.fr = true; }
            applyLayout();
            paintTabs();
            DC.toast('已折叠' + (side === 'l' ? '左' : '右') + '栏，点边缘把手或 ' + (side === 'l' ? 'Ctrl+B' : 'Ctrl+Shift+B') + ' 展开', 'ok');
          }
          saveLayout();
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      });
      el.addEventListener('dblclick', () => {
        if (side === 'l') { layoutState.lw = 232; layoutState.fl = false; }
        else { layoutState.rw = 306; layoutState.fr = false; }
        applyLayout(); paintTabs(); saveLayout();
      });
    };
    dragSide($('rz-l'), 'l');
    dragSide($('rz-r'), 'r');

    const toggle = (side) => {
      if (side === 'l') layoutState.fl = !layoutState.fl;
      else layoutState.fr = !layoutState.fr;
      applyLayout();
      paintTabs();
      saveLayout();
    };
    const fl = $('fold-l');
    if (fl) fl.onclick = () => toggle('l');
    const fr = $('fold-r');
    if (fr) fr.onclick = () => toggle('r');
    DC.app.toggleFold = toggle;
    DC.app.focusMode = () => {
      const bothOpen = !layoutState.fl && !layoutState.fr;
      if (bothOpen) {
        if (!layoutState.fl) toggle('l');
        if (!layoutState.fr) toggle('r');
      } else {
        if (layoutState.fl) toggle('l');
        if (layoutState.fr) toggle('r');
      }
    };
  }

  function boot() {
    S.zoom = 1;
    S.grid = DC.prefs ? !!DC.prefs.get('grid') : true;
    S.snap = DC.prefs ? !!DC.prefs.get('snap') : true;
    S.wheelMode = DC.prefs ? DC.prefs.get('wheel') : 'zoom';
    S.scroll = {};
    S.showRef = false;
    S.refOpacity = (() => {
      const v = DC.prefs ? Number(DC.prefs.get('refOpacity')) : NaN;
      return Number.isFinite(v) ? Math.max(0.05, Math.min(1, v)) : 0.55;
    })();

    if (DC.diag) { DC.diag.init(); DC.diag.paintBadge(); }

    R.init();
    DC.interact.init();
    if (DC.guides) DC.guides.init();
    if (DC.tip) DC.tip.init();
    if (DC.findReplace) DC.findReplace.init();
    if (DC.help) DC.help.init();
    DC.layers.init();
    if (DC.sim) DC.sim.init();
    if (DC.runtime) DC.runtime.init();

    DC.presets.load();
    if (DC.prefs) DC.prefs.apply();
    if (DC.prefs) {
      DC.prefs.onChange((k) => {
        S.grid = !!DC.prefs.get('grid');
        S.snap = !!DC.prefs.get('snap');
        S.wheelMode = DC.prefs.get('wheel');
        const cg = $('chk-grid'); if (cg) cg.checked = S.grid;
        const cs = $('chk-snap'); if (cs) cs.checked = S.snap;
        if (DC.interact && DC.interact.setWheelMode) DC.interact.setWheelMode(S.wheelMode);
        // set/patch/reset/import 都会先 emit apply：只在这里画一次，避免重复重绘
        if (k === 'apply') {
          try { R.draw(); } catch (e) { diag('ui', '应用主题后重绘失败', e); }
          if (DC.launcher && DC.launcher.refreshSaveState) DC.launcher.refreshSaveState();
        }
      });
    }
    initLayout();
    if (DC.workspaces) DC.workspaces.init();
    bindUI();
    bindKeys();
    initDesktop();
    renderPalette();
    DC.presets.onChange(() => { try { renderPalette(); } catch (e) { diag('ui', '预设列表刷新失败', e); } });

    S.sel = [];
    DC.inspector.init();
    renderSlotCfg();

    DC.projects.init().then(async () => {
      // 申请持久化存储，避免浏览器在磁盘压力下清理 IndexedDB
      try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); }
      catch (e) { diag('storage', '申请持久化存储失败，IndexedDB 仍可正常使用', e); }
      refreshStorage().catch((e) => diag('storage', '启动时刷新存储用量失败', e));
      // 项目内核已就绪，通知主进程打开命令行传入的 .dcproj
      if (window.electronAPI && window.electronAPI.ready) {
        try {
          const r = window.electronAPI.ready();
          if (r && r.then) r.catch((e) => diag('desktop', '通知主进程渲染器就绪失败', e));
        } catch (e) { diag('desktop', '通知主进程渲染器就绪失败', e); }
      }
      try { keymapSync(); }
      catch (e) { diag('ui', '同步快捷键到主进程失败', e); }
      const restored = await maybeRestoreEmergency().catch((e) => {
        const msg = '应急草稿恢复失败：' + errText(e);
        diag('storage', msg, e);
        DC.toast(msg, 'err');
        return false;
      });
      if (restored) {
        DC.launcher.showEditor();
      } else if (window.__DC_NO_ONBOARD) {
        await DC.launcher.bootstrapTest();
      } else {
        DC.launcher.showLauncher();
      }
      renderSlotCfg();
      DC.app.syncDocSelect();
      DC.app.refreshAll();
      setTimeout(() => { try { $('btn-zoom-fit').click(); } catch (e) {} }, 80);

      /* 首次使用引导 / 异常退出提示 */
      setTimeout(() => {
        try {
          if (window.__DC_NO_ONBOARD) return;
          const crashed = !!(DC.diag && DC.diag.hasCrash());
          const onboarded = localStorage.getItem('dcstudio.onboarded');
          if (!onboarded) showOnboard(crashed);
          else if (crashed) showCrashTip();
        } catch (e) { diag('ui', '首次引导显示失败，不影响编辑器启动', e); }
      }, 520);
    }).catch((e) => {
      const msg = '项目存储初始化失败：' + errText(e);
      diag('storage', msg, e);
      console.error(e);
      if (DC.toast) DC.toast(msg, 'err');
      try { DC.launcher.showLauncher(); }
      catch (err) { diag('ui', '初始化失败后打开启动页失败', err); }
    });

    store.listen((evt) => {
      if (evt === 'sel') DC.app.refreshAll();
      else if (evt === 'doc') DC.app.refreshCanvas();
      else if (evt === 'liveprop') updateStatus();
      else if (evt === 'history') updateStatus();
    });

    window.addEventListener('resize', () => { R.applyZoom(); });
    window.addEventListener('beforeunload', () => {
      try {
        const r = DC.saveNow();
        if (r && r.then) r.catch((e) => { if (!e || !e.__dcSaveReported) reportSaveFailure(e); });
      } catch (e) { reportSaveFailure(e, '关窗前保存失败：'); }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      try {
        const r = DC.saveNow();
        if (r && r.then) r.catch((e) => { if (!e || !e.__dcSaveReported) reportSaveFailure(e, '切换到后台时保存失败：'); });
      } catch (e) { reportSaveFailure(e, '切换到后台时保存失败：'); }
    });

    // 素材异步加载，不阻塞首屏；旧版全局素材归入迁移项目
    DC.assets.onChange(() => { try { renderAssets(); } catch (e) { diag('ui', '素材列表刷新失败', e); } });
    DC.assets.init()
      .then(async () => {
        if (S.migratedProjectId) {
          try { await DC.assets.reassign('legacy', S.migratedProjectId); }
          catch (e) {
            const msg = '旧版素材迁移失败：' + errText(e);
            diag('assets', msg, e);
            DC.toast(msg, 'err');
          }
        }
        renderAssets();
        R.draw();
        // 后台把旧 dataURL 记录迁成 Blob，不阻塞启动
        if (DC.assets.migrateToBlob) setTimeout(() => {
          DC.assets.migrateToBlob().catch((e) => diag('assets', '后台素材 Blob 迁移失败', e));
        }, 2500);
      })
      .catch((e) => {
        const msg = '素材库启动失败：' + errText(e);
        diag('assets', msg, e);
        DC.toast(msg, 'err');
      });

    console.log('%c DragonCore UI Studio ready ', 'background:#ff7a45;color:#fff;padding:2px 6px;border-radius:3px');
  }

  window.addEventListener('DOMContentLoaded', boot);
})();
