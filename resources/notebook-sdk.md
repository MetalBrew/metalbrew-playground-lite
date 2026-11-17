# Lite Python SDK 与 Notebook 开发规范

本文是 Playground Lite 的开发约定。修改 SDK、Python 桥接、Notebook、例程目录及相关资源前必须阅读并遵守；新增能力应先确定所属层级，再修改实现和调用方。

## 1. 范围与设计目标

当前 Python SDK 只在独立 `metalbrew-playground-lite` 仓库内维护，由网页 Lite 先行实现。它沿用仓库“创建后端 → 读取状态 → 下发控制 → 等待周期”的组织方式，面向未来与实机共享上层代码；正式实机 SDK 尚未完整实现这里的扩展能力，后续再结合硬件联调同步。当前修改不得反向改变正式 `core.motion`、真机通信或原生 Playground 行为。

Notebook 在 Pyodide 的 CPython 中真正执行，数学、NumPy/SciPy 运算、图像处理、轨迹规划与控制循环均来自可编辑的 Python，不允许按单元格 ID 触发 JavaScript 预设动作。MuJoCo WASM 执行真实物理；Three.js 负责呈现。

边界按能力归属划分，不按“方便当前网页实现”划分：

| 所属层 | 负责 | 不得放入 |
| --- | --- | --- |
| `metalbrew` 基础层 | 机器人对象、状态、使能/停止、反馈周期、MIT/力矩控制、模型描述与查询 | UI、场景重置、仿真扰动真值、雕刻、Playground 3D 手柄 |
| `metalbrew.advanced` | 独立 IK/QP 工具、高层运动执行、相机、通用位姿输入协议、等效力计算工具 | 具体 demo 名称、工件材料、浏览器按钮或场景专用操作 |
| `metalbrew.backends` | 后端协议到浏览器运行环境的适配，未来可替换为硬件适配 | 教学算法、场景专用方法 |
| `metalbrew_playground` 公共环境 | 场景重置、Playground 输入、扰动/接触等仿真环境接口 | 某一个场景独有的查询和开关 |
| `metalbrew_playground.notebook` | widgets、富输出、Matplotlib 后端 | 机器人控制、场景专用表单协议 |
| `metalbrew_playground.scenes.<编号名称>.io` | 当前场景专属且有状态的输入输出 | 公共 SDK 方法、纯数学算法 |
| `metalbrew_playground.scenes.<编号名称>.geometry` 等纯计算模块 | 显式参数到结果的纯计算，简化当前例程不关注的繁杂内容 | 桥接、隐式读取机器人/场景、发送指令、修改材料 |
| 各 `notebook.ipynb` | 本例关注的算法、数学、控制流程，以及必要的可编辑辅助代码 | 项目架构说明、开发迁移记录、隐藏核心算法的黑盒调用 |

SDK 的基础和高级能力是同一包内的清晰分层，不再建立另一套“仿真机器人 SDK”。浏览器差异在后端适配，位置执行与力矩执行按能力分派；未支持的操作明确报错，不做无效执行或隐式替代。

## 2. 代码目录与依赖方向

```text
src/python/
  metalbrew/
    __init__.py              # create_backend、通用类型导出
    core.py                  # Robot、State、控制与周期
    geometry.py              # Pose、旋转向量和旋转误差
    model.py                 # RobotModel、参数模型副本
    advanced/
      ik.py                  # IKSolver、solve_velocity_ik、solve_qp
      motion.py              # Motion，显式组合模型、IK 与执行
      camera.py              # Cameras、CameraFrame
      inputs.py              # PoseInput 协议
      force.py               # estimate_wrench 纯计算工具
    backends/browser.py      # 唯一机器人侧 JavaScript 传输适配
  metalbrew_playground/
    _session.py              # 环境会话有效性检查
    scene.py                 # 公共场景重置
    inputs.py                # Handles
    simulation.py            # 扰动、接触和约束反力
    notebook/                # widgets、display、plot
    scenes/__init__.py       # 专属模块的命名空间
  _metalbrew.pyi             # 机器人桥接类型
  _metalbrew_playground.pyi  # Playground 桥接类型
src/scenes/A05_engraving/
  index.js                   # 导出文档及按需 Python 模块
  intro.md
  notebook.ipynb
  io.py                      # 运行时装入 ...scenes.A05_engraving.io
  geometry.py                # 运行时装入 ...scenes.A05_engraving.geometry
  physics.js                 # 场景物理扩展与已注册 IO 处理器
```

