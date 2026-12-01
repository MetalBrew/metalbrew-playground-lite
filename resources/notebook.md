# Playground Notebook

Notebook 是基本仿真、运动性能分析、系统辨识以及视觉伺服和曲面雕刻共用的交互形式，共 21 份真实 Python 笔记本。项目声明纯 Python 计算、动力学控制或运动学位置控制，按需初始化 CPython（Pyodide）、MuJoCo WASM、求解器和科学计算包。网站运行时只请求本站资源。

Lite 的 MJB 与浏览器 MuJoCo 均使用 `4.0.1`。重新导出时须确认原生版本与 `package.json` 中的 WASM 版本一致，并同步更新模型、元数据与预览。Pyodide 使用 npm 锁定的 `314.0.8`，加载清单只选择当前版本目录。

Locus 在 Worker 中使用单线程 ONNX Runtime WASM。在双腕目标经过工作空间投影后，网络接收 `poses[1,2,7]`；身体偏航在求解前移除，在应用关节结果时恢复。Cadence 根据完整动力学机型按需加载，原有 DAQP 与模型显式查询在 Playground 包中使用。

[Lite Python SDK 与 Notebook 开发规范](notebook-sdk.md)规定了 OS 同名接口及浏览器异步边界。仿真专用代码放在 `metalbrew_playground`，OS SDK 对齐代码放在 `metalbrew_sdk`。

## 目录与职责

- `src/scenes/<demo>/`：每个例程自己的 `intro.md`、标准 `notebook.ipynb` 和加载入口，仅场景几何或专属 IO 需要时增加 `geometry.py`、`io.py`，核心算法直接写在 Notebook；`metadata.metalbrew.inputs` 配置适用输入的默认开关，运动学项目不显示外力拖拽。
- `src/notebook/index.js`、`style.css`：共享笔记本窗口、CodeMirror Python 编辑器、富输出、下载与重置。`inputs.js` 按需加载三维输入，`widgets.js` 在单元格输出区呈现 Python 控件；介绍、重置场景按钮和时间栏与应用场景共用 `ui.js` 的组件和样式。
- `src/notebook/environment.js`：声明物理模型、索引和 Python 包依赖，以配置和资源 URL 判断环境是否一致。
- `src/notebook/runtime.js`：管理解释器 Worker 的连接、暂停、复用与释放，生命周期独立于笔记本界面。
- `src/engine.js`、`src/qp.js`：基本仿真与应用场景共用的 MuJoCo 和 DAQP 下载、初始化入口。
- `src/python/metalbrew_sdk/`：与 OS 对齐的机器人接口及浏览器适配；`src/python/metalbrew_playground/`：环境、Notebook 与场景模块命名空间。两个 `.pyi` 文件分别描述机器人和 Playground 桥接。
- `src/notebook/worker.js`：Python 命名空间、MuJoCo 物理时钟、执行器与扰动通道；不内置各实验的控制器。
- `public/notebook/`：七自由度右臂、完整双臂、Semi-LV1 及 Semi-LV1 Lift 动力学模型及索引。位置项目使用 `public/scenes/` 中的现有应用场景物理资源，不复制另一套模型；视觉网格按公共模型身份复用。
- `public/python/`：按锁定版本准备的解释器、标准库、NumPy、SciPy、Matplotlib、Pillow 及其依赖，作为生成与发布输入，随独立仓库提交。

## 资源准备

在 Lite 目录运行 `npm ci` 会准备本站 Python 资源，`npm run dev`、`npm run build` 也会补齐资源。仅开发准备阶段下载锁定的 Python wheel 和递归依赖，并校验官方锁文件中的 SHA-256；浏览器不访问 CDN。

从仓库根目录重新导出物理模型：

```bash
uv run --project ../metalbrew_os_beta --no-sync python resources/native.py resources.notebook_model
```

物理导出保留惯量、关节参数和碰撞凸包，去掉无关视觉网格；不会修改正式 SDK 或本地 Playground。视觉导出中的 `DECIMATE_VISUALS` 默认关闭。

## 加载与缓存

笔记本按配置共用独立的 MuJoCo、求解器、Pyodide、Python 包和机器人视觉资源，例程目录只维护各自的说明、代码和配置。资源 URL 携带内容哈希，开发服务与 `vite preview` 对这些版本化资源返回 `Cache-Control: public,max-age=31536000,immutable`。更新内容会生成新 URL；普通请求遵循浏览器 HTTP 缓存，不强制重新下载。

