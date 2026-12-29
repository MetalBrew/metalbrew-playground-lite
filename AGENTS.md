# Playground Lite Agent 开发手册

Playground Lite 在本仓库独立开发和部署。生产分支为 `master`。
`MetalBrew/metalbrew_os_beta` 仓库可作为 SDK 契约和离线模型的只读来源，Playground Lite 的代码、资源和部署在本仓库维护。

本地启动、测试和预览命令见 [README](README.md)。例程元数据由各自的 playground.json 管理，D 系列单独维护专用界面，真机控制共用 SDK。

## 从这里开始

| 什么时候读 | 文档 |
| --- | --- |
| 每次着手修改前，确认目录归属、依赖方向和性能边界 | [仓库与开发规范](.agents/docs/repository.md) |
| 修改例程包、模型、扩展、重置或 SIM 状态 | [例程工作区与运行时](.agents/docs/workspace-runtime-plan.md) |
| 编写例程首页、引导链接或动态控件 | [首页样式与示例](src/create/docs/scene-home.md) |
| 浏览器内创建、精简、检查和发布工坊例程 | [MetalBrew WorkShop](src/create/docs/workshop.md) |
| 创建新例程，开工前和交付前各过一遍清单 | [新例程检查清单](.agents/docs/new-scene.md#创建检查清单) · [新例程工作流](.agents/docs/new-scene.md) |
| 新增或修改 UI、交互和动效，开工前查公共实现，交付前逐项检查 | [Lite UI 设计与实现规范](.agents/docs/ui.md) · [交付检查](.agents/docs/ui.md#交付检查) |
| 适配窄屏、触控和横竖屏，或决定手机允许的操作 | [手机与窄屏 UI 规范](.agents/docs/mobile-ui.md) |
| 准备写 UI、动画、创作、物理或资源工具前，先查现有入口 | [公共实现和资源索引](.agents/docs/shared-resources.md) |
| 写 Notebook、接 Python 模块或修改浏览器 SDK | [Notebook 与 SDK 开发指南](.agents/docs/notebook-sdk.md) · [Notebook 语法与风格](.agents/docs/notebook-sdk.md#notebook-语法与风格最小抽象) · [Lite SDK 速查](src/create/docs/sdk.md) · [Lite 新增接口](src/create/docs/sdk.md#lite-新增接口) · [自动化例程](.agents/docs/sim2real-workcells.md) |
| 修改真机连接、手机或 XR 输入、录制和整合 | [设备与录制开发](.agents/docs/devices.md) · [头部双目相机参考](.agents/docs/head-stereo-camera.md) |
| 修改 EdgeOne、环境变量、访问控制或部署资源 | [部署与访问控制](.agents/docs/deployment.md) |
| 中大型改动提交前，或用户要求整理时，整理拟提交的代码与资源 | [大扫除技能 `$lite-cleanup`](.agents/skills/lite-cleanup/SKILL.md) |

## 开发约定

- 单例程的代码和资源按例程 ID 收在对应目录。已有模型、控件、样式、动画和逻辑优先复用。跨例程共享以实际调用方为依据。
- 按当前接口统一更新调用方，删除旧接口、旧目录和迁移用的兼容分支。Lite 仍在开发阶段，无需为存量用户保留兼容层。
- 如无必要，精简测试。一般情况下，仅运行直接覆盖本次改动的用例。减少不必要的发散性测试用例和设备回归用例。实机体验则留给用户反馈。
- 真机的安全冗余由机上逻辑实现。Lite 负责会话和动作输入，可做平滑和速度优化，但不做任何安全冗余和保护性兜底，以免影响性能或阻碍开发。操作或连接真机、向远端推送和部署须先取得用户授权。
- 运行日志、截图和临时文件放 `tmp/`。保留其他工作中的改动。凭据、证书、依赖目录和临时构建产物不得提交。
- 触发大扫除且环境没有自动加载仓库技能时，打开上述 `SKILL.md`，按本次改动范围执行。