`metalbrew` 不得导入 `metalbrew_playground`。通用模型与数学模块不得导入 `_metalbrew` 或处理 JsProxy，浏览器转换只在 `backends/browser.py`。Playground 层可以使用 SDK 的通用 `Pose` 等类型，但不得把场景对象挂回 `Robot`。

专属 Python 源码放在对应场景目录，通过 `index.js` 的 `pythonModules` 声明完整编号模块路径，按需装入 Worker。不要把所有场景代码打进公共运行时，不再新增 `experiments.xxx`、`metalbrew_notebook` 或无归属的辅助函数大集合。

Worker 只提供通用分发 `call(scene, method, value)`，检查当前环境身份并调用场景 `physics.js` 显式导出的 `notebook` 处理器；不得在共享 Worker 增加 `if (engraving)` 等业务判断。物理扩展使用公共 `checkpoint/restore/field/stop` 钩子保存状态、传递增量和撤销加工。

## 3. SDK 对象、状态和单位

```python
from metalbrew import create_backend
from metalbrew.advanced.ik import IKSolver

robot = create_backend("sim", model="semi-lv1", control_hz=100)
ik = IKSolver(robot.model, solver="Locus")  # 也可选择 DAQP
state = robot.read()
target = robot.model.site_pose("right_hand_site", state.qpos)
target.position[1] += 0.02
solution = await ik.solve("right_hand_site", target, seed=state.qpos)

await robot.start()
try:
    await robot.motion.move_to(solution.position, duration=2)
finally:
    robot.stop()
```

- `Robot`：一个当前环境中的机器人对象，持有 `model`、`motion`、`camera`、`capabilities`；提供 `start/read/control_mit/next_cycle/stop`。目前浏览器环境不宣称支持多机器人并发控制。
- `State`：同一时刻的 `time/qpos/qvel/torque` 独立数组快照。`torque` 是执行器反馈力矩；位置约束驱动没有对应执行器反馈，返回 `None`，不能冒用约束反力。
- `RobotModel`：型号、关节/分组/站点/刚体映射、默认姿态和限位；`site_pose(site, qpos)`、`site_jacobian(site, qpos)`、`gravity(qpos)` 必须显式给定状态，不隐式读取 Robot。
- `model.copy()`：持有独立质心参数数组的参数查询模型；`com` 的修改只影响该副本的 `gravity(qpos)` 查询，不修改场景模型。零偏、噪声和虚拟测量属于辨识笔记本，不属于 SDK。
- 位置单位 m，关节角 rad，时间 s，关节力矩 N·m；六维雅可比/力向量的前三项为平移、后三项为旋转，默认使用世界坐标系。`Pose.rotation` 为 3×3 旋转矩阵。
- `model.js` 统一模型索引；不得假设 `nq == nv == nu`、受控关节连续或整台机器人只有手臂。使用 `qadr/dofs/actuators` 映射，区分自由物体、夹爪连杆与控制关节。Semi-LV1 与双臂使用相同上层对象。
- 控制频率 10–1000 Hz，`next_cycle()` 按仿真时间等待，允许仿真在负载下减速，不跳过物理步。同步 Python 长时间不让出执行权会阻塞 Worker；采样/分析循环适时让出执行权。
- 浏览器对象持有环境代次；Worker 复用切换例程后旧 Robot、模型和场景 IO 对象必须拒绝继续访问。纯数值副本不受此限制。

