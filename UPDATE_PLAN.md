# 龙核UI编辑器 · 下一步更新计划

> **✅ 本计划已全部完成（2026-11-21，v3.0.0）**：M1/M2/M3 全部 12 项落地（1.1/1.2/1.3/1.4、2.1~2.5、3.1~3.4），另追加三大新功能（变量与引用管理器 / 动画编辑器大升级 / 模板库+组件收藏夹）。逐项实现与提交记录见 CHANGELOG.md v3.0.0 节与 git log；遗留决策点的默认处理方式也记录在 CHANGELOG。第 6 节决策点①的真机结论回来后按 HANDOFF 第 6 节指引切换。
> **2026-11-30 追加**：v3.0.0“从能用变成好用”信息架构改版与官方规则编辑优化已实现并通过全量测试、真实样本验收和 slim/full 发布包核验，详见第 0.2、0.3 节。
> **2026-12-01 UI 美化与圆角图标**：当前版本 `0.1beta`，已完成线性 SVG 图标、统一设计令牌、项目中心 UI 工作台主视觉、五区工作区/设置/帮助/运行面板美化、应用图标自动倒圆角，以及 `runtime-data` 自动保留修复；最终基线为语法 102/102、界面 1202/1202、runtime 161/161、构建 10/10、外壳 39/39、真实 IPC 9/9。
> 生成时间：2026-11-16。基线版本 **v2.8.1**（上轮修复：texture 纯色悬浮层、match 转义 + yaml.js 单遍转义修复、SlotConfig 规则校验、清空服务端 Gui 按钮、实时同步差异化写入）。
> 测试基线：语法 62 文件 / zip-util 8/8 / runtime 86/86 / Electron UI 845/845，0 FAIL。
> 本文件是下一轮开发的任务分解，按「同步部署闭环 → 校验与性能 → 结构化与多版本」三个里程碑排序。每项都标注了代码锚点（函数名，行号会漂移不写死）、验收标准和测试要求。来源：WIKI_AUDIT.md 遗留项 + 上轮实现中发现的延伸点。

---

## 0.1 2026-11-25~26 全仓审计修复轮（未发布）

本轮按“数据正确性 → 破坏性操作边界 → 保存可靠性 → 资源生命周期 → 交互一致性”执行。以下 P0/P1 项均已落地；P2 项作为后续优化保留，不阻塞当前修复。

### 已修复任务清单

