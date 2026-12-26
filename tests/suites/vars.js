/* suite：簇14 变量与引用管理器——扫描/状态标记/重命名/lint 提醒 */
window.DC_TEST.suite('变量与引用', async (t) => {
  const { ok, DC, S, store } = t;

  const vp = await DC.projects.createConfig({ name: '变量主界面', match: 'hud', canvas: { w: 120, h: 80 } });
  const vd = await DC.projects.createConfig({ name: '变量子界面', canvas: { w: 120, h: 80 } });

  // HUD：open 刷新金币、文本 {金币} 读、动作里 设置变量值 写金币、表达式里 取变量 读血量
  const hud = store.createComp('label', { x: 0, y: 0, width: 40, height: 10, texts: ['§6{金币}'], color: '255,255,255,255' });
  hud.name = '金币显示';
  const btn = store.createComp('texture', { x: 0, y: 12, width: 20, height: 10 });
  btn.name = '加钱按钮';
  btn.actions = { click: "方法.设置变量值('金币', 方法.取变量('金币') + 1);" };
  vp.comps = [hud, btn];
  vp.funcs = { open: "方法.更新变量值('金币');" };

  // 子界面：{金币} 占位 + $任务简写 读，但全项目没写入任务 → 只读没来源
  const sub = store.createComp('label', { x: 0, y: 0, width: 60, height: 10, texts: ['任务：$任务名'], color: '255,255,255,255' });
  sub.name = '任务显示';
  vd.comps = [sub];

  S.active = vp.id;
  DC.app.refreshAll();

  const sc = DC.vars.scanProject();
  ok('变量扫描 · 金币读写刷全齐', !!sc.vars['金币'] && sc.vars['金币'].writes.length === 1
    && sc.vars['金币'].reads.length >= 2 && sc.vars['金币'].refreshes.length === 1,
    JSON.stringify(sc.vars['金币'] ? { w: sc.vars['金币'].writes.length, r: sc.vars['金币'].reads.length, f: sc.vars['金币'].refreshes.length } : null));
  ok('变量扫描 · 金币有来源不告警', !sc.vars['金币'].readNoSource);
  ok('变量扫描 · 任务名只读没来源', !!sc.vars['任务名'] && sc.vars['任务名'].readNoSource === true,
    JSON.stringify(sc.vars['任务名'] ? sc.vars['任务名'].reads.map((r) => r.where) : null));
  ok('变量扫描 · foreach 占位不算变量', !sc.vars['data'] && !sc.vars['index']);
  ok('变量扫描 · 概览统计', DC.vars.stats().total >= 2 && DC.vars.stats().readNoSource >= 1,
    JSON.stringify(DC.vars.stats()));

  /* ---------- lint：只读没来源提醒 ---------- */
  const rep = DC.io.lint(vd);
  ok('lint · 只读没来源提醒', rep.warns.some((w) => w.indexOf('只读不写也不刷新') >= 0), rep.warns.join('|'));

  /* ---------- 重命名：引号实参 + {占位} + $简写 全同步 ---------- */
  const n = DC.vars.renameVar('金币', '铜币');
  ok('重命名 · 替换处数', n >= 3, String(n));
  ok('重命名 · 动作里的调用已换', btn.actions.click.indexOf("设置变量值('铜币'") >= 0 && btn.actions.click.indexOf("取变量('铜币')") >= 0,
    btn.actions.click);
  ok('重命名 · open 刷新已换', vp.funcs.open.indexOf("更新变量值('铜币')") >= 0, vp.funcs.open);
  ok('重命名 · {占位}已换', hud.p.texts[0] === '§6{铜币}', hud.p.texts[0]);
  ok('重命名 · $简写已换', sub.p.texts[0] === '任务：$任务名');  // 任务名没重命名，保持
  // 第二次改名（单独验证 $简写）
  DC.vars.renameVar('任务名', '任务');
  const subLive = DC.projects.docById(vd.id).comps.find((c) => c.name === '任务显示');
  ok('重命名 · $简写改名', subLive.p.texts[0] === '任务：$任务', subLive.p.texts[0]);

  /* ---------- 撤销：重命名是一整个事务（undo 回退最后一个事务；docs 重建后取活引用） ---------- */
  store.undo();
  const subUndo = DC.projects.docById(vd.id).comps.find((c) => c.name === '任务显示');
  ok('重命名 · 一次撤销整体回退', subUndo.p.texts[0] === '任务：$任务名', subUndo.p.texts[0]);
  store.redo();

  /* ---------- 管理器面板冒烟 ---------- */
  DC.vars.managerDialog();
  const vm = document.querySelector('.modal-root .modal');
  ok('面板 · 打开含变量清单', !!vm && vm.textContent.indexOf('变量与引用') >= 0 && vm.textContent.indexOf('铜币') >= 0);
  ok('面板 · 只读没来源标记', !!vm && vm.textContent.indexOf('只读没来源') >= 0);
  DC.modal.close();
  await new Promise((res) => setTimeout(res, 60));

  /* ---------- 可内嵌变量工作台（mount）：搜索 / 快捷重命名 / 引用跳转 ---------- */
  const wsBox = document.createElement('div');
  wsBox.id = 'vars-mount-probe';
  document.body.appendChild(wsBox);
  DC.vars.mount(wsBox);
  const inlineHeads = Array.from(wsBox.querySelectorAll('.vr-head'));
  ok('变量工作台 · 可内嵌挂载（无需弹窗）', inlineHeads.length >= 2, String(inlineHeads.length));
  const searchInp = wsBox ? wsBox.querySelector('.vr-search') : null;
  if (searchInp) { searchInp.value = '铜币'; searchInp.dispatchEvent(new Event('input', { bubbles: true })); }
  const visibleVars = wsBox ? Array.from(wsBox.querySelectorAll('.vr-var')).filter((x) => x.style.display !== 'none').map((x) => x.querySelector('.vr-head b').textContent) : [];
  ok('变量工作台 · 搜索过滤', visibleVars.length === 1 && visibleVars[0] === '铜币', JSON.stringify(visibleVars));
  if (searchInp) { searchInp.value = ''; searchInp.dispatchEvent(new Event('input', { bubbles: true })); }
  const coinHead = wsBox ? Array.from(wsBox.querySelectorAll('.vr-head')).find((h) => h.querySelector('b') && h.querySelector('b').textContent === '铜币') : null;
  ok('变量工作台 · 每个变量有快捷重命名按钮', !!coinHead && !!coinHead.querySelector('.vr-act'));
  if (coinHead) coinHead.click();
  await new Promise((res) => setTimeout(res, 20));
  const inlineRefs = coinHead ? Array.from(coinHead.parentElement.querySelectorAll('.vr-refs .sd-file')) : [];
  const writeRef = inlineRefs[0];
  if (writeRef) writeRef.click();
  await new Promise((res) => setTimeout(res, 60));
  ok('变量工作台 · 点引用直接选中对应组件', DC.S.active === vp.id && DC.S.sel.length >= 1 && !!store.byId(DC.S.sel[0]), 'active=' + DC.S.active + ' / sel=' + DC.S.sel.length);
  wsBox.remove();

  /* ---------- 清理 ---------- */
  await DC.projects.deleteConfig(vd.id);
  await DC.projects.deleteConfig(vp.id);
});