## 4. IK 与运动执行必须解耦

IK 是 SDK 内独立的模型工具，不拥有机器人使能或控制权：

```python
ik = IKSolver(robot.model, solver="DAQP")
solution = await ik.solve(site, target, seed=state.qpos)
robot.motion.command(solution.position)
```

`IKSolver` 构造时绑定显式 `RobotModel`，调用时提供站点、目标位姿和 `seed`，返回 `IKSolution(position, velocity, position_error, rotation_error)`；位置 IK 的 `velocity` 为 `None`。误差是模型 FK 计算的残差，不把求解器输出冒充“已经到达”。工具不得读取 Robot 状态、改写运行场景、自动发送命令或自动启动机器人。

`solve_velocity_ik(model, site, pose, seed=..., dt=...)` 构造有速度/限位约束的 QP；`solve_qp` 只提供数值求解，不包含运动执行。B06 在 Notebook 展示同名函数的 QP 数学，允许用户修改，不隐藏成一行黑盒。算法重点不同的后续例程可导入同名公共工具。

`robot.motion` 负责执行：

- `command(q)` 只提交位置目标，不隐式求解 IK；动力学后端拒绝此直接位置命令。
- `move_to(q, duration)` 使用平滑参考；位置后端提交位置，动力学后端显式计算 MIT 跟踪和重力前馈。
- `move_pose(site, pose, ik=ik, duration=...)` 显式组合外部 IK 工具和位置执行，要求工具与执行器使用同一模型。SDK 不保存隐藏的全局求解器。
- `gripper(value, side)` 使用已配置的夹爪执行通道。
- Locus/DAQP 是位置 IK 工具的选择；动力学 QP 轨迹例程保持自己的速度 QP 与力矩反馈，不将两种执行形式混为一谈。

DAQP 位置 IK 使用 SE(3) 位姿误差及其雅可比、阻尼最小二乘和关节位置约束；以调用者提供的 `seed` 维持连续性，不与返回默认姿态的任务竞争。每轮牛顿修正限制在 0.15rad 内，回溯只接受降低误差的步；这是求解器的局部信赖步长，不是执行关节的每秒限速。普通/精细求解共用该算法，仅迭代次数与精度不同。应用场景实时跟踪还将单次调用的累计修正限制在实际姿态的 ±0.15rad 内，避免多轮迭代在奇异点附近累积成一次大跳；命中局部边界后，随着实际运动继续细化静止目标。Notebook 的独立 IK 工具不施加这项实时累计范围，允许一次求解较远目标；其输出仍须显式交给运动接口执行。没有改善或解不再变化时停止细化；碰撞避让与实际运动执行仍在独立的位置控制链路中。

## 5. 三种项目运行形式

环境在 catalog 的 Notebook 配置声明，不通过例程 ID 推断：

| mode | 初始化与执行 | 典型内容 |
| --- | --- | --- |
| `python` | CPython/Pyodide 与声明的科学计算包；无 WebGL、MuJoCo、IK | D01 摩擦辨识 |
| `dynamics` | MIT 控制 → 力矩限幅 → MuJoCo 动力学 | B 组，C01 振动 |
| `kinematic` | 位置目标 → 公共限速/碰撞处理 → 应用场景物理步进 | 视觉伺服、雕刻、性能/辨识模型查询 |

高层任务使用位置控制，Notebook 不引入不相关的 PID 或重力补偿。位置模型直接复用现有应用场景与 `shared_position` 资源和 `createApplicationBackend`，不得复制一套物理循环，也不直接瞬移 `qpos` 完成任务。未使能的动力学机器人受重力和被动阻尼影响；位置执行停止时保持当前目标。

