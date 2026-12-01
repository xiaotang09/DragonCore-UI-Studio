# 龙核UI编辑器 · DragonCore UI Studio · Wiki 对照审计与任务清单

> 日期：2026-11-15；2026-11-16 全量复对更新；**2026-11-19 独立复核（见 0.3 节）**。
> 对照来源（官方真实地址，未使用代理）：
> - https://core.anxidc.com/自定义界面/界面.html / 龙核界面.html / 玩家.html / 鼠标.html / 变量.html / 文本.html / 数学.html / Yaml.html（2026-11-15）
> - 2026-11-16 补齐「方法大全」全部 15 页：组件 / 容器 / 物品 / 消息 / 游戏 / 鼠标 / 发包 / 变量 / 玩家 / 界面 / 文本 / 时间 / Yaml / 数学 / 其他（经 `search_index.json` 全文索引核对，非抽样）
> - 2026-11-19 独立复核：15 个方法页全部经 WebFetch 重新抓取逐方法比对 + 新教程站 https://q1c.gitbook.io/dragoncore-course/ 全站 18 页 + RGB颜色符号页

## 0.3 独立复核结论（2026-11-19）

**一致，无需改代码**：
- 15 个方法页共 131 个方法逐一比对，`KNOWN_METHODS` 全收录、无拼错（本轮由 2 个并行 agent 原样抓取方法名+参数+返回值，再与 schema.js 逐条比对）。
- 界面属性 8 项（含 hideHud 21 枚举、doc 级 import）、Functions 8 项、组件通用字段与五类组件专属字段全部一致；hideHud/import 在编辑器有完整 UI 与导出（inspector 界面属性区 / io.js META_KEYS）。
- RGB 颜色页：§a、§#RRGGBB、&#RRGGBB 均合法（& 靠插件内部替换）——编辑器 render.js 三种全支持。
- 新教程站：三元 `(条件)?{...}:0`（keyPress 示例）、组件引用算术（bagbg.x+138.5）、SlotConfig limit 五前缀与 attribute/skin —— 与编辑器实现一致。
- **actions.all 在新教程站「按钮」页有记载（"all: 任意"）**——此前 #6 存疑项的一半解除。
- 新教程站未收录：foreach / hit / import / embed / loop() / distanceX / 动画 T 表达式 / /core 指令——这些继续以老 wiki 与官方样例为准（编辑器现状已覆盖，且 hud 示例在用）。

**仍需真机验证**：`Functions.sub_close`（2.6.1.9+ 更新日志来源，老 wiki 与新教程站均无）。

## 0.5 全量复对结论（2026-11-16）

**一致，无问题**：
- 老 wiki 15 个方法页共约 131 个方法，`KNOWN_METHODS` **全部收录、无遗漏**（组件 8、容器 5、物品 6、消息 6、游戏 5、鼠标 8、发包 2、变量 5、玩家 13、界面 17、文本 13、时间 3、Yaml 3、数学 27、其他 10）。
- 组件类型与专属字段：texture（含纯色 `255,255,255,255`/textureWidth/Height/u/v/text/color/font）、label（center 默认 false、shadow 默认 true、length）、entity（owner/aim/firstaim/UUID、head、followMouse）、slot（container_ 语义、drawBackground）、textbox（length 默认 32、text 默认空、focused）——与 `schema.TYPES` 完全一致。
- 界面属性：match（箱子名/正则/GuiInventory/GuiIngameMenu/hud）、through、priority[1-5]、interactHud、currentItemSize、allowEscClose、hideHud（21 枚举 + 龙核 HUD 文件名）、import——除 `allowMove` 外全部在老 wiki（见下）。
- Functions 老 wiki 收录 8 个：open/close/keyPress/wheel/chatOpen/chatClose/message/reload；actions 老 wiki 收录 17 个（create/remove/preRender/postRender/click*/release*/enter/leave/wheel/textChange）。
- 数学 27 个方法参数个数逐一核对一致。
- wiki 自相矛盾点确认：界面正文说 message 配合「方法.取当前聊天消息」，「其他」页只列「取当前消息/取最后一条消息」——`KNOWN_METHODS` 两个名字都保留是正确做法。
- `方法.设置组件值` 老 wiki 未列，但官方样例 `samples/Gui/自动滚动公告.yml` 在用 → 方法真实存在，保留正确。

