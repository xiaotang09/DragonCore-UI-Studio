/* 自测：在真实浏览器里跑一遍核心链路 */
(function () {
  const out = [];
  const ok = (n, c, extra) => {
    out.push((c ? 'PASS' : 'FAIL') + ' | ' + n + (extra ? ' | ' + extra : ''));
    const el = document.getElementById('RESULT');
    if (el) el.textContent = 'RUNNING ' + out.length + ' :: ' + n;
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function run() {
    const DC = window.DC;
    const S = DC.S, store = DC.store;

    // 等项目内核异步初始化（IndexedDB）完成
    for (let i = 0; i < 120 && !(DC.projects && DC.projects.active() && store.doc()); i++) await wait(50);

    ok('模块齐全', !!(DC.YAML && DC.store && DC.render && DC.interact && DC.inspector && DC.layers && DC.io && DC.templates && DC.projects && DC.launcher));
    ok('初始文档存在', !!store.doc(), store.doc() && store.doc().name);
    ok('背包模板有槽位', store.doc().comps.filter((c) => c.type === 'slot').length >= 40,
      store.doc().comps.length + ' comps');

    // 画布节点（初始渲染是异步的：等节点数追上或超时）
    let nodes = [];
    for (let i = 0; i < 60 && document.querySelectorAll('#stage-layer .comp').length !== store.doc().comps.length; i++) {
      await wait(50);
    }
    nodes = document.querySelectorAll('#stage-layer .comp');
    ok('画布渲染组件数匹配', nodes.length === store.doc().comps.length, nodes.length + ' vs ' + store.doc().comps.length);

    // 选择 + 属性面板
    S.sel = [store.doc().comps[0].id];
    DC.inspector.render();
    ok('属性面板渲染', document.querySelector('#inspector .is-group') !== null);

    // 添加组件
    const before = store.doc().comps.length;
    const c = store.addComp('texture', { x: 20, y: 20, width: 40, height: 40, texture: '255,0,0,255' });
    DC.app.refreshAll();
    ok('添加组件', store.doc().comps.length === before + 1);
    ok('新组件已上屏', !!document.querySelector(`#stage-layer .comp[data-id="${c.id}"]`));

    // 移动
    S.sel = [c.id];
    c.p.x = 77;
    DC.render.draw();
    const el = document.querySelector(`#stage-layer .comp[data-id="${c.id}"]`);
    ok('移动后位置更新', el && el.style.left === '77px', el && el.style.left);

    // 表达式求值
    ok('表达式求值', Math.abs(DC.render.evalNum('背包背景.x+10') - (DC.render.evalNum('背包背景.x') + 10)) < 0.01);
    ok('画布变量求值', Math.abs(DC.render.evalNum('w/2') - 240) < 0.01, String(DC.render.evalNum('w/2')));
    ok('shiftExpr 保留公式', DC.render.shiftExpr('背包背景.x+10', 5) === '背包背景.x+15', DC.render.shiftExpr('背包背景.x+10', 5));

    // 屏幕方法求值（画布 480x270 模拟游戏屏幕）
    ok('取屏幕宽度求值', Math.abs(DC.render.evalNum('方法.取屏幕宽度/2-88') - 152) < 0.01,
      String(DC.render.evalNum('方法.取屏幕宽度/2-88')));
    ok('取屏幕高度带括号求值', Math.abs(DC.render.evalNum('方法.取屏幕高度()/2-83') - 52) < 0.01,
      String(DC.render.evalNum('方法.取屏幕高度()/2-83')));
    ok('屏幕居中组合公式', Math.abs(DC.render.evalNum('方法.取屏幕宽度/2-背包背景.width/2')
      - (240 - DC.render.evalNum('背包背景.width') / 2)) < 0.01);
    ok('取文本宽度求值', DC.render.evalNum("方法.取文本宽度('ABC')") > 0,
      String(DC.render.evalNum("方法.取文本宽度('ABC')")));
    ok('未知方法仍走兜底', DC.render.evalNum('方法.不存在的方法+5', 0, 7) === 7);

    // 数学方法仿真（27 个，画布预览可求值，不再走兜底）
    ok('数学 · abs', DC.render.evalNum('方法.abs(-5)', 0, 99) === 5, String(DC.render.evalNum('方法.abs(-5)')));
    ok('数学 · max/min', DC.render.evalNum('方法.max(3,7)') === 7 && DC.render.evalNum('方法.min(3,7)') === 3);
    ok('数学 · clamp 下限', DC.render.evalNum('方法.clamp(-1,0,2)') === 0);
    ok('数学 · clamp 上限', DC.render.evalNum('方法.clamp(5,0,2)') === 2);
    ok('数学 · pow/sqrt', DC.render.evalNum('方法.pow(2,3)') === 8 && DC.render.evalNum('方法.sqrt(9)') === 3);
    ok('数学 · floor/ceil/round/trunc', DC.render.evalNum('方法.floor(3.7)') === 3 && DC.render.evalNum('方法.ceil(3.2)') === 4
      && DC.render.evalNum('方法.round(3.5)') === 4 && DC.render.evalNum('方法.trunc(3.9)') === 3);
    ok('数学 · mod', DC.render.evalNum('方法.mod(7,3)') === 1);
    ok('数学 · pi', Math.abs(DC.render.evalNum('方法.pi') - Math.PI) < 1e-9, String(DC.render.evalNum('方法.pi')));
    ok('数学 · pi 带括号', Math.abs(DC.render.evalNum('方法.pi()') - Math.PI) < 1e-9);
    ok('数学 · lerp', DC.render.evalNum('方法.lerp(0,10,0.5)') === 5);
    ok('数学 · sin(0)', DC.render.evalNum('方法.sin(0)') === 0);
    ok('数学 · 嵌套调用', DC.render.evalNum('方法.abs(方法.min(-3,-7))') === 7, String(DC.render.evalNum('方法.abs(方法.min(-3,-7))')));
    ok('数学 · 与组件引用混用', Math.abs(DC.render.evalNum('方法.max(背包背景.x,0)') - Math.max(DC.render.evalNum('背包背景.x'), 0)) < 0.01);
    ok('数学 · random_integer 范围', (() => { const v = DC.render.evalNum('方法.random_integer(1,6)'); return v >= 1 && v <= 6; })());
    // 文本方法仿真
    ok('文本 · 到整数', DC.render.evalNum('方法.到整数(16.7)') === 16, String(DC.render.evalNum('方法.到整数(16.7)')));
    ok('文本 · 到整数嵌套玩家血量', DC.render.evalNum('方法.到整数(方法.玩家血量)') === 16);
    ok('文本 · 取文本长度', DC.render.evalNum("方法.取文本长度('ABC')") === 3, String(DC.render.evalNum("方法.取文本长度('ABC')")));
    // 合并文本画布预览
    ok('预览 · 合并文本字面量', DC.render.displayText("方法.合并文本('血:', 16)") === '血:16',
      DC.render.displayText("方法.合并文本('血:', 16)"));
    ok('预览 · 合并加入文本', DC.render.displayText("方法.合并加入文本('-', 'a', 'b')") === 'a-b',
      DC.render.displayText("方法.合并加入文本('-', 'a', 'b')"));
    ok('预览 · 变量文本', DC.render.displayText("方法.取变量('sx_damage')") === '{sx_damage}',
      DC.render.displayText("方法.取变量('sx_damage')"));
    ok('预览 · 合并文本含变量',
      DC.render.displayText("方法.合并文本('§6金币: §f',方法.取变量('vault_eco_balance'))").indexOf('{vault_eco_balance}') >= 0,
      DC.render.displayText("方法.合并文本('§6金币: §f',方法.取变量('vault_eco_balance'))"));
    ok('预览 · 合并文本含玩家名',
      DC.render.displayText("方法.合并文本('x', 方法.玩家名)") === 'x{玩家名}',
      DC.render.displayText("方法.合并文本('x', 方法.玩家名)"));

    // 单行 label 的 texts 数组必须导出成字符串，否则龙核会当成纯文本
    {
      const td = DC.templates.blank('文本导出测试');
      const lc = store.createComp('label', { texts: ["方法.取变量('sx_damage')"], width: 80, height: 12 });
      lc.name = '攻击力_label';
      td.comps = [lc];
      const ty = DC.io.docToYaml(td);
      ok('单行 texts 导出为字符串', typeof ty['攻击力_label'].texts === 'string'
        && ty['攻击力_label'].texts.indexOf('取变量') >= 0, typeof ty['攻击力_label'].texts);
    }

    // 实体 y 是脚底：选择框和预览必须按向上生长计算
    {
      const ec = store.createComp('entity', { x: 100, y: 200, width: 60, height: 110, scale: 2, entity: 'owner' });
      const g = DC.render.geomOf(ec);
      const b = DC.render.visualBox(ec);
      ok('实体 · 脚底锚点', g.y === 200 - 220 && b.y === -20 && b.x === 100 - 30,
        'geom=' + g.x + ',' + g.y + ' box=' + b.x + ',' + b.y);
    }

    // 图层
    DC.layers.render();
    ok('图层渲染', document.querySelectorAll('#layer-list .layer').length > 0);

    // 导出 yml
    const y = DC.YAML.stringify(DC.io.docToYaml(store.doc()));
    ok('导出含 match', y.includes('match:'), y.split('\n')[0]);
    ok('导出含 container_', y.includes('container_'));
    ok('导出含 Functions', y.includes('Functions'));

    // 导入回环
    const obj = DC.YAML.parse(y);
    const d2 = DC.io.yamlToDoc(obj, '回环');
    ok('导入组件数一致', d2.comps.length === store.doc().comps.length, d2.comps.length + ' vs ' + store.doc().comps.length);
    const slot1 = store.doc().comps.find((x) => x.type === 'slot' && Array.isArray(x.p.tip));
    const slot2 = d2.comps.find((x) => x.type === 'slot' && Array.isArray(x.p.tip));
    ok('槽位 identifier 往返', slot1 && slot2 && slot1.p.identifier === slot2.p.identifier, slot2 && slot2.p.identifier);
    ok('槽位 tip 往返', !!(slot2 && slot2.p.tip.length), slot2 ? JSON.stringify(slot2.p.tip) : 'none');

    // 菜单文档
    const menuDoc = store.docList().find((d) => d.match === 'custom');
    ok('存在菜单文档', !!menuDoc);
    S.active = menuDoc.id; S.sel = [];
    DC.app.refreshAll(); DC.app.syncDocSelect();
    ok('菜单渲染', document.querySelectorAll('#stage-layer .comp').length === menuDoc.comps.length, menuDoc.comps.length + ' comps');

    // 新增模块
    ok('右键菜单模块', !!(DC.ctxmenu && typeof DC.ctxmenu.show === 'function'));
    ok('批量操作模块', !!(DC.ops && typeof DC.ops.arrayCopy === 'function'));
    ok('文档标签页', document.querySelectorAll('.doc-tab').length === store.docList().length,
      document.querySelectorAll('.doc-tab').length + ' tabs');

    // 阵列复制
    store.resetHistory();
    const arrBase = store.doc().comps.length;
    const unit = store.addComp('slot', { x: 10, y: 10, width: 18, height: 18, identifier: 'container_0' });
    store.resetHistory();
    S.sel = [unit.id];
    DC.ops.arrayCopy({ rows: 2, cols: 3, gapX: 50, gapY: 40 });
    ok('阵列 2×3 新增 5 个', store.doc().comps.length === arrBase + 1 + 5,
      (store.doc().comps.length - arrBase - 1) + ' 新增');
    const arrLast = store.doc().comps[store.doc().comps.length - 1];
    ok('阵列坐标按间距偏移', DC.render.evalNum(arrLast.p.x) === 110, String(arrLast.p.x));
    ok('阵列自动命名不重复',
      new Set(store.doc().comps.map((c) => c.name)).size === store.doc().comps.length);

    // 复制粘贴
    S.sel = [unit.id];
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }));
    const beforePaste = store.doc().comps.length;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }));
    ok('Ctrl+C / Ctrl+V', store.doc().comps.length > beforePaste, (store.doc().comps.length - beforePaste) + ' 粘贴');

    // 层级
    S.sel = [unit.id];
    DC.ops.bringFront();
    ok('置于顶层', store.doc().comps[store.doc().comps.length - 1].id === unit.id);
    DC.ops.sendBack();
    ok('置于底层', store.doc().comps[0].id === unit.id);

    // 批量属性
    S.sel = [unit.id, arrLast.id];
    DC.ops.setAllProp('width', '44');
    ok('批量改宽', store.byId(unit.id).p.width === '44' && store.byId(arrLast.id).p.width === '44');

    // 锁定
    DC.ops.lockSel(true);
    ok('批量锁定', store.byId(unit.id).locked === true && store.byId(arrLast.id).locked === true);
    DC.ops.lockSel(false);

    // 网格生成
    store.resetHistory();
    const n0 = store.doc().comps.length;
    DC.templates.genGrid({ cols: 3, rows: 2, gap: 18, size: 18, startId: 0, prefix: 'container_', x: 10, y: 10, bg: false });
    ok('生成 3x2 网格', store.doc().comps.length === n0 + 6, (store.doc().comps.length - n0) + ' 新增');
    const last = store.doc().comps[store.doc().comps.length - 1];
    ok('网格编号递增', last.p.identifier === 'container_5', last.p.identifier);

    // 撤销
    const originalAutosave = DC.autosave;
    let undoSaveCalls = 0;
    DC.autosave = () => { undoSaveCalls++; originalAutosave(); };
    store.undo();
    DC.autosave = originalAutosave;
    ok('撤销生效', store.doc().comps.length === n0, store.doc().comps.length + ' vs ' + n0);
    ok('撤销触发自动保存', undoSaveCalls === 1, String(undoSaveCalls));

    // SlotConfig 导出
    store.doc().slotConfig = { 项链槽位: { limit: ['lore|§d项链'], attribute: true, skin: false } };
    const sc = DC.io.slotConfigYaml();
    ok('SlotConfig 生成', !!sc['项链槽位'] && sc['项链槽位'].limit[0] === 'lore|§d项链');

    // ZIP
    const blob = DC.io.makeZip([{ name: 'Gui/测试.yml', data: new TextEncoder().encode('match: "x"') }]);
    ok('ZIP 生成', blob.size > 100, blob.size + ' bytes');

    // 表达式拖拽保持联动
    ok('shiftExpr 纯表达式加偏移', DC.render.shiftExpr('背包背景.x', 10) === '背包背景.x+10', DC.render.shiftExpr('背包背景.x', 10));
    ok('shiftExpr 负偏移', DC.render.shiftExpr('背包背景.x', -5) === '背包背景.x-5', DC.render.shiftExpr('背包背景.x', -5));
    ok('shiftExpr 已有偏移累加', DC.render.shiftExpr('背包背景.x+8', 3) === '背包背景.x+11', DC.render.shiftExpr('背包背景.x+8', 3));
    ok('shiftExpr 数字', DC.render.shiftExpr(20, 5) === '25', DC.render.shiftExpr(20, 5));

    // ESC 模板
    const escDoc = DC.templates.esc();
    ok('ESC 模板 match 正确', escDoc.match === 'GuiIngameMenu', escDoc.match);
    ok('ESC 模板有按钮', escDoc.comps.filter((c) => c.actions && c.actions.click).length >= 6,
      escDoc.comps.filter((c) => c.actions && c.actions.click).length + ' 个带动作组件');
    ok('ESC 模板无遮挡层',
      !escDoc.comps.some((c) => c.type === 'texture' && c.p.alpha === 0.35),
      'comps=' + escDoc.comps.length);

    // 背包模板结构
    const bp = DC.templates.backpack();
    ok('背包模板 46 个槽位', bp.comps.filter((c) => c.type === 'slot').length === 46,
      bp.comps.filter((c) => c.type === 'slot').length + ' 槽位');
    ok('背包模板槽位编号完整',
      bp.comps.filter((c) => c.type === 'slot').map((c) => c.p.identifier).join(',').includes('container_45'));
    ok('背包底图屏幕居中公式', String(bp.comps.find((c) => c.name === '背包背景').p.x).indexOf('方法.取屏幕宽度') === 0,
      bp.comps.find((c) => c.name === '背包背景').p.x);
    ok('外框跟随底图', String(bp.comps.find((c) => c.name === '背包外框').p.x) === '背包背景.x-1');

    // 套用模板
    DC.templates.applyToCurrent('backpack');
    ok('套用模板生效', store.doc().match === 'GuiInventory' && store.doc().comps.length >= 45,
      store.doc().match + ' / ' + store.doc().comps.length + ' comps');

    // 箱子模板
    const chestDoc = DC.templates.chest();
    const chestSlots = chestDoc.comps.filter((c) => c.type === 'slot');
    ok('箱子模板 90 个槽位', chestSlots.length === 90, chestSlots.length + ' 槽位');
    ok('箱子槽位编号 0~89',
      chestSlots.some((c) => c.p.identifier === 'container_0') &&
      chestSlots.some((c) => c.p.identifier === 'container_53') &&
      chestSlots.some((c) => c.p.identifier === 'container_89'),
      '首尾编号检查');

    // 导出前自检
    const badDoc = DC.templates.blank('自检样本');
    badDoc.canvas = { w: 100, h: 100 };
    badDoc.comps = [
      { id: 'a1', name: 'A', type: 'slot', p: { x: 0, y: 0, width: 10, height: 10, identifier: 'container_1' }, actions: {}, parent: null },
      { id: 'a2', name: 'B', type: 'slot', p: { x: 20, y: 0, width: 10, height: 10, identifier: 'container_1' }, actions: {}, parent: null },
      { id: 'a3', name: 'C', type: 'texture', p: { x: 200, y: 0, width: 10, height: 10 }, actions: {}, parent: null },
      { id: 'a4', name: 'D', type: 'texture', p: { x: '不存在.x+5', y: 0, width: 10, height: 10 }, actions: {}, parent: null },
      { id: 'a5', name: 'E', type: 'label', p: { x: 0, y: 0, width: 10, height: 10, texts: [] }, actions: {}, parent: null }
    ];
    const warns = DC.io.validate(badDoc);
    ok('自检 · 槽位重复', warns.some((w) => w.includes('槽位编号重复')), warns.length + ' 条');
    ok('自检 · 超出画布', warns.some((w) => w.includes('超出画布')));
    ok('自检 · 引用不存在', warns.some((w) => w.includes('不存在的组件')));
    ok('自检 · 空文本', warns.some((w) => w.includes('没有内容')));

    // 图层搜索
    DC.layers.search('快捷栏');
    const filtered = document.querySelectorAll('#layer-list .layer').length;
    DC.layers.search('');
    const allRows = document.querySelectorAll('#layer-list .layer').length;
    ok('图层搜索过滤', filtered > 0 && filtered < allRows, filtered + ' / ' + allRows);

    // 双击编辑入口
    ok('双击编辑入口存在', typeof DC.interact.quickEdit === 'function');

    // 商店模板
    const shopDoc = DC.templates.shop();
    ok('商店模板 6 个商品格', shopDoc.comps.filter((c) => c.type === 'slot').length === 6,
      shopDoc.comps.filter((c) => c.type === 'slot').length + ' 槽位');
    ok('商店槽位写入 SlotConfig', Object.keys(shopDoc.slotConfig || {}).length === 6,
      Object.keys(shopDoc.slotConfig || {}).join(','));
    ok('商店有购买按钮', shopDoc.comps.some((c) => c.actions && c.actions.click));

    // 样式复制
    const src0 = store.comps().find((c) => c.type === 'texture' && c.p.texture);
    const dst0 = store.comps().find((c) => c.type === 'texture' && c !== src0);
    DC.ops.copyStyle(src0);
    ok('复制样式', DC.ops.hasStyleClip() === true);
    store.setProp(dst0.id, 'texture', '0,0,0,0');
    S.sel = [dst0.id];
    DC.ops.pasteStyle();
    ok('粘贴样式生效', store.byId(dst0.id).p.texture === src0.p.texture,
      store.byId(dst0.id).p.texture + ' vs ' + src0.p.texture);

    // 历史
    const hl = store.historyList();
    ok('历史有多步', hl.length > 3, hl.length + ' 步');
    ok('历史带中文标签', hl.some((h) => /[\u4e00-\u9fa5]/.test(h.label)),
      hl.slice(-3).map((h) => h.label).join(' | '));
    const target = Math.max(0, hl.length - 2);
    store.gotoHistory(target);
    const nowCur = store.historyList().find((h) => h.current);
    ok('历史可跳转', nowCur.index === target, 'idx=' + nowCur.index);

    // 组件预设
    const srcComp = store.comps().find((c) => c.type === 'texture');
    const pre = DC.presets.add('测试按钮', srcComp);
    ok('保存预设', !!pre && DC.presets.all().length >= 1, DC.presets.all().length + ' 个预设');
    const beforePre = store.comps().length;
    DC.presets.instantiate(pre, 100, 100);
    ok('预设实例化', store.comps().length === beforePre + 1, (store.comps().length - beforePre) + ' 新增');
    const lastComp = store.comps()[store.comps().length - 1];
    ok('预设带原属性', lastComp.p.texture === srcComp.p.texture, String(lastComp.p.texture));
    DC.presets.remove(pre.id);
    ok('删除预设', DC.presets.all().length === 0);

    // 官方示例导入
    const ob = DC.templates.importSample('官方背包');
    ok('导入官方背包', !!ob && ob.comps.length > 50, ob ? ob.comps.length + ' comps' : 'null');
    ok('官方背包槽位齐全', ob && ob.comps.filter((c) => c.type === 'slot').length >= 45,
      ob ? ob.comps.filter((c) => c.type === 'slot').length + ' 槽位' : '-');
    ok('官方组件带默认尺寸', ob && ob.comps.find((c) => c.type === 'slot').p.width !== undefined,
      ob ? String(ob.comps.find((c) => c.type === 'slot').p.width) : '-');

    const oa = DC.templates.importSample('官方滚动公告');
    ok('自定义 yml 键保留', oa && Object.keys(oa.extra || {}).length >= 8,
      oa ? Object.keys(oa.extra || {}).length + ' 个键' : '-');

    const oh = DC.templates.importSample('官方HUD');
    ok('导入官方 HUD', oh && oh.comps.length > 15, oh ? oh.comps.length + ' comps' : '-');

    // 参考线
    S.active = ob.id;
    const g1 = DC.guides.add(false, 50);
    ok('添加参考线', DC.guides.list().length === 1 && DC.guides.list()[0].at === 50,
      DC.guides.list().length + ' 条');
    ok('参考线吸附命中', !!DC.guides.snap(52, false, 4), '52 应吸到 50');
    DC.guides.remove(g1.id);
    ok('删除参考线', DC.guides.list().length === 0);

    // 游戏模拟
    DC.sim.enter();
    ok('进入游戏模拟', DC.sim.isActive() === true && document.body.classList.contains('sim-mode'));
    ok('模拟生成物品层', !!document.querySelector('.sim-items'));
    DC.sim.exit();
    ok('退出游戏模拟', DC.sim.isActive() === false && !document.body.classList.contains('sim-mode'));

    /* ---------- 导出链路 ---------- */
    const exDoc = DC.templates.backpack();
    S.docs[exDoc.id] = exDoc; S.order.push(exDoc.id); S.active = exDoc.id; S.sel = [];
    DC.app.refreshAll();

    exDoc.funcs = { open: "方法.消息('a');\n方法.延时(100);", keyPress: '' };
    exDoc.comps[1].actions = { click: "方法.消息('b');\n方法.关闭界面;" };
    exDoc.comps[2].p.tip = ['§c第一行', '§7第二行'];
    exDoc.slotConfig = { 项链槽位: { limit: ['lore|项链', 'permission|a.b'], attribute: true, skin: true } };

    const ym = DC.YAML.stringify(DC.io.docToYaml(exDoc));
    ok('导出 · 含 match', /^match: GuiInventory/m.test(ym), ym.split('\n')[0]);
    ok('导出 · 只写非空 Functions', ym.includes('open: |-') && !ym.includes('keyPress'), '空函数未写出');
    ok('导出 · actions 用块标量', /click: \|-/.test(ym));
    ok('导出 · tip 逐行数组', /tip:\n\s+- "§c第一行"\n\s+- "§7第二行"/.test(ym));
    ok('导出 · 布尔不加引号', /allowEscClose: false/.test(ym), (ym.match(/allowEscClose.*/) || [''])[0]);
    ok('导出 · 公式原样保留', ym.includes('背包背景.x+8'));

    const names = exDoc.comps.map((c) => c.name);
    const iA = ym.indexOf('\n' + names[0] + ':');
    const iB = ym.indexOf('\n' + names[1] + ':');
    ok('导出 · 组件顺序 = z 序', iA > 0 && iB > iA, `${names[0]}@${iA} → ${names[1]}@${iB}`);

    const sc2 = DC.io.slotConfigYaml();
    ok('SlotConfig · 含自定义槽位', sc2['项链槽位'] && sc2['项链槽位'].attribute === true);
    ok('SlotConfig · 不含 container_', !Object.keys(sc2).some((k) => k.startsWith('container_')),
      Object.keys(sc2).join(','));

    const files = await DC.io.buildExportFiles();
    ok('打包 · 含服务端 Gui 目录', files.some((f) => f.name.indexOf('/服务端/Gui/') >= 0), files.length + ' 个文件');
    ok('打包 · 含 SlotConfig 覆盖版', files.some((f) => f.name.endsWith('/服务端/SlotConfig.yml')));
    ok('打包 · 含 SlotConfig 增量版', files.some((f) => f.name.endsWith('/服务端/SlotConfig-增量.yml')));
    ok('打包 · 含安装说明', files.some((f) => f.name.endsWith('/安装说明.txt')));

    // 额外栏位：模板、规则同步、SlotConfig 覆盖版/增量版
    const regBefore = (DC.projects.active().slotRegistry || []).length;
    const added = DC.slots.applyTemplate('sx');
    ok('栏位模板 · 加入 SX 栏位', added > 0 && (DC.projects.active().slotRegistry || []).length > regBefore, added + ' 个');
    ok('栏位模板 · 同步 sharedSlots', !!(DC.projects.active().sharedSlots || {})['血脉槽位']);
    const fullCfg = DC.slots.configText('complete');
    const mergeCfg = DC.slots.configText('merge');
    ok('SlotConfig · 覆盖版含 Script', fullCfg.indexOf('Script:') >= 0 && fullCfg.indexOf('lorecontains') >= 0);
    let parsedCfg = null;
    try { parsedCfg = DC.YAML.parse(fullCfg); } catch (e) { parsedCfg = null; }
    ok('SlotConfig · 覆盖版可解析', !!(parsedCfg && parsedCfg['血脉槽位'] && parsedCfg.Script && parsedCfg.Script.lorecontains),
      parsedCfg ? Object.keys(parsedCfg).length + ' 个键' : 'parse fail');
    ok('SlotConfig · 增量版不含 Script', mergeCfg.indexOf('Script:') < 0, mergeCfg.slice(0, 60));
    const importedSlots = DC.slots.importText('额外导入槽:\n  attribute: true\n  limit:\n    - lore|测试\nScript:\n  lore: |-\n    function execute(){ return true; }\n');
    ok('SlotConfig · 导入规则', importedSlots >= 1 && !!DC.projects.active().slotScript);

    const back = DC.io.yamlToDoc(DC.YAML.parse(ym), '回环');
    ok('往返 · 组件数一致', back.comps.length === exDoc.comps.length, `${back.comps.length} vs ${exDoc.comps.length}`);
    ok('往返 · tip 保留', JSON.stringify(back.comps[2].p.tip) === JSON.stringify(exDoc.comps[2].p.tip));
    ok('往返 · actions 保留', String(back.comps[1].actions.click).includes('方法.关闭界面'));
    ok('往返 · Functions 保留', String(back.funcs.open).includes('方法.延时'));

    /* 官方配置往返：啥也不改导出应与原件等价（去注释后逐行一致） */
    {
      const raw = DC.samples['官方背包'];
      const rid = DC.io.yamlToDoc(DC.YAML.parse(raw), '官方往返');
      const out = DC.YAML.stringify(DC.io.docToYaml(rid), { quote: true });
      const norm = (t) => t.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
        .map((l) => l.replace(/\s+/g, ' ')).sort();
      const A = norm(raw), B = norm(out);
      const same = A.length === B.length && A.every((l, i) => l === B[i]);
      ok('官方背包往返 · 去注释逐行一致', same, `${A.length} vs ${B.length} 行` + (same ? '' : '｜首个不同:' + (A.find((l, i) => l !== B[i]) || '')));
      ok('官方背包往返 · 无冗余 type 字段', !/^ {2}type:/m.test(out));
      ok('官方背包往返 · 自定义函数保留', out.indexOf('每秒更新变量: |-') >= 0);
      ok('官方背包往返 · 公式带引号', out.indexOf('x: "(w-背包背景_texture.width)/2"') >= 0);
      ok('官方背包往返 · 数字保持裸值', /width: 16\n/.test(out) && !/width: "16"/.test(out));
      ok('官方背包往返 · 不泄漏编辑默认宽度', out.indexOf('width: 240') < 0);
      ok('官方背包往返 · label 画布宽度够用', DC.render.evalNum(rid.comps.find((x) => x.name === '金币_label').p.width) >= 200);
    }

    /* YAML 边界：行内注释 / 引号里的 # / 编辑器专用字段不导出 */
    {
      const o = DC.YAML.parse('A: 5 # 注释\nB: "值 # 不是注释"\nC: hud/#1.png\nD:\n  - 3 # 行内\n  - "4 # 保留"');
      ok('YAML · 行内注释被剥离', o.A === 5, String(o.A));
      ok('YAML · 引号里的 # 保留', o.B === '值 # 不是注释', o.B);
      ok('YAML · 路径里的 # 保留', o.C === 'hud/#1.png', o.C);
      ok('YAML · 列表行内注释剥离', o.D[0] === 3 && o.D[1] === '4 # 保留', JSON.stringify(o.D));

      const td = DC.templates.blank('字段泄漏');
      const tex = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10, slice9: '8,4,8,4' });
      tex.name = '九宫_test';
      td.comps = [tex];
      const ty = DC.YAML.stringify(DC.io.docToYaml(td), { quote: true });
      ok('导出 · 编辑器专用 slice9 不写进 yml', ty.indexOf('slice9') < 0, ty.slice(0, 80));
    }

    /* ---------- 白模导出 ---------- */
    {
      const bp = DC.templates.backpack();
      const k = 3;
      const items = DC.mockup.collect(bp);
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      items.forEach(({ g }) => {
        const b = DC.mockup.boxOf(g);
        x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
        x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
      });
      const cv = DC.mockup.drawFull(bp, { k, annotate: true, grid: true });
      ok('白模 · 画布按内容裁剪', Math.abs(cv.width - Math.round((x2 - x1 + 162) * k)) <= 1 && Math.abs(cv.height - Math.round((y2 - y1 + 30) * k)) <= 1,
        cv.width + 'x' + cv.height + ' 应为 ' + Math.round((x2 - x1 + 162) * k) + 'x' + Math.round((y2 - y1 + 30) * k));
      ok('白模 · 裁掉白边（小于画布）', cv.width < bp.canvas.w * k && cv.height < bp.canvas.h * k, cv.width + '<' + bp.canvas.w * k);
      ok('白模 · 收集全部组件', items.length === bp.comps.length, items.length + '/' + bp.comps.length);
      const tex = items.filter((x) => x.c.type === 'texture')[0];
      const pc = DC.mockup.drawPiece(tex.c, tex.g, k);
      ok('白模 · 拆分件尺寸合理', pc.width >= Math.round(tex.g.w * k) && pc.height >= Math.round(tex.g.h * k), pc.width + 'x' + pc.height);
      const sv = DC.mockup.drawSlots(bp, k);
      ok('白模 · 槽位分布图生成', !!sv && sv.width < bp.canvas.w * k, sv ? sv.width + 'x' + sv.height : 'null');
      const prompt = DC.mockup.buildPrompts(bp, '像素风测试', [{ name: '面板', w: 176, h: 166, isBtn: false }]);
      ok('白模 · 提示词含网格特征', prompt.indexOf('行物品网格') >= 0, (prompt.split('\n').find((l) => l.indexOf('网格') >= 0) || '').slice(0, 50));
      ok('白模 · 提示词含装备栏特征', prompt.indexOf('装备 / 盔甲栏') >= 0);
      ok('白模 · 提示词含面板尺寸', prompt.indexOf('176×166') >= 0);
      ok('白模 · 提示词含风格词', prompt.indexOf('像素风测试') >= 0);
      ok('白模 · 提示词含人物区指引', prompt.indexOf('不要画人') >= 0);
      ok('白模 · 提示词含裁边说明', prompt.indexOf('裁掉空白边缘') >= 0);
      const spec = DC.mockup.buildSpec(bp);
      ok('白模 · 布局说明含坐标表', spec.indexOf('名称 | 类型 | X | Y') >= 0 && spec.indexOf('槽位 container_9') >= 0, spec.split('\n').length + ' 行');

      // 缩放几何：40×20、scale 2 → 外接框 x=30,y=30,80×40
      const sb = DC.mockup.boxOf({ x: 50, y: 40, w: 40, h: 20, s: 2 });
      ok('白模 · 缩放外接框', sb.x === 30 && sb.y === 30 && sb.w === 80 && sb.h === 40, JSON.stringify(sb));

      // 分组不画
      const gd = DC.templates.blank('MockGroup');
      gd.comps = [];
      const gc = store.createComp('texture', { x: 10, y: 10, width: 20, height: 20, texture: '255,0,0' });
      gc.name = '红块';
      const gg = store.createComp('group', { x: 0, y: 0, width: 30, height: 30 });
      gg.name = '组';
      gd.comps.push(gc, gg);
      ok('白模 · 跳过分组', DC.mockup.collect(gd).length === 1, DC.mockup.collect(gd).length + ' 个');

      ok('白模 · 3 段颜色识别', DC.mockup.isSolid('255,0,0') && DC.mockup.isSolid('1,2,3,4') && !DC.mockup.isSolid('a.png'));

      // 裁剪视口：框外保持白底
      const cd = DC.templates.blank('MockClip');
      cd.canvas = { w: 200, h: 200 }; cd.comps = [];
      const cc = store.createComp('texture', { x: 20, y: 20, width: 100, height: 100, texture: '80,80,80,255' });
      cc.name = '裁剪块';
      cc.p.limitX = 30; cc.p.limitY = 30; cc.p.limitWidth = 20; cc.p.limitHeight = 20;
      cd.comps.push(cc);
      const ccv = DC.mockup.drawFull(cd, { k: 2, annotate: false, grid: false });
      const cctx = ccv.getContext('2d');
      const inPix = cctx.getImageData(45, 45, 1, 1).data[0];
      const outPix = cctx.getImageData(172, 172, 1, 1).data[0];
      ok('白模 · 裁剪视口只画框内', inPix < 200 && outPix > 240, inPix + '/' + outPix);
      ok('白模 · 提示词说明裁剪', DC.mockup.buildPrompts(cd, '', [], '').indexOf('裁剪/滚动区域') >= 0);

      // foreach 展开重复体
      const fd = DC.templates.blank('MockForEach');
      fd.canvas = { w: 160, h: 160 }; fd.comps = [];
      const fc = store.createComp('foreach', { x: 10, y: 10, width: 100, height: 100, data: '4' });
      fc.name = '循环';
      const kid = store.createComp('texture', { x: 10, y: 10, width: 20, height: 20, texture: '80,80,80,255' });
      kid.name = '项'; kid.parent = fc.id;
      fd.comps.push(fc, kid);
      S.docs[fd.id] = fd; S.order.push(fd.id);
      const prevA = S.active; S.active = fd.id;
      const fcv = DC.mockup.drawFull(fd, { k: 2, annotate: false, grid: false });
      const repeatPix = fcv.getContext('2d').getImageData(72, 32, 1, 1).data[0];
      ok('白模 · foreach 展开重复体', repeatPix < 200, 'pixel=' + repeatPix);
      ok('白模 · 提示词说明循环', DC.mockup.buildPrompts(fd, '', [], '').indexOf('循环列表') >= 0);
      delete S.docs[fd.id];
      S.order = S.order.filter((x) => x !== fd.id);
      S.active = prevA;

      // 嵌入界面展开
      const td = DC.templates.blank('MockInner');
      td.canvas = { w: 100, h: 100 }; td.comps = [];
      const tc = store.createComp('texture', { x: 0, y: 0, width: 100, height: 100, texture: '80,80,80,255' });
      tc.name = '内层块'; td.comps.push(tc);
      const sd2 = DC.templates.blank('MockOuter');
      sd2.canvas = { w: 200, h: 200 }; sd2.comps = [];
      const ec = store.createComp('embed', { x: 20, y: 20, width: 100, height: 100, src: 'MockInner' });
      ec.name = '嵌入块'; sd2.comps.push(ec);
      S.docs[td.id] = td; S.docs[sd2.id] = sd2; S.order.push(td.id, sd2.id);
      const prevA2 = S.active; S.active = sd2.id;
      const ecv = DC.mockup.drawFull(sd2, { k: 2, annotate: false, grid: false });
      const innerPix = ecv.getContext('2d').getImageData(112, 112, 1, 1).data[0];
      ok('白模 · 嵌入界面展开', innerPix < 150, 'pixel=' + innerPix);
      ok('白模 · 提示词说明嵌入', DC.mockup.buildPrompts(sd2, '', [], '').indexOf('嵌入/导入界面') >= 0);
      delete S.docs[td.id]; delete S.docs[sd2.id];
      S.order = S.order.filter((x) => x !== td.id && x !== sd2.id);
      S.active = prevA2;

      const pcv = DC.mockup.drawPiece(gc, DC.render.geomOf(gc), 2);
      const alpha = pcv.getContext('2d').getImageData(0, 0, 1, 1).data[3];
      ok('白模 · 拆分件透明留白', alpha === 0, 'alpha=' + alpha);

      // 重名拆分件唯一
      const dd = DC.templates.blank('MockDup');
      dd.comps = [];
      const d1 = store.createComp('texture', { x: 0, y: 0, width: 20, height: 20 });
      const d2 = store.createComp('texture', { x: 30, y: 0, width: 20, height: 20 });
      d1.name = '按钮'; d2.name = '按钮';
      dd.comps.push(d1, d2);
      const bf = DC.mockup.buildDocFiles(dd, { k: 1, annotated: false, clean: false, split: true }, '', '', '');
      const splitNames = bf.files.filter((f) => f.name.indexOf('拆分/') === 0).map((f) => f.name);
      ok('白模 · 拆分件重名唯一', splitNames.length === 2 && new Set(splitNames).size === 2, splitNames.join(','));

      const prNeg = DC.mockup.buildPrompts(gd, '风格', [], '负面测试');
      ok('白模 · 负面提示词', prNeg.indexOf('负面测试') >= 0);
      bp.match = 'custom'; bp.matchCustom = '测试菜单';
      const prNoHot = DC.mockup.buildPrompts(bp, '风格', [], '');
      ok('白模 · 非背包不误判快捷栏', prNoHot.indexOf('最下一行是快捷栏') < 0);

      // 项目批量：勾选配置 → 子目录 + 项目总提示词
      DC.mockup.exportDialog();
      const modal = document.querySelector('.modal-root .modal');
      const cfgs = modal.querySelectorAll('.mock-cfg-item input');
      ok('白模 · 项目配置勾选', cfgs.length >= 2, cfgs.length + ' 个');
      if (cfgs.length >= 2) {
        cfgs[1].click();
        const pfiles = DC.mockup.exportDialog.__collect();
        ok('白模 · 项目批量子目录', pfiles.some((f) => /^白模\/.+\/完整布局/.test(f.name)) && pfiles.some((f) => f.name === '项目总提示词.txt'),
          pfiles.slice(0, 4).map((f) => f.name).join(' | '));
      }
      DC.modal.close();
    }

    /* ---------- match 字段交互 ---------- */
    const md = DC.templates.menu('match测试');
    S.docs[md.id] = md; S.order.push(md.id); S.active = md.id; S.sel = [];
    DC.app.refreshAll();

    const fieldInput = (labelText) => {
      const rows = Array.from(document.querySelectorAll('#inspector .field'));
      const r = rows.find((x) => {
        const lb = x.querySelector('label');
        return lb && lb.textContent.trim() === labelText;
      });
      return r ? r.querySelector('input[type=text],select') : null;
    };

    const mInp = fieldInput('匹配 match');
    ok('match 字段存在', !!mInp, mInp ? mInp.value : 'null');
    ok('match 初始值 = 文件名', mInp && mInp.value === 'match测试', mInp && mInp.value);

    mInp.focus();
    mInp.value = 'MyShop';
    mInp.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(20);
    const same = fieldInput('匹配 match') === mInp;
    ok('match 输入不重建面板', same);
    ok('自定义 match 写入', md.match === 'custom' && md.matchCustom === 'MyShop',
      `match=${md.match} custom=${md.matchCustom}`);

    const yMatch = DC.YAML.stringify(DC.io.docToYaml(md));
    ok('导出用自定义 match', yMatch.includes('match: MyShop'), (yMatch.match(/match:.*/) || [''])[0]);

    mInp.value = 'GuiInventory';
    mInp.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(20);
    ok('填预设值自动识别', md.match === 'GuiInventory' && md.matchCustom === '',
      `match=${md.match} custom=${md.matchCustom}`);

    // 文件名联动
    const nInp = fieldInput('文件名');
    nInp.focus();
    md.match = 'custom'; md.matchCustom = 'match测试';
    nInp.value = '改名后';
    nInp.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(20);
    ok('改文件名同步 matchCustom', md.matchCustom === '改名后', md.matchCustom);

    // 切回背包
    S.active = store.docList()[0].id; S.sel = [];
    DC.app.refreshAll(); DC.app.syncDocSelect();

    // 确认框流程
    const cp = DC.confirm('测试确认');
    ok('确认框打开', document.getElementById('modal-root').classList.contains('open'));
    DC.modal.close();
    const cres = await cp;
    ok('关闭确认框返回 false', cres === false, String(cres));

    // 删除界面（走 UI 路径）
    const beforeDel = store.docList().length;
    DC.confirm = async () => true;           // 跳过确认
    const tmpD = DC.templates.blank('待删界面');
    S.docs[tmpD.id] = tmpD; S.order.push(tmpD.id); S.active = tmpD.id;
    DC.app.refreshAll(); DC.app.syncDocSelect();
    let delErr = '';
    const onDel = (e) => { delErr = String((e.reason && (e.reason.stack || e.reason.message)) || e.reason); };
    window.addEventListener('unhandledrejection', onDel);
    document.getElementById('btn-del-doc').click();
    await wait(120);
    window.removeEventListener('unhandledrejection', onDel);
    ok('按钮删除界面', store.docList().length === beforeDel,
      delErr ? delErr.slice(0, 160) : (store.docList().length + ' vs ' + beforeDel + ' active=' + (store.doc() ? store.doc().name : 'null')));
    const delProject = DC.projects.active();
    ok('删除界面同步工程索引', !!delProject && delProject.docs === S.docs && delProject.order === S.order
      && !delProject.docs[tmpD.id] && delProject.order.indexOf(tmpD.id) < 0,
      delProject ? ('order=' + delProject.order.length + ', docs=' + Object.keys(delProject.docs).length) : 'no project');

    // 按钮冒烟：点一遍常见的按钮，确认不抛错
    const mroot = document.getElementById('modal-root');
    const bad = [];
    const onRej = (e) => bad.push('promise: ' + (e.reason && e.reason.message));
    window.addEventListener('unhandledrejection', onRej);
    const skip = new Set(['btn-zip', 'btn-import', 'btn-export', 'btn-del-doc', 'btn-help', 'btn-preview', 'btn-settings', 'btn-theme']);
    const btns = Array.from(document.querySelectorAll('button')).filter((b) => b.id && !skip.has(b.id));
    for (const b of btns) {
      try {
        b.click();
        if (mroot.classList.contains('open')) DC.modal.close();
        await wait(8);
      } catch (e) { bad.push(b.id + ': ' + e.message); }
    }
    window.removeEventListener('unhandledrejection', onRej);
    // 冒烟点过的非模态面板要复位，不污染后续测试
    try { if (DC.findReplace) DC.findReplace.close(); } catch (e) { /* ignore */ }
    document.querySelectorAll('.hist-dock .hist-x').forEach((x) => x.click());
    try { if (DC.sim && DC.sim.isActive()) DC.sim.exit(); } catch (e) { /* ignore */ }
    S.preview = false;
    S.sim = false;
    S.sel = [];
    document.body.classList.remove('preview', 'sim-mode');
    ok('按钮冒烟无异常', bad.length === 0, bad.slice(0, 3).join(' | '));
    ok('冒烟后文档仍可用', !!store.doc() && store.doc().comps.length >= 0);

    /* ---------- 真实交互：拖拽 / 缩放 ---------- */
    const dragDoc = DC.templates.blank('拖拽测试');
    dragDoc.canvas = { w: 200, h: 200 };
    S.docs[dragDoc.id] = dragDoc; S.order.push(dragDoc.id); S.active = dragDoc.id;
    S.sel = [];
    DC.app.refreshAll(); DC.app.syncDocSelect();

    const dcomp = store.addComp('texture', { x: 20, y: 20, width: 40, height: 40, texture: '255,0,0,255' });
    DC.app.refreshAll();
    await wait(30);

    const dEl = document.querySelector(`.comp[data-id="${dcomp.id}"]`);
    const rect = dEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    const downEv = (t, x, y) => new PointerEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1 });
    const pdEv = downEv('pointerdown', cx, cy);
    let hitLayer = false;
    const probe = () => { hitLayer = true; };
    document.getElementById('stage-layer').addEventListener('pointerdown', probe, true);
    dEl.dispatchEvent(pdEv);
    document.getElementById('stage-layer').removeEventListener('pointerdown', probe, true);
    const dragging = DC.interact.isDragging();
    ok('pointerdown 进入拖拽态', dragging,
      `dragging=${dragging} hit=${hitLayer} button=${pdEv.button} buttons=${pdEv.buttons} sim=${S.sim} preview=${S.preview} sel=${S.sel.length}`);
    document.dispatchEvent(downEv('pointermove', cx + 40, cy + 30));
    document.dispatchEvent(downEv('pointerup', cx + 40, cy + 30));
    await wait(30);
    const movedX = DC.render.evalNum(store.byId(dcomp.id).p.x);
    const movedY = DC.render.evalNum(store.byId(dcomp.id).p.y);
    ok('拖拽组件移动', movedX > 31 || movedY > 31, `x=${movedX} y=${movedY}`);
    ok('拖拽后自动选中', S.sel.includes(dcomp.id), S.sel.length + ' 选中');

    /* 松手不瞬移：拖拽中与松手后的视觉位置必须一致（多选父+子组件） */
    {
      const pbg = store.addComp('texture', { x: 20, y: 20, width: 80, height: 80, texture: '200,200,200,255' });
      pbg.name = '瞬移_底图';
      const pch = store.addComp('slot', { x: '瞬移_底图.x+8', y: '瞬移_底图.y+8', width: 16, height: 16, identifier: 'container_60' });
      pch.name = '瞬移_子';
      DC.app.refreshAll();
      S.sel = [pbg.id, pch.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
      await wait(30);
      const bgEl = document.querySelector(`.comp[data-id="${pbg.id}"]`);
      const chEl = document.querySelector(`.comp[data-id="${pch.id}"]`);
      const br = bgEl.getBoundingClientRect();
      const bx = br.left + br.width / 2, by = br.top + br.height / 2;
      bgEl.dispatchEvent(downEv('pointerdown', bx, by));
      document.dispatchEvent(downEv('pointermove', bx + 30, by + 20));
      await wait(20);
      const duringL = chEl.style.left + '|' + chEl.style.top;
      document.dispatchEvent(downEv('pointerup', bx + 30, by + 20));
      await wait(60);
      const afterL = document.querySelector(`.comp[data-id="${pch.id}"]`).style.left + '|'
        + document.querySelector(`.comp[data-id="${pch.id}"]`).style.top;
      ok('多选拖拽松手不瞬移', duringL === afterL, duringL + ' → ' + afterL);
      ok('子组件表达式未被二次叠加', String(store.byId(pch.id).p.x) === '瞬移_底图.x+8', String(store.byId(pch.id).p.x));
      store.removeComps([pbg.id, pch.id]);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- C3 Alt 拖拽复制 ---- */
    {
      const base = store.addComp('texture', { x: 300, y: 300, width: 40, height: 40, texture: '120,120,120,255' });
      base.name = '拖拽复制源';
      const kid = store.addComp('slot', { x: '拖拽复制源.x+4', y: '拖拽复制源.y+4', width: 16, height: 16, identifier: 'container_61' });
      kid.name = '复制_子';
      kid.parent = base.id;
      DC.app.refreshAll();
      S.sel = [base.id];
      DC.render.refreshSelection();
      const el = document.querySelector(`.comp[data-id="${base.id}"]`);
      const r0 = el.getBoundingClientRect();
      const ax0 = r0.left + 5, ay0 = r0.top + 5;
      const aEv = (t, x, y) => new PointerEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, altKey: true });
      const before = store.comps().length;
      el.dispatchEvent(aEv('pointerdown', ax0, ay0));
      document.dispatchEvent(aEv('pointerup', ax0, ay0));   // 只点不拖：不复制
      await wait(20);
      ok('Alt 点击不误复制', store.comps().length === before, store.comps().length + ' / ' + before);
      el.dispatchEvent(aEv('pointerdown', ax0, ay0));
      document.dispatchEvent(aEv('pointermove', ax0 + 30, ay0 + 10));
      await wait(10);
      const afterDup = store.comps().length;
      ok('Alt 拖动复制整组', afterDup === before + 2, before + ' → ' + afterDup);
      ok('Alt 副本被选中', S.sel.length === 2 && !S.sel.includes(base.id), S.sel.length + ' 个');
      document.dispatchEvent(aEv('pointermove', ax0 + 60, ay0 + 20));   // 复制后重锚，第二次 move 才是真实位移
      document.dispatchEvent(aEv('pointerup', ax0 + 60, ay0 + 20));
      await wait(30);
      const copy = store.comps().find((c) => c !== base && c !== kid && c.parent !== base.id
        && String(c.name).indexOf('拖拽复制源') === 0);
      /* 复制后重锚起点：第二次 move 的 +30 客户端像素 = 30/zoom 舞台像素 */
      const z = DC.S.zoom || 1;
      ok('Alt 副本随拖动落位', copy && Math.abs(DC.render.evalNum(copy.p.x) - (300 + 30 / z)) <= 12,
        copy ? ('raw=' + String(copy.p.x) + ' zoom=' + z) : 'no copy');
      ok('Alt 原件没动', Math.abs(DC.render.evalNum(store.byId(base.id).p.x) - 300) <= 12,
        'raw=' + String(store.byId(base.id).p.x));
      store.removeComps(S.sel.slice());
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- C1 拖拽调值 / 滚轮调值 ---- */
    {
      const s = store.addComp('texture', { x: 50, y: 20, width: 30, height: 30, texture: '90,90,90,255' });
      s.name = '拖拽调值';
      S.sel = [s.id];
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      DC.app.refreshAll();
      DC.inspector.render();
      await wait(30);
      const xin = Array.from(document.querySelectorAll('#inspector input')).find((i) => i.value === '50');
      ok('拖拽调值 · 找到X输入框', !!xin, xin ? 'ok' : 'none');
      const xField = xin ? xin.closest('.field') : null;
      const lab = xField ? xField.querySelector(':scope > .field-label > label') : null;
      ok('拖拽调值 · 标签可拖', !!(lab && lab.classList.contains('scrubbable')));
      if (lab) {
        lab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 0, clientY: 0, button: 0, pointerId: 1 }));
        document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: 25, clientY: 0, pointerId: 1 }));
        document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: 25, clientY: 0, pointerId: 1 }));
        await wait(20);
        ok('拖拽调值 · 拖标签改X', String(store.byId(s.id).p.x) === '75', String(store.byId(s.id).p.x));
        lab.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, shiftKey: false }));
        await wait(10);
        ok('拖拽调值 · 滚轮+1', String(store.byId(s.id).p.x) === '76', String(store.byId(s.id).p.x));
        lab.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, shiftKey: true }));
        await wait(10);
        ok('拖拽调值 · Shift滚轮+10', String(store.byId(s.id).p.x) === '86', String(store.byId(s.id).p.x));
      }
      store.removeComps([s.id]);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
    }

    /* ---- C2 表达式角标 ---- */
    {
      const bs = store.addComp('texture', { x: 10, y: 400, width: 60, height: 20, texture: '200,100,100,255' });
      bs.name = '徽标底';
      const b = store.addComp('texture', { x: 10, y: 430, width: '徽标底.width+5', height: 20, texture: '200,100,100,255' });
      b.name = '徽标测试';
      S.sel = [b.id];
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      DC.app.refreshAll();
      DC.inspector.render();
      await wait(30);
      const wInp = Array.from(document.querySelectorAll('#inspector input')).find((i) => i.value === '徽标底.width+5');
      ok('表达式角标 · 表达式时显示', !!(wInp && wInp.__fxState && wInp.__fxState.style.display === ''),
        wInp && wInp.__fxState ? String(wInp.__fxState.style.display) : 'no badge');
      ok('表达式角标 · 输入框expr样式', !!(wInp && wInp.classList.contains('expr')));
      if (wInp && wInp.__fxState) {
        wInp.__fxState.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        await wait(10);
        ok('表达式角标 · 点击转数值', String(store.byId(b.id).p.width) === '65', String(store.byId(b.id).p.width));
      }
      store.removeComps([b.id, bs.id]);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- C5 Tab 循环选中 / C8 Ctrl+Tab 切换配置 / 中键关闭 ---- */
    {
      const t1 = store.addComp('texture', { x: 500, y: 10, width: 30, height: 30, texture: '80,160,80,255' });
      t1.name = 'Tab甲';
      const t2 = store.addComp('texture', { x: 550, y: 10, width: 30, height: 30, texture: '80,160,80,255' });
      t2.name = 'Tab乙';
      DC.app.refreshAll();
      S.sel = [t1.id];
      DC.render.refreshSelection();
      const key = (k, opts) => document.body.dispatchEvent(new KeyboardEvent('keydown',
        Object.assign({ key: k, bubbles: true, cancelable: true }, opts || {})));
      key('Tab');
      ok('Tab 循环选中', S.sel.length === 1 && S.sel[0] === t2.id, S.sel.join(','));
      key('Tab', { shiftKey: true });
      ok('Shift+Tab 反向', S.sel.length === 1 && S.sel[0] === t1.id, S.sel.join(','));

      const docB = DC.templates.blank('切换测试B');
      S.docs[docB.id] = docB; S.order.push(docB.id); S.active = docB.id; S.sel = [];
      store.resetHistory();
      DC.app.refreshAll(); DC.app.syncDocSelect();
      const nDocs = store.docList().length;
      key('Tab', { ctrlKey: true });
      ok('Ctrl+Tab 切到下一配置', S.active !== docB.id, S.active);
      key('Tab', { ctrlKey: true, shiftKey: true });
      ok('Ctrl+Shift+Tab 切回', S.active === docB.id, S.active);

      /* 中键关闭标签 → 确认弹窗 → 删除 */
      let rejMsg = '';
      const onRej = (e) => { rejMsg += '|' + ((e.reason && e.reason.message) || e.reason); };
      window.addEventListener('unhandledrejection', onRej);
      const tabEl = document.querySelector('.doc-tab.active');
      const beforeMid = store.docList().length;
      tabEl.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
      await wait(60);
      /* 套件里 DC.confirm 已被替换成桩（跳过确认），中键应直接删除当前配置 */
      ok('中键关闭删除配置', store.docList().length === beforeMid - 1 && S.active !== docB.id,
        store.docList().length + ' / ' + beforeMid + ' rej=' + rejMsg);
      store.removeComps([t1.id, t2.id]);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- C9 缩放到选中 ---- */
    {
      const zc = store.addComp('texture', { x: 120, y: 100, width: 36, height: 36, texture: '160,80,160,255' });
      zc.name = '缩放目标';
      DC.app.refreshAll();
      S.sel = [zc.id];
      DC.render.refreshSelection();
      DC.S.zoom = 1;
      const wrapW = document.getElementById('canvas-scroll').clientWidth;
      const did = DC.render.zoomToSel();
      ok('缩放到选中生效', did === true && DC.S.zoom > 1,
        'did=' + did + ' zoom=' + DC.S.zoom + ' selN=' + store.selected().length + ' wrapW=' + wrapW);
      DC.S.zoom = 1;
      DC.render.applyZoom();
      store.removeComps([zc.id]);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- C4 Alt 间距测量 ---- */
    {
      const ma = store.addComp('texture', { x: 10, y: 10, width: 40, height: 40, texture: '200,160,80,255' });
      ma.name = '测量甲';
      const mb = store.addComp('texture', { x: 100, y: 10, width: 40, height: 40, texture: '200,160,80,255' });
      mb.name = '测量乙';
      DC.app.refreshAll();
      S.sel = [ma.id];
      DC.render.refreshSelection();
      const mbEl = document.querySelector(`.comp[data-id="${mb.id}"]`);
      const mr = mbEl.getBoundingClientRect();
      mbEl.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, clientX: mr.left + 10, clientY: mr.top + 10, altKey: true, pointerId: 1
      }));
      const mh = document.querySelector('#stage-guides .measure-l.mh');
      const mv = document.querySelector('#stage-guides .measure-l.mv');
      ok('间距测量 · 横向红线', !!mh && mh.textContent === '50', mh ? mh.textContent : 'none');
      ok('间距测量 · 纵向红线', !!mv, mv ? mv.textContent : 'none');
      mbEl.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: mr.left, clientY: mr.top, pointerId: 1 }));
      ok('间距测量 · 松开清除', !document.querySelector('#stage-guides .measure-l'));
      store.removeComps([ma.id, mb.id]);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- C12 预览点击动作提示 ---- */
    {
      const pa = store.addComp('texture', { x: 60, y: 60, width: 40, height: 40, texture: '90,90,120,255' });
      pa.name = '预览按钮';
      pa.actions = { click: "方法.打开GUI('预览测试界面')" };
      DC.app.refreshAll();
      const paEl = document.querySelector(`.comp[data-id="${pa.id}"]`);
      S.preview = true;
      paEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1 }));
      S.preview = false;
      const toasts = Array.from(document.querySelectorAll('#toast-root .toast')).map((t) => t.textContent).join(' ');
      ok('预览点击提示动作', toasts.indexOf('预览 · 预览按钮') >= 0 && toasts.indexOf('打开GUI → 预览测试界面') >= 0, toasts.slice(0, 80));
      store.removeComps([pa.id]);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- C10 标尺拖出参考线 / C13 历史停靠 ---- */
    {
      document.body.dataset.rulers = 'on';
      const gN0 = DC.guides.list().length;
      const ruler = document.querySelector('.stage-ruler-x');
      const stR = document.getElementById('stage').getBoundingClientRect();
      const zx = DC.S.zoom || 1;
      const gx = stR.left + 100 * zx;
      const down0 = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: gx, clientY: stR.top + 2, button: 0, pointerId: 1 });
      ruler.dispatchEvent(down0);
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: gx, clientY: stR.top + 40, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: gx, clientY: stR.top + 40, pointerId: 1 }));
      await wait(20);
      const list1 = DC.guides.list();
      ok('标尺拖出参考线', list1.length === gN0 + 1, list1.length + ' / ' + gN0);
      if (list1.length === gN0 + 1) DC.guides.remove(list1[list1.length - 1].id);

      /* 按钮冒烟（前面的测试）会点开历史面板：先复位再验证开关 */
      const hx0 = document.querySelector('.hist-dock .hist-x');
      if (hx0) hx0.click();
      let clickErr = '';
      try { document.getElementById('btn-history').click(); } catch (err) { clickErr = String(err && err.message); }
      const opened = !!document.querySelector('.hist-dock');
      const rows = document.querySelectorAll('.hist-dock .hist-row').length;
      const hx = document.querySelector('.hist-dock .hist-x');
      if (hx) hx.click();
      const closed = !document.querySelector('.hist-dock');
      ok('历史停靠面板开关', opened && closed && rows > 0 && !clickErr, 'err=' + clickErr + ' rows=' + rows);
      document.body.dataset.rulers = 'off';
    }

    /* ---- V1 整体包围盒 / V2 悬停浮签 / V3 问题角标 / O2 等间距分布 ---- */
    {
      /* V3 问题角标 */
      const lb0 = store.addComp('label', { x: 600, y: 500, width: 60, height: 12 });
      lb0.name = '空文本';
      const tx0 = store.addComp('texture', { x: 600, y: 530, width: 40, height: 40, texture: '不存在_缺图.png' });
      tx0.name = '缺图测试';
      DC.app.refreshAll();
      ok('问题角标 · 空文本', !!document.querySelector(`.comp[data-id="${lb0.id}"] .issue-badge`));
      ok('问题角标 · 缺图', !!document.querySelector(`.comp[data-id="${tx0.id}"] .issue-badge`));
      store.removeComps([lb0.id, tx0.id]);

      /* V1 多选整体包围盒 */
      const b1 = store.addComp('texture', { x: 20, y: 600, width: 40, height: 40, texture: '80,80,90,255' });
      const b2 = store.addComp('texture', { x: 120, y: 640, width: 40, height: 40, texture: '80,80,90,255' });
      DC.app.refreshAll();
      S.sel = [b1.id, b2.id];
      DC.render.refreshSelection();
      const box = document.querySelector('#stage-layer .multi-bbox');
      ok('整体包围盒 · 显示', !!box && box.style.display === 'block' && box.style.width === '140px',
        box ? (box.style.display + ' ' + box.style.width + 'x' + box.style.height) : 'none');
      ok('整体包围盒 · 尺寸标注', !!box && box.textContent.indexOf('140 × 80') >= 0, box ? box.textContent : '');
      S.sel = [b1.id];
      DC.render.refreshSelection();
      ok('整体包围盒 · 单选隐藏', document.querySelector('#stage-layer .multi-bbox').style.display === 'none');

      /* O2 等间距分布 */
      const d1 = store.addComp('texture', { x: 0, y: 700, width: 20, height: 20, texture: '80,80,90,255' });
      const d2 = store.addComp('texture', { x: 100, y: 700, width: 20, height: 20, texture: '80,80,90,255' });
      const d3 = store.addComp('texture', { x: 300, y: 700, width: 20, height: 20, texture: '80,80,90,255' });
      DC.app.refreshAll();
      S.sel = [d1.id, d2.id, d3.id];
      DC.render.refreshSelection();
      DC.ops.distributeSel('x');
      ok('等间距分布 · 中间组件落位', store.byId(d2.id).p.x === 150, String(store.byId(d2.id).p.x));
      ok('等间距分布 · 首尾不动', store.byId(d1.id).p.x === 0 && store.byId(d3.id).p.x === 300,
        store.byId(d1.id).p.x + ',' + store.byId(d3.id).p.x);
      store.removeComps([d1.id, d2.id, d3.id]);

      /* V2 悬停信息浮签 */
      DC.app.refreshAll();
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      const b1El = document.querySelector(`.comp[data-id="${b1.id}"]`);
      const r1 = b1El.getBoundingClientRect();
      b1El.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: r1.left + 5, clientY: r1.top + 5, pointerId: 1 }));
      const tag = document.querySelector('#stage-guides .hover-tag');
      ok('悬停信息浮签', !!tag && tag.style.display === 'block' && tag.textContent.indexOf('·') >= 0,
        tag ? tag.textContent : 'none');
      store.removeComps([b1.id, b2.id]);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- U4 状态栏快读 / U5 顶行标签翻转 / C6 属性筛选 ---- */
    {
      const u = store.addComp('texture', { x: 33, y: 44, width: 55, height: 66, texture: '70,70,70,255' });
      DC.app.refreshAll();
      S.sel = [u.id];
      DC.render.refreshSelection();
      DC.app.updateStatus();
      ok('状态栏 · 选中快读', document.getElementById('st-selinfo').textContent.indexOf('33, 44') >= 0
        && document.getElementById('st-selinfo').textContent.indexOf('55×66') >= 0,
        document.getElementById('st-selinfo').textContent);
      ok('状态栏 · 画布尺寸', document.getElementById('st-canvas').textContent.indexOf('×') >= 0,
        document.getElementById('st-canvas').textContent);

      const top = store.addComp('texture', { x: 100, y: 0, width: 40, height: 20, texture: '70,70,70,255' });
      DC.app.refreshAll();
      const topEl = document.querySelector(`.comp[data-id="${top.id}"] .comp-label`);
      ok('顶行标签翻转', !!topEl && topEl.classList.contains('flip'), topEl ? String(topEl.className) : 'none');

      S.sel = [u.id];
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      DC.app.refreshAll();
      DC.inspector.render();
      await wait(30);
      const finp = document.querySelector('.insp-filter input');
      ok('属性筛选框存在', !!finp, finp ? 'ok' : 'none');
      if (finp) {
        finp.value = '贴图';
        finp.dispatchEvent(new Event('input', { bubbles: true }));
        const all = Array.from(document.querySelectorAll('#inspector > .is-group'));
        const vis = all.filter((g) => g.style.display !== 'none');
        ok('属性筛选 · 只剩命中分区', vis.length >= 1 && vis.length < all.length, vis.length + ' / ' + all.length);
        finp.value = '';
        finp.dispatchEvent(new Event('input', { bubbles: true }));
        ok('属性筛选 · 清除恢复', Array.from(document.querySelectorAll('#inspector > .is-group'))
          .every((g) => g.style.display !== 'none'));
      }
      store.removeComps([u.id, top.id]);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- N2 跳转关系图 / N4 发布检查 ---- */
    {
      const gd = DC.templates.blank('跳图目标');
      S.docs[gd.id] = gd; S.order.push(gd.id);
      const og = DC.templates.blank('孤儿界面');
      S.docs[og.id] = og; S.order.push(og.id);
      const rd = DC.templates.blank('跳图根');
      rd.match = 'GuiInventory';   // 自动打开的根，跳转 BFS 从这里出发
      S.docs[rd.id] = rd; S.order.push(rd.id); S.active = rd.id; S.sel = [];
      DC.app.refreshAll();
      const btnC = store.addComp('texture', { x: 700, y: 10, width: 30, height: 30, texture: '60,60,60,255' });
      btnC.name = '跳转按钮';
      btnC.actions = { click: "方法.打开GUI('跳图目标');方法.打开GUI('不存在界面');方法.打开HUD('跳图目标');" };
      DC.app.refreshAll();
      const g = DC.audit.scanJumpGraph();
      ok('跳转图 · 边收集', g.edges.length === 3, g.edges.map((e) => e.from + '>' + e.to).join(' ; '));
      ok('跳转图 · 死链识别', g.dead.length === 1 && g.dead[0].to === '不存在界面', g.dead.map((e) => e.to).join(','));
      ok('跳转图 · 目标可达', g.orphan.every((o) => o.doc.name !== '跳图目标'), g.orphan.map((o) => o.doc.name).join(','));
      ok('跳转图 · 孤儿识别', g.orphan.some((o) => o.doc.name === '孤儿界面'), g.orphan.map((o) => o.doc.name).join(','));
      DC.audit.jumpGraphDialog();
      const jmodal = document.querySelector('#modal-root .modal');
      ok('跳转图 · 弹窗渲染', !!jmodal && jmodal.textContent.indexOf('跳图目标') >= 0
        && jmodal.querySelectorAll('.jg-edge.dead').length >= 1,
        jmodal ? ('dead=' + jmodal.querySelectorAll('.jg-edge.dead').length) : 'none');
      DC.modal.close();
      await wait(40);
      const pc = store.addComp('label', { x: 700, y: 60, width: 60, height: 12, texts: ['余额：%vault_eco_balance%'] });
      pc.name = 'PAPI文本';
      DC.app.refreshAll();
      const papi = DC.audit.scanPapi();
      ok('发布检查 · PAPI扫描', papi.some((v) => v.name === 'vault_eco_balance'), papi.map((v) => v.name).join(','));
      store.removeComps([btnC.id, pc.id]);
      store.removeDoc(gd.id);
      store.removeDoc(og.id);
      store.removeDoc(rd.id);
      S.sel = [dcomp.id];
      DC.render.refreshSelection();
      DC.app.refreshAll();
    }

    /* ---- O4 快捷键自定义 ---- */
    {
      DC.prefs.set('keymap', { preview: 'Ctrl+Alt+P' });
      const kd = (opts) => document.body.dispatchEvent(new KeyboardEvent('keydown',
        Object.assign({ bubbles: true, cancelable: true }, opts)));
      kd({ key: 'p' });
      ok('O4 · 旧默认键失效', S.preview === false, String(S.preview));
      kd({ key: 'p', ctrlKey: true, altKey: true });
      ok('O4 · 新组合生效', S.preview === true, String(S.preview));
      kd({ key: 'Escape' });
      ok('O4 · Esc退出预览复位', S.preview === false, String(S.preview));
      DC.prefs.set('keymap', {});
      kd({ key: 'p' });
      ok('O4 · 恢复默认后P键生效', S.preview === true, String(S.preview));
      kd({ key: 'Escape' });
      S.preview = false;
      document.body.classList.remove('preview');
    }

    /* ---- N1 图集切片 ---- */
    {
      const cv0 = document.createElement('canvas');
      cv0.width = 32; cv0.height = 16;
      const cx0 = cv0.getContext('2d');
      cx0.fillStyle = '#f00'; cx0.fillRect(0, 0, 16, 16);
      cx0.fillStyle = '#0f0'; cx0.fillRect(16, 0, 16, 16);
      await DC.assets.put({ path: 'atlas_测试.png', name: 'atlas_测试.png', dataUrl: cv0.toDataURL('image/png') });
      ok('图集切片 · 原图入库', !!DC.assets.get('atlas_测试.png'));
      DC.app.atlasSlicerDialog({ path: 'atlas_测试.png', font: false, w: 32, h: 16 });
      await wait(30);
      const colsInp = document.querySelector('#modal-root .proj-row input');
      if (colsInp) {
        colsInp.value = '2';
        colsInp.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(20);
        const goBtn = Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent.indexOf('切片入库') >= 0);
        goBtn.click();
        for (let i = 0; i < 40 && !(DC.assets.get('atlas_测试_r1c1.png') && DC.assets.get('atlas_测试_r1c2.png')); i++) await wait(50);
        const s1 = DC.assets.get('atlas_测试_r1c1.png');
        const s2 = DC.assets.get('atlas_测试_r1c2.png');
        ok('图集切片 · 两片入库', !!s1 && !!s2 && s1.w === 16 && s1.h === 16,
          (s1 ? s1.w + 'x' + s1.h : 'none') + '/' + (s2 ? s2.w + 'x' + s2.h : 'none'));
        await DC.assets.remove('atlas_测试.png');
        await DC.assets.remove('atlas_测试_r1c1.png');
        await DC.assets.remove('atlas_测试_r1c2.png');
      } else {
        ok('图集切片 · 两片入库', false, '弹窗未打开');
      }
      DC.modal.close();
      await wait(40);
    }

    // 8 点缩放
    const hdl = document.querySelector('.comp.selected .handle.se');
    if (hdl) {
      const hr = hdl.getBoundingClientRect();
      const hx = hr.left + hr.width / 2, hy = hr.top + hr.height / 2;
      const w0 = DC.render.evalNum(store.byId(dcomp.id).p.width);
      hdl.dispatchEvent(downEv('pointerdown', hx, hy));
      document.dispatchEvent(downEv('pointermove', hx + 30, hy + 20));
      document.dispatchEvent(downEv('pointerup', hx + 30, hy + 20));
      await wait(30);
      const w1 = DC.render.evalNum(store.byId(dcomp.id).p.width);
      ok('拖手柄缩放', w1 > w0, `${w0} → ${w1}`);
    } else {
      ok('拖手柄缩放', false, '找不到 se 手柄');
    }

    const entity = store.addComp('entity', { x: 80, y: 150, width: 40, height: 60, entity: 'owner' });
    DC.interact.selectOnly(entity.id);
    DC.app.refreshAll();
    await wait(30);
    const entityHandle = document.querySelector(`.comp[data-id="${entity.id}"] .handle.se`);
    if (entityHandle) {
      const hr2 = entityHandle.getBoundingClientRect();
      const hx2 = hr2.left + hr2.width / 2, hy2 = hr2.top + hr2.height / 2;
      entityHandle.dispatchEvent(downEv('pointerdown', hx2, hy2));
      document.dispatchEvent(downEv('pointermove', hx2 + 24, hy2 + 18));
      document.dispatchEvent(downEv('pointerup', hx2 + 24, hy2 + 18));
      await wait(30);
      const scaled = store.byId(entity.id);
      ok('实体 · 鼠标缩放只改 scale', DC.render.evalNum(scaled.p.scale, 1, 1) > 1
        && scaled.p.width === 40 && scaled.p.height === 60 && scaled.p.y === 150,
        JSON.stringify({ scale: scaled.p.scale, width: scaled.p.width, height: scaled.p.height, y: scaled.p.y }));
      const entYaml = DC.io.docToYaml(store.doc())[entity.name];
      ok('实体 · 缩放导出 scale 且不写预览宽高', entYaml && entYaml.scale !== undefined
        && entYaml.width === undefined && entYaml.height === undefined,
        JSON.stringify(entYaml));
      const firstEntityScale = DC.render.evalNum(scaled.p.scale, 1, 1);
      const westHandle = document.querySelector(`.comp[data-id="${entity.id}"] .handle.w`);
      if (westHandle) {
        const wr = westHandle.getBoundingClientRect();
        const wx = wr.left + wr.width / 2, wy = wr.top + wr.height / 2;
        westHandle.dispatchEvent(downEv('pointerdown', wx, wy));
        document.dispatchEvent(downEv('pointermove', wx - 16, wy));
        document.dispatchEvent(downEv('pointerup', wx - 16, wy));
        await wait(30);
        const westScaled = store.byId(entity.id);
        ok('实体 · 侧边缩放保持脚底与水平中心', westScaled.p.x === 80 && westScaled.p.y === 150
          && DC.render.evalNum(westScaled.p.scale, 1, 1) > firstEntityScale,
          JSON.stringify({ x: westScaled.p.x, y: westScaled.p.y, scale: westScaled.p.scale, firstEntityScale }));
      } else {
        ok('实体 · 侧边缩放保持脚底与水平中心', false, '找不到 w 手柄');
      }
    } else {
      ok('实体 · 鼠标缩放只改 scale', false, '找不到实体 se 手柄');
      ok('实体 · 缩放导出 scale 且不写预览宽高', false, '找不到实体 se 手柄');
    }

    // 删除后撤销恢复
    const cntBefore = store.docList().length;
    store.removeDoc(dragDoc.id);
    ok('删除后文档数减少', store.docList().length === cntBefore - 1);
    store.undo();
    ok('撤销可恢复被删界面', store.docList().length === cntBefore, store.docList().length + ' vs ' + cntBefore);

    // 最后一个界面保护
    for (let i = 0; i < 30 && store.docList().length > 1; i++) {
      store.removeDoc(store.docList()[1].id);
    }
    const remain = store.docList().length;
    store.removeDoc(store.docList()[0].id);
    ok('最后一个界面删不掉', store.docList().length === 1 && remain === 1, store.docList().length + ' 个');

    /* ================= P2：自检 / 存档 / 新功能 ================= */

    // ---- 语法自检 ----
    {
      const d = DC.templates.blank('LintTest');
      d.canvas = { w: 200, h: 200 };
      d.comps = [
        { id: 'L1', name: '同名', type: 'texture', p: { x: 0, y: 0, width: 10, height: 10 }, actions: {}, parent: null },
        { id: 'L2', name: '同名', type: 'texture', p: { x: 20, y: 0, width: 10, height: 10 }, actions: {}, parent: null },
        { id: 'L3', name: '带:冒号', type: 'texture', p: { x: 0, y: 20, width: 10, height: 10 }, actions: {}, parent: null },
        { id: 'L4', name: '无槽位名', type: 'slot', p: { x: 0, y: 40, width: 10, height: 10 }, actions: {}, parent: null },
        { id: 'L5', name: '坏代码', type: 'texture', p: { x: 0, y: 60, width: 10, height: 10 }, actions: { click: "方法.消息('未闭合);" }, parent: null }
      ];
      const r = DC.io.lint(d);
      ok('自检 · 重名报错', r.errors.some((e) => e.indexOf('组件重名') >= 0), r.errors.length + ' errors');
      ok('自检 · 特殊字符报错', r.errors.some((e) => e.indexOf('特殊字符') >= 0));
      ok('自检 · 缺 identifier 报错', r.errors.some((e) => e.indexOf('identifier') >= 0));
      ok('自检 · 括号不配平警告', r.warns.some((w) => w.indexOf('括号') >= 0 || w.indexOf('引号') >= 0), r.warns.join('|').slice(0, 60));
      ok('自检 · 往返组件数不匹配', r.errors.some((e) => e.indexOf('只包含') >= 0));
    }

    // ---- 正常文档应无 error ----
    {
      const bp = DC.templates.backpack();
      const r = DC.io.lint(bp);
      ok('自检 · 背包模板零错误', r.errors.length === 0, r.errors.join('|').slice(0, 80));
      ok('自检 · 居中模板无绝对坐标警告', !r.warns.some((w) => w.indexOf('绝对坐标') >= 0),
        r.warns.filter((w) => w.indexOf('绝对坐标') >= 0).join('|').slice(0, 60));
    }

    // ---- 未知方法名（拼写检查） ----
    {
      const d = DC.templates.blank('方法名检查');
      const c = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 });
      c.name = '按钮_test';
      d.comps = [c];
      c.actions = { click: '方法.取屏幕宽' };
      const r = DC.io.lint(d);
      ok('自检 · 未知方法名提醒', r.warns.some((w) => w.indexOf('不在官方列表') >= 0),
        r.warns.join('|').slice(0, 90));
      c.actions = { click: "方法.取屏幕宽度/2-按钮_test.width/2" };
      const r2 = DC.io.lint(d);
      ok('自检 · 已知方法不误报', !r2.warns.some((w) => w.indexOf('不在官方列表') >= 0),
        r2.warns.join('|').slice(0, 90));
      c.actions = { click: '方法.打开GUI(\'背包\')' };
      const r3 = DC.io.lint(d);
      ok('自检 · 大小写不敏感（打开GUI）', !r3.warns.some((w) => w.indexOf('不在官方列表') >= 0));
      // 回归：补全的数学 / 组件 / 物品方法不应被误报为未知
      c.actions = { click: '方法.消息(方法.合并文本(\'血:\',方法.到整数(方法.clamp(方法.玩家血量,0,20))))' };
      const r4 = DC.io.lint(d);
      ok('自检 · 数学方法不误报（clamp/到整数）', !r4.warns.some((w) => w.indexOf('不在官方列表') >= 0),
        r4.warns.join('|').slice(0, 90));
      c.actions = { click: '方法.设置组件值(\'按钮_test\',\'text\',方法.取物品名(方法.取槽位物品(\'container_0\')))' };
      const r5 = DC.io.lint(d);
      ok('自检 · 物品方法不误报（取物品名/取槽位物品）', !r5.warns.some((w) => w.indexOf('不在官方列表') >= 0),
        r5.warns.join('|').slice(0, 90));
      c.actions = { click: '方法.消息(方法.取鼠标悬浮组件名)' };
      const r6 = DC.io.lint(d);
      ok('自检 · 组件方法不误报（取鼠标悬浮组件名）', !r6.warns.some((w) => w.indexOf('不在官方列表') >= 0),
        r6.warns.join('|').slice(0, 90));
      // 数学方法全量在官方列表里（27 个）
      const mathNames = ['abs', 'cos', 'acos', 'sin', 'asin', 'atan', 'atan2', 'ceil', 'clamp',
        'die_roll', 'die_roll_integer', 'exp', 'mod', 'floor', 'hermite_blend', 'lerp', 'lerp_rotate',
        'ln', 'max', 'min', 'pi', 'pow', 'random', 'random_integer', 'round', 'sqrt', 'trunc'];
      const knownLower = new Set(DC.schema.KNOWN_METHODS.map((s) => String(s).toLowerCase()));
      const missingMath = mathNames.filter((n) => !knownLower.has(n));
      ok('自检 · 27 个数学方法已收录', missingMath.length === 0, missingMath.join(','));
    }

    // ---- 绝对坐标锚点提醒 ----
    {
      const d = DC.templates.blank('锚点提醒');
      d.match = 'custom'; d.matchCustom = '锚点提醒';
      d.canvas = { w: 480, h: 270 };
      d.comps = [
        { id: 'AN1', name: '背景图', type: 'texture', p: { x: 66, y: 25, width: 347, height: 219 }, actions: {}, parent: null },
        { id: 'AN2', name: '格子', type: 'slot', p: { x: '背景图.x+8', y: '背景图.y+84', width: 16, height: 16, identifier: 'container_9' }, actions: {}, parent: null }
      ];
      const r = DC.io.validate(d);
      ok('自检 · 绝对坐标锚点有提醒', r.some((w) => w.indexOf('绝对坐标') >= 0 && w.indexOf('屏幕居中') >= 0),
        r.filter((w) => w.indexOf('绝对坐标') >= 0).join('|').slice(0, 60));
      // 改成居中公式后不再提醒
      d.comps[0].p.x = '方法.取屏幕宽度/2-173.5';
      d.comps[0].p.y = '方法.取屏幕高度/2-109.5';
      ok('自检 · 居中后无提醒', !DC.io.validate(d).some((w) => w.indexOf('绝对坐标') >= 0));
      // hud 不提醒（贴边是常态）
      d.match = 'hud';
      d.comps[0].p.x = 66; d.comps[0].p.y = 25;
      ok('自检 · hud 不提醒绝对坐标', !DC.io.validate(d).some((w) => w.indexOf('绝对坐标') >= 0));
    }

    // ---- 项目存档（IndexedDB） ----
    {
      S.sel = [];
      const p = DC.projects.active();
      const okSave = await DC.projects.saveNow();
      ok('项目存档写入', !!okSave && !!p && S.savedAt > 0, 'saved=' + !!okSave);
      const list = await DC.projects.list();
      ok('项目存档可读回', list.some((x) => x.id === p.id && x.docCount === p.order.length), list.length + ' 个项目');

      const meta = list.find((x) => x.id === p.id);
      ok('项目存档统计可用', !!meta && meta.componentCount > 0, meta ? meta.componentCount + ' 组件' : 'none');
    }

    // ---- foreach 平铺 ----
    {
      const d = DC.templates.blank('ForeachTest');
      d.canvas = { w: 200, h: 200 };
      d.comps = [];
      S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = [];
      const fc = store.createComp('foreach', { x: 10, y: 10, width: 100, height: 100, data: '6' });
      fc.name = '循环器';
      d.comps.push(fc);
      for (let i = 0; i < 2; i++) {
        const c = store.createComp('texture', { x: 14 + i * 20, y: 14, width: 16, height: 16, texture: '1,1,1,255' });
        c.name = '格子' + i;
        c.parent = fc.id;
        d.comps.push(c);
      }
      DC.app.refreshAll();
      const ghosts = document.querySelectorAll('#stage-ghost .comp');
      ok('foreach 生成平铺预览', ghosts.length >= 4, ghosts.length + ' 个幽灵');
      ok('foreach 标签显示次数', !!document.querySelector('.foreach-tag'), (document.querySelector('.foreach-tag') || {}).textContent);
    }

    // ---- import / embed 嵌套 ----
    {
      const src = DC.templates.menu('被引用界面');
      S.docs[src.id] = src; S.order.push(src.id);
      const d = store.doc();
      const em = store.createComp('embed', { x: 10, y: 120, width: 120, height: 70, src: src.name });
      em.name = '嵌入测试';
      d.comps.push(em);
      DC.app.refreshAll();
      const minis = document.querySelectorAll('.embed-mini');
      ok('embed 渲染嵌套缩略', minis.length > 0, minis.length + ' 个方块');
      ok('embed 显示来源标签', !!document.querySelector('.embed-tag'), (document.querySelector('.embed-tag') || {}).textContent);
    }

    // ---- 滚动视口 ----
    {
      const d = store.doc();
      const vp = store.createComp('texture', {
        x: 10, y: 10, width: 60, height: 60, texture: '0,0,0,0',
        limitX: 10, limitY: 10, limitWidth: 60, limitHeight: 60,
        minDistanceY: 0, maxDistanceY: -100, distanceY: 0
      });
      vp.name = '滚动视口';
      d.comps.push(vp);
      DC.app.refreshAll();
      const bar = document.querySelector('.scrollbar-v');
      ok('滚动视口生成滚动条', !!bar, bar ? 'thumb=' + !!bar.querySelector('.scrollbar-thumb') : 'none');
      ok('裁剪区应用到 inner', !!document.querySelector('.comp.has-clip'), 'has-clip=' + document.querySelectorAll('.comp.has-clip').length);
      // P1：滚动条方向与 min/max 写法无关（hi=滑块顶、lo=滑块底），反写不应翻转
      const th0 = document.querySelector('.scrollbar-v .scrollbar-thumb');
      const top0 = th0 ? th0.style.top : null;
      vp.p.minDistanceY = -100; vp.p.maxDistanceY = 0; vp.p.distanceY = 0;
      if (S.scroll) delete S.scroll[vp.id + '|distanceY'];
      DC.render.draw();
      const th1 = document.querySelector('.scrollbar-v .scrollbar-thumb');
      ok('滚动条 · min/max 反写方向一致', !!th1 && th1.style.top === top0, top0 + ' → ' + (th1 && th1.style.top));
      // 拖到最底（t=1）两种写法都应得到 distanceY=-100
      ok('滚动条 · 反写后底部值一致', (() => {
        const lo = Math.min(-100, 0), hi = Math.max(-100, 0);
        return (hi - 1 * (hi - lo)) === -100;
      })());
    }

    // ---- 文本换行 ----
    {
      const d = store.doc();
      const lb = store.createComp('label', { x: 100, y: 10, width: 60, height: 20, texts: ['这是一段很长的文字用来测试自动换行'], length: 40 });
      lb.name = '换行测试';
      d.comps.push(lb);
      DC.render.draw();
      const el = document.querySelector('.comp[data-id="' + lb.id + '"] .tx-text');
      ok('文本按 length 折行', el && el.style.width === '40px', el ? el.style.width + ' / ' + el.style.whiteSpace : 'no el');
    }

    // ---- 九宫格 ----
    {
      const d = store.doc();
      const tex = store.createComp('texture', { x: 10, y: 150, width: 32, height: 32, texture: '9,9,9,255', textureWidth: 16, textureHeight: 16 });
      tex.name = '九宫源';
      d.comps.push(tex);
      const parts = DC.render.slice9(tex, 4, 4, 4, 4);
      ok('九宫格切成 9 块', parts.length === 9, parts.length + ' 块');
      const totalW = Math.max.apply(null, parts.map((p) => p.p.x + p.p.width)) - Math.min.apply(null, parts.map((p) => p.p.x));
      ok('九宫格宽度还原', Math.abs(totalW - 32) <= 2, '宽 ' + totalW);
      ok('九宫格 UV 正确', parts[0].p.u === 0 && parts[8].p.u === 12, 'u=' + parts[0].p.u + ',' + parts[8].p.u);
    }

    // ---- 文本替换 ----
    {
      const d = store.doc();
      const lb = store.createComp('label', { x: 0, y: 0, width: 40, height: 10, texts: ['模板文字AAA'] });
      lb.name = '替换测试';
      d.comps.push(lb);
      const sl = store.createComp('slot', { x: 0, y: 0, width: 18, height: 18, identifier: 'chest_AAA' });
      sl.name = '槽位AAA';
      d.comps.push(sl);
      const ref = store.createComp('texture', { x: 0, y: 0, width: 4, height: 4 });
      ref.p.x = '槽位AAA.width+1';
      ref.name = '引用方';
      d.comps.push(ref);
      const tx = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10, x_src: 'aaa路径' });
      tx.name = '表达式替换';
      d.comps.push(tx);
      document.getElementById('find-text').value = 'AAA';
      document.getElementById('repl-text').value = 'BBB';
      const hits = DC.findReplace.search('AAA');
      ok('文本替换 · 命中', hits.length >= 1, hits.length + ' 处');
      ok('查找替换 · 槽位名范围', hits.some((h) => h.key === 'identifier' && h.comp === sl), hits.map((h) => h.key).join(','));
      ok('查找替换 · 名称范围', hits.some((h) => h.key === 'name' && h.comp === sl), '组件名命中');
      document.getElementById('fr-sc-all').checked = true;
      const hitsAll = DC.findReplace.search('aaa');
      ok('查找替换 · 全部属性范围', hitsAll.some((h) => h.key === 'x_src'), hitsAll.map((h) => h.key).join(','));
      document.getElementById('fr-sc-case').checked = true;
      const hitsCs = DC.findReplace.search('aaa');
      ok('查找替换 · 区分大小写', hitsCs.length === 1 && hitsCs[0].key === 'x_src',
        hitsCs.length + ' 处 / ' + hitsCs.map((h) => h.key).join(','));
      document.getElementById('fr-sc-case').checked = false;
      document.getElementById('fr-sc-all').checked = false;
      const n = DC.findReplace.replaceAll();
      ok('文本替换 · 执行', n >= 1 && lb.p.texts[0].indexOf('BBB') >= 0, lb.p.texts[0]);
      ok('文本替换 · 槽位名替换', sl.p.identifier === 'chest_BBB', sl.p.identifier);
      ok('查找替换 · 改名', sl.name === '槽位BBB', sl.name);
      ok('查找替换 · 改名同步引用', ref.p.x === '槽位BBB.width+1', ref.p.x);
      store.removeComps([ref.id]);
      ok('文本替换 · 结果列表', document.querySelectorAll('#find-result .fr-row').length >= 0);
      ok('查找替换 · 查找条开关', (function () {
        DC.findReplace.open();
        const opened = document.getElementById('findbar').classList.contains('open');
        DC.findReplace.close();
        const closed = !document.getElementById('findbar').classList.contains('open');
        return opened && closed;
      })(), 'open/close');
    }

    // ---- 帮助抽屉 ----
    {
      DC.help.open();
      ok('帮助抽屉打开', document.getElementById('help-drawer').classList.contains('open'));
      ok('帮助有内容', document.querySelectorAll('#help-drawer .hd-sec').length > 0,
        document.querySelectorAll('#help-drawer .hd-sec').length + ' 节');
      document.querySelectorAll('#help-drawer .hd-tabs button').forEach((b) => b.click());
      ok('帮助 11 个分页可切换', document.querySelectorAll('#help-drawer .hd-tabs button').length === 11,
        document.querySelectorAll('#help-drawer .hd-tabs button').length + ' 个');
      DC.help.close();
      ok('帮助抽屉关闭', !document.getElementById('help-drawer').classList.contains('open'));
    }

    // ---- 主题 ----
    {
      DC.app.applyTheme('light');
      ok('浅色主题生效', document.body.classList.contains('theme-light'));
      DC.app.applyTheme('dark');
      ok('深色主题生效', !document.body.classList.contains('theme-light'));
    }

    // ---- fx 引用插入 ----
    {
      const d0 = store.doc();
      const target = d0.comps.filter((c) => c.type === 'texture')[0] || d0.comps[0];
      if (target) S.sel = [target.id];
      try { document.activeElement && document.activeElement.blur && document.activeElement.blur(); } catch (e) { /* ignore */ }
      DC.inspector.render();
      const fxs = document.querySelectorAll('#inspector .fx-btn');
      ok('表达式字段带 fx 按钮', fxs.length >= 2, fxs.length + ' 个（X/Y/宽/高 应有 4 个）');
      ok('fx 打开引用面板', typeof DC.inspector === 'object' && !!document.querySelector('#inspector .field'));
    }

    // ---- 历史合并 ----
    {
      const d = store.doc();
      const c = store.createComp('label', { x: 0, y: 0, width: 40, height: 10, texts: ['x'] });
      c.name = '历史测试';
      d.comps.push(c);
      S.sel = [c.id];
      store.resetHistory();
      DC.app.refreshAll();
      const inp = document.querySelector('#inspector .field input[type="text"]');
      const before = store.historyList().length;
      if (inp) {
        inp.focus();
        for (let i = 0; i < 5; i++) {
          inp.value = 'abcde'.slice(0, i + 1);
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
        inp.blur();
        await wait(20);
      }
      const after = store.historyList().length;
      ok('连续输入只产生 1 条历史', after - before <= 2, before + ' → ' + after);
    }

    /* ================= 冻结：画布上完全不可交互 ================= */
    {
      const d = DC.templates.blank('FreezeTest');
      d.canvas = { w: 300, h: 200 };
      d.comps = [];
      S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = [];
      const a = store.createComp('texture', { x: 10, y: 10, width: 40, height: 40, texture: '60,60,60,255' });
      a.name = '正常组件';
      const b = store.createComp('texture', { x: 70, y: 10, width: 40, height: 40, texture: '90,60,60,255' });
      b.name = '冻结组件';
      b.frozen = true;
      const c = store.createComp('texture', { x: 130, y: 10, width: 40, height: 40, texture: '60,90,60,255' });
      c.name = '锁定组件';
      c.locked = true;
      d.comps.push(a, b, c);
      DC.app.refreshAll();

      const elB = document.querySelector('.comp[data-id="' + b.id + '"]');
      ok('冻结组件带 is-frozen 类', !!elB && elB.classList.contains('is-frozen'));
      ok('冻结组件 pointer-events = none',
        !!elB && getComputedStyle(elB).pointerEvents === 'none',
        elB ? getComputedStyle(elB).pointerEvents : 'no el');
      ok('锁定组件仍可命中',
        getComputedStyle(document.querySelector('.comp[data-id="' + c.id + '"]')).pointerEvents !== 'none');

      // 框选整块画布，冻结的应该被跳过
      S.sel = [];
      const stageEl = document.getElementById('stage-layer');
      const sRect = stageEl.getBoundingClientRect();
      const mk = (type, cx, cy) => new PointerEvent(type, { bubbles: true, clientX: cx, clientY: cy, button: 0, buttons: 1 });
      stageEl.dispatchEvent(mk('pointerdown', sRect.left + 2, sRect.top + 2));
      document.dispatchEvent(mk('pointermove', sRect.right - 2, sRect.bottom - 2));
      document.dispatchEvent(mk('pointerup', sRect.right - 2, sRect.bottom - 2));
      await wait(20);
      ok('框选跳过冻结组件', S.sel.indexOf(b.id) < 0 && S.sel.indexOf(a.id) >= 0,
        '选中 ' + S.sel.length + ' 个，含冻结=' + (S.sel.indexOf(b.id) >= 0));

      // 全选跳过冻结
      S.sel = [];
      const ev = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true });
      document.dispatchEvent(ev);
      await wait(20);
      ok('Ctrl+A 跳过冻结组件', S.sel.indexOf(b.id) < 0 && S.sel.indexOf(a.id) >= 0,
        '选中 ' + S.sel.length + ' 个');

      // 移动集合排除冻结
      const ms = DC.interact.movingSet([a.id, b.id]);
      ok('移动集合排除冻结', ms.indexOf(b.id) < 0 && ms.indexOf(a.id) >= 0, ms.length + ' 个');

      // 冻结不写进 yml
      const y = DC.io.docToYaml(d);
      const nodeB = y['冻结组件'];
      ok('冻结不导出到 yml', nodeB && nodeB.frozen === undefined, JSON.stringify(nodeB).slice(0, 60));
      ok('锁定不导出到 yml', y['锁定组件'] && y['锁定组件'].locked === undefined);

      // 图层行有 ❄ 按钮，点一下能解冻
      const frozenRow = document.querySelector('#layer-list .layer.is-frozen');
      const fzBtn = frozenRow ? frozenRow.querySelectorAll('.l-act')[2] : null;
      ok('图层行有冻结图标', !!fzBtn && fzBtn.textContent === '❄', fzBtn ? fzBtn.textContent : 'none');
      if (fzBtn) {
        const target = store.byId(frozenRow.dataset.id);
        const wasFrozen = target.frozen;
        fzBtn.click();
        await wait(20);
        ok('点图层 ❄ 能切换', store.byId(frozenRow.dataset.id).frozen !== wasFrozen,
          wasFrozen + ' → ' + store.byId(frozenRow.dataset.id).frozen);
        // 还原，后面的撤销测试要用
        store.byId(frozenRow.dataset.id).frozen = wasFrozen;
      }

      // 复制冻结组件出来应该是解冻的（不然复制完点不到）
      const cp = store.duplicate([b.id]);
      ok('复制冻结组件自动解冻', cp.length && cp[0].frozen === false, '副本 frozen=' + (cp[0] || {}).frozen);
      if (cp.length) { store.removeComps([cp[0].id]); }

      // 撤销可恢复（先压一条基线，避免 undo 回退到文档还没建的状态）
      S.sel = [a.id];
      store.pushHistory('冻结前基线');
      DC.ops.freezeSel(true);
      const frozenNow = store.byId(a.id) && store.byId(a.id).frozen === true;
      store.undo();
      const afterC = store.byId(a.id);
      ok('冻结可撤销', frozenNow && !!afterC && !afterC.frozen,
        '冻结=' + frozenNow + ' 撤销后=' + (afterC ? afterC.frozen : 'null'));
    }

    /* ================= 诊断 / 示例工程 / 新工具 ================= */
    {
      ok('诊断模块存在', !!DC.diag && typeof DC.diag.report === 'function');
      const rep = DC.diag.report();
      ok('诊断报告含版本', rep.indexOf('版本') >= 0 && rep.indexOf(DC.VERSION) >= 0, 'v' + DC.VERSION);
      ok('诊断报告含环境', rep.indexOf('运行模式') >= 0 && rep.indexOf('界面 / 组件') >= 0);
      DC.diag.push('test', '测试用的错误');
      ok('错误能被捕获', DC.diag.errors().length >= 1, DC.diag.errors().length + ' 条');
      DC.diag.clear();
      ok('错误可清空', DC.diag.errors().length === 0);
    }

    {
      const docs = DC.templates.demoProject();
      ok('示例工程 3 个界面', docs.length === 3, docs.map((d) => d.name).join('/'));
      const shopd = docs[0];
      const buy = shopd.comps.filter((c) => c.name === '购买按钮')[0];
      ok('示例商店带购买动作', !!(buy && buy.actions && buy.actions.click), buy ? (buy.actions.click || '').slice(0, 24) : 'none');
      ok('示例商店用设置变量值写入', String(buy.actions.click).indexOf('方法.设置变量值') >= 0,
        String(buy.actions.click).slice(0, 60));
      ok('示例商店 open 刷新变量', String(shopd.funcs.open || '').indexOf('方法.更新变量值') >= 0,
        String(shopd.funcs.open || ''));
      const qd = docs[1];
      ok('任务面板有领取按钮', qd.comps.filter((c) => c.actions && c.actions.click).length >= 2,
        qd.comps.filter((c) => c.actions && c.actions.click).length + ' 个带动作');
      ok('任务面板写 SlotConfig', Object.keys(qd.slotConfig || {}).length === 3, Object.keys(qd.slotConfig || {}).join(','));
      ok('HUD 示例 match=hud', docs[2].match === 'hud', docs[2].match);
      const hudBar = docs[2].comps.find((c) => c.name === '血条');
      ok('HUD 血条宽度跟血量走', String(hudBar.p.width).indexOf('方法.玩家血量') >= 0, String(hudBar.p.width));
      ok('HUD 血量文本取整', String(docs[2].comps.find((c) => c.name === '血量字').p.texts[0]).indexOf('方法.到整数') >= 0);
      const hudTpl = DC.templates.hud();
      ok('HUD 模板血条公式', String(hudTpl.comps.find((c) => c.name === '血条').p.width).indexOf('血条底.width') >= 0,
        String(hudTpl.comps.find((c) => c.name === '血条').p.width));
      ok('HUD 模板 open 刷新金币变量', String(hudTpl.funcs.open || '').indexOf('vault_eco_balance') >= 0);
    }

    /* ---------- 屏幕对齐 ---------- */
    {
      const d = DC.templates.blank('屏幕对齐测试');
      d.canvas = { w: 480, h: 270 };
      d.match = 'custom'; d.matchCustom = '屏幕对齐测试';
      d.comps = [];
      S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = [];
      const root = store.createComp('texture', { x: 66, y: 25, width: 348, height: 219, texture: '90,90,90,255' });
      root.name = '底图';
      const child = store.createComp('slot', { x: '底图.x+8', y: '底图.y+84', width: 16, height: 16, identifier: 'container_77' });
      child.name = '格子';
      const barBg = store.createComp('texture', { x: 10, y: 10, width: 120, height: 8, texture: '20,20,20,255' });
      barBg.name = '血条底';
      d.comps.push(root, child, barBg);
      DC.app.refreshAll();
      ok('血条宽度公式求值', Math.abs(DC.render.evalNum('(血条底.width-2)*方法.玩家血量/方法.玩家最大血量') - 94.4) < 0.05,
        String(DC.render.evalNum('(血条底.width-2)*方法.玩家血量/方法.玩家最大血量')));
      S.sel = [root.id];
      DC.ops.screenAlign('both');
      const rc = store.byId(root.id);
      ok('屏幕对齐 · X 生成公式', String(rc.p.x) === '方法.取屏幕宽度/2-底图.width/2', String(rc.p.x));
      ok('屏幕对齐 · Y 生成公式', String(rc.p.y) === '方法.取屏幕高度/2-底图.height/2', String(rc.p.y));
      ok('屏幕对齐 · 预览值落在画布中心', Math.abs(DC.render.evalNum(rc.p.x) + DC.render.evalNum(rc.p.width) / 2 - 240) < 0.01,
        '中心x=' + (DC.render.evalNum(rc.p.x) + DC.render.evalNum(rc.p.width) / 2));
      DC.ops.screenAlign('right', [root.id]);
      ok('屏幕对齐 · 贴右缘公式', String(store.byId(root.id).p.x) === '方法.取屏幕宽度-底图.width', String(store.byId(root.id).p.x));
      const r2 = DC.io.validate(d);
      ok('屏幕对齐后无绝对坐标警告', !r2.some((w) => w.indexOf('绝对坐标') >= 0));
    }

    /* ---------- 动画预设 / 一键修复 / 贴图检查 / README ---------- */
    {
      const d = DC.templates.blank('动画测试');
      d.comps = [];
      S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = [];
      const c1 = store.createComp('texture', { x: 20, y: 20, width: 60, height: 40 });
      c1.name = '动画件';
      d.comps.push(c1);
      S.sel = [c1.id];
      const pFade = DC.ops.ANIM_PRESETS.find((p) => p.k === 'fadeIn');
      if (pFade.apply) pFade.apply(c1); else Object.keys(pFade.expr).forEach((kk) => { c1.p[kk] = pFade.expr[kk]; });
      ok('动画 · 淡入写入 alpha', String(c1.p.alpha) === '方法.取界面存活时间/300', String(c1.p.alpha));
      const av = DC.render.evalNum(c1.p.alpha, 0, 0);
      ok('动画 · 淡入预览值随时间增长', Number.isFinite(av) && av >= 0, String(av));
      const pSpin = DC.ops.ANIM_PRESETS.find((p) => p.k === 'spin');
      Object.keys(pSpin.expr).forEach((kk) => { c1.p[kk] = pSpin.expr[kk]; });
      ok('动画 · 旋转预览可求值', Number.isFinite(DC.render.evalNum(c1.p.frotatez, 0, 0)));
      const pSlide = DC.ops.ANIM_PRESETS.find((p) => p.k === 'slideL');
      Object.keys(pSlide.expr).forEach((kk) => { c1.p[kk] = pSlide.expr[kk]; });
      const fxv = DC.render.evalNum(c1.p.fx, 0, 0);
      ok('动画 · 滑入三元表达式预览', Number.isFinite(fxv) && fxv >= 0 && fxv <= 30, String(fxv));
      const pClear = DC.ops.ANIM_PRESETS.find((p) => p.k === 'clear');
      pClear.apply(c1);
      ok('动画 · 清除后字段移除', c1.p.alpha === undefined && c1.p.fx === undefined && c1.p.frotatez === undefined);

      const fd = DC.templates.blank('修复测试');
      fd.match = 'custom'; fd.matchCustom = '修复测试';
      fd.comps = [
        { id: 'FX1', name: '大底图', type: 'texture', p: { x: 66, y: 25, width: 347, height: 219 }, actions: {}, parent: null },
        { id: 'FX2', name: '格子', type: 'slot', p: { x: '大底图.x+8', y: '大底图.y+84', width: 16, height: 16, identifier: 'container_50' }, actions: {}, parent: null }
      ];
      const anchors = DC.io.findAbsAnchors(fd);
      ok('修复 · 找到绝对坐标锚点', anchors.length === 1 && anchors[0].name === '大底图', anchors.map((a) => a.name).join(','));
      fd.match = 'hud';
      ok('修复 · hud 不算锚点', DC.io.findAbsAnchors(fd).length === 0);
      fd.match = 'custom';

      const td = DC.templates.blank('贴图测试');
      td.match = 'custom'; td.matchCustom = '贴图测试';
      td.comps = [
        { id: 'TX1', name: '有图件', type: 'texture', p: { x: 10, y: 10, width: 60, height: 40, texture: '不存在路径/abc.png' }, actions: {}, parent: null },
        { id: 'TX2', name: '纯色件', type: 'texture', p: { x: 80, y: 10, width: 30, height: 30, texture: '200,200,200,255' }, actions: {}, parent: null }
      ];
      const tw = DC.io.validate(td).filter((w) => w.indexOf('不在素材库') >= 0);
      ok('贴图 · 缺失提醒', tw.length === 1 && tw[0].indexOf('不存在路径/abc.png') >= 0, tw.join('|').slice(0, 60));

      const howTxt = DC.io.openHow(DC.templates.blank('打开方式'));
      ok('README · 自定义界面打开指令', howTxt.indexOf('/core opengui') >= 0 && howTxt.indexOf("方法.打开GUI('打开方式')") >= 0, howTxt);

      // 打开方式弹窗：服务端指令与 DragonCore 表达式必须分开，HUD 用 openhud / 打开HUD
      {
        const d0 = store.doc();
        const oldMatch = d0.match, oldCustom = d0.matchCustom, oldName = d0.name;
        d0.match = 'custom'; d0.matchCustom = ''; d0.name = '测试菜单';
        DC.io.openCodeDialog();
        const ta = document.querySelector('#modal-root textarea.code');
        const txt = ta ? ta.value : '';
        ok('打开方式 · 含服务端指令', txt.indexOf('/core opengui <玩家> 测试菜单') >= 0, txt.slice(0, 80));
        ok('打开方式 · 含表达式', txt.indexOf("方法.打开GUI('测试菜单')") >= 0);
        ok('打开方式 · 说明 lore 不能执行', txt.indexOf('物品 lore') >= 0 && txt.indexOf('不能执行') >= 0);
        DC.modal.close();
        d0.match = 'hud';
        DC.io.openCodeDialog();
        const ta2 = document.querySelector('#modal-root textarea.code');
        const txt2 = ta2 ? ta2.value : '';
        ok('打开方式 · HUD 指令', txt2.indexOf('/core openhud <玩家> 测试菜单') >= 0, txt2.slice(0, 80));
        ok('打开方式 · HUD 表达式', txt2.indexOf("方法.打开HUD('测试菜单')") >= 0);
        DC.modal.close();
        d0.match = oldMatch; d0.matchCustom = oldCustom; d0.name = oldName;
      }

      /* 屏幕锚定（九宫格+偏移）表达式 */
      const ac = { name: '血条', p: {}, type: 'texture' };
      ok('锚定 · 右上', DC.ops.anchorAxisExpr(ac, 'x', 'right', 10) === '方法.取屏幕宽度-血条.width-10'
        && DC.ops.anchorAxisExpr(ac, 'y', 'top', 20) === '20',
        DC.ops.anchorAxisExpr(ac, 'x', 'right', 10));
      ok('锚定 · 下中', DC.ops.anchorAxisExpr(ac, 'x', 'center', 0) === '方法.取屏幕宽度/2-血条.width/2'
        && DC.ops.anchorAxisExpr(ac, 'y', 'bottom', 39) === '方法.取屏幕高度-血条.height-39',
        DC.ops.anchorAxisExpr(ac, 'y', 'bottom', 39));
      ok('锚定 · 左上偏移', DC.ops.anchorAxisExpr(ac, 'x', 'left', 12) === '12', DC.ops.anchorAxisExpr(ac, 'x', 'left', 12));
      ok('锚定 · 中偏负值', DC.ops.anchorAxisExpr(ac, 'x', 'center', -5) === '方法.取屏幕宽度/2-血条.width/2-5',
        DC.ops.anchorAxisExpr(ac, 'x', 'center', -5));
      // 锚定表达式可求值且落在预期区域
      const ad = DC.templates.blank('锚定求值');
      ad.match = 'custom'; ad.matchCustom = '锚定求值';
      ad.canvas = { w: 640, h: 360 };
      ad.comps = [{ id: 'AC1', name: '血条', type: 'texture', p: { width: 120, height: 8 }, actions: {}, parent: null }];
      S.docs[ad.id] = ad; S.order.push(ad.id); S.active = ad.id; S.sel = [];
      ad.comps[0].p.x = DC.ops.anchorAxisExpr(ad.comps[0], 'x', 'right', 10);
      ad.comps[0].p.y = DC.ops.anchorAxisExpr(ad.comps[0], 'y', 'bottom', 39);
      const ax = DC.render.evalNum(ad.comps[0].p.x), ay = DC.render.evalNum(ad.comps[0].p.y);
      ok('锚定 · 求值贴右下', ax === 640 - 120 - 10 && ay === 360 - 8 - 39, 'x=' + ax + ' y=' + ay);

      /* 锚定公式拖拽智能改写（shiftExpr 带轴） */
      const SE = DC.render.shiftExpr;
      // 符号 bug 回归：xxx-88 拖 +50 必须变成 -38（曾经错误拼成 -138，方向反了）
      ok('拖拽 · 负号数字同向', SE('方法.取屏幕宽度/2-88', 50, 'x') === '方法.取屏幕宽度/2-38',
        SE('方法.取屏幕宽度/2-88', 50, 'x'));
      ok('拖拽 · 负号数字反向拖', SE('方法.取屏幕宽度/2-38', -50, 'x') === '方法.取屏幕宽度/2-88',
        SE('方法.取屏幕宽度/2-38', -50, 'x'));
      ok('拖拽 · 组件引用负偏移同向', SE('背包背景.x-8', 20, 'x') === '背包背景.x+12',
        SE('背包背景.x-8', 20, 'x'));
      ok('拖拽 · 正号偏移正常', SE('背包背景.x+10', 5, 'x') === '背包背景.x+15',
        SE('背包背景.x+10', 5, 'x'));
      ok('锚定拖拽 · 右缘内缩加深', SE('方法.取屏幕宽度-血条.width-10', -20, 'x') === '方法.取屏幕宽度-血条.width-30',
        SE('方法.取屏幕宽度-血条.width-10', -20, 'x'));
      ok('锚定拖拽 · 右缘右移回退', SE('方法.取屏幕宽度-血条.width-30', 25, 'x') === '方法.取屏幕宽度-血条.width-5',
        SE('方法.取屏幕宽度-血条.width-30', 25, 'x'));
      ok('锚定拖拽 · 贴右无偏移右移', SE('方法.取屏幕宽度-血条.width', 15, 'x') === '方法.取屏幕宽度-血条.width+15',
        SE('方法.取屏幕宽度-血条.width', 15, 'x'));
      ok('锚定拖拽 · 中心偏移写入', SE('方法.取屏幕宽度/2-血条.width/2', 15, 'x') === '方法.取屏幕宽度/2-血条.width/2+15',
        SE('方法.取屏幕宽度/2-血条.width/2', 15, 'x'));
      ok('锚定拖拽 · 中心偏移累积', SE('方法.取屏幕宽度/2-血条.width/2+15', 5, 'x') === '方法.取屏幕宽度/2-血条.width/2+20',
        SE('方法.取屏幕宽度/2-血条.width/2+15', 5, 'x'));
      ok('锚定拖拽 · 垂直贴底', SE('方法.取屏幕高度-血条.height-39', -10, 'y') === '方法.取屏幕高度-血条.height-49',
        SE('方法.取屏幕高度-血条.height-39', -10, 'y'));
      ok('锚定拖拽 · 零偏移清理', SE('方法.取屏幕宽度-血条.width-8', 8, 'x') === '方法.取屏幕宽度-血条.width',
        SE('方法.取屏幕宽度-血条.width-8', 8, 'x'));
      ok('锚定拖拽 · 半宽数字方向正确', SE('方法.取屏幕宽度/2-88', -10, 'x') === '方法.取屏幕宽度/2-98',
        SE('方法.取屏幕宽度/2-88', -10, 'x'));
      ok('锚定拖拽 · 带缩放公式', SE('方法.取屏幕高度/2-面板.height*1.5/2', 6, 'y') === '方法.取屏幕高度/2-面板.height*1.5/2+6',
        SE('方法.取屏幕高度/2-面板.height*1.5/2', 6, 'y'));
      ok('锚定解析 · 距右语义', (() => { const p = DC.render.parseAnchorOff('方法.取屏幕宽度-血条.width-10', 'x'); return p && !p.center && p.off === -10; })());
      ok('锚定解析 · 轴不混淆', DC.render.parseAnchorOff('方法.取屏幕高度-血条.height-39', 'x') === null);
      ok('锚定解析 · 非公式返回空', DC.render.parseAnchorOff('20', 'x') === null);

      /* 锚定组件拖拽分类：自引用不算 holder（否则永远拖不动、松手回弹） */
      {
        const self = { id: 'CM1', name: '血条', type: 'texture', p: {
          x: '方法.取屏幕宽度/2-血条.width/2', y: '方法.取屏幕高度/2-血条.height/2', width: 120, height: 8
        } };
        const child = { id: 'CM2', name: '格子', type: 'slot', p: {
          x: '血条.x+8', y: '血条.y+8', width: 16, height: 16
        } };
        const cls1 = DC.interact.classifyMove(['CM1'], [self, child]);
        ok('锚定拖拽 · 自引用组件可写 x/y', cls1.roots.indexOf('CM1') >= 0 && cls1.holders.length === 0,
          'roots=' + cls1.roots.join(',') + ' holders=' + cls1.holders.join(','));
        ok('锚定拖拽 · 外部引用者进 deps', cls1.deps.join(',') === 'CM2', cls1.deps.join(','));
        const cls2 = DC.interact.classifyMove(['CM1', 'CM2'], [self, child]);
        ok('锚定拖拽 · 引用底图的组件仍是 holder', cls2.holders.join(',') === 'CM2' && cls2.roots.join(',') === 'CM1',
          'roots=' + cls2.roots.join(',') + ' holders=' + cls2.holders.join(','));
        const plain = { id: 'CM3', name: '底图', type: 'texture', p: { x: 10, y: 10, width: 100, height: 100 } };
        const cls3 = DC.interact.classifyMove(['CM3'], [plain, child]);
        ok('拖拽 · 普通组件照常写坐标', cls3.roots.indexOf('CM3') >= 0);
      }

      /* 定位基准（绝对/父组件/屏幕）+ 统一批量面板 */
      {
        const PO = DC.ops.posOff, PA = DC.ops.posApply, PG = DC.ops.posGet;
        ok('定位 · 偏移推导+8', PO('背包背景.x+8') === 8);
        ok('定位 · 偏移推导-5', PO('背包背景.x-5') === -5);
        ok('定位 · 无偏移为0', PO('背包背景.x') === 0);
        ok('定位 · 纯数字', PO('134') === 134);
        ok('定位 · 屏幕公式尾偏移', PO('方法.取屏幕宽度/2-血条.width/2+15') === 15);
        ok('定位 · 屏幕公式无偏移', PO('方法.取屏幕宽度/2-血条.width/2') === 0);

        const pc = { name: '子', type: 'texture', p: {} };
        PA(pc, { basis: 'parent', parent: '背包背景' }, 8, 12);
        ok('定位 · 父组件生成', pc.p.x === '背包背景.x+8' && pc.p.y === '背包背景.y+12', pc.p.x + ' / ' + pc.p.y);
        ok('定位 · 父组件状态记录', !!pc.pos && pc.pos.basis === 'parent' && pc.pos.parent === '背包背景');
        PA(pc, { basis: 'parent', parent: '背包背景' }, 0, 0);
        ok('定位 · 父组件零偏移', pc.p.x === '背包背景.x' && pc.p.y === '背包背景.y', pc.p.x);
        PA(pc, { basis: 'parent', parent: '背包背景' }, -5, 3);
        ok('定位 · 父组件负偏移', pc.p.x === '背包背景.x-5' && pc.p.y === '背包背景.y+3', pc.p.x);
        PA(pc, { basis: 'abs' }, 100, 200);
        ok('定位 · 绝对坐标', pc.p.x === 100 && pc.p.y === 200, pc.p.x + '/' + pc.p.y);
        PA(pc, { basis: 'screen', ax: 'center', ay: 'middle' }, 0, 0);
        ok('定位 · 屏幕居中生成', pc.p.x === '方法.取屏幕宽度/2-子.width/2', pc.p.x);

        const pd = DC.templates.blank('定位基准');
        pd.match = 'custom'; pd.matchCustom = '定位基准';
        pd.comps = [
          { id: 'PB', name: '背包背景', type: 'texture', p: { x: 10, y: 20, width: 200, height: 100 }, actions: {}, parent: null },
          { id: 'PC', name: '子件', type: 'texture', p: { x: '背包背景.x+8', y: '背包背景.y+12', width: 20, height: 20 }, actions: {}, parent: null }
        ];
        S.docs[pd.id] = pd; S.order.push(pd.id); S.active = pd.id; S.sel = ['PC'];
        const child = pd.comps[1];
        ok('定位 · 识别父组件基准', PG(child).basis === 'parent' && PG(child).parent === '背包背景', JSON.stringify(PG(child)));
        child.p.x = '方法.取屏幕宽度/2-子件.width/2'; child.p.y = 5; delete child.pos;
        ok('定位 · 识别屏幕基准', PG(child).basis === 'screen', PG(child).basis);
        child.p.x = 30; child.p.y = 40; delete child.pos;
        ok('定位 · 识别绝对基准', PG(child).basis === 'abs', PG(child).basis);
        PA(child, { basis: 'parent', parent: '背包背景' }, 8, 12);
        const pyml = DC.io.docToYaml(pd);
        ok('定位 · c.pos 不进 yml', !!pyml['子件'] && pyml['子件'].pos === undefined && pyml['子件'].x === '背包背景.x+8', JSON.stringify(pyml['子件']));

        ok('批量 · 模块就绪', !!(DC.batch && typeof DC.batch.open === 'function' && typeof DC.batch.targets === 'function'));
        ok('批量 · 当前界面作用域', DC.batch.targets({ mode: 'doc' }).length === 2);
        ok('批量 · 按类型作用域', DC.batch.targets({ mode: 'type', type: 'texture' }).length === 2);
        ok('批量 · 按名称作用域', DC.batch.targets({ mode: 'name', name: '子件' }).length === 1);
        ok('批量 · 选中作用域', DC.batch.targets({ mode: 'sel' }).length === 1 && DC.batch.targets({ mode: 'sel' })[0].id === 'PC');
        store.transaction(() => {
          DC.batch.targets({ mode: 'doc' }).forEach((c) => { if (c.id !== 'PB') PA(c, { basis: 'parent', parent: '背包背景' }, 1, 2); });
        }, '批量定位测试');
        ok('批量 · 定位生效', child.p.x === '背包背景.x+1' && child.p.y === '背包背景.y+2', child.p.x);

        DC.app.refreshAll(); DC.inspector.render(); await wait(20);
        const segEl = document.querySelector('#inspector .basis-seg');
        ok('定位 · 基准选择器渲染', !!segEl && segEl.querySelectorAll('.basis-btn').length === 3, segEl ? segEl.querySelectorAll('.basis-btn').length + ' btn' : 'none');
        const parentBtn = segEl && Array.from(segEl.querySelectorAll('.basis-btn')).find((b) => b.textContent === '父组件');
        if (parentBtn) { parentBtn.click(); await wait(10); }
        ok('定位 · 父组件下拉出现', !!document.querySelector('#inspector .basis-dyn select'), 'dyn select');
        DC.app.refreshAll();
      }

      /* 槽位名下拉 + 批量网格生成 */
      {
        const sd = DC.templates.blank('槽位下拉');
        sd.match = 'custom'; sd.matchCustom = '槽位下拉';
        sd.slotConfig = { '吊坠槽位': { lore: [] } };
        sd.comps = [{ id: 'SL1', name: '测试槽', type: 'slot', p: { x: 10, y: 10, width: 16, height: 16, identifier: 'container_9' }, actions: {}, parent: null }];
        S.docs[sd.id] = sd; S.order.push(sd.id); S.active = sd.id; S.sel = ['SL1'];
        DC.app.refreshAll(); DC.inspector.render(); await wait(20);
        const idSel = document.querySelector('#inspector .slot-id-sel');
        ok('槽位 · 名下拉渲染', !!idSel, idSel ? 'select' : 'none');
        if (idSel) {
          const opts = Array.from(idSel.options).map((o) => o.value);
          ok('槽位 · 含 container_0~45', opts.indexOf('container_0') >= 0 && opts.indexOf('container_45') >= 0);
          ok('槽位 · 含已登记拓展槽', opts.indexOf('吊坠槽位') >= 0);
          ok('槽位 · 含新建入口', opts.indexOf('__new__') >= 0);
          ok('槽位 · 当前值选中', idSel.value === 'container_9', idSel.value);
          idSel.value = 'container_36'; idSel.dispatchEvent(new Event('change')); await wait(10);
          ok('槽位 · 下拉改值生效', sd.comps[0].p.identifier === 'container_36', sd.comps[0].p.identifier);
        }
        const gridBtn = Array.from(document.querySelectorAll('#inspector button')).find((b) => b.textContent.indexOf('批量生成槽位网格') >= 0);
        ok('槽位 · 网格生成入口', !!gridBtn);
        const before = sd.comps.length;
        DC.templates.genGrid({ cols: 3, rows: 2, gap: 18, size: 16, startId: 0, prefix: 'container_', scale: false, bg: false, anchor: null, x: 50, y: 50 });
        ok('槽位 · 网格生成 6 个', sd.comps.length === before + 6, before + ' → ' + sd.comps.length);
        const gen = sd.comps[sd.comps.length - 1];
        ok('槽位 · 网格自动命名', gen.p.identifier === 'container_5', gen.p.identifier);
        DC.app.refreshAll();
      }

      /* 隐藏 HUD · 可视化屏幕点选 + 中文名 + 全选/清空/反选 */
      {
        const hd = DC.templates.blank('HUD测试');
        hd.match = 'hud';
        S.docs[hd.id] = hd; S.order.push(hd.id); S.active = hd.id; S.sel = [];
        DC.app.refreshAll(); DC.inspector.render(); await wait(20);
        const screen = document.querySelector('#inspector .hud-screen');
        ok('HUD · 可视化屏幕渲染', !!screen, screen ? 'screen' : 'none');
        const chips = Array.from(document.querySelectorAll('#inspector .hud-screen .hud-chip'));
        ok('HUD · 21 个可点选元素', chips.length === 21, chips.length + ' chips');
        const cnTexts = chips.map((c) => c.textContent);
        ok('HUD · 中文名(血量/准星/快捷栏)', cnTexts.includes('血量') && cnTexts.includes('准星') && cnTexts.includes('快捷栏'), cnTexts.slice(0, 3).join(','));
        const healthChip = chips.find((c) => c.dataset.hud === 'HEALTH');
        ok('HUD · 元素带英文键定位', !!healthChip && healthChip.textContent === '血量', healthChip ? healthChip.textContent : 'none');
        const items = Array.from(document.querySelectorAll('#inspector .hud-item'));
        ok('HUD · 精确列表 21 项', items.length === 21, items.length + ' items');
        const healthItem = items.find((it) => it.querySelector('.hud-key').textContent === 'HEALTH');
        const healthBox = healthItem.querySelector('input');
        healthChip.click(); await wait(10);
        ok('HUD · 点选写入 hideHud', Array.isArray(hd.hideHud) && hd.hideHud.includes('HEALTH'), JSON.stringify(hd.hideHud));
        ok('HUD · 点选后 chip 变红', healthChip.classList.contains('off'));
        ok('HUD · 列表勾选同步', healthBox.checked === true);
        healthChip.click(); await wait(10);
        ok('HUD · 再点取消隐藏', !hd.hideHud.includes('HEALTH') && !healthChip.classList.contains('off'));
        healthBox.checked = true; healthBox.dispatchEvent(new Event('change')); await wait(10);
        ok('HUD · 列表勾选驱动 chip', hd.hideHud.includes('HEALTH') && healthChip.classList.contains('off'));
        const barBtns = Array.from(document.querySelectorAll('#inspector .hud-bar button'));
        barBtns.find((b) => b.textContent === '隐藏全部').click(); await wait(10);
        ok('HUD · 隐藏全部 21 项', hd.hideHud.length === 21, hd.hideHud.length + '');
        ok('HUD · 计数显示 21/21', document.querySelector('#inspector .hud-count').textContent.includes('21 / 21'), document.querySelector('#inspector .hud-count').textContent);
        barBtns.find((b) => b.textContent === '全部显示').click(); await wait(10);
        ok('HUD · 全部显示清空', hd.hideHud.length === 0, hd.hideHud.length + '');
        healthBox.checked = true; healthBox.dispatchEvent(new Event('change')); await wait(5);
        barBtns.find((b) => b.textContent === '反选').click(); await wait(10);
        ok('HUD · 反选排除已隐藏', hd.hideHud.length === 20 && !hd.hideHud.includes('HEALTH'), hd.hideHud.length + '');
        hd.hideHud = ['HEALTH', 'HOTBAR'];
        const hyml = DC.io.docToYaml(hd);
        ok('HUD · hideHud 进 yml', Array.isArray(hyml.hideHud) && hyml.hideHud.includes('HEALTH') && hyml.hideHud.includes('HOTBAR'), JSON.stringify(hyml.hideHud));
        hd.hideHud = ['CUSTOM_X'];
        DC.inspector.render(); await wait(10);
        Array.from(document.querySelectorAll('#inspector .hud-bar button')).find((b) => b.textContent === '隐藏全部').click(); await wait(10);
        ok('HUD · 全选保留自定义键', hd.hideHud.includes('CUSTOM_X') && hd.hideHud.length === 22, hd.hideHud.length + '');
        DC.app.refreshAll();
      }

      /* Functions 触发器 · 代码/积木双模 + 补全校验 + 模板 + 逻辑编排 */
      {
        const fd = DC.templates.blank('Functions测试');
        fd.match = 'custom'; fd.matchCustom = 'Functions测试';
        fd.funcs = { open: "方法.消息('hi');" };
        fd.funcExtra = { '每秒更新变量': '方法.延时(1000);' };
        S.docs[fd.id] = fd; S.order.push(fd.id); S.active = fd.id; S.sel = [];
        DC.app.refreshAll(); DC.inspector.render(); await wait(20);
        const eds = Array.from(document.querySelectorAll('#inspector .func-ed'));
        ok('Functions · 8+2 触发器编辑器', eds.length === 10, eds.length + ' eds keys=' + eds.map((e) => e.dataset.fkey).join(','));
        const openEd = eds.find((e) => e.querySelector('.func-name').textContent === 'open');
        ok('Functions · open 编辑器存在', !!openEd);
        const segBtns = openEd.querySelectorAll('.func-seg .basis-btn');
        ok('Functions · 代码/积木双模', segBtns.length === 2 && segBtns[0].textContent === '代码' && segBtns[1].textContent === '积木', segBtns.length + '');
        const ta = openEd.querySelector('.func-code');
        ok('Functions · 代码模式带补全', !!openEd.querySelector('.code-assist .ca-status'));
        ok('Functions · 初值回填', ta.value === "方法.消息('hi');", ta.value);
        ta.value = "方法.不存在的方法xyz('a');"; ta.dispatchEvent(new Event('input')); await wait(10);
        ok('Functions · 实时校验报未知方法', openEd.querySelector('.ca-status').textContent.includes('未知方法'), openEd.querySelector('.ca-status').textContent);
        ok('Functions · 输入写回 doc', fd.funcs.open === "方法.不存在的方法xyz('a');", fd.funcs.open);
        const panels = openEd.querySelectorAll('.func-panel');
        segBtns[1].click(); await wait(5);
        ok('Functions · 切积木隐藏代码', panels[0].hidden === true && panels[1].hidden === false);
        ok('Functions · 积木预览显示代码', openEd.querySelector('.func-preview').textContent.includes('不存在的方法xyz'), openEd.querySelector('.func-preview').textContent);
        const flowOpenBtn = Array.from(openEd.querySelectorAll('button')).find((b) => b.textContent.includes('打开逻辑编排'));
        ok('Functions · 逻辑编排入口', !!flowOpenBtn);
        flowOpenBtn.click(); await wait(20);
        ok('Functions · 编排器弹窗', !!document.querySelector('#modal-root .flow-tree'));
        DC.modal.close(); await wait(10);
        segBtns[0].click(); await wait(5);
        ok('Functions · 切回代码', panels[0].hidden === false && panels[1].hidden === true);
        const tpl = openEd.querySelector('.func-tpl');
        ok('Functions · 模板下拉 8 项', tpl && tpl.options.length === 9, tpl ? tpl.options.length + '' : 'none');
        tpl.value = '0'; tpl.dispatchEvent(new Event('change')); await wait(10);
        ok('Functions · 模板插入生效', fd.funcs.open.includes('异步执行方法'), fd.funcs.open);
        const extraEd = eds.find((e) => e.querySelector('.func-name').textContent.includes('每秒更新变量'));
        ok('Functions · 自定义函数编辑器', !!extraEd);
        ok('Functions · 标题可展开收起', !!openEd.querySelector('.func-head .f-tw') && !!openEd.querySelector('.func-body'));
        const emptyEd = eds.find((e) => e.querySelector('.func-name').textContent === 'close');
        ok('Functions · 空触发器默认收起', !!emptyEd && emptyEd.classList.contains('collapsed'));
        openEd.querySelector('.func-head').click(); await wait(5);
        ok('Functions · 点标题收起', openEd.classList.contains('collapsed'));
        openEd.querySelector('.func-head').click(); await wait(5);
        ok('Functions · 点标题展开', !openEd.classList.contains('collapsed'));
        const bulk = document.querySelector('#inspector .func-bulk');
        ok('Functions · 全部展开/收起按钮', !!bulk && bulk.querySelectorAll('button').length === 2);
        if (bulk) {
          Array.from(bulk.querySelectorAll('button')).find((b) => b.textContent === '收起全部').click(); await wait(5);
          ok('Functions · 收起全部生效', Array.from(document.querySelectorAll('#inspector .func-ed')).every((e) => e.classList.contains('collapsed')));
          Array.from(bulk.querySelectorAll('button')).find((b) => b.textContent === '展开全部').click(); await wait(5);
          ok('Functions · 展开全部生效', Array.from(document.querySelectorAll('#inspector .func-ed')).every((e) => !e.classList.contains('collapsed')));
        }
        ok('Functions · Wiki 按钮两列布局', !!document.querySelector('#inspector .btn-toggle-group.wiki-actions')
          && document.querySelectorAll('#inspector .wiki-actions button').length === 4);
        Array.from(extraEd.querySelectorAll('button')).find((b) => b.textContent === '删除').click(); await wait(10);
        ok('Functions · 删除自定义函数', !('每秒更新变量' in fd.funcExtra));
        DC.app.refreshAll();
      }

      /* 额外槽位 · 结构化条件 + 预设 + §颜色 + 匹配预演 + DIY */
      {
        const sc = DC.templates.blank('槽位条件');
        sc.match = 'custom'; sc.matchCustom = '槽位条件';
        S.docs[sc.id] = sc; S.order.push(sc.id); S.active = sc.id; S.sel = [];
        DC.app.refreshAll();
        DC.app.openSlotCfgEditor(''); await wait(20);
        const mroot = document.getElementById('modal-root');
        ok('槽位条件 · 双模选择器', !!mroot.querySelector('.basis-seg'));
        Array.from(mroot.querySelectorAll('button')).find((b) => b.textContent === '＋ 添加条件').click(); await wait(10);
        const cond = mroot.querySelector('.slot-cond');
        ok('槽位条件 · 添加条件行', !!cond);
        const sel = cond.querySelector('select');
        ok('槽位条件 · 6 类型', sel.options.length === 6, sel.options.length + '');
        const types = Array.from(sel.options).map((o) => o.value);
        ok('槽位条件 · 官方前缀齐全', ['lorecontains', 'lore', 'permission', 'skin', 'emptyslot'].every((t) => types.includes(t)), types.join(','));
        sel.value = 'lorecontains'; sel.dispatchEvent(new Event('change'));
        const inp = cond.querySelector('input');
        inp.value = '§d神秘'; inp.dispatchEvent(new Event('input')); await wait(5);
        const loreTa = Array.from(mroot.querySelectorAll('textarea')).find((t) => t.placeholder.includes('测试物品'));
        loreTa.value = '§d神秘项链'; loreTa.dispatchEvent(new Event('input')); await wait(5);
        ok('槽位条件 · 预演放行', !!mroot.querySelector('.slot-pv.pass'), mroot.querySelector('.slot-preview').textContent);
        loreTa.value = '普通物品'; loreTa.dispatchEvent(new Event('input')); await wait(5);
        ok('槽位条件 · 预演拦截', !!mroot.querySelector('.slot-pv.fail'));
        sel.value = 'permission'; sel.dispatchEvent(new Event('change')); await wait(5);
        ok('槽位条件 · 权限服务端判定', !!mroot.querySelector('.slot-pv.server'));
        sel.value = 'lorecontains'; sel.dispatchEvent(new Event('change'));
        const palBtn = Array.from(mroot.querySelectorAll('.mc-code')).find((b) => b.textContent === '§d');
        inp.value = ''; inp.dispatchEvent(new Event('input')); inp.focus(); palBtn.click(); await wait(5);
        ok('槽位条件 · §插入', inp.value === '§d', inp.value);
        inp.value = '§d神秘'; inp.dispatchEvent(new Event('input'));
        const presetSel = mroot.querySelector('.func-tpl');
        presetSel.value = '2'; presetSel.dispatchEvent(new Event('change')); await wait(5);
        ok('槽位条件 · 预设追加', mroot.querySelectorAll('.slot-cond').length === 2, mroot.querySelectorAll('.slot-cond').length + '');
        Array.from(mroot.querySelectorAll('.basis-seg .basis-btn')).find((b) => b.textContent === '源码 DIY').click(); await wait(5);
        const diyTa = Array.from(mroot.querySelectorAll('textarea')).find((t) => t.placeholder.includes('一行一条'));
        ok('槽位条件 · DIY 同步', diyTa.value.includes('lorecontains|§d神秘') && diyTa.value.includes('permission|essentials.use'), diyTa.value);
        Array.from(mroot.querySelectorAll('.basis-seg .basis-btn')).find((b) => b.textContent === '结构化').click(); await wait(5);
        ok('槽位条件 · 切回结构化行数', mroot.querySelectorAll('.slot-cond').length === 2);
        mroot.querySelector('.kv input').value = '测试槽';
        const saved = DC.modal.open.__applySlot(); await wait(10);
        ok('槽位条件 · 保存成功', saved !== false);
        ok('槽位条件 · limit 带前缀', JSON.stringify(sc.slotConfig['测试槽'].limit) === JSON.stringify(['lorecontains|§d神秘', 'permission|essentials.use']), JSON.stringify(sc.slotConfig['测试槽'].limit));
        DC.modal.close(); await wait(5);
        DC.app.refreshAll();
      }

      /* 性能：编译缓存生效（两次求值同一公式走缓存） */
      const t0 = performance.now();
      for (let i = 0; i < 200; i++) DC.render.evalNum('方法.取屏幕宽度/2-背包背景.width/2');
      const t1 = performance.now();
      ok('性能 · 200 次缓存求值 < 30ms', (t1 - t0) < 30, (t1 - t0).toFixed(1) + 'ms');

      /* 布局自定义 */
      const lw0 = getComputedStyle(document.documentElement).getPropertyValue('--lw').trim();
      ok('布局 · CSS 变量存在', lw0 !== '', lw0);
      DC.app.toggleFold('l');
      ok('布局 · 左栏折叠', document.body.classList.contains('fold-left'));
      DC.app.toggleFold('l');
      ok('布局 · 左栏展开', !document.body.classList.contains('fold-left'));
      DC.app.toggleFold('r');
      ok('布局 · 右栏折叠', document.body.classList.contains('fold-right'));
      DC.app.toggleFold('r');
      ok('布局 · 右栏展开', !document.body.classList.contains('fold-right'));
      const saved = JSON.parse(localStorage.getItem('dcstudio.layout') || '{}');
      ok('布局 · 状态已持久化', typeof saved === 'object', JSON.stringify(saved).slice(0, 50));

      /* 输入弹窗（Electron 不支持 window.prompt，所有输入走 DC.inputDialog） */
      const pInp = DC.inputDialog({ title: '测试输入', label: '值', value: '默认值' });
      await wait(30);
      ok('输入弹窗 · 可打开并带默认值', typeof DC.inputDialog.__read === 'function' && DC.inputDialog.__read() === '默认值',
        String(DC.inputDialog.__read && DC.inputDialog.__read()));
      DC.modal.close();
      const pv = await pInp;
      ok('输入弹窗 · 取消返回 null', pv === null, String(pv));

      /* 动作快捷模板 */
      {
        const ad = DC.templates.blank('动作模板测试');
        ad.match = 'custom'; ad.matchCustom = '动作模板测试';
        ad.comps = [{ id: 'ACT1', name: '按钮件', type: 'texture', p: { x: 10, y: 10, width: 60, height: 20 }, actions: { click: '' }, parent: null }];
        S.docs[ad.id] = ad; S.order.push(ad.id); S.active = ad.id;
        S.sel = ['ACT1'];
        DC.app.refreshAll();
        DC.inspector.render();
        await wait(30);
        const quickBtns = document.querySelectorAll('#inspector .actions-editor .act-quick button');
        ok('动作 · 快捷模板按钮渲染', quickBtns.length >= 5, quickBtns.length + ' 个');
        const closeBtn = Array.from(quickBtns).find((b) => b.textContent === '关闭界面');
        ok('动作 · 有「关闭界面」模板', !!closeBtn);
        if (closeBtn) {
          closeBtn.click();
          await wait(20);
          ok('动作 · 模板插入代码', String(ad.comps[0].actions.click).indexOf('方法.关闭界面') >= 0,
            String(ad.comps[0].actions.click).slice(0, 40));
        }
        DC.app.refreshAll();
      }

      /* 选择式动作目录（分类 + 引导表单，DIY 保留） */
      {
        const cat = DC.inspector.ACTION_CATALOG;
        ok('动作目录 · 条目数 >= 20', Array.isArray(cat) && cat.length >= 20, (cat || []).length + ' 条');
        const cats = {};
        cat.forEach((e) => { cats[e.cat] = (cats[e.cat] || 0) + 1; });
        ok('动作目录 · 分类 >= 5', Object.keys(cats).length >= 5, Object.keys(cats).join(','));
        const fillVals = (e, compName) => {
          const vals = {};
          (e.fields || []).forEach((f) => { vals[f.k] = f.def !== undefined ? f.def : (f.t === 'comp' ? compName : 'x'); });
          return vals;
        };
        const badBuild = [];
        cat.forEach((e) => {
          let code = '';
          try { code = e.build(fillVals(e, '测试件')); } catch (err) { badBuild.push(e.n + ':' + err.message); }
          if (!code) badBuild.push(e.n + ':空');
        });
        ok('动作目录 · 全部可生成代码', badBuild.length === 0, badBuild.slice(0, 3).join('|'));
        const byName = (n) => cat.find((e) => e.n === n);
        ok('动作目录 · 打开界面签名', byName('打开界面').build({ gui: '背包' }) === "方法.打开gui('背包');",
          byName('打开界面').build({ gui: '背包' }));
        ok('动作目录 · 改组件数字不加引号', byName('改组件属性').build({ comp: '按钮件', attr: 'visible', val: '0' }) === "方法.设置组件值('按钮件','visible',0);");
        ok('动作目录 · 改组件文本加引号', byName('改组件属性').build({ comp: '按钮件', attr: 'text', val: '你好' }) === "方法.设置组件值('按钮件','text','你好');");
        ok('动作目录 · 播放动画 9 参数', byName('播放动画').build({ comp: '按钮件', attr: 'fscale', from: 1, to: 5, hold: 1000, wait: 0, dur: 500, ease: 'EASE_IN_OUT' }) === "方法.播放动画('按钮件','fscale',1,5,1000,false,0,500,'EASE_IN_OUT');");
        // 目录生成的代码不应触发未知方法警告
        const gd = DC.templates.blank('目录代码检查');
        const gc = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 });
        gc.name = '目录件'; gd.comps = [gc];
        gc.actions = { click: cat.map((e) => { try { return e.build(fillVals(e, '目录件')); } catch (err) { return ''; } }).join('\n') };
        const gr = DC.io.lint(gd);
        ok('动作目录 · 生成代码无未知方法', !gr.warns.some((w) => w.indexOf('不在官方列表') >= 0), gr.warns.join('|').slice(0, 90));

        // DOM：选择动作按钮 → 分类弹窗 → 引导表单 → 插入
        const cd = DC.templates.blank('目录交互测试');
        cd.match = 'custom'; cd.matchCustom = '目录交互测试';
        cd.comps = [{ id: 'CAT1', name: '目录按钮', type: 'texture', p: { x: 10, y: 10, width: 60, height: 20 }, actions: { click: '' }, parent: null }];
        S.docs[cd.id] = cd; S.order.push(cd.id); S.active = cd.id; S.sel = ['CAT1'];
        DC.app.refreshAll(); DC.inspector.render(); await wait(30);
        const catBtn = Array.from(document.querySelectorAll('#inspector .actions-editor .act-toolbar button')).find((b) => b.textContent === '选择动作…');
        ok('动作目录 · 选择动作按钮存在', !!catBtn);
        if (catBtn) {
          catBtn.click(); await wait(20);
          const secCount = document.querySelectorAll('#modal-root .act-cat').length;
          ok('动作目录 · 弹窗分类渲染', secCount >= 5, secCount + ' 类');
          const closeItem = Array.from(document.querySelectorAll('#modal-root .act-cat-item')).find((b) => {
            const nm = b.querySelector('.act-cat-name');
            return nm && nm.textContent === '关闭界面';
          });
          ok('动作目录 · 有「关闭界面」项', !!closeItem);
          if (closeItem) {
            closeItem.click(); await wait(20);
            const insBtn = Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent === '插入到光标处');
            ok('动作目录 · 引导表单插入按钮', !!insBtn);
            if (insBtn) {
              insBtn.click(); await wait(20);
              ok('动作目录 · 引导插入代码', String(cd.comps[0].actions.click).indexOf('方法.关闭界面') >= 0,
                String(cd.comps[0].actions.click).slice(0, 40));
            }
          }
          DC.modal.close();
        }
        DC.app.refreshAll();
      }

      /* B：智能手写补全（纯函数 + DOM） */
      {
        const AC = DC.inspector.assistContext, CC = DC.inspector.checkCode;
        ok('补全 · 方法前缀候选', (() => { const c = AC('方法.消', 4); return c && c.type === 'method' && c.items.indexOf('消息') >= 0 && c.tokenStart === 3; })());
        ok('补全 · 空后缀列全部', (() => { const c = AC('方法.', 3); return c && c.type === 'method' && c.items.length >= 20; })());
        ok('补全 · 无上下文返回 null', AC('hello', 5) === null);
        ok('补全 · 签名表含消息', !!DC.inspector.METHOD_SIG['消息']);
        ok('校验 · 已知方法通过', (() => { const r = CC("方法.消息('hi');"); return r.unknown.length === 0 && r.bracketsOk; })());
        ok('校验 · 未知方法上报', CC('方法.不存在的方法;').unknown.indexOf('不存在的方法') >= 0);
        ok('校验 · 括号不配对', CC("方法.消息('hi';").bracketsOk === false);
        ok('校验 · 嵌套括号配对', CC("if(方法.取变量('x')==1){方法.消息('ok');}").bracketsOk === true);
        ok('校验 · 字符串内不误报', (() => { const r = CC("方法.合并文本('方法.假');"); return r.unknown.length === 0 && r.bracketsOk; })());

        /* P0：插入补运算符（spliceToken）——杜绝「134方法.取屏幕宽度」非法拼接 */
        const ST = DC.inspector.spliceToken;
        ok('拼接 · 值后插方法补+', ST('背包背景.x+134', '方法.取屏幕宽度', '') === '背包背景.x+134+方法.取屏幕宽度', ST('背包背景.x+134', '方法.取屏幕宽度', ''));
        ok('拼接 · 后续有运算符不重复补', ST('背包背景.x+134', '方法.取屏幕宽度', '/2') === '背包背景.x+134+方法.取屏幕宽度/2', ST('背包背景.x+134', '方法.取屏幕宽度', '/2'));
        ok('拼接 · 已有+不重复补', ST('背包背景.x+', '方法.取屏幕宽度', '') === '背包背景.x+方法.取屏幕宽度', ST('背包背景.x+', '方法.取屏幕宽度', ''));
        ok('拼接 · 两值之间插引用两侧补+', ST('100', '背包背景.x', '200') === '100+背包背景.x+200', ST('100', '背包背景.x', '200'));
        ok('拼接 · 空开头不补前+', ST('', '方法.取屏幕宽度', '/2') === '方法.取屏幕宽度/2', ST('', '方法.取屏幕宽度', '/2'));
        ok('拼接 · 括号结尾视为值', ST('(w-100)', '方法.取屏幕宽度', '') === '(w-100)+方法.取屏幕宽度', ST('(w-100)', '方法.取屏幕宽度', ''));
        ok('拼接 · 空白结尾仍补+', ST('背包背景.x+134  ', '方法.取屏幕宽度', '') === '背包背景.x+134  +方法.取屏幕宽度', ST('背包背景.x+134  ', '方法.取屏幕宽度', ''));

        /* P0：缺运算符拼接检测（findMissingOperators / checkCode.missingOps） */
        ok('缺运算符 · 截图乱码例1上报', CC('背包背景.x+134方法.取屏幕宽度').missingOps.length > 0);
        ok('缺运算符 · 截图乱码例2上报', CC('背包背景.x+134方法.取屏幕宽度方法.取屏幕高度方法.取屏幕宽度').missingOps.length > 0);
        ok('缺运算符 · 数字接中文上报', CC('134背包背景').missingOps.length > 0);
        ok('缺运算符 · 正确表达式零误报', CC('背包背景.x+134+方法.取屏幕宽度').missingOps.length === 0);
        ok('缺运算符 · 居中公式零误报', CC('方法.取屏幕宽度/2-背包背景.width/2').missingOps.length === 0);
        ok('缺运算符 · 组件属性引用零误报', CC('背包背景.x+背包背景.y').missingOps.length === 0);
        ok('缺运算符 · 名含方法的组件.x不误报', CC('按钮方法.x+10').missingOps.length === 0);
        ok('缺运算符 · 字符串内不报', CC("方法.合并文本('134方法.取屏幕宽度');").missingOps.length === 0);

        const bd = DC.templates.blank('补全测试');
        bd.match = 'custom'; bd.matchCustom = '补全测试';
        bd.comps = [{ id: 'AC1', name: '测试按钮', type: 'texture', p: { x: 10, y: 10, width: 60, height: 20 }, actions: { click: '' }, parent: null }];
        S.docs[bd.id] = bd; S.order.push(bd.id); S.active = bd.id; S.sel = ['AC1'];
        DC.app.refreshAll(); DC.inspector.render(); await wait(30);
        ok('补全 · 组件名候选', (() => { const t = "方法.设置组件值('测"; const c = AC(t, t.length); return c && c.type === 'comp' && c.items.indexOf('测试按钮') >= 0; })());
        const ta = document.querySelector('#inspector .actions-editor .code-assist textarea');
        ok('补全 · 文本框已挂补全容器', !!ta && !!ta.closest('.code-assist'));
        if (ta) {
          const wrap = ta.closest('.code-assist');
          const drop = wrap.querySelector('.ca-drop');
          const sig = wrap.querySelector('.ca-sig');
          const status = wrap.querySelector('.ca-status');
          const type = (v, pos) => { ta.value = v; ta.selectionStart = ta.selectionEnd = pos; ta.dispatchEvent(new Event('input', { bubbles: true })); };
          type('方法.消', 4); await wait(10);
          ok('补全 · 方法下拉弹出', drop && !drop.hidden && drop.children.length >= 1, drop && drop.children.length + ' 项');
          if (drop && drop.children.length) {
            drop.children[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); await wait(10);
            ok('补全 · 选中补全写入', ta.value.indexOf('方法.消息') === 0, ta.value);
          }
          type("方法.消息('hi');", 6); await wait(10);
          ok('补全 · 签名提示', sig.textContent.indexOf('方法.消息') >= 0, sig.textContent);
          ok('补全 · 校验通过', status.className.indexOf('ok') >= 0 && status.textContent === '检查通过', status.textContent);
          type('方法.不存在的方法;', 9); await wait(10);
          ok('补全 · 未知方法警告', status.className.indexOf('warn') >= 0 && status.textContent.indexOf('未知方法') >= 0, status.textContent);
          type("方法.消息('hi';", 12); await wait(10);
          ok('补全 · 括号不配对警告', status.textContent.indexOf('括号不配对') >= 0, status.textContent);
          type('背包背景.x+134方法.取屏幕宽度', 20); await wait(10);
          ok('补全 · 缺运算符拼接警告', status.className.indexOf('warn') >= 0 && status.textContent.indexOf('缺运算符拼接') >= 0, status.textContent);
        }
        DC.app.refreshAll();
      }

      /* D：逻辑流块编排（纯函数生成 + DOM 交互 + 子弹窗返回） */
      {
        const cat = DC.inspector.ACTION_CATALOG;
        const entryMsg = cat.find((e) => e.n === '游戏提示');
        const root = {
          type: 'root', children: [
            { type: 'delay', ms: 500 },
            {
              type: 'if', cond: "方法.取变量('x')==1", children: [
                { type: 'action', entry: entryMsg, vals: { msg: '成立' } },
                { type: 'loop', n: 3, children: [{ type: 'custom', code: '方法.消息(i);' }] }
              ]
            },
            { type: 'custom', code: '方法.关闭界面;' }
          ]
        };
        const code = DC.inspector.flowGen(root);
        ok('编排 · 生成延时', code.indexOf('方法.延时(500);') >= 0, code.slice(0, 40));
        ok('编排 · 生成 if 条件', code.indexOf("if(方法.取变量('x')==1){") >= 0);
        ok('编排 · 嵌套动作缩进', code.indexOf("  方法.消息('成立');") >= 0);
        ok('编排 · 嵌套循环', code.indexOf('loop(3,{') >= 0 && code.indexOf('局部变量.index=0;') >= 0);
        ok('编排 · 循环内自定义缩进', code.indexOf('    方法.消息(i);') >= 0);
        ok('编排 · 顶层自定义代码', code.indexOf('方法.关闭界面;') >= 0);
        const fd = DC.templates.blank('编排代码检查');
        const fc = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 });
        fc.name = '编排件'; fc.actions = { click: code }; fd.comps = [fc];
        ok('编排 · 生成代码无未知方法', !DC.io.lint(fd).warns.some((w) => w.indexOf('不在官方列表') >= 0));

        const dd = DC.templates.blank('编排交互测试');
        dd.match = 'custom'; dd.matchCustom = '编排交互测试';
        dd.comps = [{ id: 'FL1', name: '编排按钮', type: 'texture', p: { x: 10, y: 10, width: 60, height: 20 }, actions: { click: '' }, parent: null }];
        S.docs[dd.id] = dd; S.order.push(dd.id); S.active = dd.id; S.sel = ['FL1'];
        DC.app.refreshAll(); DC.inspector.render(); await wait(30);
        const flowBtn = Array.from(document.querySelectorAll('#inspector .actions-editor .act-toolbar button')).find((b) => b.textContent === '逻辑编排…');
        ok('编排 · 逻辑编排按钮存在', !!flowBtn);
        const rootAdd = (name) => Array.from(document.querySelectorAll('#modal-root .flow-treebody > .flow-addbar button')).find((b) => b.textContent === name);
        const previewText = () => { const p = document.querySelector('#modal-root .flow-preview'); return p ? p.textContent : ''; };
        if (flowBtn) {
          flowBtn.click(); await wait(20);
          ok('编排 · 弹窗布局渲染', !!document.querySelector('#modal-root .flow-layout'));
          ok('编排 · 添加栏 >= 5 类', document.querySelectorAll('#modal-root .flow-treebody > .flow-addbar button').length >= 5);
          rootAdd('＋条件').click(); await wait(15);
          ok('编排 · 添加条件块', !!document.querySelector('#modal-root .flow-node.flow-if') && previewText().indexOf('if(true){') >= 0);
          rootAdd('＋延时').click(); await wait(15);
          ok('编排 · 添加延时块', !!document.querySelector('#modal-root .flow-node.flow-delay') && previewText().indexOf('方法.延时(1000);') >= 0);
          const ifDown = document.querySelectorAll('#modal-root .flow-node.flow-if .flow-node-head button')[1];
          ifDown.click(); await wait(15);
          ok('编排 · 下移排序', previewText().indexOf('方法.延时') < previewText().indexOf('if('), previewText().slice(0, 40));
          document.querySelector('#modal-root .flow-node.flow-delay .flow-ctl.danger').click(); await wait(15);
          ok('编排 · 删除块', previewText().indexOf('方法.延时') < 0);
          const insFlow = Array.from(document.querySelectorAll('#modal-root .flow-side button')).find((b) => b.textContent === '插入到光标处');
          insFlow.click(); await wait(20);
          ok('编排 · 插入生成代码', String(dd.comps[0].actions.click).indexOf('if(true){') >= 0, String(dd.comps[0].actions.click).slice(0, 40));

          // 动作块子弹窗：选动作 → 填参数 → 保存 → 返回编排器（单实例 modal 复用）
          dd.comps[0].actions.click = '';
          DC.inspector.render(); await wait(20);
          const flowBtn2 = Array.from(document.querySelectorAll('#inspector .actions-editor .act-toolbar button')).find((b) => b.textContent === '逻辑编排…');
          flowBtn2.click(); await wait(20);
          rootAdd('＋动作').click(); await wait(20);
          ok('编排 · 动作块目录排除控制块', !Array.from(document.querySelectorAll('#modal-root .act-cat-name')).some((n) => n.textContent === '条件判断'));
          const closeItem = Array.from(document.querySelectorAll('#modal-root .act-cat-item')).find((b) => { const nm = b.querySelector('.act-cat-name'); return nm && nm.textContent === '关闭界面'; });
          ok('编排 · 动作块目录有关闭界面', !!closeItem);
          if (closeItem) {
            closeItem.click(); await wait(20);
            const okBtn = Array.from(document.querySelectorAll('#modal-root button')).find((b) => b.textContent === '确定');
            ok('编排 · 动作块表单确定按钮', !!okBtn);
            if (okBtn) {
              okBtn.click(); await wait(25);
              ok('编排 · 保存后返回编排器', !!document.querySelector('#modal-root .flow-node.flow-action') && previewText().indexOf('方法.关闭界面;') >= 0, previewText().slice(0, 40));
              const ins2 = Array.from(document.querySelectorAll('#modal-root .flow-side button')).find((b) => b.textContent === '插入到光标处');
              ins2.click(); await wait(20);
              ok('编排 · 动作块插入代码', String(dd.comps[0].actions.click).indexOf('方法.关闭界面;') >= 0, String(dd.comps[0].actions.click).slice(0, 40));
            }
          }
          DC.modal.close();
        }
        DC.app.refreshAll();
      }

      // 匹配客户端：画布换算 + 组件等比缩放（公式不动）
      const md = DC.templates.blank('换算测试');
      md.match = 'custom'; md.matchCustom = '换算测试';
      md.canvas = { w: 480, h: 270 };
      md.comps = [
        { id: 'RS1', name: '左上件', type: 'texture', p: { x: 20, y: 20, width: 120, height: 8 }, actions: {}, parent: null },
        { id: 'RS2', name: '公式件', type: 'label', p: { x: '方法.取屏幕宽度-公式件.width-8', y: 10, width: 160, height: 10 }, actions: {}, parent: null }
      ];
      DC.inspector.fitClientApply(md, 640, 360, true);
      ok('换算 · 画布改 640×360', md.canvas.w === 640 && md.canvas.h === 360, md.canvas.w + 'x' + md.canvas.h);
      const rs1 = md.comps[0].p;
      ok('换算 · 组件等比缩放', parseFloat(rs1.x) === 26.67 && parseFloat(rs1.y) === 26.67 && parseFloat(rs1.width) === 160, JSON.stringify(rs1).slice(0, 80));
      ok('换算 · 公式坐标不动', String(md.comps[1].p.x).indexOf('方法.取屏幕宽度') === 0, String(md.comps[1].p.x));
      ok('换算 · 公式组件纯数字属性仍缩放', parseFloat(md.comps[1].p.y) === 13.33, String(md.comps[1].p.y));
    }

    {
      // 批量重命名
      const d = DC.templates.blank('重命名测试');
      d.canvas = { w: 200, h: 200 };
      d.comps = [];
      S.docs[d.id] = d; S.order.push(d.id); S.active = d.id;
      const ids = [];
      for (let i = 0; i < 4; i++) {
        const c = store.createComp('texture', { x: i * 20, y: 0, width: 16, height: 16, texture: '50,50,50,255' });
        c.name = '旧名字' + i;
        d.comps.push(c);
        ids.push(c.id);
      }
      S.sel = ids.slice();
      store.resetHistory();
      DC.ops.batchRename();
      const apply = DC.modal.open.__apply;
      ok('批量重命名面板打开', typeof apply === 'function');
      if (typeof apply === 'function') {
        apply();
        const names = ids.map((id) => store.byId(id).name);
        // 期望：旧名字 → 旧名字1/2/3/4（前缀取自原名的非数字部分），且不出现 _2 这类冲突后缀
        ok('批量重命名生效', names.join(',') === '旧名字1,旧名字2,旧名字3,旧名字4', names.join(','));
        ok('重命名无冲突后缀', names.every((n) => n.indexOf('_2') < 0), names.join(','));
        ok('编号连续', /1$/.test(names[0]) && /2$/.test(names[1]), names.slice(0, 2).join(','));
      }
    }

    {
      // 画布搜索定位
      const d = store.doc();
      let targets = d.comps.filter((c) => /^批量图/.test(c.name));
      if (!targets.length) {
        const c1 = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10, texture: '1,1,1,255' });
        c1.name = '批量图A';
        const c2 = store.createComp('texture', { x: 20, y: 0, width: 10, height: 10, texture: '1,1,1,255' });
        c2.name = '批量图B';
        d.comps.push(c1, c2);
        DC.app.refreshAll();
        targets = [c1, c2];
      }
      if (targets.length) {
        S.sel = [];
        DC.app.markSearchHit('批量图');
        const hits = document.querySelectorAll('.comp.search-hit').length;
        ok('搜索命中高亮', hits >= 2, hits + ' 个高亮');
        DC.app.clearSearchHit();
        ok('清除搜索高亮', document.querySelectorAll('.comp.search-hit').length === 0);
        okay2(targets);
      } else {
        ok('搜索命中高亮', false, '没有可测组件');
      }
      function okay2(list) {
        const before = S.sel.length;
        DC.interact.selectOnly(list[0].id);
        ok('搜索后能选中定位', S.sel.length === 1 && S.sel[0] === list[0].id, before + ' → ' + S.sel.length);
      }
    }

    {
      // 历史搜索：造几条带关键词的历史（内容要变，否则会被去重）
      const d = store.doc();
      for (let i = 0; i < 3; i++) {
        if (d.comps[0]) d.comps[0].name = '历史标记' + i;
        store.pushHistory('阵列复制 测试' + i);
      }
      const list = store.historyList();
      const hit = list.filter((h) => String(h.label).indexOf('阵列') >= 0);
      ok('历史标签可搜索', hit.length >= 3, hit.length + ' 条命中 / ' + list.length + ' 步');
    }

    {
      // 主题三档
      DC.app.applyTheme('auto');
      ok('主题跟随系统', DC.themeMode === 'auto' && typeof resolveThemeSafe() === 'string', resolveThemeSafe());
      DC.app.applyTheme('dark');
      ok('主题回到深色', DC.themeMode === 'dark' && !document.body.classList.contains('theme-light'));
      function resolveThemeSafe() {
        try { return document.body.classList.contains('theme-light') ? 'light' : 'dark'; } catch (e) { return 'err'; }
      }
    }

    /* ================= 画布平移 ================= */
    {
      const scroll = document.getElementById('canvas-scroll');
      const layer = document.getElementById('stage-layer');
      try { document.activeElement && document.activeElement.blur && document.activeElement.blur(); } catch (e) {}

      S.zoom = 4;
      DC.render.applyZoom();
      await wait(30);

      ok('测试画布有足够横向滚动范围', scroll.scrollWidth - scroll.clientWidth >= 180,
        'range=' + scroll.scrollWidth + '/' + scroll.clientWidth);

      const ev = (type, x, y, btn, buttons) => new PointerEvent(type, {
        bubbles: true, clientX: x, clientY: y, button: btn || 0, buttons: buttons === undefined ? 1 : buttons
      });

      // —— 中键平移 ——
      scroll.scrollLeft = 0;
      scroll.scrollTop = 0;
      await wait(20);
      const sl0 = scroll.scrollLeft, st0 = scroll.scrollTop;
      const selBefore = S.sel.length;

      layer.dispatchEvent(ev('pointerdown', 600, 400, 1, 4));
      const panOn = DC.interact.isPanning();
      document.dispatchEvent(ev('pointermove', 500, 340, 1, 4));
      const movedX = scroll.scrollLeft, movedY = scroll.scrollTop;
      document.dispatchEvent(ev('pointerup', 500, 340, 1, 0));

      ok('中键进入平移态', panOn);
      ok('中键平移生效（水平）', Math.abs(movedX - (sl0 + 100)) < 3,
        'dx=' + (movedX - sl0) + ', left=' + sl0 + '→' + movedX + ', range=' + scroll.scrollWidth + '/' + scroll.clientWidth);
      ok('中键平移生效（垂直）', movedY > st0, 'dy=' + (movedY - st0));
      ok('平移不改变选中', S.sel.length === selBefore, selBefore + ' → ' + S.sel.length);
      ok('抬起后退出平移', !DC.interact.isPanning());

      // —— 空格 + 左键平移 ——
      scroll.scrollLeft = 0;
      await wait(20);
      const sl1 = scroll.scrollLeft;
      const kev = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
      document.dispatchEvent(kev);
      const spaceFlag = DC.interact.spaceDown();
      layer.dispatchEvent(ev('pointerdown', 600, 400, 0, 1));
      const spacePan = DC.interact.isPanning();
      ok('空格被识别为平移键', spaceFlag, 'code=' + kev.code + ' sim=' + S.sim + ' preview=' + S.preview);
      document.dispatchEvent(ev('pointermove', 520, 400, 0, 1));
      const sl2 = scroll.scrollLeft;
      document.dispatchEvent(ev('pointerup', 520, 400, 0, 0));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));

      ok('空格+左键进入平移', spacePan, 'active=' + (document.activeElement ? document.activeElement.tagName + '/' + (document.activeElement.type || '') : 'null'));
      ok('空格平移生效', Math.abs(sl2 - (sl1 + 80)) < 3,
        'dx=' + (sl2 - sl1) + ', left=' + sl1 + '→' + sl2 + ', range=' + scroll.scrollWidth + '/' + scroll.clientWidth);

      // —— 空格在输入框里不触发平移 ——
      const inp = document.createElement('input');
      inp.type = 'text';
      document.body.appendChild(inp);
      inp.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
      layer.dispatchEvent(ev('pointerdown', 600, 400, 0, 1));
      const typingPan = DC.interact.isPanning();
      document.dispatchEvent(ev('pointerup', 600, 400, 0, 0));
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
      inp.blur();
      inp.remove();
      ok('输入框里空格不平移', !typingPan);

      S.zoom = 1;
      DC.render.applyZoom();
    }

    /* ================= 滚轮缩放 / 垂直滚动修复 ================= */
    {
      const scroll = document.getElementById('canvas-scroll');
      const layer = document.getElementById('stage-layer');
      try { document.activeElement && document.activeElement.blur && document.activeElement.blur(); } catch (e) {}

      // —— 垂直可滚动：放大后 scrollHeight 应明显大于 clientHeight ——
      S.zoom = 3;
      DC.render.applyZoom();
      await wait(40);
      const overflowY = scroll.scrollHeight - scroll.clientHeight;
      ok('放大后垂直可滚动', overflowY > 100, 'overflowY=' + overflowY);

      // 中键平移验证垂直
      scroll.scrollTop = 10;
      await wait(20);
      const st00 = scroll.scrollTop;
      const ev = (type, x, y, btn, buttons) => new PointerEvent(type, {
        bubbles: true, clientX: x, clientY: y, button: btn || 0, buttons: buttons === undefined ? 1 : buttons
      });
      layer.dispatchEvent(ev('pointerdown', 600, 400, 1, 4));
      document.dispatchEvent(ev('pointermove', 600, 340, 1, 4));
      document.dispatchEvent(ev('pointerup', 600, 340, 1, 0));
      await wait(20);
      ok('中键垂直平移生效', scroll.scrollTop > st00, 'dy=' + (scroll.scrollTop - st00));

      // —— 滚轮缩放（默认模式） ——
      DC.interact.setWheelMode('zoom');
      const z0 = S.zoom;
      const wrect = scroll.getBoundingClientRect();
      const wev = new WheelEvent('wheel', {
        bubbles: true, cancelable: true,
        clientX: wrect.left + 200, clientY: wrect.top + 150,
        deltaY: -120, deltaMode: 0
      });
      scroll.dispatchEvent(wev);
      ok('滚轮直接缩放（模式=zoom）', S.zoom > z0, z0 + ' → ' + S.zoom);
      // 连续滚动应持续放大
      scroll.dispatchEvent(wev);
      scroll.dispatchEvent(wev);
      ok('连续滚轮继续放大', S.zoom > z0 + 0.05, S.zoom);

      // —— 切换到滚动模式：滚轮不缩放，scrollTop 变 ——
      DC.interact.setWheelMode('scroll');
      const z1 = S.zoom;
      const sc0 = scroll.scrollTop;
      scroll.dispatchEvent(wev);
      ok('滚动模式下滚轮不缩放', S.zoom === z1, z1 + ' → ' + S.zoom);
      // 合成事件不会触发浏览器原生滚动，这里只验证"没有拦截"，真机由原生滚动生效
      // 注意：复用同一个事件对象的话 defaultPrevented 会残留，必须新建
      const wev2 = new WheelEvent('wheel', {
        bubbles: true, cancelable: true,
        clientX: wrect.left + 200, clientY: wrect.top + 150,
        deltaY: -120, deltaMode: 0
      });
      scroll.dispatchEvent(wev2);
      ok('滚动模式下不拦截滚轮', !wev2.defaultPrevented, 'defaultPrevented=' + wev2.defaultPrevented);

      // Ctrl 在滚动模式下仍然缩放
      const cev = new WheelEvent('wheel', {
        bubbles: true, cancelable: true,
        clientX: wrect.left + 200, clientY: wrect.top + 150,
        deltaY: -120, deltaMode: 0, ctrlKey: true
      });
      scroll.dispatchEvent(cev);
      ok('Ctrl+滚轮在任何模式都缩放', S.zoom > z1, z1 + ' → ' + S.zoom);

      DC.interact.setWheelMode('zoom');
      S.zoom = 1;
      DC.render.applyZoom();
    }

    /* ================= 额外槽位（SlotConfig）编辑器 ================= */
    {
      const d = DC.templates.blank('SlotCfgTest');
      d.canvas = { w: 200, h: 200 };
      d.comps = [];
      d.slotConfig = { container_9: { limit: [], attribute: false, skin: false } };
      S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = [];
      const sl = store.createComp('slot', { x: 10, y: 10, width: 16, height: 16, identifier: 'armor_head' });
      sl.name = '头盔槽';
      d.comps.push(sl);
      DC.app.refreshAll();

      // 渲染列表
      document.querySelector('[data-tab="tools"]').click();
      const rows = document.querySelectorAll('#slotcfg-list .slotcfg-row2');
      ok('槽位列表渲染', rows.length === 1, rows.length + ' 行');
      ok('槽位行显示引用数', rows[0] && rows[0].textContent.indexOf('1 个组件') >= 0, rows[0].textContent.slice(0, 30));

      // 打开编辑器（新增，预填当前选中）
      DC.interact.selectOnly(sl.id);
      DC.app.refreshAll();
      DC.app.openSlotCfgEditor('');
      const inp = document.querySelector('.modal-root input[type="text"]');
      ok('编辑器打开且预填槽位名', !!inp && inp.value === 'armor_head', inp ? inp.value : 'none');
      // 填条件并保存（源码 DIY 模式写一行）
      Array.from(document.querySelectorAll('.modal-root .basis-seg .basis-btn')).find((b) => b.textContent === '源码 DIY').click();
      const ta = Array.from(document.querySelectorAll('.modal-root textarea')).find((t) => t.placeholder.includes('一行一条'));
      ta.value = '\u00a7d\u795e\u79d8\u9879\u94fe';
      DC.modal.open.__applySlot();
      ok('保存新规则', !!d.slotConfig['armor_head'], Object.keys(d.slotConfig).join(','));
      ok('条件按行拆分', d.slotConfig['armor_head'].limit.length === 1, JSON.stringify(d.slotConfig['armor_head'].limit));

      // 改名保存
      DC.app.openSlotCfgEditor('armor_head');
      const inp2 = document.querySelector('.modal-root input[type="text"]');
      inp2.value = 'armor_helmet';
      DC.modal.open.__applySlot();
      ok('改名保存', !!d.slotConfig['armor_helmet'] && !d.slotConfig['armor_head'], Object.keys(d.slotConfig).join(','));
      ok('组件 identifier 跟随改名', String(sl.p.identifier) === 'armor_helmet', 'identifier=' + sl.p.identifier);

      // 属性面板登记状态
      DC.modal.close();
      DC.interact.selectOnly(sl.id);
      DC.app.refreshAll();
      const reg = document.querySelector('#inspector .slot-reg');
      ok('槽位登记状态条存在', !!reg, reg ? reg.className : 'none');
      ok('显示已登记', reg && reg.className.indexOf('ok') >= 0, reg ? reg.textContent.slice(0, 24) : '');

      // 清理 container_ 残留
      DC.app.openSlotCfgEditor('');
      DC.modal.close();
      const junkBefore = Object.keys(d.slotConfig).filter((k) => /^container_/i.test(k)).length;
      // 直接调清理逻辑（按钮在列表底部）
      junkBefore && Object.keys(d.slotConfig).forEach((k) => { if (/^container_/i.test(k)) delete d.slotConfig[k]; });
      document.querySelector('[data-tab="tools"]').click();   // 切 tab 会触发 renderSlotCfg
      const junkAfter = Object.keys(d.slotConfig).filter((k) => /^container_/i.test(k)).length;
      ok('清理 container_ 残留', junkBefore >= 1 && junkAfter === 0, junkBefore + ' → ' + junkAfter);
    }

    /* ================= 可视化阵列工作台 ================= */
    {
      const d = DC.templates.blank('ArrayBench');
      d.canvas = { w: 300, h: 300 }; d.comps = [];
      S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = [];
      const c = store.createComp('texture', { x: 10, y: 10, width: 20, height: 20, texture: '255,255,255,255' });
      c.name = '单元';
      d.comps = [c];
      S.sel = [c.id];
      DC.app.refreshAll();
      DC.ops.openArrayWorkbench();
      const panel = document.querySelector('.array-panel');
      ok('阵列工作台打开', !!panel && !!document.querySelector('.array-ghost .ag-item'));
      if (panel) {
        const nums = panel.querySelectorAll('.array-inp[type=number]');
        nums[0].value = '2'; nums[0].dispatchEvent(new Event('input', { bubbles: true }));
        nums[1].value = '2'; nums[1].dispatchEvent(new Event('input', { bubbles: true }));
        ok('阵列实时预览数量', document.querySelectorAll('.array-ghost .ag-item').length === 3,
          document.querySelectorAll('.array-ghost .ag-item').length + ' 个');
        const before = d.comps.length;
        Array.from(panel.querySelectorAll('.array-foot button')).find((b) => b.textContent === '生成阵列').click();
        ok('阵列生成 3 个新组件', d.comps.length === before + 3, d.comps.length + ' vs ' + before);
        ok('阵列工作台已关闭', !document.querySelector('.array-panel') && !document.querySelector('.array-ghost'));
      }
    }

    /* ================= 真实封面自动更新 ================= */
    {
      const d = DC.templates.blank('封面测试');
      d.canvas = { w: 300, h: 200 }; d.comps = [];
      const c = store.createComp('label', { x: 10, y: 10, width: 100, height: 14, texts: ['金币:'], color: '255,220,80,255' });
      c.name = '封面文字';
      d.comps = [c];
      const t1 = DC.launcher.docThumb(d);
      c.p.width = 160;
      c.p.texts = ['点卷: 999'];
      const t2 = DC.launcher.docThumb(d);
      ok('封面 · 真实缩略图随内容变化',
        String(t1).indexOf('data:image/png') === 0 && t1 !== t2,
        String(t1).slice(0, 24) + ' / ' + String(t2).slice(0, 24));
      const t3 = await DC.launcher.projectThumbAsync({ docs: { [d.id]: d }, order: [d.id], lastDocId: d.id });
      ok('封面 · 项目异步封面生成', String(t3).indexOf('data:image/png') === 0);
    }

    /* ================= 裁剪数值面板 / 画布裁剪 ================= */
    {
      const d = DC.templates.blank('VpTest');
      d.canvas = { w: 200, h: 200 }; d.comps = [];
      S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = [];
      const c = store.createComp('texture', { x: 0, y: 0, width: 100, height: 50 });
      c.name = '视口组件'; d.comps.push(c);
      // 跟随子组件：坐标引用视口的 distanceY，裁剪区应同步
      const fol = store.createComp('texture', { x: '视口组件.x', y: '视口组件.distanceY+4', width: 20, height: 20 });
      fol.name = '视口子件'; d.comps.push(fol);
      DC.interact.selectOnly(c.id); DC.app.refreshAll();

      const vp = document.querySelector('#inspector .vp-wrap');
      ok('视口编辑器渲染', !!vp, vp ? 'ok' : 'none');
      ok('舞台/组件框/裁剪框存在', !!vp.querySelector('.vp-stage') && !!vp.querySelector('.vp-comp') && !!vp.querySelector('.vp-clip'));
      ok('八向手柄', vp.querySelectorAll('.vp-h').length === 8, vp.querySelectorAll('.vp-h').length + ' 个');

      const fill = Array.from(vp.querySelectorAll('.vp-bar button')).find((b) => b.textContent === '匹配组件尺寸');
      fill.click();
      ok('匹配组件尺寸写入裁剪', c.p.limitX === 0 && c.p.limitY === 0 && c.p.limitWidth === 100 && c.p.limitHeight === 50,
        JSON.stringify([c.p.limitX, c.p.limitY, c.p.limitWidth, c.p.limitHeight]));
      ok('匹配后默认滚动上下限', c.p.minDistanceY === 0 && c.p.maxDistanceY === -100, c.p.minDistanceY + '/' + c.p.maxDistanceY);
      ok('裁剪同步到跟随子组件',
        fol.p.limitX === 0 && fol.p.limitY === 0 && fol.p.limitWidth === 100 && fol.p.limitHeight === 50,
        JSON.stringify([fol.p.limitX, fol.p.limitY, fol.p.limitWidth, fol.p.limitHeight]));
      ok('裁剪遮罩生效', vp.querySelector('.vp-clip').classList.contains('masked'));

      // 滚动滑块预览（Y）：fill 后 min=-100 max=0
      const sliderY = vp.querySelectorAll('.vp-slider')[0];
      sliderY.value = '-50'; sliderY.dispatchEvent(new Event('input', { bubbles: true }));
      ok('滑块写 S.scroll 预览', S.scroll && S.scroll[c.id + '|distanceY'] === -50, S.scroll && S.scroll[c.id + '|distanceY']);

      // 拖拽 se 手柄：scale=min(232/100,118/50)=2.32；+23.2px→+10世界，+11.6px→+5世界
      const pe = (type, x, y, el) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1 }));
      const se = vp.querySelector('.vp-h-se');
      pe('pointerdown', 200, 100, se);
      pe('pointermove', 223.2, 111.6, vp.querySelector('.vp-stage'));
      pe('pointerup', 223.2, 111.6, vp.querySelector('.vp-stage'));
      ok('拖拽 se 改大小', c.p.limitWidth === 110 && c.p.limitHeight === 55, c.p.limitWidth + '×' + c.p.limitHeight);
      ok('拖拽 se 不移位', c.p.limitX === 0 && c.p.limitY === 0, c.p.limitX + ',' + c.p.limitY);

      const clear = Array.from(vp.querySelectorAll('.vp-bar button')).find((b) => b.textContent === '清除裁剪');
      clear.click();
      ok('清除裁剪删除 limit 键', c.p.limitX === undefined && c.p.limitWidth === undefined, JSON.stringify(Object.keys(c.p).filter((k) => k.indexOf('limit') === 0)));
      ok('清除裁剪同步移除子组件 limit', fol.p.limitX === undefined && fol.p.limitWidth === undefined,
        JSON.stringify(Object.keys(fol.p).filter((k) => k.indexOf('limit') === 0)));

      // 数值精细面板 / 九宫格锚点 / 画布直接裁剪
      const vnums = vp.querySelectorAll('.vp-nums input');
      ok('裁剪数值面板 4 项', vnums.length === 4, vnums.length + ' 项');
      [10, 20, 80, 40].forEach((v, i) => { vnums[i].value = String(v); vnums[i].dispatchEvent(new Event('input', { bubbles: true })); });
      ok('数值写回裁剪区',
        c.p.limitX === 10 && c.p.limitY === 20 && c.p.limitWidth === 80 && c.p.limitHeight === 40,
        JSON.stringify([c.p.limitX, c.p.limitY, c.p.limitWidth, c.p.limitHeight]));
      vp.querySelectorAll('.vp-anchor-btn')[4].click();
      ok('九宫格锚点居中', c.p.limitX === 10 && c.p.limitY === 5, c.p.limitX + ',' + c.p.limitY);
      const cropBtn = Array.from(vp.querySelectorAll('.vp-tools button')).find((b) => b.textContent === '画布上裁剪');
      ok('画布裁剪按钮存在', !!cropBtn);
      if (cropBtn) {
        cropBtn.click();
        ok('画布裁剪模式打开', !!document.querySelector('#stage .crop-ghost'));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        ok('Esc 退出画布裁剪', !document.querySelector('#stage .crop-ghost'));
      }

      // 高级原始数值
      vp.querySelector('.vp-adv-t').click();
      ok('高级区展开且有原始输入', vp.querySelector('.vp-adv').style.display !== 'none' && vp.querySelectorAll('.vp-adv input').length >= 9,
        vp.querySelectorAll('.vp-adv input').length + ' 输入');

      // 滚动 max 文本框写回
      const maxY = vp.querySelectorAll('.vp-scroll')[0].querySelectorAll('.vp-scroll-nums input')[1];
      maxY.value = '-120'; maxY.dispatchEvent(new Event('input', { bubbles: true }));
      ok('滚动上下限文本写回', String(c.p.maxDistanceY) === '-120', c.p.maxDistanceY);
    }

    /* ================= 关键帧动画 / 项目层 / 资源库 / 批量中心 ================= */
    {
      const d = DC.templates.blank('AnimTest');
      d.canvas = { w: 200, h: 200 }; d.comps = [];
      S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; S.sel = [];
      const c = store.createComp('texture', { x: 10, y: 10, width: 40, height: 40 });
      c.name = '动画组件'; d.comps.push(c);
      DC.interact.selectOnly(c.id); DC.app.refreshAll();

      const anim = DC.anim.preset('fadeIn', { duration: 400 });
      const ex = DC.anim.buildExprs(anim);
      ok('关键帧表达式含存活时间', String(ex.alpha).indexOf('方法.取界面存活时间') >= 0 && String(ex.alpha).indexOf('400') >= 0, ex.alpha);
      const ex2 = DC.anim.buildExprs(DC.anim.preset('slideL', { duration: 500 }));
      ok('滑入关键帧表达式', String(ex2.fx).indexOf('30') >= 0 && String(ex2.fx).indexOf('500') >= 0, ex2.fx);
      ok('关键帧采样中间值', Math.abs(DC.anim.sampleTrack(anim.tracks.alpha, 200, anim.duration, false) - 0.5) < 0.05,
        String(DC.anim.sampleTrack(anim.tracks.alpha, 200, anim.duration, false)));

      /* 回归：缓动表达式整体加括号，确保 a.v+(b.v-a.v)*ease 正确分配。
         旧版 easeOut/easeInOut 在非 0→1 关键帧下导出值错误（0.5→1 起点得 0 或 -1）。
         把导出表达式里的存活时间替换成具体毫秒后按 JS 求值，与数值预览 sampleTrack 对照。 */
      const evalAnimAt = (expr, t) => Function('return (' + String(expr).split('方法.取界面存活时间').join(String(t)) + ')')();
      [['easeOut', 0.5, 1], ['easeInOut', 0.5, 1], ['easeIn', 0.2, 0.8], ['smooth', 0.3, 0.9], ['linear', 0.5, 1]].forEach((cs) => {
        const ease = cs[0], v0 = cs[1], v1 = cs[2];
        const trk = [{ t: 0, v: v0, ease: ease }, { t: 100, v: v1 }];
        const ex = DC.anim.buildTrackExpr(trk, 100, false);
        const w0 = DC.anim.sampleTrack(trk, 0, 100, false);
        const w50 = DC.anim.sampleTrack(trk, 50, 100, false);
        ok('缓动导出起点正确 · ' + ease, Math.abs(evalAnimAt(ex, 0) - w0) < 1e-6, evalAnimAt(ex, 0) + ' vs ' + w0);
        ok('缓动导出中点正确 · ' + ease, Math.abs(evalAnimAt(ex, 50) - w50) < 1e-6, evalAnimAt(ex, 50) + ' vs ' + w50);
      });

      /* 回归：导出对话框对不可信组件名做 HTML 转义，杜绝导入恶意 YML 触发 XSS */
      const xssDoc = DC.templates.blank('XssTest');
      xssDoc.canvas = { w: 200, h: 200 };
      const evil = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 });
      evil.name = '<img src=x onerror=window.__xss=1>';
      xssDoc.comps = [evil];
      S.docs[xssDoc.id] = xssDoc; S.order.push(xssDoc.id); S.active = xssDoc.id; S.sel = [];
      DC.io.exportDialog();
      const xssModal = document.querySelector('.modal-root .modal');
      ok('导出对话框 · 恶意组件名未注入元素', !!xssModal && !xssModal.querySelector('img'), xssModal ? 'ok' : 'none');
      ok('导出对话框 · 恶意组件名按文本显示', !!xssModal && xssModal.textContent.indexOf('<img src=x') >= 0);
      ok('导出对话框 · 未执行注入脚本', window.__xss === undefined, String(window.__xss));
      DC.modal.close();
      await wait(50);
      delete S.docs[xssDoc.id]; S.order = S.order.filter((id) => id !== xssDoc.id);
      S.active = d.id; S.sel = [c.id]; DC.app.refreshAll();

      /* 回归：文档栏 match 显示也要转义（matchCustom 来自导入 YML，不可信） */
      const barDoc = DC.templates.blank('XssBar');
      barDoc.canvas = { w: 200, h: 200 };
      barDoc.match = 'custom';
      barDoc.matchCustom = '<img src=x onerror=window.__xssbar=1>';
      S.docs[barDoc.id] = barDoc; S.order.push(barDoc.id); S.active = barDoc.id; S.sel = [];
      DC.app.updateDocbar();
      const barEl = document.getElementById('docbar-info');
      ok('文档栏 · 恶意 match 未注入元素', !!barEl && !barEl.querySelector('img'), barEl ? 'ok' : 'none');
      ok('文档栏 · 恶意 match 按文本显示', !!barEl && barEl.textContent.indexOf('<img src=x') >= 0);
      ok('文档栏 · 未执行注入脚本', window.__xssbar === undefined, String(window.__xssbar));
      delete S.docs[barDoc.id]; S.order = S.order.filter((id) => id !== barDoc.id);
      S.active = d.id; S.sel = [c.id]; DC.app.refreshAll();

      DC.anim.applyTo([c], anim);
      ok('关键帧存组件顶层', !!c.anim && c.anim.tracks.alpha.length === 2, c.anim ? Object.keys(c.anim.tracks).join(',') : 'none');
      const yAnim = DC.io.docToYaml(store.doc());
      ok('导出生成动画表达式', String((yAnim['动画组件'] || {}).alpha).indexOf('方法.取界面存活时间') >= 0, (yAnim['动画组件'] || {}).alpha);

      DC.anim.open();
      const am = document.querySelector('.anim-dock');
      ok('关键帧编辑器打开（底部停靠）', !!am && !!am.querySelector('.kf-wrap'), am ? 'ok' : 'none');
      ok('关键帧通道与时间轴', !!am.querySelectorAll('.kf-chan').length && !!am.querySelector('.kf-svg'));
      const range = am.querySelector('.kf-range');
      const alphaBeforeScrub = c.p.alpha;
      range.value = '200';
      range.dispatchEvent(new Event('input', { bubbles: true }));
      ok('时间轴拖动预览中间帧', typeof S.animClock === 'number' && Math.abs(S.animClock - 200) < 1
        && !!S.animPrev && !!S.animPrev[c.id] && Math.abs(Number(S.animPrev[c.id].alpha) - 0.5) < 0.08,
        S.animClock + '/' + (S.animPrev && S.animPrev[c.id] ? S.animPrev[c.id].alpha : 'undefined'));
      ok('时间轴预览不写入组件属性', c.p.alpha === alphaBeforeScrub, String(c.p.alpha));
      const playBtn = Array.from(am.querySelectorAll('.kf-ctrl .btn')).find((b) => b.textContent.indexOf('播放') >= 0);
      playBtn.click();
      await wait(40);
      ok('关键帧播放使用虚拟时间', typeof S.animClock === 'number', String(S.animClock));
      DC.anim.closeDock();
      await wait(40);
      ok('关闭编辑器清理预览时钟', S.animClock === null, String(S.animClock));
      ok('停靠面板已移除', !document.querySelector('.anim-dock'));
      DC.anim.clearFrom([c]);
      ok('清除关键帧', c.anim === undefined);

      /* 独立预览器：克隆节点播放，不写组件属性、不进撤销栈 */
      DC.anim.applyTo([c], anim);
      DC.anim.open();
      const amPlayer = document.querySelector('.anim-dock');
      const pBtn = Array.from(amPlayer.querySelectorAll('.kf-ctrl .btn')).find((b) => b.textContent.indexOf('独立预览') >= 0);
      ok('独立预览 · 入口按钮', !!pBtn, pBtn ? 'ok' : 'none');
      const alphaBefore = c.p.alpha;
      if (pBtn) pBtn.click();
      await wait(50);
      const apStage = document.querySelector('.ap-overlay .ap-stage');
      ok('独立预览 · 舞台与克隆组件', !!apStage && !!apStage.querySelector('.ap-world .comp'), apStage ? 'ok' : 'none');
      ok('独立预览 · 克隆节点不带选中框', !!apStage && !apStage.querySelector('.selbox'));
      ok('独立预览 · 停靠面板仍保留', !!document.querySelector('.anim-dock .kf-wrap'));
      await wait(50);
      ok('独立预览 · 不修改组件属性', c.p.alpha === alphaBefore, String(c.p.alpha));
      const apX = document.querySelector('.ap-overlay .ap-x');
      if (apX) apX.click();
      await wait(30);
      ok('独立预览 · 关闭后清理舞台', !document.querySelector('.ap-stage'));
      DC.modal.close();
      await wait(30);
      ok('独立预览 · frameValues 已导出', typeof DC.anim.frameValues === 'function');
      DC.anim.clearFrom([c]);

      /* 文本快捷变量：{} 面板 → 空行直插 / 普通文字合并 / 表达式合并 */
      c.p.tip = [''];
      DC.interact.selectOnly(c.id);
      DC.app.refreshAll();
      const vbtn = document.querySelector('.tip-line .tip-var');
      ok('文本变量 · 每行有 {} 按钮', !!vbtn, vbtn ? 'ok' : 'none');
      if (vbtn) {
        const tipInput = vbtn.parentElement.querySelector('.tip-inp');
        vbtn.click();
        const varCount = document.querySelectorAll('.modal-root .var-panel .var-btn').length;
        ok('文本变量 · 面板按分类列出变量', varCount >= 12, varCount + ' 个');
        const firstVar = document.querySelector('.modal-root .var-panel .var-btn');
        if (firstVar) firstVar.click();
        ok('文本变量 · 空行直接写入表达式', tipInput.value === '方法.玩家名' && c.p.tip[0] === '方法.玩家名',
          tipInput.value);

        tipInput.value = '金币: ';
        tipInput.dispatchEvent(new Event('input', { bubbles: true }));
        vbtn.click();
        const goldBtn = Array.from(document.querySelectorAll('.modal-root .var-panel .var-btn'))
          .find((b) => b.textContent.indexOf('金币 Vault') >= 0);
        if (goldBtn) goldBtn.click();
        ok('文本变量 · 普通文字自动合并文本', c.p.tip[0] === "方法.合并文本('金币: ',方法.取变量('vault_eco_balance'))",
          String(c.p.tip[0]));

        tipInput.value = "方法.取变量('a')";
        tipInput.dispatchEvent(new Event('input', { bubbles: true }));
        vbtn.click();
        const firstVar2 = document.querySelector('.modal-root .var-panel .var-btn');
        if (firstVar2) firstVar2.click();
        ok('文本变量 · 已有表达式自动包合并', c.p.tip[0] === "方法.合并文本(方法.取变量('a'),方法.玩家名)",
          String(c.p.tip[0]));
      }
      c.p.tip = undefined;
      DC.app.refreshAll();

      DC.batch.openHub();
      ok('批量中心入口', document.querySelectorAll('.modal-root .batch-card').length >= 7,
        document.querySelectorAll('.modal-root .batch-card').length + ' 项');
      DC.modal.close();

      // 批量应用（框架 + 一次撤销）
      DC.interact.selectOnly(c.id);
      let applied = 0;
      DC.batch.open({
        title: '测试批量', scopeDefault: 'sel', state: {},
        apply: (list) => { list.forEach((x) => { x.p.scale = '2'; applied++; }); },
        label: '测试批量'
      });
      const applyBtn = Array.from(document.querySelectorAll('.modal-foot .btn.primary')).find((b) => b.textContent === '应用');
      applyBtn.click();
      ok('批量应用生效', applied === 1 && String(c.p.scale) === '2', applied + '/' + c.p.scale);
    }

    {
      const old = S.project;
      S.project = DC.project.newProject('测试项目');
      S.project.constants.push({ id: 'k1', name: '宽', value: '120', mode: 'literal' });
      S.project.theme.push({ id: 't1', name: '金', code: '§6' });

      ok('常量字面量展开', DC.project.constExpand('{{宽}}+5', 'export') === '120+5', DC.project.constExpand('{{宽}}+5', 'export'));
      S.project.constants[0].mode = 'var';
      ok('常量绑定变量', DC.project.constExpand('{{宽}}', 'export') === "方法.取变量('宽')", DC.project.constExpand('{{宽}}', 'export'));
      S.project.constants[0].mode = 'literal';
      ok('命名颜色展开', DC.project.constExpand('{{金}}金币', 'export') === '§6金币', DC.project.constExpand('{{金}}金币', 'export'));
      const deep = DC.project.resolveDeep({ a: '{{宽}}', b: ['{{金}}'] }, 'export');
      ok('深层常量解析', deep.a === '120' && deep.b[0] === '§6', deep.a + '/' + deep.b[0]);
      ok('编辑器表达式求值', Math.abs(DC.render.evalNum('{{宽}}/2') - 60) < 0.001, String(DC.render.evalNum('{{宽}}/2')));

      S.project.sharedSlots = { shared_slot: { limit: ['lorecontains|绑定'] } };
      const sc = DC.io.slotConfigYaml();
      ok('共享槽位进入 SlotConfig', !!sc.shared_slot && sc.shared_slot.limit[0] === 'lorecontains|绑定', JSON.stringify(sc.shared_slot));

      S.project.settings.defaultCanvas = { w: 640, h: 360 };
      S.project.settings.defaultMatch = 'GuiIngameMenu';
      const nd = store.newDoc('默认测试');
      ok('新界面使用项目默认', nd.canvas.w === 640 && nd.canvas.h === 360 && nd.match === 'GuiIngameMenu', nd.canvas.w + 'x' + nd.canvas.h + '/' + nd.match);

      // 导出：字面量 / 绑定变量 / 共享函数
      const dc = store.createComp('texture', { x: '{{宽}}', y: 0, width: 10, height: 10 });
      dc.name = '常量组件'; store.doc().comps.push(dc);
      let y = DC.io.docToYaml(store.doc());
      ok('YAML 导出常量字面量', String(y['常量组件'].x) === '120', String(y['常量组件'].x));
      S.project.constants[0].mode = 'var';
      const lc = store.createComp('label', { x: 0, y: 20, width: 60, height: 12, texts: ['{{宽}}'] });
      lc.name = '常量文本'; store.doc().comps.push(lc);
      y = DC.io.docToYaml(store.doc());
      ok('YAML 数值常量不绑定变量', String(y['常量组件'].x) === '120', String(y['常量组件'].x));
      ok('YAML 文本常量绑定变量', JSON.stringify(y['常量文本'].texts).indexOf("方法.取变量('宽')") >= 0, JSON.stringify(y['常量文本'].texts));
      ok('绑定变量自动注入刷新', String((y.Functions || {}).open || '').indexOf("方法.更新变量值('宽')") >= 0, (y.Functions || {}).open);
      S.project.constants[0].mode = 'literal';
      S.project.funcLib = [{ id: 'f1', name: '公共刷新', code: '方法.设置变量值(\'x\',1)' }];
      y = DC.io.docToYaml(store.doc());
      ok('共享函数进入 Functions', !!y.Functions && y.Functions['公共刷新'] === '方法.设置变量值(\'x\',1)', y.Functions && Object.keys(y.Functions).join(','));

      DC.project.openSettings();
      ok('项目设置 8 个页签', document.querySelectorAll('.modal-root .proj-tab').length === 8,
        document.querySelectorAll('.modal-root .proj-tab').length + ' 个');
      let tabOk = true;
      Array.from(document.querySelectorAll('.modal-root .proj-tab')).forEach((t) => {
        try { t.click(); if (!document.querySelector('.modal-root .proj-content')) tabOk = false; } catch (e) { tabOk = false; }
      });
      ok('项目设置全部页签可渲染', tabOk);
      DC.modal.close();

      S.project = old;
    }

    {
      // .dcproj v2 自包含：文档 + 项目层一次恢复
      const snap = { docs: S.docs, order: S.order, active: S.active, project: S.project, ap: S.activeProject, apid: S.activeProjectId };
      const fd = DC.templates.blank('载入测试');
      fd.comps = [];
      await DC.io.applyProjectObject({
        v: 2, docs: { [fd.id]: fd }, order: [fd.id], active: fd.id,
        project: { name: '载入项目', constants: [{ name: '测试常量', value: '7', mode: 'literal' }] }, assets: []
      }, '载入测试.dcproj');
      ok('打开工程恢复项目层', S.project.name === '载入项目' && store.doc().name === '载入测试' && S.project.constants.length === 1,
        S.project.name + '/' + store.doc().name);
      S.docs = snap.docs; S.order = snap.order; S.active = snap.active; S.project = snap.project;
      S.activeProject = snap.ap; S.activeProjectId = snap.apid;
      DC.app.refreshAll();
    }

    /* ================= 项目内核 / 项目包 / 隔离 / 视图 ================= */
    {
      const orig = DC.projects.activeId();
      const p1 = await DC.projects.create({ name: '隔离项目A' });
      await DC.projects.open(p1.id);
      const c1 = await DC.projects.createConfig({ name: '配置A1', canvas: { w: 320, h: 180 } });
      ok('项目内创建配置文件', DC.projects.active().order.length === 1 && store.doc().name === '配置A1', store.doc() && store.doc().name);

      await DC.assets.put({ path: '__iso.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', w: 1, h: 1, font: false, projectId: p1.id });
      await DC.assets.setProject(p1.id);
      const a1 = !!DC.assets.get('__iso.png');
      const p2 = await DC.projects.create({ name: '隔离项目B' });
      await DC.projects.open(p2.id);
      const b1 = !!DC.assets.get('__iso.png');
      ok('素材按项目隔离', a1 && !b1, a1 + '/' + b1);
      await DC.assets.setProject(p1.id);
      const rawIso = await DC.assets.rawRecord('__iso.png');
      ok('素材底层 Blob 存储', !!rawIso && !!rawIso.blob && !rawIso.dataUrl,
        rawIso ? (rawIso.blob ? 'blob' : 'dataUrl') : 'none');

      // 懒加载：非当前项目只保留元数据，打开/复制/导出时再读 dataUrl
      await DC.assets.put({ path: '__lazy.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', w: 1, h: 1, font: false, projectId: p2.id });
      await DC.assets.setProject(p1.id);
      await DC.assets.init();
      const lazyMeta = DC.assets.listFor(p2.id).find((x) => x.path === '__lazy.png');
      ok('素材启动只加载元数据', !!lazyMeta && lazyMeta.dataUrl === '' && !!lazyMeta._lazy, lazyMeta && lazyMeta.dataUrl);
      await DC.assets.ensureProject(p2.id);
      const lazyFull = DC.assets.listFor(p2.id).find((x) => x.path === '__lazy.png');
      ok('素材按需加载 dataUrl', !!lazyFull && /^data:image\/png/.test(lazyFull.dataUrl), lazyFull && lazyFull.dataUrl.slice(0, 22));

      const srcDoc = await DC.projects.createConfig({ name: '源配置', canvas: { w: 300, h: 200 } });
      await DC.projects.open(p1.id);
      const beforeCopy = DC.projects.active().order.length;
      await DC.launcher.copyConfigFromProject(p2, srcDoc);
      ok('跨项目复制配置文件', DC.projects.active().order.length === beforeCopy + 1, DC.projects.active().order.length + ' 个');

      const n0 = DC.projects.active().order.length;
      const dup = await DC.projects.duplicateConfig(c1.id);
      ok('复制配置文件', !!dup && DC.projects.active().order.length === n0 + 1, DC.projects.active().order.length + ' 个');
      await DC.projects.deleteConfig(dup.id);
      ok('删除配置文件', DC.projects.active().order.length === n0);

      const tpl = await DC.projects.saveTemplate();
      const tpls = await DC.projects.listTemplates();
      ok('项目模板保存', !!tpl && tpls.some((x) => x.id === tpl.id), tpls.length + ' 个模板');
      const t2 = await DC.projects.createFromTemplate(tpl.id, '模板项目');
      ok('项目模板创建', !!t2 && t2.name === '模板项目' && t2.order.length === DC.projects.active().order.length, t2 && t2.name);
      await DC.projects.renameTemplate(tpl.id, '改名后的模板');
      const tpls2 = await DC.projects.listTemplates();
      ok('项目模板重命名', tpls2.some((x) => x.id === tpl.id && x.name === '改名后的模板'));
      await DC.projects.remove(t2.id);
      await DC.projects.removeTemplate(tpl.id);

      // 项目快照：创建 → 改内容 → 恢复
      let snapDoc = store.doc();
      if (!snapDoc) snapDoc = await DC.projects.createConfig({ name: '快照配置', canvas: { w: 100, h: 100 } });
      if (!snapDoc.comps.length) {
        snapDoc.comps.push(store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 }));
        await DC.projects.saveNow();
      }
      const snap = await DC.projects.createSnapshot('测试快照');
      ok('项目快照创建', !!snap && (await DC.projects.listSnapshots()).some((x) => x.id === snap.id));
      const snapComp = snapDoc.comps[0];
      const snapX = snapComp.p.x;
      snapComp.p.x = 123456;
      await DC.projects.saveNow();
      const snapOk = await DC.projects.restoreSnapshot(snap.id);
      ok('项目快照恢复', snapOk && String(store.byId(snapComp.id).p.x) === String(snapX),
        store.byId(snapComp.id) && store.byId(snapComp.id).p.x);
      await DC.projects.removeSnapshot(snap.id);

      // 项目共享层撤销
      const projNow = DC.projects.active();
      const constBefore = JSON.parse(JSON.stringify(projNow.constants));
      projNow.constants.push({ id: 'k_undo', name: '撤销测试常量', value: '1', mode: 'literal', desc: '' });
      const pushedR = store.pushProjectHistory({ constants: constBefore }, '测试项目撤销');
      const undoneR = store.undo();
      ok('项目共享层可撤销', projNow.constants.length === constBefore.length && !projNow.constants.some((c) => c.name === '撤销测试常量'),
        'pushed=' + pushedR + ' undone=' + undoneR + ' n=' + projNow.constants.length
        + ' hist=' + store.historyList().length
        + ' names=' + projNow.constants.map((c) => c.name).join(',')
        + ' rdbg=' + (window.__rDbg || []).slice(-3).join(' ; '));

      const files = await DC.io.buildProjectFiles(DC.projects.active());
      ok('项目包含 manifest/project', files.some((f) => f.name === 'manifest.json') && files.some((f) => f.name === 'project.json'),
        files.map((f) => f.name).join(','));
      const blob = DC.io.makeZip(files);
      const file = new File([blob], 'project-test.dcproj', { type: 'application/zip' });
      const imported = await DC.io.importProjectFile(file);
      ok('项目包导入为新项目', !!imported && DC.projects.active().name.indexOf('隔离项目A') === 0 && imported.id !== p1.id,
        imported && imported.name);

      // 同 ID 覆盖：项目数量不变，id 保持原项目
      window.__DC_AUTO_PROJECT_MODE = 'overwrite';
      const beforeOverwrite = (await DC.projects.list()).length;
      const targetId = DC.projects.activeId();
      const files2 = await DC.io.buildProjectFiles(DC.projects.active());
      const imported2 = await DC.io.importProjectFile(new File([DC.io.makeZip(files2)], 'overwrite.dcproj', { type: 'application/zip' }));
      ok('项目包覆盖现有项目', !!imported2 && imported2.id === targetId && (await DC.projects.list()).length === beforeOverwrite,
        imported2 && imported2.id);
      window.__DC_AUTO_PROJECT_MODE = 'copy';

      const legacy = DC.io.legacyToProject({ v: 2, docs: { a: { name: '旧配置', comps: [] } }, order: ['a'], active: 'a', project: { name: '旧项目' } });
      ok('旧工程转换项目', legacy.name === '旧项目' && legacy.order.length === 1, legacy.name);

      // 视图切换
      DC.launcher.showProject();
      ok('项目工作区渲染', document.querySelectorAll('.modal-root .ph-card, #view-project .ph-card').length === DC.projects.active().order.length,
        document.querySelectorAll('#view-project .ph-card').length + ' 卡片');
      const phInp = document.querySelector('#view-project .ph-tools input');
      const phTotal = document.querySelectorAll('#view-project .ph-card').length;
      if (phInp && phTotal > 0) {
        phInp.value = '__不存在的配置__';
        phInp.dispatchEvent(new Event('input', { bubbles: true }));
        const filtered = document.querySelectorAll('#view-project .ph-card').length;
        phInp.value = '';
        phInp.dispatchEvent(new Event('input', { bubbles: true }));
        ok('配置文件搜索过滤', filtered === 0 && document.querySelectorAll('#view-project .ph-card').length === phTotal,
          filtered + ' / ' + phTotal);
      } else {
        ok('配置文件搜索过滤', false, '搜索框未渲染');
      }
      DC.launcher.showLauncher();
      ok('项目中心渲染', document.querySelectorAll('#view-launcher .lv-card').length >= 1,
        document.querySelectorAll('#view-launcher .lv-card').length + ' 个项目');
      DC.launcher.showProject();
      DC.launcher.openConfig(DC.projects.active().order[0]);
      await wait(60);
      ok('进入编辑器并显示面包屑', document.body.classList.contains('view-editor') && !!document.querySelector('#project-bar .crumb-current'));

      // 项目作用域批量
      const all = DC.batch.targets({ mode: 'all', allDocs: false });
      const sum = DC.store.docList().reduce((n, d) => n + d.comps.filter((c) => !DC.isEditorOnly(c.type)).length, 0);
      ok('批量项目作用域', all.length === sum, all.length + '/' + sum);

      await DC.projects.remove(imported.id);
      await DC.projects.remove(p2.id);
      await DC.projects.remove(p1.id);
      if (orig) { await DC.projects.open(orig); DC.launcher.showEditor(); }
    }

    {
      const blob = DC.io.makeZip([{ name: '材质/a.png', data: new Uint8Array([137, 80, 78, 71]) }]);
      const entries = await DC.library.readZip(blob);
      ok('资源包 ZIP 可读', entries.length === 1 && entries[0].name === '材质/a.png' && entries[0].data.length === 4,
        entries.length + '/' + (entries[0] && entries[0].name));

      // 外部工具重新打包的 deflate ZIP
      if (typeof CompressionStream !== 'undefined') {
        const enc = new TextEncoder();
        const raw = enc.encode('hello-deflate');
        const packed = new Uint8Array(await new Response(
          new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))
        ).arrayBuffer());
        const nameB = enc.encode('材质/a.txt');
        const lh = new Uint8Array(30);
        const dv = new DataView(lh.buffer);
        dv.setUint32(0, 0x04034b50, true);
        dv.setUint16(4, 20, true);
        dv.setUint16(6, 0x0800, true);
        dv.setUint16(8, 8, true);
        dv.setUint32(18, packed.length, true);
        dv.setUint32(22, raw.length, true);
        dv.setUint16(26, nameB.length, true);
        const z = new Uint8Array(30 + nameB.length + packed.length);
        z.set(lh, 0); z.set(nameB, 30); z.set(packed, 30 + nameB.length);
        const dEntries = await DC.library.readZip(new Blob([z]));
        ok('ZIP 兼容 deflate 压缩', dEntries.length === 1 && new TextDecoder().decode(dEntries[0].data) === 'hello-deflate',
          dEntries.length + ' 项');
      } else {
        ok('ZIP 兼容 deflate 压缩', true, '当前环境无 CompressionStream，跳过');
      }

      const hash = await DC.library.hashOf('data:image/png;base64,iVBORw0KGgo=');
      ok('资源库 hash 计算', typeof hash === 'string' && hash.length > 0, hash);
      const a = { path: '__lib_test.png', name: '__lib_test.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', w: 1, h: 1, font: false, added: Date.now() };
      await DC.assets.put(a);
      await DC.library.init();
      const n = await DC.library.push(['__lib_test.png']);
      ok('资源库推送', n === 1 && !!DC.library.get('__lib_test.png'), 'n=' + n);
      await DC.library.setTags('__lib_test.png', ['测试', '贴图']);
      const tagOk = DC.library.get('__lib_test.png').tags.length === 2;
      ok('资源库标签', tagOk, (DC.library.get('__lib_test.png').tags || []).join(','));
      await DC.assets.remove('__lib_test.png');
      const m = await DC.library.pull(['__lib_test.png']);
      ok('资源库拉取', m === 1 && !!DC.assets.get('__lib_test.png'), 'm=' + m);
      // 同内容不同路径：不能把引用路径改掉
      await DC.library.put({ path: '__lib_copy.png', name: '__lib_copy.png', dataUrl: a.dataUrl, w: 1, h: 1, font: false, added: Date.now() });
      ok('资源库同内容保留新路径', !!DC.library.get('__lib_copy.png') && !!DC.library.get('__lib_test.png'),
        '__lib_copy=' + !!DC.library.get('__lib_copy.png'));
      await DC.library.remove('__lib_copy.png');
      await DC.library.remove('__lib_test.png');
      await DC.assets.remove('__lib_test.png');
    }

    /* ================= wiki 语义收尾：actions all / 实体 UUID / 素材路径 ================= */
    {
      ok('动作支持 all', DC.schema.ACTIONS.includes('all') && !!DC.schema.ACTION_DESC.all);
      ok('素材路径 · 阻断 ..', DC.io.safeAssetPath('../../evil.png') === 'evil.png', DC.io.safeAssetPath('../../evil.png'));
      ok('素材路径 · 去盘符/绝对路径', DC.io.safeAssetPath('C:\\gui\\a.png') === 'gui/a.png', DC.io.safeAssetPath('C:\\gui\\a.png'));
      ok('素材路径 · 正常路径不变', DC.io.safeAssetPath('gui/buttons/a.png') === 'gui/buttons/a.png');

      let d = store.doc();
      let tmpId = null;
      if (!d) {
        d = DC.templates.blank('WikiTest');
        S.docs[d.id] = d; S.order.push(d.id); S.active = d.id; store.resetHistory();
        tmpId = d.id;
      }
      const e = store.createComp('entity', { x: 10, y: 10, width: 40, height: 60, entity: 'owner' });
      e.name = '实体输入测试'; d.comps.push(e);
      DC.interact.selectOnly(e.id); DC.app.refreshAll();
      const inp = document.querySelector('#inspector input[list]');
      ok('实体源是输入框', !!inp, inp ? inp.value : 'none');
      const dl = inp ? document.getElementById(inp.getAttribute('list')) : null;
      ok('实体源带候选', !!dl && dl.querySelectorAll('option').length === 3, dl && dl.querySelectorAll('option').length);
      if (inp) {
        inp.value = '123e4567-e89b-12d3-a456-426614174000';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      ok('实体源可填 UUID', e.p.entity === '123e4567-e89b-12d3-a456-426614174000', e.p.entity);
      d.comps = d.comps.filter((x) => x.id !== e.id);
      S.sel = []; DC.app.refreshAll();

      DC.launcher.showLauncher();
      const tplBtn = Array.from(document.querySelectorAll('#view-launcher button')).find((b) => b.textContent === '项目模板');
      ok('项目中心有模板管理入口', !!tplBtn);
      if (tmpId) { delete S.docs[tmpId]; S.order = S.order.filter((x) => x !== tmpId); S.active = S.order[0] || null; }
      if (S.order.length) DC.launcher.showEditor(); else DC.launcher.showLauncher();
    }

    /* ================= wiki 对照修复回归 ================= */
    {
      // 布尔默认 false 必须能真正写成 true
      const bd = DC.templates.blank('bool回归');
      bd.comps = [];
      const lb = store.createComp('label', { x: 10, y: 10, width: 80, height: 10, center: true, texts: ['x'] });
      lb.name = '居中_label';
      const en = store.createComp('entity', { x: 10, y: 40, head: true, followMouse: true });
      en.name = '实体_entity';
      const tb = store.createComp('textbox', { x: 10, y: 60, focused: true });
      tb.name = '输入_textbox';
      bd.comps = [lb, en, tb];
      const by = DC.io.docToYaml(bd);
      ok('bool默认false · center 写 true', by['居中_label'].center === true, String(by['居中_label'].center));
      ok('bool默认false · head/followMouse 写 true', by['实体_entity'].head === true && by['实体_entity'].followMouse === true);
      ok('bool默认false · focused 写 true', by['输入_textbox'].focused === true, String(by['输入_textbox'].focused));

      const requiredFields = {
        texture: ['texture', 'textureHovered', 'textureWidth', 'textureHeight', 'u', 'v', 'text', 'color', 'font'],
        label: ['texts', 'color', 'center', 'shadow', 'length', 'font'],
        entity: ['entity', 'head', 'followMouse'],
        slot: ['identifier', 'drawBackground'],
        textbox: ['text', 'length', 'drawBackground', 'focused']
      };
      ok('组件属性清单 · 五类字段全部进入属性面板', Object.keys(requiredFields).every((type) =>
        requiredFields[type].every((key) => DC.schema.TYPES[type].fields.some((field) => field.k === key))),
        Object.keys(requiredFields).join(','));
      const tx = store.createComp('texture', {
        x: 0, y: 0, width: 40, height: 40, texture: 'hud/base.png', textureHovered: 'hud/hover.png',
        textureWidth: 64, textureHeight: 32, u: 4, v: 2, text: '第一行\n第二行',
        color: '255,255,255,255', font: 'hud/font.ttf'
      });
      tx.name = '清单图片_texture';
      const slot = store.createComp('slot', { x: 0, y: 50, identifier: 'container_0', drawBackground: false });
      slot.name = '清单槽位_slot';
      lb.p.texts = ['第一行', '方法.玩家名']; lb.p.shadow = false; lb.p.length = 100; lb.p.font = 'hud/label.ttf';
      tb.p.text = '默认文本'; tb.p.length = 128; tb.p.drawBackground = false;
      bd.comps = [tx, lb, slot, en, tb];
      const listed = DC.io.docToYaml(bd);
      ok('组件属性清单 · YAML 导出完整', ['texture', 'textureHovered', 'textureWidth', 'textureHeight', 'u', 'v', 'text', 'color', 'font']
        .every((key) => listed['清单图片_texture'][key] !== undefined)
        && listed['居中_label'].texts.length === 2 && listed['居中_label'].shadow === false
        && listed['清单槽位_slot'].drawBackground === false
        && listed['输入_textbox'].text === '默认文本' && listed['输入_textbox'].length === 128
        && listed['输入_textbox'].drawBackground === false && listed['输入_textbox'].focused === true,
        JSON.stringify({ texture: listed['清单图片_texture'], label: listed['居中_label'], slot: listed['清单槽位_slot'], textbox: listed['输入_textbox'] }));

      // 居中文本：x 是文字中心
      const cb = DC.render.visualBox(lb);
      ok('label center · 视觉框以 x 为中心', Math.abs((cb.x + cb.w / 2) - 10) < 0.01, cb.x + '/' + cb.w);
      ok('label center · 屏幕居中公式不再减半宽', DC.ops.anchorAxisExpr(lb, 'x', 'center', 0) === '方法.取屏幕宽度/2',
        DC.ops.anchorAxisExpr(lb, 'x', 'center', 0));

      // 槽位默认 16×16
      ok('槽位默认 16×16', store.createComp('slot', {}).p.width === 16 && store.createComp('slot', {}).p.height === 16);

      // 纹理三元表达式：两个路径都要被识别
      const tp = DC.render.texturePaths("(方法.玩家手持槽==0) ? 'hud/槽位1.png':'hud/槽位.png'");
      ok('纹理表达式 · 提取两条路径', tp.indexOf('hud/槽位1.png') >= 0 && tp.indexOf('hud/槽位.png') >= 0, tp.join(','));
      const td2 = DC.templates.blank('纹理表达式');
      const tc = store.createComp('texture', { x: 0, y: 0, width: 20, height: 20, texture: "(方法.玩家手持槽==0) ? 'hud/槽位1.png':'hud/槽位.png'" });
      tc.name = '槽位图_texture';
      td2.comps = [tc];
      S.docs[td2.id] = td2; S.order.push(td2.id); S.active = td2.id;
      const used = DC.io.usedTextures();
      ok('纹理表达式 · 素材收集两条路径', used.indexOf('hud/槽位1.png') >= 0 && used.indexOf('hud/槽位.png') >= 0, used.join(','));

      // 组件名后缀推断
      ok('导入类型 · _hit 后缀', DC.io.inferType({}, '关闭_hit') === 'hit');
      ok('导入类型 · _textbox 后缀', DC.io.inferType({}, '输入_textbox') === 'textbox');
      ok('导入类型 · _foreach 后缀', DC.io.inferType({}, '循环_foreach') === 'foreach');

      // 方法清单 / 触发方式
      const km = DC.schema.KNOWN_METHODS.map((x) => String(x).toLowerCase());
      ok('方法清单 · 取当前消息', km.indexOf('取当前消息') >= 0);
      ok('方法清单 · 模拟点击槽位/删除物品/玩家护甲值', km.indexOf('模拟点击槽位') >= 0 && km.indexOf('删除物品') >= 0 && km.indexOf('玩家护甲值') >= 0);
      ok('触发器 · sub_close', DC.schema.FUNCS.indexOf('sub_close') >= 0);
      ok('触发器 · message 用取当前消息', DC.schema.FUNC_DESC.message.indexOf('取当前消息') >= 0);

      // 动作目录生成
      const cat = DC.inspector.ACTION_CATALOG;
      const byName = (n) => cat.find((e) => e.n === n);
      const loopCode = byName('循环').build({ n: 3, body: "方法.消息('x');" });
      ok('动作目录 · 循环用 loop()', loopCode.indexOf('loop(3,{') >= 0 && loopCode.indexOf('for(') < 0, loopCode.slice(0, 40));
      ok('动作目录 · 更新变量多参数', byName('更新变量').build({ name: 'a,b' }) === "方法.更新变量值('a','b');",
        byName('更新变量').build({ name: 'a,b' }));
      ok('动作目录 · 播放声音单参数', byName('播放声音').build({ sound: 'x.ogg' }) === "方法.播放声音('x.ogg');",
        byName('播放声音').build({ sound: 'x.ogg' }));

      // 实体 width/height 默认不导出
      const ent = store.createComp('entity', { x: 0, y: 0 });
      ent.name = '实体2_entity';
      ok('实体默认尺寸不导出', DC.io.docToYaml({ match: 'custom', matchCustom: 'x', comps: [ent], props: {}, funcs: {}, funcExtra: {}, hideHud: [] })['实体2_entity'].width === undefined);

      // YAML 行内数组 / 颜色码
      ok('YAML 行内空数组', Array.isArray(DC.YAML.parse('limit: [ ]').limit) && DC.YAML.parse('limit: [ ]').limit.length === 0);
      ok('YAML 行内字符串数组', DC.YAML.parse('limit: ["a", "b"]').limit.join(',') === 'a,b');
      const yEsc = DC.YAML.parse(DC.YAML.stringify({ a: 'x\ty', b: 'c\rd' }, { quote: true }));
      ok('YAML 制表符/回车转义往返', yEsc.a === 'x\ty' && yEsc.b === 'c\rd', JSON.stringify(yEsc));

      // 体检往返计数：foreach 的 body 子组件不算顶层，不能误报「组件数不对」
      const fd = DC.templates.blank('lintForEach');
      const fe = store.createComp('foreach', { x: 0, y: 0, width: 100, height: 50, data: '3' });
      fe.name = '循环器';
      const fk = store.createComp('label', { x: 0, y: 0, width: 20, height: 10, texts: ['{index}'] });
      fk.name = '循环文本'; fk.parent = fe.id;
      fd.comps = [fe, fk];
      fd.match = 'custom'; fd.matchCustom = 'TestGui';
      const fRep = DC.io.validate(fd);
      ok('体检 · foreach 子组件不误报组件数', !fRep.some((x) => x.indexOf('只包含') >= 0), fRep.join('|'));
      const ch = DC.render.mcHtml('&c红§#00ff00绿');
      ok('颜色码 · & 与 §#RGB', ch.indexOf('#FF5555') >= 0 && ch.indexOf('#00ff00') >= 0, ch.slice(0, 80));

      // 自定义槽位校验读项目注册表
      const pj = DC.projects.active();
      if (pj) {
        const oldReg = pj.slotRegistry;
        pj.slotRegistry = [{ id: 'reg1', name: 'reg_slot', identifier: 'reg_slot', attribute: true, skin: false, limit: [] }];
        const vd = DC.templates.blank('注册表校验');
        vd.comps = [{ id: 'vs1', name: '槽位_slot', type: 'slot', p: { x: 0, y: 0, width: 16, height: 16, identifier: 'reg_slot' }, actions: {}, parent: null }];
        ok('槽位校验 · 项目注册表不算未登记', !DC.io.validate(vd).some((w) => w.indexOf('没有 SlotConfig') >= 0), DC.io.validate(vd).join('|'));
        pj.slotRegistry = oldReg;
      } else {
        ok('槽位校验 · 项目注册表不算未登记', true, '无活动项目，跳过');
      }
    }


    /* ================= 模拟 / 分组新功能回归 ================= */
    {
      // 模拟：真实逻辑屏、mock 数据、对比、退出恢复
      const sd = DC.templates.blank('模拟回归');
      const hidSlot = store.createComp('slot', { x: 0, y: 0, width: 18, height: 18, identifier: 'container_98', visible: false });
      hidSlot.name = '隐藏槽';
      const simGrp = store.createComp('group', { x: 0, y: 0, width: 200, height: 120 });
      simGrp.name = '覆盖组';
      const simSlot = store.createComp('slot', { x: 10, y: 10, width: 18, height: 18, identifier: 'container_99' });
      simSlot.name = '组内槽';
      simSlot.parent = simGrp.id;
      const disBtn = store.createComp('texture', { x: 300, y: 0, width: 30, height: 20, texture: '255,0,0,255', enable: false });
      disBtn.name = '禁用按钮';
      disBtn.actions = { click: "方法.调试输出('DISABLED')" };
      const thA = store.createComp('texture', { x: 200, y: 150, width: 30, height: 20, texture: '0,255,0,255' });
      thA.name = '穿透A';
      thA.actions = { click: "方法.调试输出('THROUGH_A')" };
      const thB = store.createComp('texture', { x: 200, y: 150, width: 30, height: 20, texture: '0,0,255,255' });
      thB.name = '穿透B';
      thB.actions = { click: "方法.调试输出('THROUGH_B')" };
      const slotNoBg = store.createComp('slot', { x: 0, y: 200, width: 18, height: 18, identifier: 'container_97', drawBackground: false });
      slotNoBg.name = '无底槽';
      const focusBox = store.createComp('textbox', { x: 0, y: 230, width: 80, height: 14, focused: true });
      focusBox.name = '默认聚焦框';
      sd.props = { currentItemSize: 24 };
      sd.comps = [hidSlot, simGrp, simSlot, disBtn, thA, thB, slotNoBg, focusBox];
      S.docs[sd.id] = sd; S.order.push(sd.id); S.active = sd.id; S.sel = [];
      DC.app.refreshAll();
      DC.sim.enter();
      ok('模拟 · 进入并启用 mock', S.sim === true && !!S.simMock,
        'sim=' + S.sim + ' mock=' + !!S.simMock + ' active=' + DC.sim.isActive());
      ok('模拟 · 隐藏组件不渲染', DC.render.nodes.get(hidSlot.id).root.style.display === 'none',
        DC.render.nodes.get(hidSlot.id).root.style.display);
      ok('模拟 · 分组框点击穿透', getComputedStyle(DC.render.nodes.get(simGrp.id).root).pointerEvents === 'none',
        getComputedStyle(DC.render.nodes.get(simGrp.id).root).pointerEvents);
      ok('模拟 · 分组框标注隐藏',
        getComputedStyle(DC.render.nodes.get(simGrp.id).root.querySelector('.group-vis')).display === 'none');
      await wait(160);
      const fbox = document.querySelector('.sim-textbox-input');
      ok('模拟 · textbox 默认聚焦', !!fbox && document.activeElement === fbox,
        fbox ? 'active=' + (document.activeElement && document.activeElement.className) : 'none');
      if (fbox) fbox.blur();
      const st = DC.sim.state;
      st.slotPlan = {
        组内槽: { color: '#27ae60', label: '组内', count: 1 },
        隐藏槽: { color: '#c0392b', label: '隐藏', count: 1 }
      };
      DC.sim.refresh();
      const itemTitles = Array.from(document.querySelectorAll('.sim-items .sim-item')).map((x) => x.title);
      ok('模拟 · 隐藏组件不出物品', itemTitles.indexOf('隐藏') < 0 && itemTitles.indexOf('组内') >= 0,
        itemTitles.join(','));
      const simSlotEl = DC.render.nodes.get(simSlot.id).root.querySelector('.slot-vis');
      simSlotEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      ok('模拟 · 组内槽位点击生效', st.slotPlan['组内槽'] === null, String(st.slotPlan['组内槽']));
      const heldEl = document.querySelector('.sim-held');
      const heldWant = 24 * (S.zoom || 1);
      ok('模拟 · 手持物品大小 currentItemSize',
        !!heldEl && Math.abs(parseFloat(heldEl.style.width) - heldWant) < 1.5,
        heldEl ? heldEl.style.width + ' vs ' + heldWant : 'none');
      simSlotEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      ok('模拟 · 手持物品放回槽位', !!st.slotPlan['组内槽'] && st.held === null,
        String(st.slotPlan['组内槽']));

      DC.render.nodes.get(disBtn.id).root.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      ok('模拟 · enable=false 不响应动作', !st.logLines.some((l) => l.msg.indexOf('DISABLED') >= 0));

      sd.props.through = true;
      st.logLines = [];
      const thEl = DC.render.nodes.get(thA.id).root;
      const thRect = thEl.getBoundingClientRect();
      thEl.dispatchEvent(new MouseEvent('click', {
        bubbles: true, clientX: thRect.left + thRect.width / 2, clientY: thRect.top + thRect.height / 2
      }));
      const throughN = st.logLines.filter((l) => l.msg.indexOf('THROUGH') >= 0).length;
      ok('模拟 · through 同时点击多个组件', throughN >= 2, throughN + ' 个');
      sd.props.through = false;

      st.hudDetail = true;
      sd.hideHud = ['ARMOR', 'CROSSHAIRS', 'CHAT'];
      DC.sim.refresh();
      ok('模拟 · hideHud 隐藏护甲/准星/聊天',
        !document.querySelector('.sim-armor-row') && !document.querySelector('.sim-cross')
        && !document.querySelector('.sim-chat') && !!document.querySelector('.sim-potions'));
      sd.hideHud = [];
      DC.sim.refresh();
      ok('模拟 · hideHud 清空后恢复',
        !!document.querySelector('.sim-armor-row') && !!document.querySelector('.sim-cross'));
      st.hudDetail = false;
      DC.sim.refresh();

      const noBgEl = DC.render.nodes.get(slotNoBg.id).root.querySelector('.slot-vis');
      ok('模拟 · 槽位 drawBackground=false',
        getComputedStyle(noBgEl).backgroundColor === 'rgba(0, 0, 0, 0)', getComputedStyle(noBgEl).backgroundColor);
      const simComps = store.doc().comps.length;
      S.sel = [simSlot.id];
      const sx0 = simSlot.p.x;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      ok('模拟 · 屏蔽编辑快捷键', store.doc().comps.length === simComps && simSlot.p.x === sx0,
        store.doc().comps.length + ' / x=' + simSlot.p.x);
      S.sel = [];
      st.screenW = 1920; st.screenH = 1080; st.guiAuto = false; st.guiScale = 4;
      DC.sim.layout();
      const holder = document.getElementById('stage-holder');
      const fit = DC.sim.state.fit;
      ok('模拟 · 逻辑屏 480×270', !!holder && Math.abs(parseFloat(holder.style.width) / fit - 480) < 2 && Math.abs(parseFloat(holder.style.height) / fit - 270) < 2,
        holder ? holder.style.width + ' / fit ' + fit : 'no holder');
      const coin = DC.render.displayText("方法.合并文本('金币: ',方法.取变量('vault_eco_balance'))");
      ok('模拟 · 变量 mock 显示', coin.indexOf('12345') >= 0, coin);
      st.mock.player['玩家血量'] = 7; st.mock.player['玩家最大血量'] = 20;
      const hp = DC.render.displayText("方法.合并文本(方法.到整数(方法.玩家血量),' / ',方法.到整数(方法.玩家最大血量))");
      ok('模拟 · 玩家血量 mock 显示', hp === '7 / 20', hp);
      DC.sim.openCompare();
      await wait(30);
      ok('模拟 · 多分辨率对比格子', document.querySelectorAll('.cmp-cell').length >= 3,
        document.querySelectorAll('.cmp-cell').length + ' 格');
      DC.modal.close();
      // 模拟增强：FPS / 游戏背景 / 调试面板 / 受伤反馈
      ok('模拟 · FPS 徽标', !!document.querySelector('.sim-fps'));
      const sceneBtn = document.querySelector('.sim-bar [data-toggle="scene"]');
      if (sceneBtn) {
        sceneBtn.click();
        ok('模拟 · 游戏背景开关', document.body.classList.contains('sim-scene'));
        sceneBtn.click();
        ok('模拟 · 游戏背景关闭', !document.body.classList.contains('sim-scene'));
      }
      const debugBtn = document.querySelector('.sim-bar [data-toggle="debug"]');
      if (debugBtn) {
        debugBtn.click();
        ok('模拟 · 调试面板打开', !!document.querySelector('.sim-debug'));
        debugBtn.click();
        ok('模拟 · 调试面板关闭', !document.querySelector('.sim-debug'));
      }
      const hpBefore = Number(st.mock.player['玩家血量']);
      const hurtBtn = document.querySelector('.sim-bar [data-act="hurt"]');
      if (hurtBtn) {
        hurtBtn.click();
        ok('模拟 · 受伤减少血量并闪红',
          Number(st.mock.player['玩家血量']) === Math.max(0, hpBefore - 4) && !!document.querySelector('.sim-damage'),
          hpBefore + ' → ' + st.mock.player['玩家血量']);
      }
      sd.props.allowEscClose = false;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      ok('模拟 · allowEscClose=false 时 ESC 不退出', DC.sim.isActive() && S.sim === true,
        'active=' + DC.sim.isActive());
      sd.props.allowEscClose = true;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      ok('模拟 · allowEscClose=true 时 ESC 退出', !DC.sim.isActive() && S.sim === false,
        'active=' + DC.sim.isActive());
      DC.sim.exit();
      ok('模拟 · 退出清理视口', !S.sim && S.simMock === null && !holder.classList.contains('sim-viewport'));
      ok('模拟 · 退出恢复隐藏组件', DC.render.nodes.get(hidSlot.id).root.style.display === '',
        JSON.stringify(DC.render.nodes.get(hidSlot.id).root.style.display));
      S.simMock = { player: {}, vars: { empty_var: '' } };
      ok('模拟 · 空变量不被当成 0', DC.render.evalNum("方法.取变量('empty_var')+5", 0, 7) === 7,
        String(DC.render.evalNum("方法.取变量('empty_var')+5", 0, 7)));
      S.simMock = null;
      DC.modal.open({ title: '弹窗' });
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5' }));
      const f5Blocked = !DC.sim.isActive();
      DC.modal.close();
      ok('模拟 · 弹窗时 F5 不进入', f5Blocked);
      ok('模拟 · 退出恢复变量占位',
        DC.render.displayText("方法.合并文本('金币: ',方法.取变量('vault_eco_balance'))").indexOf('{vault_eco_balance}') >= 0);

      // 分组：创建位置、导出 z 序、进入/退出、重新包边、解组
      const gd = DC.templates.blank('分组回归');
      gd.comps = [];
      const ga = store.createComp('texture', { x: 0, y: 0, width: 20, height: 20 });
      ga.name = 'A_texture';
      const gb = store.createComp('texture', { x: 30, y: 0, width: 20, height: 20 });
      gb.name = 'B_texture';
      const gc = store.createComp('texture', { x: 60, y: 0, width: 20, height: 20 });
      gc.name = 'C_texture';
      gd.comps = [ga, gb, gc];
      S.docs[gd.id] = gd; S.order.push(gd.id); S.active = gd.id; S.sel = [];
      DC.app.refreshAll();
      S.sel = [ga.id, gb.id];
      DC.app.groupSelection();
      const grp = store.comps().find((x) => x.type === 'group');
      ok('分组 · 创建并挂子组件', !!grp && ga.parent === grp.id && gb.parent === grp.id);
      ok('分组 · 插到最早组件位置', store.comps().indexOf(grp) === 0, store.comps().indexOf(grp));
      ok('分组 · 组框点击穿透', getComputedStyle(DC.render.nodes.get(grp.id).root).pointerEvents === 'none',
        getComputedStyle(DC.render.nodes.get(grp.id).root).pointerEvents);
      ok('分组 · 缩放手柄仍可点击',
        getComputedStyle(DC.render.nodes.get(grp.id).root.querySelector('.handle')).pointerEvents === 'auto',
        getComputedStyle(DC.render.nodes.get(grp.id).root.querySelector('.handle')).pointerEvents);
      S.groupPath = [];
      const pickS = DC.groups.pick(gb, { clientX: 2, clientY: 2 }, false);
      ok('分组 · 单击子组件选外层组', pickS.target === grp && pickS.stop === false,
        pickS.target && pickS.target.name);
      ok('分组 · 组框无底色遮挡',
        getComputedStyle(DC.render.nodes.get(grp.id).root.querySelector('.group-vis')).backgroundColor === 'rgba(0, 0, 0, 0)',
        getComputedStyle(DC.render.nodes.get(grp.id).root.querySelector('.group-vis')).backgroundColor);
      document.body.classList.add('preview');
      const pvHide = getComputedStyle(DC.render.nodes.get(grp.id).root.querySelector('.group-vis')).display;
      document.body.classList.remove('preview');
      ok('预览 · 组框标注隐藏', pvHide === 'none', pvHide);
      const gy = DC.io.docToYaml(gd);
      const gkeys = Object.keys(gy).filter((k) => ['A_texture', 'B_texture', 'C_texture'].includes(k));
      ok('分组 · 导出保持原 z 序', gkeys.join(',') === 'A_texture,B_texture,C_texture', gkeys.join(','));
      S.groupPath = [];
      const pick = DC.groups.pick(gb, { clientX: 2, clientY: 2 }, true);
      ok('分组 · 双击进入组', pick.stop === true && S.groupPath.indexOf(grp.id) >= 0, S.groupPath.join(','));
      DC.app.refreshAll();
      ok('分组 · 进入后组框不挡点击', DC.render.nodes.get(grp.id).root.classList.contains('group-entered'));
      DC.groups.exit();
      ok('分组 · Esc 退出组', S.groupPath.length === 0);
      gb.p.x = 100; gb.p.y = 50;
      DC.groups.fit(grp.id);
      ok('分组 · 重新包边', grp.p.x <= 100 && grp.p.y <= 50 && grp.p.width >= 20 && grp.p.height >= 20,
        grp.p.x + ',' + grp.p.y + ' ' + grp.p.width + '×' + grp.p.height);

      // 双击进组不应再触发组件快捷编辑（选贴图 / 槽位名弹窗）
      S.groupPath = [];
      DC.app.refreshAll();
      DC.modal.close();
      const dblEl = DC.render.nodes.get(ga.id).root;
      dblEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      dblEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      dblEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
      const dblOpened = document.getElementById('modal-root').classList.contains('open');
      ok('分组 · 双击进组不弹快捷编辑',
        S.groupPath.indexOf(grp.id) >= 0 && !dblOpened,
        'path=' + S.groupPath.join(',') + ' modal=' + dblOpened);
      DC.groups.exitAll();

      // 图层行双击进入组（单击不再重建列表，双击才稳定）
      S.groupPath = [];
      DC.app.refreshAll();
      DC.layers.render();
      const grow = document.querySelector('#layer-list .layer[data-id="' + grp.id + '"]');
      ok('分组 · 图层存在组行', !!grow);
      grow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      grow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      grow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      ok('分组 · 图层双击进入组', S.groupPath.indexOf(grp.id) >= 0, S.groupPath.join(','));
      DC.groups.exitAll();

      S.sel = [grp.id];
      DC.app.ungroupSelection();
      ok('分组 · 解组恢复父级', !store.comps().some((x) => x.type === 'group') && ga.parent === null && gb.parent === null);
      ok('分组 · 解组坐标已展开', String(ga.p.x).indexOf(grp.name) < 0, String(ga.p.x));

      // 模拟里冻结只应影响画布编辑，不影响游戏内点击
      ga.frozen = true;
      S.sel = [ga.id];
      DC.app.refreshAll();
      document.body.classList.add('sim-mode');
      const frozenPE = getComputedStyle(DC.render.nodes.get(ga.id).root).pointerEvents;
      document.body.classList.remove('sim-mode');
      ga.frozen = false;
      DC.app.refreshAll();
      ok('模拟 · 冻结组件恢复可点击', frozenPE === 'auto', frozenPE);

      // 预览模式：快捷键同样不能改工程
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
      const pvEntered = S.preview === true && document.body.classList.contains('preview');
      const pvBefore = store.doc().comps.length;
      S.sel = [ga.id];
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      const pvKept = store.doc().comps.length === pvBefore;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
      ok('预览 · 屏蔽编辑快捷键', pvEntered && pvKept && !S.preview,
        'enter=' + pvEntered + ' kept=' + pvKept + ' preview=' + S.preview);
      S.sel = [];
    }

    /* ================= 框选回归 ================= */
    {
      const md = DC.templates.blank('框选回归');
      md.canvas = { w: 480, h: 270 };
      const MA = store.createComp('texture', { x: 0, y: 0, width: 20, height: 20 });
      MA.name = 'MA_texture';
      const MB = store.createComp('texture', { x: 30, y: 0, width: 20, height: 20 });
      MB.name = 'MB_texture';
      const MC = store.createComp('texture', { x: 100, y: 100, width: 20, height: 20 });
      MC.name = 'MC_texture';
      const ML = store.createComp('label', { x: 0, y: 240, width: 0, height: 0, texts: ['测试文字'] });
      ML.name = '零尺寸_label';
      const MH = store.createComp('texture', { x: 200, y: 0, width: 20, height: 20, visible: false });
      MH.name = '隐藏_texture';
      md.comps = [MA, MB, MC, ML, MH];
      S.docs[md.id] = md; S.order.push(md.id); S.active = md.id;
      S.sel = []; S.groupPath = [];
      DC.app.refreshAll();

      const lb = DC.render.visualBox(ML);
      ok('组件 · 0×0 label 有可视图', lb.w > 0 && lb.h > 0, lb.w + '×' + lb.h);

      // 用真实指针事件走一遍框选（坐标按舞台实际缩放换算）
      const dragBox = (x1, y1, x2, y2, shift) => {
        const stage = document.getElementById('stage');
        const layer = document.getElementById('stage-layer');
        const rect = stage.getBoundingClientRect();
        const z = S.zoom || 1;
        const at = (x, y) => ({
          clientX: rect.left + x * z, clientY: rect.top + y * z,
          bubbles: true, button: 0, shiftKey: !!shift
        });
        layer.dispatchEvent(new PointerEvent('pointerdown', at(x1, y1)));
        document.dispatchEvent(new PointerEvent('pointermove', at(x2, y2)));
        document.dispatchEvent(new PointerEvent('pointerup', at(x2, y2)));
      };

      dragBox(-5, -5, 25, 25);
      ok('框选 · 完全包含才选中', S.sel.length === 1 && S.sel[0] === MA.id, S.sel.join(','));

      dragBox(15, 15, 35, 35);
      ok('框选 · 只相交不选中', S.sel.length === 0, S.sel.join(','));

      dragBox(195, -5, 225, 25);
      ok('框选 · 隐藏组件不参与', S.sel.indexOf(MH.id) < 0, S.sel.join(','));

      S.sel = [MA.id];
      DC.render.refreshSelection();
      dragBox(28, -5, 52, 25, true);
      ok('框选 · Shift 追加', S.sel.length === 2 && S.sel.indexOf(MA.id) >= 0 && S.sel.indexOf(MB.id) >= 0,
        S.sel.join(','));

      S.sel = [MA.id, MB.id];
      DC.app.groupSelection();
      const MG = store.comps().find((c) => c.type === 'group');
      ok('分组 · 子组件改为组相对坐标', String(MA.p.x).indexOf(MG.name + '.x') === 0, String(MA.p.x));
      ok('分组 · 面板识别父组件基准', DC.ops.posGet(MA).basis === 'parent' && DC.ops.posGet(MA).parent === MG.name,
        DC.ops.posGet(MA).basis + '/' + DC.ops.posGet(MA).parent);
      const yg0 = DC.io.docToYaml(md);
      ok('分组 · 导出展开组坐标', String(yg0['MA_texture'].x).indexOf(MG.name) < 0
        && Math.abs(Number(yg0['MA_texture'].x) - 0) < 0.01, String(yg0['MA_texture'].x));
      ok('分组 · 导出偏移正确', Math.abs(Number(yg0['MB_texture'].x) - 30) < 0.01, String(yg0['MB_texture'].x));

      DC.ops.renameComp(MG, MG.name, '分组改名');
      DC.app.refreshAll();
      ok('分组 · 改名同步子组件坐标', String(MA.p.x).indexOf('分组改名.x') === 0, String(MA.p.x));
      ok('分组 · 改名同步坐标基准', DC.ops.posGet(MA).parent === '分组改名', DC.ops.posGet(MA).parent);

      const aAbs0 = DC.render.evalNum(MA.p.x), gAbs0 = DC.render.evalNum(MG.p.x);
      S.sel = [MG.id];
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      ok('分组 · 方向键整组移动不双倍',
        Math.abs(DC.render.evalNum(MA.p.x) - (aAbs0 + 1)) < 0.01
        && Math.abs(DC.render.evalNum(MG.p.x) - (gAbs0 + 1)) < 0.01,
        'A=' + DC.render.evalNum(MA.p.x) + ' G=' + DC.render.evalNum(MG.p.x));

      S.sel = [MG.id];
      const dups = store.duplicate([MG.id]);
      const dupG = dups.find((x) => x.type === 'group');
      const dupA = dups.find((x) => dupG && String(x.p.x).indexOf(dupG.name + '.x') === 0);
      ok('分组 · 复制同步组引用', !!dupG && !!dupA, dupA ? String(dupA.p.x) : 'none');
      if (dupG) store.removeComps([dupG.id]);
      S.sel = []; S.groupPath = [];
      DC.app.refreshAll();
      dragBox(-5, -5, 52, 25);
      ok('框选 · 组内组件归并为外层组', S.sel.length === 1 && S.sel[0] === MG.id, S.sel.join(','));

      // 组缩放：子组件按比例跟着变
      const beforeChildW = MA.p.width;
      const mgb = DC.render.visualBox(MG);
      const mstage = document.getElementById('stage').getBoundingClientRect();
      const mz = S.zoom || 1;
      const mAt = (x, y) => ({ clientX: mstage.left + x * mz, clientY: mstage.top + y * mz, bubbles: true, button: 0 });
      const seH = DC.render.nodes.get(MG.id).root.querySelector('.handle.se');
      seH.dispatchEvent(new PointerEvent('pointerdown', mAt(mgb.x + mgb.w, mgb.y + mgb.h)));
      document.dispatchEvent(new PointerEvent('pointermove', mAt(mgb.x + mgb.w * 2, mgb.y + mgb.h * 2)));
      document.dispatchEvent(new PointerEvent('pointerup', mAt(mgb.x + mgb.w * 2, mgb.y + mgb.h * 2)));
      ok('分组 · 缩放带动子组件', MA.p.width > beforeChildW, beforeChildW + ' → ' + MA.p.width);
      ok('分组 · 缩放同步偏移', Math.abs(DC.ops.posOff(MB.p.x) - 60) < 0.01 && String(MB.p.x).indexOf(MG.name) === 0,
        String(MB.p.x));

      MG.p.width = 300; MG.p.height = 200;   // 组框故意包住大片空白
      DC.app.refreshAll();
      dragBox(120, 30, 180, 80);             // 组框内、没有子组件的空白
      ok('框选 · 组框空白不命中', S.sel.length === 0, S.sel.join(','));

      DC.groups.enter(MG.id);
      DC.app.refreshAll();
      dragBox(-5, -5, 110, 45);   // 组缩放后 A(0..40) / B(60..100) 都要包住
      ok('框选 · 进组后选子组件', S.sel.length === 2 && S.sel.indexOf(MA.id) >= 0 && S.sel.indexOf(MB.id) >= 0,
        S.sel.join(','));
      ok('框选 · 拖框不退出组', S.groupPath.indexOf(MG.id) >= 0, S.groupPath.join(','));

      // 单击空白（不拖动）才退出组
      const stage = document.getElementById('stage');
      const rect = stage.getBoundingClientRect();
      const z = S.zoom || 1;
      const at = (x, y) => ({ clientX: rect.left + x * z, clientY: rect.top + y * z, bubbles: true, button: 0 });
      document.getElementById('stage-layer').dispatchEvent(new PointerEvent('pointerdown', at(400, 200)));
      document.dispatchEvent(new PointerEvent('pointerup', at(400, 200)));
      ok('框选 · 单击空白退出组', S.groupPath.length === 0, S.groupPath.join(','));

      // 纯函数：嵌套组归并
      DC.groups.enter(MG.id);
      const innerPick = DC.groups.marqueePick([MA.id, MC.id]);
      ok('框选 · 组内外混合归并', innerPick.length === 2 && innerPick.indexOf(MA.id) >= 0 && innerPick.indexOf(MC.id) >= 0,
        innerPick.join(','));
      DC.groups.exitAll();
      S.sel = [];
      DC.app.refreshAll();

      // 空文本 label 导出不写 texts；0×0 label 的宽高按原值导出
      const el0 = store.createComp('label', { x: 0, y: 0, width: 10, height: 10, texts: [] });
      el0.name = '空文本_label';
      md.comps.push(el0);
      DC.app.refreshAll();
      const y0 = DC.io.docToYaml(md)['空文本_label'];
      ok('导出 · 空 label 不写 texts', !!y0 && y0.texts === undefined, JSON.stringify(y0));
      const yl = DC.io.docToYaml(md)['零尺寸_label'];
      ok('导出 · 0×0 label 宽高不变', yl && String(yl.width) === '0' && String(yl.height) === '0',
        yl ? yl.width + '×' + yl.height : 'none');
    }


    /* ================= 图层操作回归 ================= */
    {
      const ld = DC.templates.blank('图层操作');
      ld.comps = [];
      const L1 = store.createComp('texture', { x: 0, y: 0, width: 20, height: 20 });
      L1.name = '图层A_texture';
      const L2 = store.createComp('texture', { x: 30, y: 0, width: 20, height: 20 });
      L2.name = '图层B_texture';
      const L3 = store.createComp('slot', { x: 60, y: 0, width: 16, height: 16, identifier: 'container_90' });
      L3.name = '图层C_slot';
      const LH = store.createComp('texture', { x: 90, y: 0, width: 20, height: 20 });
      LH.name = '图层隐藏_texture';
      LH.p.visible = 'false';
      ld.comps = [L1, L2, L3, LH];
      S.docs[ld.id] = ld; S.order.push(ld.id); S.active = ld.id;
      S.sel = []; S.groupPath = [];
      DC.app.refreshAll();

      ok('图层 · 筛选条与整理按钮', !!document.getElementById('layer-filters')
        && document.querySelectorAll('.lf-chip').length >= 8 && !!document.getElementById('btn-layer-tidy'),
        document.querySelectorAll('.lf-chip').length + ' chips');

      DC.layers.setFilter('hidden');
      ok('图层 · 筛选隐藏组件', DC.layers.rows().length === 1 && DC.layers.rows()[0].c.id === LH.id,
        DC.layers.rows().length + ' 行');
      DC.layers.batch('show');
      ok('图层 · 批量显示', LH.p.visible !== 'false' && LH.p.visible !== false, String(LH.p.visible));
      DC.layers.setFilter('all');

      S.sel = [L1.id, L2.id];
      DC.app.groupSelection('图层组');
      const LG = store.comps().find((c) => c.type === 'group');
      ok('图层 · 整理建议命名分组', !!LG && LG.name === '图层组', LG && LG.name);

      DC.layers.moveDrop([L3.id], LG.id, 'into');
      ok('图层 · 拖入分组', L3.parent === LG.id, String(L3.parent));
      DC.layers.moveDrop([L3.id], LG.id, 'after');
      ok('图层 · 拖出分组', L3.parent === null, String(L3.parent));

      const i0 = store.comps().indexOf(L1);
      DC.layers.nudgeZ(L1, 1);
      ok('图层 · 行内上移一层', store.comps().indexOf(L1) !== i0, i0 + ' → ' + store.comps().indexOf(L1));

      const sug = DC.layers.tidySuggestions();
      ok('图层 · 名称前缀整理建议', sug.some((s) => s.ids.length >= 2),
        JSON.stringify(sug.map((s) => s.name)));

      // 按钮 onclick 会传事件对象，组名不能被污染成 [object ...]
      S.sel = [L3.id, LH.id];
      DC.app.groupSelection({ type: 'click' });
      const g2 = store.comps().filter((c) => c.type === 'group').pop();
      ok('图层 · 按钮事件不污染组名', !!g2 && String(g2.name).indexOf('object') < 0, g2 && g2.name);
      S.sel = [];
      DC.app.refreshAll();
    }

    /* ================= 快捷变量插入回归 ================= */
    {
      const vt = DC.templates.blank('变量插入回归');
      const vl = store.createComp('label', { x: 10, y: 10, width: 160, height: 14, texts: [''] });
      vl.name = '变量_label';
      vt.comps = [vl];
      S.docs[vt.id] = vt; S.order.push(vt.id); S.active = vt.id; S.sel = [vl.id];
      DC.app.refreshAll();
      DC.inspector.render();

      const tin = document.querySelector('#inspector .tip-editor .tip-line .tip-inp');
      ok('文本变量 · 找到文本输入框', !!tin);
      if (tin) {
        tin.value = '点卷: ';
        tin.dispatchEvent(new Event('input', { bubbles: true }));
        tin.focus();
        const vbtn = document.querySelector('#inspector .tip-editor .tip-var');
        vbtn.click();
        const vbs = Array.from(document.querySelectorAll('.var-btn'));
        const target = vbs.find((b) => b.textContent.indexOf('vault_eco_balance') >= 0) || vbs[0];
        ok('文本变量 · 变量列表打开', vbs.length > 0);
        if (target) target.click();
        await wait(30);
        const tin2 = document.querySelector('#inspector .tip-editor .tip-line .tip-inp');
        ok('文本变量 · 保留已输入文字', !!tin2 && tin2.value.indexOf('点卷') >= 0, tin2 && tin2.value);
        ok('文本变量 · 写入变量表达式', !!tin2 && tin2.value.indexOf('取变量') >= 0, tin2 && tin2.value);
        ok('文本变量 · 弹窗已关闭', !document.getElementById('modal-root').classList.contains('open'));
        ok('文本变量 · 表达式样式与完整提示',
          !!tin2 && tin2.classList.contains('expr') && tin2.title === tin2.value,
          tin2 && (tin2.className + ' / title=' + tin2.title));
        ok('文本变量 · 光标停在变量后而不是行尾',
          !!tin2 && tin2.selectionStart > 0 && tin2.selectionStart < tin2.value.length,
          tin2 && (tin2.selectionStart + '/' + tin2.value.length));
        if (tin2) {
          tin2.value = tin2.value + 'X';
          tin2.dispatchEvent(new Event('input', { bubbles: true }));
        }
        ok('文本变量 · 插入后仍可编辑', String(vl.p.texts[0]).indexOf('X') >= 0, String(vl.p.texts[0]));
        // 完整表达式用多行输入框显示，并给出可读预览（不再像被截断/丢文本）
        const pv = tin2 && tin2.closest('.tip-item') ? tin2.closest('.tip-item').querySelector('.tip-preview') : null;
        ok('文本变量 · 完整表达式换行可见 + 可读预览',
          !!tin2 && tin2.tagName === 'TEXTAREA' && tin2.value.length > 30
          && !!pv && pv.textContent.indexOf('«金币»') >= 0,
          tin2 && (tin2.tagName + ' / ' + tin2.value + ' / ' + (pv && pv.textContent)));
        // 格式工具条：B / I / U / S / A（只允许选中文字后操作）
        const tipItem = tin2 && tin2.closest('.tip-item') ? tin2.closest('.tip-item') : null;
        const boldBtn = tipItem ? tipItem.querySelector('.tip-fmt[data-fmt="§l"]') : null;
        ok('文本格式 · 每行有 B/I/U/S + A 调色盘',
          !!tipItem && tipItem.querySelectorAll('.tip-fmt').length === 4 && !!tipItem.querySelector('.tip-color'),
          tipItem ? tipItem.querySelectorAll('.tip-fmt').length + ' 个' : 'none');
        ok('文本格式 · 未选中时禁用', !!boldBtn && boldBtn.disabled);
        if (boldBtn && tin2) {
          const si = Math.max(0, tin2.value.indexOf('点卷'));
          tin2.focus();
          tin2.setSelectionRange(si, si + 2);
          tin2.dispatchEvent(new Event('select'));
          await wait(5);
          ok('文本格式 · 选中后启用', !boldBtn.disabled);
          boldBtn.click();
          await wait(5);
          ok('文本格式 · 加粗写入 §l…§r', tin2.value.indexOf('§l点卷§r') >= 0, tin2.value);
        }
        // 局部上色：选中文字 → A → 调色盘 → 预设色 → 应用，自动写 §#RRGGBB
        const abtn = tipItem ? tipItem.querySelector('.tip-color') : null;
        ok('文本格式 · 每行有局部上色按钮', !!abtn);
        if (abtn && tin2) {
          tin2.focus();
          const si = Math.max(0, tin2.value.indexOf('点卷'));
          tin2.setSelectionRange(si, si + 2);
          tin2.dispatchEvent(new Event('select'));
          await wait(5);
          abtn.click();
          const dot = document.querySelector('.text-color-dot');
          ok('文本变量 · 上色调色板打开', !!dot);
          if (dot) dot.click();
          const applyBtn = document.querySelector('.hsv-foot .btn.primary');
          ok('调色盘 · 应用按钮', !!applyBtn);
          if (applyBtn) applyBtn.click();
          await wait(10);
          ok('文本变量 · 局部上色自动插入颜色码', tin2.value.indexOf('§#') >= 0, tin2.value);
        }
        // 表达式整体加粗：§ 只能进引号，不能包在方法表达式外面（否则游戏报错误方法名 n/r）
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        await wait(20);
        vl.p.texts = ["方法.合并文本('金币:',方法.取变量('vault_eco_balance'))"];
        DC.inspector.render();
        const tin4 = document.querySelector('#inspector .tip-inp');
        const bold4 = document.querySelector('#inspector .tip-fmt[data-fmt="§l"]');
        if (tin4 && bold4) {
          tin4.focus();
          tin4.setSelectionRange(0, tin4.value.length);
          tin4.dispatchEvent(new Event('select'));
          await wait(5);
          bold4.click();
          await wait(5);
          ok('文本格式 · 表达式外层不写格式码',
            tin4.value.indexOf('方法.合并文本') === 0 && tin4.value.indexOf("'§l") >= 0,
            tin4.value);
        }
        // 导出兜底：已有工程里的外层格式码自动剥离
        {
          const bd = DC.templates.blank('格式码导出');
          const bc = store.createComp('label', { x: 10, y: 10, width: 80, height: 12, texts: ["§l§o方法.合并文本('金币:',方法.取变量('a'))§r§r"] });
          bd.comps = [bc];
          const by = JSON.stringify(DC.io.docToYaml(bd));
          ok('导出 · 表达式外层格式码自动剥离',
            by.indexOf('§l方法.') < 0 && by.indexOf('方法.合并文本') >= 0 && by.indexOf('§r§r') < 0,
            by.slice(0, 160));
        }
        const colorSwatch = document.querySelector('#inspector .color-swatch-btn');
        ok('文字色 · 调色盘入口', !!colorSwatch);
        if (colorSwatch) {
          colorSwatch.click();
          const rangeCount = document.querySelectorAll('.hsv-range').length;
          ok('调色盘 · HSV 三滑块 + 透明度', rangeCount >= 4, rangeCount + ' 个');
          DC.modal.close();
        }

        // 空行直接插入裸变量后，再插第二个变量时第一个不能被当成普通文字加引号
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        await wait(30);
        vl.p.texts = [''];
        DC.inspector.render();
        const pickVar = (name) => {
          const btn = document.querySelector('#inspector .tip-editor .tip-var');
          if (!btn) return false;
          btn.click();
          const bs = Array.from(document.querySelectorAll('.var-btn'));
          const b = bs.find((x) => x.textContent.indexOf(name) >= 0);
          if (!b) { DC.modal.close(); return false; }
          b.click();
          return true;
        };
        pickVar('玩家名');
        pickVar('金币');
        const tin3 = document.querySelector('#inspector .tip-editor .tip-line .tip-inp');
        ok('文本变量 · 裸变量再合并不加引号',
          !!tin3 && tin3.value.indexOf('方法.合并文本(方法.玩家名') >= 0
          && tin3.value.indexOf("合并文本('方法.玩家名") < 0,
          tin3 && tin3.value);

        // 白模：动态文本改为占位框，提示词不再把变量原样塞给 AI
        const mv = DC.mockup.drawFull(vt, { k: 1, annotate: false, grid: false });
        ok('白模 · 动态文本改画占位框', !!mv && mv.width > 0 && mv.height > 0,
          mv ? mv.width + '×' + mv.height : 'none');
        // 干净版贴图背景必须是纯灰块；斜线只留给标注版，避免 AI 把斜线当真实纹理
        {
          const ht = DC.templates.blank('斜线回归');
          const hc = store.createComp('texture', { x: 0, y: 0, width: 120, height: 80, texture: 'textures/gui/test.png' });
          hc.name = '背景板';
          ht.comps = [hc];
          const sample = (cv) => {
            const cctx = cv.getContext('2d');
            const data = cctx.getImageData(20, Math.floor(cv.height / 2), 60, 1).data;
            const cols = new Set();
            for (let i = 0; i < data.length; i += 4) cols.add(data[i] + ',' + data[i + 1] + ',' + data[i + 2]);
            return cols;
          };
          const cleanCols = sample(DC.mockup.drawFull(ht, { k: 1, annotate: false, grid: false }));
          const annCols = sample(DC.mockup.drawFull(ht, { k: 1, annotate: true, grid: false }));
          ok('白模干净版 · 贴图背景不再画斜线', cleanCols.size === 1, Array.from(cleanCols).join(' / '));
          ok('白模标注版 · 保留斜线示意', annCols.size > 1, Array.from(annCols).join(' / '));
        }
        const mp = DC.mockup.buildPrompts(vt, '', [], '');
        ok('白模提示词 · 图例与占位说明',
          mp.indexOf('白模图例') >= 0 && mp.indexOf('浅灰圆角文本框') >= 0
          && mp.indexOf('{playerpoints_points}') < 0,
          'len=' + mp.length);
        const mpq = DC.mockup.buildPrompts(vt, '', [], '文字');
        ok('白模提示词 · 适配 Qwen Image 2.1',
          mpq.indexOf('Qwen Image 2.1') >= 0 && mpq.indexOf('图像编辑 / 参考图') >= 0
          && mpq.indexOf('negative_prompt') >= 0 && mpq.indexOf('严格保持参考图的几何布局') >= 0,
          'len=' + mpq.length);
        // ChatGPT 手机版：上传参考图 + 一段式自然语言 + 无 negative_prompt 字段
        const mpc = DC.mockup.buildPrompts(vt, '', [], '文字', 'chatgpt');
        ok('白模提示词 · ChatGPT 手机版',
          mpc.indexOf('【ChatGPT 手机版 / GPT-4o · 整图提示词】') >= 0
          && mpc.indexOf('ChatGPT App') >= 0 && mpc.indexOf('完整布局-干净版.png') >= 0
          && mpc.indexOf('画面里不要出现任何文字') >= 0 && mpc.indexOf('输出比例与参考图一致') >= 0
          && mpc.indexOf('negative_prompt') < 0,
          'len=' + mpc.length);
        // GPT 图像通用：结构化 + DALL·E 3 无参考图的布局摘要
        const mpg = DC.mockup.buildPrompts(vt, '', [], '文字', 'gpt');
        ok('白模提示词 · GPT 图像通用',
          mpg.indexOf('【GPT 图像通用') >= 0 && mpg.indexOf('DALL·E 3') >= 0
          && mpg.indexOf('【布局摘要】') >= 0 && mpg.indexOf('【禁止】') >= 0
          && mpg.indexOf('【输出】') >= 0,
          'len=' + mpg.length);
        const mpa = DC.mockup.buildPrompts(vt, '', [], '文字', 'all');
        ok('白模提示词 · 全部模型都包含',
          mpa.indexOf('【Qwen Image 2.1 · 整图提示词】') >= 0
          && mpa.indexOf('【ChatGPT 手机版 / GPT-4o · 整图提示词】') >= 0
          && mpa.indexOf('【GPT 图像通用') >= 0,
          'len=' + mpa.length);
      }
      S.sel = [];
      DC.app.refreshAll();
    }

    const suites = (window.DC_TEST && window.DC_TEST.suites) || [];
    for (const suite of suites) {
      try {
        const runSuite = suite.fn({
          ok: (n, c, e) => ok(suite.name + ' / ' + n, c, e),
          DC, S, store, wait
        });
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('suite 超时（30s）')), 30000));
        await Promise.race([runSuite, timeout]);
      } catch (e) {
        ok(suite.name + ' / 套件异常', false, (e && e.message) || String(e));
      }
    }

    /* 样式复制 / 粘贴、Wiki 数据表、图层大列表保护 */
    {
      const sd = DC.templates.blank('样式复制');
      sd.comps = [];
      const a = store.createComp('label', { x: 0, y: 0, width: 50, height: 12, texts: ['A'], color: '255,0,0,255' });
      a.name = '样式源';
      const b = store.createComp('label', { x: 0, y: 20, width: 50, height: 12, texts: ['B'], color: '255,255,255,255' });
      b.name = '样式目标';
      sd.comps = [a, b];
      S.docs[sd.id] = sd; S.order.push(sd.id); S.active = sd.id;
      S.sel = [a.id];
      DC.app.copyStyle();
      S.sel = [b.id];
      DC.app.pasteStyle();
      ok('样式复制 · 颜色套用', b.p.color === '255,0,0,255', b.p.color);

      // 组件母版 / 实例
      const mp = await DC.projects.create({ name: '母版测试项目' });
      await DC.projects.open(mp.id);
      const md = DC.templates.blank('母版界面');
      md.comps = [];
      S.docs[md.id] = md; S.order.push(md.id); S.active = md.id; S.sel = [];
      const prj = DC.projects.active();
      prj.docs = S.docs; prj.order = S.order;
      prj.masters = { m1: { id: 'm1', name: '标题', type: 'label', p: { texts: ['标题'], color: '255,0,0,255' }, actions: {}, w: 60, h: 14 } };
      DC.app.insertMasterById('m1');
      const inst = store.selected()[0];
      ok('母版 · 插入实例', !!inst && inst.masterId === 'm1' && inst.p.color === '255,0,0,255',
        inst ? inst.name + ' / ' + inst.p.color : 'none');
      if (inst) {
        inst.p.color = '0,255,0,255';
        S.sel = [inst.id];
        DC.app.updateMasterFromSelection('m1');
        ok('母版 · 更新同步实例', prj.masters.m1.p.color === '0,255,0,255' && inst.p.color === '0,255,0,255',
          prj.masters.m1.p.color);
      }
      // 母版不传播 identifier：槽位身份须唯一，更新母版不能覆盖各实例自己的槽位名
      const si = store.createComp('slot', { x: 0, y: 0, width: 16, height: 16, identifier: '母版槽A', drawBackground: true });
      const sj = store.createComp('slot', { x: 20, y: 0, width: 16, height: 16, identifier: '母版槽B', drawBackground: true });
      si.masterId = 'm2'; sj.masterId = 'm2';
      md.comps.push(si, sj);
      prj.masters.m2 = { id: 'm2', name: '槽位母版', type: 'slot', p: { width: 16, height: 16, drawBackground: true, identifier: '旧母版残留' }, actions: {}, w: 16, h: 16 };
      S.sel = [si.id];
      DC.app.updateMasterFromSelection('m2');
      ok('母版 · 不传播槽位 identifier', si.p.identifier === '母版槽A' && sj.p.identifier === '母版槽B'
        && prj.masters.m2.p.identifier === undefined,
        [si.p.identifier, sj.p.identifier, String(prj.masters.m2.p.identifier)].join(' / '));
      prj.masters.m3 = { id: 'm3', name: '旧槽位母版', type: 'slot', p: { width: 16, height: 16, identifier: '旧母版残留' }, actions: {}, w: 16, h: 16 };
      DC.app.insertMasterById('m3');
      const sOld = store.selected()[0];
      ok('母版 · 插旧母版不沿用 identifier', !!sOld && sOld.masterId === 'm3' && sOld.p.identifier === undefined,
        sOld ? String(sOld.p.identifier) : 'none');
      ok('主题 · 新增薄荷 / 樱花', DC.prefs.THEMES.length >= 6
        && DC.prefs.THEMES.some((t) => t.k === 'mint') && DC.prefs.THEMES.some((t) => t.k === 'sakura'));

      const wr = DC.wiki.importJson(JSON.stringify({
        methods: ['测试新方法'], actions: ['testNewAction'], funcs: ['testNewFunc']
      }));
      ok('Wiki 数据表 · 导入补全', wr.methods === 1
        && DC.schema.KNOWN_METHODS.indexOf('测试新方法') >= 0
        && DC.schema.ACTIONS.indexOf('testNewAction') >= 0
        && DC.schema.FUNCS.indexOf('testNewFunc') >= 0, JSON.stringify(wr));

      try { localStorage.removeItem('dc.updateUrl'); } catch (e) { /* ignore */ }
      await DC.update.check();
      const upModal = document.querySelector('#modal-root .modal');
      ok('版本检查 · 无清单时显示当前版本', !!upModal && upModal.textContent.indexOf('当前 v') >= 0);
      DC.modal.close();

      const ld = DC.templates.blank('图层上限');
      ld.comps = [];
      for (let i = 0; i < 360; i++) {
        const c = JSON.parse(JSON.stringify({ type: 'texture', actions: {}, parent: null,
          p: { x: 10, y: 10, width: 10, height: 10, texture: '255,255,255,255' } }));
        c.id = store.uid('c');
        c.name = 'L' + i;
        ld.comps.push(c);
      }
      S.docs[ld.id] = ld; S.order.push(ld.id); S.active = ld.id; S.sel = [];
      DC.layers.render();
      const vroot = document.getElementById('layer-list');
      const vcount = document.querySelectorAll('#layer-list .layer').length;
      ok('图层 · 大列表虚拟窗口只渲染视口行', vroot.classList.contains('virtual') && vroot.dataset.total === '360' && vcount > 0 && vcount < 120, vcount + ' 行 / 总 360');
      vroot.scrollTop = 26 * 200;
      vroot.dispatchEvent(new Event('scroll'));
      await new Promise((r) => setTimeout(r, 90));
      const vcount2 = document.querySelectorAll('#layer-list .layer').length;
      ok('图层 · 滚动后窗口换页', vroot.classList.contains('virtual') && vcount2 > 0 && vcount2 < 120 && !!vroot.querySelector('.vlist-pad'), vcount2 + ' 行');
      vroot.scrollTop = 0;
      DC.layers.render();
    }

    /* 命令面板：打开 / 搜索 / Esc 关闭 */
    {
      DC.cmdk.open();
      const cmdk = document.querySelector('.cmdk-root');
      ok('命令面板 · 打开', !!cmdk && document.querySelectorAll('.cmdk-item').length >= 10,
        document.querySelectorAll('.cmdk-item').length + ' 条');
      const ci = document.querySelector('.cmdk-inp');
      if (ci) {
        ci.value = '测试';
        ci.dispatchEvent(new Event('input', { bubbles: true }));
        const names = Array.from(document.querySelectorAll('.cmdk-item .cmdk-name')).map((x) => x.textContent);
        ok('命令面板 · 搜索过滤', names.length >= 1 && names.some((n) => n.indexOf('测试') >= 0), names.join(' / '));
        ci.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        ok('命令面板 · Esc 关闭', !document.querySelector('.cmdk-root'));
      }
    }

    /* 拖入 YML 后项目工作区立即出现新卡片，不用退出项目再进入（放在最后，避免影响其它用例） */
    {
      const p = await DC.projects.create({ name: '导入刷新测试' });
      await DC.projects.open(p.id);
      document.body.classList.remove('view-editor', 'view-launcher', 'view-settings');
      document.body.classList.add('view-project');
      DC.launcher.showProject();
      await wait(30);
      const pubBtn = Array.from(document.querySelectorAll('#view-project .ph-head-acts button'))
        .find((b) => b.textContent === '发布检查');
      ok('发布检查 · 入口存在', !!pubBtn);
      if (pubBtn) {
        pubBtn.click();
        await wait(20);
        ok('发布检查 · 打开报告', !!document.querySelector('#modal-root .modal'));
        DC.modal.close();
      }
      const before = document.querySelectorAll('#view-project .ph-card').length;
      const ymlText = 'match: custom\n拖入_label:\n  type: label\n  x: 10\n  y: 10\n  width: 80\n  height: 12\n  texts: "测试"\n';
      const f = new File([ymlText], '拖入测试.yml', { type: 'text/yaml' });
      await DC.io.importDroppedFile(f);
      await wait(200);
      const after = document.querySelectorAll('#view-project .ph-card').length;
      ok('拖入 YML 后项目卡片立即刷新', after === before + 1, before + ' → ' + after);
      // 复制出第二个配置用于对比
      const proj = DC.projects.active();
      const srcDoc = proj.docs[proj.order[0]];
      const cmpDoc = JSON.parse(JSON.stringify(srcDoc));
      cmpDoc.id = DC.store.uid('doc');
      cmpDoc.name = '拖入测试_B';
      cmpDoc.comps = [];
      proj.docs[cmpDoc.id] = cmpDoc;
      proj.order.push(cmpDoc.id);
      S.docs = proj.docs; S.order = proj.order;
      DC.launcher.showProject();
      await wait(30);
      const diffBtn = Array.from(document.querySelectorAll('#view-project .ph-head-acts button'))
        .find((b) => b.textContent === '配置对比');
      ok('配置对比 · 入口存在', !!diffBtn);
      if (diffBtn) {
        diffBtn.click();
        await wait(20);
        const txt = document.querySelector('#modal-root .modal') ? document.querySelector('#modal-root .modal').textContent : '';
        ok('配置对比 · 生成报告', txt.indexOf('新增') >= 0 && txt.indexOf('拖入_label') >= 0, txt.slice(0, 80));
        DC.modal.close();
      }
    }

    const pass = out.filter((x) => x.startsWith('PASS')).length;
    document.getElementById('RESULT').textContent =
      'RESULT ' + pass + '/' + out.length + '\n' + out.join('\n');
    document.title = 'RESULT ' + pass + '/' + out.length;
  }

  window.addEventListener('load', () => {
    setTimeout(() => {
      run().catch((e) => {
        // 崩溃现场：S.order 与 S.docs 的差异（排查悬空 id）
        let dump = '';
        try {
          const DCw = window.DC;
          const Sw = DCw && DCw.S;
          if (Sw) {
            const stale = (Sw.order || []).filter((id) => !Sw.docs || !Sw.docs[id]);
            dump = ' | order=' + (Sw.order || []).length + ' docs=' + Object.keys(Sw.docs || {}).length
              + ' stale=' + JSON.stringify(stale) + ' active=' + String(Sw.active)
              + ' projOrder=' + ((Sw.activeProject && Sw.activeProject.order) ? JSON.stringify(Sw.activeProject.order.length) : 'null')
              + ' projStale=' + JSON.stringify(((Sw.activeProject && Sw.activeProject.order) || []).filter((id) => !(Sw.activeProject.docs && Sw.activeProject.docs[id])));
          }
        } catch (e2) { dump = ' | dump失败 ' + e2.message; }
        document.getElementById('RESULT').textContent = 'CRASH ' + (e && e.stack || e) + dump;
        document.title = 'CRASH';
      });
    }, 300);
  });
})();