| 优先级 | 任务 | 修复内容 | 主要验收点 |
|---|---|---|---|
| P0 | 重置实例目录穿越 | 项目标识拒绝点号段与保留名，删除前再次验证目标位于 `runtime-data/projects` 内 | `..`、`.`、`CON` 不得指向运行库根目录 |
| P0 | 材质清空误删 | 材质目录只取当前项目已绑定配置；清空时保留本次清单内文件与目录；拒绝符号链接越界 | 清单外文件可清理，清单内文件必须保留 |
| P0 | 运行包类型穿越 | `importPackage` 只接受 `server` / `client` | 非法 `kind` 直接返回失败 |
| P0 | 运行时 IPC 信任边界 | 通过 `getWindow()` 校验应用主窗口的主框架 `file://` 页面；配置字段白名单；可执行文件与目录须来自选择器、检测结果或既有配置 | 合法主窗口可调用；外部页面与伪造路径不得调用运行时接口 |
| P1 | 删除界面索引不一致 | `store.removeDoc` 同步维护项目 `docs/order/lastDocId`，并触发自动保存 | 删除后工程索引无悬空标识，不影响后续新建界面 |
| P1 | 撤销/重做不落盘 | 撤销、重做、历史跳转统一标记脏并触发自动保存；恢复时同步项目文档引用 | 三种历史操作均触发保存 |
| P1 | 保存期间状态污染 | 保存记录修订号；保存中发生编辑则保持未保存状态；切项目保存失败时中止切换并提示 | 慢速保存期间的新编辑不会被误标为已保存 |
| P1 | 关窗三秒强关 | 保存完成回执改为状态机；超时提供重试、取消、明确强制关闭三项选择，不再自动强关 | 保存失败时窗口保持打开，不静默丢数据 |
| P1 | ZIP 流式写盘 | 临时文件按任务隔离；同目标导出互斥；检查重名、条目数与 ZIP32 上限；完整写入；失败立即清理 | 不产生交叉写坏或半成品残留 |
| P1 | 全项目备份覆盖 | 允许空格文件名；拒绝点号段、保留名、非法 Base64 与非 ZIP 工程；大小写重名自动加序号且独占创建 | 同名备份不覆盖，非法数据不落盘 |
| P1 | 服务端启动误报成功 | 等待子进程 `spawn` 事件后再返回成功，异步启动错误返回失败 | 不存在的启动程序返回 `ok:false` |
| P1 | 快捷键菜单错位 | 移除快捷键正则中的控制字符，统一 `Ctrl+` 显示转换并过滤非法键位 | 菜单显示与渲染层键位一致 |
| P1 | 监听器重复与泄漏 | 运行时、诊断、操作历史初始化幂等；退订函数安全释放；事件回调异常不再中断其它监听器 | 重复打开面板或初始化不叠加处理函数 |
| P1 | 属性面板资源残留 | 重建时断开 ResizeObserver；裁剪覆盖层、键盘与指针监听完整清理；支持 `pointercancel` | 切换组件后旧裁剪与拖拽不再修改组件 |
| P1 | 画布拖拽状态残留 | 窗口失焦结束拖拽、框选与空格平移；锁定/冻结组件禁止手柄缩放 | 返回窗口后不会继续移动旧组件 |
| P1 | 异步图片导入错文档 | 导入前记录文档，完成后仅加入原文档 | 大图导入期间切界面不会投错位置 |
| P2 | 图层搜索规则不一致 | 列表、定位、画布高亮共用匹配器，支持 `type:` 与 `#`；清空搜索同步清除高亮 | 三种入口结果一致 |
| P2 | 素材删除画布不同步 | 卡片删除成功后立即重绘画布 | 画布不再显示已删除素材 |
| P2 | 运行配置异步串扰 | 配置保存失败回滚；连续保存与项目刷新分别使用递增令牌，旧响应不得覆盖新状态 | 快速切项目或连续保存后状态一致 |

### 本轮验证结果（2026-11-26）

- `npm run check`：94 个 JavaScript 文件语法检查全部通过。
- `npm test`：ZIP 工具 12/12、主进程共享模块 13/13、构建模块 7/7、IndexedDB 原子保存 9/9、运行时 131/131、Electron 界面 1143/1143，0 FAIL。
- `git diff --check`：通过。
- `npm run pack`：已用 staging（暂存目录）构建，成功后才替换正式目录；运行库复制失败或目录切换失败会保留并回滚旧产物。
- 打包程序隔离冒烟：使用临时 userData（用户数据目录）启动 `dist/DragonCore Studio/DragonCore Studio.exe`，`runtime.status()` 成功，`runtime.resetInstance('..')` 返回“项目标识无效”，退出码 0。
- DragonCore 2.6.2.9 / Minecraft 1.12.2 隔离真机探针：`tests/probe-runtime-compat.js`，报告与日志保存在 `.screenshots/runtime-compat*`；基础链路结果见本节末尾。

### 后续优化任务清单（已全部推进）

| 优先级 | 任务 | 落地内容 | 状态 |
|---|---|---|---|
| P2 | 主进程自动化测试 | 抽出 `lib/zipJob.js` 与 `lib/closeFlow.js`，覆盖失败写入、短写、同目标并发、超时重试与强制关闭 | 完成，13/13 |
| P2 | IndexedDB 原子保存 | 项目原始记录与元数据放入同一 readwrite（读写）事务；请求失败、事务错误和中止统一拒绝并回滚 | 完成，故障注入 9/9 |
| P2 | 静默失败可观测化 | 素材与项目存储失败进入诊断；同步返回 Gui/材质失败清单，界面状态行、差异弹窗和清空操作均显示失败 | 完成，运行时 131/131 |
| P2 | 构建可复现性 | 固定 CI（持续集成）Action 与 Node 补丁版本；发布 ZIP 排序、固定时间戳、原子替换；构建失败保留旧产物 | 完成，构建测试 7/7 |
| P3 | 超大模块拆分 | 将导入校验与表达式格式规则迁到 `src/io-lint.js`，保持 IIFE（立即调用函数表达式）加载顺序 | 完成，界面 1143/1143 |
| P3 | 真机兼容验证 | 使用真实 Server.zip、client.zip、Java 8、DragonCore 2.6.2.9 和 DCAutoJoin 做隔离端到端探针 | 基础链路已验证；专有视觉/交互项记录为未执行，不伪造通过 |

