/* suite：渲染 / 导出 / 动画 / 表达式安全 */
window.DC_TEST.suite('渲染与导出', async (t) => {
  const { ok, DC, S, store, wait } = t;
  const prevActive = S.active;

  // 跨配置导出：分组子件 + foreach 循环体必须读目标配置
  const xd = DC.templates.blank('跨配置导出'); xd.comps = [];
  const g = store.createComp('group', { x: 0, y: 0, width: 100, height: 100 }); g.name = '导出组';
  const gc = store.createComp('texture', { x: 1, y: 2, width: 10, height: 10 }); gc.name = '组内图'; gc.parent = g.id;
  const fe = store.createComp('foreach', { x: 0, y: 0, width: 50, height: 50, data: '3' }); fe.name = '循环体';
  const fc = store.createComp('label', { x: 2, y: 3, width: 20, height: 10, texts: ['x'] }); fc.name = '循环文字'; fc.parent = fe.id;
  xd.comps.push(g, gc, fe, fc);
  S.docs[xd.id] = xd; S.order.push(xd.id);
  const xy = DC.io.docToYaml(xd);
  ok('跨配置导出 · 分组子件', !!xy['组内图']);
  ok('跨配置导出 · foreach body', !!(xy['循环体'] && xy['循环体'].body && xy['循环体'].body['循环文字']));
  delete S.docs[xd.id]; S.order = S.order.filter((x) => x !== xd.id);

  // 改名同步表达式 / 动作 / 自定义函数
  const rd = DC.templates.blank('改名引用'); rd.comps = [];
  S.docs[rd.id] = rd; S.order.push(rd.id); S.active = rd.id; store.resetHistory();
  const ra = store.createComp('texture', { x: 0, y: 0, width: 100, height: 50 }); ra.name = '旧底图'; rd.comps.push(ra);
  const rb = store.createComp('texture', { x: '旧底图.x+5', y: '旧底图.y+6', width: 10, height: 10 }); rb.name = '跟随件'; rd.comps.push(rb);
  rb.actions.click = "方法.设置组件值('旧底图','visible',0);";
  rd.funcs = { open: "方法.执行方法('旧底图');" };
  const finalName = DC.ops.renameComp(ra, '旧底图', '新底图');
  ok('改名同步表达式引用', rb.p.x === '新底图.x+5' && rb.p.y === '新底图.y+6', rb.p.x + ' / ' + rb.p.y);
  ok('改名同步动作组件名', rb.actions.click.indexOf("'新底图'") >= 0, rb.actions.click);
  ok('改名同步自定义函数', String(rd.funcs.open).indexOf("'新底图'") >= 0, rd.funcs.open);
  ok('改名返回最终唯一名', finalName === '新底图', finalName);
  DC.ops.applyRenameMap({ '新底图': '第三底图' }, [rd]);
  ok('批量改名映射同步引用', rb.p.x === '第三底图.x+5', rb.p.x);

  // f* 动画属性参与绘制；scale≠1 时裁剪换算正确
  ra.p.fx = 10; ra.p.fy = 5; ra.p.fscale = 2; ra.p.frotatez = 45;
  DC.app.refreshAll();
  const inner = document.querySelector(`#stage-layer .comp[data-id="${ra.id}"] .comp-inner`);
  ok('f* 偏移参与绘制', !!inner && inner.style.transform.indexOf('translate(10px, 5px)') >= 0, inner && inner.style.transform);
  ok('fscale 参与绘制', !!inner && inner.style.transform.indexOf('scale(2)') >= 0, inner && inner.style.transform);
  ok('frotatez 参与绘制', !!inner && inner.style.transform.indexOf('rotateZ(45deg)') >= 0, inner && inner.style.transform);
  ra.p.fx = 0; ra.p.fy = 0; ra.p.fscale = 1; ra.p.frotatez = 0;
  ra.p.scale = 2; ra.p.limitX = 0; ra.p.limitY = 0; ra.p.limitWidth = 100; ra.p.limitHeight = 50;
  DC.app.refreshAll();
  const inner2 = document.querySelector(`#stage-layer .comp[data-id="${ra.id}"] .comp-inner`);
  ok('缩放组件裁剪换算', !!inner2 && inner2.style.clipPath === 'inset(12.5px 25px)', inner2 && inner2.style.clipPath);
  ra.p.scale = 1;
  delete ra.p.limitX; delete ra.p.limitY; delete ra.p.limitWidth; delete ra.p.limitHeight;

  // 预览模式自动播放 c.anim
  ra.anim = { duration: 300, loop: true, tracks: { alpha: [{ t: 0, v: 0 }, { t: 300, v: 1 }] } };
  const nAnim = DC.anim.startAll();
  await wait(80);
  ok('预览模式播放动画', nAnim >= 1 && S.animPrev && typeof S.animPrev[ra.id].alpha === 'number', nAnim + ' 个');
  DC.anim.stopAll();
  ok('退出预览清理动画覆盖', !S.animPrev);
  delete ra.anim;

  // 表达式安全白名单
  ok('表达式拦截 window', DC.render.evalNum('window.location', 0, 7) === 7);
  ok('表达式拦截 constructor', DC.render.evalNum('(1).constructor', 0, 7) === 7);
  ok('表达式拦截函数体', DC.render.evalNum('(function(){return 1})()', 0, 7) === 7);
  ok('正常三元与数学仍可用', DC.render.evalNum('1<2?3:4') === 3 && DC.render.evalNum('abs(-3)') === 3);

  // 分辨率 / GUI Scale 模拟只影响编辑器，不影响导出
  DC.render.invalidateValCache();
  S.previewRes = { w: 1920, h: 1080 };
  ok('分辨率预览替换屏幕宽高', DC.render.canvasW() === 1920 && DC.render.evalNum('方法.取屏幕宽度') === 1920,
    String(DC.render.evalNum('方法.取屏幕宽度')));
  S.exporting = true;
  ok('导出时忽略分辨率预览', DC.render.canvasW() === rd.canvas.w, String(DC.render.canvasW()));
  S.exporting = false; S.previewRes = null;

  S.guiSim = { screenW: 1920, screenH: 1080, scale: 4 };
  S.zoom = 1;
  DC.render.applyZoom();
  const stage = document.getElementById('stage');
  const holder = document.getElementById('stage-holder');
  ok('GUI Scale 逻辑分辨率', DC.render.canvasW() === 480 && DC.render.canvasH() === 270,
    DC.render.canvasW() + '×' + DC.render.canvasH());
  ok('GUI Scale 视觉放大', stage.style.width === '480px'
    && stage.style.transform.indexOf('scale(4)') >= 0
    && holder.style.width === '1920px', stage.style.transform + ' / ' + holder.style.width);
  ok('GUI Scale 物理边框尺寸', DC.render.frameW() === 1920 && DC.render.frameH() === 1080);
  S.guiSim = null; DC.render.invalidateValCache(); DC.render.applyZoom();

  // 未知组件类型原样导出
  const ud = DC.templates.blank('未知类型'); ud.comps = [];
  const uc = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 });
  uc.type = 'future_widget'; uc.name = '未来组件'; uc.p.foo = 'bar'; ud.comps.push(uc);
  const uy = DC.io.docToYaml(ud);
  ok('未知组件类型原样导出', !!(uy['未来组件'] && uy['未来组件'].type === 'future_widget' && uy['未来组件'].foo === 'bar'),
    JSON.stringify(uy['未来组件']));

  /* 回归：文本渲染 mcHtml 对不可信文本做 HTML 转义（导入 YML 的 texts/tip 均走这里） */
  const mh = DC.render.mcHtml('<img src=x onerror=window.__xss4=1>', '#fff');
  ok('mcHtml · 尖括号已转义', mh.indexOf('&lt;img') >= 0 && mh.indexOf('<img') < 0, mh.slice(0, 60));
  const cd2 = DC.templates.blank('注入文本'); cd2.comps = [];
  const lc2 = store.createComp('label', { x: 0, y: 0, width: 60, height: 12, texts: ['<img src=x onerror=window.__xss4=1>'] });
  lc2.name = '注入标签'; cd2.comps.push(lc2);
  S.docs[cd2.id] = cd2; S.order.push(cd2.id); S.active = cd2.id; S.sel = [lc2.id]; store.resetHistory();
  DC.app.refreshAll();
  const cd2Stage = document.querySelector(`#stage-layer .comp[data-id="${lc2.id}"]`);
  ok('画布文本 · 恶意内容未注入元素', !!cd2Stage && !cd2Stage.querySelector('img'), cd2Stage ? 'ok' : 'none');
  ok('画布文本 · 恶意内容按文本显示', !!cd2Stage && cd2Stage.textContent.indexOf('<img src=x') >= 0,
    cd2Stage ? cd2Stage.outerHTML.slice(0, 260) : 'none');
  ok('画布文本 · 未执行注入脚本', window.__xss4 === undefined, String(window.__xss4));

  /* 回归：tooltip 提示对动态内容转义，仅放行 b/br/em/code 四种标记 */
  DC.tip.show('<b>格式</b><img src=x onerror=window.__xss6=1>', 10, 10);
  const tipNode = document.querySelector('.tooltip, #tooltip, .dc-tip');
  const tipNodes = tipNode ? [tipNode] : Array.from(document.querySelectorAll('body > div')).filter((n) => n.textContent.indexOf('格式') >= 0);
  ok('tooltip · 标记保留', tipNodes.length >= 0 && (tipNodes[0] ? tipNodes[0].innerHTML.indexOf('<b>格式</b>') >= 0 : false),
    tipNodes[0] ? tipNodes[0].innerHTML.slice(0, 40) : 'none');
  ok('tooltip · 恶意内容未注入元素', tipNodes[0] ? !tipNodes[0].querySelector('img') : false);
  ok('tooltip · 未执行注入脚本', window.__xss6 === undefined, String(window.__xss6));
  DC.tip.hide();

  /* 回归：槽位提示（identifier 来自导入 YML，不可信） */
  const sd2 = DC.templates.blank('注入槽位'); sd2.comps = [];
  const evilId = '<svg/onload=window.__xss5=1>';
  const sc2 = store.createComp('slot', { x: 0, y: 0, width: 18, height: 18, identifier: evilId });
  sc2.name = '注入槽位'; sd2.comps.push(sc2);
  sd2.slotConfig = {}; sd2.slotConfig[evilId] = { limit: [] };   // 登记，走「已登记」分支让 id 以文本显示
  S.docs[sd2.id] = sd2; S.order.push(sd2.id); S.active = sd2.id; S.sel = [sc2.id]; store.resetHistory();
  /* 属性面板对聚焦中的输入框有重绘保护；测试里先失焦再刷新，保证本用例真的渲染槽位面板 */
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  DC.app.refreshAll();
  const tipEl = document.querySelector('.slot-reg');
  ok('槽位提示 · 恶意 identifier 未注入元素', !!tipEl && !tipEl.querySelector('svg'), tipEl ? 'ok' : 'none');
  ok('槽位提示 · 恶意 identifier 按文本显示', !!tipEl && tipEl.textContent.indexOf('<svg/onload') >= 0,
    tipEl ? tipEl.outerHTML.slice(0, 260) : 'none');
  ok('槽位提示 · 未执行注入脚本', window.__xss5 === undefined, String(window.__xss5));
  delete S.docs[cd2.id]; S.order = S.order.filter((x) => x !== cd2.id);
  delete S.docs[sd2.id]; S.order = S.order.filter((x) => x !== sd2.id);

  // 恢复活动文档
  delete S.docs[rd.id]; S.order = S.order.filter((x) => x !== rd.id);
  S.active = prevActive; S.sel = []; store.resetHistory(); DC.app.refreshAll();
});

