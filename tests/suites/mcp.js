/* suite：内置 MCP 工具层——71 个工具契约、项目/界面/组件/布局/搜索/变量/动画/素材/模板/审计/快照/撤销/权限 */
window.DC_TEST.suite('MCP 工具', async (t) => {
  const { ok, DC, S, store } = t;
  const core = DC.mcpCore;
  const call = async (name, args) => {
    const r = await core.callTool(name, args || {});
    return { r: r, text: (r.content && r.content.find((x) => x.type === 'text') && r.content.find((x) => x.type === 'text').text) || '', data: r.structuredContent || null, isError: !!r.isError };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const prevActive = DC.projects.active ? DC.projects.active() : null;
  const prevActiveId = prevActive ? prevActive.id : '';
  const origCfg = core.getConfig();
  core.configure({
    confirmDangerous: false,
    readOnly: false,
    autoScreenshot: false,
    followAI: true,
    perms: { core: true, data: true, assets: true, library: true, audit: true, snapshots: true, runtime: true, control: true }
  });

  let projectId = '';
  let mainDocId = '';
  let extraDocId = '';

  try {
    /* ---------- 工具契约 ---------- */
    const toolList = core.listTools().tools;
  ok('MCP · 工具总数 71', toolList.length === 71, String(toolList.length));
    const names = new Set(toolList.map((x) => x.name));
    ok('MCP · 工具名唯一', names.size === toolList.length);
    const badSchema = toolList.filter((x) => !x.inputSchema || x.inputSchema.type !== 'object' || !x.inputSchema.properties || !x.description || x.description.length < 8);
    ok('MCP · 全部工具带合法 JSON Schema 与说明', badSchema.length === 0, badSchema.map((x) => x.name).join(','));
    const noAnnotations = toolList.filter((x) => !x.annotations || typeof x.annotations.readOnlyHint !== 'boolean' || typeof x.annotations.destructiveHint !== 'boolean');
    ok('MCP · 全部工具带标注', noAnnotations.length === 0, noAnnotations.map((x) => x.name).join(','));
    const ro = toolList.filter((x) => x.annotations.readOnlyHint).map((x) => x.name);
    ok('MCP · 包含只读工具集合', ro.indexOf('dc_get_context') >= 0 && ro.indexOf('dc_get_doc') >= 0 && ro.indexOf('dc_lint_doc') >= 0 && ro.indexOf('dc_capture_screenshot') >= 0, String(ro.length));
    ok('MCP · 引导里提到的 dc_get_schema 已注册', names.has('dc_get_schema'));
    let sr = await call('dc_get_schema', { type: 'texture' });
    ok('MCP · dc_get_schema 按 type 返回字段', !sr.isError && sr.data && sr.data.type && sr.data.type.type === 'texture' && Array.isArray(sr.data.type.fields) && sr.data.type.fields.length > 0, sr.text.slice(0, 120));
    sr = await call('dc_get_schema', { type: 'no_such_type' });
    ok('MCP · dc_get_schema 拒绝未知类型', sr.isError && sr.text.indexOf('未知组件类型') >= 0, sr.text.slice(0, 120));
    sr = await call('dc_get_context', { bogus: 1 });
    ok('MCP · 运行时入参校验拒绝未知字段', sr.isError && sr.text.indexOf('参数校验失败') >= 0 && sr.text.indexOf('bogus') >= 0, sr.text.slice(0, 140));

    /* ---------- 项目 ---------- */
    let r = await call('dc_create_project', { name: 'MCP测试项目', first_doc_name: '测试主界面' });
    ok('MCP · 新建项目并自动建首个界面', !r.isError && r.data && r.data.id && r.data.default_doc && r.data.default_doc.name === '测试主界面', r.text.slice(0, 120));
    projectId = r.data.id;
    mainDocId = r.data.default_doc.id;

    r = await call('dc_list_projects', {});
    ok('MCP · 项目列表包含新项目', !r.isError && r.data.items.some((x) => x.id === projectId));

    r = await call('dc_get_context', {});
    ok('MCP · 上下文显示活动项目与界面', !r.isError && r.data.project && r.data.project.id === projectId && r.data.active_doc && r.data.active_doc.id === mainDocId, r.data && r.data.active_doc && r.data.active_doc.name);

    r = await call('dc_update_project_meta', { name: 'MCP测试项目改名', desc: '自动化测试', tags: ['测试', 'mcp'] });
    ok('MCP · 修改项目信息', !r.isError && r.data.name === 'MCP测试项目改名' && r.data.tags.length === 2, r.text.slice(0, 120));

    /* ---------- 共享设置 ---------- */
    r = await call('dc_get_project_settings', {});
    ok('MCP · 读取共享设置', !r.isError && Array.isArray(r.data.constants) && typeof r.data.settings === 'object');

    r = await call('dc_update_project_settings', { patch: { constants: [{ name: '测试常量', value: '42', mode: 'literal' }] } });
    ok('MCP · 修改共享设置', !r.isError && DC.projects.active().constants.length === 1, r.text.slice(0, 100));
    r = await call('dc_undo', {});
    ok('MCP · 共享设置可撤销', !r.isError && DC.projects.active().constants.length === 0, r.text.slice(0, 100));
    r = await call('dc_redo', {});
    ok('MCP · 共享设置可重做', !r.isError && DC.projects.active().constants.length === 1);
    const autoSnaps = await DC.projects.listSnapshots(projectId);
    ok('MCP · 首次写入前自动创建项目快照', autoSnaps.some((s) => s.name === 'AI 首次修改前自动快照'), autoSnaps.map((s) => s.name).join(','));
    r = await call('dc_update_project_settings', { patch: { slotRegistry: [{ id: 'reg1', name: '测试槽', identifier: '测试槽', attribute: true, skin: false, limit: ['lore:原'] }] } });
    r = await call('dc_update_project_settings', { patch: { sharedSlots: { 测试槽: { attribute: true, skin: false, limit: ['lore:新'] } } } });
    const pLive = DC.projects.active();
    ok('MCP · 只改共享槽位不被注册表同步覆盖', !r.isError && pLive.sharedSlots['测试槽'] && pLive.sharedSlots['测试槽'].limit[0] === 'lore:新', JSON.stringify(pLive.sharedSlots['测试槽']));

    /* ---------- 界面读取与设置 ---------- */
    r = await call('dc_list_docs', {});
    ok('MCP · 界面列表', !r.isError && r.data.items.length === 1 && r.data.items[0].id === mainDocId);

    r = await call('dc_update_doc', {
      patch: {
        match: 'hud', canvas: { w: 200, h: 120 },
        props: { priority: 3, allowEscClose: false },
        funcs: { open: "方法.消息('hi')", 自定义函数: "方法.消息('x')" },
        hideHud: ['HEALTH'],
        imports: ['其他界面']
      }
    });
    let d = DC.projects.docById(mainDocId);
    ok('MCP · 修改界面设置（match/canvas/props/funcs 分流）', !r.isError && d.match === 'hud' && d.canvas.w === 200 && d.props.priority === 3
      && d.funcs.open.indexOf('hi') >= 0 && d.funcExtra['自定义函数'] && d.hideHud[0] === 'HEALTH' && d.imports[0] === '其他界面', r.text.slice(0, 160));

    r = await call('dc_update_doc', { patch: { props: { 未知属性: 1 } } });
    ok('MCP · 拒绝未知界面属性', r.isError && r.text.indexOf('未知界面属性') >= 0, r.text.slice(0, 100));
    const nameBeforeAtomic = DC.projects.docById(mainDocId).name;
    const histBeforeAtomic = store.historyList().length;
    sr = await call('dc_update_doc', { patch: { name: '不应保留的名字', canvas: { w: 10, h: 10 } } });
    const docAfterAtomic = DC.projects.docById(mainDocId);
    ok('MCP · dc_update_doc 校验失败不留半成品（原子性）', sr.isError && sr.text.indexOf('canvas') >= 0 && docAfterAtomic.name === nameBeforeAtomic && docAfterAtomic.canvas.w === 200 && store.historyList().length === histBeforeAtomic,
      'name=' + docAfterAtomic.name + ' hist=' + store.historyList().length);

    r = await call('dc_get_doc', { format: 'summary' });
    ok('MCP · 读取界面概要', !r.isError && r.data.doc_id === mainDocId && Array.isArray(r.data.comps));

    r = await call('dc_export_yaml', {});
    ok('MCP · 导出 YAML 文本', !r.isError && typeof r.data.yaml === 'string' && r.data.yaml.indexOf('match') >= 0 && r.data.lint && Array.isArray(r.data.lint.errors), r.text.slice(0, 100));

    /* ---------- 组件新增 ---------- */
    r = await call('dc_add_components', {
      comps: [
        { type: 'texture', name: '背景框', props: { x: 10, y: 10, width: 100, height: 60, texture: '255,0,0,255' } },
        { type: 'label', name: '标题', props: { x: 20, y: 20, width: 80, height: 20, texts: ['测试标题'], color: '255,255,255,255' } },
        { type: 'texture', key: 'btn', name: '按钮', props: { x: 20, y: 45, width: 60, height: 20, texture: '200,200,200,255' } },
        { type: 'label', key: 'sub', name: '子文本', parent: 'btn', props: { x: 0, y: 0, width: 40, height: 10, texts: ['子'] } }
      ]
    });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 批量新增组件（含临时 key 父级引用）', !r.isError && r.data.count === 4 && d.comps.length === 4
      && d.comps.find((c) => c.name === '子文本').parent === d.comps.find((c) => c.name === '按钮').id, r.text.slice(0, 160));
    ok('MCP · 新增历史标签为 AI：', store.historyList().some((h) => h.current && /^AI：新增 4 个组件/.test(h.label)), (store.historyList().slice(-1)[0] || {}).label);

    r = await call('dc_add_components', { comps: [{ type: 'nope' }] });
    ok('MCP · 拒绝未知组件类型', r.isError && r.text.indexOf('未知组件类型') >= 0, r.text.slice(0, 100));

    r = await call('dc_add_components', { comps: [{ type: 'label', name: '重名件' }, { type: 'label', name: '重名件' }] });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 自动保证组件名唯一', !r.isError && r.data.created[1].name === '重名件_2', r.data && r.data.created.map((x) => x.name).join(','));

    r = await call('dc_list_components', { type: 'label' });
    ok('MCP · 按类型列出组件', !r.isError && r.data.items.length === 4 && r.data.items.every((x) => x.type === 'label'), String(r.data && r.data.items.length));
    sr = await call('dc_list_components', { limit: 2, offset: 1 });
    ok('MCP · 组件列表分页', !sr.isError && sr.data.items.length === 2 && sr.data.total >= 4 && sr.data.offset === 1 && sr.data.truncated === true,
      JSON.stringify({ total: sr.data && sr.data.total, limit: sr.data && sr.data.limit, truncated: sr.data && sr.data.truncated }));

    r = await call('dc_get_component', { id: '按钮' });
    ok('MCP · 读取单个组件与子组件', !r.isError && r.data.component.name === '按钮' && r.data.children.length === 1 && r.data.children[0].name === '子文本');

    /* ---------- 组件修改 / 改名同步 ---------- */
    r = await call('dc_update_components', { updates: [{ id: '标题', props: { texts: ['背景框.x'] } }, { id: '按钮', actions: { click: "方法.消息('你好')" }, props: { alpha: 0.9 } }] });
    ok('MCP · 批量修改组件属性与动作', !r.isError && DC.projects.docById(mainDocId).comps.find((c) => c.name === '按钮').actions.click.indexOf('你好') >= 0, r.text.slice(0, 120));
    r = await call('dc_update_components', { updates: [{ id: '背景框', rename: '主背景' }] });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 改名并同步表达式引用', !r.isError && d.comps.some((c) => c.name === '主背景') && d.comps.find((c) => c.name === '标题').p.texts[0] === '主背景.x',
      d.comps.find((c) => c.name === '标题').p.texts[0]);
    r = await call('dc_update_components', { updates: [{ id: '按钮', actions: { 不存在触发器: '0' } }] });
    ok('MCP · 拒绝未知动作触发器', r.isError && r.text.indexOf('未知动作触发器') >= 0);

    /* ---------- 复制 / 层级 ---------- */
    r = await call('dc_duplicate_components', { ids: ['主背景'] });
    d = DC.projects.docById(mainDocId);
    const dupBg = d.comps.find((c) => c.name === '主背景_copy');
    ok('MCP · 复制组件（新 id、_copy、偏移）', !r.isError && !!dupBg && dupBg.id !== d.comps.find((c) => c.name === '主背景').id && dupBg.p.x === 20, dupBg ? String(dupBg.p.x) : 'none');
    r = await call('dc_reorder_components', { id: '主背景', mode: 'front' });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 调整层级到最前', !r.isError && d.comps[d.comps.length - 1].name === '主背景', d.comps[d.comps.length - 1].name);

    /* ---------- 布局 / 分组 ---------- */
    r = await call('dc_add_components', {
      comps: [
        { type: 'label', name: 'D1', props: { x: 0, y: 80, width: 20, height: 10, texts: ['1'] } },
        { type: 'label', name: 'D2', props: { x: 50, y: 82, width: 20, height: 10, texts: ['2'] } },
        { type: 'label', name: 'D3', props: { x: 90, y: 84, width: 20, height: 10, texts: ['3'] } }
      ]
    });
    r = await call('dc_layout_components', { ids: ['D1', 'D2', 'D3'], distribute: 'h' });
    d = DC.projects.docById(mainDocId);
    const bx = ['D1', 'D2', 'D3'].map((n) => DC.render.visualBox(d.comps.find((c) => c.name === n)));
    ok('MCP · 水平等距分布', !r.isError && Math.abs((bx[1].x - (bx[0].x + bx[0].w)) - (bx[2].x - (bx[1].x + bx[1].w))) < 0.2,
      bx.map((b) => b.x).join(','));
    r = await call('dc_layout_components', { ids: ['D1', 'D2'], align: 'left' });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 左对齐', !r.isError && Math.abs(DC.render.visualBox(d.comps.find((c) => c.name === 'D1')).x - DC.render.visualBox(d.comps.find((c) => c.name === 'D2')).x) < 0.01);

    r = await call('dc_group_components', { action: 'group', ids: ['D1', 'D2'], name: '测试组' });
    d = DC.projects.docById(mainDocId);
    const grp = d.comps.find((c) => c.name === '测试组');
    ok('MCP · 打组', !r.isError && !!grp && d.comps.find((c) => c.name === 'D1').parent === grp.id, r.text.slice(0, 120));
    r = await call('dc_group_components', { action: 'ungroup', ids: [grp ? grp.id : 'none'] });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 解组', !r.isError && !d.comps.some((c) => c.type === 'group') && !d.comps.find((c) => c.name === 'D1').parent, r.text.slice(0, 120));

    /* ---------- 批量改名 + 同时挂到新名字下 ---------- */
    sr = await call('dc_add_components', { comps: [
      { type: 'group', name: '旧分组X', props: { x: 0, y: 0, width: 100, height: 100 } },
      { type: 'texture', name: '待挂按钮X', props: { x: 130, y: 130, width: 20, height: 20, texture: '1,2,3,255' } }
    ] });
    const gX = sr.data && sr.data.created && sr.data.created.find((c) => c.name === '旧分组X');
    const cX = sr.data && sr.data.created && sr.data.created.find((c) => c.name === '待挂按钮X');
    sr = await call('dc_update_components', { updates: [
      { id: gX.id, rename: '新分组X' },
      { id: cX.id, parent: '新分组X' }
    ] });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 同批改名并挂到新名字下', !sr.isError && d.comps.find((c) => c.name === '待挂按钮X').parent === gX.id && d.comps.find((c) => c.id === gX.id).name === '新分组X', sr.text.slice(0, 140));
    sr = await call('dc_update_components', { updates: [{ id: gX.id, parent: '待挂按钮X' }] });
    ok('MCP · 批量改父级形成环被拒绝', sr.isError && sr.text.indexOf('循环') >= 0, sr.text.slice(0, 140));

    /* ---------- 搜索 / 替换 ---------- */
    r = await call('dc_search_project', { query: '主背景' });
    ok('MCP · 全项目搜索', !r.isError && r.data.total >= 1 && r.data.hits.some((h) => h.compName === '标题'), r.text.slice(0, 120));
    r = await call('dc_replace_text', { query: 'D3', replacement: 'E3', confirm: true });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 全项目替换（组件改名）', !r.isError && r.data.replaced >= 1 && d.comps.some((c) => c.name === 'E3') && !d.comps.some((c) => c.name === 'D3'), r.text.slice(0, 120));
    r = await call('dc_replace_text', { query: '无', replacement: 'x' });
    ok('MCP · 替换必须 confirm: true', r.isError && (r.text.indexOf('confirm: true') >= 0 || r.text.indexOf('参数校验失败') >= 0), r.text.slice(0, 120));
    sr = await call('dc_add_components', { comps: [
      { type: 'label', name: '重名Q1', props: { x: 0, y: 0, width: 20, height: 10, texts: ['a'] } },
      { type: 'label', name: '重名q1', props: { x: 0, y: 0, width: 20, height: 10, texts: ['b'] } }
    ] });
    const beforeDupNames = DC.projects.docById(mainDocId).comps.map((c) => c.name);
    ok('MCP · 重名替换前置（大小写不同名可共存）', !sr.isError && beforeDupNames.includes('重名Q1') && beforeDupNames.includes('重名q1'));
    sr = await call('dc_replace_text', { query: '重名q', replacement: 'X', scope: 'names', confirm: true });
    const afterDupNames = DC.projects.docById(mainDocId).comps.map((c) => c.name);
    const dupCount = afterDupNames.length - new Set(afterDupNames).size;
    ok('MCP · 大小写不敏感替换不会制造重名组件', !sr.isError && dupCount === 0 && afterDupNames.includes('X1') && afterDupNames.includes('X1_2'),
      JSON.stringify({ dupCount, names: afterDupNames.filter((n) => /^X1/.test(n)) }));

    /* ---------- 知识 / 表达式 / 变量 ---------- */
    r = await call('dc_get_guide', {});
    ok('MCP · 指南包含视觉自查与真机边界', !r.isError && r.text.indexOf('视觉自查') >= 0 && r.text.indexOf('真机') >= 0);
    r = await call('dc_search_methods', { query: '取屏幕宽度' });
    ok('MCP · 搜索官方方法', !r.isError && r.data.items.some((x) => x.name === '取屏幕宽度'), r.text.slice(0, 100));
    r = await call('dc_eval_expression', { expr: '(w - 40) / 2' });
    ok('MCP · 表达式求值', !r.isError && r.data.ok && r.data.value === 80, r.text.slice(0, 100));

    await call('dc_update_components', { updates: [
      { id: '标题', props: { texts: ['金币：{金币} 任务：$任务名'] } },
      { id: '主背景', actions: { click: "方法.设置变量值('金币', 方法.取变量('金币') + 1);" } }
    ] });
    r = await call('dc_list_variables', {});
    const vGold = r.data && r.data.vars.find((v) => v.name === '金币');
    const vTask = r.data && r.data.vars.find((v) => v.name === '任务名');
    ok('MCP · 变量扫描与预警', !r.isError && !!vGold && vGold.written && vGold.read && !!vTask && vTask.readNoSource === true, r.text.slice(0, 160));
    r = await call('dc_rename_variable', { old_name: '金币', new_name: '铜币' });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 变量跨界面重命名', !r.isError && r.data.replaced >= 2 && d.comps.find((c) => c.name === '标题').p.texts[0].indexOf('{铜币}') >= 0, r.text.slice(0, 120));

    /* ---------- 动画 ---------- */
    r = await call('dc_list_animation_presets', {});
    ok('MCP · 动画预设与缓动库', !r.isError && r.data.presets.some((p) => p.k === 'fadeIn') && r.data.eases.length >= 10);
    r = await call('dc_set_animation', { comp_ids: ['主背景', '标题'], preset: 'fadeIn' });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 套用动画预设', !r.isError && !!d.comps.find((c) => c.name === '主背景').anim && d.comps.find((c) => c.name === '标题').anim.duration >= 50, r.text.slice(0, 120));
    r = await call('dc_set_animation', { comp_ids: ['标题'], clear: true });
    ok('MCP · 清除动画', !r.isError && !DC.projects.docById(mainDocId).comps.find((c) => c.name === '标题').anim);
    r = await call('dc_set_animation', { comp_ids: ['标题'], anim: { duration: 300, tracks: { nope: [{ t: 0, v: 0 }] } } });
    ok('MCP · 拒绝未知动画属性', r.isError && r.text.indexOf('不支持的动画属性') >= 0);
    r = await call('dc_set_animation', { comp_ids: ['主背景'], anim: { duration: 400, loop: false, tracks: { alpha: [{ t: 0, v: 0, ease: 'bezier', bz: [0.2, 0.8, 0.2, 1] }, { t: 400, v: 1 }] } } });
    ok('MCP · 自定义关键帧与贝塞尔', !r.isError && DC.projects.docById(mainDocId).comps.find((c) => c.name === '主背景').anim.tracks.alpha.length === 2, r.text.slice(0, 120));

    /* ---------- 素材 ---------- */
    const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    r = await call('dc_add_asset', { path: 'mcp测试/红点.png', base64: png1x1 });
    ok('MCP · 上传素材（base64）', !r.isError && r.data.w === 1 && r.data.h === 1 && r.data.path === 'mcp测试/红点.png', r.text.slice(0, 140));
    r = await call('dc_list_assets', { query: '红点' });
    ok('MCP · 素材列表', !r.isError && r.data.items.some((a) => a.path === 'mcp测试/红点.png'));
    r = await call('dc_add_asset', { path: '../escape.png', base64: png1x1 });
    ok('MCP · 拒绝非法素材路径', r.isError, r.text.slice(0, 100));
    r = await call('dc_add_asset', { path: 'mcp测试/假图.png', data_url: 'data:text/html;base64,eA==' });
    ok('MCP · 拒绝非法 MIME 的 data_url', r.isError && r.text.indexOf('MIME') >= 0, r.text.slice(0, 120));
    await call('dc_update_components', { updates: [{ id: '主背景', props: { texture: 'mcp测试/不存在的图.png' } }] });
    r = await call('dc_find_missing_assets', {});
    ok('MCP · 查找缺失素材', !r.isError && r.data.missing.some((m) => m.path === 'mcp测试/不存在的图.png'), r.text.slice(0, 140));
    await call('dc_update_components', { updates: [{ id: '主背景', props: { texture: '255,0,0,255' } }] });
    r = await call('dc_remove_asset', { path: 'mcp测试/红点.png', confirm: false });
    ok('MCP · 删除素材需 confirm', r.isError);
    r = await call('dc_remove_asset', { path: 'mcp测试/红点.png', confirm: true });
  ok('MCP · 删除素材移入回收站', !r.isError && !DC.assets.list().some((a) => a.path === 'mcp测试/红点.png')
    && DC.assets.listTrash().some((a) => a.path === 'mcp测试/红点.png'));

    /* ---------- 模板 / 收藏 ---------- */
    r = await call('dc_list_library', {});
    ok('MCP · 模板与收藏库清单', !r.isError && r.data.builtin_templates.some((x) => x.kind === 'backpack') && r.data.samples.length >= 1, r.text.slice(0, 120));
    r = await call('dc_use_template', { template_type: 'builtin', kind: 'blank', name: '模板界面', target: 'new' });
    ok('MCP · 用内置模板新建界面', !r.isError && !!r.data.doc_id, r.text.slice(0, 120));
    const tplDocId = r.data.doc_id;
    r = await call('dc_use_template', { template_type: 'builtin', kind: 'hud', target: 'current', doc_id: tplDocId });
    ok('MCP · 套用内置模板到当前界面', !r.isError && DC.projects.docById(tplDocId).match === 'hud', r.text.slice(0, 120));

    d = DC.projects.docById(mainDocId);
    const favSrc = JSON.parse(JSON.stringify(d.comps.find((c) => c.name === '按钮')));
    sr = await call('dc_save_favorite', { ids: ['按钮'], name: 'MCP保存收藏', doc_id: mainDocId });
    const savedFavId = sr.data && sr.data.id;
    ok('MCP · 保存组件收藏', !sr.isError && !!savedFavId && sr.data.comps >= 1, sr.text.slice(0, 120));
    sr = await call('dc_list_library', {});
    ok('MCP · 收藏库包含刚保存的收藏', !sr.isError && sr.data.favorites.some((f) => f.id === savedFavId && f.name === 'MCP保存收藏'));
    sr = await call('dc_save_ui_template', { doc_id: mainDocId, name: 'MCP保存模板' });
    const savedTplId = sr.data && sr.data.id;
    ok('MCP · 保存我的界面模板', !sr.isError && !!savedTplId && sr.data.comps >= 1, sr.text.slice(0, 120));
    sr = await call('dc_list_library', {});
    ok('MCP · 模板库包含刚保存的界面模板', !sr.isError && sr.data.ui_templates.some((t) => t.id === savedTplId && t.name === 'MCP保存模板'));

    const fav = await DC.projects.saveFavorite('MCP收藏', [favSrc]);
    const beforeCount = DC.projects.docById(mainDocId).comps.length;
    r = await call('dc_insert_favorite', { favorite_id: fav.id, doc_id: mainDocId });
    d = DC.projects.docById(mainDocId);
    ok('MCP · 插入组件收藏', !r.isError && r.data.inserted === 1 && d.comps.length === beforeCount + 1, r.text.slice(0, 120));

    /* ---------- 槽位 ---------- */
    r = await call('dc_set_slot_rule', { identifier: '额外槽位1', rule: { attribute: true, skin: false, limit: ['lore:点击使用'] } });
    ok('MCP · 设置界面槽位规则', !r.isError && DC.projects.docById(mainDocId).slotConfig['额外槽位1'].limit[0] === 'lore:点击使用', r.text.slice(0, 120));
    r = await call('dc_get_slot_config', {});
    ok('MCP · 读取槽位配置', !r.isError && r.data.slotConfig['额外槽位1'] && typeof r.data.usage === 'object');
    r = await call('dc_set_slot_rule', { identifier: '额外槽位1', rule: { bogus: 1 } });
    ok('MCP · 拒绝未知槽位规则字段', r.isError && (r.text.indexOf('不支持的槽位规则字段') >= 0 || r.text.indexOf('参数校验失败') >= 0), r.text.slice(0, 120));
    r = await call('dc_set_slot_rule', { identifier: '额外槽位1', remove: true });
    ok('MCP · 删除槽位规则', !r.isError && !DC.projects.docById(mainDocId).slotConfig['额外槽位1']);

    /* ---------- 体检审计 ---------- */
    r = await call('dc_lint_doc', { doc_id: mainDocId });
    ok('MCP · 单界面体检', !r.isError && typeof r.data.errorCount === 'number' && Array.isArray(r.data.warns), r.text.slice(0, 140));
    r = await call('dc_audit_project', {});
    ok('MCP · 全项目体检', !r.isError && r.data.project && r.data.lint && r.data.jumps && r.data.papi && r.data.vars && r.data.slots
      && r.data.project.docs >= 2, r.text.slice(0, 160));

    /* ---------- 视觉元数据（无桌面抓帧通道） ---------- */
    const boxes = DC.mcpVisual.boxesOf(DC.projects.docById(mainDocId));
    ok('MCP · 视觉几何元数据', boxes && boxes.canvas.w === 200 && boxes.items.length >= 5 && Array.isArray(boxes.overlaps), JSON.stringify(boxes.outOfCanvas));
    r = await call('dc_capture_screenshot', {});
    ok('MCP · 浏览器环境截图给出明确错误', r.isError && r.text.indexOf('截图仅在桌面程序') >= 0, r.text.slice(0, 120));
    let rr = await core.resources.readResource('dragoncore://doc/' + mainDocId + '/yaml');
    ok('MCP · 资源模板按界面读取 YAML', !!rr && rr.contents && rr.contents[0].text.indexOf('match') >= 0);
    let vErr = '';
    try { await core.resources.readResource('dragoncore://visual/doc/' + mainDocId); }
    catch (e) { vErr = (e && e.message) || String(e); }
    ok('MCP · 资源模板按界面抓帧已识别（无桌面通道报明确错误）', vErr.indexOf('截图仅在桌面程序') >= 0, vErr.slice(0, 120));

    /* ---------- YAML 导入 / 复制 / 删除 ---------- */
    const ymlText = 'match: "hud"\n导入测试_label:\n  texts: "来自YAML"\n  x: 5\n  y: 6\n  width: 40\n  height: 10\n';
    r = await call('dc_import_yaml', { yaml: ymlText, name: 'YAML导入', canvas: { w: 200, h: 120 } });
    ok('MCP · 从 YAML 新建界面', !r.isError && r.data.comps >= 1 && r.data.canvas.w === 200, r.text.slice(0, 140));
    extraDocId = r.data && r.data.doc_id;
    r = await call('dc_duplicate_doc', { doc_id: extraDocId, name: 'YAML导入_副本' });
    ok('MCP · 复制界面', !r.isError && r.data.name === 'YAML导入_副本' && r.data.comps >= 1, r.text.slice(0, 120));
    const dupDocId = r.data.doc_id;
    r = await call('dc_delete_doc', { doc_id: dupDocId, confirm: false });
    ok('MCP · 删除界面需 confirm', r.isError);
    r = await call('dc_delete_doc', { doc_id: dupDocId, confirm: true });
    ok('MCP · 删除界面', !r.isError && !DC.projects.docById(dupDocId), r.text.slice(0, 120));
    r = await call('dc_delete_doc', { doc_id: extraDocId, confirm: true });
    ok('MCP · 删除第二个界面', !r.isError && !DC.projects.docById(extraDocId));

    /* ---------- 快照 ---------- */
    r = await call('dc_create_snapshot', { label: 'MCP测试快照' });
    ok('MCP · 创建快照', !r.isError && r.data.id, r.text.slice(0, 100));
    const snapId = r.data.id;
    r = await call('dc_list_snapshots', {});
    ok('MCP · 快照列表', !r.isError && r.data.items.some((s) => s.id === snapId));
    await call('dc_add_components', { comps: [{ type: 'label', name: '快照后新增', props: { x: 0, y: 0, width: 20, height: 10, texts: ['x'] } }] });
    ok('快照前状态', !!DC.projects.docById(mainDocId).comps.find((c) => c.name === '快照后新增'));
    r = await call('dc_restore_snapshot', { snapshot_id: snapId, confirm: false });
    ok('MCP · 恢复快照需 confirm', r.isError);
    r = await call('dc_restore_snapshot', { snapshot_id: snapId, confirm: true });
    ok('MCP · 恢复快照回到快照状态', !r.isError && !DC.projects.docById(mainDocId).comps.some((c) => c.name === '快照后新增'), r.text.slice(0, 140));
    const snapsAfter = await DC.projects.listSnapshots(projectId);
    ok('MCP · 恢复前自动备份快照', snapsAfter.some((s) => s.name === '恢复前自动备份'), snapsAfter.map((s) => s.name).join(','));

    /* ---------- 撤销 / 重做 / 只撤 AI ---------- */
    await call('dc_add_components', { comps: [{ type: 'label', name: '撤销目标', props: { x: 0, y: 0, width: 20, height: 10, texts: ['x'] } }] });
    r = await call('dc_undo', {});
    ok('MCP · 撤销 AI 步骤', !r.isError && !DC.projects.docById(mainDocId).comps.some((c) => c.name === '撤销目标'), r.text.slice(0, 100));
    r = await call('dc_redo', {});
    ok('MCP · 重做', !r.isError && DC.projects.docById(mainDocId).comps.some((c) => c.name === '撤销目标'));
    sr = await call('dc_list_history', { limit: 10 });
    ok('MCP · 查看撤销历史', !sr.isError && sr.data.total >= 2 && sr.data.items.some((h) => h.current) && typeof sr.data.current_index === 'number', sr.text.slice(0, 120));
    const hi = sr.data.current_index;
    const backH = await call('dc_goto_history', { index: hi - 1 });
    const fwdH = await call('dc_goto_history', { index: hi });
    ok('MCP · 跳转历史步骤并可回到最新', !backH.isError && backH.data.changed === true && !fwdH.isError && fwdH.data.changed === true && fwdH.data.to === hi
      && DC.projects.docById(mainDocId).comps.some((c) => c.name === '撤销目标'), sr.text.slice(0, 120));
    // 用户手工一步 → 默认只撤 AI 应拒绝
    store.transaction(() => {
      const d2 = store.doc();
      const c = store.createComp('label', { x: 0, y: 0, width: 10, height: 10, texts: ['用户改组'] });
      c.name = '用户手工组件';
      d2.comps.push(c);
    }, '用户手工编辑');
    r = await call('dc_undo', {});
    ok('MCP · 默认拒绝撤销用户步骤', r.isError && r.text.indexOf('不是 AI 的修改') >= 0, r.text.slice(0, 120));
    r = await call('dc_undo', { only_ai: false });
    ok('MCP · only_ai=false 可撤销用户步骤', !r.isError && !DC.projects.docById(mainDocId).comps.some((c) => c.name === '用户手工组件'));

    /* ---------- 权限与只读 ---------- */
    core.configure({ readOnly: true });
    r = await call('dc_update_doc', { patch: { hideHud: [] } });
    ok('MCP · 只读模式拒绝写入', r.isError && r.text.indexOf('只读模式') >= 0, r.text.slice(0, 100));
    r = await call('dc_get_context', {});
    ok('MCP · 只读模式允许读取', !r.isError);
    core.configure({ readOnly: false, perms: { runtime: false } });
    r = await call('dc_runtime_status', {});
    ok('MCP · 关闭能力域后拒绝工具', r.isError && r.text.indexOf('能力域') >= 0, r.text.slice(0, 120));
    core.configure({ perms: { runtime: true, control: true } });
    r = await call('dc_runtime_status', {});
    ok('MCP · 浏览器环境运行时给出明确错误', r.isError && r.text.indexOf('桌面程序') >= 0, r.text.slice(0, 120));
    core.configure({ confirmDangerous: true });
    const dr = await Promise.race([
      call('dc_runtime_deploy', { dry_run: true }),
      new Promise((res) => setTimeout(() => res({ timeout: true }), 1500))
    ]);
    ok('MCP · 部署 dry_run 不需要确认且返回文件清单', !dr.timeout && !dr.isError && dr.data && dr.data.dry_run === true
      && dr.data.gui.some((f) => f.name.indexOf('测试主界面') === 0),
      dr.timeout ? '超时（可能弹出了确认）' : (dr.text || '').slice(0, 120));
    if (dr.timeout) { try { DC.modal.close(); } catch (e) { /* ignore */ } }
    core.configure({ confirmDangerous: false });
    sr = await call('dc_export_project', { path: 'C:\\\\temp\\\\mcp-test.dcproj' });
    ok('MCP · 浏览器环境导出项目包给出明确错误', sr.isError && sr.text.indexOf('仅在桌面程序') >= 0, sr.text.slice(0, 120));
    r = await call('dc_no_such_tool', {});
    ok('MCP · 未知工具报错', r.isError && r.text.indexOf('未知工具') >= 0);

    /* ---------- 向其他项目 / 打开项目 ---------- */
    const allProjects = await DC.projects.list();
    const other = allProjects.find((p) => p.id !== projectId);
    if (other) {
      r = await call('dc_open_project', { project_id: other.id });
      ok('MCP · 打开其他项目', !r.isError && DC.projects.active().id === other.id, r.text.slice(0, 120));
      r = await call('dc_open_project', { project_id: '不存在' });
      ok('MCP · 打开不存在项目报错', r.isError && r.text.indexOf('找不到项目') >= 0);
    }
    /* ---------- v1.2.0 新工具回归 ---------- */
    await call('dc_open_project', { project_id: projectId });
    const png64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    r = await call('dc_add_assets', { items: [
      { path: 'mcp测试/批A.png', base64: png64, mime: 'image/png' },
      { path: 'mcp测试/批B.png', base64: png64, mime: 'image/png' }
    ], dedupe: false });
    ok('MCP v1.2.0 · dc_add_assets 批量添加', !r.isError && r.data && r.data.added === 2 && r.data.failed === 0, r.text.slice(0, 140));
    r = await call('dc_add_assets', { items: [{ path: 'mcp测试/批C.png', base64: png64, mime: 'image/png' }], dedupe: true });
    ok('MCP v1.2.0 · dc_add_assets 哈希去重', !r.isError && r.data && r.data.duplicate === 1 && r.data.items[0].duplicate_of === 'mcp测试/批A.png', r.text.slice(0, 160));
    r = await call('dc_update_assets', { updates: [{ path: 'mcp测试/批A.png', new_path: 'mcp测试/批A2.png', add_tags: ['回归'] }] });
    ok('MCP v1.2.0 · dc_update_assets 改名/标签', !r.isError && r.data && r.data.updated === 1 && !!DC.assets.get('mcp测试/批A2.png') && (DC.assets.get('mcp测试/批A2.png').tags || []).indexOf('回归') >= 0, r.text.slice(0, 160));
    r = await call('dc_asset_usage', { path: 'mcp测试/批A2.png' });
    ok('MCP v1.2.0 · dc_asset_usage 查询', !r.isError && r.data && r.data.exists === true && r.data.usage && typeof r.data.usage.count === 'number', r.text.slice(0, 140));
    r = await call('dc_asset_doctor', {});
    ok('MCP v1.2.0 · dc_asset_doctor 体检', !r.isError && r.data && r.data.duplicate_groups >= 1 && typeof r.data.total === 'number', r.text.slice(0, 140));
    r = await call('dc_remove_assets', { paths: ['mcp测试/批A2.png'], confirm: true });
    ok('MCP v1.2.0 · dc_remove_assets 移入回收站', !r.isError && r.data && r.data.removed === 1 && DC.assets.listTrash().some((a) => a.path === 'mcp测试/批A2.png'), r.text.slice(0, 160));
    r = await call('dc_update_assets', { updates: [{ path: 'mcp测试/批A2.png', restore: true }] });
    ok('MCP v1.2.0 · dc_update_assets 回收站恢复', !r.isError && r.data && r.data.updated === 1 && DC.assets.list().some((a) => a.path === 'mcp测试/批A2.png'), r.text.slice(0, 160));
    // folder import（mock electronAPI.readAssetFolder）
    const hadElectron = !!window.electronAPI;
    const prevReadAssetFolder = window.electronAPI && window.electronAPI.readAssetFolder;
    if (!window.electronAPI) window.electronAPI = {};
    window.electronAPI.readAssetFolder = async () => ({ ok: true, dir: 'mock', files: [{ path: 'folder.png', base64: png64, size: 70, mime: 'image/png', w: 1, h: 1 }], total: 70, skipped: [] });
    r = await call('dc_import_assets', { source_dir: 'C:/mock', destination: 'mcp测试/导入', dry_run: true });
    ok('MCP v1.2.0 · dc_import_assets dry_run', !r.isError && r.data && r.data.count === 1 && r.data.dry_run === true, r.text.slice(0, 140));
    r = await call('dc_import_assets', { source_dir: 'C:/mock', destination: 'mcp测试/导入', dedupe: false });
    ok('MCP v1.2.0 · dc_import_assets 实际导入', !r.isError && r.data && r.data.added === 1 && !!DC.assets.get('mcp测试/导入/folder.png'), r.text.slice(0, 160));
    if (prevReadAssetFolder) window.electronAPI.readAssetFolder = prevReadAssetFolder; else delete window.electronAPI.readAssetFolder;
    if (!hadElectron) delete window.electronAPI;
    // preview state
    const prevPvMap = DC.prefs.get('previewVarsByDoc');
    r = await call('dc_preview_state', { variables: { __mcp_preview: 7 }, save: false });
    ok('MCP v1.2.0 · dc_preview_state 注入预览变量', !r.isError && r.data && r.data.active === true && r.data.variables.__mcp_preview === 7, r.text.slice(0, 140));
    r = await call('dc_preview_state', { clear: true, save: false });
    ok('MCP v1.2.0 · dc_preview_state 清除', !r.isError && r.data && r.data.active === false, r.text.slice(0, 100));
    // simulate interaction
    await call('dc_add_components', { comps: [{ name: 'MCP交互测试', type: 'texture', props: { x: 2, y: 2, width: 8, height: 8, texture: '255,0,0,255' }, actions: { click: "方法.消息('你好');" } }], screenshot: false });
    r = await call('dc_simulate_interaction', { comp: 'MCP交互测试', event: 'click' });
    ok('MCP v1.2.0 · dc_simulate_interaction', !r.isError && r.data && r.data.simulated === true && r.data.messages[0] === '你好', r.text.slice(0, 140));
    await call('dc_add_components', { comps: [{ name: 'MCP条件测试', type: 'texture', props: { x: 4, y: 4, width: 8, height: 8, texture: '0,255,0,255' }, actions: { click: "if(方法.取变量('mcp_flag') == 1){ 方法.消息('已开启'); } else { 方法.消息('未开启'); }" } }], screenshot: false });
    await call('dc_preview_state', { variables: { mcp_flag: 1 }, save: false });
    r = await call('dc_simulate_interaction', { comp: 'MCP条件测试', event: 'click' });
    ok('MCP v1.2.0 · dc_simulate_interaction 条件分支只执行命中的一支', !r.isError && r.data && r.data.branch === 'if 分支' && r.data.messages.length === 1 && r.data.messages[0] === '已开启', r.text.slice(0, 180));
    await call('dc_preview_state', { clear: true, save: false });
    r = await call('dc_audit_bindings', {});
    ok('MCP v1.2.0 · dc_audit_bindings', !r.isError && r.data && Array.isArray(r.data.hardcoded_candidates), r.text.slice(0, 140));
    // delete temp project
    r = await call('dc_create_project', { name: 'MCP删除测试项目', empty: true, screenshot: false });
    const delId = r.data && r.data.id;
    await call('dc_open_project', { project_id: projectId });
    if (delId) r = await call('dc_delete_project', { project_id: delId, confirm: true, screenshot: false });
    ok('MCP v1.2.0 · dc_delete_project', !!delId && !r.isError && !(await DC.projects.list()).some((x) => x.id === delId), r.text.slice(0, 140));
  } finally {
    /* 清理：恢复原项目并删除测试项目 */
    try {
      if (prevActiveId) {
        try { await DC.projects.open(prevActiveId); } catch (e) { /* ignore */ }
      }
      if (projectId) {
        try { await DC.projects.remove(projectId); } catch (e) { /* ignore */ }
      }
      if (prevActiveId && DC.projects.activeId && DC.projects.activeId() !== prevActiveId) {
        try { await DC.projects.open(prevActiveId); } catch (e) { /* ignore */ }
      }
      DC.launcher.showEditor();
      DC.app.refreshAll();
    } catch (e) { /* ignore */ }
    core.configure({
      readOnly: origCfg.readOnly,
      confirmDangerous: origCfg.confirmDangerous,
      autoScreenshot: origCfg.autoScreenshot,
      followAI: origCfg.followAI,
      perms: origCfg.perms
    });
    await wait(20);
  }
});