### 真机兼容探针结论（2026-11-26）

- 版本：服务端 Spigot 1.12.2 + DragonCore 2.6.2.9；客户端 Forge 1.12.2 + DragonCore 2.6.2.9；Java 8u172。
- 已通过：服务端就绪、客户端启动计划、自动进服参数、DCAutoJoin 模组触发、服务端日志捕获、玩家实际登录、服务端消息到达客户端、`/core reload` 输出“重载配置文件完成”。探针总体 `ok: true`。
- 证据：`.screenshots/runtime-compat.json`、`.screenshots/runtime-compat-server.log`、`.screenshots/runtime-compat-client.log`。
- 未执行并明确标记：`Functions.sub_close`、`actions.all`、GUI Scale 下 `clipPath`、foreach `{data}` 刷新、材质同步后游戏内 O+P 重载。这些项目需要构造专有界面样本并观察游戏内交互/画面，当前探针没有将其伪装成通过；帮助页保留逐步操作清单。

---

## 0.2 2026-11-30 信息架构改版（已实现并验收）

本轮目标是把 v3.0.0 的工作区从“功能齐全”整理为“路径清楚、状态可见、危险操作有边界”。原有功能与历史计划保留，本节的验收状态以 2026-11-30 为准。

### 已实现范围

| 范围 | 落地内容 |
|---|---|
| 五区工作区 | 设计 / 资源 / 逻辑与数据 / 运行测试 / 检查与发布 |
| 统一导航 | 顶栏统一面包屑、保存状态、命令搜索（Ctrl+K）和上下文操作 |
| 属性面板 | 布局 / 外观 / 交互 / 动画 / 高级五分类 |
| 项目设置 | 八页签按共享数据 / 共享规则 / 项目 / 资源分组归类 |
| 编辑器设置 | 明确仅本机生效，不写入项目、不随项目分享 |
| 运行面板 | 五步流程；危险维护操作默认折叠 |
| 空状态与可用性 | 无配置文件时提供引导空状态；720px 响应式布局与键盘焦点可见 |
| 安全边界 | 导入 / 收藏 / 模板数据边界校验，不可信内容安全 DOM 渲染 |
| 部署安全 | 服务端与客户端双目标只读预检、全量备份、组合写入、失败回滚；配置阶段失败也回滚 |
| 真实 IPC 字节边界 | 统一严格解码 `contextBridge` 克隆的字节数据；Gui / SlotConfig / 材质 / 文件恢复不再字符串化二进制，非法数据显式拒绝 |

### 五区验收路径

1. **设计**：新建或打开配置文件，确认面包屑和保存状态可见；用命令搜索执行常用操作，在五类属性面板中修改组件并检查画布反馈。
2. **资源**：导入或选择贴图、字体，回到设计区绑定到组件，确认资源与设计入口可来回衔接。
3. **逻辑与数据**：检查动作、表达式、变量引用和共享数据/规则，项目设置按四组页签定位。
4. **运行测试**：按五步流程完成一次测试运行；确认危险维护操作默认收起，需要时才能展开。
5. **检查与发布**：先跑发布检查并处理问题，再进入部署；确认预检为只读、写入前有全量备份，失败时能够回滚。

### 本轮验证与发布收尾

- 已确认：runtime **147/147**、真实 IPC **9/9**、语法 **100/100**、完整界面 **1197/1197**、真实五区外壳 **30/30**；主进程、构建、原子保存与 ZIP 测试全部通过。
- 真实通道修复：Electron `contextBridge` 会把 `Uint8Array` 转成数字键对象，旧逻辑误用 `String()` 导致 Gui YAML 变成逗号字节列表；现统一严格解码，并恢复 6 个损坏文件与 2 条文件历史。
- 实时同步修复：属性面板与画布拖拽的 `liveprop` 事件现在会触发同步并使 YAML 缓存失效；共享服务端镜像失败进入诊断，不再误报已写入。
- 真实样本：官方背包 61 个组件导入导出回写哈希稳定；720×620 窗口无横向溢出。
- 发布包：`dist/DragonCore Studio` 与 slim/full ZIP 已重建并通过完整性、源码一致性和实际启动核验；成品运行接口正常且未捕获渲染错误。
- 本轮未提交 Git、未推送；发布产物保留在本地 `dist/`。

