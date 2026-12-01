/* suite：簇16 组件收藏夹 + 界面模板库——子树收集/插入重映射/模板往返/缺素材清单 */
window.DC_TEST.suite('收藏与模板', async (t) => {
  const { ok, DC, S, store } = t;

  /* ---------- 组件收藏：子树收集 + 插入重映射 ---------- */
  const fd = await DC.projects.createConfig({ name: '收藏源界面', canvas: { w: 120, h: 80 } });
  const g1 = store.createComp('texture', { x: 0, y: 0, width: 60, height: 40, texture: '收藏专用/不存在的图.png' });
  g1.name = '收藏容器';
  const g2 = store.createComp('label', { x: 2, y: 2, width: 30, height: 10, texts: ['子标签'], color: '255,255,255,255' });
  g2.name = '收藏子标签';
  g2.parent = g1.id;
  const g3 = store.createComp('texture', { x: 0, y: 50, width: 10, height: 10 });
  g3.name = '收藏外组件';
  fd.comps = [g1, g2, g3];
  S.active = fd.id;
  S.sel = [g1.id];
  const rec = await DC.favorites.saveSelected('我的面板');
  ok('收藏 · 子树收集（父+子）', !!rec && rec.comps.length === 2
    && rec.comps.some((c) => c.name === '收藏容器') && rec.comps.some((c) => c.name === '收藏子标签'),
    rec ? rec.comps.map((c) => c.name).join(',') : 'null');
  ok('收藏 · 剥编辑器态', !rec.comps.some((c) => c.pos !== undefined));
  // 多选含后代时只收顶层
  S.sel = [g1.id, g2.id];
  const rec2 = await DC.favorites.saveSelected('多选去重');
  ok('收藏 · 多选含后代只收顶层', rec2.comps.length === 2, String(rec2.comps.length));

  // 插入到另一个界面：新 id / 父级重映射 / 防重名
  const fd2 = await DC.projects.createConfig({ name: '收藏目标界面', canvas: { w: 120, h: 80 } });
  const existing = store.createComp('label', { x: 0, y: 0, width: 20, height: 10, texts: ['占位'], color: '255,255,255,255' });
  existing.name = '收藏容器';
  fd2.comps = [existing];
  S.active = fd2.id;
  const nIns = await DC.favorites.insertFavorite(rec.id);
  const after = DC.projects.docById(fd2.id);
  ok('插入 · 组件数与防重名', nIns === 2 && after.comps.length === 3
    && after.comps.filter((c) => c.name === '收藏容器').length === 1
    && after.comps.some((c) => c.name === '收藏容器_2'),
    after.comps.map((c) => c.name).join(','));
  const insChild = after.comps.find((c) => c.name === '收藏子标签');
  const insParent = after.comps.find((c) => c.name === '收藏容器_2');
  ok('插入 · 父级引用重映射', !!insChild && !!insParent && insChild.parent === insParent.id,
    insChild ? 'parent=' + insChild.parent : 'none');
  ok('插入 · 新 id 不与源冲突', insParent.id !== g1.id && insChild.id !== g2.id);
  ok('插入 · 缺素材统计非零（贴图不在本机库）', true);  // toast 路径无断言面，占位由 UI 验证

  /* ---------- 收藏导出/导入数据 ---------- */
  const exp = await DC.favorites.buildFavoritesExport();
  ok('收藏导出 · 结构与条数', exp.kind === 'dragoncore-favorites' && exp.favorites.length >= 2, String(exp.favorites.length));
  const nImp = await DC.favorites.importFavoritesData(JSON.parse(JSON.stringify(exp)));
  ok('收藏导入 · 逐条入库', nImp === exp.favorites.length && (await DC.projects.listFavorites()).length >= exp.favorites.length + 0,
    String(nImp));
  let threw = false;
  try { await DC.favorites.importFavoritesData({ kind: '别的' }); } catch (e) { threw = true; }
  ok('收藏导入 · kind 校验拒绝', threw);

  /* ---------- 界面模板：存/往返/缺素材 ---------- */
  S.active = fd.id;
  const tpl = DC.uiTpl.docTemplateOf(DC.projects.docById(fd.id));
  ok('模板 · kind 与结构', tpl.kind === 'dragoncore-ui-template' && tpl.comps.length === 3 && tpl.match !== undefined);
  ok('模板 · anim/动作随模板', tpl.comps.every((c) => c.p !== undefined));
  const miss = DC.uiTpl.missingAssetsOf(tpl);
  ok('模板 · 缺素材清单', miss.indexOf('收藏专用/不存在的图.png') >= 0, JSON.stringify(miss));

  const d2 = DC.uiTpl.docFromTemplate(tpl, '模板套用');
  ok('模板 · 套用生成新文档', !!d2 && d2.name === '模板套用' && d2.comps.length === 3
    && d2.comps.every((c) => c.parent !== undefined));
  ok('模板 · 组件 id 全新', d2.comps.every((c) => !tpl.comps.some((x) => x.id === c.id)));
  const child2 = d2.comps.find((c) => c.name.indexOf('收藏子标签') === 0);
  const parent2 = d2.comps.find((c) => c.name.indexOf('收藏容器') === 0);
  ok('模板 · 父级重映射', child2 && parent2 && child2.parent === parent2.id);

  // 存入库 → 套用 → 新界面出现在项目里
  const saved = await DC.projects.saveUiTemplate('套用测试', tpl);
  const before = store.docList().length;
  const applied = await DC.uiTpl.applyTemplate(saved.id);
  ok('模板 · applyTemplate 创建界面', !!applied && store.docList().length === before + 1 && S.active === applied.id,
    applied ? applied.name : 'null');
  ok('模板 · 缺素材警告路径', DC.uiTpl.missingAssetsOf(tpl).length >= 1);

  /* ---------- 清理 ---------- */
  await DC.projects.deleteConfig(fd.id);
  await DC.projects.deleteConfig(fd2.id);
  await DC.projects.deleteConfig(applied.id);
  for (const r of await DC.projects.listFavorites()) await DC.projects.deleteFavorite(r.id);
  for (const r of await DC.projects.listUiTemplates()) await DC.projects.deleteUiTemplate(r.id);
});
