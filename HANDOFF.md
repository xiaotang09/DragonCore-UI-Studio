# 龙核UI编辑器 · DragonCore UI Studio 交接文档（HANDOFF）

> 本文件在「v3.0.0 超大更新」、2026-11-30 信息架构收尾与 2026-12-01 UI 美化后更新。
> 初版写出时间：2026-11-21；审计修复轮更新：2026-11-26；信息架构改版更新：2026-11-30；UI 美化与圆角图标更新：2026-12-01。当前程序版本 **v0.1beta**。git 仓库 main 分支。
> 2026-12-01 本轮已完成 UI 美化、圆角图标重生、12 组主题截图、全量测试、运行数据恢复核对与 slim/full 发布包重建；未提交 Git、未推送。

---

## 0. 一句话现状

当前已确认：**语法 102/102、runtime 161/161、真实 IPC 9/9、完整界面 1202/1202、真实五区外壳 39/39、构建 10/10**；主进程、构建、原子保存与 ZIP 测试全部通过，12 组主题截图、720px 布局、圆角图标、运行数据哈希核对与 slim/full 发布包核验完成。
v3.0.0 是超大更新：UPDATE_PLAN.md 的 M1/M2/M3 十二项全部落地 + 三大新功能（变量与引用管理器 / 动画编辑器大升级 / 模板库+组件收藏夹），16 个功能簇提交（详见第 4 节与 CHANGELOG.md）。
2026-11-25~26 完成全仓审计修复与六项后续优化，覆盖数据一致性、破坏性操作边界、保存可靠性、主进程安全、交互资源生命周期、原子保存、可复现构建与模块拆分；清单见 UPDATE_PLAN.md 第 0.1 节。专有游戏内视觉/交互验证项仍按第 6 节如实记录。
2026-11-30 完成“从能用变成好用”信息架构改版：五区工作区、统一顶栏、分类属性与设置、五步运行面板、空状态、720px 响应式与键盘焦点、导入/收藏/模板安全边界，以及双目标只读预检、全量备份、组合写入和失败回滚；运行与维护按钮补齐悬停说明，禁用状态也可查看。客户端 Java 输出已接入编辑器日志，服务端运行中也可部署并提示重载界面；Java 控制台显隐、实体拖拽缩放、品牌与图标、发布包数据排除均已完成并验收。

---

## 1. 项目基本信息