---

## 0.3 2026-11-30 官方规则编辑优化（已实现并验收）

本轮依据用户提供的官方 Gui 文档与官方首页，将可确定的规则变成编辑提示和发布检查，不重复堆叠字段，也不对动态内容做静态误报。

### 已实现范围

| 范围 | 落地内容 |
|---|---|
| 属性面板 | 刷新时机、显示变换、HUD/文本框适用性、数值范围、界面文件名等规则徽标；支持聚焦与读屏 |
| 发布检查 | `priority` 1～5 整数、`currentItemSize` ≤50、拖动距离上下界、触发器适用性、界面引用扩展名 |
| 帮助与命令 | 新增「官方规则」帮助页与命令面板入口，校正官方语义和变量生命周期 |
| 外链安全 | 仅允许 HTTPS 的两个官方精确主机，拒绝伪装主机、凭据、非标准端口与其他协议 |
| 真实样本 | 用户背包样本导入、编辑、导出、回读、再次导出稳定，官方规则检查无提醒 |
| 模拟一致性 | 预览 Escape 行为遵循 `allowEscClose`，避免重复监听绕过开关 |

### 验证结果

- `npm run check`：100 个文件全部通过。
- `npm test`：ZIP 工具 12/12、主进程 16/16、构建 7/7、原子保存 9/9、runtime 147/147、完整界面 1197/1197、真实五区外壳 30/30、真实 IPC 9/9。
- 真实 `背包2.yml`：73 个组件，`match=GuiInventory`，`priority=1`、`currentItemSize=16`，官方规则提醒为 0；往返导出长度 8980/8980 字节。
- 本轮未提交 Git、未推送。

---

## 0. 总览与节奏

| 里程碑 | 版本 | 主题 | 工作量预估 |
|---|---|---|---|
| M1 | v2.8.2 | 同步与部署闭环（材质实时同步、差异预览、部署记录、同步策略开关） | 2~3 个工作段 |
| M2 | v2.8.3 | 校验与 lint 深化 + 大项目性能 | 2 个工作段 |
| M3 | v2.9.0 | Wiki 结构化快照 + 多版本支持 + Gui/SlotConfig 版本历史 | 3 个工作段 |

实施节奏沿用既定约束：**propose → 用户选 → 统一实现 → 统一测试（`npm run check` + `npm test` 全绿）→ 构建分发（`npm run release`）**。探索性设计先给 2~3 个方案再动手。

---

## 1. M1 · v2.8.2 同步与部署闭环

### 1.1 客户端材质实时同步（audit #11，P1，本里程碑核心）

**现状**：实时同步（`runtime.js` `syncLive` → IPC `runtime:sync-project` → `runtime-main/index.js` `syncProject`）只写服务端 Gui + SlotConfig；客户端 `resourcepacks/DragonCore`（或版本隔离 `versions/<版本>/resourcepacks/DragonCore`）只能靠「部署当前项目」手动推。

**方案**：
1. 渲染层（`runtime.js` `syncLive`）：payload 增加可选字段 `clientTextures`：
   ```js
   payload.clientTextures = {
     enabled: <项目设置开关，默认关>,
     dir: st.cfg.textureDir,          // 已绑定的客户端龙核材质目录
     files: [{ rel: 'bag/图标.png', data: <ArrayBuffer> }, ...]
   };
   ```
   文件清单从项目素材收集：`DC.io.usedTextures()`（画布引用的贴图）∩ `DC.assets.listFor(projectId)`（项目实际拥有的素材），rel 用素材 path。字体（ttf/otf）一并带上（DragonCore 字体也放材质目录）。
