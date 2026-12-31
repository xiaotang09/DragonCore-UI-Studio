<div align="center">

# 龙核UI编辑器 · DragonCore UI Studio

**可视化搭建 DragonCore（龙之核心）界面与 HUD，导出可直接使用的 `Gui/*.yml`**

[![Release](https://img.shields.io/github/v/release/xiaotang09/DragonCore-UI-Studio?color=ff7a45&label=Release)](https://github.com/xiaotang09/DragonCore-UI-Studio/releases)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](#版权与免责)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078d4.svg)](#安装与运行)

</div>

![示例界面 · 星海之境服务器主菜单](docs/screenshots/ui-showcase-main.jpg)

> 第三方**非官方**工具：与 DragonCore 插件作者没有隶属或授权关系。插件本体版权归其作者所有，本项目仅用于说明兼容目标。

## 界面预览

<p align="center">
  <img src="docs/screenshots/editor-design.jpg" width="49%" alt="设计工作区" />
  <img src="docs/screenshots/project-center.jpg" width="49%" alt="项目中心" />
</p>
<p align="center">
  <img src="docs/screenshots/ui-showcase-shop.jpg" width="72%" alt="示例界面 · 星海商城" />
</p>

## 主要功能

- **可视化编辑**：拖拽摆放组件，支持多选、吸附、对齐、阵列、打组、锁定、参考线与裁剪；画布工具条浮层化，状态栏可快捷切换缩放。
- **项目与配置管理**：一个项目可包含多个配置文件，每个配置文件对应一个 `Gui/*.yml`；项目共享常量、素材、槽位规则与函数。
- **五区工作区**：按「设计 / 资源 / 逻辑与数据 / 运行测试 / 检查与发布」组织日常工作流。
- **完整属性面板**：图片、文本、实体、槽位、文本框等组件属性按布局、外观、交互、动画、高级分类；表达式字段支持高亮与校验。
- **素材工作台**：资源页提供全部 / 图片 / 字体 / 收藏 / 未引用 / 重复组 / 缺失 / 回收站视图；支持搜索、多选批量操作、详情预览、改名/移动自动重链引用、替换内容、引用跳转；支持导入多文件/文件夹、全局资源库、材质包补缺、哈希去重与重复合并；内置放大灯箱。
- **动作与表达式**：编辑组件动作、界面函数、变量与引用，支持 DragonCore 表达式、项目常量与实时变量预览。
- **动画编辑**：关键帧时间轴、缓动曲线、独立预览，并可导出为游戏内 `方法.取界面存活时间` 表达式。
- **运行测试**：连接真实服务端与客户端，支持部署、实时同步、控制台与游戏日志。
- **检查与发布**：发布前检查字段、死链与变量依赖，导出 YAML、项目包与发布 ZIP。
- **模板与复用**：内置背包、商店、任务、菜单、HUD 等模板，支持组件收藏夹和界面模板库。
- **主题与界面**：8 套主题包（赤龙锻炉、青霜工作台、龙鳞黑金、日月、薄荷工坊、樱花夜、石墨、极光）与深浅色模式，支持 720px 窄窗口。
- **效率工具**：Ctrl+K 命令与全局搜索（界面 / 组件 / 素材 / 设置，支持「主题 石墨」「缩放 150」等内联参数）、选中浮动对齐条、3 步新手引导、素材医生、只读设计稿 HTML 导出、诊断性能面板。
- **内置 AI 连接（MCP）**：程序内置 MCP 服务端（流式 HTTP / 旧版 SSE / stdio 桥接），外部 AI 客户端（Qoder / Cursor / Claude Desktop / VS Code 等）连接后可直接读写界面、组件、素材、模板、快照与运行配置；提供 **71 个工具**、只读模式与能力域权限、危险操作确认（60 秒超时自动拒绝）、取消与进度通知、审计日志与可撤销历史；AI 每步都能看到最新画布截图（写后自动附图、按需截图与区域裁剪、资源订阅推送、动画帧与高亮标注）。在「设置 → AI 连接」一键添加即可使用。

当前版本：**1.2.0**

## 安装与运行

### 方式一：下载 Release 直接使用（推荐）

到 [Releases](https://github.com/xiaotang09/DragonCore-UI-Studio/releases) 下载压缩包，解压后运行 `DragonCore UI Studio.exe`：

| 包 | 说明 |
| --- | --- |
| `DragonCoreUIStudio-<版本>-full-win64.zip` | **完整版**：附带 `runtime-pack/`（测试服务端与客户端运行包），可直接体验运行测试 |
| `DragonCoreUIStudio-<版本>-slim-win64.zip` | **精简版**：不含运行包，体积更小，适合只做界面编辑与导出 |

> 需要 Windows 10 / 11 x64。首次启动若出现安全提示，选择「仍要运行」即可。

### 方式二：开发模式

```bash
npm install
npm start          # 启动编辑器（开发模式）
```

### 测试与构建

```bash
npm test           # 全量自测（Electron 内置服务器 + 渲染/外壳检查）
npm run check      # 全部 JS 语法检查
npm run audit:ui   # 视觉门禁：16 主题对比度 + 5 档宽度工具栏 + 截图
npx electron tests/theme-shot.js   # 重拍 16 组主题截图
npm run release    # 打包；有 runtime-pack/ 时同时生成 full 与 slim，否则只生成 slim
```

## 快速上手

1. **新建项目**：在项目中心点击「新建项目」，项目可包含多个界面配置（每个对应一个 `Gui/*.yml`）。也可以导入 `.dcproj` 项目包、导入 YAML 或加载示例项目。
2. **设计界面**：从左侧添加图片 / 文本 / 槽位 / 文本框 / 实体 / 热区等组件，在画布上拖拽、对齐；在右侧属性面板调整布局、外观、交互与动画。
3. **预览与测试**：按 F5 预览，或到「运行测试」连接测试服务端与客户端，直接部署并查看游戏内效果与日志。
4. **检查并发布**：切到「检查与发布」做发布前体检，导出 `Gui/*.yml`、项目包或发布 ZIP。

## 内置 AI 连接（MCP）

- 打开「设置 → AI 连接 (MCP)」，一键把 MCP 配置写入本机 AI 客户端，或复制 JSON 手动粘贴到客户端配置中。
- 支持三种传输：**流式 HTTP**、**旧版 SSE**、**stdio 桥接**（由程序自带 exe 运行内置桥接脚本，无需另装 Node/Python）。
- 服务只监听 `127.0.0.1` 并需要访问令牌；可开启只读模式、按能力域授权、危险操作二次确认。
- 详细工具与用法见程序内「帮助」与设置页说明。

## v1.2.0 更新摘要（2026-12-30）

### 素材工作台大改
- 资源页重构为「素材工作台」：全部 / 图片 / 字体 / 收藏 / 未引用 / 重复组 / 缺失 / 回收站 视图与计数，支持搜索、排序、网格/列表切换。
- 详情面板：预览、尺寸/大小/内容哈希/加入时间、标签编辑、路径改名/移动（自动重链界面/共享层/动态表达式里的引用）、替换内容、收藏、放到画布、移入回收站；引用列表可点击跳到对应界面/组件。
- 多选批量移入回收站、从回收站恢复、加入全局库；缺失素材可「选择文件补入」；支持多文件与文件夹导入（保留相对路径、同名冲突处理）以及把文件拖进工作台导入。
- **放大灯箱**：支持适应窗口、1:1、−/+ 缩放、鼠标滚轮缩放、拖动平移、Esc/点击遮罩关闭；字体素材显示放大样例。
- 数据层：SHA-256 哈希、字节/MIME/更新时间、回收站、重命名与移动自动重链、重复组合并先重链再删除、素材操作单步撤销。

### MCP 一键接入与工具增强（61 → 71 个工具）
- 设置 → AI 连接顶部新增「**一键添加 MCP**」：自动开启服务 → 检测本机 AI 客户端 → 选择传输方式 → 一键写入全部客户端 → 自动备份 → 握手自检 → 结果弹窗；保留逐客户端写入与备份还原。
- 新增 MCP 工具：`dc_add_assets`、`dc_import_assets`、`dc_update_assets`、`dc_remove_assets`、`dc_asset_usage`、`dc_asset_doctor`、`dc_delete_project`、`dc_preview_state`、`dc_simulate_interaction`、`dc_audit_bindings`。

### 变量化与编辑器修复
- 修复「匹配客户端」等比缩放：label 字号随缩放等比放大，并重算视觉位置。
- `render.js` 支持 `visible` 动态表达式、模拟变量预览、布尔表达式归一。
- 预览默认值持久化（`prefs.previewVarsByDoc`），不写入项目 YML。
- 示例项目「星海之境 · 测试服 / 服务器主菜单」：玩家昵称/等级/金币、地区在线、全服人数/延迟/状态、连续签到天数/今日已签/奖励改为变量占位；新增 `Functions.open` 刷新变量；签到进度为条件覆盖层演示。

### 测试
- 界面自测 **1338/1338**、v1 验收 **81/81**、`probe-mcp` **60/60**；`npm test` 全绿（runtime 161/161、五区外壳 39/39、真实 IPC 9/9 等）。
- 说明：签到领奖/地区传送目前为编辑器变量与演示动作；真实服务端 PAPI 变量名、签到持久化与传送指令需按服务器环境对接。

## 版权与免责

- 本工具自身代码：**MIT**。
- 内置示例配置（`samples/`、`src/samples.js`）来自 DragonCore 官方插件包，版权归插件作者，仅用于学习参考；再分发请遵守插件作者的授权要求。
- 应用图标使用用户提供的图片：原图只读复制为 `build/icon-source.png`，由 `build/make-icon.js` 生成多尺寸 `build/icon.png` 与 `build/icon.ico`，不修改用户原图。
- 所有工程数据只保存在本地（IndexedDB / 你导出的 `.dcproj` 文件），不上传。
- 本项目为非官方第三方工具，与 DragonCore 插件作者没有隶属或授权关系。

## 官方文档

- 老 wiki：<https://core.anxidc.com>
- 新 wiki：<https://q1c.gitbook.io/dragoncore-course>

## 交流与反馈

- QQ 一群：576471141
- QQ 二群：812711815
- QQ 三群：427125271
- 入群备注：龙核编辑器
- 问题与建议：[GitHub Issues](https://github.com/xiaotang09/DragonCore-UI-Studio/issues)