资源使用普通 HTTP 缓存请求，通过 Resource Timing 识别缓存命中，避免 `only-if-cached` 探测产生 `ERR_CACHE_MISS`；缓存命中的资源不计入下载进度，无需依赖本地存储的历史标记。Pyodide 的两份 JavaScript 入口也由同一下载器加载，从已下载字节创建模块，避免解释器初始化时再次请求无版本入口。当前锁定版本通过 `createPyodideModule` 接入其 Emscripten 入口，升级 Pyodide 时需核对此实验性参数。公共资源按实际大小排列，已缓存项一次性置前，NumPy 始终紧跟 Pyodide，准备就绪始终在末尾。跨目录类别切换立即进入加载界面，同类切换保留 500ms 快速加载判断；模型淡入、加载最短时长和侧栏切换共用同一流程。各资源并发下载，独立组件在自己的依赖满足后立即初始化：MuJoCo、DAQP、Pyodide 与视觉模型可重叠准备；NumPy 及其他包的下载提前并发进行，安装等待 Pyodide 和包依赖就绪；NumPy 先于依赖它的 SciPy、Matplotlib 初始化。应用场景中的 ONNX 会话和粒子引擎也各自准备，不等待全部文件下载完毕。单个 Worker 中的同步初始化仍由浏览器顺序执行，不额外创建线程。

列表只显示加载旋转和完成打勾两种状态，缓存命中或下载完成不等于初始化完成。界面依次关注每项至少 160ms，但其他行始终反映真实状态，视觉停留不参与下载和初始化调度。总进度在需要下载时分配 70% 给非缓存资源的实际字节进度，30% 均分给各组件初始化和最后的场景就绪；全部命中缓存时，初始化与就绪占 100%。当前初始化接口没有低成本的细粒度回调，采用固定整块预算，只有真实完成才计入，不按耗时伪造初始化百分比。模型淡入与 SDK 绑定属于最后的就绪阶段。

相邻例程的环境配置和资源版本一致时，保留已初始化的 Worker、Python 包、物理模型和 GPU 视觉资源，只重置实验状态。切换笔记本时撤去控制与外力、暂停物理时钟、结束当前执行、清理后台协程并创建新的用户命名空间；编辑内容随旧界面释放。无法及时结束执行时，800ms 后重建 Worker。只保留当前环境，切换到不同环境时释放旧环境，不累积后台场景；应用场景也按实际物理与视觉资源身份复用，不维护场景名称白名单。

基本仿真、应用场景和静态例程共用加载清单组装、模型准备、模型淡入、遮罩过渡和侧栏提交流程。无加载界面时统一使用不透明黑色遮罩，进入与退出各固定 200ms，采用对称缓动；即使资源瞬间就绪，也等进入动画完整播放后再退出。遮罩进入时保留旧画面的快照，完全遮住后再直接显示新场景，避免模型提前消失或双层淡入叠加导致视觉速度不一致。切换项目始终恢复目标场景的默认相机，资源复用不保留旧视角。这个视觉等待不参与 500ms 加载界面阈值判断，也不阻塞下载或初始化。需要加载界面时继续使用半透明黑色遮罩与高斯模糊。开启减少动态效果时跳过进入等待。百分比通过 180ms 的缓动追上实际进度，初始化预算的整块增加也平滑显示；最后等待显示达到 100% 后再展示就绪勾选。

视图留白由主页面统一监听侧栏与导航尺寸，不由 Notebook 单独管理。加载时先等旧侧栏隐藏，再应用目标项目的布局，完成相机留白后才显示占位图；布局尺寸样式随公共页面加载，不依赖解释器界面模块的下载时机。留白按未受动画位移影响的 CSS 尺寸计算，占位图使用与相机投影一致的水平偏移；模型淡入和侧栏重新出现均不再改变构图。过渡帧按图片实际屏幕位置捕获。Notebook 物理时钟在进入完成后启动。

正式静态部署时，托管服务器也应为带内容版本的资源提供等效缓存响应头；Vite 插件只管理开发与本地预览服务，源代码和 HTML 不受此长期缓存策略影响。

### 模型编码与静态压缩

`pack.py` 导出完成后调用 `resources/compress-models.mjs`，为 glTF 的顶点属性和索引添加 `EXT_meshopt_compression`。也可用 `node resources/compress-models.mjs` 压缩已导出的资源；重复运行会跳过已编码模型。只进行无损编码，不减面、不量化、不重排顶点或索引；编码时逐字节解码比对，保留软体顶点和录制数据的对应关系。编码后的 BIN 继续按内容哈希共享，场景清单只引用实际资源；仅编码变化时同步现有录制的模型版本，不改动帧数据。

Vite 启动和构建时，`resources/compression.mjs` 自动生成 `public/encoded/<内容哈希>.wasm.gz` 和 `.bin.gz`。产物不进 Git，正式构建仅保留压缩版本，移除对应的原始 WASM/BIN 副本。资源清单保留逻辑 URL，另声明传输 URL、压缩后大小与解压后大小。公共 `Downloads` 按实际压缩字节报告下载进度，完整下载后通过浏览器 `DecompressionStream('gzip')` 解压，再交给 MuJoCo、ONNX、Pyodide 或模型解码器。解压完成才标记资源完成，组件的初始化继续计入公共加载流程。

