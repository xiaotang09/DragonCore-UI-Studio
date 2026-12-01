/* suite：本轮修复回归 — YAML 转义 / match lint / SlotConfig 校验 / 纯色贴图预览 */
window.DC_TEST.suite('修复与校验', async (t) => {
  const { ok, DC, S, store } = t;
  const Y = DC.YAML;

  /* ---------- io-lint 拆分：加载顺序 / 公开模块 / DC.io 兼容引用 ---------- */
  const lintModule = DC.ioLint;
  ok('lint 模块 · DC.ioLint 已暴露', !!lintModule && typeof lintModule.lint === 'function',
    lintModule ? Object.keys(lintModule).join(',') : 'none');
  const scriptSrcs = Array.from(document.scripts).map((s) => s.getAttribute('src') || '');
  const lintScriptAt = scriptSrcs.findIndex((src) => /(?:^|\/)io-lint\.js$/.test(src));
  const ioScriptAt = scriptSrcs.findIndex((src) => /(?:^|\/)io\.js$/.test(src));
  ok('lint 模块 · 脚本先于 io.js 加载', lintScriptAt >= 0 && ioScriptAt > lintScriptAt,
    'io-lint=' + lintScriptAt + ',io=' + ioScriptAt);
  ok('lint 模块 · DC.io 保持原函数引用',
    DC.io.lint === lintModule.lint && DC.io.validate === lintModule.validate
    && DC.io.findAbsAnchors === lintModule.findAbsAnchors,
    'lint/validate/findAbsAnchors');
  const lintShapeDoc = DC.templates.blank('Lint模块回归');
  lintShapeDoc.comps = [];
  const lintShapeRep = lintModule.lint(lintShapeDoc);
  ok('lint 模块 · 返回结构保持 errors/warns',
    !!lintShapeRep && Array.isArray(lintShapeRep.errors) && Array.isArray(lintShapeRep.warns)
    && Object.keys(lintShapeRep).sort().join(',') === 'errors,warns',
    JSON.stringify(lintShapeRep));

  /* ---------- YAML 转义：字面反斜杠不能被当成换行 ---------- */
  const raw = '测试\\n换行';                    // 字面反斜杠 + n（正则/文本里常见）
  const txt = Y.stringify({ match: raw }, { quote: true });
  const back = Y.parse(txt);
  ok('YAML 往返 · 字面反斜杠', back.match === raw,
    '导出=' + JSON.stringify(txt.trim()) + ' 读回=' + JSON.stringify(back.match));
  const r2 = Y.parse(Y.stringify({ a: '真\n换行' }, { quote: true }));
  ok('YAML 往返 · 真换行仍在', r2.a === '真\n换行', JSON.stringify(r2.a));
  const r3 = Y.parse(Y.stringify({ a: '引号"与\\反斜杠' }, { quote: true }));
  ok('YAML 往返 · 引号与反斜杠混合', r3.a === '引号"与\\反斜杠', JSON.stringify(r3.a));

  /* ---------- lint：match 值检查 ---------- */
  const md = DC.templates.blank('Match检查'); md.comps = [];
  S.docs[md.id] = md; S.order.push(md.id); S.active = md.id;
  md.match = 'custom'; md.matchCustom = ' 箱子A ';
  let rep = DC.io.lint(md);
  ok('lint · match 首尾空格', rep.warns.some((w) => w.indexOf('首尾有空格') >= 0), rep.warns.join('|'));
  md.matchCustom = '(箱子';
  rep = DC.io.lint(md);
  ok('lint · match 括号不配对', rep.warns.some((w) => w.indexOf('括号不配对') >= 0), rep.warns.join('|'));
  md.matchCustom = '正常的箱子名';
  rep = DC.io.lint(md);
  ok('lint · 正常 match 不报', !rep.warns.some((w) => w.indexOf('match') >= 0), rep.warns.join('|'));
  delete S.docs[md.id]; S.order = S.order.filter((x) => x !== md.id);

  /* ---------- SlotConfig 规则校验 ---------- */
  const p = await DC.projects.create({ name: '校验项目' });
  await DC.projects.open(p.id);
  const proj = DC.projects.active();
  const reg = [
    { id: 'a1', identifier: 'a1', name: 'a1', limit: ['lorecontains|经验'] },
    { id: 'a2', identifier: 'a1', name: 'a1dup', limit: ['裸文本'] },              // identifier 重复
    { id: 'a3', identifier: 'bad x', name: 'bad', limit: ['lore|x'] },             // identifier 含空格
    { id: 'a4', identifier: 's1', name: 's', limit: ['skin|A', 'emptyslot|B'] },   // skin×emptyslot 互斥
    { id: 'a5', identifier: 'wrongprefix|y', name: 'w', limit: ['foo|y'] },        // 前缀不认识
    { id: 'a6', identifier: 'container_46', name: 'c46', limit: ['lore|x'] },      // 越界
    { id: 'a7', identifier: 'container_9', name: 'c9', limit: ['lore|x'] },        // 原版槽提醒
    { id: 'a8', identifier: 'empty', name: 'e', limit: [] }                        // 无规则
  ];
  proj.slotRegistry = reg.map((r) => Object.assign({ icon: '', w: 16, h: 16, scale: 1.55, attribute: true, skin: false, plugin: '通用', category: '共享', order: 0 }, r));
  const issues = DC.slots.validateRegistry();
  const has = (frag) => issues.some((x) => x.msg.indexOf(frag) >= 0);
  ok('校验 · identifier 重复', has('重复'), issues.map((x) => x.msg).join('|'));
  ok('校验 · identifier 含空格', has('空格/引号'));
  ok('校验 · skin 与 emptyslot 互斥', has('互斥'));
  ok('校验 · 前缀不认识', has('前缀不认识'));
  ok('校验 · container_ 越界', has('越界'));
  ok('校验 · 原版槽提醒', has('原版背包槽'));
  ok('校验 · 无 limit 提醒', has('没有任何 limit'));
  // 干净注册表 → 0 问题
  proj.slotRegistry = [{ id: 'ok1', identifier: '好栏位', name: '好', icon: '', w: 16, h: 16, scale: 1.55, attribute: true, skin: false, limit: ['lorecontains|等级'], plugin: '通用', category: '共享', order: 0 }];
  ok('校验 · 干净注册表通过', DC.slots.validateRegistry().length === 0,
    DC.slots.validateRegistry().map((x) => x.msg).join('|'));

  /* ---------- 纯色 texture：画布预览 + 悬浮层 ---------- */
  const cd = await DC.projects.createConfig({ name: '纯色预览', canvas: { w: 120, h: 80 } });
  const tex = store.createComp('texture', { x: 0, y: 0, width: 30, height: 30, texture: '255,0,0,255', textureHovered: '0,255,0,255' });
  tex.name = '纯色块'; cd.comps.push(tex);
  S.active = cd.id;
  DC.app.refreshAll();
  const inner = document.querySelector(`#stage-layer .comp[data-id="${tex.id}"] .comp-inner`);
  ok('纯色 · 画布渲染色块', !!inner && !!inner.querySelector('.tx-color'), inner ? inner.innerHTML.slice(0, 60) : 'none');
  const colorEl = inner && inner.querySelector('.tx-color');
  const bg1 = colorEl ? colorEl.style.background.replace(/\s+/g, '') : '';
  // alpha=1 时浏览器会把 rgba 序列化成 rgb
  ok('纯色 · 颜色值正确', bg1.indexOf('255,0,0') >= 0, bg1 || 'none');
  const hov = inner && inner.querySelector('.hover-layer');
  const bg2 = hov ? hov.style.background.replace(/\s+/g, '') : '';
  ok('纯色 · 悬浮层纯色渲染', bg2.indexOf('0,255,0') >= 0, bg2 || 'none');
  ok('纯色 · isColor 识别', DC.assets.isColor('255,255,255,255') && !DC.assets.isColor('bag/x.png'));

  // 往返：纯色值导出不丢
  const yml = DC.io.docToYaml(cd);
  ok('纯色 · 导出往返保留', yml['纯色块'] && yml['纯色块'].texture === '255,0,0,255'
    && yml['纯色块'].textureHovered === '0,255,0,255',
    yml['纯色块'] ? yml['纯色块'].texture + '/' + yml['纯色块'].textureHovered : 'none');

  // 清理：必须走 deleteConfig——手动 delete+filter 只改 S.order 副本，p.order 残留悬空 id，
  // 之后任何 createConfig 的 S.order = p.order 会把悬空 id「复活」（踩实过一次的坑）
  await DC.projects.deleteConfig(cd.id);

  /* ---------- 4.6 未实测触发器/动作 lint（默认提醒 / 兼容模式升错误） ---------- */
  const ud = await DC.projects.createConfig({ name: '未实测检查', canvas: { w: 120, h: 80 } });
  ud.funcs = { sub_close: "方法.调试输出('x');" };
  const uc = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 });
  uc.name = '全触发'; uc.actions = { all: "方法.消息('x');" };
  ud.comps.push(uc);
  let urep = DC.io.lint(ud);
  ok('lint · sub_close/all 默认提醒', urep.warns.some((w) => w.indexOf('未实测') >= 0), urep.warns.join('|'));
  ok('lint · 默认不进 errors', !urep.errors.some((w) => w.indexOf('未实测') >= 0), urep.errors.join('|'));
  const legacyProj = DC.projects.active();
  legacyProj.settings = legacyProj.settings || {};
  legacyProj.settings.legacySafeMode = true;
  urep = DC.io.lint(ud);
  ok('lint · 兼容模式升为错误', urep.errors.some((w) => w.indexOf('未实测') >= 0), urep.errors.join('|'));
  ok('lint · 兼容模式不再进 warns', !urep.warns.some((w) => w.indexOf('未实测') >= 0));
  legacyProj.settings.legacySafeMode = false;
  ud.funcs = {}; delete uc.actions.all;
  urep = DC.io.lint(ud);
  ok('lint · 未用到不报', !urep.warns.some((w) => w.indexOf('未实测') >= 0) && !urep.errors.some((w) => w.indexOf('未实测') >= 0));
  await DC.projects.deleteConfig(ud.id);

  /* ---------- 4.7 颜色码统一（colorCodes 工具 + lint） ---------- */
  const CC = DC.colorCodes;
  ok('颜色码 · normalize & 转 §', CC.normalize('&a你好&l') === '§a你好§l' && CC.normalize('&#FF0000红') === '§#FF0000红', CC.normalize('&a你好&l') + '/' + CC.normalize('&#FF0000红'));
  ok('颜色码 · 非法 &z 不误转', CC.normalize('&z') === '&z', CC.normalize('&z'));
  ok('颜色码 · strip 去全部码', CC.strip('§a绿§l粗&#FF0000红&z保留') === '绿粗红&z保留', JSON.stringify(CC.strip('§a绿§l粗&#FF0000红&z保留')));
  const inv = CC.invalidCodes('§z好&z呀§#GGGGGG尾');
  ok('颜色码 · 非法码清单去重', inv.length === 3 && inv.indexOf('§z') >= 0 && inv.indexOf('&z') >= 0 && inv.indexOf('§#GGGGGG') >= 0, JSON.stringify(inv));
  ok('颜色码 · 合法码不报', CC.invalidCodes('§a绿&l粗&#FF0000红&6金').length === 0, JSON.stringify(CC.invalidCodes('§a绿&l粗&#FF0000红&6金')));
  ok('颜色码 · 字面 & 不误报', CC.invalidCodes('100% & more & 牌子').length === 0, JSON.stringify(CC.invalidCodes('100% & more & 牌子')));
  ok('颜色码 · toHtml 输出颜色', CC.toHtml('§a绿').indexOf('color:#55FF55') >= 0, CC.toHtml('§a绿'));
  ok('颜色码 · toHtml 兼容 & 写法', CC.toHtml('&a绿') === CC.toHtml('§a绿'));
  ok('颜色码 · 渲染收口行为不变', DC.render.mcHtml('§a绿') === CC.toHtml('§a绿') && DC.render.mcHtml('&#FF0000红', '#FFF') === CC.toHtml('&#FF0000红', '#FFF'));

  const cd7 = await DC.projects.createConfig({ name: '颜色码检查', canvas: { w: 120, h: 80 } });
  const t1 = store.createComp('label', { x: 0, y: 0, width: 40, height: 10, texts: ['§z非法'], color: '255,255,255,255' });
  t1.name = '非法码文本'; cd7.comps.push(t1);
  const t2 = store.createComp('texture', { x: 0, y: 12, width: 10, height: 10, texture: '§a不该有' });
  t2.name = '码贴图'; cd7.comps.push(t2);
  const t3 = store.createComp('label', { x: 0, y: 24, width: 40, height: 10, texts: ['§a绿色&l粗&#FF0000红'], color: '255,255,255,255' });
  t3.name = '合法码文本'; cd7.comps.push(t3);
  const crep = DC.io.lint(cd7);
  ok('lint · 非法颜色码提醒', crep.warns.some((w) => w.indexOf('颜色码疑似有误') >= 0 && w.indexOf('§z') >= 0), crep.warns.join('|'));
  ok('lint · texture 填颜色码提醒', crep.warns.some((w) => w.indexOf('texture 只认贴图路径或 RGBA') >= 0), crep.warns.join('|'));
  cd7.comps = [t3];
  const crep2 = DC.io.lint(cd7);
  ok('lint · 合法颜色码不报', !crep2.warns.some((w) => w.indexOf('颜色码疑似有误') >= 0), crep2.warns.join('|'));
  await DC.projects.deleteConfig(cd7.id);

  /* ---------- 4.8 hideHud：项目 HUD 文件名合法 / 拼错提醒 ---------- */
  const hudDoc = await DC.projects.createConfig({ name: 'MyHud', match: 'hud', canvas: { w: 120, h: 80 } });
  const hh = await DC.projects.createConfig({ name: 'HideTest', canvas: { w: 120, h: 80 } });
  hh.hideHud = ['HELMET', 'MyHud', '拼错了'];
  const hrep = DC.io.lint(hh);
  ok('lint · hideHud 项目 HUD 文件名合法', !hrep.warns.some((w) => w.indexOf('hideHud') >= 0 && w.indexOf('MyHud') >= 0), hrep.warns.join('|'));
  ok('lint · hideHud 拼错提醒', hrep.warns.some((w) => w.indexOf('hideHud') >= 0 && w.indexOf('拼错了') >= 0), hrep.warns.join('|'));
  hh.hideHud = ['HELMET', 'MyHud'];
  ok('lint · hideHud 全合法不报', !DC.io.lint(hh).warns.some((w) => w.indexOf('hideHud') >= 0));
  ok('inspector · HUD_LIST 21 枚举导出', Array.isArray(DC.inspector.HUD_LIST) && DC.inspector.HUD_LIST.length === 21, String(DC.inspector.HUD_LIST.length));
  await DC.projects.deleteConfig(hh.id);
  await DC.projects.deleteConfig(hudDoc.id);

  /* ---------- 4.9 SlotConfig 合并到服务端（对话框冒烟，注入 serverText 免 IPC） ---------- */
  const mgProj = await DC.projects.createConfig({ name: '合并项目', canvas: { w: 120, h: 80 } });
  const mgActive = DC.projects.active();
  const savedReg = mgActive.slotRegistry;
  mgActive.slotRegistry = [
    { id: 'g1', identifier: '新槽', name: '新槽', icon: '', w: 16, h: 16, scale: 1.55, attribute: false, skin: false, limit: ['lorecontains|经验'], plugin: '通用', category: '共享', order: 0 },
    { id: 'g2', identifier: '冲突槽', name: '冲突槽', icon: '', w: 16, h: 16, scale: 1.55, attribute: false, skin: false, limit: ['lore|新'], plugin: '通用', category: '共享', order: 1 }
  ];
  const serverYml = DC.YAML.stringify({
    '手写规则': { limit: ['permission|vip'], attribute: false, skin: false },
    '冲突槽': { limit: ['lore|旧'], attribute: false, skin: false }
  }, { quote: true }) + '\nScript:\n  lorecontains: |-\n    function execute(player, itemStack, slotIdentifier, limitString){\n      return true;\n    }\n';
  await DC.slots.mergeDialog({ serverText: serverYml });
  const mg = document.querySelector('.modal-root .modal');
  ok('合并 · 弹窗四类计数', !!mg && mg.textContent.indexOf('新增 1 / 冲突 1 / 一致 0 / 服务端独有 1') >= 0,
    mg ? (mg.querySelector('h4,h3') || { textContent: '' }).textContent : 'none');
  ok('合并 · 预览含服务端独有与项目新槽', !!mg && mg.textContent.indexOf('手写规则') >= 0 && mg.textContent.indexOf('新槽') >= 0);
  ok('合并 · 预览默认保留服务端 Script', !!mg && mg.textContent.indexOf('lorecontains: |') >= 0);
  const mcks = Array.from(mg.querySelectorAll('.sm-row input[type=checkbox]'));
  ok('合并 · 新增与冲突默认勾选', mcks.length === 3 && mcks[0].checked && mcks[1].checked
    && mcks[2].disabled, String(mcks.map((c) => c.checked + (c.disabled ? 'D' : ''))));
  const mcancel = Array.from(mg.querySelectorAll('button')).find((b) => b.textContent === '取消');
  if (mcancel) mcancel.click();
  await new Promise((res) => setTimeout(res, 60));
  mgActive.slotRegistry = savedReg;
  await DC.projects.deleteConfig(mgProj.id);

  /* ---------- 4.10 wiki 快照 + 签名级 lint ---------- */
  ok('wiki快照 · 内置数据就绪', !!DC.wikiData && Object.keys(DC.wikiData.methods).length >= 155,
    String(DC.wikiData ? Object.keys(DC.wikiData.methods).length : 0));
  ok('wiki快照 · 关键方法参数个数', DC.wikiData.methods['打开GUI'].p === 1 && DC.wikiData.methods['设置变量值'].p === 2
    && DC.wikiData.methods['取屏幕宽度'].p === 0 && DC.wikiData.methods['abs'].p === 1
    && DC.wikiData.methods['播放动画'].p === 9 && DC.wikiData.methods['sub_close'] === undefined);
  ok('wiki快照 · 更新日志来源 p=null', DC.wikiData.methods['跨界面执行方法'].p === null
    && DC.wikiData.methods['for_each'].p === null);

  const sd10 = await DC.projects.createConfig({ name: '签名检查', canvas: { w: 120, h: 80 } });
  const wc10 = store.createComp('label', { x: 0, y: 0, width: 40, height: 10, texts: ["方法.设置变量值('金币')"], color: '255,255,255,255' });
  wc10.name = '签名组件'; sd10.comps.push(wc10);
  let wr10 = DC.io.lint(sd10);
  ok('lint · 少传参数提醒', wr10.warns.some((w) => w.indexOf('参数个数与 wiki 快照不符') >= 0 && w.indexOf('设置变量值') >= 0), wr10.warns.join('|'));
  wc10.p.texts = ["方法.设置变量值('金币', 100)"];
  wr10 = DC.io.lint(sd10);
  ok('lint · 参数正确不报', !wr10.warns.some((w) => w.indexOf('参数个数') >= 0), wr10.warns.join('|'));
  wc10.p.texts = ["方法.更新变量值('金币')"];
  wr10 = DC.io.lint(sd10);
  ok('lint · 变长参数不误报', !wr10.warns.some((w) => w.indexOf('参数个数') >= 0), wr10.warns.join('|'));
  wc10.p.texts = ["方法.合并文本('a', 方法.到整数(方法.玩家血量))"];
  wr10 = DC.io.lint(sd10);
  ok('lint · 嵌套调用不误报', !wr10.warns.some((w) => w.indexOf('参数个数') >= 0), wr10.warns.join('|'));
  const sigProj = DC.projects.active();
  sigProj.settings = sigProj.settings || {};
  sigProj.settings.paramSigLint = false;
  wc10.p.texts = ["方法.设置变量值('金币')"];
  wr10 = DC.io.lint(sd10);
  ok('lint · 项目设置可关', !wr10.warns.some((w) => w.indexOf('参数个数') >= 0), wr10.warns.join('|'));
  sigProj.settings.paramSigLint = true;

  const rImp = DC.wiki.importJson(JSON.stringify({ methods: [{ name: '自定义方法甲', params: 2 }, '旧式方法'], actions: [], funcs: [] }));
  ok('importJson · 结构化与旧格式兼容', rImp.methods === 2 && DC.wiki.userMethods['自定义方法甲']
    && DC.wiki.userMethods['自定义方法甲'].p === 2 && DC.schema.KNOWN_METHODS.indexOf('旧式方法') >= 0, JSON.stringify(rImp));
  wc10.p.texts = ["方法.自定义方法甲('a')"];
  wr10 = DC.io.lint(sd10);
  ok('lint · 导入的参数个数生效', wr10.warns.some((w) => w.indexOf('自定义方法甲') >= 0 && w.indexOf('快照要 2 个') >= 0), wr10.warns.join('|'));
  DC.wiki.clear();
  ok('importJson · clear 清 userMethods', !DC.wiki.userMethods['自定义方法甲']);
  ['自定义方法甲', '旧式方法'].forEach((n) => {
    const i = DC.schema.KNOWN_METHODS.indexOf(n);
    if (i >= 0) DC.schema.KNOWN_METHODS.splice(i, 1);
  });
  await DC.projects.deleteConfig(sd10.id);

  /* ---------- 4.11 文件历史（簇12）：留档/上限淘汰/gzip 往返 ---------- */
  const fhPid = DC.projects.activeId();
  ok('文件历史 · API 就绪', typeof DC.projects.pushFileHistory === 'function' && typeof DC.projects.listFileHistory === 'function');
  for (let i = 0; i < 12; i++) {
    await DC.projects.pushFileHistory(fhPid, '界面A.yml', '版本' + i + '：' + Array(200).fill('内容行').join('\n'));
  }
  await DC.projects.pushFileHistory(fhPid, '界面B.yml', 'B 的唯一留档');
  const fhAll = await DC.projects.listFileHistory(fhPid);
  const fhA = fhAll.filter((x) => x.name === '界面A.yml');
  ok('文件历史 · 每文件最多 10 份', fhA.length === 10, String(fhA.length));
  ok('文件历史 · 按时间倒序', fhA[0].at >= fhA[1].at);
  const newestTxt = await DC.projects.readFileHistory(fhA[0].id);
  ok('文件历史 · gzip 往返读回最新', newestTxt.indexOf('版本11：') === 0, newestTxt.slice(0, 12));
  const oldestTxt = await DC.projects.readFileHistory(fhA[9].id);
  ok('文件历史 · 最旧是版本2（0/1 被淘汰）', oldestTxt.indexOf('版本2：') === 0, oldestTxt.slice(0, 12));
  await DC.projects.clearFileHistory(fhPid);
  ok('文件历史 · 清空', (await DC.projects.listFileHistory(fhPid)).length === 0);

  /* ---------- 官方规则：字段语义、确定性 lint、帮助与真实样本 ---------- */
  const fieldRule = (type, key) => {
    const f = (DC.schema.TYPES[type].fields || []).find((x) => x.k === key);
    return f && f.rule;
  };
  const commonRule = (key) => {
    for (const group of DC.schema.COMMON) {
      const f = (group.fields || []).find((x) => x.k === key);
      if (f) return f.rule;
    }
    return null;
  };
  ok('官方规则 · 组件字段计算语义',
    fieldRule('texture', 'texture') === DC.schema.RULES.frame
    && fieldRule('textbox', 'text') === DC.schema.RULES.init
    && fieldRule('textbox', 'focused') === DC.schema.RULES.init
    && fieldRule('textbox', 'length') === DC.schema.RULES.frame);
  ok('官方规则 · 通用位置与纯视觉变换语义',
    commonRule('x') === DC.schema.RULES.frame
    && commonRule('distanceX') === DC.schema.RULES.init
    && commonRule('fscale') === DC.schema.RULES.visual
    && commonRule('fx') === DC.schema.RULES.visual
    && commonRule('frotatez') === DC.schema.RULES.visual);
  ok('官方规则 · 界面属性与触发器限制',
    DC.schema.DOC_PROPS.find((f) => f.k === 'priority').rule === DC.schema.RULES.range
    && DC.schema.DOC_PROPS.find((f) => f.k === 'currentItemSize').rule === DC.schema.RULES.max50
    && DC.schema.ACTION_RULES.textChange === DC.schema.RULES.textbox
    && DC.schema.FUNC_RULES.chatOpen === DC.schema.RULES.hud
    && DC.schema.FUNC_RULES.chatClose === DC.schema.RULES.hud);

  const makeRuleDoc = () => {
    const d = DC.templates.blank('官方规则检查');
    d.comps = [];
    d.match = 'custom';
    d.props = { priority: 1, currentItemSize: 16 };
    d.funcs = {};
    d.imports = [];
    d.hideHud = [];
    return d;
  };
  const officialWarns = (d) => DC.io.lint(d).warns.filter((w) => w.indexOf('官方规则：') === 0);

  const ruleOk = makeRuleDoc();
  ruleOk.props.priority = 5;
  ruleOk.props.currentItemSize = 50;
  const okComp = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 });
  okComp.name = '合法组件';
  Object.assign(okComp.p, { distanceX: 0, minDistanceX: -10, maxDistanceX: 10, distanceY: 20, minDistanceY: 20, maxDistanceY: 20 });
  ruleOk.comps.push(okComp);
  ok('官方规则 · 合法边界值不误报', officialWarns(ruleOk).length === 0, officialWarns(ruleOk).join('|'));

  const ruleBad = makeRuleDoc();
  ruleBad.props.priority = 1.5;
  ruleBad.props.currentItemSize = 51;
  const badComp = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 });
  badComp.name = '越界组件';
  Object.assign(badComp.p, { distanceX: -2, minDistanceX: 0, maxDistanceX: 10, distanceY: 11, minDistanceY: 0, maxDistanceY: 10 });
  badComp.actions = { textChange: "方法.消息('不会触发');" };
  ruleBad.comps.push(badComp);
  ruleBad.funcs.chatOpen = "方法.消息('不会触发');";
  const badWarns = officialWarns(ruleBad);
  ok('官方规则 · priority 非整数提醒', badWarns.some((w) => w.indexOf('priority') >= 0), badWarns.join('|'));
  ok('官方规则 · currentItemSize 超上限提醒', badWarns.some((w) => w.indexOf('currentItemSize') >= 0), badWarns.join('|'));
  ok('官方规则 · 拖动距离越界提醒', badWarns.some((w) => w.indexOf('distanceX/Y') >= 0), badWarns.join('|'));
  ok('官方规则 · 非 HUD 聊天触发器提醒', badWarns.some((w) => w.indexOf('chatOpen') >= 0), badWarns.join('|'));
  ok('官方规则 · 非文本框 textChange 提醒', badWarns.some((w) => w.indexOf('textChange') >= 0), badWarns.join('|'));

  ruleBad.match = 'hud';
  ruleBad.funcs = {};
  ruleBad.props.priority = "方法.取变量('动态优先级')";
  ruleBad.props.currentItemSize = "方法.取变量('动态大小')";
  badComp.actions = {};
  badComp.p.minDistanceX = "方法.取变量('最小X')";
  badComp.p.distanceY = "方法.取变量('动态Y')";
  ok('官方规则 · 动态表达式不静态误报', officialWarns(ruleBad).length === 0, officialWarns(ruleBad).join('|'));

  const rangeBad = makeRuleDoc();
  rangeBad.props.priority = 0;
  ok('官方规则 · priority 下界提醒', officialWarns(rangeBad).some((w) => w.indexOf('priority') >= 0));
  rangeBad.props.priority = 6;
  ok('官方规则 · priority 上界提醒', officialWarns(rangeBad).some((w) => w.indexOf('priority') >= 0));

  const dragBad = makeRuleDoc();
  const dragComp = store.createComp('texture', { x: 0, y: 0, width: 10, height: 10 });
  dragComp.name = '反向拖动范围';
  Object.assign(dragComp.p, { minDistanceX: 10, maxDistanceX: 0, distanceX: 5 });
  dragBad.comps.push(dragComp);
  ok('官方规则 · 拖动下限大于上限提醒', officialWarns(dragBad).some((w) => w.indexOf('下限 10 大于上限 0') >= 0));

  const textboxDoc = makeRuleDoc();
  const textboxComp = store.createComp('textbox', { x: 0, y: 0, width: 40, height: 12 });
  textboxComp.name = '合法文本框';
  textboxComp.actions = { textChange: "方法.调试输出('change');" };
  textboxDoc.comps.push(textboxComp);
  ok('官方规则 · textbox 的 textChange 不提醒', officialWarns(textboxDoc).length === 0, officialWarns(textboxDoc).join('|'));

  const refDoc = makeRuleDoc();
  refDoc.imports = ['Other.yml'];
  refDoc.hideHud = ['MyHud.yaml'];
  const importComp = store.createComp('import', { x: 0, y: 0, width: 10, height: 10, src: 'Third.yml' });
  importComp.name = '导入组件';
  refDoc.comps.push(importComp);
  const refWarns = officialWarns(refDoc);
  ok('官方规则 · 界面引用扩展名提醒且只报一次',
    refWarns.filter((w) => w.indexOf('.yml') >= 0).length === 1
    && !DC.io.lint(refDoc).warns.some((w) => w.indexOf('hideHud 里的名字') >= 0),
    refWarns.join('|'));

  const badgeDoc = await DC.projects.createConfig({ name: '官方徽标检查', canvas: { w: 120, h: 80 } });
  const badgeComp = store.createComp('texture', { x: 0, y: 0, width: 20, height: 20 });
  badgeComp.name = '徽标组件';
  badgeDoc.comps.push(badgeComp);
  S.active = badgeDoc.id;
  S.sel = [badgeComp.id];
  try { localStorage.setItem('dcstudio.insp.tab', 'layout'); } catch (e) { /* ignore */ }
  const layoutTab = document.querySelector('#pane-props [data-insp-tab="layout"]');
  if (layoutTab) layoutTab.click();
  DC.inspector.render();
  const ruleBadges = Array.from(document.querySelectorAll('#inspector .rule-badge'));
  const frameBadge = ruleBadges.find((b) => b.textContent === '每帧');
  ok('属性面板 · 官方规则徽标可聚焦且有读屏说明',
    !!frameBadge && frameBadge.tabIndex === 0 && frameBadge.getAttribute('role') === 'note'
    && (frameBadge.getAttribute('aria-label') || '').indexOf('官方') >= 0,
    frameBadge ? frameBadge.outerHTML : 'none');
  await DC.projects.deleteConfig(badgeDoc.id);

  DC.cmdk.open();
  const cmdInput = document.querySelector('.cmdk-inp');
  if (cmdInput) {
    cmdInput.value = '官方界面规则';
    cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const cmdRow = Array.from(document.querySelectorAll('.cmdk-item')).find((row) => {
    const name = row.querySelector('.cmdk-name');
    return name && name.textContent === '官方界面规则';
  });
  ok('命令面板 · 官方界面规则入口', !!cmdRow, cmdRow ? cmdRow.textContent : 'none');
  if (cmdRow) cmdRow.click();
  await new Promise((res) => setTimeout(res, 60));
  const helpDrawer = document.getElementById('help-drawer');
  const helpBody = helpDrawer && helpDrawer.querySelector('.hd-body');
  const officialLinksInHelp = helpBody ? Array.from(helpBody.querySelectorAll('a')) : [];
  ok('帮助 · 官方规则页与来源链接',
    DC.help.isOpen() && !!helpDrawer && helpDrawer.classList.contains('open')
    && !!helpDrawer.querySelector('.hd-tabs button[data-tab="rules"].on')
    && helpBody.textContent.indexOf('表达式什么时候重新计算') >= 0
    && helpBody.textContent.indexOf('只改变显示效果，不改变点击范围') >= 0
    && officialLinksInHelp.some((a) => a.href.indexOf('core.anxidc.com/%E8%87%AA') >= 0
      && a.target === '_blank' && a.rel.indexOf('noopener') >= 0),
    helpBody ? helpBody.textContent.slice(0, 120) : 'none');
  DC.help.close();

  const fixtureRes = await fetch('/tests/fixtures/%E8%83%8C%E5%8C%852.yml');
  ok('真实样本 · 官方规则样本可读取', fixtureRes.ok, 'HTTP ' + fixtureRes.status);
  const fixtureText = await fixtureRes.text();
  const realDoc = DC.io.yamlToDoc(Y.parse(fixtureText), '真实背包样本');
  const realWarns = officialWarns(realDoc);
  ok('真实样本 · 导入后官方规则检查通过',
    (realDoc.match === 'GuiInventory' || (realDoc.match === 'custom' && realDoc.matchCustom === 'GuiInventory'))
    && realDoc.props.priority === 1 && realDoc.props.currentItemSize === 16
    && realDoc.comps.length > 0 && realWarns.length === 0,
    'match=' + (realDoc.matchCustom || realDoc.match) + ' comps=' + realDoc.comps.length + ' warns=' + realWarns.join('|'));
  const editTarget = realDoc.comps.find((c) => c && c.p);
  const originalX = editTarget.p.x;
  editTarget.p.x = '方法.取屏幕宽度/2-20';
  const editedYaml = DC.io.docToYaml(realDoc);
  ok('真实样本 · 编辑组件后导出保留公式', editedYaml[editTarget.name].x === '方法.取屏幕宽度/2-20',
    String(editedYaml[editTarget.name].x));
  editTarget.p.x = originalX;
  const exportedOnce = Y.stringify(DC.io.docToYaml(realDoc), { quote: true });
  const reimported = DC.io.yamlToDoc(Y.parse(exportedOnce), '真实背包回读');
  const exportedTwice = Y.stringify(DC.io.docToYaml(reimported), { quote: true });
  ok('真实样本 · 导出回读哈希稳定', exportedOnce === exportedTwice,
    exportedOnce.length + ' / ' + exportedTwice.length);
  ok('真实样本 · 回读后官方规则仍通过', officialWarns(reimported).length === 0,
    officialWarns(reimported).join('|'));
});

