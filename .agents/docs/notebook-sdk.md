# Notebook 与 SDK 开发指南

[返回 AGENTS.md](../../AGENTS.md) · [Notebook API 速查](notebook-api.md)

## 接入和职责

以 OS Beta 的 `metalbrew_sdk` 为接口基准。可移植的关节、设备、相机和控制会话归 [metalbrew_sdk](../../src/python/metalbrew_sdk/)，浏览器数据转换集中在包内的 `_browser.py`。Lite 专属的 `Simulation`、`Pose`、接触与外力、几何、虚拟 RGB-D、3D 手柄和富输出扩展归 [metalbrew_playground](../../src/python/metalbrew_playground/)。SDK 不反向依赖 Playground 教学逻辑。

- JS 宿主和编辑器、输出区、场景输入、运行调度由 [src/notebook/](../../src/notebook/) 管理。Pyodide 下载和会话支持由 [src/python/](../../src/python/) 提供，Notebook 和 Studio 共用。
- 各例程按现行入口组织中英文 `intro.md`、`notebook.ipynb` 及必要的 Python 模块，如 `geometry.py`。例程通用的教程原语才放进公共 Python 包。
- [场景入口](../../src/scenes/index.js) 自动加载当前语言的文档及例程目录直属的 `.py` 文件，无需单独的 `index.js`。私有模块用 `metalbrew_playground.scenes.<例程ID>.<模块>` 区分归属。环境状态由物理扩展管理并支持停止、检查点和恢复。环境与视图之间的桥接只服务于模拟和显示。JS 与 Python 桥接变化时同步 [类型声明](../../src/python/) 和受影响调用。
- 在 [environment.js](../../src/notebook/environment.js) 选 `dynamics`（完整执行器与动力学）、`kinematic`（现有位置后端和场景资源）或 `python`（无模型计算）。只声明实际使用的科学包。传递依赖从 Pyodide 锁文件和项目补充声明解析，不在浏览器运行期从 CDN 取代码、轮子或模型。引入 JPEG 解码时声明 Pillow。
- 同一环境由配置和资源身份判定。切换相同环境复用解释器、依赖和可用的模型，清理协程及用户命名空间。切换不同环境释放旧资源。初始化和会话启用走公共加载，资源就绪即可交互。[资源索引](shared-resources.md)

## Notebook 与场景模块的边界

- 单元格直接表达意图，保留可编辑参数、关键公式和明确的观测、执行、验收入口。只读关节用 `from metalbrew import robot` 和 `robot.right_elbow.q`，不启动控制会话。固定流程在内部管理会话，只在采集新帧、持续采样或执行动作等异步操作的边界保留一次 `await`。
- 中英文复用同一份 Python 实现。几何、识别与纯计算不持有设备；固定的会话和控制流程由对应实验对象管理。场景专属操作放在例程目录，通过 `pythonModules` 加载。不得通过私有 API 读取物体真值或修改验收结果。
- [双臂工作站](../../src/python/metalbrew_playground/manipulation/workcell.py)共用相机、控制和反馈流程。`scan`、`preview`、`correction` 不驱动设备，`transfer` 和 `run` 显式执行动作。错误直接结束操作并释放会话，不自动重试。运行、编辑和下载使用同一份 Notebook 源码。

## SDK 控制和迁移

在合适的动力学环境中，使用 SDK 会话执行普通同步 `step` 回调。浏览器在模型推理、会话和 I/O 等边界等待。原生 SDK 直接沿用回调、关节名和指令结构，外层使用原生同步会话。

```python
from metalbrew_sdk.robot import Runtime

runtime = Runtime(state_machine=False)
control = runtime.prepare(position_control=False)


def step(state):
    state.target[state.indices(("right_elbow_joint",))] = 0.8


async with runtime.session(control):
    await runtime.run(control, step, duration=1.0)
```