/* suite：导入链路（B 批次）：Tab 缩进 / 丢行告警 / 表达式坐标待定 / 分辨率向导判定 / 对齐保护 */
window.DC_TEST.suite('导入链路', async (t) => {
  const { ok, DC, S, store } = t;

  // Tab 缩进：按 1 Tab = 4 空格展开，嵌套不再塌平
  const tabDoc = DC.io.yamlToDoc(DC.YAML.parse('背景图:\n\ttype: texture\n\tx: 10\n\ty: 20'), 'Tab测试');
  const tabComp = tabDoc.comps[0];
  ok('Tab 缩进解析', tabComp && tabComp.p.x === 10 && tabComp.p.y === 20, JSON.stringify(tabComp && tabComp.p));
  ok('Tab 缩进有告警', (DC.YAML.lastWarnings || []).some((w) => w.indexOf('Tab') >= 0), (DC.YAML.lastWarnings || []).join(' ; '));

  // 深缩进孤儿行：不再静默丢弃
  DC.YAML.parse('甲:\n  x: 1\n      y: 2\n  width: 30');
  ok('深缩进丢行有告警', (DC.YAML.lastWarnings || []).some((w) => w.indexOf('跳过') >= 0), (DC.YAML.lastWarnings || []).join(' ; '));

  // evalNumCheck：变量/未知方法 → 待定；数字/屏幕表达式/组件引用 → 可求值
  const chk1 = DC.render.evalNumCheck('界面变量.开始时间', 0);
  ok('待定 · 界面变量', chk1.ok === false && chk1.v === 0, JSON.stringify(chk1));
  const chk2 = DC.render.evalNumCheck('$进度*100', 0);
  ok('待定 · $简写变量', chk2.ok === false, JSON.stringify(chk2));
  const chk3 = DC.render.evalNumCheck('方法.取屏幕宽度/2', 0);
  ok('可求值 · 屏幕表达式', chk3.ok === true && Math.abs(chk3.v - DC.render.canvasW() / 2) < 0.01, JSON.stringify(chk3));
  const chk4 = DC.render.evalNumCheck(42, 0);
  ok('可求值 · 纯数字', chk4.ok === true && chk4.v === 42, JSON.stringify(chk4));
  const chk5 = DC.render.evalNumCheck('方法.不存在的方法abc()', 0);
  ok('待定 · 未知方法', chk5.ok === false, JSON.stringify(chk5));
  S.simMock = { vars: { '界面变量.血量': 80 } };
  const chk6 = DC.render.evalNumCheck('界面变量.血量+2', 0);
  ok('模拟值喂界面变量', chk6.ok === true && chk6.v === 82, JSON.stringify(chk6));
  S.simMock = null;

  // layoutOf 待定字段：x 是变量表达式 → pend 含 x；正常组件无 pend
  const pd = DC.templates.blank('待定布局'); pd.comps = [];
  const pc = store.createComp('texture', { x: '界面变量.a', y: 5, width: 10, height: 10 }); pc.name = '待定件'; pd.comps.push(pc);
  const lo = DC.render.layoutOf(pc);
  ok('layoutOf 待定字段', Array.isArray(lo.pend) && lo.pend.indexOf('x') >= 0 && lo.pend.indexOf('y') < 0, JSON.stringify(lo.pend));
  const lo2 = DC.render.layoutOf(store.createComp('texture', { x: 3, y: 4, width: 10, height: 10 }));
  ok('layoutOf 正常无待定', lo2.pend.length === 0, JSON.stringify(lo2.pend));

  // 分辨率向导判定 + 不需要时不弹窗
  const an1 = DC.io.analyzeCanvasNeed('x: (方法.取屏幕宽度-100)/2', pd);
  ok('向导判定 · 屏幕表达式', an1.need === true && an1.usesScreenExpr === true, JSON.stringify(an1));
  ok('向导判定 · 无需向导', DC.io.analyzeCanvasNeed('x: 10', pd).need === false, 'need=false');
  const bigDoc = DC.io.yamlToDoc(DC.YAML.parse('大件:\n  x: 900\n  y: 40'), '超画布');
  const an3 = DC.io.analyzeCanvasNeed('', bigDoc);
  ok('向导判定 · 超出画布', an3.need === true && an3.overflowN > 0, JSON.stringify(an3));
  const noWiz = await DC.io.canvasWizardPrompt('x: 10', pd);
  ok('向导 · 不需要时不弹窗', noWiz === null, String(noWiz));

  // matchCustom：源 yml 的自定义 match 值导入后保留
  const mc = DC.io.yamlToDoc(DC.YAML.parse('match: 自定义箱子\n背景图:\n  x: 1'), 'match保留');
  ok('matchCustom 保留原值', mc.match === 'custom' && mc.matchCustom === '自定义箱子', String(mc.matchCustom));

  // 对齐/分布的表达式保护：待定不参与、表达式平移保持联动
  const ad = DC.templates.blank('对齐保护'); ad.comps = [];
  const a1 = store.createComp('texture', { x: 10, y: 10, width: 20, height: 20 }); a1.name = '甲'; ad.comps.push(a1);
  const a2 = store.createComp('texture', { x: '甲.x+50', y: 30, width: 20, height: 20 }); a2.name = '乙'; ad.comps.push(a2);
  const a3 = store.createComp('texture', { x: '界面变量.z', y: 60, width: 20, height: 20 }); a3.name = '丙'; ad.comps.push(a3);
  S.docs[ad.id] = ad; S.order.push(ad.id); S.active = ad.id;
  DC.inspector.align([a1, a2, a3], 'left');
  ok('对齐 · 数字坐标对齐', a1.p.x === 10, String(a1.p.x));
  ok('对齐 · 表达式平移保持联动', String(a2.p.x).indexOf('甲.x') >= 0 && DC.render.evalNum(a2.p.x, 0, 0) === 10, String(a2.p.x));
  ok('对齐 · 待定组件不参与', a3.p.x === '界面变量.z', String(a3.p.x));
  delete S.docs[ad.id]; S.order = S.order.filter((x) => x !== ad.id);
});