2. 主进程（`index.js` `syncProject`）：新增 `clientTextures` 分支——校验 `dir` 存在且是目录、`rel` 走 `deploy.js` 的 `safeRel` 防路径越界、逐文件用 `sync.js` `fileChanged` 比较后 `writeFileAtomic`；返回 `{written, skipped, removed}`（removed：清单外清理，**默认不做**，只在 `clear:true` 时清，与 Gui 同语义防误删）。
3. 大文件保护：单文件 > 20MB 跳过并在返回值里给 `tooLarge` 列表；整包 > 200MB 时弹出一次性 confirm（渲染层 intercept）。
4. 提示重载：写完在运行库面板 syncLine 追加「材质已同步 n 个，游戏内按 O+P 重载材质后生效」；**不做自动 reload**（沿用「刷不刷新由玩家决定」的既定约束）。
5. 开关放项目设置（`project.js` 项目共享层 `settings`）：`clientTextureSync: true/false`，默认 false；运行库面板客户端卡片加一个同义开关，双写。

**验收标准**：
- 开关关闭时行为与现在完全一致（payload 无 `clientTextures` 字段）。
- 开关打开：改一张贴图 → 900ms 防抖后客户端材质目录该文件更新（mtime/内容变化）；未变的贴图不重写（`skipped` 计数）。
- 未绑定材质目录时：跳过并在状态行提示「先绑定客户端材质目录」，不报错。

**测试**：
- 纯 Node（`tests/runtime.test.js`）：`syncProject` 的 `clientTextures` 分支——写入/跳过/路径越界拒绝（`../`）/未绑定目录跳过。
- UI（新 suite 或并入 lintfix）：开关切换、payload 组装含贴图 rel。

**风险**：贴图二进制走 IPC 序列化（structured clone，可传 ArrayBuffer，成本可控）；素材 Blob 读取是异步的，`syncLive` 需改为 async 组装（现在 `serverPayload` 是同步的，注意 `st.syncBusy` 重入保护已有）。

---

### 1.2 同步差异预览（audit 优化#2 剩余部分）

**现状**：状态行只有计数（写入 n 删 m / 无变化）；没有明细清单和 diff。

**方案**：
1. `sync.js` `applyGuiSync` 返回值加 `files: { written: [name...], removed: [name...], skipped: n }`（只记名字，不传内容，IPC 成本小）。
2. `runtime.js` 状态行改成可点击：有变化时变成链接样式，点击打开 modal「本次同步」：
   - 三个分组列表（写入 / 删除 / 跳过），每行文件名；
   - 单个 yml 文件可展开「查看差异」：主进程侧同步时把**旧内容**（fileChanged 发现不同时读一次旧文件）缓存在返回值 `diffs: { name: { before, after } }`（只对写入的 yml，最多保留 20 个，防止大 payload）；
   - diff 渲染直接用现有「配置对比」的行级对比组件（`app.js` 配置对比已实现，抽出来复用或简单按行 innerHTML + 颜色标记增删行）。
3. 只读展示，不提供「从 diff 回滚」——回滚属于 M3 的版本历史，避免范围蔓延。

**验收标准**：改一个界面 + 删一个界面后，diff 弹窗能同时看到两个文件的行级差异；纯跳过同步（无变化）不弹、状态行显示「无变化」。

**测试**：UI suite——构造两个文档、改一处文本、触发 `syncLive`（直接调函数），断言 modal 出现且包含改动的行。

**风险**：`syncLive` 900ms 防抖内多次改动合并成一次同步，diff 是合并后的，可接受（弹窗标题注明时间）。

---

### 1.3 部署记录增强（audit 优化#10）

**现状**：`deploy.js` `deployFiles` 返回 `{written, skipped, failed, backups, bytes, backupDir, files}`；`runtime.js` `deployReportText`（约 661 行附近）已展示，但缺文件大小、hash、跳过原因、备份路径直达。

**方案**：
1. `deploy.js` report.files 每项补 `size`（已有 bytes 汇总，补单文件）与 `changed: 'new'|'updated'`。
2. `runtime.js` 报告弹窗：文件列表每行加大小（KB）与 new/updated 标记；failed 行保留原因；弹窗底部加「打开备份目录」按钮（`api.openPath(backupDir)`，仅在 backups>0 时显示）。
3. 部署与实时同步共用 `fileChanged`（deploy.js 目前用 sha1File + crypto 现算，可换成 sync.js 的 Buffer 比较，删掉重复实现，保持行为一致——注意 deploy.js 是纯 Node 模块，直接 require('./sync') 即可）。

**验收标准**：部署后报告能看到每个文件的大小与新增/更新标记；备份目录按钮能打开资源管理器对应位置。

