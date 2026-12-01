/* suite：簇9 serverPayload 缓存——性能护栏（200 文档×50 组件）+ 编辑后失效 */
window.DC_TEST.suite('性能与缓存', async (t) => {
  const { ok, DC, S, store } = t;
  const dec = new TextDecoder('utf-8');

  // 合成大项目：200 文档 × 50 组件（直接进 S.docs，不走 createConfig 免逐个存盘）
  const docs = {};
  const order = [];
  for (let i = 0; i < 200; i++) {
    const d = DC.templates.blank('大项目_' + i);
    d.comps = [];
    for (let j = 0; j < 50; j++) {
      const c = store.createComp('label', { x: j * 20, y: 0, width: 16, height: 8, texts: ['文本' + j], color: '255,255,255,255' });
      c.name = '组件_' + i + '_' + j;
      d.comps.push(c);
    }
    docs[d.id] = d;
    order.push(d.id);
  }
  const savedDocs = S.docs, savedOrder = S.order, savedActive = S.active, savedSel = S.sel;
  S.docs = docs; S.order = order; S.active = order[0]; S.sel = [];
  if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();

  try {
    const t0 = performance.now();
    const p1 = DC.io.serverPayload();
    const t1 = performance.now();
    const p2 = DC.io.serverPayload();
    const t2 = performance.now();
    const first = t1 - t0, second = t2 - t1;
    ok('性能 · 二次调用走缓存（<30% 首次）', second < Math.max(5, first * 0.3),
      'first=' + first.toFixed(1) + 'ms second=' + second.toFixed(1) + 'ms');
    ok('性能 · 200 文档全在', p1.gui.length === 200, String(p1.gui.length));
    ok('性能 · 缓存内容一致', dec.decode(p1.gui[0].data) === dec.decode(p2.gui[0].data));
    ok('性能 · data 引用复用（省重复编码）', p1.gui[0].data === p2.gui[0].data);

    // 编辑一个组件 → store 事件 → 缓存失效 → 内容更新
    const c0 = docs[order[0]].comps[0];
    store.transaction(() => { c0.p.texts = ['改过了']; }, '簇9 缓存测试');
    const p3 = DC.io.serverPayload();
    ok('性能 · 编辑后缓存失效', dec.decode(p3.gui[0].data).indexOf('改过了') >= 0
      && dec.decode(p3.gui[1].data).indexOf('文本0') >= 0);
  } finally {
    // 恢复现场：假项目不落盘、清撤销栈防污染真项目
    S.docs = savedDocs; S.order = savedOrder; S.active = savedActive; S.sel = savedSel;
    if (DC.store && DC.store.invalidateDocPool) DC.store.invalidateDocPool();
    try { store.resetHistory('簇9 清理'); } catch (e) { /* ignore */ }
    try { DC.app.refreshAll(); } catch (e) { /* ignore */ }
  }
});
