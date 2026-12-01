# 龙核UI编辑器 · DragonCore UI Studio

第三方**非官方**的 DragonCore（龙之核心）界面编辑器：可视化搭建背包、ESC 菜单、自定义界面和 HUD，导出可直接使用的 `Gui/*.yml`。

> 与 DragonCore 插件作者没有隶属或授权关系。插件本体版权归其作者所有，本项目仅用于说明兼容目标。

## 主要功能

- **可视化编辑**：拖拽摆放组件，支持多选、吸附、对齐、阵列、打组、锁定和参考线。
- **项目与配置管理**：一个项目可包含多个配置文件，每个配置文件对应一个 `Gui/*.yml`。
- **五区工作区**：按「设计 / 资源 / 逻辑与数据 / 运行测试 / 检查与发布」组织日常工作流。
- **完整属性面板**：图片、文本、实体、槽位、文本框等组件属性按布局、外观、交互、动画和高级分类。
- **资源管理**：导入贴图、字体和参考图，支持项目素材、全局资源库和材质包补缺。
- **动作与表达式**：编辑组件动作、界面函数、变量与引用，支持 DragonCore 表达式和项目常量。
- **动画编辑**：关键帧时间轴、缓动曲线、独立预览，并可导出为游戏内表达式。
- **运行测试**：连接真实服务端和客户端，支持部署、实时同步、控制台和游戏日志。
- **检查与发布**：发布前检查字段、死链和变量依赖，导出 YAML、项目包和发布 ZIP。
- **模板与复用**：内置背包、商店、任务、菜单、HUD 等模板，支持组件收藏夹和界面模板库。
- **主题与界面**：提供 6 套主题包和深浅色模式，支持 720px 窄窗口。

## 运行

```bash
npm install
npm start          # 开发模式
npm test           # 自测（Electron 内置服务器）
npm run check      # 全量 JS 语法检查
npm run release    # 打包；没有 runtime-pack/ 时生成 -slim，有服务端/客户端 ZIP 时同时生成 -full 和 -slim
```

## 版权与免责

- 本工具自身代码：MIT。
- 内置示例配置（`samples/`、`src/samples.js`）来自 DragonCore 官方插件包，版权归插件作者，仅用于学习参考；再分发请遵守插件作者的授权要求。
- 应用图标使用用户提供的图片：原图只读复制为 `build/icon-source.png`，由 `build/make-icon.js` 生成多尺寸 `build/icon.png` 与 `build/icon.ico`，不修改用户原图。
- 所有工程数据只保存在本地（IndexedDB / 你导出的 .dcproj 文件），不上传。

## 官方文档

- 老 wiki：https://core.anxidc.com
- 新 wiki：https://q1c.gitbook.io/dragoncore-course

## 交流与反馈

- QQ 一群：576471141
- QQ 二群：812711815
- QQ 三群：427125271
- 入群备注：龙核编辑器

欢迎通过 GitHub Issues 提交 Bug 反馈、功能建议和使用问题：

https://github.com/xiaotang09/DragonCore-UI-Studio/issues

大家的建议和问题反馈会帮助编辑器继续改进。