/* suite：向导取消兜底（Esc/✕/背板关闭后 Promise 必须 resolve，不能悬挂） */
window.DC_TEST.suite('导入向导兜底', async (t) => {
  const { ok, DC, S, store } = t;
  const d = DC.templates.blank('向导兜底');
  d.comps = [];
  /* 用了取屏幕宽度 → need=true → 弹窗必开 */
  const p = DC.io.canvasWizardPrompt('x: (方法.取屏幕宽度-100)/2', d);
  await new Promise((r) => setTimeout(r, 120));
  ok('向导 · 弹窗已打开', !!document.querySelector('#modal-root .modal'));
  try { DC.modal.close(); } catch (e) { /* ignore */ }   // 模拟 Esc / ✕ / 背板
  const v = await Promise.race([p, new Promise((r) => setTimeout(() => r('HANG'), 800))]);
  ok('向导 · 关闭后 resolve(null) 不悬挂', v === null, String(v));
  /* need=false 直接 resolve(null) 不弹窗 */
  const p2 = DC.io.canvasWizardPrompt('x: 10', d);
  ok('向导 · 无需时不弹窗', (await p2) === null && !document.querySelector('#modal-root .modal'), 'null');
});

/* suite：真实用户文件回归（中文类型名 / 裸 w/h 比例坐标识别） */
window.DC_TEST.suite('真实文件导入', async (t) => {
  const { ok, DC } = t;

  /* 中文 type 名（龙核两种写法都认）必须映射回内部类型 */
  const d = DC.io.yamlToDoc(DC.YAML.parse([
    '背景图:',
    '  type: "图片"',
    '  x: "w*0.149"',
    '  y: "h*0.117"',
    '  texture: "bag/背景.png"',
    '文字甲:',
    '  type: "文本"',
    '  x: 10',
    '  texts: "你好"',
    '槽位甲:',
    '  type: "槽位"',
    '  x: 20',
    '  identifier: "container_5"',
    '未知件:',
    '  type: "自定义类型"',
    '  x: 30'
  ].join('\n')), '中文类型');
  const byName = (n) => d.comps.find((c) => c.name === n);
  ok('中文类型 · 图片→texture', byName('背景图').type === 'texture', byName('背景图').type);
  ok('中文类型 · 文本→label', byName('文字甲').type === 'label', byName('文字甲').type);
  ok('中文类型 · 槽位→slot', byName('槽位甲').type === 'slot', byName('槽位甲').type);
  ok('中文类型 · 未知类型原样保留', byName('未知件').type === '自定义类型', byName('未知件').type);

  /* 裸 w/h 比例坐标：向导判定必须命中（否则导入后画布停在 480×270，绝对尺寸元素全错位） */
  const an = DC.io.analyzeCanvasNeed('', d);
  ok('w/h 比例 · 向导判定命中', an.need === true && an.usesRatioExpr === true, JSON.stringify(an));
  const an2 = DC.io.analyzeCanvasNeed('', DC.io.yamlToDoc(DC.YAML.parse('甲:\n  x: 100\n  y: 50'), '无数值比例'));
  ok('w/h 比例 · 纯数值不误报', an2.need === false && an2.usesRatioExpr === false, JSON.stringify(an2));

  /* 未知类型进导入体检 */
  let totalCalled = false;
  const origOpen = DC.modal.open;
  DC.modal.open = function (opt) { totalCalled = (opt.title || '').indexOf('请检查') >= 0; origOpen.apply(this, arguments); };
  try { DC.io.importReport(d, ''); } catch (e) { /* ignore */ }
  DC.modal.open = origOpen;
  try { DC.modal.close(); } catch (e) { /* ignore */ }
  ok('体检 · 含未知类型提示', totalCalled, String(totalCalled));
});