- `state.command` 顺序为 `kp/kd/q/dq/tau`，`state.target` 引用 `q` 行。`state.read()` 和分组读取复用三行反馈缓冲，保存跨周期数据时显式复制。按关节名读取可得到标量三元组。纯速度、力矩与扰动实验选动力学环境。
- `Runtime.ik()` 以世界系腕原点和 `wxyz` 表示位姿，三元组保持该侧最近朝向。Locus 从上一目标逐步向当前目标推进。精确工具位姿可用 `sim.model.fit_pose()`，该入口以当前关节值作种子并处理工具到腕的变换。明确世界系、米、弧度以及六维向量的线量在前、角量在后。
- 应用例程可用 `sim.move()` 平滑到达目标，或用 `sim.session()` 和 `sim.step(q)` 持续提交目标。仅位置环境的受控轴状态可用 `Simulation.snapshot()`。双类型的状态、相机、外力、接触和末端操作见 [Notebook API 速查](notebook-api.md)。
- `Cameras.next_frame(name)` 直接读取当前推送的 JPEG，按接口处理无帧。真机电机读取用已推送状态，缺少必需反馈时明确失败。不要引入序号、新鲜度等待或假反馈。虚拟 RGB-D 用 `sim.capture(name)`，用模型内参与世界外参反投影。反投影内参随焦距和采集模式更新。
- 支持真机的例程共用 SIM / REAL，默认进入仿真。Notebook 通过 `__SIM__` 与 `__REAL__` 明确区分环境特有操作，识别、数学和控制策略尽量共用。导出的 Notebook 可用 `METALBREW_BACKEND` 选择相应分支，迁移时按原生 SDK 安装依赖并配置现场连接。真实设备使能和安全边界见 [设备与录制开发](devices.md)。

## Notebook 语法与风格：最小抽象

新增或维护 Notebook、共享代码格和 Notebook 面向读者的接口时，遵循 **Minimal Abstraction（最小抽象）**。借鉴 CoffeeScript 去掉样板、让意图先出现的风格，继续使用标准 Python，不引入新语法。代码应直接说明实验在做什么，而不是让读者照着实现步骤组装运行环境。

- **少写中间步骤。** 只用一次、内联后仍一眼能懂的变量直接内联。带单位的参数、关键中间结果、可调整的实验参数和需要单独观察的值保留具名变量；不要用长表达式换少一行。
- **默认走常用路径。** 接口用合理的默认值，调用只传影响本次实验的参数。把固定的初始化、准备和连接合为一个明确的入口；不包一层只转发参数的薄壳，也不引入仅供一次调用的抽象。SIM / REAL、目标、速度等会改变实验或设备行为的选择仍应清楚可见。
- **短名要有语义，读值用属性。** 选简短、自然、能读懂的名字，别为了短而缩写。已有的状态或配置适合用属性读取；会采集、连接、移动、改写状态或需要等待的操作用明确的动词方法，不把副作用藏在属性里。
- **底层管理资源。** 在公共实现里统一管理连接、会话和资源释放，覆盖正常结束、停止和报错；面向实验者的入口不暴露不需要操作的 `Runtime`、`Session`、`Control` 等对象。必须显式选设备、指定模式或理解控制会话的实验，保留相应的公开接口和生命周期。场景专属 Python 模块仍只做纯计算，不得借此藏入设备访问。
- **只输出对实验有用的信息。** 保留可观察结果、指标及单位、需要读者处理的错误；省去重复的准备提示、调试转储和无关状态。
- **可以隐藏样板，不能隐藏课上要讲的动作。** 主循环可以只有一次 `await cycle()` 调用，但读者要能在此前的可编辑格里看到 `cycle()` 的定义，并顺着它读到本例的关键观测、决策和动作。共享代码展开后也应可查看、编辑和导出；场景关键动作默认展开。无需把通用 SDK 内部算法逐行搬进来。

交付前从头读一遍：能否不翻仓库就说清最后一格在做什么？是否还有只为转发、显式重复默认值或减少行数而存在的代码？相关职责边界见 [Notebook 与 SDK 开发指南](.agents/docs/notebook-sdk.md)。

## 写给实验者的 Notebook

