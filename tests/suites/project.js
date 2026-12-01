/* suite：项目模板元数据 / 项目级撤销 / 快照 */
window.DC_TEST.suite('项目与素材', async (t) => {
  const { ok, DC, store } = t;
  const before = DC.projects.activeId();
  const p = await DC.projects.create({ name: 'Suite项目' });
  await DC.projects.open(p.id);
  const d = await DC.projects.createConfig({ name: 'Suite配置', canvas: { w: 120, h: 80 } });
  d.comps.push(store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 }));
  await DC.projects.saveNow();

  // 模板列表只读元数据，完整内容按需读取
  const tpl = await DC.projects.saveTemplate();
  const list = await DC.projects.listTemplates();
  const meta = list.find((x) => x.id === tpl.id);
  ok('模板列表只含元数据', !!meta && meta.docCount === 1 && !meta.assets && typeof meta.thumb === 'string',
    meta ? ('docs=' + meta.docCount + ' assets=' + (meta.assets ? 'yes' : 'no')) : 'none');
  const full = await DC.projects.getTemplate(tpl.id);
  ok('模板完整数据按需读取', !!full && Array.isArray(full.assets) && !!full.project && full.project.order.length === 1,
    full ? ('assets=' + full.assets.length) : 'none');

  // 项目共享层进主撤销栈
  const proj = DC.projects.active();
  const c0 = JSON.parse(JSON.stringify(proj.constants));
  proj.constants.push({ id: 'suite_k', name: '套件常量', value: '1', mode: 'literal', desc: '' });
  store.pushProjectHistory({ constants: c0 }, '套件撤销');
  store.undo();
  ok('项目共享层撤销', proj.constants.length === c0.length && !proj.constants.some((c) => c.name === '套件常量'),
    proj.constants.length + ' 个常量');

  // 快照
  const snap = await DC.projects.createSnapshot('套件快照');
  const snapMeta = (await DC.projects.listSnapshots(p.id)).find((x) => x.id === snap.id);
  ok('快照列表包含新快照', !!snap && !!snapMeta);
  ok('快照列表只含元数据且默认压缩', !!snapMeta && snapMeta.docCount === 1 && snapMeta.packed === true && snapMeta.data === undefined,
    snapMeta ? ('docs=' + snapMeta.docCount + ' packed=' + snapMeta.packed) : 'none');
  ok('快照数量统计', (await DC.projects.countSnapshots()) >= 1, String(await DC.projects.countSnapshots()));

  // N3 快照对比 + 部分回滚（注意：前面 store.undo() 重建过 S.docs，必须用 docById 取活引用）
  {
    const d3 = DC.projects.docById(d.id);
    const k = store.createComp('texture', { x: 10, y: 10, width: 10, height: 10 });
    k.name = 'N3保留';
    d3.comps.push(k);
    const g = store.createComp('texture', { x: 30, y: 10, width: 10, height: 10 });
    g.name = 'N3将删';
    d3.comps.push(g);
    await DC.projects.saveNow();
    const snap3 = await DC.projects.createSnapshot('N3测试');
    k.p.x = 99;                                   // 快照之后改属性
    store.removeComps([g.id]);                    // 快照之后删除
    const add = store.createComp('label', { x: 50, y: 10, width: 10, height: 10 });
    add.name = 'N3后加';                          // 快照之后新增
    d3.comps.push(add);
    const data3 = await DC.projects.readSnapshotData(snap3.id);
    const diff = DC.projects.diffSnapshot(data3);
    const kinds = diff.map((x) => x.kind).sort().join(',');
    ok('N3 差异齐全', kinds === 'compAdded,compChanged,compRemoved', kinds);
    const n3 = await DC.projects.applyPartialRollback(snap3.id, [
      { kind: 'compChanged', docId: d3.id, compId: k.id },
      { kind: 'compRemoved', docId: d3.id, compId: g.id }
    ]);
    ok('N3 部分回滚执行', n3 === 2, String(n3));
    const dNow = DC.projects.docById(d.id);
    const kNow = dNow.comps.find((c) => c.id === k.id);
    ok('N3 属性还原', !!kNow && kNow.p.x === 10, kNow ? String(kNow.p.x) : 'none');
    ok('N3 删除的组件找回', !!dNow.comps.find((c) => c.id === g.id));
    ok('N3 快照后的新增保留', !!dNow.comps.find((c) => c.id === add.id));
    await DC.projects.removeSnapshot(snap3.id);
    dNow.comps = dNow.comps.filter((c) => c.id !== k.id && c.id !== g.id && c.id !== add.id);
    await DC.projects.saveNow();
  }

  await DC.projects.removeSnapshot(snap.id);
  await DC.projects.removeTemplate(tpl.id);

  // 项目包流式写盘：提供 sink 时不再把条目堆在内存里
  let sunk = 0;
  const streamed = await DC.io.buildProjectFiles(DC.projects.active(), null, async () => { sunk++; });
  ok('项目包可流式导出', streamed.length === 0 && sunk >= 3, sunk + ' 条');

  // 改名：用户自定义匹配保留，自动派生的匹配跟随改名
  // 新建配置取活引用（前面的 store.undo 会重建 S.docs，旧 d 引用已失效）
  const dc = await DC.projects.createConfig({ name: 'Suite改名源', canvas: { w: 120, h: 80 } });
  dc.match = 'custom'; dc.matchCustom = 'shop_.*';
  await DC.projects.renameConfig(dc.id, 'Suite改名一');
  ok('改名保留自定义匹配', DC.projects.docById(dc.id).matchCustom === 'shop_.*', DC.projects.docById(dc.id).matchCustom);
  const liveName = DC.projects.docById(dc.id).name;
  DC.projects.docById(dc.id).matchCustom = liveName;
  await DC.projects.renameConfig(dc.id, 'Suite改名二');
  ok('自动匹配跟随改名', DC.projects.docById(dc.id).matchCustom === 'Suite改名二', DC.projects.docById(dc.id).matchCustom);

  // 删非活动配置不清活动配置的撤销栈
  const dh = await DC.projects.createConfig({ name: 'Suite历史', canvas: { w: 120, h: 80 } });
  const dh2 = await DC.projects.createConfig({ name: 'Suite历史2', canvas: { w: 120, h: 80 } });
  await DC.projects.openConfig(dh.id);
  DC.projects.docById(dh.id).comps.push(store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 }));
  store.pushHistory('套件加组件');
  ok('删非活动配置前可撤销', store.canUndo());
  await DC.projects.deleteConfig(dh2.id);
  ok('删非活动配置保留撤销栈', store.canUndo(), 'canUndo=' + store.canUndo());

  // 素材迁移：先写新记录再删旧，迁移后归属正确且不丢
  await DC.assets.setProject(p.id);
  await DC.assets.put({ path: '__suite_move.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', w: 1, h: 1, font: false, projectId: p.id });
  const pOther = await DC.projects.create({ name: 'Suite迁移目标' });
  const movedN = await DC.assets.reassign(p.id, pOther.id);
  ok('素材迁移计数', movedN >= 1, String(movedN));
  await DC.assets.ensureProject(pOther.id);
  ok('素材迁移后归属目标项目', !!DC.assets.listFor(pOther.id).find((x) => x.path === '__suite_move.png'));
  ok('素材迁移后原项目不持有', !DC.assets.listFor(p.id).find((x) => x.path === '__suite_move.png'));
  await DC.projects.remove(pOther.id);
  await DC.assets.setProject(p.id);

  // 清理并恢复原项目
  const pid = p.id;
  await DC.projects.remove(pid);
  if (before) {
    const reopened = await DC.projects.open(before);
    ok('套件结束恢复原项目', reopened, before);
  }
});