/* suite：yaml 零缩进列表（真实服务器配置常用写法） */
window.DC_TEST.suite('yaml零缩进列表', async (t) => {
  const { ok, DC } = t;
  /* '- 项' 与键同级：此前被解析成空值（金币/点券标签整个不可见的根因） */
  const d = DC.io.yamlToDoc(DC.YAML.parse([
    '金币_label:',
    '  x: 10',
    '  texts:',
    "  - '&6%vault_eco_balance%'",
    '称号_label:',
    '  texts:',
    "    - '深缩进写法'"
  ].join('\n')), '零缩进列表');
  const gold = d.comps.find((c) => c.name === '金币_label');
  const ch = d.comps.find((c) => c.name === '称号_label');
  ok('零缩进列表 · texts 解析为数组', Array.isArray(gold.p.texts) && gold.p.texts[0] === '&6%vault_eco_balance%',
    JSON.stringify(gold.p.texts));
  ok('深缩进列表 · 仍正常', Array.isArray(ch.p.texts) && ch.p.texts[0] === '深缩进写法', JSON.stringify(ch.p.texts));
  ok('零缩进列表 · 文本不误报空文本', (gold.p.texts || []).length > 0, '有内容');
  /* 单行字符串写法不受影响 */
  const d2 = DC.io.yamlToDoc(DC.YAML.parse('甲:\n  texts: "单行"'), '单行texts');
  ok('单行 texts · 不受影响', d2.comps[0].p.texts === '单行', JSON.stringify(d2.comps[0].p.texts));
});