/* suite：收藏/界面模板导入安全边界 + 用户名称安全 DOM 回归 */
window.DC_TEST.suite('安全导入与 DOM', async (t) => {
  const { ok, DC, S, store, wait } = t;
  const limits = DC.projects.importLimits;
  const payload = '<img src=x onerror=__x=1>';
  const quoteName = '中文"引号\'';
  const chineseName = '我的面板・测试';
  const makeComp = (id, name) => ({
    id: id || 'safe_comp_1',
    name: name || '中文组件',
    type: 'label',
    p: { x: 0, y: 0, width: 40, height: 10, texts: ['合法中文'] },
    actions: {},
    parent: null
  });
  const expectReject = async (label, fn, fragment) => {
    try {
      await fn();
      ok(label, false, '未拒绝');
    } catch (e) {
      ok(label, !fragment || String(e.message).indexOf(fragment) >= 0, e.message);
    }
  };

  ok('导入安全 · 统一上限 API', !!limits && limits.maxFavoriteNameLength === 30
    && limits.maxTemplateNameLength === 120 && limits.maxComponents === 2000,
    JSON.stringify(limits));

  /* ---------- 收藏导入：结构 / 名称 / 组件数组 / 大小 ---------- */
  const beforeFavCount = (await DC.projects.listFavorites()).length;
  const validFavoriteFile = {
    kind: 'dragoncore-favorites',
    favorites: [{ name: quoteName, comps: [makeComp()] }]
  };
  const importedCount = await DC.favorites.importFavoritesData(JSON.parse(JSON.stringify(validFavoriteFile)));
  ok('收藏导入 · 合法中文与引号（旧文件无 v/at）', importedCount === 1
    && (await DC.projects.listFavorites()).length === beforeFavCount + 1,
    'count=' + importedCount);

  await expectReject('收藏导入 · 拒绝 null 记录', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites', favorites: [null]
  }), '记录必须是对象');
  await expectReject('收藏导入 · 拒绝超长名称', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites', favorites: [{ name: '名'.repeat(limits.maxFavoriteNameLength + 1), comps: [makeComp()] }]
  }), '最多 30');
  await expectReject('收藏导入 · 拒绝非数组组件', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites', favorites: [{ name: '坏组件', comps: {} }]
  }), '组件数组');
  await expectReject('收藏导入 · 拒绝空组件数组', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites', favorites: [{ name: '空收藏', comps: [] }]
  }), '不能为空');
  await expectReject('收藏导入 · 拒绝畸形组件', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites', favorites: [{ name: '坏组件', comps: [null] }]
  }), '必须是对象');
  await expectReject('收藏导入 · 拒绝未知组件类型', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites', favorites: [{ name: '坏类型', comps: [Object.assign(makeComp(), { type: 'not-a-type' })] }]
  }), '类型不受支持');
  await expectReject('收藏导入 · 拒绝重复组件 id', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites', favorites: [{ name: '重复 id', comps: [makeComp('same'), makeComp('same')] }]
  }), 'id 重复');
  await expectReject('收藏导入 · 拒绝超量组件', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites', favorites: [{
      name: '超量组件',
      comps: Array.from({ length: limits.maxComponents + 1 }, (_, i) => makeComp('many_' + i))
    }]
  }), '数量过多');
  await expectReject('收藏导入 · 拒绝超大对象', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites', favorites: [{
      name: '超大对象',
      comps: [Object.assign(makeComp(), { p: { text: 'x'.repeat(limits.maxFavoriteBytes) } })]
    }]
  }), '大小上限');

  const beforeAtomic = (await DC.projects.listFavorites()).length;
  await expectReject('收藏导入 · 整文件预校验避免半写入', () => DC.favorites.importFavoritesData({
    kind: 'dragoncore-favorites',
    favorites: [{ name: '会被拦下的合法记录', comps: [makeComp('atomic_1')] }, { name: '坏', comps: 'bad' }]
  }), '组件数组');
  ok('收藏导入 · 畸形第二条未写入第一条', (await DC.projects.listFavorites()).length === beforeAtomic,
    String((await DC.projects.listFavorites()).length));

  /* ---------- 界面模板导入：可选旧字段兼容 + 同组边界 ---------- */
  const minimalTemplate = { kind: 'dragoncore-ui-template', name: '旧版界面模板', comps: [makeComp('old_1')] };
  const oldDoc = DC.uiTpl.docFromTemplate(minimalTemplate, '旧版套用');
  ok('模板导入 · 旧文件省略 v/canvas/props/funcs 仍兼容', !!oldDoc
    && oldDoc.name === '旧版套用' && oldDoc.comps.length === 1,
    oldDoc ? oldDoc.name : 'null');
  await expectReject('模板导入 · 拒绝超长模板名', () => DC.uiTpl.applyTemplateData({
    kind: 'dragoncore-ui-template', name: '名'.repeat(limits.maxTemplateNameLength + 1), comps: [makeComp()]
  }), '最多 120');
  await expectReject('模板导入 · 拒绝非数组组件', () => DC.uiTpl.applyTemplateData({
    kind: 'dragoncore-ui-template', name: '坏模板', comps: {}
  }), '组件数组');
  await expectReject('模板导入 · 拒绝畸形 canvas', () => DC.uiTpl.applyTemplateData({
    kind: 'dragoncore-ui-template', name: '坏画布', canvas: '480x270', comps: [makeComp()]
  }), 'canvas 必须是对象');
  const wideProps = {};
  for (let i = 0; i <= limits.maxObjectKeys; i++) wideProps['k' + i] = i;
  await expectReject('模板导入 · 拒绝超量对象字段', () => DC.uiTpl.applyTemplateData({
    kind: 'dragoncore-ui-template', name: '超量字段', props: wideProps, comps: [makeComp()]
  }), '对象字段过多');
  await expectReject('存储边界 · saveFavorite 拒绝畸形数据', () => DC.projects.saveFavorite('坏收藏', [null]), '必须是对象');
  await expectReject('存储边界 · saveUiTemplate 拒绝畸形数据', () => DC.projects.saveUiTemplate('坏模板', {
    kind: 'dragoncore-ui-template', name: '坏模板', comps: 'bad'
  }), '组件数组');
  const longTemplateName = '模板'.repeat(40);
  const longTemplateRec = await DC.projects.saveUiTemplate(longTemplateName, {
    kind: 'dragoncore-ui-template', comps: [makeComp('long_name_1')]
  });
  ok('存储边界 · 模板名使用 120 字上限且不回填到收藏上限', !!longTemplateRec
    && longTemplateRec.name === longTemplateName && longTemplateRec.doc.name === longTemplateName,
    longTemplateRec ? String(longTemplateRec.name.length) : 'null');
  await DC.projects.deleteUiTemplate(longTemplateRec.id);

  /* ---------- 安全 DOM：恶意 img onerror / 引号 / 合法中文 ---------- */
  window.__x = 0;
  await DC.projects.saveFavorite(payload, [makeComp('dom_fav', '收藏组件')]);
  await DC.projects.saveFavorite(chineseName, [makeComp('dom_cn', '中文收藏组件')]);
  DC.favorites.managerDialog();
  await wait(60);
  let modal = document.querySelector('.modal-root .modal');
  const favRows = modal ? Array.from(modal.querySelectorAll('.sd-file')) : [];
  const maliciousFavRow = favRows.find((r) => r.textContent.indexOf(payload) >= 0);
  const chineseFavRow = favRows.find((r) => r.textContent.indexOf(chineseName) >= 0);
  ok('收藏列表 · 恶意名称按文本显示', !!maliciousFavRow
    && maliciousFavRow.querySelector('b').textContent === payload,
    maliciousFavRow ? maliciousFavRow.textContent : 'none');
  ok('收藏列表 · 不创建 img/事件属性', !!modal && !modal.querySelector('img,[onerror],[onload],svg')
    && window.__x === 0, 'x=' + window.__x);
  ok('收藏列表 · 合法中文名原样保留', !!chineseFavRow
    && chineseFavRow.querySelector('b').textContent === chineseName,
    chineseFavRow ? chineseFavRow.textContent : 'none');
  DC.modal.close();
  await wait(30);

  await DC.projects.saveUiTemplate(quoteName, {
    kind: 'dragoncore-ui-template', name: '带引号模板', match: payload, comps: [makeComp('dom_tpl')]
  });
  DC.uiTpl.uiTplDialog();
  await wait(60);
  modal = document.querySelector('.modal-root .modal');
  const tplRow = modal && Array.from(modal.querySelectorAll('.sd-file'))
    .find((r) => r.textContent.indexOf(quoteName) >= 0);
  ok('模板列表 · 引号与恶意 match 按文本显示', !!tplRow
    && tplRow.querySelector('b').textContent === quoteName && tplRow.textContent.indexOf(payload) >= 0,
    tplRow ? tplRow.textContent : 'none');
  ok('模板列表 · 不创建 img/事件属性', !!modal && !modal.querySelector('img,[onerror],[onload],svg')
    && window.__x === 0, 'x=' + window.__x);
  DC.modal.close();
  await wait(30);

  const secDoc = await DC.projects.createConfig({ name: payload, canvas: { w: 120, h: 80 } });
  const secComp = store.createComp('label', { x: 0, y: 0, width: 40, height: 10, texts: ['变量安全'] });
  secComp.name = '组件"引号\'' + payload;
  secComp.actions = { click: "方法.设置变量值('" + payload + "', 1);" };
  secDoc.comps = [secComp];
  S.active = secDoc.id;
  store.transaction(() => {}, '安全 DOM 回归');
  DC.vars.managerDialog();
  await wait(60);
  modal = document.querySelector('.modal-root .modal');
  const varHead = modal && Array.from(modal.querySelectorAll('.vr-head'))
    .find((h) => h.textContent.indexOf(payload) >= 0);
  if (varHead) varHead.click();
  await wait(20);
  const refRow = modal && Array.from(modal.querySelectorAll('.vr-refs .sd-file'))
    .find((r) => r.textContent.indexOf(secComp.name) >= 0);
  ok('变量列表 · 恶意变量名/组件名/界面名按文本显示', !!varHead && !!refRow
    && modal.textContent.indexOf(payload) >= 0,
    varHead ? varHead.textContent : 'none');
  ok('变量引用行 · 不创建 img/事件属性', !!modal && !modal.querySelector('img,[onerror],[onload],svg')
    && window.__x === 0, 'x=' + window.__x);
  DC.modal.close();
  await wait(30);
  await DC.projects.deleteConfig(secDoc.id);

  for (const r of await DC.projects.listFavorites()) await DC.projects.deleteFavorite(r.id);
  for (const r of await DC.projects.listUiTemplates()) await DC.projects.deleteUiTemplate(r.id);
  delete window.__x;
});
