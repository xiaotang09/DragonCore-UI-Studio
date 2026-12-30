/* ===========================================================
   help.js — 内置帮助抽屉（F1）
   =========================================================== */
(function () {
  const DC = window.DC;
  const store = DC.store, schema = DC.schema;

  const $ = (id) => document.getElementById(id);
  const escHtml = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let drawer = null;
  let isOpen = false;
  let tab = 'start';

  const TABS = [
    ['start', '新手'],
    ['tut', '使用教程'],
    ['dc', '龙核教程'],
    ['rules', '官方规则'],
    ['comp', '组件'],
    ['act', '动作'],
    ['api', '方法'],
    ['err', '排错'],
    ['key', '快捷键'],
    ['diag', '诊断'],
    ['about', '关于']
  ];

  /* 官方 wiki（core.anxidc.com）全部方法页汇总：界面 / 玩家 / 变量 / 文本 / 时间 / 鼠标 / Yaml / 发包
     + 版本更新日志补充的方法（播放动画、二级界面、自定义组件等） */
  const METHOD_GROUPS = [
    ['界面 / 屏幕', [
      ['方法.取屏幕宽度 / 方法.取屏幕高度', '游戏屏幕宽高（按 GUI 缩放换算的坐标）。居中就写 取屏幕宽度/2-宽度/2，括号可省略'],
      ['方法.取屏幕宽度比例 / 方法.取屏幕高度比例', '鼠标位置在屏幕内的百分比（0~1），不是屏幕尺寸'],
      ['方法.取鼠标x / 方法.取鼠标y', '鼠标当前坐标'],
      ['方法.打开GUI(\'文件名\') / 方法.打开HUD(\'文件名\')', '打开一个龙核界面 / 以 HUD 形式打开。参数是 Gui 文件名（不带 .yml），不是 match；大小写不敏感'],
      ['/core opengui <玩家> <文件名> / /core openhud <玩家> <文件名>', '服务端指令，让指定玩家打开界面 / HUD。参数是文件名，不带 .yml；不要和 方法.打开GUI 混用'],
      ['方法.关闭界面 / 方法.关闭HUD(\'界面名\')', '关闭当前界面 / 关闭指定 HUD'],
      ['方法.取界面存活时间 / 取界面打开时间 / 重置界面打开时间', '打开至今的毫秒值（做入场动画）/ 打开时间戳 / 重置为当前'],
      ['方法.取当前界面名 / 方法.取原界面名', '当前界面名 / 箱子替换界面里取原界面名'],
      ['方法.打开聊天栏(\'文本\') / 取聊天栏内容 / 设置聊天栏内容(\'文本\',模式)', '打开聊天栏 / 取输入内容 / 模式 1 直接设、0 追加'],
      ['方法.熔炉是否熔炼中 / 取熔炉燃料值 / 取熔炉进度值', '熔炉状态（后两个是 0~1 比例值）']
    ]],
    ['玩家 / 生物', [
      ['方法.玩家名', '当前玩家名字'],
      ['方法.玩家血量 / 方法.玩家最大血量', '血量（可能是小数，显示前用 方法.到整数 取整）'],
      ['方法.玩家饱食度 / 方法.玩家氧气值', '饱食度 / 氧气值'],
      ['方法.玩家经验 / 方法.玩家等级', '经验百分比（0~1）/ 等级'],
      ['方法.玩家坐标x / y / z', '玩家实时坐标'],
      ['方法.玩家手持槽', '当前手持快捷栏槽位（0~8）'],
      ['方法.玩家是否飞行 / 方法.玩家是否在水中 / 方法.是否在水中', '返回 1 / 0（方法名大小写不敏感，水中两种写法都有配置在用）'],
      ['方法.玩家护甲值', '玩家当前护甲值'],
      ['方法.取指针生物UUID / 取指针生物血量 / 取指针生物最大血量', '鼠标近距离指着的生物（已到可攻击距离）']
    ]],
    ['变量（PAPI 缓存）', [
      ['方法.取变量(\'名字\')', '读客户端缓存的变量值。必须先 更新变量值 刷新过才有值；刷新是异步发包，不是调用后立刻完成'],
      ['方法.更新变量值(\'名1\',\'名2\',…)', '向服务端发包刷新变量缓存（只刷新，不改值）。官方示例支持一次传多个。建议写在 Functions.open 里，下一次读取才使用刷新结果'],
      ['方法.设置变量值(\'名字\', 值)', '写入/修改变量值（要改数值用这个，别用更新）'],
      ['方法.删除变量(\'名字\', 是否前缀)', '删除变量；第二参数 1 = 按前缀批量删'],
      ['方法.替换变量(\'我是%player_name%\')', '自动刷新并替换整段文本里的 PAPI 变量（官方提示不完全可靠，尽量别用）'],
      ['界面变量.xxx / 局部变量.xxx / 全局变量.xxx / $xxx', '自定义变量：界面内通用 / 整句方法执行后清空 / 跨界面通用；$xxx 是界面变量简写（2.6.1.9+）']
    ]],
    ['文本', [
      ['方法.合并文本(\'a\', 1, 方法.玩家名)', '拼接任意多段文本和数字'],
      ['方法.合并加入文本(\'-\', \'a\', \'b\')', '在每段之间插入文本：a-b'],
      ['方法.到整数(数字)', '转成整数文本。血量等小数显示前先取整'],
      ['方法.取文本宽度(\'文本\')', '文字绘制像素宽度，做自适应底框'],
      ['方法.取文本长度(\'文本\')', '字符数量'],
      ['方法.替换(\'文本\',\'旧\',\'新\') / 方法.替换首次', '全部替换 / 只替换第一个'],
      ['方法.是否包含 / 是否存在前缀 / 是否存在后缀', '返回 1 / 0'],
      ['方法.去颜色(\'文本\')', '去掉所有 § 颜色码'],
      ['方法.分割(\'a,b\', \',\') / 方法.取成员(数组, 序号)', '分割成数组 / 取第 N 个（从 0 开始）']
    ]],
    ['时间 / Yaml', [
      ['方法.取当前时间', '当前时间戳（毫秒），做轮播 / 闪烁动画'],
      ['方法.取当前时间格式化(\'yyyy-MM-dd HH:mm:ss\') / 方法.格式化时间(时间戳,格式)', '格式化当前时间 / 格式化指定时间戳'],
      ['方法.取Yaml值(\'键\')', '读当前界面 yml 里的键值（官方示例也写 取yaml值，大小写不敏感）'],
      ['方法.取Yaml节点(\'键\') / 方法.取Yaml全部节点', '取某节点下所有子节点 / 取全部节点（返回数组）'],
      ['方法.yaml(\'文件名\')', '读取指定 yml 文件（参数可省略 = 当前界面）']
    ]],
    ['脚本 / 控制流', [
      ['方法.延时(毫秒)', '延时执行，异步函数里做循环节奏（官方背包的「每秒更新变量」就是 延时+异步执行方法 自己调自己）'],
      ["方法.异步执行方法('名字')", '异步调用 Functions 里的自定义函数，不阻塞当前脚本'],
      ["方法.执行方法('名字')", '直接调用自定义函数'],
      ["方法.聊天('文本')", '以玩家身份发送一条聊天（也可以发指令）'],
      ['方法.设置组件值(\'组件名\', \'属性\', 值)', '运行时修改组件属性（动态 UI 关键）'],
      ['方法.取组件值(\'组件名\', \'属性\')', '读取组件当前属性值'],
      ['方法.重载界面', '重建界面组件（动态新建组件后必须调用才生效）'],
      ['方法.播放动画(\'组件名\',\'fscale\',1,5,1000,false,2000,500,\'EASE_IN_OUT\')', '参数依次为：组件、属性、初始值、最终值、最终值保持时间、结束后是否固定、等待执行时间、过渡时间、曲线（LINEAR / EASE_IN / EASE_OUT / EASE_IN_OUT）。上例 = 从 1 过渡到 5（500ms），停留 1000ms 后回到原值'],
      ['方法.界面是否已关闭', '返回 1 / 0，配合 await 判断界面是否还开着'],
      ['方法.消息(\'文本\')', '聊天栏显示一行字，调试最常用'],
      ['方法.播放声音(\'x.ogg\') / 播放音乐 / 停止音乐 / 停止全部音乐', '播放音效或 ogg 文件；播放声音的返回值可以传给停止音乐'],
      ['方法.title(\'主\',\'副\',淡入tick,持续tick,淡出tick) / 方法.actionbar(\'文本\')', '屏幕中央大标题 / 物品栏上方短提示'],
      ['方法.调试输出(\'文本\') / 方法.打开网页(\'https://...\')', '输出到客户端 log / 用浏览器打开网页'],
      ['方法.取当前消息 / 方法.取最后一条消息', 'Functions.message 里取当前 / 最后一条聊天消息（旧配置里的 取当前聊天消息 是错名）'],
      ['loop(次数,{ ... }) / if(条件){...}else{...}', '龙核脚本循环 / 条件语法；循环计数用 局部变量.index 手动 +1，不是 JS 的 for']
    ]],
    ['交互 / 按键', [
      ['方法.取当前按下键', 'Functions.keyPress 里判断按键（返回键名文本，如 E / ESCAPE）'],
      ['方法.取滚轮值', '在 wheel 触发器里判断方向：上 1 / 下 -1 / 没动 0'],
      ['方法.键位是否按下(\'键位名\')', '某个键此刻是否按住，返回 1 / 0'],
      ['方法.创建控制按键(\'组名\',\'按键名称\',\'K\') / 获取控制按键名 / 控制按键是否按下', '注册并读取 MC 控制按键（版本较新才有）'],
      ['方法.执行按键指令(\'按键名\')', '触发 KeyConfig.yml 里配置的指令组']
    ]],
    ['进阶（较新版本）', [
      ['方法.打开二级界面(\'界面名\') / 方法.关闭主界面 / 方法.跨界面执行方法(\'subgui\',\'函数名\')', '在主界面上叠加二级界面，两个界面变量互通'],
      ['方法.新建组件(\'组件名\',\'extends节点\') / 方法.添加组件(组件,\'目标\') / 方法.取所有组件', '运行时动态建组件；建完要 方法.重载界面 才显示'],
      ['方法.取组件(\'组件名\') / 方法.删除组件(组件,\'组件名\',是否前缀) / 方法.取鼠标悬浮组件名 / 方法.取悬浮组件', '取/删组件、取鼠标指着的组件名或组件对象（删除第三参 1=按名称前缀批量删）'],
      ['方法.发包(\'标识名\', 参数…)', '往服务端发包，需要自己写插件处理'],
      ['方法.取容器所有物品 / 方法.取所有物品', '读取容器 / 背包物品列表（返回数组）'],
      ['方法.取物品(\'槽位名\') / 方法.取槽位物品(\'槽位名\')', '取某槽位内的物品对象，再配合下面几个读属性'],
      ['方法.取物品数(物品) / 取物品名(物品) / 取物品护甲值(物品)', '物品数量 / 名称 / 护甲值（物品为空时数量返回 0、名称返回空文本）'],
      ['方法.取物品lore(物品,行数) / 取物品所有lore(物品) / 取物品nbt(物品,\'节点\')', '指定行 Lore（从 0 起）/ 全部 Lore（数组）/ 指定 NBT 节点值'],
      ['方法.删除物品(\'槽位名\',前缀) / 方法.模拟点击槽位(\'槽位ID\',鼠标0/1/2,\'PICKUP\',隐藏0/1)', '删除拓展槽位缓存物品 / 模拟一次槽位点击'],
      ['方法.游戏选项 / 方法.游戏进度 / 方法.游戏统计 / 方法.退出游戏 / 方法.返回游戏', '打开原版 ESC 的对应页面 / 退出 / 关闭界面回到游戏'],
      ['方法.拉远视角(4,500,1000,100) / 方法.屏幕抖动(3,100,10,10)', '镜头拉远 / 屏幕抖动（较新版本，参数照 wiki 改）']
    ]],
    ['数学（参数均为数字）', [
      ['方法.abs(x) / 方法.floor(x) / 方法.ceil(x) / 方法.round(x) / 方法.trunc(x)', '绝对值 / 向下取整 / 向上取整 / 四舍五入 / 截断小数'],
      ['方法.max(a,b) / 方法.min(a,b) / 方法.clamp(x,下限,上限)', '取较大 / 较小 / 把 x 限制在上下限之间'],
      ['方法.pow(a,b) / 方法.sqrt(x) / 方法.exp(x) / 方法.ln(x)', 'a 的 b 次幂 / 平方根 / e 的 x 次幂 / 自然对数'],
      ['方法.sin(x) / cos / asin / acos / atan / atan2(y,x)', '三角函数（弧度制）'],
      ['方法.mod(a,b) / 方法.pi / 方法.lerp(a,b,t) / 方法.lerp_rotate(a,b,t)', '取余 / 圆周率 / 线性插值 / 角度插值'],
      ['方法.random(a,b) / 方法.random_integer(a,b)', 'a~b 随机小数 / 随机整数'],
      ['方法.die_roll(次数,a,b) / 方法.die_roll_integer(次数,a,b)', '摇 N 次 a~b 的骰子并求和（小数 / 整数版）'],
      ['方法.hermite_blend(t)', '埃尔米特平滑插值（0~1 缓动曲线）']
    ]]
  ];

  const ERRORS = [
    ['进游戏完全看不到界面',
      '先查 match 是不是写对了：背包必须是 GuiInventory，ESC 必须是 GuiIngameMenu。自定义界面要在服务端用 /core opengui <玩家> <名字> 主动打开，或在动作/Functions 里写 方法.打开GUI(\'名字\')，不会自己出现。'],
    ['只显示一部分组件',
      '多半是组件重名。龙核 yml 用组件名当键，两个同名组件只会留下一个。导出前看「必须处理」那栏。'],
    ['槽位放不进物品',
      'container_0 ~ container_45 是原版背包槽位；自定义名字必须写进 SlotConfig.yml 才会被识别。'],
    ['文字全是问号或方框',
      '字体文件没打进客户端材质包。检查 font 字段写的路径，和客户端 DragonCore 目录下的实际文件名一致。'],
    ['公式不生效 / 变成 0',
      '引用的组件名写错了，或者组件在被引用之后才创建。导出前的「建议检查」会列出引用了不存在组件的情况。'],
    ['界面不在屏幕正中间',
      '底图用了绝对坐标，客户端分辨率 / GUI 缩放和你不一样就会偏。选中底图点「屏幕居中」，x 会变成 方法.取屏幕宽度/2-宽度/2，任何分辨率都在正中；子组件引用底图坐标会自动跟着走。'],
    ['血量显示一堆小数 / 不对',
      '血量是小数，用 方法.到整数(方法.玩家血量) 取整再拼文本。血条要跟着扣血变短，宽度写 (血条底.width-2)*方法.玩家血量/方法.玩家最大血量。'],
    ['取变量一直是空',
      '取变量读的是客户端缓存，必须先 方法.更新变量值(\'名字\') 向服务端刷新（写在 Functions.open 里）。刷新是异步发包，下一次读取才可能拿到新值；要改数值用 方法.设置变量值。'],
    ['HUD 组件位置和游戏里对不上',
      '游戏按「逻辑屏」算坐标：逻辑屏 = 屏幕分辨率 ÷ GUI 缩放（如 1080p ÷ 缩放3 = 640×360）。推荐用「屏幕锚定」直接按屏幕定位（九宫格 + 偏移，还有原版血量上方快捷项），公式里的位置任何缩放都准；锚定后拖拽组件会自动改写公式偏移。也可以点「界面 → 匹配客户端」把画布改成逻辑屏尺寸。'],
    ['点了按钮没反应',
      'actions 的触发器写对了吗？click 是任意键点击，click_left 只认左键。另外组件被别的组件盖住时点不到下面那个。']
  ];

  const KEYS = [
    ['自定义快捷键', '设置 → 快捷键：点「修改」重设常用键，重置恢复默认；主菜单标签同步更新'],
    ['Ctrl+B / Ctrl+Shift+B', '折叠 / 展开左侧栏 / 右侧栏（拖侧栏边缘可调宽度，双击恢复默认）'],
    ['Ctrl+F', '全局查找替换（文本 / 组件名 / 槽位名 / 表达式，改名自动同步引用）'],
    ['Ctrl+Tab / Ctrl+Shift+Tab', '切换配置文件（下一个 / 上一个）'],
    ['Tab / Shift+Tab', '顶层组件间循环选中'],
    ['Ctrl+Z / Ctrl+Y', '撤销 / 重做'],
    ['Ctrl+C / Ctrl+V', '复制 / 粘贴组件'],
    ['Ctrl+D', '原位复制一份'],
    ['Ctrl+Shift+D', '阵列复制'],
    ['Ctrl+Alt+C / Ctrl+Alt+V', '复制 / 粘贴样式（只复制外观）'],
    ['Ctrl+G / Ctrl+Shift+G', '打组 / 解组'],
    ['Ctrl+A', '全选'],
    ['Delete', '删除选中'],
    ['方向键', '微调位置 1px，按住 Shift 是 10px'],
    ['Ctrl+] / Ctrl+[', '置于顶层 / 底层'],
    ['Ctrl+L', '锁定（画布上仍可选中，但拖不动）'],
    ['Ctrl+Shift+L', '冻结（画布上完全点不到、框选也选不到，只能在右侧图层里选）'],
    ['Ctrl+H', '隐藏'],
    ['Ctrl + 滚轮', '以鼠标为中心缩放（0.1x ~ 8x）'],
    ['滚轮', '上下滚动画布'],
    ['Ctrl+0', '适应窗口'],
    ['P', '预览模式（隐藏编辑手柄）'],
    ['F5', '测试运行（真实服务端 / PCL·HMCL）'],
    ['F1 / ?', '打开这个帮助'],
    ['Ctrl+S', '导出 YML'],
    ['Ctrl+Shift+S', '保存工程 .dcproj'],
    ['Ctrl+O', '打开工程'],
    ['Ctrl+N', '新建界面'],
    ['中键拖动', '平移画布（最常用，按住滚轮拖）'],
    ['空格 + 左键拖动', '临时当平移工具用，松开空格恢复'],
    ['Alt + 左键拖动组件', '拖出一份副本并直接拖动（松手落位；只在真的拖动时才复制）'],
    ['Alt + 悬停组件', '先选中一个组件，再按 Alt 悬停另一个：显示横向 / 纵向间距红线'],
    ['标尺拖动', '开启标尺后，从顶部 / 左侧标尺往画布拖，落点生成参考线'],
    ['Shift + 滚轮', '横向滚动'],
    ['拖框（空白处按住左键）', '框选：完全包住组件才选中；组按内部组件归并成最外层组，不会选中看不见的组框'],
    ['Shift + 拖框', '在已有选择上追加框选'],
    ['双击组件', '直接编辑（文字 / 贴图 / 槽位名）']
  ];

  function section(title, html) {
    return '<div class="hd-sec"><h4>' + title + '</h4>' + html + '</div>';
  }

  /* ---------------- 内置教程（使用教程 / 龙核教程）----------------
     章节数据：[标题, 内容 html]。离线内置，不依赖网络。 */
  function tutPage(chapters, prefix) {
    let html = '<div class="hd-tut-nav"><span>目录</span>';
    chapters.forEach((ch, i) => {
      html += '<button data-tut-jump="' + prefix + i + '">' + escHtml(ch[0]) + '</button>';
    });
    html += '</div>';
    chapters.forEach((ch, i) => {
      html += '<div class="hd-sec" id="' + prefix + i + '"><h4>' + (i + 1) + '. ' + escHtml(ch[0]) + '</h4>' + ch[1] + '</div>';
    });
    return html;
  }

  const TUT_CHAPTERS = [
    ['认识项目与配置文件', [
      '<p>项目中心是起点：一个「项目」对应你服务器的一整套界面，共享常量、素材库、槽位规则、共享函数都归属项目。一个「配置文件」对应一个 <code>Gui/*.yml</code> 文件。</p>',
      '<ol class="hd-ol">',
      '<li>项目中心 → <b>＋ 新建项目</b>，填名字（一般用服务器名）。</li>',
      '<li>进入项目 → 新建配置文件：选「背包 / ESC 菜单 / HUD / 自定义菜单」模板，或从空白开始。</li>',
      '<li>顶部标签栏可以同时开多个配置文件，Ctrl+Tab 切换；所有改动自动保存，还有快照可以回滚。</li>',
      '<li>服务器上已有的 yml 可以直接「导入 YML」继续编辑（导入后看一眼体检报告）。</li>',
      '</ol>'
    ].join('')],
    ['画布与组件摆放', [
      '<p>组件从左侧「组件」面板拖到画布，或从模板/母版开始改。常用操作：</p>',
      '<table class="hd-t">',
      '<tr><td><code>中键拖动 / Ctrl+滚轮</code></td><td>平移 / 缩放画布；Ctrl+0 适应窗口</td></tr>',
      '<tr><td><code>拖动 + 吸附</code></td><td>靠近参考线自动吸附；从标尺拖出参考线；右键参考线可精确输入位置</td></tr>',
      '<tr><td><code>Alt + 拖动</code></td><td>拖出一份副本</td></tr>',
      '<tr><td><code>框选 + 右键</code></td><td>多选后可对齐分布、等间距、打组、生成槽位网格</td></tr>',
      '<tr><td><code>屏幕锚定</code></td><td>右侧「屏幕对齐」面板：底图用九宫格锚定，任何分辨率都不偏；子组件引用底图坐标会跟着走</td></tr>',
      '</table>',
      '<p>左侧「图层」面板可以拖动调层级；右侧属性面板改 X / Y / 宽高，标签文字按住左右拖能微调数值。</p>'
    ].join('')],
    ['素材与贴图', [
      '<ol class="hd-ol">',
      '<li>把 PNG 直接拖进左侧「素材」面板入库（也可以整文件夹导入）。</li>',
      '<li>大图集用右键「图集切片…」按行列切开，切片自动入库。</li>',
      '<li>双击组件选贴图，或把素材拖到画布组件上；悬浮贴图是鼠标移上去时换的图。</li>',
      '<li>贴图值也可以填 <code>255,255,255,255</code> 这样的纯色，游戏直接画色块（点字段旁的「纯色」按钮选色）。</li>',
      '</ol>',
      '<p class="hd-note">素材路径 = 客户端材质包里的路径。编辑器里的素材库只是预览用，导出包不含图片——贴图和字体要按相同路径放进客户端材质包。</p>'
    ].join('')],
    ['文字与变量', [
      '<p>label 组件的「文本」支持三类动态内容：</p>',
      '<table class="hd-t">',
      '<tr><td><code>%player_name%</code></td><td>PlaceholderAPI 变量，装了对应扩展就有值</td></tr>',
      '<tr><td><code>方法.取变量(\'player_name\')</code></td><td>点文本行尾 <code>{}</code> 按钮插入（会自动包成 <code>方法.合并文本(...)</code>）；变量值来自服务端 PlaceholderAPI，先在 Functions.open 里 更新变量值，刷新为异步发包，下一次读取才可能拿到新值</td></tr>',
      '<tr><td><code>{player_name}</code></td><td>仅编辑器预览用的简写，<b>龙核客户端不识别</b>，导出到游戏会原样显示；请用行尾 <code>{}</code> 按钮或「自动修复」转成 <code>方法.取变量(...)</code></td></tr>',
      '</table>',
      '<p>给个别文字上色：在文本框里选中那几个字，点行尾 <b>A</b> 按钮选颜色，会自动写 § 颜色码，不用手写。整段文字的基础色在「文字色」字段（带调色盘和屏幕取色）。</p>'
    ].join('')],
    ['动作与逻辑', [
      '<p>右侧属性面板 →「动作 actions」→ <b>＋ 添加动作</b>：先选挂在哪个事件（click=任意键点击，click_left / click_right=左右键，create / remove=创建 / 销毁时…），再放脚本。</p>',
      '<ol class="hd-ol">',
      '<li><b>选择动作…</b>：分类目录选动作 → 填参数 → 生成代码，最省事</li>',
      '<li><b>逻辑编排…</b>：积木块搭 if 条件 / loop 循环 / 延时，可嵌套</li>',
      '<li><b>手写脚本</b>：直接打 方法. 会弹出补全；底部实时检查括号和未知方法</li>',
      '</ol>',
      '<p>多个界面共用的逻辑写到 <b>Functions</b> 里（open 在界面打开时执行，close 在关闭时执行），动作里用 <code>方法.执行方法(\'函数名\')</code> 调用。</p>',
      '<p class="hd-note">打开别的界面用 方法.打开gui(\'文件名\')，参数是不带 .yml 的文件名；服务端指令是 /core opengui 玩家 文件名，别混用。</p>'
    ].join('')],
    ['检查、导出与部署', [
      '<ol class="hd-ol">',
      '<li>导出前看顶栏「发布检查」：把全项目 lint 汇总（重名、缺 identifier、越界坐标…），按「必须处理」清零。</li>',
      '<li><b>Ctrl+S</b> 导出当前 yml；「打包导出」会把整个项目的 Gui + SlotConfig + 材质清单打成一个 ZIP。</li>',
      '<li>yml 放进 服务端 <code>plugins/DragonCore/Gui/</code>；SlotConfig.yml 放同级目录。</li>',
      '<li>贴图 / 字体按素材里的路径放进客户端材质包，重进客户端生效。</li>',
      '<li>原版界面（背包 / ESC）自动替换；自定义界面用指令或动作打开：<code>/core opengui %player% 名字</code>。</li>',
      '<li>改完想即时验证：按 <b>F5</b> 测试运行，程序自动部署当前项目并启动服务端，PCL / HMCL 进服看效果。</li>',
      '</ol>'
    ].join('')]
  ];

  const DC_CHAPTERS = [
    ['DragonCore 与文件结构', [
      '<p>DragonCore（龙之核心）是一个 Minecraft Spigot 插件 + 客户端 mod 的组合：服务端管逻辑，客户端按 yml 画界面。</p>',
      '<table class="hd-t">',
      '<tr><td><code>plugins/DragonCore/Gui/*.yml</code></td><td>界面配置，一个文件一个界面（本编辑器直接编辑的对象）</td></tr>',
      '<tr><td><code>plugins/DragonCore/SlotConfig.yml</code></td><td>自定义槽位注册表；不注册的名字客户端不认</td></tr>',
      '<tr><td>客户端材质包 <code>assets/dragoncore/...</code></td><td>贴图、字体、音效，路径要与 yml 里写的一致</td></tr>',
      '</table>',
      '<p>yml 顶层键就是组件名（会覆盖同名的：重名只剩一个），组件里 <code>type</code> 决定类型。</p>'
    ].join('')],
    ['match 与界面的打开方式', [
      '<table class="hd-t">',
      '<tr><td><code>match: GuiInventory</code></td><td>替换原版背包，按 E 生效</td></tr>',
      '<tr><td><code>match: GuiIngameMenu</code></td><td>替换 ESC 暂停菜单</td></tr>',
      '<tr><td><code>match: hud</code></td><td>常驻 HUD，一直画在屏幕上；用 hideHud 列表挡住原版元素</td></tr>',
      '<tr><td><code>match: 自定义名</code></td><td>自定义界面，不自动出现，要主动打开</td></tr>',
      '</table>',
      '<p>打开方式：服务端指令 <code>/core opengui &lt;玩家&gt; &lt;文件名&gt;</code> / <code>/core openhud &lt;玩家&gt; &lt;文件名&gt;</code>（不带 .yml），或动作里 <code>方法.打开gui(\'名\')</code>。箱子类界面可以用 match 写箱子标题做替换（正则也行）。</p>',
      '<p class="hd-note">界面打不开十有八九是 match / 文件名对不上，或者根本没人调用它。</p>'
    ].join('')],
    ['坐标系统与 GUI 缩放', [
      '<p>龙核坐标不是屏幕像素，而是「逻辑屏」坐标：<b>逻辑屏 = 游戏分辨率 ÷ GUI 缩放</b>。同一个 1080p 玩家，缩放 3 是 640×360，缩放 2 是 960×540——绝对坐标写的界面在别人机器上就会偏。</p>',
      '<p>分辨率无关的写法（推荐）：</p>',
      '<div class="hd-code">x: 方法.取屏幕宽度/2-宽度/2        水平居中<br>y: 方法.取屏幕高度/2-高度/2        垂直居中<br>x: 底图.x+10                       跟随底图<br>x: 方法.取屏幕宽度-底图.width-10   贴右缘</div>',
      '<p>scale 是整体缩放（影响绘制尺寸与点击范围）；fscale / frotatex/y/z / fx/fy 是纯视觉变换，只改变显示效果，不参与点击判定。位置、尺寸、scale / alpha、可见性、裁剪边界等常见属性每帧重新计算；distanceX / distanceY 仅在初始化计算，滚动范围要放在对应 minDistanceX/Y 与 maxDistanceX/Y 之间。</p>'
    ].join('')],
    ['组件实战要点', [
      '<table class="hd-t">',
      '<tr><td><code>slot</code></td><td>必须写 identifier：原版背包用 container_0 ~ container_45，自定义名要注册进 SlotConfig.yml</td></tr>',
      '<tr><td><code>entity</code></td><td>y 是<b>脚底</b>坐标，模型向上生长；entity 可填 owner / aim / firstaim、实体 UUID 或已注册的自定义模型名</td></tr>',
      '<tr><td><code>foreach</code></td><td>body 是子组件模板，运行时按 data 数量复制；子组件里用 {index} / {data}；画布预览是网格近似</td></tr>',
      '<tr><td><code>import / embed</code></td><td>引用另一个界面文件（整段复用）；src 只填文件名，不带 .yml；编辑器画布不展开，游戏里才加载</td></tr>',
      '<tr><td><code>textbox</code></td><td>带长度限制的文本框；配合 方法.打开聊天栏 / 设置聊天栏内容 使用</td></tr>',
      '</table>',
      '<p>通用属性 visible / enable / alpha / tip / actions 所有组件都有；组件顺序 = 绘制层级，上面的盖住下面的。</p>'
    ].join('')],
    ['表达式与三类变量', [
      '<div class="hd-code">方法.xxx                    调方法（130+ 个，见「方法」页）<br>背包背景.x+10              引用组件属性做算术<br>(方法.取变量(\'血量\')&gt;5)?{A}:{B}   三元：条件真取 A 否则 B<br>$进度*100                  $xx 是 界面变量.xx 的简写（2.6.1.9+）</div>',
      '<table class="hd-t">',
      '<tr><td><code>界面变量</code></td><td>本界面内通用，跨函数保留（方法.设置变量值 改）</td></tr>',
      '<tr><td><code>局部变量</code></td><td>整句方法执行完成后清空，适合单次脚本内临时状态</td></tr>',
      '<tr><td><code>全局变量</code></td><td>跨界面通用</td></tr>',
      '<tr><td><code>%papi%</code></td><td>PlaceholderAPI，由服务端扩展提供</td></tr>',
      '</table>',
      '<p class="hd-note">方法.取变量 读的是客户端缓存：必须先 方法.更新变量值(\'名\') 向服务端刷新（写在 Functions.open）。刷新是异步发包，下一次读取才可能拿到新值，不能假设立即完成。官方变量页的「本地变量」暂未更新，不要作为可靠持久化能力。</p>'
    ].join('')],
    ['动作事件与 Functions', [
      '<p>actions 的键是事件名，值是脚本。常用事件：</p>',
      '<table class="hd-t">',
      '<tr><td><code>click / click_left / click_right</code></td><td>点击组件（任意键 / 左键 / 右键）</td></tr>',
      '<tr><td><code>wheel</code></td><td>滚轮悬停滚动（做分页 / 缩放）</td></tr>',
      '<tr><td><code>create / remove</code></td><td>组件创建 / 销毁时（入场初始化）</td></tr>',
      '<tr><td><code>preRender / postRender</code></td><td>每帧渲染前后（性能敏感，别写重逻辑）</td></tr>',
      '<tr><td><code>textChange</code></td><td>仅 textbox：文本内容变化时触发；修改 textbox.text 可能再次触发，避免递归改写自身文本</td></tr>',
      '<tr><td><code>all</code></td><td>任意键点击（编辑器保留扩展，需按实际版本实测）</td></tr>',
      '</table>',
      '<p>Functions 是界面级函数库：<code>open</code> 界面打开时自动执行（刷新变量、初始化都写这），<code>close</code> 关闭时执行；<code>keyPress / wheel / message / reload</code> 分别处理按键、滚轮、聊天消息和重载。<code>chatOpen / chatClose</code> 仅对 match: hud 有效。自定义函数用 方法.执行方法 / 方法.异步执行方法 调，异步版不阻塞当前脚本（延时后要做的事放异步里）。</p>'
    ].join('')],
    ['动画与常见坑', [
      '<p>属性过渡动画：<code>方法.播放动画(组件,\'fscale\',0,1,0,true,0,300,\'EASE_OUT\')</code> 九个参数是 组件、属性、初始、最终、保持、是否固定、等待、过渡毫秒、缓动曲线。配合 方法.取界面存活时间 可以做「打开后 300ms 再入场」的节奏。</p>',
      '<p>SlotConfig 槽位规则五种前缀：<code>lorecontains|</code>、<code>lore|</code>、<code>permission|</code>、<code>skin|</code>、<code>emptyslot|</code>，限制哪些物品能放进自定义槽位。</p>',
      '<p class="hd-note">高频坑：组件重名只剩一个；自定义槽位没注册进 SlotConfig 放不进物品；取变量没先更新一直为空；血量是小数要 到整数；正则 match 括号不配对直接失配。</p>'
    ].join('')],
    ['真机验证记录与待实测项', [
      '<p>DragonCore 2.6.2.9 / Minecraft 1.12.2 Forge 的隔离探针已确认 DCAutoJoin 自动进服与 <code>/core reload</code> 可用。以下专有写法仍需按触发条件实测，不能仅凭离线资料判定：</p>',
      '<table class="hd-t">',
      '<tr><td><code>Functions.sub_close</code></td><td>待实测：建两个界面，A 的 Functions 只有 sub_close（内容 方法.调试输出(\'sub_close 触发\')）；/core opengui 打开 A，再打开任意二级界面并关闭，看服务端控制台有没有输出</td></tr>',
      '<tr><td><code>actions.all</code></td><td>待实测：任意界面某组件 actions 填 all，触发任意点击，看控制台是否执行</td></tr>',
      '<tr><td><code>clipPath × GUI 缩放</code></td><td>待实测：带裁剪区的容器在不同 GUI 缩放下边界是否正确（编辑器预览与实机对比）</td></tr>',
      '<tr><td><code>foreach 预览 {data}</code></td><td>待实测：foreach 组件运行时 {data} 刷新行为与画布预览的差异</td></tr>',
      '<tr><td><code>DCAutoJoin 自动进服</code></td><td>已通过：真实服务端与客户端隔离探针确认自动进服、玩家登录、服务端消息到达客户端</td></tr>',
      '<tr><td><code>/core reload</code></td><td>已通过：真实服务端执行后日志出现“重载配置文件完成”</td></tr>',
      '</table>',
      '<p class="hd-note">待实测项结论：触发正常 → 继续放心用；不触发/报错 → 在项目设置开「兼容模式」（老版本保护），导出时编辑器会按错误阻断这些写法。材质实时同步还需在游戏内按 O+P 重载后确认生效。</p>'
    ].join('')]
  ];

  const RULE_CHAPTERS = [
    ['官方来源与适用范围', [
      '<p>本页按 DragonCore 官方 Wiki 的「龙核界面」与变量、组件方法页整理。文档没有明确绑定当前插件版本，实际行为仍以客户端 / 服务端 DragonCore 版本为准。</p>',
      '<p>编辑器已真机验证的基线：<b>DragonCore 2.6.2.9 / Minecraft 1.12.2 Forge</b>。这里把能确定的规则做成属性提示和发布前检查，无法离线确定的表达式仍交给运行时。</p>',
      '<p><a href="https://core.anxidc.com/%E8%87%AA%E5%AE%9A%E4%B9%89%E7%95%8C%E9%9D%A2/%E9%BE%99%E6%A0%B8%E7%95%8C%E9%9D%A2.html" target="_blank" rel="noopener noreferrer">官方「龙核界面」文档</a> · <a href="https://core.anxidc.com/" target="_blank" rel="noopener noreferrer">官方 Wiki 首页</a></p>'
    ].join('')],
    ['表达式什么时候重新计算', [
      '<table class="hd-t">',
      '<tr><th>标记</th><th>官方含义</th><th>编辑器提示</th></tr>',
      '<tr><td><code>*</code></td><td>每次绘制重新计算，适合血量、坐标、变量等实时变化</td><td>每帧</td></tr>',
      '<tr><td><code>/</code></td><td>仅在界面初始化时计算一次，之后不会随公式自动刷新</td><td>初始化</td></tr>',
      '</table>',
      '<p>常见位置、尺寸、缩放、透明度、可见性、交互、裁剪边界、贴图、文字、槽位与实体属性按官方规则参与每帧计算；<code>textbox.text</code> 与 <code>textbox.focused</code> 是初始化计算，<code>textbox.length</code> 与 <code>drawBackground</code> 是每帧计算。</p>',
      '<div class="hd-code">text: *方法.玩家名        每帧更新<br>text: /方法.玩家名        只在打开时取一次<br>x: *底图.x+10           每帧跟随底图</div>'
    ].join('')],
    ['点击范围、裁剪与拖动', [
      '<table class="hd-t">',
      '<tr><td><code>scale</code></td><td>整体缩放，影响绘制尺寸，也影响点击判定</td></tr>',
      '<tr><td><code>fscale / frotatex/y/z / fx/fy</code></td><td>纯视觉变换，每帧计算；只改变显示效果，不改变点击范围</td></tr>',
      '<tr><td><code>limitX/Y/Width/Height</code></td><td>每帧计算可见区域；区域外的内容不参与交互</td></tr>',
      '<tr><td><code>distanceX/Y</code></td><td>初始化计算的运行时偏移，应位于对应的 min/maxDistance 之间</td></tr>',
      '</table>',
      '<p>滚动列表通常写：视口组件的 <code>limit*</code> 划可见区，<code>minDistance* / maxDistance*</code> 限范围；子组件的位置或 <code>distance*</code> 引用视口偏移。导出前检查会验证能确定的静态上下界与当前值，动态表达式不误报。</p>'
    ].join('')],
    ['界面属性速查', [
      '<table class="hd-t">',
      '<tr><td><code>match</code></td><td>替换目标：GuiInventory / GuiIngameMenu / hud / 箱子标题 / 自定义名</td></tr>',
      '<tr><td><code>through</code></td><td>允许一次点击穿透到多个重叠组件</td></tr>',
      '<tr><td><code>priority</code></td><td>HUD 层级，必须是 1～5 的整数，5 最高</td></tr>',
      '<tr><td><code>interactHud</code></td><td>控制 HUD 是否可交互，按官方界面属性使用</td></tr>',
      '<tr><td><code>currentItemSize</code></td><td>跟随鼠标的物品显示大小，默认 16，不要超过 50</td></tr>',
      '<tr><td><code>allowEscClose</code></td><td>false 时 ESC 不关闭界面；需要按键处理时用 Functions.keyPress</td></tr>',
      '<tr><td><code>hideHud</code></td><td>隐藏原版 HUD 枚举或自定义 HUD；填文件名，不带 .yml / .yaml</td></tr>',
      '<tr><td><code>import</code></td><td>导入其他界面；填文件名，不带 .yml / .yaml</td></tr>',
      '<tr><td><code>allowMove</code></td><td>更新日志补充：true 时打开界面仍允许玩家移动；以实际客户端版本为准</td></tr>',
      '</table>'
    ].join('')],
    ['actions 与 Functions 的适用条件', [
      '<p>官方 actions 共 16 种，编辑器保留这些触发器；<code>all</code> 是编辑器保留的扩展，帮助页「动作」列出的未实测项仍应按项目版本验证。</p>',
      '<table class="hd-t">',
      '<tr><td><code>textChange</code></td><td>仅 textbox 有效。脚本若修改 <code>textbox.text</code>，可能再次触发 textChange；不要递归改写自身文本</td></tr>',
      '<tr><td><code>chatOpen / chatClose</code></td><td>仅 <code>match: hud</code> 界面有效，其他界面写了也不会触发</td></tr>',
      '<tr><td><code>keyPress</code></td><td>界面按键触发；<code>allowEscClose: false</code> 时可在这里处理 ESC</td></tr>',
      '<tr><td><code>wheel</code></td><td>滚轮触发，可配合 方法.取滚轮值 判断方向</td></tr>',
      '</table>',
      '<p>Functions 官方键：<code>open / close / keyPress / wheel / chatOpen / chatClose / message / reload</code>。其中 chatOpen / chatClose 同样只对 HUD 生效。</p>'
    ].join('')],
    ['变量的生命周期与刷新', [
      '<table class="hd-t">',
      '<tr><td><code>局部变量</code></td><td>整句方法执行完成后清空，适合单次脚本内临时状态</td></tr>',
      '<tr><td><code>界面变量</code></td><td>在单个界面内通用，<code>$名字</code> 是其简写</td></tr>',
      '<tr><td><code>全局变量</code></td><td>跨界面通用</td></tr>',
      '</table>',
      '<p><code>方法.取变量(\'名字\')</code> 读取客户端缓存；先执行 <code>方法.更新变量值(\'名字\')</code> 才会向服务端发包刷新。发包不是同步完成，刷新后的值要到后续读取时才能看到，不要假设调用后立刻就有新值。要修改变量值使用 <code>方法.设置变量值</code>。</p>',
      '<p class="hd-note">官方变量页把「本地变量」标为暂未更新，本编辑器不把它作为可靠的持久化能力推荐。</p>'
    ].join('')],
    ['实体、界面引用与发布检查', [
      '<p><code>entity</code> 支持 <code>owner</code>（自己）、<code>aim</code>（鼠标指着）、<code>firstaim</code>（打开时指着）、实体 UUID，以及客户端已注册的自定义模型名。y 是模型脚底坐标，模型向上生长；不能仅凭字段值判断模型是否存在。</p>',
      '<p>顶层 <code>import</code>、<code>hideHud</code> 自定义界面名、import / embed 组件的 <code>src</code> 都只填文件名，不加 <code>.yml</code> 或 <code>.yaml</code>。</p>',
      '<p>属性面板的「每帧 / 初始化 / 仅显示 / 仅 HUD / 仅文本框」徽标直接标明官方语义；鼠标悬停或用键盘聚焦可查看完整说明。发布检查会提示能确定的静态规则冲突，例如 priority 越界、currentItemSize 超过 50、拖动距离越界、HUD 触发器用错界面、textChange 挂在非 textbox、文件名带扩展名。</p>'
    ].join('')]
  ];

  let keyQuery = '';

  function render() {
    if (!drawer) return;
    const body = drawer.querySelector('.hd-body');
    if (!body) return;
    let html = '';

    if (tab === 'tut') {
      html = tutPage(TUT_CHAPTERS, 'tut');
    }
    if (tab === 'dc') {
      html = tutPage(DC_CHAPTERS, 'dc');
    }
    if (tab === 'rules') {
      html = tutPage(RULE_CHAPTERS, 'rules');
    }
    if (tab === 'start') {
      html += section('5 步做出第一个界面', [
        '<ol class="hd-ol">',
        '<li>顶栏 <b>＋</b> → 选「背包」或「自定义菜单」，画布立刻有骨架</li>',
        '<li>把 PNG 拖进左侧「素材」，双击组件 → 选贴图（也可以直接把图拖到画布）</li>',
        '<li>拖组件摆位置，靠近别的组件会自动吸附；需要精确就改右侧 X / Y</li>',
        '<li>按 <b>F5</b> 打开测试运行：部署当前项目、启动服务端，再用 PCL/HMCL 进入测试；Esc 关闭面板</li>',
        '<li><b>Ctrl+S</b> 导出 yml，丢进 服务端 <code>DragonCore/Gui/</code></li>',
        '</ol>'
      ].join(''));
      html += section('测试运行（F5）', [
        '<p>F5 打开「测试运行」工作台，用真实服务端和客户端测试当前项目。</p>',
        '<ol class="hd-ol">',
        '<li>服务端：导入服务端 ZIP，或导入包含 server/client 的完整包；程序会解压到本机运行库。</li>',
        '<li>端口默认自动选 25565-25600；Java 优先用服务端包内置 JRE，其次系统 Java。</li>',
        '<li>客户端：绑定 PCL / HMCL / 自定义启动器，再选择客户端的 DragonCore 材质文件夹。</li>',
        '<li>点「启动测试」：自动部署当前项目的 Gui/*.yml、SlotConfig 和材质，再启动服务端。</li>',
        '<li>服务端出现 Done 后，点「打开启动器」，在 PCL/HMCL 里点开始游戏；服务器地址已复制到剪贴板。</li>',
        '</ol>',
        '<p class="hd-note">程序不会代替你登录账号，也不会自动进服。首次启动会询问是否同意 Minecraft EULA；重置实例会删除该项目的测试世界和插件配置。</p>'
      ].join(''));
      html += section('三种界面怎么选', [
        '<table class="hd-t"><tr><th>想做</th><th>选什么</th><th>怎么生效</th></tr>',
        '<tr><td>改原版背包</td><td>背包</td><td>match = GuiInventory，进游戏按 E 就是你的</td></tr>',
        '<tr><td>改暂停菜单</td><td>ESC 菜单</td><td>match = GuiIngameMenu</td></tr>',
        '<tr><td>商店 / 任务 / 设置</td><td>自定义菜单</td><td>服务端 <code>/core opengui &lt;玩家&gt; &lt;名字&gt;</code>，动作里 <code>方法.打开GUI(\'名字\')</code></td></tr>',
        '<tr><td>血条 / 常驻信息</td><td>HUD</td><td>match = hud，一直在屏幕上</td></tr>',
        '</table>'
      ].join(''));
      html += section('画布怎么动', [
        '<table class="hd-t">',
        '<tr><td><code>中键拖动</code></td><td>平移画布。放大后工作最常用</td></tr>',
        '<tr><td><code>空格+拖动</code></td><td>临时平移，和 PS / Figma 一样</td></tr>',
        '<tr><td><code>Ctrl+滚轮</code></td><td>以鼠标为中心缩放</td></tr>',
        '<tr><td><code>Shift+滚轮</code></td><td>左右滚动</td></tr>',
        '<tr><td><code>Ctrl+0</code></td><td>适应窗口，缩放到刚好铺满</td></tr>',
        '</table>',
        '<p>画布比窗口小的时候会自动居中，这时不用平移。</p>'
      ].join(''));
      html += section('坐标写公式', [
        '<p>X / Y 里可以直接写算式，也能引用别的组件。想在任何分辨率下都居中，用屏幕方法：</p>',
        '<div class="hd-code">方法.取屏幕宽度/2-宽度/2   屏幕水平居中（推荐）<br>方法.取屏幕高度/2-高度/2   屏幕垂直居中<br>背包背景.x+8              跟着底图走<br>背包背景.y+84+行号*18     按行排</div>',
        '<p>选中组件后点右侧「屏幕居中」按钮可一键生成上面两条公式。拖动组件时会自动改写公式末尾的偏移量，公式本身不会被破坏。</p>',
        '<p class="hd-note">编辑器画布按「界面属性 → 宽/高」模拟游戏屏幕（1080p + GUI缩放4 ≈ 480×270，缩放2 ≈ 960×540）。坐标用公式时换分辨率就不会偏。</p>'
      ].join(''));
    }

    if (tab === 'comp') {
      html += section('组件类型', '<table class="hd-t"><tr><th>组件</th><th>yml type</th><th>用途</th></tr>'
        + schema.ORDER.map((k) => {
          const t = schema.TYPES[k] || {};
          return '<tr><td>' + escHtml(t.name || k) + '</td><td><code>' + escHtml(t.yml || '（编辑器专用）')
            + '</code></td><td>' + escHtml(t.desc || '') + '</td></tr>';
        }).join('') + '</table>');
      html += section('通用属性', '<table class="hd-t"><tr><th>字段</th><th>说明</th></tr>'
        + [
          ['x / y / width / height', '位置与尺寸，可写公式，默认每帧重新计算'],
          ['scale', '整体缩放（影响绘制尺寸与点击范围），每帧重新计算'],
          ['fscale / frotatex/y/z / fx/fy', '纯视觉变换，每帧重新计算，只影响显示，不影响点击范围'],
          ['alpha', '0~1 透明度，每帧重新计算'],
          ['visible', 'false 时看不见也点不到；每帧重新计算'],
          ['enable', 'false 时看得见但点不到；每帧重新计算'],
          ['distanceX/Y', '初始化计算的运行时偏移，应位于对应 min/maxDistance 之间'],
          ['tip', '悬浮提示，多行写在数组里'],
          ['actions', '事件触发器，见「动作」页']
        ].map(([a, b]) => '<tr><td><code>' + a + '</code></td><td>' + b + '</td></tr>').join('') + '</table>');
      html += section('分组 / 定位基准', [
        '<p><b>分组</b>只是编辑器里的整理关系，龙核没有 group 组件，导出时会平铺。打组时数值坐标会自动写成 <code>组名.x + 偏移</code>，位置面板会显示「父组件」基准；改分组名、复制、阵列都会自动同步，解组时再展开成绝对坐标。</p>',
        '<p>位置面板的四个按钮是坐标的写法，和分组是两件事：<b>绝对</b>=固定数值；<b>父组件</b>=引用某个组件或分组的 x/y 加偏移；<b>屏幕</b>=按游戏屏幕锚定；<b>高级表达式</b>=直接写任意公式。</p>',
        '<p>拖动分组会带着组内组件一起动；只想动单个组件时，双击进组后再拖。</p>'
      ].join(''));
      html += section('裁剪与滚动视口', [
        '<p>龙核没有「滚动容器」组件，用 <code>limit*</code> + <code>distance*</code> 组合出来：</p>',
        '<div class="hd-code">视口组件：limitX/limitY/limitWidth/limitHeight 划出可见区（每帧）<br>视口组件：minDistanceY / maxDistanceY 设定可拖范围<br>子组件：y 写 <b>视口.distanceY+偏移</b>（distanceY 初始化计算）</div>',
        '<p>distanceX/Y 应处于对应 minDistanceX/Y 与 maxDistanceX/Y 之间。编辑器里选中带裁剪区的组件，右边会出现一根橙色滚动条，拖它就能实时看滚动效果。</p>'
      ].join(''));
    }

    if (tab === 'act') {
      html += section('触发器（actions 的键）', '<table class="hd-t"><tr><th>触发器</th><th>什么时候执行</th></tr>'
        + schema.ACTIONS.map((a) => '<tr><td><code>' + a + '</code></td><td>' + escHtml(schema.ACTION_DESC[a] || '') + '</td></tr>').join('')
        + '</table>');
      html += section('Functions（界面级）', '<table class="hd-t"><tr><th>键</th><th>说明</th></tr>'
        + schema.FUNCS.map((a) => '<tr><td><code>' + a + '</code></td><td>' + escHtml((schema.FUNC_DESC || {})[a] || '') + '</td></tr>').join('')
        + '</table>');
      html += section('写法示例', [
        '<div class="hd-code">',
        'actions:<br>',
        '  click: |-<br>',
        '    方法.消息(\'你点到了\');<br>',
        '    方法.关闭界面;',
        '</div>',
        '<p>多条语句用分号隔开；用 <code>|-</code> 保留换行。条件表达式写成 <code>(条件)?{真}:{假}</code>。</p>'
      ].join(''));
    }

    if (tab === 'api') {
      html += section('脚本语法（yml 里能直接写的东西）', [
        '<table class="hd-t"><tr><th>写法</th><th>作用</th></tr>',
        '<tr><td><code>(条件)?{真}:{假};</code></td><td>三元语句，最常用。例：<code>(方法.取当前按下键==\'E\')?{方法.关闭界面;}:0;</code></td></tr>',
        '<tr><td><code>if(条件){ … }else{ … }</code></td><td>2.6.1.9+ 支持的分支语法，可写 elseif</td></tr>',
        '<tr><td><code>await({ … }, 2000);</code></td><td>等 2000ms 再执行内部脚本（前面没有 方法.）</td></tr>',
        '<tr><td><code>界面变量.时间=方法.取Yaml值(\'每轮时间\');</code></td><td>赋值。界面变量跨函数保留，局部变量在整句方法执行完后清空</td></tr>',
        '<tr><td><code>$金币=$金币+1;</code></td><td>2.6.1.9+ 的界面变量简写</td></tr>',
        '<tr><td><code>texts: "{data}"</code> / <code>{index}</code></td><td>重复器 foreach 内部占位：当前数据 / 当前序号</td></tr>',
        '</table>',
        '<p class="hd-note">多条语句用分号分隔；多行脚本用 <code>|-</code> 保留换行。文本里的公式必须用单引号包裹，否则龙核识别不到（官方配置注释原话）。</p>'
      ].join(''));
      /* 簇10：按内置 wiki 快照给方法标参数个数徽标（快照没有的不标） */
      const sigBadge = (txt) => {
        const wd = DC.wikiData && DC.wikiData.methods;
        if (!wd) return '';
        const re = /方法\s*\.\s*([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5]*)/g;
        let m, out = '';
        const seen = {};
        while ((m = re.exec(txt))) {
          const n = m[1];
          if (seen[n]) continue;
          seen[n] = 1;
          const info = wd[n];
          if (info && info.p !== null && info.p !== undefined) {
            out += '<span class="sig-badge" title="官方 wiki 快照的参数个数">参数 ' + info.p + '</span>';
          }
        }
        return out;
      };
      html += section('官方方法速查（老 wiki 全部方法页 + 版更补充）', METHOD_GROUPS.map(([g, rows]) =>
        '<p class="hd-note" style="margin:6px 0 3px">' + escHtml(g) + '</p>'
        + '<table class="hd-t"><tr><th>写法</th><th>作用</th></tr>'
        + rows.map(([a, b]) => '<tr><td><code>' + escHtml(a) + '</code>' + sigBadge(a) + '</td><td>' + escHtml(b) + '</td></tr>').join('')
        + '</table>').join(''));
      if (DC.wikiData) {
        html += '<div class="hd-note">内置 wiki 快照：' + Object.keys(DC.wikiData.methods).length
          + ' 个方法（' + DC.wikiData.capturedAt + ' 抓自 ' + DC.wikiData.source + '）。lint 会按快照检查参数个数（少传参数提醒），项目设置可关。</div>';
      }
      html += '<div class="hd-note">方法名大小写不敏感（官方背包示例写 <code>取yaml值</code>，wiki 标题写 <code>取Yaml值</code>，都能用）。官方文档：老 wiki <code>core.anxidc.com</code> 的「界面 / 玩家 / 变量 / 文本 / 时间 / 鼠标 / Yaml / 发包」页，新教程 <code>q1c.gitbook.io/dragoncore-course</code>，补充方法来自插件版本更新日志。<b>标「较新版本」的方法老客户端可能没有</b>，用前先在客户端试一句 方法.消息 验证。</div>';
    }

    if (tab === 'err') {
      html += section('常见问题', ERRORS.map(([q, a]) =>
        '<div class="hd-qa"><b>' + escHtml(q) + '</b><p>' + escHtml(a) + '</p></div>').join(''));
      const info = DC.storageInfo ? DC.storageInfo() : null;
      if (info) {
        html += section('本地存档', '<table class="hd-t">'
          + '<tr><td>本地数据占用</td><td>' + (info.bytes / 1048576).toFixed(1) + ' MB'
          + (info.limit ? ' / ' + (info.limit / 1073741824).toFixed(1) + ' GB（' + info.pct + '%）' : '') + '</td></tr>'
          + '<tr><td>保存方式</td><td>本机 IndexedDB 自动保存</td></tr>'
          + '<tr><td>上次保存</td><td>' + (info.savedAt ? new Date(info.savedAt).toLocaleTimeString() : '尚未保存') + '</td></tr>'
          + '</table>'
          + '<div class="hd-note">项目自动保存在本机。重要项目请用 Ctrl+Shift+S 导出 .dcproj 文件备份，换机器也能带走。</div>');
      }
    }

    if (tab === 'key') {
      const q = keyQuery.trim().toLowerCase();
      const list = q ? KEYS.filter(([a, b]) => (a + ' ' + b).toLowerCase().indexOf(q) >= 0) : KEYS;
      html += '<div class="hd-search"><input id="hd-key-q" type="text" placeholder="搜索快捷键…" value="'
        + escHtml(keyQuery) + '" autocomplete="off"></div>';
      html += section('快捷键' + (q ? ' · 命中 ' + list.length : ''), '<table class="hd-t"><tr><th>按键</th><th>作用</th></tr>'
        + (list.length
            ? list.map(([a, b]) => '<tr><td><code>' + escHtml(a) + '</code></td><td>' + escHtml(b) + '</td></tr>').join('')
            : '<tr><td colspan="2" style="color:var(--muted)">没有匹配的快捷键</td></tr>')
        + '</table>');
      if (!q && DC.app && DC.app.keymapInfo) {
        const info = DC.app.keymapInfo();
        const defs = info.defs || {}, km = info.map || {};
        const rows = Object.keys(defs).map((k) => {
          const d = defs[k];
          if (!d) return '';
          const now = km[k] || d.def;
          const changed = now !== d.def;
          return '<tr' + (changed ? ' class="key-changed"' : '') + '><td>' + escHtml(d.label || k) + '</td><td><code>' + escHtml(d.def) + '</code></td><td><code>'
            + escHtml(now) + '</code>' + (changed ? ' <span class="key-mark">已自定义</span>' : '') + '</td></tr>';
        }).join('');
        html += section('我的键位（编辑器设置 → 快捷键 可修改）',
          '<table class="hd-t"><tr><th>操作</th><th>默认</th><th>当前</th></tr>' + rows + '</table>');
      }
    }

    if (tab === 'about') {
      html += section('工具信息', [
        '<table class="hd-t">',
        '<tr><td>名称</td><td>龙核UI编辑器 · DragonCore UI Studio</td></tr>',
        '<tr><td>版本</td><td><b>' + escHtml(DC.VERSION || '') + '</b></td></tr>',
        '<tr><td>作者</td><td><b>xiaotang09</b></td></tr>',
        '<tr><td>开发方式</td><td>AI 辅助开发</td></tr>',
        '<tr><td>类型</td><td>第三方非官方编辑器（社区工具）</td></tr>',
        '<tr><td>代码许可</td><td>MIT（仅指本工具自身代码）</td></tr>',
        '</table>'
      ].join(''));
      html += section('QQ 交流群（点群号复制）', [
        '<div class="hd-qq">',
        [['一群', '576471141'], ['二群', '812711815'], ['三群', '427125271']].map(([n, num]) =>
          '<button class="btn xs ghost" data-copy-qq="' + num + '">' + n + ' · ' + num + '</button>').join(' '),
        '</div>',
        '<p class="hd-note">入群请备注「龙核编辑器」。遇到问题先按 F1 → 诊断 → 复制诊断信息，把文字一起发到群里更容易定位。</p>'
      ].join(''));
      html += section('免责与版权声明', [
        '<p>· 本工具是<b>非官方</b>第三方编辑器，与 DragonCore（龙之核心）插件作者<b>没有隶属或授权关系</b>，使用本工具产生的任何问题请反馈给本工具，而不是插件作者。</p>',
        '<p>· 「DragonCore / 龙之核心」名称与插件本体版权归其作者所有，此处仅用于说明兼容目标。</p>',
        '<p>· 软件内置的示例配置来自 DragonCore 官方插件包，版权归插件作者，<b>仅用于学习参考</b>；如需分发请遵守插件作者的授权要求。</p>',
        '<p>· 你用本工具制作的界面、贴图、配置，版权归你（或你服务器的创作者）所有，本工具不上传、不收集任何工程数据——所有内容只保存在你自己的电脑上。</p>',
        '<p>· 本工具不附带任何第三方美术资源；内置图标由本工具用代码绘制。</p>'
      ].join(''));
      html += section('官方文档', [
        '<table class="hd-t">',
        '<tr><td>老 wiki（全部 API）</td><td><a href="https://core.anxidc.com/" target="_blank" rel="noopener noreferrer">core.anxidc.com</a></td></tr>',
        '<tr><td>官方龙核界面</td><td><a href="https://core.anxidc.com/%E8%87%AA%E5%AE%9A%E4%B9%89%E7%95%8C%E9%9D%A2/%E9%BE%99%E6%A0%B8%E7%95%8C%E9%9D%A2.html" target="_blank" rel="noopener noreferrer">界面字段、组件、actions 与 Functions</a></td></tr>',
        '<tr><td>新教程</td><td><a href="https://q1c.gitbook.io/dragoncore-course" target="_blank" rel="noopener noreferrer">q1c.gitbook.io/dragoncore-course</a></td></tr>',
        '</table>',
        '<p class="hd-note">方法名以客户端 DragonCore 版本为准，本工具的方法说明已按老 wiki 核对。</p>'
      ].join(''));
    }

    if (tab === 'diag') {
      const info = DC.diag ? DC.diag.env() : {};
      const errs = DC.diag ? DC.diag.errors() : [];
      html += section('运行环境', '<table class="hd-t">'
        + '<tr><td>版本</td><td><b>' + escHtml(info.version) + '</b></td></tr>'
        + '<tr><td>运行模式</td><td>' + (info.desktop ? '桌面版' : '浏览器') + '</td></tr>'
        + '<tr><td>Electron</td><td>' + escHtml(info.electron) + ' · Chromium ' + escHtml(info.chrome) + '</td></tr>'
        + '<tr><td>平台</td><td>' + escHtml(info.platform) + '</td></tr>'
        + '<tr><td>界面 / 组件</td><td>' + info.docs + ' 个界面，' + info.comps + ' 个组件</td></tr>'
        + '<tr><td>本地存档</td><td>' + info.storageKB + ' KB，备份 ' + info.backups + ' 份</td></tr>'
        + (info.userData ? '<tr><td>数据目录</td><td style="word-break:break-all">' + escHtml(info.userData) + '</td></tr>' : '')
        + '</table>');

      if (DC.diag && DC.diag.perf) {
        const pf = DC.diag.perf();
        const marksTxt = (pf.marks || []).map((m) => escHtml(m.name) + ' ' + m.at + 'ms').join(' → ');
        html += section('性能', '<table class="hd-t">'
          + '<tr><td>启动到可交互</td><td><b>' + (pf.bootMs == null ? '未记录' : pf.bootMs + ' ms') + '</b></td></tr>'
          + '<tr><td>最近一次画布重绘</td><td>' + (pf.renderMs ? pf.renderMs + ' ms' : '未记录') + '</td></tr>'
          + '<tr><td>窗口 / 缩放</td><td>' + (pf.ui ? escHtml(String(pf.ui.width)) + '×' + escHtml(String(pf.ui.height)) + ' @' + escHtml(String(pf.ui.dpr)) + 'x · 字号 ' + escHtml(pf.ui.font) + ' · 密度 ' + escHtml(pf.ui.density) : '') + '</td></tr>'
          + '<tr><td>启动分段</td><td class="hd-mono">' + (marksTxt || '—') + '</td></tr>'
          + '</table>');
      }

      if (DC.diag && DC.diag.hasCrash()) {
        html += '<div class="hd-note">上次没有正常关闭（可能是崩溃或强制结束进程）。已自动从最近的备份恢复，检查一下最近的改动还在不在。</div>';
      }

      html += section('捕获到的错误（' + errs.length + '）',
        (errs.length
          ? '<div class="hd-errs">' + errs.slice().reverse().map((x) =>
              '<div class="hd-err"><b>' + new Date(x.at).toLocaleTimeString() + ' · ' + escHtml(x.type) + '</b>'
              + '<p>' + escHtml(x.msg) + '</p></div>').join('') + '</div>'
          : '<p style="color:var(--muted);font-size:10.5px">没有捕获到错误。遇到问题时这里会记录，把下面的信息复制给对方即可。</p>'));

      html += '<div class="hd-acts">'
        + '<button class="btn sm primary" data-diag="copy">复制诊断信息</button>'
        + '<button class="btn sm" data-diag="export">导出诊断报告</button>'
        + '<button class="btn sm" data-diag="clear">清空错误</button>'
        + '</div>';
      html += '<div class="hd-note">对方遇到问题时：让他按 F1 → 诊断 → 复制诊断信息，把这段文字发给你，就能看到版本、环境和报错。</div>';
    }

    body.innerHTML = html;

    drawer.querySelectorAll('.hd-tabs button').forEach((b) => {
      b.classList.toggle('on', b.dataset.tab === tab);
    });

    const kq = body.querySelector('#hd-key-q');
    if (kq) {
      kq.addEventListener('input', () => { keyQuery = kq.value; render(); });
      kq.focus();
      kq.selectionStart = kq.selectionEnd = kq.value.length;
    }

    body.querySelectorAll('[data-diag]').forEach((b) => {
      b.onclick = () => {
        const act = b.dataset.diag;
        if (act === 'copy') { if (DC.diag) DC.diag.copyReport(); }
        if (act === 'export') {
          if (DC.diag && DC.diag.perfReport && DC.io && DC.io.download) {
            const text = JSON.stringify(DC.diag.perfReport(), null, 2);
            const name = 'DragonCore-诊断-' + new Date().toISOString().slice(0, 10) + '.json';
            DC.io.download(name, new Blob([text], { type: 'application/json' }));
            DC.toast('诊断报告已导出：' + name, 'ok');
          }
        }
        if (act === 'clear') { if (DC.diag) { DC.diag.clear(); render(); } }
      };
    });

    /* 关于页：QQ 群号点击复制 */
    body.querySelectorAll('[data-copy-qq]').forEach((b) => {
      b.onclick = async () => {
        const num = b.dataset.copyQq;
        try { await navigator.clipboard.writeText(num); DC.toast('已复制群号 ' + num, 'ok'); }
        catch (e) { DC.toast('群号：' + num, 'ok'); }
      };
    });

    /* 教程页：目录跳转 */
    body.querySelectorAll('[data-tut-jump]').forEach((b) => {
      b.onclick = () => {
        const target = body.querySelector('#' + b.dataset.tutJump);
        if (target) body.scrollTo({ top: target.offsetTop - 6, behavior: 'smooth' });
      };
    });
  }

  function build() {
    drawer = $('help-drawer');
    if (!drawer) return;
    drawer.innerHTML = ''
      + '<div class="hd-head"><b>帮助</b><span>F1 开关</span><button class="hd-close" title="关闭">×</button></div>'
      + '<div class="hd-banner" aria-hidden="true"><span>DragonCore UI Studio</span><b>从组件到发布，一处完成</b></div>'
      + '<div class="hd-tabs">' + TABS.map(([k, n]) => '<button data-tab="' + k + '">' + n + '</button>').join('') + '</div>'
      + '<div class="hd-body"></div>';
    drawer.querySelector('.hd-close').onclick = close;
    drawer.querySelectorAll('.hd-tabs button').forEach((b) => {
      b.onclick = () => { tab = b.dataset.tab; render(); };
    });
  }

  function open(nextTab) {
    if (!drawer) build();
    if (nextTab && TABS.some(([key]) => key === nextTab)) tab = nextTab;
    isOpen = true;
    render();
    drawer.classList.add('open');
  }
  function close() {
    isOpen = false;
    if (drawer) drawer.classList.remove('open');
  }
  function toggle() { if (isOpen) close(); else open(); }

  function init() { build(); }

  DC.help = { init, open, close, toggle, isOpen: () => isOpen };
})();
