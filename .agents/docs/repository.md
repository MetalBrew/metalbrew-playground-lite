# 仓库与开发规范

[返回 AGENTS.md](../../AGENTS.md)

## Lite 字标

所有页面复用 [createWordmark](../../src/ui/wordmark.js) 和[公共样式](../../src/ui/wordmark.css)。字标只允许两种形式，完整组合为 LOGO + MetalBrew 官方 SVG 字标 + Playground Lite，空间不足时只显示 LOGO。不得用字体重排 MetalBrew，也不得省略组合中的部分文字。检查窄屏与手机横屏时，以容器可用宽度决定显示哪种形式。

## 目录结构

| 路径 | 当前职责与新增内容归属 |
| --- | --- |
| [src/main.js](../../src/main.js)、[src/site.js](../../src/site.js) | 应用组装、路由和场景生命周期。具体例程的代码从目录入口加载。 |
| [src/scenes/](../../src/scenes/) | `index.js` 注册例程，`features.js` 派生能力标签，`resources.js` 组合场景和运行时依赖，`downloads.js` 管理版本化资源清单、下载与进度。例程独有前端代码、样式、双语文案、Notebook、脚本和依赖放 `<ID>/`，跨例程实现放 `shared/`。 |
| [src/ui/](../../src/ui/)、[src/locales/](../../src/locales/)、[src/explore/](../../src/explore/) | 工作台与基础控件、主题、动画和加载，双语文案，探索页。分类与通用词条放在 locales，例程标题和摘要来自各自配置。 |
| [src/rendering/](../../src/rendering/)、[src/simulation/](../../src/simulation/)、[src/demos/](../../src/demos/) | 公共渲染、物理和 IK、轨迹录制格式与播放器。例程私有接触计算、状态渲染和资产适配留在例程。 |
| [src/workspace/](../../src/workspace/) | 项目配置、安装、文件状态与撤销、导入导出、模型、场景模块和 Worker 文件同步。公共物体片段在 props/，RUA 的授权模型由[例程声明](workspace-runtime-plan.md#为-rua-授权物体几何)，按需解析。 |
| [src/notebook/](../../src/notebook/)、[src/create/](../../src/create/)、[src/python/](../../src/python/)、[src/authoring/](../../src/authoring/) | Notebook 窗口和运行环境、聊天、文件编辑界面与 Agent，Python SDK 与运行时，以及创作型页面共用的面板、API 和编辑控件。 |
| [src/teleop/](../../src/teleop/)、[src/gesture/](../../src/gesture/)、[src/imu/](../../src/imu/)、[src/phone/](../../src/phone/)、[src/webxr/](../../src/webxr/)、[src/sim2real/](../../src/sim2real/) | 遥操输入适配、手势和传感器、手机与 XR 接入、真机连接与会话。跨任务视觉处理归 [src/vision/](../../src/vision/)。 |
| [metalbrew-playground-local-bridge](../../packages/metalbrew-playground-local-bridge/INSTALL.md) | 本地 Agent 的 Skill、CLI 与 MCP 服务。浏览器连接和工具适配在 src/create/local-bridge.js 与 local-tools.js。 |
| [resources/](../../resources/) | 离线输入、资源生成和维护工具，按用途分目录，例如 `models/`、`notebook/`、`previews/` 和 `recorder/`。私有模型源文件、素材、导出和辅助脚本随例程。 |
| [public/](../../public/) | 部署时按 URL 读取的资源。`models/`、`physics/`、`notebook/`、`python/` 为公共模型和运行依赖。 |
| [src/admin/](../../src/admin/)、[resources/gifts/](../../resources/gifts/) | 独立管理后台、礼物码存储与发放。聊天在创建消息前识别五位码，临时与持久配置由 [api-config.js](../../src/authoring/api-config.js) 统一管理。部署见[礼物码](deployment.md#礼物码)。 |
| [src/workshop/](../../src/workshop/)、[resources/workshop/](../../resources/workshop/) | 创意工坊界面、共享归档校验和审核服务。模板在 [src/scenes/blank/](../../src/scenes/blank/)。 |
| [cloud-functions/](../../cloud-functions/)、[middleware.js](../../middleware.js)、[resources/edgeone/](../../resources/edgeone/) | 平台函数、访问许可和部署工具。[server.js](../../server.js) 是本机信令等服务的入口。 |
| [.agents/](../) | `docs/` 维护公共开发规范，`skills/` 管仓库技能。根目录 [AGENTS.md](../../AGENTS.md) 提供入口。例程文案与 Notebook 随例程，公共 Agent 资料在 src/create。 |

例程全部收在 `src/scenes/<ID>/` 下。`playground.json` 描述能力和入口。
工作区的 `scene/` 只放标准场景文件。双语 Notebook 源码放在 `notebooks/{zh,en}/`，当前语言的文件安装到 `notebooks/`。独立 HTML 页面及其浏览器代码放在 `panels/<名称>/`，Python 和 Worker JS 任务脚本放在 `tasks/`。后两者原样安装到工作区根目录。
`ui/` 保存双语首页与样式，`models/` 放可读的 MJCF，`scripts/` 放场景标准扩展，`teleop/` 保存录制，`build/` 放离线生成源，`runtime/` 放生成模型、图像和专属网格。
构建时将 build/assets/ 的 OBJ、CAD 和预编译缓存按版本提供给工作区 scene/assets/。
Vite 将 runtime 和 teleop 直接映射到部署路径 `scenes/<ID>/` 和 `scenes/<ID>/teleop/`，无需在 public 下再维护副本。
一个工位只维护一份环境，机器人节点通过 `robots[].effector` 选择公共末端。多文件功能可以在该例程内再分目录。新增共享代码按功能放入现有公共目录，例程之间避免互相导入私有实现。
文件名描述职责，JS 文件沿用所在模块的 kebab-case，Python 模块用 snake_case，例程目录遵循 [编号规则](new-scene.md#2-归类与编号)。

例程 ID 管理页面、脚本和录制，配置中的 `model` 指定模型归属。私有模型与例程同名。
多个例程共用的工位用 `shared/<工位>`，源文件、可编辑 MJCF 和部署产物分别放在 `src/scenes/shared/` 下的 `build/<工位>/`、`models/<工位>/`、`runtime/<工位>/`。
机器人基类、控制、运动学和末端装配归 [build/robot](../../src/scenes/shared/build/robot/)。公共层与工位之间不引用具体例程。

## 运行入口

1. [site.js](../../src/site.js) 处理探索、工坊和工作台之间的导航。
   [manifests.js](../../src/scenes/manifests.js) 扫描内置配置，[index.js](../../src/scenes/index.js) 排序、分组并绑定实验室入口。
   目录不读取所有例程的首页、脚本或 Notebook。
2. [main.js](../../src/main.js) 管理选择、卸载、加载进度、渲染和输入。
   普通工作台由 [bundle.js](../../src/workspace/bundle.js) 生成运行快照，交给 [Notebook](../../src/notebook/index.js) 和 Worker。
   可用能力取自工作区配置。用户导入的项目不注册实验室入口。
3. D 系列沿用专用界面，共用 SDK 控制通道。录制工具、手机工作台与 XR 按能力筛选例程。演示播放走独立的轨迹解码和渲染流程。
4. 下架例程连同专属资源移至仓库外归档。
   重新上架时按 [新例程工作流](new-scene.md) 制作完整例程。

## 实现原则

A、B、C 的运行输入遵循 [工作区规范](workspace-runtime-plan.md)。安装器只负责创建初始工作区。公共运行时代码按配置和模块接口工作，禁止依赖内置例程 ID 选择专属行为。

- 写代码前沿实际入口找既有实现。已有资源按内容身份或模型 ID 引用，差异优先通过现有配置和数据表达。两个调用者共享稳定语义时再提取公共实现，单一调用者的业务规则留在原处。
- 每类行为只保留一个权威实现。重命名或调整接口时同步入口、导入、资源清单、示例和生成工具，删除旧入口、别名、路径探测和并行兼容分支。当前协议的输入校验、错误提示和资源释放仍属于正常契约。
- 状态由持有它的模块管理，渲染和控件消费同一份状态。重复项目采用配置列表和公共渲染，增量更新部分复用节点。删除恒真检查、重复回调、无用途缓存、轮询及仅转发一次的包装。对异常保留明确的失败原因。
- 在热路径复用模型、缓冲、Worker 和已下载资源，减少逐帧分配和 DOM 查询。真实依赖就绪后并行启动可独立准备的步骤，视觉收尾不阻塞场景初始化或交互开放。桌面从主页进入即显示左侧栏，右侧栏平滑进场。
  百分比与加载步骤列表退场后，再淡出占位图和遮罩。取消、切换和失败时释放对应的订阅、会话和资源。
- SDK 优先对齐 OS 的调用方式和可实现的行为，SIM 与 REAL 共享上层反馈结构。用仿真状态表达设备行为，硬件专属能力随设备提供。浏览器的适配集中在 SDK 边界，仿真和教学扩展留在 Lite。
  真机使能、急停、限位和安全冗余由机上逻辑负责，Lite 的会话清理和动作平滑按实际职责实现。见 [设备与录制开发](devices.md)。

## 本地运行和离线导出

```bash
npm ci
npm run dev
```

同一前端服务于本地 Vite/Node 和 EdgeOne。
需要局域网调试时可给 Vite 加 `--host 0.0.0.0 --port 5173 --strictPort`，手机配对另运行 `npm run dev:phone`。浏览器和部署只依赖本仓库。
Python wheels 由准备脚本在安装、开发和构建阶段按锁文件校验、补齐，页面从本站取资源。

原生导出使用 [统一入口](../../resources/native.py) 显式只读引用相邻 `../metalbrew_os_beta`，也可设置 `METALBREW_OS_ROOT`。
离线使用 OS 的机器人源模型和 `core`、`wbc`、`visualization` 等基础库。离线导出使用与 npm 锁定的 WASM 兼容的原生 MuJoCo。
以下命令可同步 KeyIK Hands 和 PolicyIK 权重与运动学模型，或生成 Notebook 模型。使用现有模型开发网页时可直接引用。

```bash
uv run --project ../metalbrew_os_beta --no-sync --with mujoco==4.2.0 python resources/native.py resources.models.export --weights
uv run --project ../metalbrew_os_beta --no-sync --with mujoco==4.2.0 python resources/native.py resources.notebook.model
```

[模型导出器](../../resources/models/export.py) 从工作区配置汇总工位，按模型键去重。
单独构建、更新部署文件和生成可编辑 XML 的步骤见[工位构建](new-scene.md#工位构建)。

源模型、场景导出、预览、录制以及 Python 或 XR 发布资源变更时，提交与代码匹配的部署输入。
`public/encoded/`、`dist/`、`node_modules/` 和 `tmp/` 不进入提交。依赖声明和锁文件一起更新。发布资源配置见 [部署与访问控制](deployment.md)。

## 提交

只暂存当前任务的文件，提交说明使用中文。

## 工作区预览和聊天

工作区 Markdown 文件打开时按需载入富文本编辑器，可切换源码。图片和视频通过浏览器支持的格式在本机预览。聊天复用紧凑的富文本编辑器，选中文字调整格式，Shift + Enter 在列表内续项。
用 $ 或 / 选择技能，/compact 使用主模型压缩上下文，/download 下载工作区，/reset 重置场景。
修改普通例程后主动重载，首页和支持热更新的资源优先局部替换，需要重建时保留当前工作区会话。重置机器人会回到 IDLE。

### Lite Agent 工具和资料

- 按任务能力设计工具。文件格式的差异由读写层、编辑器和运行时处理。普通工作区使用 read_file、write_file、patch_file、shell 和 run，机器人编程优先使用 SDK。原生界面、交互、运行时控制或经验证的效率收益才值得新增独立入口。
- [工具目录](../../src/create/tools.js) 按活动环境和实际接口声明可用性，调用时再次核对。每轮从核心工具开始，inspect_environment 的 activate、选择技能或读取技能文件可以开启相应工具组。组名和工具清单由同一注册表生成。不要用 Notebook 或项目名称推断无关能力。专用 RUA 保持独立的单 Python 入口。
- [普通提示词](../../src/create/agent.js) 保留通用原则。具体流程放在 [技能目录](../../src/create/skills/)，使用说明收在 [Agent 文档索引](../../src/create/docs/index.md)。/docs 面向运行时，仓库维护流程留在 .agents/docs。更新 SDK 后运行 `python3 resources/notebook/reference.py` 生成 /sdk/index.jsonl。
- 改能力时同步工具参数、界面名称、技能、文档、示例和评测。用调试数据 context.budget 比较实际工具清单和定义大小，结合任务结果、工具调用数、用量和耗时评估。测试覆盖增量续接、上下文预算、后端切换及能力不可用时的行为。
