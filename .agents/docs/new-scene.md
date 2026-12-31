# 新例程工作流

[返回 AGENTS.md](../../AGENTS.md) · [公共实现和资源索引](shared-resources.md)
浏览器内创作、导入和发布用户项目见 [MetalBrew WorkShop](../../src/create/docs/workshop.md)。以下流程用于仓库内置例程。

## 创建检查清单

Agent 在开工前和完成后各对照一次。本例记事本保存产品目标、功能边界、核心约定和可复用的关键验收结论。

### 开工前

- [ ] 写清用户要观察或完成的核心任务。从 [catalog](../../src/scenes/index.js) 找一个最接近的例程，确认可复用的模型、后端、UI 和资源。
- [ ] 确认分类、可用编号和例程 ID，确定专属代码与资源的归属。
- [ ] 遵循[模型保存策略](../../src/create/docs/scene.md#根据用途选择保存方式)。
  例程的 OBJ、CAD 源文件与对应的 `.lite.obj.gz` 放在 `build/assets/` 根目录。
  大型 CAD 预编译后再交付，已分件绑定的高精度模型沿用 Meshopt，并附可分发的原件。测试冷启动，预编译命中时不应请求 OCCT。
- [ ] 确认右侧栏职责、桌面与手机的功能边界。
- [ ] 确认需要的后端、遥操、Notebook、Sim2Real 或其他能力，复用现有标签或定义标签，选用现有共享模块和控件。
- [ ] 按 [Notebook 与场景模块的边界](notebook-sdk.md#notebook-与场景模块的边界) 设计数据流。
  教学例程在 Notebook 中展示设备操作。操作型例程可以只提供 HTML 面板，由例程自己的任务脚本管理设备和流程。

### 完成后

- [ ] 交付 catalog 注册、页面入口、双语文案、预览和例程资源。
- [ ] 有自定义 SIM 操作时，通过 [scene_command](../../src/create/docs/scene.md#例程指令) 向全局 Agent 和本地桥接提供同一入口。核对面板与工具的参数边界、状态反馈和可复现性，验证无需点击页面即可操作。
- [ ] 提供例程名称、面包屑、介绍、能力标签和本例需要的操作，并使用适用的公共模块。有录制的例程在中英文首页的遥操入口后提供 `#demo`，检查桌面、手机均可播放并返回。
- [ ] 有 Notebook 时检查双语 Notebook 的默认视图和下载文件。初始化独立成格并默认折叠，首个核心操作单独展开，参数和输出使用 SDK 原生单位。冗长代码可展开编辑，关键步骤独立可见，文字说明紧邻相关代码。
  逐格练习和从头运行都能执行。确认场景模块没有设备访问、桥接或仿真真值捷径。
- [ ] 带夹爪的 Notebook 检查左右腕和头部预览。用模拟帧验证真机来源切换和关闭清理，无需连接设备。

## 1. 确认目标和先例

先用一句话写清用户要观察、操作或创造的内容。
在 [例程目录](../../src/scenes/index.js) 找运行模式与任务最相近的页面，从 `playground.json`、双语首页和可选脚本了解资源与控制入口，复用它调用的公共实现。

## 2. 归类与编号

| 分类 | 决定依据 | 示例 |
| --- | --- | --- |
| A 应用场景 | 在具体情境中完成有明确意义的任务 | 快递分拣、咖啡机 |
| B 基本例程 | 解释运行原理、控制量或算法的基本行为 | 关节反馈、灵巧手、AprilTag 定位 |
| C 自动化 | 组合感知与控制完成实际任务 | 圆柱取放 |
| E 标定 | 采集数据、求解或复核标定参数 | 双腕互标、探针采集 |
| D 实验室 | 用户自由创作、编排或探索开放输入所生成的内容 | 动作生成、视频模仿 |

分类由主要体验决定。Notebook、遥操、Sim2Real 能力和仿真参数由配置决定。确实无法归入现有组时，分配未用的组字母，在 catalog 和双语文案中定义新分类、边界与顺序。

使用 `XNN_snake_case`，组字母大写，短名用有含义的英文名。展示序号由 catalog 在组内从 01 连续生成。
下架时将专属建模源文件移至仓库外归档。调整展示顺序无需改动资源 ID。新增前检查在架例程，避免 ID 冲突。

把同一个 ID 用于 catalog、`?scene=`、页面入口、独有原生和公共部署资源、Notebook 场景元数据与相关录制。每个工位只维护一份环境。执行器由 `playground.json` 中的 `robots[].effector` 指定。
共享模型和预览放 `shared/` 并按身份引用。重命名同步调用方、导出工具、资源与录制元数据，删除旧路径和 URL 别名。录制需要校验新模型身份以及数组布局，保留仍匹配的帧和时间数据。

## 3. 选交互与后端

按 [工作区规范](workspace-runtime-plan.md) 配置模式、执行器和能力。使用动力学控制。遥操默认使用 KeyIK，可切换到 PolicyIK。
真机控制受设备和 SDK 支持范围约束。粒子、液体等特殊行为由项目扩展提供。

## 4. 实现目录和右侧栏

1. A、B、C、E 在 `src/scenes/<ID>/` 提供 playground.json、ui/home_zh.html、ui/home_en.html。
   按需提供世界 XML、Python、Notebook 和脚本。目录按配置文件自动发现。私有资源按 [目录归属](repository.md#目录结构) 放置。
   仓库中将双语 Notebook 放在 `notebooks/{zh,en}/notebook.ipynb`，面板放在 `panels/<名称>/`，设备操作和计算脚本放在 `tasks/`。场景标准扩展继续放在例程的 `scripts/`。
2. 通过 `playground.json` 的 `panels` 数组配置一级侧栏，首项默认打开。参考[例程配置](../../src/create/docs/formats/playground.md#工作区面板)。面包屑、名称、能力标签由公共组件生成。[首页](../../src/create/docs/scene-home.md)以 HTML 穿插说明、状态、控件和带图标的引导卡，全文连续展示。遥操、聊天和工作区各自独立。
   场景重置、执行器选择和机器人状态在顶栏。
3. [标签](../../src/scenes/features.js) 标识引擎、遥操、真机或实验室功能。检查双语切换、窄屏布局和导入导出。
   禁止原例程目录的网络请求后，导入到另一个工作区，确认仍能恢复控件、状态变化、道具、相机和末端切换。

D 系列在同一目录放置 playground.json、index.js 和ui/home_zh.html、ui/home_en.html，使用[已有实验室入口](workspace-runtime-plan.md#实验室)。
普通例程通过工作区提供动态面板，无需为每个例程新增路由或框架分支。

### 工位构建

1. 为 `mode: "workcell"` 指定工位键 `model`。复用已有工位只需引用模型键。
   新增私有模型在本例程的 `build/scene.py` 实现 `create_scene(grippers)`，共享工位由 `shared/build/<工位>/scene.py` 提供同一入口。
   导出器按工位键去重。LV1 支持 `gripper`（默认）或 `hand`，升降版只支持夹爪。多个机器人可共用环境并各自选择执行器。
2. 从 [RobotScene](../../src/scenes/shared/build/robot/scene.py) 组合机器人、环境和物体。
   用 `camera` 设置取景，需要时在 `prepare_export()` 中完成腕位对齐后的布置。
   通过 `export_metadata()` 提供扩展数据，模型引用使用[具名绑定](workspace-runtime-plan.md#模型引用)。
   额外 JSON 由 `export_resources()` 返回，文件名列入配置的 `resources`。
   专属渲染和物理处理留在场景侧，可参考[爆米花](../../src/scenes/A05_popcorn/build/scene.py)。
3. LV1 本体、关节和相机以公共模型为准。[末端装配](../../src/scenes/shared/build/robot/end_effectors.py)统一提供左右 TCP 和腕部相机。
   在 `robots[].pos` 配置基座位置，与离线取景使用的 base_x、base_z 保持一致。调整初始关节用 arm_home、head_home（偏航和俯仰，弧度）。额外相机放在环境中并使用独立名称。工具附件、接触对和任务约束可在工位中定义。
   导出器逐项比对本体坐标、关节、末端传动、TCP、光学安装和视场。
   公共 MJCF 由独立的空环境 RobotScene 生成，修改机器人定义后运行不带参数的 resources.notebook.templates，更新两种末端的公共模板及全部工位。
4. 从仓库根目录验证模型。以下命令只生成临时产物。确认后为导出命令追加 `--publish` 更新指定工位，再执行 `resources.notebook.templates` 生成对应 MJCF。
   `world.xml` 只定义环境。任务附件和约束经 `configure_mounts` 补充并写入 `mounts.xml`。若末端需要不同的腕部起点，导出器使用同一运动链计算差异并写入 `poses.json`。
   每种支持的末端都要验证。检查共享工位的所有使用者和相关录制。

```bash
uv run --project ../metalbrew_os_beta --no-sync --with mujoco==4.2.0 python resources/native.py resources.models.export shared/tabletop
```

### 简介写法

以「应用场景」的叙事为参考。先说明眼前是什么任务、为什么值得观察，再写操作中会遇到的关键现象或取舍。中文通常两到三小段，总计约 100–180 字可作起点，按题材自然增减。
目录摘要一两句，正文能让刚打开页面的用户理解它想表达的内容。工程过程、提交历史和操作步骤分别归开发资料或交互提示。中英文各自用自然语序，示例名称、能力、单位和操作含义一致。

### 缩略图和加载占位

- 先查 `entry.preview` 与现有布景。共享机器和构图可继续引用现有预览。场景需要独有构图时，在 playground.json 配置 `gallery.galleryCamera` 或沿用适用的分组相机。
- 加载占位使用深浅色 `preview.webp` / `preview-light.webp`，包含完整背景、地面与阴影，与实际初始相机及侧栏留白对齐。
  探索页单独制作深浅色 `gallery.webp` / `gallery-light.webp`，规格 720 × 480，生成 `.tiny.webp` 模糊占位。
  精选卡按现有规则用 `highlight.webp` 或探索图。
- 在仓库根目录运行 `node resources/previews/capture.mjs <模型ID>`，省略模型 ID 时生成全部加载占位图。探索图单独加 `--gallery`。
  脚本使用支持 WebGL 的 Chromium（可用 `BROWSER_BIN` 指定路径），自动调用 [convert.py](../../resources/previews/convert.py) 转码。常规构建直接使用已生成的 WebP。
  离线捕获和打包入口见 [资源索引](shared-resources.md#模型预览和录制)。确认生成文件被当前清单发现，再提交需要部署的产物。

## 5. 手机布局和能力

从 [手机与窄屏 UI 规范](mobile-ui.md) 确认该例程的设备入口，复用探索页准入、共享工作台底栏和触屏交互。标准遥操在手机上用配套录制提供体验，无录制时禁用探索入口，直链回到探索页。
可用的 Notebook、分析或创作在触屏提供主要操作。真机能力按公共设备规则显示。设计右栏时确保底栏半屏、滚动和展开时都能找到主要操作。