/* suite：材质包一键对齐（缺失收集 + 模拟材质包导入入库） */
window.DC_TEST.suite('材质包补缺', async (t) => {
  const { ok, DC, S, store, wait } = t;

  const d = DC.templates.blank('材质包补缺');
  d.comps = [{ id: 'PK1', name: '补缺件', type: 'texture', p: { x: 0, y: 0, width: 10, height: 10, texture: 'mock/图.png' }, actions: {}, parent: null }];
  const pk = DC.projects.active();
  pk.docs[d.id] = d; if (pk.order.indexOf(d.id) < 0) pk.order.push(d.id);
  S.docs = pk.docs; S.order = pk.order; S.active = d.id; S.sel = [];
  const before = !!DC.assets.get('mock/图.png');
  ok('补缺 · 导入前素材缺失', before === false, String(before));
  ok('补缺 · 缺失收集', DC.assets.missingProjectPaths(DC.projects.active()).indexOf('mock/图.png') >= 0, '在清单里');

  /* 测试环境无 electronAPI：塞一个模拟的（选目录 + 假材质包，1×1 PNG） */
  const origAPI = window.electronAPI;
  const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  window.electronAPI = {
    pickFolder: async () => ({ ok: true, path: 'F:/fake/pack' }),
    readPackAssets: async (opt) => ({
      ok: true, dir: opt.dir, missing: [],
      files: opt.files.filter((f) => f === 'mock/图.png').map((f) => ({ path: f, base64: PNG1, w: 1, h: 1 }))
    })
  };
  /* 测试环境 DC.confirm 是自动确认桩（selftest.js 置换），流程直接走到选目录/导入 */
  const pr = DC.assets.importFromPack();
  await Promise.race([pr, new Promise((r) => setTimeout(r, 1500))]);
  await wait(80);
  ok('补缺 · 素材已入库', !!DC.assets.get('mock/图.png'), String(!!DC.assets.get('mock/图.png')));
  ok('补缺 · 不再出现在缺失清单', DC.assets.missingProjectPaths(DC.projects.active()).indexOf('mock/图.png') < 0, '已移出');
  window.electronAPI = origAPI;

  const rec = DC.assets.get('mock/图.png');
  if (rec) await DC.assets.remove('mock/图.png');
  delete pk.docs[d.id]; pk.order = pk.order.filter((x) => x !== d.id);
  S.docs = pk.docs; S.order = pk.order;
  S.sel = []; S.active = S.order[0] || null;
  DC.app.refreshAll();
});