- 名称：龙核UI编辑器（DragonCore UI Studio），Minecraft DragonCore 插件的 Gui/*.yml 编辑器。
- 技术栈：Electron 33.2.0；渲染层是挂在 `window.DC` 上的纯 IIFE 模块，**无打包器**（file:// 直接可跑）。
- **已是 git 仓库**（2026-11-19 初始化，main 分支；`.gitignore` 排除 node_modules/dist/runtime-pack* 等）。改动请正常 commit；CI（.github/workflows/ci.yml）push 即跑 check+test。
- 版本来源：界面显示 `src/diagnostics.js` 的 `DC.VERSION='0.1beta'`；包版本 `package.json` / `package-lock.json` 为合法语义化版本 `0.1.0-beta`。
- 多视图：view-launcher / view-project / view-settings / #app 编辑器。
- 主进程入口 `main.js`；渲染层模块加载顺序见 `index.html` 尾部（新增 `src/audit.js`，在 app.js 之前）。
- 数据：IndexedDB 工作区 `dragoncore-projects`（DB_VER 5，`src/projectStore.js`）；全局素材库独立 IndexedDB；工程文件 `.dcproj` 是 ZIP。

### 关键文件地图（v3.0.0 新增模块加粗）
- **`src/io-lint.js`**（审计轮拆分：导入校验、表达式外层格式与纯色判定，`io.js` 通过 `DC.io.lint` 保持原接口）
- `lib/closeFlow.js`（关窗保存状态机，可注入窗口、对话框与定时器）
- `lib/officialLinks.js`（官方文档外链白名单与安全打开）
- `lib/zipJob.js`（流式 ZIP 任务，处理短写、重名、ZIP32 上限、同目标互斥和原子 rename）
- **`src/colorCodes.js`**（簇6：颜色码统一 normalize/strip/invalidCodes/toHtml）
- **`src/wiki-data.js`**（簇10：官方 wiki 130 方法离线快照 + 27 更新日志来源，lint 签名级与帮助页徽标的数据源）
- **`src/vars.js`**（簇14：变量与引用管理器——扫描/状态标记/跨界面重命名/lint）
- **`src/favorites.js`**（簇16：DC.favorites 组件收藏 + DC.uiTpl 界面模板库）
- **`lib/slotsMerge.js`**（簇8：SlotConfig 增量合并纯函数，CJS+渲染层双挂载，已在打包清单）
- **`src/runtime-main/sync.js`**（applyTextureSync 材质同步 + applyGuiSync 的 fullOld 留档）
- `src/anim.js`（**簇15 大改：EASE_LIB 15 种曲线库 / bezierVal·bezierExpr / 交互式时间轴 / 复制粘贴动画 / 用户预设**）
- `src/projectStore.js`（**DB_VER 5：fileHistory/favorites/animPresets/uiTemplates 四新 store + 文件历史/动画预设/收藏/模板 API**）
- `src/runtime.js`（**差异预览弹窗 / 文件历史 / 收藏 chips / 200MB 确认 / syncMode 下发**）
- `src/runtime-main/index.js`（**read-slot-config / restore-files IPC / clientVersion / oldsFull**）
- 测试：`tests/selftest.js`、`tests/suites/{project,render,settings,lintfix,syncdiff,perf,vars,anim2,fav}.js`、`tests/run-electron.js`、`tests/runtime.test.js`、`tests/zip-util.test.js`、`tests/main.test.js`、`tests/build.test.js`、`tests/project-persistence.test.js`、`tests/probe-runtime-compat.js`、`tests/check-syntax.js`
- `main.js`（主进程；backup-all / set-keymap IPC 沿用）
- `src/diagnostics.js`（错误收集，最先加载）
- `src/store.js`（撤销栈差量化：文档字符串池 + 脏标记 + invalidateDocPool）
- `src/io.js`（导出YAML/导入/打包/SlotConfig/lint 体检；**v3.0.0 lint 新增 4.6 未实测触发器 / 4.7 颜色码 / 4.8 hideHud / 4.9 签名级 / 4.10 变量引用 + docTextCache**）
- `src/audit.js`（跳转关系图 / 发布检查；**头部新增项目变量统计**）
- `src/schema.js`（**importJson 支持 {name, params} 结构化 + userMethods**）
- `src/project.js`（**默认设置页新增 兼容模式 / 参数检查 两个开关**）
- 其余模块（render / interact / inspector / launcher / settings / guides / help / findreplace / ops / batch 等）沿用 v2.10.0 地图；help.js 龙核教程新增「真机验证清单」章。

---

## 2. 必须遵守的约定（接手前必读）

1. **全程中文对话与显示**；英文术语/键名配中文括号说明。不用 emoji。
2. **URL 调用纪律**：联网工具的 URL 必须与任务目标一致；官方 wiki 用真实域名 `core.anxidc.com`，新教程 `q1c.gitbook.io/dragoncore-course`。抓取整页建议用子 agent 并发。
3. **git 已可用**：动手前确认工作区干净；每个功能簇一提交，测试绿了才提交。`git log` 可查本轮全部改动（2026-11-19 的 10 个提交）。
4. 官方示例素材有版权，仅供学习；应用数据全本地，不上传。
5. 导出守则、撤销栈约定、DC.modal 单实例等**代码陷阱全部仍适用**（旧 HANDOFF 第 7 节内容已并入本文件第 7 节，新增条目见下）。

---

## 3. 测试与构建命令 + 当前基线

```bash
cd "F:/龙之核心编辑器"
npm run check        # 语法检查：本轮已确认 102/102
npm test             # 全量测试：本轮已通过
npm run test:ui      # Electron UI 自测：完整界面 1202/1202、真实外壳 39/39、真实 IPC 9/9
npm run pack         # staging 构建，成功后才替换 dist/DragonCore UI Studio/
node tests/probe-runtime-compat.js  # 真实 DragonCore 2.6.2.9 / MC 1.12.2 隔离探针
node tests/probe-java-console.js     # 真实 Java 控制台显隐与日志来源探针
npm run release      # pack.js → dist/DragonCore UI Studio/ + slim/full ZIP
npx electron tests/theme-shot.js   # 主题视觉冒烟（.screenshots/g-theme-*.png）
```

- **当前基线（2026-12-01 UI 美化、圆角图标、数据保护复验后）**：runtime **161/161**、真实 IPC **9/9**、语法 **102/102**、完整界面 **1202/1202**、真实五区外壳 **39/39**、构建 **10/10** 已确认；主进程、原子保存与 ZIP 测试全部通过；12 组主题截图、圆角图标、运行数据 3189 个文件 SHA-256 全一致和 slim/full 发布包核验完成。
- **历史基线（2026-11-26 审计与优化轮后）**：UI **1143/1143**、runtime **131/131**、zip-util **12/12**、主进程 **13/13**、构建 **7/7**、原子保存 **5/5**；语法 94 全过。该结果只代表当时版本，不作为本轮完整 UI 或发布包已通过的证据。
- 本轮发布包冒烟（2026-11-30）：成品实际启动返回版本 `0.1beta`、五个工作区，`electronAPI.runtime.status()` 成功，未捕获渲染错误；使用隔离的临时 userData 与 `DC_RUNTIME_ROOT`，未写入用户数据。运行时 IPC 必须用 `getWindow()` 校验主窗口，不能引用主进程模块中不存在的 `win`。
- 真实 Java 控制台探针：隐藏模式使用 `javaw.exe` 且无控制台窗口；显示模式使用 `java.exe` 并出现独立 Windows Terminal 控制台；两种模式日志来源均为游戏文件，结果保存在 `.screenshots/java-console-probe.json`。
- 真机探针：使用真实 `runtime-pack/Server.zip`、`runtime-pack/client.zip`、Java 8 与 DragonCore 2.6.2.9 在临时目录隔离运行；`.screenshots/runtime-compat.json` 与两份日志保存结果，未改动用户现有 runtime-data。
- UI 套件新增 6 个：syncdiff（差异预览）、perf（性能护栏）、vars（变量）、anim2（动画升级）、fav（收藏与模板）+ lintfix 大幅扩充。
- UI runner 等 `document.title` 出现 `RESULT|CRASH`；RESULT 在输出最前面，用 grep 提取。
- 调试探针（复现专用，不进 CI）：`npx electron tests/probe-settings.js`（设置视图三症状）、`probe-actions.js`（动作插入链路）、`probe-import.js`（真实样例导入端到端）、`probe-bag2.js`（真实用户文件 背包2.yml 端到端 + 双画布截图）、`probe-pack.js --allow-multi-instance`（材质包补缺全流程端到端：真实 IPC + 仿真材质包，注意探针自身是主进程，要自己 register lib/packAssets 的 IPC）。probe 页 = selftest.html 壳换 run 脚本；真实用户 yml 放 tests/fixtures/。
- 已知偶发（非必现，出现重跑即可）：冷启动时「画布渲染组件数匹配」在渲染完成前断言（有 3s 轮询）；素材切片断言在 IndexedDB 慢时抖动。

---

## 4. 本轮已完成

### 信息架构改版（2026-11-30，已验收）

- **工作区五区**：设计 / 资源 / 逻辑与数据 / 运行测试 / 检查与发布；统一顶栏提供面包屑、保存状态、命令搜索（Ctrl+K）与上下文操作。
- **属性与设置**：属性面板分为布局 / 外观 / 交互 / 动画 / 高级；项目设置八页签按共享数据 / 共享规则 / 项目 / 资源分组；编辑器设置仅本机生效。
- **运行与空状态**：运行面板五步流程，危险维护操作默认折叠；无配置文件时提供引导空状态；补齐 720px 响应式与键盘焦点。
- **安全与部署**：导入 / 收藏 / 模板数据边界校验与安全 DOM；部署双目标只读预检、全量备份、组合写入、失败回滚，配置阶段失败也会回滚。
- **验收状态**：runtime **161/161**、真实 IPC **9/9**、语法 **102/102**、完整界面 **1202/1202**、真实五区外壳 **39/39**、构建 **10/10** 已确认；12 组主题截图、运行数据哈希核对与 slim/full 发布包核验完成。本轮未提交 Git、未推送。
- **复核修复**：部署历史函数名、原子写入失败保留旧文件、配置回滚文件/目录互换与空目录恢复、外部修改保护、720px 工具栏可滚动，均已补回归测试。
- **真实 IPC 二进制修复**：`contextBridge` 会把 `Uint8Array` 克隆成数字键对象，旧同步边界使用 `String()` 导致 YAML 写成逗号字节列表；现由 `runtime-main/util.js` 统一严格解码，同步、部署、恢复共用，并新增真实 Electron 通道回归。现有 6 个损坏 YAML 与 2 条文件历史已恢复，原件已备份。
- **实时同步缺陷修复**：属性面板与画布拖拽使用 `liveprop` 事件，原同步监听和 YAML 缓存均未处理该事件；现两端同步补齐，真实外壳回归确认修改后的配置会进入同步 payload。共享服务端镜像失败会返回失败清单，不再误报成功。
- **运行中部署与客户端日志**：部署 IPC 移除运行中硬拦截，仍保留双目标预检、备份、原子写入与回滚，并在完成后提示「重载界面」；客户端直启捕获 stdout/stderr（标准输出/错误输出）实时追加到「客户端日志」，外部启动器路径会登记并轮询对应 `latest.log`；清空操作同步清理主进程内存缓冲或推进文件读取偏移，并由渲染层代次校验丢弃清空前发出的旧请求。

### 品牌、交互与发布安全收尾（2026-11-30，已验收）

- **品牌与版本**：中文名「龙核UI编辑器」、英文名「DragonCore UI Studio」，界面版本 `0.1beta`，包版本 `0.1.0-beta`；EXE ProductName、FileDescription、CompanyName、OriginalFilename 与版本信息已核验。
- **应用图标**：用户原图只读复制为 `build/icon-source.png`，由 `build/make-icon.js` 生成 16/24/32/48/64/128/256 像素 PNG 与 ICO；EXE 中七个图标像素资源与生成图标逐项 SHA-256 一致。
- **Java 控制台显隐**：运行面板可切换显示/隐藏；隐藏模式使用 `javaw.exe` 且无控制台窗口，显示模式通过 PowerShell `Start-Process` 创建独立控制台；两种模式都继续从游戏文件读取日志。真实 Java 8 探针通过。
- **实体缩放**：实体组件支持鼠标拖拽调整大小，按官方 `scale` 字段等比缩放，保持脚底锚点与水平中心；回归测试覆盖角点与侧边缩放。
- **发布数据保护**：`build/make-zip.js` 统一排除 `runtime-data`，slim 另排除 `runtime-pack`；`build/pack.js` 安装脚本改用 `robocopy /XD runtime-data`，不再删除旧安装目录中的运行数据。
- **发布包核验**：slim 92 个条目、full 94 个条目；CRC32、路径安全、条目清单与源文件 SHA-256 全部通过，均不含 `runtime-data`。旧成品 `runtime-data` 已复制到新成品并逐文件核对一致。

### 官方规则编辑优化（2026-11-30，已验收）

- **规则提示**：`src/schema.js` 的 `RULES` 统一描述刷新时机、显示变换、HUD/文本框适用性、数值范围与界面文件名；`src/inspector.js` 以可聚焦徽标呈现，保留字段标签拖拽和滚轮调值。
- **发布检查**：`src/io-lint.js` 新增 `priority`、`currentItemSize`、拖动距离、`chatOpen/chatClose`、`textChange` 与 `.yml/.yaml` 扩展名检查；动态表达式跳过静态数值判断，`hideHud` 提醒去重。
- **帮助与入口**：`src/help.js` 新增「官方规则」页，命令面板可直达；校正 `*`/`/`、显示变换、变量生命周期、实体引用和 `allowMove` 等官方语义。
- **外链边界**：`lib/officialLinks.js` 只接受 HTTPS 的 `core.anxidc.com` 与 `q1c.gitbook.io` 精确主机，`main.js` 的新窗口与菜单统一复用。
- **真实样本**：`tests/fixtures/背包2.yml` 导入 73 个组件，`match=GuiInventory`，官方规则提醒为 0；编辑表达式后导出、回读、再次导出长度稳定为 8980 字节，规则仍通过。
- **验证**：完整界面 **1197/1197**、真实五区外壳 **30/30**、真实 IPC **9/9**、主进程 **16/16**、语法 **100/100**，`npm test` 全绿。

### 全仓审计修复（2026-11-25~26，未发布）

- P0：修复实例重置目录穿越、材质清空误删、运行包类型穿越、运行时 IPC 信任校验与配置路径伪造。
- P1：修复删除界面后的工程索引残留、撤销/重做/历史跳转不保存、保存期间新编辑被误标、切项目保存失败、关窗强关丢数据、ZIP 并发/短写/重名/格式上限、备份覆盖、服务端异步启动误报、监听器与裁剪资源泄漏。
- P2：统一图层搜索、素材删除后画布刷新、运行配置连续保存与项目刷新的异步响应隔离。
- 详细任务、验收点与六项优化清单见 `UPDATE_PLAN.md` 第 0.1 节；未提交 Git。

### 六项后续优化（2026-11-26，未发布）

- 主进程测试：ZIP 流式任务与关窗保存状态机拆成可注入依赖模块，失败写入、并发、短写、超时、重试、取消和强制关闭共 13 项通过。
- IndexedDB 原子保存：项目正文与元数据同一读写事务提交；6 项故障注入覆盖第二次写失败、事务中止、同步异常和模板回滚，失败时正文不提交且保持脏状态。
- 静默失败可观测化：素材/项目存储错误进入诊断；Gui 与材质同步分别返回 `failed` 清单，状态行、差异弹窗与清空操作明确显示失败。
- 构建可复现性：ZIP 文件排序与固定 UTC（协调世界时）时间、SOURCE_DATE_EPOCH（源码时间戳）边界校验、短写处理、原子替换；pack 使用暂存目录，失败保留或回滚旧产物。
- 模块拆分：`src/io-lint.js` 承接校验与表达式格式规则，`io.js` 保持 `DC.io.lint` 原接口，界面回归 1143/1143。
- 文件历史稳定性：同毫秒连续留档增加持久化 `seq`（序号），读取与淘汰统一按时间、序号、标识排序，避免最新版本误判。

### v3.0.0（2026-11-21，超大更新：路线图全量 + 三大新功能，16 簇提交）

按簇逐条提交（git log 可查），完整清单见 CHANGELOG.md v3.0.0 节。概要：
- **M1 同步部署闭环**：簇1 材质实时同步收尾（applyTextureSync 单测 + 200MB 确认）；簇2 同步差异预览弹窗（行级 diff）；簇3 部署记录增强（大小/新更标记/打开备份目录）；簇4 修 syncMode 未进 payload 的断链 bug。
- **M2 校验与性能**：簇5 sub_close/all 代码侧准备（lint 提醒 + 兼容模式开关 + 帮助页真机清单）；簇6 colorCodes.js 颜色码统一；簇7 hideHud HUD 文件候选 + lint；簇8 SlotConfig 增量合并助手（lib/slotsMerge.js + 白名单 IPC）；簇9 serverPayload 缓存 + 200×50 护栏。
- **M3 结构化与多版本**：簇10 wiki-data.js 快照（130 方法）+ 签名级 lint + 帮助页徽标 + URL diff；簇11 clientMcVersion + 非 1.12.2 提示；簇12 文件历史（gzip 留档 + 单文件恢复 + restore-files IPC）；簇13 控制台收藏 chips + 历史搜索。
- **新功能**：簇14 变量与引用管理器（src/vars.js）；簇15 动画编辑器大升级（15 种曲线库 + 自定义贝塞尔 + 拖拽关键帧时间轴 + 用户预设 + 复制粘贴动画）；簇16 模板库 + 组件收藏夹（src/favorites.js，.dcui.json / .json 分享）。
- **顺手修的根因**：测试套件清理改用 deleteConfig（p.order 共享引用被手动 filter 绕过会在下次 createConfig 复活悬空 id）；selftest 崩溃时转储 order/docs 差异。

### v2.10.0（2026-11-20，用户实测反馈修复，7 簇提交）

- **簇A 设置视图状态机**：CSS 根因修复（打开 block→flex 不滚动、关闭 .set-view 永久可见=一半一半关不掉）；settings.abort()（外部切视图自动中止）；launcher.setView 清 view-settings；Esc 链 isOpen 判断。回归 9 项。
- **簇B 导入链路**：yaml.js Tab 缩进 + BOM + 丢行告警（DC.YAML.lastWarnings）；evalNumCheck（界面变量/全局变量/局部变量/$xxx 识别 + 求不出值亮蓝?角标）；导入分辨率向导 canvasWizardPrompt（四个入口接入，写入 d.canvas）；导入体检 importReport；matchCustom 保留；对齐分布接 shiftExpr 表达式保护。回归 14 项。
- **簇C 动作面板**：添加动作引导弹窗（addActionDialog）；未知动作键防丢；常用 chips 收敛共享；空脚本提示；删 setCompDialog 二合一；**顺带修真 bug：render() 延迟重建只在同一组件生效**（打字时切组件面板停留旧组件会改错对象）。回归 7 项。
- **簇D 颜色体系**：openHsvPicker 加 EyeDropper 屏幕取色；贴图字段「纯色」入口；assets.isColor 0-255 校验；多选颜色调色盘；修主题色板 mcRgb 非法 CSS bug。回归 11 项。
- **簇E 作者信息**：设置/帮助「关于」加 作者 xiaotang09 / AI 辅助开发 / 三个 QQ 群点击复制。
- **簇F 内置教程**：help.js 新增「使用教程」6 章 +「龙核教程」7 章（TUT_CHAPTERS / DC_CHAPTERS，tutPage 渲染 + 目录锚点跳转），帮助分页 8→10。
- **簇G 视觉打磨**：focus-visible 焦点环、按钮按压反馈、模态柔影、::selection、prefers-reduced-motion；测试壳 docbar-info 归位 #app。theme-shot 四主题截图核验。
- 详细清单见 CHANGELOG.md v2.10.0 节。

### v2.9.0（2026-11-19，30 项，按簇）

### 第一簇 · C7+U2 查找替换（提交 c1a8170）
- findreplace.js 重写：文本/tip/组件名/identifier/全部属性（含表达式）五类范围 + 区分大小写；Ctrl+F 顶部浮动查找条（Esc 关、Enter 查找、范围即改即查）；改名走 uniqueNameIn + remapRefs 同步表达式引用；旧工具卡片改为入口按钮。

### 第二簇 · C1+C2+C3 属性输入链（提交 8c91bf8）
- inspector.js：`bindScrub`（字段标签按住左右拖 ±1/Shift±10，scale/alpha 0.05 步进；表达式自动禁用）+ 滚轮调值；表达式字段「ƒ」角标点击转当前数值（evalNum，失败 toast）。
- interact.js：Alt+左键拖组件 = 拖出副本（惰性复制：移动 >2px 才复制；duplicate +10 偏移归零；复制后起点重锚防画布滚动导致位移虚增）；Alt 平移移除（平移 = 中键/空格）。
- 坑：`store.duplicate` 会递归复制后代，必须传原始选区而非 movingSet（后者含后代，会双重复制）。

### 第三簇 · 操作批量（提交 09837b0）
- C4 Alt+悬停间距测量（红线双标注，重叠时退化为中心差）；C5 Tab/Shift+Tab 顶层循环选中；C8 Ctrl+Tab/Ctrl+Shift+Tab 切配置 + 标签中键关闭（**用 addEventListener('auxclick')，onauxclick 属性不触发**）；C9 缩放到选中（render.zoomToSel，**store.selected() 返回组件对象不是 id**）；C10 标尺拖出参考线（顶部标尺→竖线、左侧→横线）；C11 参考线右键「输入位置…」；C12 预览模式点击组件 toast 动作去向（打开GUI/HUD 解析）；C13 操作历史从模态改为右侧停靠面板（store.listen('history') 实时刷新）；V4 右键「生成槽位网格」滚动+闪烁定位。

### 第四簇 · 画布（提交 174f5f5）
- V1 多选整体虚线包围盒 + 尺寸标注（refreshSelection 内维护）；V2 悬停「名称 · 类型 · 宽×高」浮签（单选自身不显示）；V3 空文本/缺图组件左上角黄角标，点击 toast 说明（buildInner 记 `inner.__issue`）；O2 等间距分布（≥3 个顶层组件、包围盒首尾间均分、表达式/重叠保护、多选右键入口）。
- 坑：stage-guides 层会被 drawGuides 清空重建，浮动元素必须用 isConnected 检查懒重建。

### 第五簇 · UI（提交略）
- U3 画布工具栏拆组（网格吸附/滚轮一组、缩放一组、「模拟」组独立）；U4 状态栏加 选中组件 x,y·宽×高 快读 + 画布尺寸；U5 画布顶行组件标签贴顶时翻转到下方（.comp-label.flip）；C6 属性分区折叠记忆（localStorage dcstudio.insp.*）+ 面板头部属性筛选框（render 末尾重放过滤）。

### 第六簇 · U1 动画时间轴停靠（提交 7d8c25e）
- anim.js open()：模态改为插入 `.canvas-area` 底部的 `.anim-dock`（flex 布局自动压缩画布），Esc/✕ 关闭（app.js Escape 链最先调 DC.anim.closeDock()），独立预览入口保留。测试选择器从 `.modal-root .modal` 改为 `.anim-dock`。

### 第七簇 · N 系功能
- N3 快照对比 + 部分回滚（提交）：projectStore.readSnapshotData/diffSnapshot（组件级 6 类差异，**空值键归一化**防 hideHud/funcExtra 误报）/applyPartialRollback；快照面板「对比并部分恢复」勾选恢复。
- N2+N4 audit.js 新模块（提交）：scanJumpGraph（动作/文本/表达式扫 打开GUI/HUD，死链 + 可达性 BFS + 孤儿提示）、jumpGraphDialog（按来源分组、点击跳转、目标直达）、scanPapi（%var% 清单 + ecloud 安装提示）、releaseWizard（全项目 lint 汇总 + 部署说明生成 + 复制/保存txt）；顶栏「发布检查」+ 工具卡片 + cmdk。
- N1 图集切片器（提交）：素材右键「图集切片…」行列等分、网格预览、每片 put 入库（原名_r行c列.png）。

### 第八簇 · O3/O5（提交 2c5f56f）
- O3 参考图：透明度 25/55/80 三档（S.refOpacity + prefs 持久化）+ 右键「粘贴截图为参考图」（clipboard.read → assets.put 参考图/截图_*.png）。
- O5 备份全部项目：main.js `backup-all` IPC（选文件夹 + 文件名白名单写盘）+ preload backupAll + 工具卡片「备份全部项目…」（逐项目 buildProjectFiles → makeZip → base64 传输）。

### 第九簇 · O4 快捷键自定义（提交 eb900f1）
- app.js：KEYDEFS（22 个动作）+ comboStr/hitKey 解析器；快捷键链全部改为 hitKey（含 Ctrl+Tab/预览/删除等）；prefs.keymap 变更即 keymapSync → 主进程。
- main.js：settings.keymap + `set-keymap` IPC + buildMenu 的 kmAccel（菜单加速器仅展示，实际按键由渲染层解析）。
- settings.js：快捷键分区 22 行可重映射（window 捕获阶段一次性采集、**冲突检测**、重置恢复默认）。

### 第十簇 · O1 撤销栈差量化（提交 d194614）
- store.js：历史条目从「整项目 JSON 字符串」改为 `{docs:{id:文档序列化串},order,active,sel,shared}` 对象；**文档字符串池**（docPool）+ 脏标记（transaction 全标脏、活动文档恒重序列化）；未变更文档跨快照共享同一字符串引用；去重按逐文档引用比对；体积按唯一串字节统计；restore 双格式兼容（旧整包串也能吃）。
- **sharedOfProject 必须深克隆**（JSON 往返）——否则活数组引用会让后续改动「改写」所有历史条目（本项目唯一一次真回归，已修并验证）。
- 所有外部直接替换 `S.docs` 的位置（app/launcher/projectStore 共 16 处）插入 `DC.store.invalidateDocPool()`；store 暴露 invalidateDocPool。
- findreplace 跨界面写入改为 store.transaction 包裹（脏标记依赖）。
- 收益：大项目撤销内存约等于「变更文档」而非 150 × 全项目；拖拽热路径不再整包序列化。

### 其他
- 版本 2.8.1 → **2.9.0**（package.json + diagnostics.js）；dist 已重新构建 slim/full 并冒烟。
- U6 主题验收：12 主题组合截图存 `.screenshots/theme-*.png`（--smoke --eval 用 prefs.set 切主题；**eval 必须包 IIFE，executeJavaScript 顶层 return 非法**），抽查对比度正常。
- E3 分发包冒烟：2.9.0 slim/full 构建成功，打包 exe --smoke 启动无错。
- 测试环境加固：selftest 启动渲染等待轮询；「按钮冒烟」后复位查找条/历史面板；selftest.html 补 stage-ruler/stage-refs/状态栏新 span。
- 冒烟调试项目（MS2/MS3/冒烟撤销）已从用户项目列表清理。

---

## 5. wiki 对照结论（2026-11-19 全量复核）

- 老 wiki 15 个方法页 131 个方法逐一核对：`KNOWN_METHODS` 全收录、无拼写错误（组件 8/容器 5/物品 6/消息 6/游戏 5/鼠标 8/发包 2/变量 5/玩家 13/界面 17/文本 13/时间 3/Yaml 3/数学 27/其他 10）。
- 界面属性（hideHud 21 枚举 + import）、Functions 8 项、actions 16 项、组件字段、三元 `(条件)?{...}:0`、组件引用算术、SlotConfig limit 五前缀（lorecontains|/lore|/permission|/skin|/emptyslot|）全部一致。
- **actions.all 新教程站按钮页有记载**（此前存疑项之一确认）；`Functions.sub_close` 仍仅更新日志来源，需真机验证。
- 结论：**生成的指令/配置无需修改**。详见 WIKI_AUDIT.md 追加节。

---

## 6. 剩余待办（发布验收、架构优化与真机项）

1. **2026-11-30 信息架构、品牌与发布安全收尾：已完成**。全量测试、真实样本、真实 Java 控制台探针、720px 布局和 slim/full 发布包核验均已通过；发布产物在本地 `dist/`，本轮未提交 Git、未推送。
2. 六项架构优化均已完成并通过回归；完成标准与落地内容见 `UPDATE_PLAN.md` 第 0.1 节。
3. 游戏内实机验证（步骤已写进 帮助 → 龙核教程 →「真机验证记录与待实测项」章节）：
   - 已通过：DragonCore 2.6.2.9 / Minecraft 1.12.2 Forge 隔离环境下，服务端就绪、客户端启动计划、DCAutoJoin 自动进服、玩家登录、服务端消息到达客户端、`/core reload` 输出“重载配置文件完成”；
   - 待实测：`Functions.sub_close` / `actions.all` 在 2.6.2.9 的触发结果、clipPath × GUI Scale 裁剪、foreach 预览 {data} 刷新；触发正常继续用，不触发/报错则项目设置开「兼容模式」导出阻断；
   - 待实测：材质实时同步按 O+P 重载生效；文件历史恢复/差异预览/合并到服务端 SlotConfig 各走一遍真数据。
4. 本轮 slim/full 发布包已完成完整性、源码一致性、用户数据排除和隔离启动核验。游戏内视觉与交互仍按帮助页清单走查；本轮未把桌面自动化冒充游戏内实测。

---

## 7. 关键代码约定 / 陷阱（含旧版全部条目 + 本轮新增）

1. **导出守规则**：io.js orderedProps 会导出任何未知 c.p 键；编辑器专用状态放组件顶层（c.pos/c.anim/c.masterId）或标 `f.editor`。
2. **撤销栈约定（O1 后）**：`pushHistory` 捕获改动后状态；先改后 push。**文档池跨快照共享字符串引用**——凡直接改非活动文档、或整体替换 `S.docs`，必须走 store.transaction 或调 `DC.store.invalidateDocPool()`，否则撤销栈串内容过期。`store.selected()` 返回组件对象（不是 id）。
3. store.transaction/setProps/patchComp 会 emit('all') 重建属性面板——实时拖动 picker 里别用。
4. **store.undo/redo/gotoHistory 会重建 S.docs（JSON.parse 新对象）**——旧引用全部失效，必须 `DC.projects.docById(id)` 取活引用（套件里踩过两次）。
5. DC.modal 单实例；close 有动画，重开间隔 ≥40ms。DC.anim.open() 需要选中组件；动画编辑器现在是 `.anim-dock` 不是模态。
6. R.draw() 清 valCache；滚动/裁剪预览靠 `S.scroll[c.id+'|distanceX/Y']`。
7. DragonCore 无「项目常量」概念：导出时解析字面量或绑定 方法.取变量。
8. 表达式：`方法.xxx`；组件引用 `名.x/y/width/height/distanceX/distanceY`；三元 `(条件)?{真}:{假}`；§ 颜色码；动画 T = `方法.取界面存活时间`。
9. 主进程安全：contextIsolation、无 nodeIntegration、协议白名单、导航守卫、ZIP 炸弹防护、cmd 元字符过滤、启动并发锁（批次1-4 建立的本轮未动）。
10. **executeJavaScript/--eval 顶层 return 非法**：一律包 IIFE。
11. **onauxclick 属性不响应合成事件**：用 addEventListener('auxclick')。
12. stage-guides 层每帧清空重建：挂在里面的浮动元素用 isConnected 懒重建。
13. smoke --eval 会往真实 userData 写数据：建过的调试项目记得删（本轮 MS2/MS3/冒烟撤销已清）。
14. 测试跑前不要开用户版应用（单实例锁 + IndexedDB 竞争会导致偶发断言抖动）。
15. **设置视图显隐只由 `body.view-settings` + `.app-view` 控制**（v2.10.0 簇A）：不要再给 `#view-settings.set-view` 写 display——两条规则互相压制就是「一半一半/关不掉」那个 P0 的根因。外部切视图必须经 launcher.setView（它会调 settings.abort()）。
16. **inspector.render() 的延迟重建只在同一组件重渲染时生效**（簇C）：选中组件变化必须立即重建，否则聚焦字段时切组件面板停留旧组件、编辑写错对象。新代码不要绕过 render() 直接改面板。
17. **render.evalNumCheck 的 evalUnresolved 是模块级标志**：调用后必须立即读返回值，中间不能穿插其它 evalNum 调用。
18. **assets.isColor 有 0-255 范围校验**（簇D）：`256,999,999` 这类越界值不再按纯色渲染，会亮「缺图」角标——导入体检里也会提示。
19. **DC.YAML.parse 的告警在 DC.YAML.lastWarnings**（簇B）：parse 后立刻读，下次 parse 会清空；导入体检用它向用户展示 Tab/丢行等解析问题。
20. **projectStore 的 S.order 与 p.order 共享同一数组引用**（createConfig/open 都会 `S.order = p.order`）：测试/代码里删文档必须走 `DC.projects.deleteConfig`（它同步维护 p.order）——手动 `delete S.docs[id] + S.order.filter(...)` 只改了副本，p.order 残留的悬空 id 会在下一次 createConfig 时「复活」（踩实过：崩溃在 pasteStyle 的 renderDocTabs，转储确认 stale id）。套件清理一律 deleteConfig。
21. **docTextCache（io.js serverPayload 缓存）靠 store 的 doc/all/restore 事件失效**：绕过 store 事件的直接改动不会触发同步（同步本身靠同款事件驱动），但也别在绕过事件的改动后直接取 payload 对比内容。
22. **anim.js EASE_LIB 的导出表达式约定**：所有 easeExpr 返回值整体加括号（或 '0'）；新增曲线必须同时给 f（采样）与 e（表达式），并用「表达式数值求值 vs 采样」对照测试锁住一致性（bounce 常量要 9 位小数）。
23. **变量扫描/重命名（vars.js）有缓存**：store doc/all/restore 事件失效；重命名的引号实参替换只认 设置变量值/取变量/取变量值/删除变量/更新变量值 五个方法的括号内（引号感知配对扫描），非变量方法的展示文本不会被误改——扩方法白名单记得同步 VAR_FN。
24. **IndexedDB 自增类记录的 id 要带随机后缀**：同毫秒连续写入会撞 Date.now() 主键被覆盖（文件历史踩过）。
25. **新加渲染层模块记得三处**：index.html、tests/selftest.html 的 script 标签（顺序：schema → wiki-data → store → … → favorites/vars → colorCodes → render）；新 lib/ CJS 模块进 build/pack.js 的 lib 目录清单（整目录复制，无需逐个加）。

---

## 8. 建议执行顺序（接手后）

1. 本轮实现、测试与发布包核验已完成；基线为语法 **102/102**、runtime **161/161**、完整界面 **1202/1202**、真实五区外壳 **39/39**、真实 IPC **9/9**、构建 **10/10**；12 组主题截图、运行数据 3189 文件哈希与圆角图标已核验。
2. 后续改动需重新执行 `npm test`、`npm run release` 和成品冒烟，不能沿用本轮结果。
3. 需要提交或推送时先确认用户授权；本轮未提交 Git、未推送。
4. 游戏内专有写法、视觉与材质重载验证仍按第 6 节逐项记录，不用既有通过项代替本轮发布包验收。
