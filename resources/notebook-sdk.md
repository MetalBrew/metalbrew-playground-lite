# Lite Python SDK 与 Notebook 开发规范

本文是 Playground Lite 的开发约定。修改 SDK、Python 桥接、Notebook、例程目录及相关资源前必须阅读并遵守；新增能力应先确定所属层级，再修改实现和调用方。

## 1. 范围与设计目标

Playground Lite 的 Python 控制接口以 OS Beta 的 `metalbrew_sdk` 为准。浏览器使用 Pyodide 执行用户代码、MuJoCo WASM 执行物理、ONNX Runtime WASM 执行模型推理、Three.js 渲染。Notebook 中的数学、轨迹和控制策略均可编辑，Worker 根据项目声明装入资源并执行 Python。

| 所属包 | 职责 |
| --- | --- |
| `metalbrew_sdk.robot` | `Runtime`、`RobotState`、关节 MIT 控制、双腕 IK、补偿和末端会话 |
| `metalbrew_sdk.camera.camera` | 使用 OS 相机主题名、JPEG、接收时间与帧序号 |
| `metalbrew_sdk.eef.gripper`、`metalbrew_sdk.eef.wuji_hand2`、`metalbrew_sdk.lift.lift` | 已装入模型的仿真末端和升降控制 |
| `metalbrew_playground` | `Simulation` 和 `Pose`，提供场景控制、模型查询、RGB-D、外力与接触及 3D 手柄 |
| `IPython.display`、`ipywidgets` | 标准富输出与 Python 交互控件 |
| `metalbrew_playground.scenes.<编号名称>` | 场景专属 IO 与无状态几何 |
| `notebook.ipynb` | 可编辑的任务代码、公式、参数和实验流程 |

## 2. 代码目录与依赖方向

```text
src/python/
  metalbrew_sdk/
    robot.py
    _browser.py
    _compensation.py
    camera/camera.py
    eef/{gripper,wuji_hand2}.py
    lift/lift.py
  metalbrew_playground/
    simulation.py
    model.py
    geometry.py
    kinematics.py
    camera.py
    notebook/
    scenes/
  _metalbrew.pyi
  _metalbrew_playground.pyi
src/scenes/A06_engraving/
  index.js
  zh/intro.md
  zh/notebook.ipynb
  en/intro.md
  en/notebook.ipynb
  io.py
  geometry.py
  physics.js
```

`metalbrew_sdk` 与 Playground 包的依赖方向是单向的。浏览器的数据转换在 `_browser.py`；纯数学模块使用 NumPy 类型。Notebook 在项目目录的 `index.js` 用 `pythonModules` 声明编号模块，如 `metalbrew_playground.scenes.A06_engraving.io`。Worker 根据当前场景将 `call(scene, method, value)` 分发到物理扩展注册的处理器，场景状态通过 `checkpoint/restore/field/stop` 钩子管理。

## 3. 整机接口与可移植控制

在 Lite 的完整双臂环境中运行：

```python
from metalbrew_sdk.robot import Runtime

runtime = Runtime(state_machine=False)
control = runtime.prepare(position_control=False)


def step(state):
    q, dq, tau = state.read("right_elbow_joint")
    state.target[state.indices(("right_elbow_joint",))] = 0.8
    if state.index % 25 == 0:
        print(q, dq, tau)


async with runtime.session(control):
    await runtime.run(control, step, duration=1)
```

原生 Python 使用同一个 `step` 函数与同样的状态、指令和关节名。原生会话写成 `with runtime.session(control)`，调用 `runtime.run(control, step, duration=1.0)`。在上位机上需要指定 `backend="real"`、现场机型和连接参数，并按 OS 文档配置自检与使能。代码以普通同步函数实现 `step`；浏览器只在循环、模型推理和相机 I/O 的边界等待。单次按名称控制用 `control_mit(duration=..., **joints)`，双腕求解用 `ik(left=..., right=..., lift_height=...)`，两者在 Lite 中通过 `await` 调用。

