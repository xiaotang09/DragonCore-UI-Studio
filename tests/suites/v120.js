/* suite：v1.2.0 —— 匹配客户端标签缩放 / 素材哈希与引用重链 / 回收站 / 重复合并 */
window.DC_TEST.suite('v1.2.0 素材与缩放', async (t) => {
  const { ok, DC, S, store } = t;

  /* ---------- 匹配客户端：数字坐标标签的字号随画布缩放 ---------- */
  {
    const md = DC.templates.blank('缩放标签测试');
    md.match = 'custom'; md.matchCustom = '缩放标签测试';
    md.canvas = { w: 480, h: 270 };
    md.comps = [
      { id: 'L1', name: '普通标签', type: 'label', p: { x: 20, y: 10, width: 50, height: 12, texts: ['测试文字'] }, actions: {}, parent: null },
      { id: 'L2', name: '居中标签', type: 'label', p: { x: 100, y: 20, width: 50, height: 12, texts: ['居中'], center: true }, actions: {}, parent: null }
    ];
    DC.inspector.fitClientApply(md, 960, 540, true);
    const a = md.comps[0].p, b = md.comps[1].p;
    ok('v1.2.0 · 匹配客户端标签字号跟随缩放（保留盒宽 + scale）',
      a.scale === 2 && a.width === 50 && a.height === 12 && a.x === 65 && a.y === 26,
      JSON.stringify({ x: a.x, y: a.y, w: a.width, h: a.height, scale: a.scale }));
    ok('v1.2.0 · 匹配客户端居中标签缩放后视觉居中',
      b.scale === 2 && b.width === 50 && b.x === 200 && b.y === 46,
      JSON.stringify({ x: b.x, y: b.y, w: b.width, scale: b.scale }));
  }

  /* ---------- 素材哈希 / 重命名重链 / 回收站 / 重复合并 ---------- */
  const before = DC.projects.activeId ? DC.projects.activeId() : '';
  const p = await DC.projects.create({ name: 'v120 素材测试' });
  await DC.projects.open(p.id);
  try { await DC.assets.setProject(p.id); } catch (e) { /* ignore */ }
  try {
    await DC.projects.createConfig({ name: 'v120 配置', canvas: { w: 120, h: 80 } });
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const A = '__v120/a.png', B = '__v120/sub/b.png', C = '__v120/copy.png';
    const a = await DC.assets.put({ path: A, dataUrl: png });
    ok('v1.2.0 · 素材写入计算 SHA-256 哈希与字节数', typeof a.hash === 'string' && a.hash.length === 64 && Number(a.bytes) > 0,
      String(a.hash || '').slice(0, 12) + ' / ' + a.bytes);
    const copy = await DC.assets.put({ path: C, dataUrl: png });
    const dupes = DC.assets.duplicates();
    const g = dupes.find((grp) => grp.some((x) => x.path === A) && grp.some((x) => x.path === C));
    ok('v1.2.0 · 相同内容归入重复组', !!g, dupes.length + ' 组');
    const d = store.doc();
    store.transaction(() => {
      const c1 = store.createComp('texture', { x: 1, y: 1, width: 8, height: 8, texture: A });
      c1.name = 'v120引用甲'; d.comps.push(c1);
      const c2 = store.createComp('texture', { x: 2, y: 2, width: 8, height: 8, texture: C });
      c2.name = 'v120引用乙'; d.comps.push(c2);
    }, 'v120 加引用');
    const rn = await DC.assets.rename(A, B);
    const compA = DC.store.doc().comps.find((c) => c.name === 'v120引用甲');
    ok('v1.2.0 · 素材重命名自动重链组件引用', !!DC.assets.get(B) && !DC.assets.get(A) && compA && compA.p.texture === B && rn.changed >= 1,
      (compA && compA.p.texture) + ' / changed=' + rn.changed);
    await DC.assets.trash(B);
    ok('v1.2.0 · 移入回收站后从列表隐藏且可查看', !DC.assets.list().some((x) => x.path === B) && DC.assets.listTrash().some((x) => x.path === B));
    await DC.assets.restore(B);
    ok('v1.2.0 · 回收站恢复素材', DC.assets.list().some((x) => x.path === B) && !DC.assets.listTrash().some((x) => x.path === B));
    const mg = await DC.assets.mergeDuplicates([C], B);
    const compB = DC.store.doc().comps.find((c) => c.name === 'v120引用乙');
    ok('v1.2.0 · 重复合并先重链引用再删除重复项', !!DC.assets.get(B) && !DC.assets.get(C) && compB && compB.p.texture === B && mg.removed === 1,
      JSON.stringify(mg) + ' / ' + (compB && compB.p.texture));
    const undoRes = await DC.assets.undoAssetOp();
    const compBUndo = DC.store.doc().comps.find((c) => c.name === 'v120引用乙');
    ok('v1.2.0 · 素材合并可撤销并恢复引用与重复素材', !!DC.assets.get(C) && compBUndo && compBUndo.p.texture === C && undoRes && undoRes.label.indexOf('合并') >= 0,
      (undoRes && undoRes.label) + ' / ' + (compBUndo && compBUndo.p.texture));
    // 预览默认值持久化（本机偏好）
    const prevPMap = DC.prefs.get('previewVarsByDoc');
    const pmap = Object.assign({}, prevPMap || {});
    pmap[S.active] = { vars: { __v120pv: '预览值' }, player: { '玩家名': '测试者' } };
    DC.prefs.set('previewVarsByDoc', pmap);
    S.simMock = null; S._previewMockDoc = null;
    const dv = DC.render.displayText('{__v120pv}');
    const pn = DC.render.displayText('玩家：方法.玩家名');
    ok('v1.2.0 · 预览默认值持久化并替换占位/玩家方法', dv === '预览值' && pn.indexOf('测试者') >= 0, dv + ' / ' + pn);
    try { DC.prefs.set('previewVarsByDoc', prevPMap === undefined ? {} : prevPMap); } catch (e) { /* ignore */ }
    S.simMock = null; S._previewMockDoc = null;
    await DC.assets.remove(B); await DC.assets.remove(C);
  } catch (e) {
    ok('v1.2.0 · 素材测试执行异常', false, (e && e.stack || String(e)).slice(0, 500));
  } finally {
    try { await DC.assets.removeProject(p.id); } catch (e) { /* ignore */ }
    try {
      if (before) { await DC.projects.open(before); try { await DC.assets.setProject(before); } catch (e) { /* ignore */ } }
      await DC.projects.remove(p.id);
    } catch (e) { /* ignore */ }
  }
});