应用场景与 Notebook 共用 `src/physics-clock.js` 的固定步长时钟：按实际经过时间累积，保留不足一步的小数余量和超出单批预算的欠步，不依赖渲染请求推进，不四舍五入步数或截掉慢帧时间。暂停、切换和重置会清理旧时钟余量；计算性能不足时允许减速，不跳步。每批物理工作预算为 6ms，批间让出 Worker；应用场景 IK 单独异步调度，最多一个在途任务，合并最新目标，切换/重置后的旧解不得回写。它们仍共享同一 Worker 的 CPU，预算分离不表示多核并行。

位置执行统一提高参考限速至转动关节至少 30rad/s、移动关节至少 5m/s、夹爪/灵巧手至少 60rad/s，碰撞约束中的速度上限同步提高；这些是网页位置场景的宽松保护值，不代表实机性能。关节位置限位与碰撞约束继续生效，动力学项目的 MIT、力矩与速度 QP 参数不受影响。

接触密集的快递场景通过 `BasicOperationScene(position_servos=True)` 使用有限力矩的位置伺服，上层仍提交位置目标。复用机器人模型中的位置执行器和力矩上限，关闭对应运动等式约束，以 PD、重力/偏置力补偿和 25ms 低通的参考速度前馈驱动 MuJoCo。位置增益为模型默认值的 16 倍，阻尼为 6 倍；不使用积分，也不在接触瞬间切换增益、钳制物体速度或改变碰撞响应。`servo_a` 将受控关节映射到执行器；公共执行链路 `applyServos` 更新控制量，重置时清除速度前馈状态。其他场景保持现有的约束位置执行，只有显式声明才启用伺服；不得根据场景 ID 在公共物理循环中硬编码分支。这里的有限力矩是位置控制后端的物理执行方式，Notebook 不因此引入不相关的 PID 参数或开放 MIT 控制。

运行时的 `capabilities` 明确区分 `mit/velocity_ik/model` 与 `joint_position/pose_ik/camera/gripper`。Python 纯计算项目不创建 Robot。能力扩展必须同步后端、类型、文档和实际调用者，不能仅修改能力标签。

## 6. Playground 公共与专属能力

```python
from metalbrew_playground.inputs import Handles
from metalbrew_playground.simulation import Simulation
from metalbrew_playground.scenes.A05_engraving.io import Stock
from metalbrew_playground.scenes.A05_engraving.geometry import tool_pose
```

- `Handles.target_pose(site)` 返回 Playground 3D 手柄的输入，仅设置参考，Python 决定如何控制。当前交互提供右手目标，不能伪装为硬件传感器。通用消费方可依赖 SDK 的 `PoseInput` 协议。
- `Simulation.apply_joint_torque/apply_wrench` 是仿真扰动通道；`external_torque()` 提供显式外力及鼠标拖拽投影的真值，不包含接触约束反力。`constraint_reaction()` 单独返回约束反力；`contacts()` 返回接触对与法向力。
- 仿真外力不放进机器人状态。B11 在 Notebook 直接展示 `estimate_wrench(J, torque)` 的阻尼最小二乘公式；该量是末端等效六维力，不是实体传感器测量。
- `scene.reset()` 是环境动作，不能放在可迁移 Robot 上。无仿真项目应明确拒绝重置物理场景。
- `Stock` 是 A05 的有状态专属 IO，查询曲面类型、装配、几何采样并设置曲面/材料去除使能；不得提升到公共 Playground 接口。
- `tool_pose(point, sample, mount)` 是 A05 的纯计算辅助，所有输入显式传入，无桥接、无读取全局 Stock、无材料修改。曲面高度与法线通过 IO 查询场景的同一份几何定义，避免两份不同的曲面实现。

场景模块内函数名使用清晰的业务名，层级和编号体现在完整路径，例如 `metalbrew_playground.scenes.A05_engraving.geometry.tool_pose`；不要写成无归属的 `experiments.tool_pose`，也不在每个短函数名重复一遍场景前缀。

## 7. Notebook 的教学与注释规范