**发现的问题**：
1. **本审计 2026-11-15 版的错误已修正**：当时第 1 节把界面属性 `allowMove` 列为「已核对且一致」——实际老 wiki 界面属性只有上述 8 项，**没有 allowMove**。它来源是版本更新日志；官方样例也未使用。`schema.DOC_PROPS` 保留该属性（导出往返保真无害），但 hint 已加「老 wiki 未收录」标注。
2. `schema.FUNCS` 的 `sub_close`、`schema.ACTIONS` 的 `all` 老 wiki 均未收录（维持 #6 待真机结论不变）。

**schema 多于老 wiki、来源为更新日志的方法**（lint 白名单多收无害，帮助文本按需标注；标 ★ 的官方样例未使用、建议真机验证后再深度依赖）：
- 界面类：★取当前界面名、★打开二级界面、★关闭主界面、★跨界面执行方法、★界面是否已关闭、★重载界面
- 组件类：设置组件值（样例已用 ✓）、★yaml
- 变量类：★取变量值
- 玩家类：★玩家护甲值、★是否在水中（短名）
- 按键类：★创建控制按键、★获取控制按键名、★控制按键是否按下
- 新语法：★for_each
- 2.6.2.7+：拉远视角、屏幕抖动、设置角视场、移动鼠标、Display_Window_Width/Height/X/Y


## 0. 检查范围

| 模块 | 文件 | 重点 |
|---|---|---|
| 组件类型 / 字段 | `src/schema.js` | `TYPES`、`COMMON`、`DOC_PROPS`、`ACTIONS`、`FUNCS`、`KNOWN_METHODS` |
| 导出 / 导入 | `src/io.js` | `docToYaml`、`yamlToDoc`、`slotConfigYaml`、`serverPayload`、`buildExportFiles` |
| 表达式预览 | `src/render.js` | `evalNum`、屏幕/鼠标/玩家方法、颜色码、纹理 UV |
| 属性面板 | `src/inspector.js` | 界面属性、隐藏 HUD、tip、方法联想、Wiki 检查 |
| 额外栏位 | `src/slots.js`、`src/projectStore.js` | 注册表、SlotConfig、Script、导出/部署 |
| 测试运行 | `src/runtime-main/*`、`src/runtime.js` | 共享运行库、实时同步、部署、客户端直启 |
| 帮助文本 | `src/help.js` | 方法表、触发器说明、语法速查 |
| 回归测试 | `tests/*` | ZIP / runtime / UI |

## 1. 已核对且一致的项

以下按官方 wiki 页面逐项核对，代码当前一致：

- 界面方法：`取鼠标x/y`、`取屏幕宽度/高度`、`取屏幕宽度比例/高度比例`、`关闭界面`、`重置界面打开时间`、`取界面打开时间`、`取界面存活时间`、`打开GUI`、`打开HUD`、`关闭HUD`、`打开聊天栏`、`设置聊天栏内容`、`取聊天栏内容`、`取原界面名`、`熔炉是否熔炼中`、`取熔炉燃料值`、`取熔炉进度值`。
- 玩家方法：`玩家名`、`玩家血量`、`玩家最大血量`、`玩家经验`、`玩家等级`、`玩家坐标x/y/z`、`玩家是否飞行`、`玩家饱食度`、`玩家氧气值`、`玩家手持槽`、`玩家是否在水中`。
- 鼠标方法：`取滚轮值`、`键位是否按下`、`取当前按下键`、`取指针生物UUID/血量/最大血量`。
- 变量方法：`设置变量值`、`更新变量值`、`取变量`、`删除变量`、`替换变量`。
- 文本方法：`合并文本`、`合并加入文本`、`取文本宽度`、`取文本长度`、`到整数`、`是否存在前缀/后缀`、`是否包含`、`替换`、`替换首次`、`去颜色`、`分割`、`取成员`。
- 数学方法：`abs`、`cos`、`acos`、`sin`、`asin`、`atan`、`atan2`、`ceil`、`clamp`、`die_roll`、`die_roll_integer`、`exp`、`mod`、`floor`、`hermite_blend`、`lerp`、`lerp_rotate`、`ln`、`max`、`min`、`pi`、`pow`、`random`、`random_integer`、`round`、`sqrt`、`trunc`。
- Yaml 方法：`取Yaml值`、`取Yaml节点`、`取Yaml全部节点`。
- 组件类型与字段：`texture`、`label`、`slot`、`textbox`、`entity`，以及 `hit`、`foreach`、`import`、`embed`；通用字段 `x/y/width/height/scale/alpha/visible/enable/limit*/distance*/fscale/frotate*/fx/fy`。
- 界面属性：`match`、`through`、`priority`（1-5）、`interactHud`、`currentItemSize`、`allowEscClose`、`allowMove`、`hideHud`、`import`。
- 组件触发器：`create`、`remove`、`preRender`、`postRender`、`click*`、`release*`、`enter`、`leave`、`wheel`、`textChange`。
- Functions：`open`、`close`、`keyPress`、`wheel`、`chatOpen`、`chatClose`、`message`、`reload`。
- 隐藏 HUD：21 项与 wiki 完全一致（`HELMET` … `VIGNETTE`）。
- SlotConfig：`limit` 的 `lorecontains|`、`lore|`、`permission|`、`skin|`、`emptyslot|` 语义与 samples 一致；`container_0` 开头读取容器槽位。
- 额外栏位：项目注册表 → `sharedSlots` → `SlotConfig.yml` → 部署到 `plugins/DragonCore/SlotConfig.yml`，命名/路径已核对。
- 资源目录：客户端 DragonCore 材质目录支持 `resourcepacks/DragonCore` 与版本隔离 `versions/<版本>/resourcepacks/DragonCore`。