- `state.command` 按顺序为 `kp/kd/q/dq/tau` 五行，`state.target` 引用第 3 行。模式 `q/qd` 由控制器计算补偿，`"none"` 零补偿，`None` 使用显式前馈。速度和纯力矩实验使用动力学环境。
- `state.read()` 或 `state.read(group)` 返回复用的三行缓冲，分别为 rad、rad/s、N·m。跨周期保存请复制。按关节名读取标量三元组。模型用独立的 `qadr/dofs/actuators` 映射，升降轴在完整模型反馈里，在 `command` 和按组反馈里只包含上身受控轴。仅提供约束位置控制的环境用 `Simulation.snapshot()` 读取位置和速度，其执行器力矩为空。
- `Runtime.comp().tau(qpos, qvel)` 使用解析补偿。
- 浏览器控制频率为 10–1000 Hz，`elapsed/active_elapsed` 以仿真时间计。工作负载过高时，墙钟用时会增加。停止、异常和页面切换都释放会话。同一个仿真 Worker 只接受一个控制会话。
- Lite 默认提供仿真渐入和退出保持，可用 `state_machine=False` 直接运行教学控制。OS 原生待机动作、硬件自检、网络发现、CAN/Zenoh、屏幕与实体传感器故障状态由 OS 处理。

## 4. 双腕求解、模型与运动

`Runtime.ik()` 使用世界系腕原点，以 m 和 `wxyz` 表示位置与姿态；三元组复用该侧上次目标朝向，首次取 HOME。可分别更新两侧，输出取模型关节名和弧度值。调用者可将结果送给 `control_mit` 或用于计算，求解本身只返回目标。升降版显式 `lift_height` 会从腕目标中移除上身高度后进入 Semi-LV1 网络。

Lite 和 OS 的 `Runtime.ik()` 共用 Locus 运动策略。每次调用沿用上一步的关节目标与变化量，输出朝目标推进一步。对相距较远的位姿可以连续调用；部署精密装配任务前需要验证真实腕部到位误差和夹爪工具偏置。

`sim.model.fit_pose(site, pose, q, *, precision=False)` 在约束位置场景用 DAQP 拟合腕部或工具站点的世界位姿，返回场景受控关节顺序下的关节角。它用 `q` 作为初值，并处理工具到腕部的坐标变换。模型的 `site_pose/site_jacobian` 查询指定关节状态下的几何信息，`model.copy()` 提供可独立修改的质心参数。六维雅可比与力向量均使用世界系，前三项为平移或力，后三项为旋转或力矩。

约束位置场景可直接调用 `await sim.move("grasp_tcp", (x, y, z))`。三元组保持当前朝向，传 `Pose` 可同时指定朝向。该方法平滑插值且按实测位姿检查到达。需要持续更新目标时，在 `async with sim.session():` 中调用 `await sim.step(q)`，每次提交位置目标并推进一个控制周期。省略 `q` 时沿用上一目标。两种调用复用场景的限速与碰撞处理。

动力学实验使用 `Runtime.run()`。`Simulation(runtime)` 可共享浏览器后端，同一 Worker 只允许一个控制会话。控制用的重力补偿以 SDK 为准。常规补偿用 `prepare(mode="q", compensation_source="feedback")`，显式组合力矩的例程用 `runtime.comp().tau(state.feedback[0], mode="q", out=state.command[4])` 计算受控关节的重力项。质心辨识用仿真参数模型比较不同质心对应的重力矩。

## 5. 项目运行、设备与资产

| 项目模式 | 数据与执行链路 |
| --- | --- |
| `python` | Pyodide 和声明的科学计算包，例如 E01 |
| `dynamics` | 仿真关节控制、执行器限幅、MuJoCo 动力学，例如 B 组、D01、D04 |
| `kinematic` | 关节位置目标、场景限速/碰撞、物理推进，例如 A02、A06、D05 |

