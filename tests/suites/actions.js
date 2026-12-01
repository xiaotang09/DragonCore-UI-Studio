/* suite：动作面板重构（添加动作引导 / 未知动作键防丢 / 共享常用条 / 空脚本提示 / 焦点切换防旧面板） */
window.DC_TEST.suite('动作面板重构', async (t) => {
  const { ok, DC, S, store, wait } = t;

  document.body.classList.add('view-editor');
  S.view = 'editor';

  /* 焦点在脚本文本框时切换选中组件：面板必须立即重建到新组件（改错对象回归） */
  const d1 = DC.templates.blank('焦点切换甲');
  d1.comps = [{ id: 'FA1', name: '甲按钮', type: 'texture', p: { x: 10, y: 10, width: 60, height: 20 }, actions: { click: "方法.消息('甲');" }, parent: null }];
  S.docs[d1.id] = d1; S.order.push(d1.id); S.active = d1.id; S.sel = ['FA1'];
  DC.app.refreshAll(); DC.inspector.render(); await wait(30);
  const ta1 = document.querySelector('#inspector .actions-editor .code-assist textarea');
  ok('焦点切换 · 甲面板渲染', !!ta1 && ta1.value.indexOf("'甲'") >= 0, ta1 ? ta1.value.slice(0, 30) : 'null');
  if (ta1) { ta1.focus(); await wait(10); }

  const d2 = DC.templates.blank('焦点切换乙');
  d2.comps = [{ id: 'FB1', name: '乙按钮', type: 'texture', p: { x: 10, y: 10, width: 60, height: 20 }, actions: { click: "方法.消息('乙');" }, parent: null }];
  S.docs[d2.id] = d2; S.order.push(d2.id); S.active = d2.id; S.sel = ['FB1'];
  DC.app.refreshAll(); await wait(30);
  const ta2 = document.querySelector('#inspector .actions-editor .code-assist textarea');
  ok('焦点切换 · 聚焦时切组件面板立即更新', !!ta2 && ta2.value.indexOf("'乙'") >= 0, ta2 ? ta2.value.slice(0, 30) : 'null');
  try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) { /* ignore */ }

  /* 导入的未知动作键：select 显示为自定义项、脚本不丢 */
  const du = DC.templates.blank('未知动作键');
  du.comps = [{ id: 'UK1', name: '键按钮', type: 'texture', p: { x: 0, y: 0, width: 10, height: 10 }, actions: { my_custom_evt: "方法.消息('保留');" }, parent: null }];
  S.docs[du.id] = du; S.order.push(du.id); S.active = du.id; S.sel = ['UK1'];
  DC.app.refreshAll(); DC.inspector.render(); await wait(30);
  const usel = document.querySelector('#inspector .actions-editor .action-row select');
  ok('未知键 · select 有值不空白', !!usel && usel.value === 'my_custom_evt', usel ? usel.value : 'null');
  ok('未知键 · 脚本保留', du.comps[0].actions.my_custom_evt === "方法.消息('保留');", du.comps[0].actions.my_custom_evt);

  /* 添加动作：引导弹窗选事件键，不再盲目创建 */
  const keyCount0 = Object.keys(du.comps[0].actions).length;
  const addBtn = Array.from(document.querySelectorAll('#inspector .actions-editor button')).find((b) => b.textContent === '+ 添加动作');
  ok('添加动作 · 入口存在', !!addBtn);
  if (addBtn) {
    addBtn.click(); await wait(20);
    const createBtn = Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent === '创建空脚本');
    ok('添加动作 · 引导弹窗（选事件）', !!createBtn);
    if (createBtn) { createBtn.click(); await wait(20); }
  }
  ok('添加动作 · 事件键已创建', Object.keys(du.comps[0].actions).length === keyCount0 + 1,
    JSON.stringify(Object.keys(du.comps[0].actions)));

  /* 常用条共享（不随行数重复）与空脚本提示 */
  ok('常用条 · 仅一套', document.querySelectorAll('#inspector .actions-editor .act-quick').length === 1,
    document.querySelectorAll('#inspector .actions-editor .act-quick').length + ' 套');
  const hints = Array.from(document.querySelectorAll('#inspector .actions-editor .act-empty-hint'));
  ok('空脚本 · 有提示行', hints.some((x) => x.style.display !== 'none'),
    hints.map((x) => x.style.display || 'show').join(','));

  /* 清理，不影响后续 suite */
  [d1, d2, du].forEach((d) => { delete S.docs[d.id]; S.order = S.order.filter((x) => x !== d.id); });
  S.sel = []; S.active = S.order[0] || null;
  try { DC.modal.close(); } catch (e) { /* ignore */ }
  DC.app.refreshAll();
});