## 2. 之后要修复的问题（P0 / P1）

### P0 · 已经修掉但必须回归

1. **实时同步空数据会清空服务端 Gui**
   - 风险：项目加载中或空项目时 `serverPayload()` 可能返回空 Gui，旧逻辑会删除 `plugins/DragonCore/Gui` 下所有文件。
   - 处理：空列表不再主动清空；增加 `projectId` 校验、`docCount`、`clearGui` 显式开关。
   - 位置：`src/runtime-main/index.js` `syncProject`、`src/runtime.js` `syncLive`。
   - 回归：项目切换、空项目、加载中切换三种场景。

2. **控制台指令历史**
   - 之前只有单行输入，没有历史。
   - 处理：↑/↓ 浏览历史，最近 50 条，localStorage 持久化，回车写入。
   - 位置：`src/runtime.js` 命令输入区。
   - 回归：重启程序后历史仍在；连续重复命令不重复记录。

3. **不是所有编辑都会触发实时同步**
   - 风险：只挂 `DC.autosave` 时，少数直接改 `c.p` 的操作不会同步。
   - 处理：同时监听 `DC.store` 的 `doc` / `all` 事件，900ms 防抖。
   - 位置：`src/runtime.js` `init`。

4. **SlotConfig 默认值被误删 / 项目切换不还原**
   - 处理：从插件 jar 备份默认 `SlotConfig.yml`；项目覆盖前备份；切到无配置项目时还原；根配置缺失时从 jar 补回。
   - 位置：`src/runtime-main/index.js` `ensureDragonCoreDefaults`、`applyProjectConfig`。
   - 仍需回归：首次安装、误删 `SlotConfig.yml`、项目 A→B→A。

5. **DragonCore Gui 目录只保留当前项目子项目**
   - 处理：共享 Gui 按当前项目文档集合覆盖，旧文件删除；默认 Gui 不再回填。
   - 位置：`src/runtime-main/index.js` `applyProjectConfig` / `clearObsoleteGui`。
   - 注意：文档全部删除时目前不会自动清空 Gui（防止误删），需要后续加“确认清空”。

### P1 · 待修复

6. **`Functions.sub_close` 与 `actions.all` 需要版本核对**
   - `sub_close` 标注 2.6.1.9+，老 wiki 的 Functions 列表没有；`all` 不在老 wiki actions 列表。
   - 任务：用当前 DragonCore 2.6.2.9 实测，确认是真实触发器/动作还是编辑器内部聚合；若不存在，导出时过滤。

7. **`方法.取变量` / PAPI 变量显示原始 `%...%`**
   - 截图中的 `%vault_eco_balance%`、`%playerpoints_points%` 需要服务端安装对应 PlaceholderAPI 扩展/变量源。
   - 已实现：运行库面板「变量源」检测 + 一键安装；从官方 eCloud 下载 Vault / PlayerPoints / Player expansion 到 `plugins/PlaceholderAPI/expansions`，并提示缺失的底层插件（Vault 经济插件、PlayerPoints 插件）。
   - 仍需：安装后由玩家手动重启服务端或执行 `papi reload`；不会自动 reload。