- `Cameras(*names)` 与 OS 使用相同主题和帧结构。在 Lite 用 `async with` 打开，`await cameras.next_frame(name, after_sequence, timeout)` 返回 `(sequence, jpeg)`，`snapshot()` 给出各主题最新的 `(jpeg, monotonic_time)`。 `decode_jpeg` 返回 BGR。使用 JPEG 的 Notebook 声明 Pillow 依赖。
- `await sim.capture(name)` 提供 RGB、深度、仿真时间、世界外参与反投影。相机名通过 `sim.camera_names` 查询，A02 的 RGB-D 算法使用这一扩展。
- `sim.camera_optics(focal_length=…, focus_distance=…)` 设置仿真的头部相机焦距（毫米）与对焦距离（米）。默认值分别为 2.02 mm 和 0.65 m。修改焦距后，视觉代码应同步更新以像素为单位的相机内参。
- `Runtime.end_effector(runtime.eef_specs[...], runtime.robot())` 绑定已经装入场景的夹爪或 Wuji Hand 2；按关节顺序提供位置和力矩反馈，夹爪按 OS 的 0–1.05 rad 约定换算到网页行程。力矩命令取决于执行器能力。升降柱通过 `LiftControl` 独立使能和控制高度，仿真范围 0–0.30 m。硬件枚举、零位校准与故障码由实体设备服务提供。
- C03 通过 `available_hands()` 选择侧别。REAL 将 `hands={side: {}}` 传给 `Runtime.end_effector(...)`，并用 `prepare(body=False)` 只控制已选的手。SIM 使用场景装入的手。`eef.hand(side)` 在控制会话中提供 `control_pos`、`feedback` 和 `get_status`。REAL 的手部选项与 OS SDK 对应，支持 `serial_number`、`kp`、`kd`、`disabled_joint` 和 `control`。增益可传一个值或 20 路值，默认值和力矩上限由 OS 驱动确定。
- 配对码匹配到多个核心板地址时，配对面板会把以太网排在首位并等待选择。只有一个地址时直接连接。实际使用有线连接时，面板标题显示「以太网」胶囊。Notebook 可选择 Wi-Fi 只读链路，两个动作页面可通过以太网或 Wi-Fi 发送动作。
- Lite Notebook 通过 WebRTC 网关加入核心板的 Zenoh 会话。握手的 `wuji_hand2` 和 `wuji_hand2_control` 分别列出已注册和允许启用的侧别。独立手部控制使用 `acquire-hand`，整机控制使用 `acquire`，都需要有线连接和同一个独占控制槽。Wi-Fi 会话可以接收已打开的设备状态，动作超时触发待机，退出 Runtime 会话显式释放控制权。
- 连接真机后可先读取状态。Notebook 代码进入 `async with runtime.session(control)` 时才申请控制、使能并等待核心板归位。点击「断开连接」时，有线会话会提交卸力请求并等待回执，即使机器人已卸力。失败时面板保留连接并显示原因。Wi-Fi 连接保持只读，可直接断开。
- `metalbrew_playground.skills.WujiHandSkill` 封装 `open()`、`pinch(amount=1)`、`wrap(amount=1)` 和 `thumb(x, y)`。动作强度为 0–1，拇指输入为 −1–1，每个方法只更新对应的通道，`set(pinch=…, wrap=…, thumb=(x, y))` 一次发送组合目标，`open()` 将各通道归零。`target(pinch=…, wrap=…, thumb=(x, y))` 只计算 20 个目标关节角，供 C03 从实测关节角插值。键鼠、XR 手柄和 SDK 共用目标计算和关节限位。
- `resources.export --weights` 同步 OS 的 Locus ONNX、MuJoCo 模型和元数据。`resources.supersonic_lite` 导出 OS 的 SuperSonicLite VR ONNX 与分块校验信息。Web 遥操使用历史位置、速度和上步动作，在 50 Hz 仿真时间间隔上跟踪固定头部和双腕目标。应用场景保留固定头部的关节布局。Notebook 的 `Runtime.ik()` 使用 Locus。
- `resources.notebook_model` 生成七轴教学、十四轴双臂、十九轴 Semi-LV1 与带独立升降轴的模型。`resources.studio.model` 更新 Studio 的机器人。
- 资源导出与部署见 [开发与仓库边界](development.md)。更新刚体、关节或形变布局时重新核对录制和模型的版本绑定。

## 6. Playground 扩展

- `Simulation.snapshot()` 读取独立的受控轴快照。 `Simulation.apply_joint_torque/apply_wrench` 与 `external_torque()` 访问仿真扰动，`constraint_reaction()` 单独读取约束反力，`contacts()` 给出接触对及法向力。
- `Simulation.target(site=None)` 读取网页 3D 手柄，省略站点时使用当前场景提供的手柄站点。
- `Simulation.reset()` 恢复环境，`Stock` 管理 A06 曲面、刀具装配和材料去除。`tool_pose(point, sample, mount)` 根据形状采样和装配求工具位姿。
- 浏览器对象持有所属环境代次。切换环境后，旧机器人、模型和场景 IO 拒绝访问；纯数组和已导出的数值副本可以继续使用。

## 7. Notebook 的教学与注释规范

Notebook 面向机器人使用者和 SDK 开发者。正文讲清任务意义、SDK 用法、原理与可修改参数，避免架构迁移记录或 Playground 开发说明。介绍卡承担场景介绍，正文不重复一级标题；按实际代码组织少量小标题、列表、公式和图表，避免所有例程套相同三段式。

必须展示并允许编辑本例的核心实现，尤其是数学：QP 目标与约束、雅可比映射、阻抗/导纳方程、有限差分、SVD、工作空间采样、视觉检测/反投影、刀路规划和控制循环。不要为了缩短 Notebook 把这些变成 `experiments.xxx()` 等黑盒。