将完整 `dist/` 部署到静态托管即可，无需为 `.gz` 配置 `Content-Encoding`；这些文件是应用主动读取的 gzip 数据，应按普通二进制文件返回，不要配置服务器自动解压。建议 `encoded/*` 与带版本查询的资源使用 `Cache-Control: public,max-age=31536000,immutable`，HTML 保持正常更新检查；托管平台仍可对 JS/CSS 启用常规 HTTP gzip/Brotli。开发、HTTP/HTTPS 和正式构建使用同一条下载与解压路径。

每个 Notebook 只声明实际使用的 Python 包：B 组与 C05 为 NumPy，视觉伺服为 NumPy/Pillow，绘图例程为 NumPy/Matplotlib，工作空间与摩擦辨识再增加 SciPy。包的传递依赖由 Pyodide 锁文件递归解析，下载、安装、运行环境版本面板和加载列表共用这份声明。所有可能用到的 wheel 会随站点部署，但不会被未声明的例程预加载；用户自行引入额外依赖需要相应增加项目声明。

## 执行与输入

动力学 Notebook 通过 `Runtime.prepare()` 配置控制，以 `async with runtime.session(control)` 管理使能，`await runtime.run(control, step, duration=...)` 执行逐周期同步回调。回调从 `state.read()` 读取反馈、写入 `state.command` 或 `state.target`。应用场景的位置循环采用 `Simulation.session()`。

仿真时钟使用固定模型步长；负载较高时允许仿真减速。停止时撤去动力学控制指令，重力和被动阻尼继续生效。Python 与物理计算在同一 Worker 内推进；停止超时会重建 Worker 并保留用户代码。

3D 手柄只改变 `Handles.target_pose()`。IK、阻抗等代码读取该输入后自行决定控制行为。鼠标拖拽通过屏幕平面上的弹性位移产生外力，作用在选中的右臂连杆上，松手撤销；物理步内以抓取点速度计算阻尼并限制外力，辅助球与连丝不参与地面反射。Notebook 物理模型启用同臂、双臂及底座自碰撞，并排除明确的装配连接面重叠。

`Simulation.external_torque()` 表示仿真显式施加的关节外力矩（含拖拽投影）；`estimate_wrench(J, torque)` 使用带正则项的雅可比最小二乘映射估计末端等效六维力。后者不是实体末端传感器测量，连杆受力或接近奇异位姿时应按等效量理解。

## 内容与编辑

正文与代码交替组织，界面说明首次出现时介绍；后续例程按自身控制逻辑解释用途、SDK、公式和参数实验。代码可任意编辑，修改只保留在当前笔记本实例中，刷新或重新进入例程后恢复原始内容，不写入本地存储；不允许增删单元格或编辑正文。从头运行只重建 Python 命名空间，保留机器人的实际姿态和速度；例程通过 `await move_joints(runtime, control, home)` 由动力学平滑回到工作姿态。“重置笔记本”恢复原始代码、变量、输出和控件，保留物理状态；“重置场景”停止控制并恢复机器人与物体，保留代码和变量，雕刻保留所选曲面。下载得到含修改代码、执行次数、文本和图像输出的 `.ipynb`。

整个右侧栏统一滚动，Notebook 标题栏吸附在顶部；长输出区域最大高度为 600px，可完整展示常规 Matplotlib 图表，可独立滚动。动力学例程通过 `metadata.metalbrew.force` 设置拖拽力度范围与默认值，滑条在默认值附近吸附。笛卡尔阻抗与导纳以 1 kHz 更新控制反馈，其余例程默认 100 Hz。

正文使用 Marked 解析 Markdown，KaTeX 处理 `$...$` 行内公式和独占行的 `$$...$$` 公式。数学字体通过 npm 依赖打包到本站。左侧例程列表内部滚动，所有分组默认展开；运行环境作为并列的独立面板，按实际项目依赖固定显示版本和项目链接，两侧栏共用底部边距，短内容卡片填满剩余高度；环境条目增减复用右侧卡片的高度动画，例程目录随之平滑伸缩。目录长名称可换行，列表隐藏滚动条、左右内边距相同，末项与底边保留内边距；列表可滚到标题后方，通过列表自身的渐变遮罩隐藏，不改变卡片背景透明度和毛玻璃。各屏幕断点只调整左栏容器宽度，不单独覆盖目录卡片宽度或右栏底边。右栏按“有 Notebook / 无 Notebook”采用各自默认宽度，同类型切换保留拖动宽度，跨类型切换恢复对应默认值；纯计算项目使用中右区域的响应式布局。

Python 桥接模块的静态检查需指定所在目录：

```bash
uv run --project ../metalbrew_os_beta --no-sync ty check --extra-search-path src/python src/python
```

单元格通过 `metadata.metalbrew.collapsed` 配置默认折叠，折叠时显示五行高度，展开开关叠加在完全遮住底部的渐隐遮罩上，展开后在 Python 左侧使用收起图标；代码自动换行并保持续行缩进；输出独立保留。次要配置与辅助函数可拆入折叠单元格，核心算法保持展开，重置恢复默认状态。详细编写规则及编号约定以 [SDK 与 Notebook 开发规范](notebook-sdk.md) 为准。