/* suite：颜色体系（isColor 范围校验 / RGBA-Hex 互转 / 贴图纯色入口 / 屏幕取色按钮 / 多选颜色） */
window.DC_TEST.suite('颜色体系', async (t) => {
  const { ok, DC, S, store, wait } = t;

  ok('isColor · 合法 RGB/RGBA', DC.assets.isColor('255,255,255') === true && DC.assets.isColor('255,255,255,255') === true
    && DC.assets.isColor('10, 20, 30') === true, 'true');
  ok('isColor · 越界值拒绝', DC.assets.isColor('256,0,0') === false && DC.assets.isColor('10,20,30,300') === false
    && DC.assets.isColor('999,999,999') === false, 'false');
  ok('isColor · 路径拒绝', DC.assets.isColor('textures/x.png') === false && DC.assets.isColor('') === false, 'false');

  const I = DC.inspector;
  ok('RGBA↔Hex 互转', I.rgbaFromHex('#ff7a45', 128) === '255,122,69,128' && I.hexFromRgba('255,122,69,255') === '#ff7a45',
    I.rgbaFromHex('#ff7a45', 128) + '/' + I.hexFromRgba('255,122,69,255'));
  ok('alphaOf · 缺省 255 / 越界 clamp', I.alphaOf('10,20,30') === 255 && I.alphaOf('10,20,30,999') === 255, 'ok');

  /* 贴图字段：纯色按钮 → 调色盘 → 应用写回 R,G,B,A */
  const d = DC.templates.blank('纯色贴图测试');
  d.comps = [{ id: 'SC1', name: '色块件', type: 'texture', p: { x: 0, y: 0, width: 20, height: 20 }, actions: {}, parent: null }];
  S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = ['SC1'];
  DC.app.refreshAll(); DC.inspector.render(); await wait(30);
  const solidBtn = Array.from(document.querySelectorAll('#inspector button')).find((b) => b.textContent === '纯色');
  ok('纯色 · 贴图字段有入口', !!solidBtn);
  if (solidBtn) {
    solidBtn.click(); await wait(20);
    const title = (document.querySelector('#modal-root .modal-head h3') || {}).textContent || '';
    ok('纯色 · 打开调色盘', title.indexOf('纯色') >= 0, title);
    ok('纯色 · 调色盘带屏幕取色按钮', !!Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent === '屏幕取色'));
    const apply = Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent === '应用');
    if (apply) { apply.click(); await wait(20); }
    ok('纯色 · 应用写回 R,G,B,A', /^\d{1,3},\d{1,3},\d{1,3},\d{1,3}$/.test(String(d.comps[0].p.texture)),
      String(d.comps[0].p.texture));
  }

  /* 多选面板：颜色有调色盘入口 */
  const d2 = DC.templates.blank('多选颜色测试');
  d2.comps = [
    { id: 'MC1', name: '文1', type: 'label', p: { x: 0, y: 0, width: 40, height: 10, texts: ['a'] }, actions: {}, parent: null },
    { id: 'MC2', name: '文2', type: 'label', p: { x: 60, y: 0, width: 40, height: 10, texts: ['b'] }, actions: {}, parent: null }
  ];
  S.docs[d2.id] = d2; S.order.push(d2.id); S.active = d2.id; S.sel = ['MC1', 'MC2'];
  DC.app.refreshAll(); DC.inspector.render(); await wait(30);
  const csw = document.querySelector('#inspector .color-swatch-btn');
  ok('多选 · 颜色调色盘入口', !!csw);
  if (csw) {
    csw.click(); await wait(20);
    const title = (document.querySelector('#modal-root .modal-head h3') || {}).textContent || '';
    ok('多选 · 批量调色盘打开', title.indexOf('批量文字色') >= 0, title);
    try { DC.modal.close(); } catch (e) { /* ignore */ }
  }

  delete S.docs[d.id]; S.order = S.order.filter((x) => x !== d.id);
  delete S.docs[d2.id]; S.order = S.order.filter((x) => x !== d2.id);
  S.sel = []; S.active = S.order[0] || null;
  DC.app.refreshAll();
});

