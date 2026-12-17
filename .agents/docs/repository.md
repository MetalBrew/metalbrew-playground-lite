# 仓库与开发规范

[返回 AGENTS.md](../../AGENTS.md)

## 目录结构

| 路径 | 当前职责与新增内容归属 |
| --- | --- |
| [src/main.js](../../src/main.js)、[src/site.js](../../src/site.js) | 应用组装、路由和场景生命周期。具体例程的代码从目录入口加载。 |
| [src/scenes/](../../src/scenes/) | `index.js` 注册例程，`features.js` 派生能力标签，`resources.js` 提供场景清单与下载。例程独有前端代码、样式、双语文案、Notebook、脚本和依赖放 `<ID>/`，跨例程实现放 `shared/`。 |
| [src/ui/](../../src/ui/)、[src/locales/](../../src/locales/)、[src/explore/](../../src/explore/) | 工作台与基础控件、主题、动画和加载，双语文案，探索页。目录名称、摘要和共同用语从 locale 读。 |
| [src/rendering/](../../src/rendering/)、[src/simulation/](../../src/simulation/)、[src/demos/](../../src/demos/) | 公共渲染、物理和 IK、轨迹录制格式与播放器。例程私有接触计算、状态渲染和资产适配留在例程。 |
| [src/notebook/](../../src/notebook/)、[src/create/](../../src/create/)、[src/python/](../../src/python/)、[src/authoring/](../../src/authoring/) | Notebook 窗口和运行环境、Create 工作区与 Agent，Python SDK 与运行时，以及创作型页面共用的面板、API 和编辑控件。 |
| [src/teleop/](../../src/teleop/)、[src/gesture/](../../src/gesture/)、[src/imu/](../../src/imu/)、[src/phone/](../../src/phone/)、[src/webxr/](../../src/webxr/)、[src/sim2real/](../../src/sim2real/) | 遥操输入适配、手势和传感器、手机与 XR 接入、真机连接与会话。跨任务视觉处理归 [src/vision/](../../src/vision/)。 |
| [resources/](../../resources/) | 离线输入、资源生成和维护工具，按用途分目录，例如 `scenes/<ID>/`、`models/`、`notebook/`、`previews/` 和 `recorder/`。私有模型源文件、素材、导出和辅助脚本随例程。 |
| [public/](../../public/) | 部署时按 URL 读取的资源。`scenes/<ID>/` 保留该例程的导出、预览和录制，`scenes/shared/` 为复用环境，`models/`、`physics/`、`notebook/`、`python/` 为公共模型和运行依赖。 |
| [cloud-functions/](../../cloud-functions/)、[middleware.js](../../middleware.js)、[resources/edgeone/](../../resources/edgeone/) | 平台函数、访问许可和部署工具。[server.js](../../server.js) 是本机信令等服务的入口。 |
| [ideas/](../../ideas/) | 单独的灵感投票入口，源码、服务和资源按现有同名目录归属。 |
| [.agents/](../) | `docs/` 维护公共开发规范，`skills/` 管仓库技能。根目录 [AGENTS.md](../../AGENTS.md) 提供入口。页面读取的文案、Notebook 和 Harness 资料随例程。 |

同一例程按需在三棵树中使用同一个 ID。只有页面入口时只建 `src/scenes/<ID>/`。有离线源文件时才建 `resources/scenes/<ID>/`，有独有部署文件时才建 `public/scenes/<ID>/`。同一例程的末端变体使用 `hand/`，多文件功能可以在该例程内再分目录。新增共享代码按功能放入现有公共目录，例程之间避免互相导入私有实现。文件名描述职责，JS 文件沿用所在模块的 kebab-case，Python 模块用 snake_case，例程目录遵循 [编号规则](new-scene.md#2-归类与编号)。

## 实现原则

- 写代码前沿实际入口找既有实现。已有资源按内容身份或模型 ID 引用，差异优先通过现有配置和数据表达。两个调用者共享稳定语义时再提取公共实现，单一调用者的业务规则留在原处。
- 每类行为只保留一个权威实现。重命名或调整接口时同步入口、导入、资源清单、示例和生成工具，删除旧入口、别名、路径探测和并行兼容分支。当前协议的输入校验、错误提示和资源释放仍属于正常契约。
- 状态由持有它的模块管理，渲染和控件消费同一份状态。重复项目采用配置列表和公共渲染，增量更新部分复用节点。删除恒真检查、重复回调、无用途缓存、轮询及仅转发一次的包装。对异常保留明确的失败原因。
- 在热路径复用模型、缓冲、Worker 和已下载资源，减少逐帧分配和 DOM 查询。真实依赖就绪后并行启动可独立准备的步骤，视觉收尾不阻塞场景初始化或交互开放。桌面从主页进入即显示左侧栏，右侧栏平滑进场。百分比与加载步骤列表退场后，再淡出占位图和遮罩。取消、切换和失败时释放对应的订阅、会话和资源。
- 保持 SDK 与 OS 公开接口对齐。浏览器的适配集中在 SDK 边界，仿真和教学扩展留在 Lite。真机使能、急停、限位和安全冗余由机上逻辑负责，Lite 的会话清理和动作平滑按实际职责实现。见 [设备与录制开发](devices.md)。

## 本地运行和离线导出

```bash
npm ci
npm run dev
```

同一前端服务于本地 Vite/Node 和 EdgeOne。需要局域网调试时可给 Vite 加 `--host 0.0.0.0 --port 5173 --strictPort`，手机配对另运行 `npm run dev:phone`。浏览器和部署只依赖本仓库。Python wheels 由准备脚本在安装、开发和构建阶段按锁文件校验、补齐，页面从本站取资源。

原生导出使用 [统一入口](../../resources/native.py) 显式只读引用相邻 `../metalbrew_os_beta`，也可设置 `METALBREW_OS_ROOT`。离线使用 OS 的机器人源模型和 `core`、`wbc`、`visualization` 等基础库。离线导出使用与 npm 锁定的 WASM 兼容的原生 MuJoCo。以下命令可查看模型导出入口或生成 Notebook 模型。使用现有模型开发网页时可直接引用。

```bash
mkdir -p tmp/os-locus
git -C ../metalbrew_os_beta archive d26f7b4d382bdebcbadb23418b16f8514ab21efa core wbc visualization input_devices | tar -x -C tmp/os-locus
export METALBREW_OS_ROOT="$PWD/tmp/os-locus"
uv run --project ../metalbrew_os_beta --no-sync --with mujoco==4.2.0 python resources/native.py resources.models.export --help
uv run --project ../metalbrew_os_beta --no-sync --with mujoco==4.2.0 python resources/native.py resources.notebook.model
```

源模型、场景导出、预览、录制以及 Python 或 XR 发布资源变更时，提交与代码匹配的部署输入。`public/encoded/`、`dist/`、`node_modules/` 和 `tmp/` 不进入提交。依赖声明和锁文件一起更新。发布资源配置见 [部署与访问控制](deployment.md)。

## 提交

只暂存当前任务的文件，提交说明使用中文。