**测试**：runtime.test.js 已有部署测试，补两条：files[].size 正确、changed 标记 new vs updated。

---

### 1.4 项目级同步策略开关（audit P2#7，轻量版）

**现状**：编辑 → 自动写项目配置 + 镜像共享服务端，固定行为，不 reload。

**方案**：项目设置加 `syncMode`（下拉）：
- `config+server`（默认，现状）：写项目配置 + 镜像共享服务端；
- `config-only`：只写项目配置，共享服务端不动（`syncProject` 跳过 `applyProjectConfig` 镜像，返回 `mirrored:false`）；
- 不提供「自动 reload」选项——与既定约束冲突，明确不做。

**验收标准**：切到 config-only 后编辑界面，共享服务端 Gui 目录 mtime 不变；切回默认恢复镜像。

**测试**：runtime.test.js——`syncProject` 传 `syncMode:'config-only'` 时共享目录无写入。

---

## 2. M2 · v2.8.3 校验与 lint 深化 + 大项目性能

### 2.1 `Functions.sub_close` / `actions.all` 版本核对（audit P1#6，需要用户配合真机）

**代码侧准备**（离线可做）：
1. `schema.js` `FUNCS` / `ACTION_DESC` 里给 `sub_close`、`all` 的描述补「版本未实测」标注；
2. `io.js` `lint` 加提醒级 lint：用到 `sub_close` / `all` 时提示「低版本龙核可能不识别，导出前用 2.6.2.9 实测」（可关闭：项目设置 `legacySafeMode:true` 时改为 errors，导出前阻断）。

**用户真机步骤**（写成可执行清单，放在帮助页 + 本计划）：
1. 开一个测试服（DragonCore 2.6.2.9）；
2. 建两个界面：A 的 Functions 只有 `sub_close`（内容 `方法.调试输出('sub_close 触发')`），B 的某组件 actions 填 `all`；
3. `/core opengui` 打开 A，再打开任意二级界面并关闭，看服务端控制台有没有输出；
4. 触发 B 的任意动作，看控制台；
5. 把结果（触发/不触发/报错文本）告诉我，据此决定：保留导出 / 导出时过滤（`docToYaml` 里 `schema.FUNCS` 驱动，改动点集中）。

**验收标准**：lint 提醒出现且不影响现有测试；真机结论出来后 schema/io 的处理方式一键可改。

---

### 2.2 颜色码统一（audit 优化#5）

**现状**：`&` 与 `§` 混用支持不一：`render.js` `displayText` 支持 § 系；导出侧 `io.js` 已有 `exprOuterFormat`（剥表达式外层格式码防游戏报错）；`SlotConfig` limit 的 lore 匹配做「去空格 &→§」（slots.js）。缺：`&` 码在画布预览不完全等价、`§#RRGGBB` 与 texture 纯色的边界、lint 不查非法码。

**方案**：
1. 抽一个共享工具 `colorCodes.js`（渲染层，挂 `DC.colorCodes`）：`normalize(s)`（&→§，含 §#RRGGBB）、`toHtml(s)`（给 displayText 用）、`strip(s)`；
2. `render.js` `displayText` / `mcHtml` 改走工具（行为不变，收口实现）；
3. `io.js` lint 新增：texts/text/tip 里出现非法格式码（如 `&z`、`§#GGGGGG`）→ 提醒；
4. texture 纯色（`255,255,255,255`）与 label color 字段保持现状，只在 lint 里对「texture 填了颜色码」给提醒（wiki 语义：texture 颜色只认 RGBA 数字）。

**验收标准**：现有渲染测试全绿（行为不变）+ 新 lint 两条触发/不触发用例。

---

### 2.3 hideHud 支持龙核 HUD 文件名（audit 优化#6）

**方案**：`inspector.js` 隐藏 HUD 面板（21 个 Forge ElementType 枚举之外）：加「项目 HUD 文件」候选区——列出当前项目 `match === 'hud'` 的文档名（`docToYaml` 导出文件名），点选加入 `hideHud` 数组；导出侧 `io.js` `docToYaml` 已原样写数组，无需改；lint 提醒「hideHud 里的名字必须是 HUD 文件名（不带 .yml）或 21 个枚举之一」。

