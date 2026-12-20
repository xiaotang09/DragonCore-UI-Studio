/* ===========================================================
   selectionbar.js — v1.0.0 选中浮动工具条
   选中 1 个：锚点布局 / 复制 / 删除 / 存为收藏
   选中 ≥2 个：六向对齐 / 等距分布 / 打组 / 复制 / 删除
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});
  let bar = null;

  function $(id) { return document.getElementById(id); }

  function btn(label, title, onClick, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sbar-btn' + (cls ? ' ' + cls : '');
    b.textContent = label;
    b.title = title || label;
    b.onmousedown = (e) => e.preventDefault(); // 不抢画布焦点
    b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(); };
    return b;
  }

  function sep() {
    const s = document.createElement('span');
    s.className = 'sbar-sep';
    return s;
  }

  function currentWorkspace() {
    return (DC.workspaces && DC.workspaces.current) ? DC.workspaces.current() : 'design';
  }

  function refresh() {
    if (!bar) return;
    const S = DC.S, store = DC.store;
    const sel = (S && store && store.selected) ? store.selected() : [];
    const show = sel.length > 0 && currentWorkspace() === 'design' && !S.preview && !S.sim;
    bar.hidden = !show;
    if (!show) return;
    bar.innerHTML = '';
    const label = document.createElement('span');
    label.className = 'sbar-label';
    label.textContent = sel.length === 1 ? sel[0].name : ('已选 ' + sel.length + ' 个');
    bar.appendChild(label);

    if (sel.length >= 2) {
      const doAlign = (kind, name) => {
        const list = store.selected().slice();
        DC.store.pushHistory('对齐分布（' + name + '）');
        if (DC.inspector && DC.inspector.align) DC.inspector.align(list, kind);
        DC.app.refreshAll();
        DC.autosave();
      };
      bar.appendChild(btn('左', '左对齐', () => doAlign('left', '左对齐'), 'sbar-ico'));
      bar.appendChild(btn('横中', '水平居中对齐', () => doAlign('cx', '水平居中'), 'sbar-ico'));
      bar.appendChild(btn('右', '右对齐', () => doAlign('right', '右对齐'), 'sbar-ico'));
      bar.appendChild(btn('顶', '顶对齐', () => doAlign('top', '顶对齐'), 'sbar-ico'));
      bar.appendChild(btn('纵中', '垂直居中对齐', () => doAlign('cy', '垂直居中'), 'sbar-ico'));
      bar.appendChild(btn('底', '底对齐', () => doAlign('bottom', '底对齐'), 'sbar-ico'));
      bar.appendChild(sep());
      bar.appendChild(btn('横等距', '水平等间距分布（≥3 个）', () => doAlign('distx', '水平等距')));
      bar.appendChild(btn('纵等距', '垂直等间距分布（≥3 个）', () => doAlign('disty', '垂直等距')));
      bar.appendChild(sep());
      bar.appendChild(btn('打组', '把选中组件合成一个分组（Ctrl+G）', () => { if (DC.app.groupSelection) DC.app.groupSelection(); }));
    } else {
      bar.appendChild(btn('锚点布局…', '按屏幕九宫格 / 父组件生成分辨率无关的定位公式', () => {
        if (DC.ops && DC.ops.screenAnchorDialog) DC.ops.screenAnchorDialog();
      }));
    }
    bar.appendChild(btn('复制', '原位复制一份（Ctrl+D）', () => { store.duplicate(S.sel); DC.app.refreshAll(); }));
    if (sel.length === 1) {
      bar.appendChild(btn('存为收藏', '把选中组件（含后代与动画）存入组件收藏夹', () => {
        DC.require('favorites').then(() => { if (DC.favorites && DC.favorites.saveSelectedDialog) DC.favorites.saveSelectedDialog(); })
          .catch((e) => DC.toast('收藏模块加载失败：' + e.message, 'err'));
      }));
    }
    bar.appendChild(btn('删除', '删除选中组件（Delete）', () => {
      if (!S.sel.length) return;
      store.removeComps(S.sel);
      DC.app.refreshAll();
    }, 'sbar-danger'));
  }

  function init() {
    if (bar) return;
    const area = document.querySelector('.canvas-area');
    if (!area) return;
    bar = document.createElement('div');
    bar.className = 'sel-bar';
    bar.id = 'sel-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', '选中组件快捷操作');
    bar.hidden = true;
    area.appendChild(bar);
    if (DC.store && DC.store.listen) {
      DC.store.listen((evt) => {
        if (evt === 'sel' || evt === 'all' || evt === 'doc' || evt === 'restore') refresh();
      });
    }
    refresh();
  }

  DC.selbar = { refresh, init };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(init, 0));
  else setTimeout(init, 0);
})();
