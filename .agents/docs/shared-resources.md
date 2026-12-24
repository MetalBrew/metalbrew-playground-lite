# 公共实现和资源索引

[返回 AGENTS.md](../../AGENTS.md)

写新模块前从表中进入实际调用方。优先调整配置、复用公共渲染或在原模块补齐通用能力。只被单一例程使用的状态、UI 和资产继续放在该例程。

## UI 和动画

| 需要 | 入口与用法 |
| --- | --- |
| 基础样式与主题 | [lite-ui.css](../../src/ui/lite-ui.css)、[theme.css](../../src/ui/theme.css)、[theme.js](../../src/ui/theme.js) 管常见布局、控件和颜色。场景样式继承变量，只定义自身差异。 |
| 图标 | [IconPark](../../src/ui/icon-park.js) 、[自定义图标](../../src/ui/custom-icons.js) 和[浏览器标志](../../src/ui/icons/) 全量构建到本站 `/icons/`，索引为 `index.txt`。页面按图标导入，复用 [glyph、renderGlyph](../../src/ui/lite-icons.js)。例程 HTML 使用 `i[data-icon]`。 |
| 字体 | `--font-sans` 为 Adobe 思源黑体 CN 2.005R 可变版，按 OFL 改名 Lite Han VF。使用原生 `font-weight` 250–900。`uv run resources/fonts/build.py` 生成覆盖源字库全部字符的 [WOFF2 分片](../../src/ui/fonts/)，浏览器按需加载。代码用 `--font-mono`。授权见 [licenses](../../public/licenses/)。 |
| 例程与首页 | [例程面板](../../src/ui/home.js) 与 [公共页面结构](../../src/ui/scene-controls.js) 统一生成面包屑、标题和标签。双语 HTML、图标与动态状态遵循 [首页规范](scene-home.md)，复用 [home.css](../../src/ui/home.css)。 |
| SIM 交互屏 | [面板](../../src/ui/hmi/screen.js)、[布局](../../src/ui/hmi/screen.css) 与 [状态机](../../src/simulation/robot.js)。参考 metalbrew_hmi 的 satellite/app_probe/ui.inc、status.inc、tasks.inc 和 assets/home.py。英文保留设备专用 Barlow Condensed，中文使用全站思源黑体。 |
| 侧栏、切换和窄屏 | [workspace.js](../../src/ui/workspace.js)、[sidebar.js](../../src/ui/sidebar.js)、[mobile-layout.js](../../src/ui/mobile-layout.js) 管工作台两侧栏、响应式区域和进入退出。规则和设备边界见 [手机与窄屏 UI](mobile-ui.md)。创作区域共用 [authoring/panels.js](../../src/authoring/panels.js) 和 [create/sidebar.js](../../src/create/sidebar.js)。 |
| 滚动边缘渐隐和模糊 | 所有滚动内容在窗口或面板上下截断处（包括设置、例程、动作列表、Agent 消息）统一使用 [list.js](../../src/ui/list.js) 的 `edgeViewport(className, content)` 与 [list.css](../../src/ui/list.css)。将唯一的滚动容器作为首个子元素，调用 `observeScrollEdges(滚动容器)`，销毁时调用返回的清理函数。滚动视口从面板顶部铺到底部。上下两边分别判断，只有固定控件或信息所在的边缘才加渐变模糊。标题固定叠在顶部渐变区内，内容从标题下方滑过。底部默认不加渐变，有输入栏等控件时设置 `--edge-bottom: var(--edge-tail, 0px)`。只有滚动内容参与透明度遮罩，模糊层采样面板本身，避免叠加额外底色。用完整标题区高度设置 `--edge-overlap`，高度可变时传入 `observeScrollEdges(滚动容器, 标题栏)`，底部留白用 `--edge-space`，行间距用 `--edge-gap`。 |
| 横向滚动与文字渐隐 | [list.js](../../src/ui/list.js) 的 `horizontalList(box, className, options)` 返回 `{ track, append }`。在 `track` 上更新列表或用 `append(item)` 追加元素。列表内置 `horizontalWheel(list)`，独立横向滚动区域也可直接使用它。纵向滚轮平滑横移，到边缘后交回外层滚动。原生横向手势和缩放不受影响，开启减少动效时直接定位。会话快捷标签和机器人占用列表只在被截断的一端或两端显示透明度蒙版，通过 `fade` 指定宽度（像素）。纵向会话列表使用 `edgeViewport(className, content, { blur: false })`。图片流单独指定 `{ autoFollow: true, blur: true, fade: 32 }`，追加图片时滚动到末尾并保留渐变模糊。 |
| 列表与选择 | [list.js](../../src/ui/list.js) 的 `updateKeyedList` 按稳定键复用行。目录项、动作、工具和配置用同类数据生成。 [choice-state.js](../../src/ui/choice-state.js) 提供统一选择状态。 |
| 按钮和提示 | [controls.js](../../src/ui/controls.js) 提供 DOM 按钮、菜单与浮层定位。[prompt.js](../../src/ui/prompt.js) 提供确认和输入对话框。动画时长、曲线与系统减弱动态效果设置由 [lite-motion.js](../../src/ui/lite-motion.js) 提供。 |
| 对话框、弹层、开关 | [dialog.js](../../src/ui/dialog.js)、[overlays.js](../../src/ui/overlays.js)、[toggle-field.js](../../src/ui/toggle-field.js)。沿用组件的焦点、键盘、可访问名称和状态语义。 |
| 动画时序 | [lite-motion.js](../../src/ui/lite-motion.js) 提供时长、缓动和减少动态效果等配置。[workspace.js](../../src/ui/workspace.js) 管工作台布局。 |
| 展开、收起与背景渐变模糊 | 探索页与工作台顶栏复用 [brand.js](../../src/ui/brand.js) 的 `createHeaderBackdrop`，由各自主题设置渐变底色。Notebook 大图、环境详情和机器人面板共用 [focus-motion.js](../../src/ui/focus-motion.js) 的矩形弹簧过渡及 [focus-backdrop.js](../../src/ui/focus-backdrop.js) 的分层背景。多实例和模拟 HMI 按合并后的尺寸共用一层背景，放在顶栏控件下方。 |
| 加载、进度和占位 | [loading-screen.js](../../src/ui/loading-screen.js)、[loading-progress.js](../../src/ui/loading-progress.js)、[loading-step.js](../../src/ui/loading-step.js) 管加载界面、百分比滚动与步骤。资源状态来自 [Downloads](../../src/scenes/downloads.js) 与实际初始化状态。 |
| 播放和姿态过渡 | [playback-controls.js](../../src/ui/playback-controls.js) 为播放、倍速和进度条，[demos/](../../src/demos/) 为录制播放，[pose-transition.js](../../src/simulation/pose-transition.js) 为动作进入、跳转和归位过渡。 |
| 创作工作面板和设置 | [settings.js](../../src/ui/settings.js) 统一管理通用和模型设置。 [authoring/](../../src/authoring/) 共用 API 配置、模型字段、面板与样式。[python/editor.js](../../src/python/editor.js) 共用 Python 编辑器。私有 Harness、媒体流程和任务协议位于各自的 [例程目录](../../src/scenes/)。 |
| 例程状态与控件 | [scenes/shared/](../../src/scenes/shared/) 放共享状态渲染、条码和液体等。[A07](../../src/scenes/A07_tangram/build/) 和 [A12](../../src/scenes/A12_coffee/build/) 的私有模型在各自的 build 目录内。[自动化例程](sim2real-workcells.md)使用[公共 SDK](../../src/python/metalbrew_sdk/) 和[圆柱、杯垫模型](../../src/scenes/shared/build/tags/)。[teleop/controls.js](../../src/teleop/controls.js) 提供遥操的标准输入控件，手指共用 [hand-skills.js](../../src/teleop/hand-skills.js)。 |