8. **`texture` 纯色值支持核对** ✅ 已完成（2026-11-16）
   - 核查结论：asset 输入是自由文本可直接填 `255,255,255,255`；画布 `isColor` 分支渲染 `.tx-color`；导出往返原样保留。
   - 本轮补齐：悬浮贴图 `textureHovered` 也支持纯色（抽出 `appendHoverLayer`，主贴图是纯色时也会挂悬浮层）；属性面板色板对纯色值直接显示颜色；输入框 placeholder 提示纯色写法。
   - 回归：tests/suites/lintfix.js（画布渲染 / 悬浮层 / isColor / 往返导出）。

9. **`match` 正则 / 箱子界面名转义** ✅ 已完成（2026-11-16）
   - 核查结论：所有导出路径都是 `YAML.stringify(..., { quote: true })`，含 `:`、`#`、引号、正则反斜杠的 match 都会加引号转义，YAML 结构安全。
   - 修复真 bug：yaml.js `unquote` 之前按 `\n → \t → \" → \\` 顺序全局替换，字面 `\n`（match 正则/文本）会被误吃成换行；改成单遍扫描还原。
   - lint 补充（io.js `lint` 2.5 节）：match 首尾空格、括号不配对、含引号时给提醒。
   - 回归：lintfix suite 三组往返断言 + match lint 断言。

10. **SlotConfig 规则校验** ✅ 已完成（2026-11-16）
    - 新增 `DC.slots.validateRegistry()`：identifier 空/重复/含空格引号冒号、`container_N` 越界（>45 报错，0~45 提醒是原版槽）、limit 前缀拼写（lorecontains|/lore|/permission|/skin|/emptyslot| 之外的 `x|` 报错）、空 limit 提醒、skin| 与 emptyslot| 互斥提醒。
    - 入口：额外栏位工作区「校验规则」按钮（弹报告）；`exportConfig` 导出前自动跑，有错误先 confirm 再继续。
    - 回归：lintfix suite 8 组校验断言。

11. **客户端材质没有实时同步**
    - 实时同步目前只写服务端 `Gui` + `SlotConfig`；客户端 `resourcepacks/DragonCore` 仍需手动部署。
    - 任务：增加项目材质增量同步（可选开关），并提示需要重载材质包。

12. **Gui 清空需要显式确认** ✅ 已完成（2026-11-16）
    - 运行库面板新增「清空服务端Gui」按钮：confirm 后 `syncProject(id, {gui:[], clearGui:true})`，走已有的 `clearGui` 显式开关；项目内配置不动，重新编辑会自动同步回来。
    - 回归：tests/runtime.test.js「同步 · 显式清空删光」。

## 3. 之后要优化改善的功能（P1 / P2）

1. **实时同步差异化写入** ✅ 已完成（2026-11-16）
   - 新增 `src/runtime-main/sync.js`（纯 Node 可测）：`applyGuiSync` 按字节比较只写有变化的文件，清单外文件删除；空清单不清空、`clear:true` 显式清空；`copyFileIfChanged` 用于项目目录 → 共享服务端镜像。
   - `syncProject` / `applyProjectConfig` 已接入，返回 `written/skipped/removed`；运行库面板同步状态行显示「写入 n 删 m / 无变化」。
   - 回归：tests/runtime.test.js 同步 12 条（含中文 utf8 字节比较、显式清空、镜像跳过）。

2. **同步状态与差异预览**
   - 已做：状态行显示写入/删除计数（2026-11-16）。
   - 仍差：详细清单（本次动了哪些文件、失败项）与「查看差异」行级 diff 弹窗。

3. **手动刷新按钮 / 快捷键**
   - 按用户要求“刷不刷新由玩家决定”，运行库面板已增加「重载界面」按钮，发送 `/core reload`，不自动 reload。
   - 裁剪区没有覆盖组件时，编辑器的「裁剪与滚动」面板和发布检查都会提示“游戏内只会显示一部分”，避免编辑器看起来完整、进游戏被裁掉。

4. **Wiki 方法表升级为“名称 + 签名 + 参数说明”**
   - 目前 `KNOWN_METHODS` 只做名称级 lint，`help.js` 是手写摘要。
   - 优化：把 wiki 页面解析成结构化 JSON（方法、参数个数、返回类型、说明），lint 增加参数个数/括号检查。
   - 保留手动“从 URL 更新 Wiki”入口，同时内置离线快照。