Notebook 面向机器人使用者和 SDK 开发者。正文讲清任务意义、SDK 用法、原理与可修改参数，避免架构迁移记录或 Playground 开发说明。介绍卡承担场景介绍，正文不重复一级标题；按实际代码组织少量小标题、列表、公式和图表，避免所有例程套相同三段式。

必须展示并允许编辑本例的核心实现，尤其是数学：QP 目标与约束、雅可比映射、阻抗/导纳方程、有限差分、SVD、工作空间采样、视觉检测/反投影、刀路规划和控制循环。不要为了缩短 Notebook 把这些变成 `experiments.xxx()` 等黑盒。

辅助函数在本例重要时，可以在 Notebook 定义并教学；在其他例程不重要时可调用同名封装。通用且与机器人有关的数学工具归 `metalbrew.advanced`，场景无关的 Notebook 工具归 Notebook 层，场景专属计算归编号场景目录。只有繁杂且不关注的能力才外置。

注释使用简短中文，合并说明一段代码的目的或关键数学步骤，不逐行翻译、不写长段注释。同样的连接、回位、周期说明在首次充分介绍，后续简略或省略。核心与专属实现都应有必要的关键注释。

### 单元格折叠

```json
{
  "cell_type": "code",
  "metadata": { "metalbrew": { "collapsed": true } }
}
```

- 默认展开；可通过单元格元数据配置默认折叠。超过五行时显示折叠开关，折叠显示前五行的显示高度，代码自动换行并保持续行缩进，不使用横向滚动。展开按钮叠加在渐隐遮罩上；展开后只在 Python 左侧显示收起图标，输出与运行/复制按钮继续可用。
- 用户可展开编辑全部代码，折叠不改变执行顺序或代码内容，不延迟初始化和执行。展开/收起高度平滑过渡，减少动态效果设置下跳过动画。
- 本例次要但保留在 Notebook 的配置、数据准备、辅助上层函数和绘图样式，可拆成独立折叠单元格；外部 Markdown 简述用途即可。不要默认折叠当前例程要教学的算法。
- 折叠状态只随当前文档与下载的 ipynb 保存；重置恢复默认。代码和状态不写入 localStorage，页面刷新或重新进入例程恢复源文档。

## 8. Notebook 控件与输出

`from metalbrew_playground.notebook import display, widgets` 使用本站轻量组件，不依赖 Jupyter 服务和 ipywidgets 通信协议。提供 Text、Dropdown、FloatSlider、IntSlider、Checkbox、Button、Label、Output、HBox、VBox，支持 `.value/.disabled/.observe/.on_click`，回调可异步。

控件在创建它的 Python 输出区呈现，控件与代码使用同一个对象，不在场景 HTML 硬编码一份选项表。重新运行创建控件的单元格替换旧控件与回调。`metadata.metalbrew.autorun` 仅列出可见初始化单元格，不隐藏运动逻辑，不自动启动有风险的动作。

`display()` 支持文本、受限 HTML 表格、Pillow 图像、Matplotlib MIME 输出和 `display_id` 更新。Matplotlib Agg 后端由 Notebook 包安装；输出不执行 HTML 脚本。单次富输出最多 8 MB，前端保留有界输出，输出区最大 600px 并可内部滚动。下载 ipynb 包含用户代码、执行次数和文本/图像；本站控件不宣称在 Jupyter 中继续交互。

## 9. 命名、编号、资源与 URL

真实例程使用 `字母 + 两位编号 + 下划线 + 英文短名`，例如 `B09_joint_admittance`。组字母固定，编号使用组内顺序，名称必须有含义。catalog、目录、Notebook 元数据/单元格 ID、`?scene=`、录制元数据、资源路径、离线工具及文档同步修改；不再新增 `simulation-9` 等无语义名称。组别仅负责目录组织，运行能力依赖配置。