辅助函数在本例重要时，可以在 Notebook 定义并教学。可复用的几何与数值求解工具归 Playground，回位等场景无关的准备代码归 Notebook 内部，场景专属计算归编号场景目录。使用 API 默认值且学习者无需调整时，省略该参数。

代码优先展示读者会用到的流程。由示例输入、表单或 SDK 契约保证的条件无需重复检查，SDK 能报告的故障直接交给 SDK。保留由观测数据、搜索结果和控制状态决定的分支，例如遮挡时更新观测、筛选可达姿态，以及停止时退出控制。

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

## 8. Notebook 参数、执行环境与输出

### 源码表单

把可调参数写成顶层变量，再在同一行加 Colab 风格的 `# @param`。Notebook 打开时从源码生成表单，并显示在单元格输出区，修改表单会改写赋值，运行该格后才应用新值。给适合读者探索的目标、速度、样本数等加表单，控制回路内部的常量和中间变量仍直接写在代码里。

```python
# @title 循环参数
# @markdown 采样频率以 Hz 为单位。
frequency = 30  # @param {type:"slider", min:10, max:60, step:5, label:"采样频率 / Hz"}
side = "right"  # @param {choices:["left", "right"], label:"机械臂"}
show_preview = True  # @param {type:"boolean", label:"显示预览"}
```

`# @title` 在 **Python** 标识后显示单元格标题，`# @markdown` 可在表单上方显示 Markdown。参数可用字符串、日期、布尔值、数字、整数、滑杆和同类型字面量组成的选项列表。例程为每个参数提供简洁的中文 `label`，有单位时一并标明。选项列表可直接用数组，也可用含 `choices` 和 `label` 的对象。表单由编辑器读取，显示表单无需运行 Python。

### 单元格执行

执行指令单独写一行，放在第一条 Python 语句之前。两条指令可独立使用。

- `# @run_on_startup` 在仿真 Notebook 打开或 Python 会话重置后执行这一格。仅用于轻量初始化，避免在打开例程时开始运动。
- `# @skip_run_all` 从「从头运行」的执行序列中跳过这一格，保留它的输出。如果批量执行跳过了任何单元格，沿用当前 Python 会话，以便继续使用先前的实验结果。可以手动运行被跳过的单元格。

### 仿真与真机

Python 会话会初始化互斥的 `__SIM__` 和 `__REAL__`。例程默认从仿真开始，支持 Sim2Real 的例程可连接并切换到真机。用普通 Python 条件表达环境差异。编辑器识别直接使用这两个标志的 `if` 与 `elif`，并淡化当前环境下不可达的分支。完整源码交给 Python 执行。

```python
if __SIM__:
    from metalbrew_playground import Simulation

    Simulation().reset()
elif __REAL__:
    runtime = Runtime(backend="real")
```

仅接入真机后端的例程才需要展示环境切换。含环境分支的下载文件会加入一个普通 Python 初始化单元格，在 Jupyter 中从 `METALBREW_BACKEND` 读取 `sim` 或 `real`，默认为 `sim`。需在外部环境安装例程所用的 SDK 和 Python 依赖。

### 富输出与控件

使用 `IPython.display` 导入 `display`、`Markdown`、`Pretty`、`HTML` 和 `clear_output`。Pillow 和 Matplotlib 可直接显示图像，重复更新状态或画面时可用 `display_id=True` 返回的句柄更新原输出。单次富输出上限为 8 MB，单元格输出超过 600px 时在输出区内滚动。

需要控件在已运行的内核中实时回调时，用 `ipywidgets` 的 `.observe()` 或 `.on_click()`。控件在 Python 输出区显示，下载文件会保存标准控件状态，重新运行对应单元格即可恢复 Python 回调。适用于浏览器运行环境的 IPython 行和单元格魔法沿用 Python 原有的写法，如 `%timeit` 和 `%%timeit`。系统命令和 `%pip` 安装不在当前运行环境的支持范围内。

## 9. 命名、编号、资源与 URL

真实例程使用 `字母 + 两位编号 + 下划线 + 英文短名`，例如 `B09_joint_admittance`。组字母固定，编号使用组内顺序，名称必须有含义。catalog、目录、Notebook 元数据/单元格 ID、`?scene=`、录制元数据、资源路径、离线工具及文档同步修改；不再新增 `simulation-9` 等无语义名称。组别仅负责目录组织，运行能力依赖配置。