首次进入和切换例程时，`loadingPlan` 按例程配置及已启动的组件一次列出加载项。场景逻辑与画面并行准备。进入工作台就显示左侧目录，场景就绪即开放交互，右侧栏缓动进入。各任务按下载量和初始化完成事件更新进度。百分比平滑追赶实际进度，各位数字同步进位。
数字停在 100% 后与步骤列表一起退场，再淡出占位图和遮罩，让 3D 画面出现。动画只控制视觉呈现。快速切换取消旧动画，减少动态效果时直接应用终态。滚动遮罩只改变列表边缘，卡片背景与毛玻璃保持在共享样式中。

## 仿真和运行环境

| 需要 | 入口 |
| --- | --- |
| 场景身份、预览、包与加载清单 | [scenes/index.js](../../src/scenes/index.js)、[scenes/resources.js](../../src/scenes/resources.js)、[vite.config.js](../../vite.config.js) 中的 `virtual:scene-resources`。按真实资源身份比较和复用，按目录注册场景专属额外资源。 |
| 工作台环境详情 | [workspace-information.js](../../src/ui/workspace-information.js) 用统一的面板呈现场景运行配置、仿真状态、当前工作区已加载的 Python 环境和包版本，以及构建详情。公开构建信息由 [Vite 配置](../../vite.config.js) 注入。 |
| 渲染、相机、姿态与材质 | [rendering/stage.js](../../src/rendering/stage.js) 和 [rendering/](../../src/rendering/)。遥操和夹爪 Notebook 共用[相机面板](../../src/teleop/wrist-camera-panels.js)及[仿真相机渲染](../../src/rendering/wrist-camera-view.js)。Notebook 的[真机预览](../../src/sim2real/camera-preview.js)使用现有设备连接。 |
| MuJoCo、动力学控制、DAQP 和姿态推理 | [engine.js](../../src/simulation/engine.js)、[physics.js](../../src/simulation/physics.js)、[worker.js](../../src/simulation/worker.js)、[qp.js](../../src/simulation/qp.js)、[robot-inference.js](../../src/simulation/robot-inference.js)、[supersonic-lite.js](../../src/simulation/supersonic-lite.js)。 |
| Notebook、Pyodide 和 SDK | [notebook/environment.js](../../src/notebook/environment.js)、[notebook/runtime.js](../../src/notebook/runtime.js)、[python/runtime.js](../../src/python/runtime.js)、[python/session.js](../../src/python/session.js)。教学和模块归属见 [Notebook 与 SDK 开发指南](notebook-sdk.md)。 |
| 真机连接、面板和动作会话 | [sim2real/](../../src/sim2real/)。传输语义和设备分工见 [设备与录制开发](devices.md)。 |