正文交替介绍任务、原理和可改参数。介绍卡出现的信息只在实验需要时再提及。把本例要教的算法和关键数学留在可编辑单元格，例如雅可比、QP 约束、阻抗或导纳方程、视觉反投影、刀路或控制循环。必要的教学注释解释数学步骤或设计原因，避免逐行转述。中英文保持同样的参数、单位与实验逻辑。

- 用 `metadata.metalbrew.collapsed` 默认折叠冗长的导入、标定、调度与输出格式化，给折叠格加说明用途的 `# @title`。把混在长代码里的关键步骤拆成短格，默认展开 SDK 对象创建、核心算法、场景动作和主循环。折叠只影响显示。默认预览五行代码。
- 在关键单元格之间用一两句话解释观测依据、为什么要这样做或如何判断结果。练习前标明哪一步会驱动设备，说明默认运行跳过哪些练习。实验适用的 3D 手柄或外力输入由 Notebook 元数据和环境能力选择。
- 可单独尝试的练习要有可操作的参数和可见结果。显示实际测量、带标注的图片或前后对照，标清单位。试改参数并逐格复跑，确认输出随输入变化，练习完成后仍可从头运行。
- 参数使用顶层变量及同一行的 Colab 风格 `# @param`。表单修改源码中的值，运行该格才应用，优先暴露目标、速度、采样数等有探索意义的参数。

```python
# @title 循环参数
# @markdown 采样频率以 Hz 为单位。
frequency = 30  # @param {type:"slider", min:10, max:60, step:5, label:"采样频率 / Hz"}
```

- `# @run_on_startup` 和 `# @skip_run_all` 各自单独占一行，位于第一条语句之前。启动指令仅用于轻量初始化。跳过的单元格仍可手动执行，并在批量运行时保留输出。
- 富输出使用 `IPython.display`、Pillow 和 Matplotlib，更新同一结果可用 `display_id=True`。内核运行期间需要即时回调时用 `ipywidgets`，回调随 Python 会话清理。正文公式用 KaTeX 的 `$...` / `$$...` 配对定界。系统命令与 `%pip` 安装不属于当前环境。

## 生命周期

| 操作 | 预期效果 |
| --- | --- |
| 重置场景 | 停止执行，释放控制及外力，恢复物理和工作件初态。保留当前 Notebook 代码、变量和控件。 |
| 重置工作区 | 恢复当前例程的文件和默认折叠，清空全局 Agent 对话、变量、回调与输出。仿真中恢复场景并重新运行启动单元格。 |
| 从头运行 | 通常重建 Python 命名空间。存在跳过单元格时沿用会话，保留被跳过输出。物理回位由例程代码显式执行。 |
| 停止、报错、结束或切换 | 释放控制、外力和专属加工使能。正常停止保留编辑与输出，切换项目释放旧界面。停止超时可从完整检查点重建 Worker，专属工件状态随检查点恢复。 |

浏览器对象持有所属环境代次。旧环境的设备、模型和场景 IO 退出后不可再使用，已复制的数值数据仍可复用。

## Create Mode 与例程工作区

- 普通模式和 Create 共用当前例程、仿真及 IPython 会话。切换模式不会重载模型或重跑启动单元格。可用的设备后端仍由例程声明。
- [项目生成](../../src/create/project.js) 从两种模式共同的场景入口读取当前语言的 `notebook.ipynb`、例程直属 Python 文件和静态导入的公共辅助模块。新增动态依赖时须确认实际项目文件。ZIP 包含工作区文件和当前 Notebook 输出。SDK、运行内核、模型与科学计算依赖单独提供。
- [Worker 文件系统](../../src/create/filesystem.js) 挂载 `/workspace`，执行前同步编辑，执行结束收回文件变化。环境相同的例程复用一个 Worker，切换时重建文件树并清理模块和运行状态。工作区用于隔离例程文件，不构成权限边界。
- 当前页仅为黄灯例程保留文件差异和视图状态。Agent 对话跨例程，每次请求只绑定当前工作区。清空对话保留文件，刷新页面丢弃未导出的修改。运行 `node --test resources/notebook/create.test.mjs` 检查工作区与中英文例程依赖。
