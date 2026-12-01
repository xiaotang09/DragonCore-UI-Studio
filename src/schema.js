/* ===========================================================
   schema.js — 组件类型定义（对应 DragonCore Gui yml 规范）
   =========================================================== */
(function () {
  const DC = (window.DC = window.DC || {});

  // 字段: k=yml键名, label=显示名, t=控件类型, opts
  // t: text | num | numexpr | bool | select | color | asset | textarea | tags
  const RULES = {
    frame: { label: '每帧', hint: '官方【*】：每次绘制时重新计算，适合跟随血量、坐标或变量实时变化。' },
    init: { label: '初始化', hint: '官方【/】：仅在界面初始化时计算一次，之后不会随公式自动刷新。' },
    visual: { label: '仅显示', hint: '官方【*】：每帧计算，但只改变显示效果，不参与点击判定；点击仍按原始布局范围。' },
    hud: { label: '仅 HUD', hint: '官方规则：这个触发器仅对 match: hud 的界面有效。' },
    textbox: { label: '仅文本框', hint: '官方规则：textChange 仅对 textbox 组件有效；修改 textbox.text 也可能再次触发，避免在触发器里递归改写自身文本。' },
    range: { label: '1–5', hint: '官方范围：priority 必须是 1～5 的整数，5 最高。' },
    max50: { label: '≤50', hint: '官方规则：currentItemSize 默认 16，不要超过 50。' },
    filename: { label: '不带 .yml', hint: '官方规则：引用界面时只填文件名，不要加 .yml 或 .yaml 扩展名。' }
  };

  const TYPES = {
    texture: {
      name: '图片', desc: '显示一张贴图。做背景、按钮、边框都靠它，也可以叠一行居中的文字', icon: '▣', tag: 'texture', yml: 'texture',
      def: { width: 60, height: 60 },
      fields: [
        { k: 'texture', label: '贴图', t: 'asset', rule: RULES.frame },
        { k: 'textureHovered', label: '悬浮贴图', t: 'asset', hint: '鼠标移上去时切换成这张', rule: RULES.frame },
        { k: 'text', label: '叠加文字', t: 'text', rule: RULES.frame },
        { k: 'color', label: '文字色', t: 'color', rule: RULES.frame },
        { k: 'textureWidth', label: '原图宽', t: 'num', hint: '配合宽度做九宫/截取', adv: true, rule: RULES.frame },
        { k: 'textureHeight', label: '原图高', t: 'num', adv: true, rule: RULES.frame },
        { k: 'slice9', label: '九宫格', t: 'text', hint: '如 8 或 8,4,8,4（上右下左），仅编辑器预览用，不会写进 yml', adv: true, editor: true },
        { k: 'u', label: 'U', t: 'numexpr', hint: 'UV 偏移', adv: true, rule: RULES.frame },
        { k: 'v', label: 'V', t: 'numexpr', adv: true, rule: RULES.frame },
        { k: 'font', label: '字体', t: 'text', hint: 'xxx.ttf', adv: true, rule: RULES.frame }
      ]
    },
    label: {
      name: '文本', desc: '显示一段文字。支持 § 颜色码（§c红 §6金 §l加粗）和多行', icon: 'T', tag: 'label', yml: 'label',
      def: { width: 80, height: 12 },
      fields: [
        { k: 'texts', label: '文本', t: 'tags', rule: RULES.frame },
        { k: 'color', label: '文字色', t: 'color', def: '255,255,255,255', rule: RULES.frame },
        { k: 'center', label: '居中', t: 'bool', def: false, hint: '以 X 为文字中心绘制（不是以宽度盒居中）', rule: RULES.frame },
        { k: 'shadow', label: '阴影', t: 'bool', def: true, hint: 'MC 风格的 1px 阴影', rule: RULES.frame },
        { k: 'length', label: '换行宽度', t: 'num', hint: '超过这个像素宽度自动换行', adv: true, rule: RULES.frame },
        { k: 'font', label: '字体', t: 'text', hint: 'xxx.ttf', adv: true, rule: RULES.frame }
      ]
    },
    slot: {
      name: '槽位', desc: '物品槽位。container_0~45 对应原版背包槽，其它名字要在 SlotConfig 里登记', icon: '▦', tag: 'slot', yml: 'slot',
      def: { width: 16, height: 16 },
      fields: [
        { k: 'identifier', label: '槽位名', t: 'text', hint: 'container_0 ~ container_45', rule: RULES.frame },
        { k: 'drawBackground', label: '悬浮底框', t: 'bool', def: true, rule: RULES.frame }
      ]
    },
    textbox: {
      name: '文本框', desc: '可输入的文本框。常用于搜索框、输入金额、改名字', icon: '▭', tag: 'textbox', yml: 'textbox',
      def: { width: 60, height: 12 },
      fields: [
        { k: 'text', label: '默认文本', t: 'text', rule: RULES.init },
        { k: 'length', label: '最大字数', t: 'num', def: 32, rule: RULES.frame },
        { k: 'drawBackground', label: '绘制背景', t: 'bool', def: true, rule: RULES.frame },
        { k: 'focused', label: '默认聚焦', t: 'bool', def: false, rule: RULES.init }
      ]
    },
    entity: {
      name: '实体', desc: '显示生物模型。y 是脚底位置，模型向上生长；scale 控制模型大小，编辑器按同样方式预览。背包里放玩家预览、HUD 里放瞄准的生物', icon: '☻', tag: 'entity', yml: 'entity',
      def: { width: 60, height: 110 },
      fields: [
        {
          k: 'entity', label: '实体源', t: 'combo', hint: 'owner=自己 aim=鼠标指着 firstaim=打开时指着；也可填实体 UUID 或已注册的自定义模型名', rule: RULES.frame, opts: [
            { v: 'owner', n: 'owner — 玩家自己' },
            { v: 'aim', n: 'aim — 鼠标指着的生物（5 格内）' },
            { v: 'firstaim', n: 'firstaim — 打开界面时指着的生物' }
          ]
        },
        { k: 'head', label: '强制头颅', t: 'bool', def: false, hint: 'HUD 里玩家实体默认不显示头，true 强制显示', rule: RULES.frame },
        { k: 'followMouse', label: '跟随鼠标', t: 'bool', def: false, hint: '实体视角跟随鼠标转动', rule: RULES.frame }
      ]
    },
    hit: {
      name: '热区', desc: '透明的点击热区。给背景图整块区域加点击、拖拽用', icon: '⬚', tag: 'hit', yml: 'hit',
      def: { width: 40, height: 20 },
      fields: []
    },
    foreach: {
      name: '重复器', desc: '按次数循环生成内部组件，用 {index} 占位，适合做分页条目', icon: '⟳', tag: 'foreach', yml: 'foreach',
      def: { width: 120, height: 120 },
      container: true,
      fields: [
        { k: 'data', label: '次数/数据', t: 'text', hint: '36 或 方法.分割(\'a,b\')' },
        { k: 'indexKey', label: '索引用法', t: 'text', hint: '内部文字里写 {index} / {data} 会自动替换', adv: true, editor: true }
      ]
    },
    import: {
      name: '导入界面', desc: '把另一个界面文件里的组件插到当前位置（不含 Functions）', icon: '⇥', tag: 'import', yml: 'import',
      def: { width: 120, height: 60 },
      fields: [{ k: 'src', label: '界面名', t: 'text', hint: '不含 .yml，留空则内嵌子组件', rule: RULES.filename }]
    },
    embed: {
      name: '嵌入界面', desc: '嵌入另一个界面，是真实组件，可以被单独点击', icon: '⧉', tag: 'embed', yml: 'embed',
      def: { width: 120, height: 60 },
      fields: [{ k: 'src', label: '界面名', t: 'text', hint: '不含 .yml', rule: RULES.filename }]
    },
    group: {
      name: '分组', desc: '只用于编辑器整理，导出时会平铺，不影响游戏里任何东西', icon: '⊞', tag: 'group', yml: null,
      def: { width: 100, height: 100 },
      fields: [],
      container: true,
      editorOnly: true
    }
  };

  // 通用字段（分组展示）
  const COMMON = [
    {
      id: 'transform', title: '位置与尺寸', open: true,
      fields: [
        { k: 'x', label: 'X', t: 'numexpr', rule: RULES.frame },
        { k: 'y', label: 'Y', t: 'numexpr', rule: RULES.frame },
        { k: 'width', label: '宽', t: 'numexpr', rule: RULES.frame },
        { k: 'height', label: '高', t: 'numexpr', rule: RULES.frame },
        { k: 'scale', label: '缩放', t: 'numexpr', def: 1, hint: 'wiki 只写「缩放大小」；编辑器按官方教程布局用中心缩放预览（fscale 才是显式中心缩放）', rule: RULES.frame },
        { k: 'alpha', label: '不透明度', t: 'numexpr', def: 1, rule: RULES.frame }
      ]
    },
    {
      id: 'adv', title: '高级 / 裁剪', open: false,
      fields: [
        { k: 'visible', label: '可见', t: 'bool', def: true, rule: RULES.frame },
        { k: 'enable', label: '可交互', t: 'bool', def: true, rule: RULES.frame },
        { k: 'limitX', label: '裁剪X', t: 'numexpr', rule: RULES.frame },
        { k: 'limitY', label: '裁剪Y', t: 'numexpr', rule: RULES.frame },
        { k: 'limitWidth', label: '裁剪宽', t: 'numexpr', rule: RULES.frame },
        { k: 'limitHeight', label: '裁剪高', t: 'numexpr', rule: RULES.frame },
        { k: 'minDistanceX', label: '拖动minX', t: 'numexpr', rule: RULES.frame },
        { k: 'maxDistanceX', label: '拖动maxX', t: 'numexpr', rule: RULES.frame },
        { k: 'minDistanceY', label: '拖动minY', t: 'numexpr', rule: RULES.frame },
        { k: 'maxDistanceY', label: '拖动maxY', t: 'numexpr', rule: RULES.frame },
        { k: 'distanceX', label: '当前X位移', t: 'numexpr', hint: '运行时的已拖动值；初始化时可写数值', rule: RULES.init },
        { k: 'distanceY', label: '当前Y位移', t: 'numexpr', hint: '运行时的已拖动值；初始化时可写数值', rule: RULES.init },
        { k: 'extends', label: '继承节点', t: 'text', hint: 'extends：从本界面哪个节点复制属性（新版字段）' },
        { k: 'fscale', label: '动画缩放', t: 'numexpr', hint: '仅显示效果，不影响点击判定', rule: RULES.visual },
        { k: 'frotatex', label: '旋转X', t: 'numexpr', hint: '中心旋转（横轴），仅显示效果', rule: RULES.visual },
        { k: 'frotatey', label: '旋转Y', t: 'numexpr', hint: '中心旋转（纵轴），仅显示效果', rule: RULES.visual },
        { k: 'frotatez', label: '旋转Z', t: 'numexpr', hint: '中心旋转（平面），仅显示效果', rule: RULES.visual },
        { k: 'fx', label: '动画X偏移', t: 'numexpr', hint: '仅显示效果，不影响点击判定', rule: RULES.visual },
        { k: 'fy', label: '动画Y偏移', t: 'numexpr', hint: '仅显示效果，不影响点击判定', rule: RULES.visual }
      ]
    }
  ];

  // 渲染顺序即 z 序（后面的盖前面的）
  const ORDER = ['texture', 'label', 'slot', 'textbox', 'entity', 'hit', 'group', 'foreach', 'import', 'embed'];

  // 界面级属性
  const DOC_PROPS = [
    { k: 'through', label: '点击穿透', t: 'bool', hint: 'true = 点击穿透组件，鼠标位置上的多个组件会同时响应点击（wiki 界面属性）' },
    { k: 'priority', label: 'HUD优先级', t: 'num', hint: '1~5，5 最高（wiki：数字[1-5]），多个 HUD 叠加时决定谁在上面', rule: RULES.range },
    { k: 'interactHud', label: 'Gui内点HUD', t: 'bool', hint: '打开 GUI 界面时，是否还允许点击 HUD 组件' },
    { k: 'currentItemSize', label: '手持物品大小', t: 'num', hint: '鼠标拿着物品时的显示大小，默认 16，不要超过 50', rule: RULES.max50 },
    { k: 'allowEscClose', label: 'ESC关闭', t: 'bool', hint: 'false = 按 ESC 不关闭，需要在 Functions.keyPress 里自己写关闭逻辑' },
    { k: 'allowMove', label: '允许移动', t: 'bool', hint: 'true = 界面打开时玩家仍可走动。注意：老 wiki（core.anxidc.com）界面属性未收录此项，来自版本更新日志且官方样例未使用，用前建议真机验证' }
  ];

  const ACTIONS = [
    'click', 'click_left', 'click_right', 'click_middle',
    'release', 'release_left', 'release_right', 'release_middle',
    'enter', 'leave', 'wheel',
    'create', 'remove', 'preRender', 'postRender', 'textChange', 'all'
  ];

  const FUNCS = ['open', 'close', 'keyPress', 'wheel', 'chatOpen', 'chatClose', 'message', 'reload', 'sub_close'];

  const ACTION_DESC = {
    click: '鼠标任意键点击组件',
    click_left: '鼠标左键点击',
    click_right: '鼠标右键点击',
    click_middle: '鼠标中键点击',
    release: '任意键松开',
    release_left: '左键松开',
    release_right: '右键松开',
    release_middle: '中键松开',
    enter: '鼠标移入组件范围',
    leave: '鼠标移出组件范围',
    wheel: '在组件上滚动滚轮，配合 方法.取滚轮值',
    create: '组件创建完成时执行一次',
    remove: '组件被移除时执行',
    preRender: '每帧绘制前（性能敏感，慎用）',
    postRender: '每帧绘制后（性能敏感，慎用）',
    textChange: '文本框内容被修改（仅 textbox 组件）',
    all: '任意动作都触发（新教程站记载，老 wiki 未收录；低版本龙核是否触发未实测，导出前建议真机验证）'
  };

  const FUNC_DESC = {
    open: '界面被打开时触发，适合初始化变量、播放声音',
    close: '界面被关闭时触发，适合清理状态',
    keyPress: '界面打开时按下任意键都会触发，配合 方法.取当前按下键 判断；HUD 在未打开 GUI / 聊天栏时也生效',
    wheel: '界面内滚动滚轮时触发，配合 方法.取滚轮值',
    chatOpen: '打开聊天栏时触发（仅 HUD 界面有效）',
    chatClose: '关闭聊天栏时触发（仅 HUD 界面有效）',
    message: '收到聊天消息时触发，配合 方法.取当前消息（旧版名：方法.取当前聊天消息）',
    reload: '插件调用 screen.update / 方法.重载界面 时触发',
    sub_close: '二级界面关闭时触发（主界面的 Functions.sub_close，2.6.1.9+ 更新日志来源，老 wiki 与新教程站均未收录，未实测；建议导出前用 2.6.2.9 真机验证）'
  };

  const ACTION_RULES = { textChange: RULES.textbox };
  const FUNC_RULES = { chatOpen: RULES.hud, chatClose: RULES.hud };

  /* 官方 wiki 全部方法名（core.anxidc.com 各方法页 + 版本更新日志），
     用于 lint 提示拼写错误；比较时忽略大小写。新增版本方法加在这里即可 */
  const KNOWN_METHODS = [
    // 界面 / 屏幕
    '取鼠标x', '取鼠标y', '取屏幕宽度', '取屏幕高度', '取屏幕宽度比例', '取屏幕高度比例',
    '关闭界面', '重置界面打开时间', '取界面打开时间', '取界面存活时间', '取当前界面名',
    '打开GUI', '打开HUD', '关闭HUD', '打开二级界面', '关闭主界面', '跨界面执行方法',
    '打开聊天栏', '设置聊天栏内容', '取聊天栏内容', '取原界面名',
    '熔炉是否熔炼中', '取熔炉燃料值', '取熔炉进度值', '界面是否已关闭', '重载界面',
    // 玩家 / 生物
    '玩家名', '玩家血量', '玩家最大血量', '玩家经验', '玩家等级',
    '玩家坐标x', '玩家坐标y', '玩家坐标z', '玩家是否飞行', '玩家饱食度', '玩家氧气值',
    '玩家手持槽', '玩家是否在水中', '是否在水中', '玩家护甲值',
    '取指针生物UUID', '取指针生物血量', '取指针生物最大血量',
    // 变量
    '设置变量值', '更新变量值', '取变量', '取变量值', '删除变量', '替换变量',
    // 文本
    '合并文本', '合并加入文本', '取文本宽度', '取文本长度', '到整数',
    '是否存在前缀', '是否存在后缀', '是否包含', '替换', '替换首次', '去颜色', '分割', '取成员',
    // 时间 / Yaml
    '取当前时间', '取当前时间格式化', '格式化时间',
    '取Yaml值', '取Yaml节点', '取Yaml全部节点', 'yaml',
    // 脚本
    '延时', '异步执行方法', '执行方法', '聊天', '消息', '播放声音', '播放音乐', '停止音乐', '停止全部音乐',
    'title', 'actionbar', '调试输出', '打开网页',
    '设置组件值', '取组件值', '播放动画',
    '新建组件', '添加组件', '取所有组件', '取容器所有物品', '取所有物品',
    '取组件', '删除组件', '删除物品', '模拟点击槽位', '取鼠标悬浮组件名', '取悬浮组件',
    '取物品', '取槽位物品', '取物品数', '取物品名', '取物品lore', '取物品所有lore', '取物品nbt', '取物品护甲值',
    // 交互
    '取滚轮值', '键位是否按下', '取当前按下键', '取当前消息', '取最后一条消息', '取当前聊天消息', '执行按键指令',
    '创建控制按键', '获取控制按键名', '控制按键是否按下',
    // 游戏菜单
    '游戏选项', '退出游戏', '返回游戏', '游戏进度', '游戏统计',
    // 发包
    '发包',
    // 脚本循环（新版语法 loop/for_each）
    'for_each',
    // 镜头 / 屏幕（2.6.2.7+）
    '拉远视角', '屏幕抖动', '设置角视场', '移动鼠标',
    'Display_Window_Width', 'Display_Window_Height', 'Display_Window_X', 'Display_Window_Y',
    // 数学（参数均为数字，名字后数字为参数个数；见官方 wiki 数学页）
    'abs', 'cos', 'acos', 'sin', 'asin', 'atan', 'atan2', 'ceil', 'clamp',
    'die_roll', 'die_roll_integer', 'exp', 'mod', 'floor', 'hermite_blend',
    'lerp', 'lerp_rotate', 'ln', 'max', 'min', 'pi', 'pow',
    'random', 'random_integer', 'round', 'sqrt', 'trunc'
  ];

  const MATCH_PRESETS = [
    { v: 'GuiInventory', n: '原版背包', d: '覆盖玩家背包，按 E 打开。生效值固定为 GuiInventory' },
    { v: 'GuiIngameMenu', n: 'ESC 暂停菜单', d: '覆盖暂停菜单，按 ESC 打开。生效值固定为 GuiIngameMenu' },
    { v: 'hud', n: 'HUD 常驻层', d: '常驻屏幕，不需要打开，不占鼠标。适合血条、状态' },
    { v: 'custom', n: '自定义界面', d: '自己起名，用 /core opengui 或 方法.打开GUI(名字) 打开。箱子可直接填容器界面名' }
  ];

  /* Wiki 数据表：可从官方 JSON 导入方法/动作/Functions 名称，补全 lint 与下拉。
     簇10：methods 支持结构化条目 {name, params(参数个数)} —— 参数进 userParams，
     供 lint 做签名级检查（DC.wiki.userMethods）；纯字符串数组旧格式继续兼容 */
  const WIKI_KEY = 'dc.wikiTable';
  const NAME_OK = /^[A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*$/;
  const userParams = {};  // 结构化导入的 方法名 → {p: 参数个数}
  function wikiRead() {
    try {
      const w = JSON.parse(localStorage.getItem(WIKI_KEY) || 'null');
      return w && typeof w === 'object' ? w : null;
    } catch (e) { return null; }
  }
  function wikiApply(w) {
    if (!w) return;
    (w.methods || []).forEach((m) => {
      if (typeof m === 'string') {
        if (m && NAME_OK.test(m) && KNOWN_METHODS.indexOf(m) < 0) KNOWN_METHODS.push(m);
        return;
      }
      if (m && typeof m === 'object' && m.name && NAME_OK.test(m.name)) {
        if (KNOWN_METHODS.indexOf(m.name) < 0) KNOWN_METHODS.push(m.name);
        const n = parseInt(m.params, 10);
        if (Number.isFinite(n) && n >= 0) userParams[m.name] = { p: n };
        else delete userParams[m.name];
      }
    });
    (w.actions || []).forEach((a) => {
      if (typeof a === 'string' && a && ACTIONS.indexOf(a) < 0) {
        ACTIONS.push(a);
        if (!ACTION_DESC[a]) ACTION_DESC[a] = '来自 Wiki 数据表';
      }
    });
    (w.funcs || []).forEach((f) => { if (typeof f === 'string' && f && FUNCS.indexOf(f) < 0) FUNCS.push(f); });
  }
  wikiApply(wikiRead());

  DC.wiki = {
    importJson(text) {
      let w = JSON.parse(text);
      if (Array.isArray(w)) w = { methods: w };
      if (!w || typeof w !== 'object') throw new Error('JSON 里没有 methods / actions / funcs 数组');
      // methods：字符串去重；结构化 {name, params} 原样保留（按 name 去重）
      const seenM = {};
      const methods = Array.isArray(w.methods)
        ? w.methods.filter((x) => {
          const name = typeof x === 'string' ? x.trim() : (x && x.name);
          if (!name || !NAME_OK.test(name) || seenM[name]) return false;
          seenM[name] = 1;
          return true;
        })
        : [];
      const clean = (arr) => Array.isArray(arr)
        ? Array.from(new Set(arr.map((x) => String(x || '').trim()).filter((x) => NAME_OK.test(x))))
        : [];
      const norm = { methods, actions: clean(w.actions), funcs: clean(w.funcs) };
      try { localStorage.setItem(WIKI_KEY, JSON.stringify(norm)); } catch (e) { /* ignore */ }
      Object.keys(userParams).forEach((k) => delete userParams[k]);
      wikiApply(norm);
      return { methods: methods.length, actions: norm.actions.length, funcs: norm.funcs.length };
    },
    current() { return wikiRead() || { methods: [], actions: [], funcs: [] }; },
    userMethods: userParams,
    clear() {
      try { localStorage.removeItem(WIKI_KEY); } catch (e) { /* ignore */ }
      Object.keys(userParams).forEach((k) => delete userParams[k]);
    }
  };

  DC.schema = { TYPES, COMMON, ORDER, DOC_PROPS, ACTIONS, ACTION_DESC, ACTION_RULES, FUNCS, FUNC_DESC, FUNC_RULES, RULES, MATCH_PRESETS, KNOWN_METHODS };

  DC.typeOf = (t) => TYPES[t] || TYPES.texture;
  DC.isEditorOnly = (t) => !!(TYPES[t] && TYPES[t].editorOnly);
})();