| 分组 | 当前例程 ID |
| --- | --- |
| A 应用场景 | A01_basic、A02_visual_servo、A03_parcel、A04_popcorn、A05_engraving、A06_tangram |
| B 基本仿真 | B01_joint_position_read、B02_joint_position_control、B03_joint_velocity_control、B04_joint_torque_control、B05_joint_feedback、B06_qp_trajectory、B07_gravity_compensation、B08_joint_impedance、B09_joint_admittance、B10_cartesian_impedance、B11_cartesian_admittance |
| C 运动性能分析 | C01_vibration、C02_ik_analysis、C03_workspace、C04_joint_range、C05_ruler |
| D 系统辨识 | D01_friction、D02_arm_com、D03_waist_com |

共享环境/视觉资源不是例程，使用 `shared_position/shared_dual_arm/shared_semi_lv1/shared_lift`，不占教学编号。A01 的灵巧手变体使用 `A01_basic_hand`。机器人型号 `semi-lv1/dual-arm-lv1`、物理对象名与业务字段不因例程重命名而改变。

新入口例如 `?scene=A05_engraving`。重命名时同步 `.mbxr` 的 scene/model/modelVersion，保持帧与时间数据不变；资源内容哈希按新路径内容更新，不为旧场景 ID 建立另一套长期实现。

## 10. 资源与生命周期规范

公共源代码、解释器、计算库、物理资源、机器人模型按真实身份复用，场景仅维护自己的增量。运行时不从 CDN 或仓库外路径加载代码/模型。资源准备、缓存、加载清单、进度、黑场/模糊过渡、面板和物理执行必须复用公共实现，不为 Notebook 或新分组另建第二套。

A04 爆米花颗粒只由 Jolt 模拟，导出时删除 MuJoCo 中对应的刚体、关节和几何。`render_bodies/render_initial` 保留渲染模型及旧演示的姿态布局，Jolt 写入颗粒显示槽；物理关节数组仅保留真实 MuJoCo 状态。`recording_nq/recording_qpos` 供演示整合工具迁移旧录制的关节数组，不能为显示兼容重新加入颗粒自由度。

| 操作 | Notebook | 场景 |
| --- | --- | --- |
| 重置场景 | 保留代码、变量、控件 | 停止执行、撤去控制和外力，恢复物理初态；雕刻保留曲面选择、恢复完整工件 |
| 重置笔记本 | 恢复源代码/折叠、清除变量/输出/回调，运行轻量 autorun | 保留物理状态和已加工材料 |
| 从头运行 | 保留代码，重建变量、按顺序执行 | 保留当前状态，由代码明确回位与运动 |
| 停止/报错/执行结束 | 保留代码与输出 | 撤去控制、外力和场景加工使能，位置执行保持停止位置 |
| 切换相同环境 | 复用 Worker 与依赖，清理协程/模块/用户命名空间，增加会话代次 | 重置当前实验，恢复默认视角 |
| 切换不同环境 | 释放旧解释器/模型，仅保留当前环境 | 复用浏览器缓存，不累积后台场景 |

停止超时通过最新完整检查点重建 Worker，包含场景专属增量；不静默丢失已加工工件。场景扩展必须为停止、恢复和资源释放提供对应处理。

## 11. 开发检查与维护

按仓库流程执行受影响范围的 Ruff、格式和 ty。Python 桥接类型在 `src/python`，检查示例：

```bash
uv run --project ../metalbrew_os_beta --no-sync ruff check .
uv run --project ../metalbrew_os_beta --no-sync ruff format --check .
uv run --project ../metalbrew_os_beta --no-sync ty check --extra-search-path src/python src/python src/scenes/A05_engraving/io.py src/scenes/A05_engraving/geometry.py
```

调整模块、ID 或公共接口时同步 Notebook 调用、源码加载器、资源清单、导出工具、文档、类型与录制兼容校验。检查真实 Python 语法、模块可加载和代表性调用，不通过放宽类型规则、伪造反馈、吞掉异常或保留两套旧接口掩盖迁移遗漏。构建和按需验证遵循仓库约定，临时产物放 `tmp/`。