| 分组 | 当前例程 ID |
| --- | --- |
| A 应用场景 | A01_basic、A02_visual_servo、A03_parcel、A04_parcel_ramps、A05_popcorn、A06_engraving、A07_tangram、A08_shipping_label、A09_plug_insertion、A10_thermos_filling、A11_supermarket、A12_coffee、A13_printing |
| B 基本仿真 | B01_joint_position_read、B02_joint_position_control、B03_joint_velocity_control、B04_joint_torque_control、B05_joint_feedback、B06_qp_trajectory、B07_gravity_compensation、B08_joint_impedance、B09_joint_admittance、B10_cartesian_impedance、B11_cartesian_admittance |
| C Sim2Real | C02_infi_tangram（无限五形拼板） |
| D 创意工坊 | D01_motion_generation（动作生成）、D02_roboapi、D03_video_imitation（视频模仿） |
| E 运动性能分析 | E01_vibration、E02_ik_analysis、E03_workspace、E04_joint_range、E05_ruler |
| F 系统辨识 | F01_friction、F02_arm_com、F03_waist_com |

共享环境/视觉资源不是例程，使用 `shared_position/shared_dual_arm/shared_semi_lv1/shared_lift`，不占教学编号。A01 的灵巧手变体使用 `A01_basic_hand`。机器人型号 `semi-lv1/dual-arm-lv1`、物理对象名与业务字段不因例程重命名而改变。

新入口例如 `?scene=A06_engraving`。重命名时同步 `.mbxr` 的 scene/model/modelVersion，保持帧与时间数据不变；资源内容哈希按新路径内容更新，不为旧场景 ID 建立另一套长期实现。

## 10. 资源与生命周期规范

公共源代码、解释器、计算库、物理资源、机器人模型按真实身份复用，场景仅维护自己的增量。运行时不从 CDN 或仓库外路径加载代码/模型。Studio 用户显式配置的模型 API 是外部推理服务，不作为代码或模型资源来源。资源准备、缓存、加载清单、进度、黑场/模糊过渡、面板和物理执行必须复用公共实现，不为 Notebook 或新分组另建第二套。

A05 爆米花颗粒只由 Jolt 模拟，导出时删除 MuJoCo 中对应的刚体、关节和几何。`render_bodies/render_initial` 描述当前渲染模型的姿态布局，Jolt 写入颗粒显示槽。录制包含完整渲染姿态及当前 MuJoCo 的关节数组。

| 操作 | Notebook | 场景 |
| --- | --- | --- |
| 重置场景 | 保留代码、变量、控件 | 停止执行、撤去控制和外力，恢复物理初态；雕刻保留曲面选择、恢复完整工件 |
| 重置笔记本 | 恢复源代码/折叠、清除变量/输出/回调，执行 `run_on_startup` 单元格 | 保留物理状态和已加工材料 |
| 从头运行 | 按顺序执行；存在 `skip_run_all` 时保留变量并跳过对应单元格，否则重建变量 | 保留当前状态，由代码明确回位与运动 |
| 停止/报错/执行结束 | 保留代码与输出 | 撤去控制、外力和场景加工使能，位置执行保持停止位置 |
| 切换相同环境 | 复用 Worker 与依赖，清理协程/模块/用户命名空间，增加会话代次 | 重置当前实验，恢复默认视角 |
| 切换不同环境 | 释放旧解释器/模型，仅保留当前环境 | 复用浏览器缓存，不累积后台场景 |

停止超时通过最新完整检查点重建 Worker，包含场景专属增量；不静默丢失已加工工件。场景扩展必须为停止、恢复和资源释放提供对应处理。

## 11. 开发检查与维护

按仓库流程执行受影响范围的 Ruff、格式和 ty。Python 桥接类型在 `src/python`，检查示例：

```bash
uv run --project ../metalbrew_os_beta --no-sync ruff check .
uv run --project ../metalbrew_os_beta --no-sync ruff format --check .
uv run --project ../metalbrew_os_beta --no-sync ty check --extra-search-path src/python src/python src/scenes/A06_engraving/io.py src/scenes/A06_engraving/geometry.py
```

调整模块、ID 或公共接口时同步 Notebook 调用、源码加载器、资源清单、导出工具、文档、类型与录制兼容校验。检查真实 Python 语法、模块可加载和代表性调用，不通过放宽类型规则、伪造反馈、吞掉异常或保留两套旧接口掩盖迁移遗漏。构建和按需验证遵循仓库约定，临时产物放 `tmp/`。