/* suite：评审回归（目录插入路径 / 撞键合并） */
window.DC_TEST.suite('动作评审回归', async (t) => {
  const { ok, DC, S, store, wait } = t;

  document.body.classList.add('view-editor');
  S.view = 'editor';

  /* 「创建并从目录插入…」主路径：不抛错、目录弹窗必须出现 */
  const d = DC.templates.blank('目录插入回归');
  d.comps = [{ id: 'RI1', name: '插入按钮', type: 'texture', p: { x: 0, y: 0, width: 20, height: 20 }, actions: {}, parent: null }];
  S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = ['RI1'];
  DC.app.refreshAll(); DC.inspector.render(); await wait(30);
  const addBtn = Array.from(document.querySelectorAll('#inspector .actions-editor button')).find((b) => b.textContent === '+ 添加动作');
  addBtn.click(); await wait(20);
  const withCat = Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent === '创建并从目录插入…');
  ok('评审 · 主按钮存在', !!withCat);
  if (withCat) {
    withCat.click(); await wait(120);
    const catShown = document.querySelectorAll('#modal-root .act-cat').length > 0;
    ok('评审 · 创建并从目录插入后目录出现', catShown, document.querySelectorAll('#modal-root .modal-head h3').length + ' 弹窗');
    try { DC.modal.close(); } catch (e) { /* ignore */ }
    await wait(60);
  }

  /* 未知键改名撞键：脚本按行合并不覆盖 */
  const d2 = DC.templates.blank('撞键合并回归');
  d2.comps = [{ id: 'RK1', name: '撞键按钮', type: 'texture', p: { x: 0, y: 0, width: 20, height: 20 }, actions: { click: "方法.消息('甲');", my_evt: "方法.消息('乙');" }, parent: null }];
  S.docs[d2.id] = d2; S.order.push(d2.id); S.active = d2.id; S.sel = ['RK1'];
  DC.app.refreshAll(); DC.inspector.render(); await wait(30);
  const rows = Array.from(document.querySelectorAll('#inspector .actions-editor .action-row select'));
  const customSel = rows.find((s) => s.value === 'my_evt');
  ok('评审 · 自定义键行存在', !!customSel);
  if (customSel) {
    customSel.value = 'click';
    customSel.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(30);
    const merged = String(d2.comps[0].actions.click);
    ok('评审 · 撞键按行合并不覆盖', merged.indexOf("方法.消息('甲');") >= 0 && merged.indexOf("方法.消息('乙');") >= 0, merged.replace(/\n/g, ' ⏎ ').slice(0, 60));
    ok('评审 · 旧键已移除', !('my_evt' in d2.comps[0].actions), JSON.stringify(Object.keys(d2.comps[0].actions)));
  }

  [d, d2].forEach((x) => { delete S.docs[x.id]; S.order = S.order.filter((id) => id !== x.id); });
  S.sel = []; S.active = S.order[0] || null;
  try { DC.modal.close(); } catch (e) { /* ignore */ }
  DC.app.refreshAll();
});