**验收标准**：选项目 HUD 文件名写入 hideHud 后导出往返保留；lint 对拼错的枚举给提醒。

---

### 2.4 SlotConfig 增量合并助手（audit 优化#7）

**现状**：增量版导出（`slots.js` `exportConfig('merge')`）只是把规则段单独写文件，合并回服务端靠手抄。

**方案**：新对话框「合并到服务端 SlotConfig」：
1. 读服务端现有 `SlotConfig.yml`（`api` 加 `readServerFile`，仅限 `plugins/DragonCore/` 下白名单文件，防任意读）；
2. 解析成 identifier 映射，与项目注册表 diff：新增 / 覆盖 / 冲突（同 identifier 不同 limit）三类列表展示；
3. 用户勾选要合并的条目 → 生成合并后全文预览 → confirm 后走 `syncProject` 的 slotConfig 通道写入（复用备份逻辑：`index.js` `applyProjectConfig` 已有 `.dc-defaults` 备份）。
4. 校验：合并前对每条跑 `slots.js` `validateRegistry`，有 err 阻断。

**验收标准**：服务端已有手写规则不被覆盖（不在勾选集内的原样保留）；Script 段默认保留服务端版本，可勾选替换。

**测试**：runtime.test.js 纯 Node 部分——合并函数（抽成 `slotsMerge.js` 纯函数便于测试）：三类 diff 正确、服务端独有条目保留。

---

### 2.5 大项目性能（audit 优化#8）

**方案**：
1. `io.js` `serverPayload`（约 1011 行）加文档级缓存：`docTextCache = Map(docId → {hash, text})`，hash = 文档 comps 长度 + 各 comps 引用计数 + 手动 bump；`store` `doc`/`all` 事件清对应条目（`runtime.js` init 已监听这两个事件做防抖同步，挂同一监听清缓存）。只缓存 `YAML.stringify(docToYaml(d))` 的结果，`serverPayload` 组装时命中缓存直接用文本。
2. 同步队列串行化：`runtime.js` 已有 `st.syncBusy` 重入保护，再补一个「合并中」状态：busy 期间的 `scheduleSync` 调用合并为 busy 结束后一次（现在 `syncLive` 里 `scheduleSync(600)` 已经是这语义，确认即可，不新增代码）。
3. 性能护栏测试：200 文档 × 50 组件的合成项目，`serverPayload` 二次调用耗时应 < 首次 30%（粗断言，防回归）。

**验收标准**：大项目连续编辑时 UI 不卡（缓存命中路径不重算 YAML）；缓存清空逻辑有测试。

---

## 3. M3 · v2.9.0 结构化与多版本

### 3.1 Wiki 结构化快照（audit 优化#4 + P2#1）

**方案**：
1. 新文件 `src/wiki-data.js`（渲染层）：内置离线快照 `WIKI_SNAPSHOT = { version, capturedAt, methods: [{name, sig, params, ret, page}], actions, funcs }`。来源：`core.anxidc.com` 各方法页（用 web-access 技能抓，抓完人工核对后写死进文件——运行时不联网）。
2. `schema.js` `KNOWN_METHODS` 升级：lint 从「名称级」升到「签名级」——`方法.xxx(` 括号内参数个数与快照不符 → 提醒（可关）。参数个数提取复用 `lint` 里已有的括号配平扫描器思路。
3. `schema.js` `DC.wiki.importJson` 扩展接受结构化 JSON（name/sig/params），旧格式（纯字符串数组）继续兼容；
4. 帮助页（`help.js`）方法速查表改读快照（有 sig/params 展示签名），保留手写说明作为兜底。
5. 「从 URL 更新 Wiki」入口（inspector 已有）升级：抓取 → diff 报告（新增/删除/签名变化）→ 确认后才写入 localStorage `dc.wikiTable`。**只提示差异，不自动改工程**。

**验收标准**：离线 lint 能报「参数个数不符」；帮助页显示签名；URL 更新有 diff 确认。

**测试**：UI suite——构造含错误参数个数的表达式，断言 lint 提醒；importJson 新旧两种格式。

**风险**：wiki 页面结构变化会让解析器失效——解析器失败时明确报「快照解析失败」而不是静默空表；内置快照保底。

### 3.2 服务端/客户端多版本支持（audit P2#2）