## 12. Studio 动作生成

Studio 是与遥操、Notebook 并列的交互形式，catalog 使用 `studio` 环境声明。`src/studio/` 负责会话、API、Agent 工具、动作编译与播放器；`src/scenes/D01_motion_generation/` 提供场景介绍、机器人使用资料、完整工作流和标准源码。公共 Pyodide 加载、Worker 生命周期与 Python 编辑器放在 `src/python/`，由 Notebook 和 Studio 共用；加载、缓存、过渡、侧栏、主题与位置物理执行继续使用现有公共实现。Studio 不加载未使用的末端 IK 资源。

D01 使用固定基座的 Semi-LV1 和两只 Wuji Hand 2，共 59 个转动关节。机器人结构、名称顺序、轴、父子变换、零位与限位来自 `resources/studio/model.py` 导出的同一物理模型。Worker 从该模型提取双手关节枢轴、指尖站点、链长和初始姿态的运动方向，提供给两种 Harness 和 Python 脚本。`robot.md` 解释关节语义与坐标，`studio_motion.finger_tip` 根据一帧姿态计算手掌坐标中的指尖位置。完整示例必须实际通过验证。首版面向非接触的上半身表达动作。

手机可打开动作生成与视频模仿，页面隐藏真机连接面板及对应的功能标识。桌面端可通过局域网配对 Gateway。动作生成和视频模仿在同一 Playground 标签页中共享连接和发送序号，首次配对后重置播放并进入 REAL。REAL 下非机器人模型半透明，Gateway 接收播放中的全部关节目标、序号和采样时间。切到 SIM 时暂停播放，从最后发送的目标平滑过渡到初始位姿，随后持续发送恒定的初始目标。SIM 中的播放和拖动只影响仿真。切回 REAL 时仿真先平滑归位，Gateway 在此期间仍保持初始目标，归位后从初始状态等待播放。离开两个场景时目标平滑归位并保持，重新进入时沿用原模式。主动断开、连接丢失、刷新或关闭页面将结束会话。控制程序可从 Gateway 的最新帧共享内存读取输入。设备反馈、使能和控制权由使用这些数据的控制程序管理。

视频模仿在姿态映射后统一处理内置轨迹和用户导入的动作。用每个关节前后各约 0.15 秒的峰峰差连续调整速度和加速度的软惩罚，头腰参考 1.5 rad/s 和 10 rad/s²，手臂与手指参考 4 rad/s 和 35 rad/s²。摆幅越小，参考值越宽。联合优化整段轨迹的跟踪误差和超出参考值的代价，按三次 B 样条采样并把避碰修正分摊到相邻帧。首尾控制点成对重合，静止入场时速度和加速度均从零起步。拖动后由静止平滑恢复采样速度并逐渐对齐视频时间。REAL 播放用发送帧的单调采样时钟推进轨迹，按视频时钟逐渐校正偏差，避免解码时钟抖动传入关节目标。参数用于生成轨迹，不能保证真机运动不超限。

内置动作依据当前模型的机器人描述编写，均通过 Studio 浏览器物理验证。关节巡检根据模型初始姿态和限位计算扫描范围，先巡检腰、头和双臂，再并行巡检左右手的对应关节，起身回正演示固定基座上的上半身动作。OK 手势成环后张开其余三指并轻晃手腕。投篮为四秒的右手快投，左手侧扶后提前退开。大拇哥用直写轨迹展示双手点赞，爱心送给你展示双手成形后随身体节奏向前送出。`--prepare` 在完整评估通过后输出 `public/scenes/D01_motion_generation/examples.json`，其中的源码、以 Base64 保存的 NPZ 及验证报告绑定当前物理资源哈希。修改源码、编译器、验证器或模型后，重新运行准备命令并提交生成的资源。浏览器在预编译包缺失或与当前资源不匹配时，按同一流程编译和验证当前源码并报告进度。

生成脚本定义 `generate(robot, fps=100)`，返回 `joint_pos`（T×59、rad）及可选布尔 `loop`。NumPy 和 `studio_motion.keyframes/smoothstep` 负责确定性轨迹计算，编译器负责平滑和 NPZ 打包。NPZ 包含 `joint_pos`、`joint_names`、`fps`、`loop`、`robot`、`source`。常规 Agent 流程让模型输出算法源码，不输出二进制、Base64 或逐帧数据。播放经公共限速与碰撞 QP、位置等式约束和 MuJoCo 步进执行，不通过改渲染骨骼或直接设置 qpos 播放。