5. **颜色码统一**
   - 统一 `&` / `§` / `§#RRGGBB` 的预览、导出、lint；特别是 `texture` 纯色与 label color 的差异。

6. **HUD 隐藏项支持龙核 HUD 文件名**
   - wiki 说明 `hideHud` 也可填龙核 HUD 文件名（不带 .yml）。
   - 优化：在隐藏 HUD 面板中增加“项目 HUD 文件”候选，而不是只让用户手填。

7. **SlotConfig 增量合并助手**
   - 提供可视化 diff/合并，避免 `SlotConfig-增量.yml` 手工合并出错。

8. **大项目性能**
   - 文档数量多时，`serverPayload()` 每次全量序列化；优化为缓存 + 变更文档重算。
   - 同步队列串行化，避免连续编辑时并发写同一文件。

9. **运行库/客户端预检**
   - 服务端：Java 版本、端口、插件依赖、EULA。
   - 客户端：Forge 版本、DragonCore 模组、材质目录、Java 8。
   - 启动前一页式检查报告，减少“进游戏才发现少插件”。

10. **部署记录增强**
    - 已列出服务端写入文件；后续增加文件大小、hash、跳过原因、备份路径一键打开。

## 4. 之后要更新的功能程序（P2）

1. **Wiki 自动同步器**
   - 官方页面结构解析 → 本地 `wiki-snapshot.json` → 版本差异报告。
   - 支持“只提示差异，不自动改工程”。

2. **服务端/客户端多版本支持**
   - 目前直启与自动进服模组按 1.12.2 / Forge 14.23.5.2864 验证。
   - 后续：版本 JSON 通用解析、Java 8/16/17/21 匹配、自动进服模组按版本打包。

3. **客户端材质实时同步**
   - 项目材质变更 → 写入共享客户端 `resourcepacks/DragonCore` → 提示玩家重载资源包。

4. **Gui/SlotConfig 版本历史与回滚**
   - 每次同步/部署保存轻量快照，支持按时间回滚单个文件。

5. **控制台增强**
   - 历史搜索、命令补全、常用指令收藏、按项目保存历史。

6. **服务器依赖管理器**
   - 检测 PlaceholderAPI 扩展（Vault、PlayerPoints 等）、缺失时给出一键说明或下载入口。

7. **项目级同步策略**
   - 可选：仅写项目配置 / 写共享服务端 / 写共享并提示 reload；默认保持“写文件不 reload”。

8. **界面文件重命名/删除联动**
   - 文档重命名时同步删除旧 yml，避免 `Gui` 残留；目前靠 `serverPayload` 全量覆盖，后续做增量也要保持这一语义。

## 5. 验证基线

- `npm run check`：**85** 个文件语法通过（v3.0.0，2026-11-21）
- `node tests/zip-util.test.js`：8/8
- `node tests/runtime.test.js`：**125/125**（含材质同步 8 条 / SlotConfig 合并 7 条 / 版本推测 3 条等）
- `electron tests/run-electron.js`：**1135/1135**（新增 suite：同步差异预览 / 性能护栏 / 变量与引用 / 动画升级 / 收藏与模板；lintfix 扩充颜色码/hideHud/签名级 lint/兼容模式）
- 历史：62 文件 845/845（v2.8.1）→ 76 文件 1019/1019（v2.10.0）→ 85 文件 1135/1135（v3.0.0）
- 真实服务端回归：Spigot 1.12.2 启动/停止、DragonCore 默认配置恢复、项目切换、SlotConfig 还原
- 真实客户端回归：Forge 1.12.2 离线直启、中文、自动进服、关闭进程
- wiki 结构化快照（v3.0.0）：core.anxidc.com 方法大全 15 页解析 130 个方法，与 KNOWN_METHODS 全量比对——wiki 收录项全部在列，缺的 27 个均为 0.5 节 ★ 更新日志来源项，与本审计结论一致

## 6. 建议执行顺序

1. ~~P0 回归：实时同步空数据保护、控制台历史、store 监听、DragonCore 默认配置。~~（已完成）
2. ~~P1 修复：`texture` 纯色、`match` 转义、SlotConfig 校验、Gui 清空确认。~~（2026-11-16 完成；剩 `sub_close`/`all` 版本核对需真机 2.6.2.9 实测）
3. P1 优化：~~差异化同步~~（已完成）、差异预览弹窗、客户端材质增量同步。
4. P2 更新：Wiki 结构化快照、多版本、版本历史、大项目 serverPayload 缓存。