## 工作区公共模块

[assets.js](../../src/workspace/assets.js) 提供按需加载的模型清单，Agent 可在 `/assets/index.json` 查看。
执行 `python3 resources/notebook/robot_assets.py` 更新机器人与桌子视觉资源索引。
公共脚本通过 [modules.js](../../src/workspace/modules.js) 注册。
项目内可按需导入 `@lite/shared` 下的液体、条码、状态、包裹位姿、显示配色，也可使用 `@lite/ui/typography.js` 的 Canvas 字体、`@lite/ui/playback-controls.js`、`@lite/ui/choice-state.js`、`@lite/teleop/hand-skills.js`、`@lite/rendering/indicator-glow.js` 和 `@lite/rendering/render-state.js`。

## 模型、预览和录制

| 需要 | 现有资源 |
| --- | --- |
| 机器人视觉网格、各物理后端与 SDK 环境 | [public/models/](../../public/models/)、[public/physics/](../../public/physics/)、[public/notebook/](../../public/notebook/)、[public/python/](../../public/python/)。共享场景环境见 [src/scenes/shared/runtime/](../../src/scenes/shared/runtime/)，包括 `position`、`lift`。 |
| 机器人升降台与末端 | B01–B07 使用[可动升降台和夹爪](../../resources/notebook/model.py)。固定高度场景通过 [mount_lift](../../resources/models/lift.py) 保持原基座高度和关节索引。左右腕按变体各装一种[末端](../../src/scenes/shared/build/robot/end_effectors.py)，检查占位块是否已移除。 |
| 教学场景分配 | A01、B08 共用 [shared/tabletop](../../src/scenes/shared/build/tabletop/)，B08 默认使用 `shared/tabletop/hand`。B09、B10 和 C01 共用 [shared/tags](../../src/scenes/shared/build/tags/scene.py) 的圆柱、杯垫和相机配置。注册入口见 [catalog](../../src/scenes/index.js)。 |
| 原生模型导出、打包和压缩 | [resources/native.py](../../resources/native.py)、[export.py](../../resources/models/export.py)、[pack.py](../../resources/models/pack.py)、[compress-models.mjs](../../resources/models/compress-models.mjs)。需要更新 KeyIK Hands 时显式使用 `--weights`，按 [实际脚本](../../resources/models/supersonic_lite.py) 生成 SuperSonicLite。 |
| 工作区封面与投稿 | scene/ui/preview.webp 随包导入导出。见 [创作与发布](workshop.md) 和 [工作区拍摄](../../src/workshop/cover.js)。 |
| 场景封面和加载预览 | [capture.mjs](../../resources/previews/capture.mjs)、[convert.py](../../resources/previews/convert.py)、[preview.js](../../resources/previews/preview.js)。构图和交付规则见 [新例程工作流](new-scene.md#缩略图和加载占位)。 |
| XR 录制和产品内播放 | [resources/recorder/](../../resources/recorder/) 采集和整合，[src/demos/](../../src/demos/) 运行产品内播放。录制需与模型版本、物体顺序和形变布局匹配。见 [设备与录制开发](devices.md#xr-录制)。 |

[工作区几何转换](../../src/workspace/geometry.js) 通过[共享队列](../../src/workspace/geometry-pool.js)按需启动 [CAD Worker](../../src/workspace/cad-worker.js) 或[网格 Worker](../../src/workspace/mesh-worker.js)。
CAD 使用锁文件中的 [occt-import-js](https://github.com/kovacsv/occt-import-js) 和 Open CASCADE。
构建从该包的 dist 读取 JS 配套的 WASM，输出许可与来源到 licenses/occt/。更新或替换时按上游构建说明成对生成 JS 和 WASM，重建网站并测试 STEP 和 IGES 标准件。
转换和定位的区别见 [CAD 位姿精修](../../resources/cad-pose/README.md)。

[模型打包](../../resources/models/compress-models.mjs) 对 meshopt 数据块去重，同一例程的末端变体共享一个 geometry.bin。
机器人公共网格单独缓存。工作区按需将已解码的刚体[另存为 OBJ](workspace-runtime-plan.md#编辑和复用几何)。
Vite 由 [compression.mjs](../../resources/models/compression.mjs) 生成带内容哈希的 gzip 传输资源。
清单保留逻辑键、版本 URL 和传输体积，公共下载器负责解压和缓存。录制绑定对应的模型版本。更多发布规则见 [部署与访问控制](deployment.md)。

### RUA 视觉

[授权目录](../../src/vision/catalog.js)解析模型声明。[视觉 Worker](../../src/vision/worker.js)按工作区复用局部几何、WASM 和推理会话。
分割首次调用才下载两份量化 SlimSAM 权重及 ONNX Runtime，来源和许可保存在 [public/vision/slimsam](../../public/vision/slimsam/)。
同一张图可重复交互，不向外部服务器发送图片。接口见 [RUA API](notebook-api.md#rua-机器人直推)。