「捧腹大笑」提供脚本与直写两种 Demo。直写源文件 `motion.json` 包含 `duration`、`loop` 和 `tracks`，轨道用完整关节名及覆盖完整动作的 `[秒, 弧度]` 时间序列，每个采样对保存为一行。活动关节须明确提供起止与各阶段的角度，未指定关节保持 home。保形三次插值仅用于补齐采样间隙，输出为 100 Hz。直写数据不执行模型编写的代码。两种方式使用相同的 NPZ 字段、验证器和播放器，`source` 字段分别为 `studio-python` 和 `studio-direct`。

前九个动作另有「安全版」。脚本版按关节局部调整超过目标的离散二阶差分，周期动作跨接缝计算，非周期动作保留首尾并缓和起停。直写版只拉长快速动作段，保留关节角和关键帧次序。派生脚本和 JSON 均为完整独立源码，共用原动作的台词资源。仅修改派生动作时可用 `node resources/studio/evaluate.mjs --prepare-variants`，它从当前模型对应的缓存读取原版，使用 Harness 的脚本或直写工具重新验证、交付派生动作。更新模型、编译器、验证器或原动作仍使用完整 `--prepare`。

播放器按动作自身的 `loop` 初始化。单项循环切换只影响当前版本的播放，导出保留原设置。自选循环依次播放点选的动作，每项每轮一次，切换动作时复用播放器的姿态过渡。动作列表和自选顺序存在当前页面内存中。

两条生成路径都先检查原始帧的数值，再沿时间轴做 8 次对称的三点加权平均，权重为 1/4、1/2、1/4。100 Hz 下等效标准差为 20 ms。循环动作合并重复端点后周期延拓，输出时补回闭合帧。非循环动作在首尾各 160 ms 内用五次缓动渐变滤波权重，保留起止姿态。滤波不改变时长、帧率或关节顺序。数值指标、仿真检查、NPZ 和播放都使用平滑后的帧，原始帧的提示带有 `stage: source`。预设直接读取已生成的帧。Gateway 接收页面播放的关节姿态，网页发送时不再滤波或施加真机控制限制。

输入框的「脚本／直写」为本轮选择对应的 Harness 指令和工具。两种 Harness 共用模型资料、只读文件工具与仿真验证。两种模式均可调用 `measure_pose`，由同一 MuJoCo 模型计算各关键姿态的头、腰、肩、肘、手掌位置与朝向及指尖坐标。脚本可在 `/work/*.py` 编写和复制源码，用 `run_python` 验证后交给 `deliver_motion`。直写用 `deliver_direct_motion` 提交关节数据，工具参数到达时流式显示「写入关节帧」与已接收的完整采样行数，收完后再验证。校验失败时返回诊断和本轮草稿版本。模型可用 `read_direct_track` 读取关节时间窗内的采样和左右相邻样本，再用 `edit_direct_motion` 按最新版本批量替换选中区间并验证整段轨迹。也可从已交付直写动作的版本开始局部修改。临时文件、直写草稿和验证缓存在回合结束或取消时清空。一轮最多交付一个动作，成功后记录 `mode`。更新校验最新动作 ID 和版本，原子替换源文件、NPZ、元数据与报告。Demo 只读。

`run_python` 和直写验证均返回 `passed/errors/warnings/metrics/checks`。错误包括 Python 行号/异常、关节限位、速度/加速度、首尾连续性、参考轨迹与实际仿真碰撞对/时间/间距，以及位置跟踪误差。参考碰撞检查独立于运行时避碰，不能用运行时修正掩盖错误轨迹。未执行的阶段标记 `skipped`，不声称通过。手臂和手指的常规加速度限值为 35 rad/s²，根据以诊断采样点为中心的 0.30 秒关节角峰峰差给出局部余量。0.15 rad 及以下最高 60 rad/s²，0.15–0.45 rad 线性降至 35 rad/s²，头和腰按 10 rad/s² 检查。使用余量会产生提示。非循环起止速度在 0.10–0.25 rad/s 的偏差，或每个关节最多两个采样点、幅度不超过常规值 10% 的加速度尖峰也记为提示。以上动作仍需通过碰撞和位置跟踪验证。数值与仿真通过不等于保证表达风格，Harness 调整后需用真实自然语言端到端生成并观察播放。

页面刷新前动作、会话和源码草稿留在内存，切换场景保留这些内容并释放 Worker。API Base URL、Key 与模型保存在浏览器本地，请求由浏览器直连 OpenAI 兼容的 `/models` 和 `/chat/completions`，服务需支持工具调用及浏览器跨域请求。API Key 不进入 Python 环境、Agent 文件、提示词、动作包或仓库默认配置。源码在独立 Worker 内执行且支持超时终止，不宣称是面对恶意 Python 的安全沙箱。