**范围收敛**（这个题目很大，只做三件确定性高的）：
1. `java.js` `requiredJavaMajor` 已按 MC 版本推 Java 版本——补版本映射表到 1.21（8/16/17/21）；
2. 服务端导入检测（`detect.js` `classifyDir`）不假设 1.12.2：从 `server.properties`/jar 名读版本，`index.js` `serverJavaRequirement` 已有按版本判断的钩子，补测试数据；
3. DCAutoJoin 自动进服模组目前按 1.12.2/Forge 14.23.5.2864 验证：在客户端卡片对非 1.12.2 客户端显示「自动进服未验证」提示，不阻止启动。**不做**：多版本 mod 自动打包、版本 JSON 通用解析（超出当前需求，明确排除）。

**验收标准**：1.16.5/1.20.1 服务端目录能被正确识别并提示所需 Java；1.12.2 流程行为不变（回归现有 86 条 runtime 测试）。

### 3.3 Gui/SlotConfig 版本历史与回滚（audit P2#4）

**方案**：复用 `projectStore.js` 的 SNAPSHOTS store（项目快照已有，粒度是整项目）：
1. 新增轻量文件级历史：同步/部署写入前，把旧 yml 内容（`sync.js` `fileChanged` 发现变更时已读过）存 IndexedDB `fileHistory` store（key: projectId+rel, 值: {at, text}，每文件保留最近 10 份，gzip 压缩沿用快照的压缩法）；
2. 运行库面板加「文件历史」入口：按文件列出时间点，单文件恢复（恢复 = 走 `syncProject` 写回，自动备份现有）；
3. 只覆盖编辑器写入的文件，手写的服务端文件被编辑器覆盖前也进历史（deploy.js 备份已有——把备份目录里同 stamp 的内容登记进索引即可，避免重复存储）。

**验收标准**：改坏一个界面 → 文件历史恢复到上一个版本，内容逐字节一致。

### 3.4 控制台增强（audit P2#5，小项）

`runtime.js` 命令输入已有 50 条历史（localStorage）。补：历史搜索（输入过滤）、↑↓ 现状保留、常用指令收藏（★ 固定到输入框上方 chips，点击回填）。纯 UI，半天工作量。

---

## 4. 发布与验证流程（每个里程碑收尾固定动作）

1. 版本号三处统一 bump：`package.json` + `package-lock.json`（根与 packages."" 两处）+ `src/diagnostics.js` `DC.VERSION`；
2. `npm run check` → `npm test`（zip-util + runtime + Electron UI）全绿，记录 RESULT 数字到 WIKI_AUDIT.md 第 5 节；
3. `npm run release`：无 `runtime-pack/` 时生成 `-slim`；有服务端/客户端 ZIP 时同时生成 `-full`（当前 `runtime-pack/` 里已有 Server.zip + client.zip，会双包）；
4. 手工冒烟：`npm start` 打开 → 新建项目 → 模板建界面 → 导出 yml → 测试运行（F5）部署 → 状态行差异计数；
5. 更新 `WIKI_AUDIT.md`（勾项）与 `HANDOFF.md`（头部状态行）。

## 5. 明确不做的事（防范围蔓延）

- 自动 reload 服务端 / 自动重载材质包——「刷不刷新由玩家决定」是用户既定约束；
- 多账号/云同步/任何联网上传——所有数据只留本地；
- 重写打包方案或引入构建器——纯 IIFE 无 bundler 是有意为之；
- 版本 JSON 通用启动器解析、Forge 自动安装——超出 GUI 编辑器的核心场景；
- git 仓库化 / commit——非 git 仓库且未经用户明确要求不动。

## 6. 遗留决策点（需要用户拍板）

| # | 决策 | 默认倾向 |
|---|---|---|
| 1 | `sub_close`/`all` 真机实测结果（M2 §2.1 的用户步骤） | 实测触发 → 保留；不触发 → 导出过滤 + legacySafeMode |
| 2 | 材质实时同步默认开还是关 | 默认关（大贴图包 IPC 成本），项目设置里一键开 |
| 3 | 文件历史保留份数（M3 §3.3） | 每文件 10 份、gzip，总量超 50MB 淘汰最旧 |
| 4 | Wiki 快照抓取时机 | 我用 web-access 抓一次人工核对后内置，之后手动「从 URL 更新」 |