右侧栏依次为场景介绍、动作列表、工作面板。新交付动作从列表顶部插入，更新动作保留当前位置。动作列表直接使用例程的 `catalog-item/catalog-items` 字号、横向内边距、间距和状态动画，导入位于标题右侧，“新动作”位于第一项，后续动作列表限高约四行，滚动区域延伸到面板底边，内容被裁切时显示渐变，滚到底时保留底部内边距，局部到达边界后向右侧栏传递滚动。页面首次进入即显示空白生成面板；点击动作打开详情，“新动作”仅返回当前生成会话。“+ 新会话”仅在已有对话内容时出现，并负责创建独立空白会话。API 与会话历史替换生成面板，返回保留会话；首条消息才将会话加入历史。运行中保留禁用的输入框，发送按钮改为停止图标，禁止切换或新建会话，仍可查看动作并返回原会话。源码编辑与折叠复用 Notebook，动作详情提供较长的代码预览，播放器复用 XR 演示控件；手动编译失败保留已交付版本与草稿，过期草稿在重新打开当前动作时清除。用户界面不提供复制动作或复制源码入口，复制能力仅保留在 Agent 工具中。

右侧面板通常按内容决定高度；空白会话和会话历史固定为 450px，已有会话固定为 675px。切换时保留内容过渡动画。聊天面板被侧栏截断且仍有操作空间时，输入区与渐变使用 CSS 吸附于可见区域底部，右栏滚动不改变消息区高度或滚动位置；消息和历史列表超高时内部滚动。发送后立即显示“正在思考”总状态；执行期间不同工具按顺序展开堆叠，连续同类调用合并，超过一次显示带数量的胶囊。当前工具文字逐字波浪起伏，左侧显示旋转加载图标，完成后恢复工具图标；动作编译与验证的状态使用同一行式样和动画。整轮结束自动折叠，新增记录、计数和执行阶段变化使用公共动画节奏，切换页面与开始对话均有退出/进入过渡。API 获取与测试状态使用测试按钮旁的加载图标和绿色勾，不显示获取数量。

「台词」与生成模式并列，默认开启。进入 D01 实例化独立 Parlando-5M Worker，使用仓库随部署提供的 ONNX 权重、Pyodide、Dizione 发音器和 Parlando 标签解析器。有台词的内置动作由 `--prepare` 同时预生成 WAV 和逐词、逐音节时间轴。聊天和播放器读取同一时间轴，WAV 以仿真动作时间为基准同步播放。Sim2Real 运行时以执行时间和限速倍率在浏览器播放，归位或打断时停止。两种 Harness 共用 `synthesize_speech` 和 `/skills/speech.md`，工具返回句子和词、音节的实测起止秒以及回合内的 ID。交付可引用这个结果，并按动作总时长验证音轨；更新时省略 ID 保留原台词，使用空字符串移除。

动作 ZIP 的生成接口为 `interfaceVersion: 3`，包含 `metadata.json`、`motion.npz` 和一种可编辑源文件（`mode: script` 为 `motion.py`，`mode: direct` 为 `motion.json`）。有台词时另含 24 kHz 单声道 PCM `speech.wav`，`metadata.json` 的 `speech` 字段保存含标记的原文、发声参数、样本数和以音频样本为单位的对齐。批量包按动作目录组织。导入时校验音频头、样本数和台词时间范围，在当前环境重跑源码并验证。第 3 版的 NPZ 与平滑后的轨迹逐值核对，旧版（第 2 版）的 NPZ 与平滑前的轨迹逐值核对。整批检查通过后，以新生成的平滑轨迹加入动作列表。

离线模型导出与真实浏览器评估：

```bash
uv run --project ../metalbrew_os_beta --no-sync python resources/native.py resources.studio.model
node resources/studio/evaluate.mjs --prepare
node resources/studio/evaluate.mjs tmp/studio/api.json
```

不提供 API 配置时只验证编译、诊断、包往返、版本保护与取消恢复；提供本地 JSON（`baseUrl/apiKey/model`）后使用产品同一 Harness、Worker 和物理链路运行真实生成、修改与新建动作。结果与源码/NPZ 保存到 `tmp/studio/evaluation/`；配置文件放在 `tmp/` 并限制权限，不提交凭据。评估仅在用户明确要求测试时执行。
