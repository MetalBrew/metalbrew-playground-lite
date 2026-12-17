# Lite Notebook Python API 使用手册

[返回 AGENTS.md](../../AGENTS.md) · [Notebook 与 SDK 开发指南](notebook-sdk.md)

这份手册覆盖当前 Lite 浏览器 Notebook 里的 `metalbrew_sdk` 和 `metalbrew_playground`。每项调用先说明它做什么，再列出需要传什么和会得到什么。带 `await` 的调用需要等待完成，带 `async with` 的调用会在进入时打开会话、退出时释放。输出栏写 `None` 时，调用的效果通常体现在状态、场景或单元格中。

关节向量的长度和顺序随模型变化，可用 `control.names` 或 `sim.model.joints` 查找。旋转关节的位置、速度和力矩通常分别用 rad、rad/s、N·m。空间位置和升降高度用米。

| 我想做什么 | 从哪里开始 |
| --- | --- |
| 按关节名读状态、控制位置或力矩 | [`metalbrew_sdk.robot.Runtime`](#整机控制) |
| 输入腕部坐标，求一组关节角 | [`runtime.ik()`](#逆运动学与补偿) |
| 读取 JPEG、控制夹爪、灵巧手或升降柱 | [`metalbrew_sdk` 设备接口](#相机与末端设备) |
| 读取仿真状态、施加外力、查看碰撞 | [`metalbrew_playground.Simulation`](#仿真状态与受力) |
| 查询末端位姿、做运动规划或跟踪 3D 手柄 | [模型和运动工具](#模型几何与运动) |
| 获取 RGB-D，反投影到世界坐标 | [`sim.capture()`](#rgb-d-相机) |
| 输出图像、画图、加按钮或滑块 | [Notebook 输出与控件](#notebook-输出与控件) |

## `metalbrew_sdk`

### 整机控制

从 `metalbrew_sdk.robot` 导入 `Runtime`。通常先准备控制，再开启会话，在每个控制周期根据反馈更新指令。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `Runtime(application="application", idle_motion=None, *, robot=None, backend=None, state_machine=True)` | 创建当前例程的整机控制入口。默认平滑渐入，正常退出时过渡到保持姿态。教学实验可关闭过渡。 | `application` 为控制阶段名称。`robot` 省略时使用当前机型，可给 `"semi_lv1"` 等型号核对。`backend` 默认为当前 Notebook 环境，也可显式核对 `"sim"` 或 `"real"`。`state_machine=False` 直接控制。`idle_motion` 在 Lite 保持 `None`。 | `Runtime` 实例。`runtime.settings` 包含默认 `control_hz` 和 `default_mode`。 |
| `runtime.robot(name=None)` | 查看当前机型的关节配置。 | 可选型号 `name`，传入时核对当前机型。 | 配置对象，包含 `NAME`、`JOINT_KPKD`（默认增益）、`JOINT_TARGET`（参考关节角）和 `BUSES`（关节分组）。 |
| `runtime.prepare(args=None, *, robot=None, torque_actuator=None, gains=None, body=True, joints=None, **options)` | 在开始会话前配置控制器。 | `args` 可传含选项的命名空间，或直接传下面列出的关键字。`robot` 可核对机型。`gains` 用 `{关节名: (kp, kd)}` 覆盖指定关节的默认增益。`torque_actuator` 在 Lite 保持 `None`。 | `RobotState`，通常赋给 `control`。 |
| `async with runtime.session(control, …) as state` | 开启控制，把目标设为当前姿态，退出时释放会话。同一个例程只能同时运行一个控制会话。 | `prepare()` 返回的 `control`，可选回调和过渡选项见下文。 | 进入时得到同一个 `RobotState`。 |
| `await runtime.run(control, step, *, duration=None)` | 每周期读反馈，执行同步回调 `step(state)`，再发出指令。回调返回 `False` 会结束循环。 | 活跃会话的 `control` 和同步回调。`step=None` 持续发送已有指令。`duration` 为渐入后的仿真秒数，省略时等待停止。 | `None`，运行中的状态通过回调和 `control` 读取。 |
| `await runtime.control_mit(*, kp=None, kd=None, dq=0.0, tau=None, duration=1.0, mode=None, **joints)` | 临时开一个 MIT 控制会话，按关节名设置目标，运行指定时间。 | 目标写成 `right_elbow_joint=0.8` 等关键字，单位 rad。`kp/kd/dq/tau` 可为标量或按传入关节顺序排列。`duration` 为仿真秒。传 `tau` 时使用显式前馈，`mode` 留空或填 `"none"`。 | `None`，关节随仿真推进。 |
| `runtime.request_shutdown()` | 请求停止当前控制循环。退出会话后可以重新开始。 | 无。 | `None`。 |
| `runtime.stopped()` | 查询循环是否收到停止请求，或 `running()` 回调是否已要求结束。 | 无。 | 布尔值。 |

`prepare()` 的常用输入

| 参数 | 含义 |
| --- | --- |
| `position_control=True` | 使用模型内置的位置增益。传 `False` 可直接控制 MIT 的增益、速度和力矩。约束位置例程使用 `position_control=True, mode="none"`，也可用 [`Simulation.session()`](#仿真状态与受力)。 |
| `mode="qd"` | `"q"` 算重力，`"qd"` 加上与速度有关的动力学项，`"none"` 给零补偿。使用自己写入的前馈力矩时，准备完成后设 `control.mode = None`（Python 空值）。 |
| `control_hz=100` | 控制频率，可设 10–1000 Hz。浏览器负载高时，同一段仿真可能需要更多实际时间。 |
| `compensation_source="command"` | 默认按目标状态算补偿。传 `"feedback"` 改用实测关节状态。 |
| `comp=False` | 关闭自动补偿，等同于 `mode="none"`。 |
| `backend` / `view=False` | 指定后端时须与当前 Notebook 环境一致，视图由 Notebook 提供。`view` 接受 `False`、`True` 或 `"web"`。 |
| `body=True` | 在 REAL 下传 `False`，会话只控制已配置的 Wuji Hand 2。此时通过手部对象读取反馈。 |
| `joints=None` | 可传关节名或关节名序列以申请指定上身关节。需要 `body=True`。 |

`session()` 的可选输入

| 参数 | 含义 |
| --- | --- |
| `before_enable=None` | 同步函数 `before_enable()`，开启控制前调用。 |
| `initialize=None` | 同步函数 `initialize(state)`，可在控制循环开始前设置初始指令。 |
| `observe=None` | 同步函数 `observe(feedback, command, torque)`，可记录一周期的反馈、已发送指令和前馈。 |
| `running=None` | 同步函数 `running()`，返回假值时结束循环。 |
| `standby=True` | 传 `False` 跳过会话退出时的保持过渡。 |
| `position_filter=None` | Lite 保持默认值。 |

#### RobotState 怎么读和写

`control` 和 `step(state)` 里的 `state` 是同一个对象，由 `prepare()` 创建。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `state.indices(names)` | 把关节名换成指令数组里的列索引。 | 关节名列表或元组，例如 `["right_elbow_joint"]`。 | 一维 NumPy 整数数组，顺序与输入一致。 |
| `state.q` | 读取受控关节位置，会话内使用当前周期的反馈。 | 无 | 按 `state.names` 排列的复用数组；跨周期保存用 `.copy()`。 |
| `state.read(group=None)` | 在会话中读取某个关节、某组关节或全部受控关节的反馈。 | 单个关节名、组名，或 `None` 表示全部。 | 单关节返回 `(q, dq, tau)`。组或全部返回按位置、速度、力矩排列的 `3 × N` 数组。批量数组会复用，跨周期保存请用 `.copy()`。 |
| `state.hold()` | 将当前关节角写入位置目标。 | 无，需在活跃会话中调用。 | `None`，更新 `state.target`。速度、增益和前馈仍由调用者设定。 |

约束位置场景的单关节反馈中 `tau` 为 `None`。批量位置和速度从 `sim.snapshot()` 读。

| 状态字段 | 含义 |
| --- | --- |
| `command` / `target` / `applied` | `command` 是五行 `kp, kd, q, dq, tau`。可用 `target[:]` 直接写位置行。`applied` 保存上一条已应用指令，含计算后的前馈。 |
| `names` / `groups` / `online` | 受控关节顺序、关节组到列索引的映射、当前会话的在线关节集合。 |
| `feedback` | 当前的 `(完整 qpos, 完整 qvel, 执行器力矩)`。完整状态还可能包括升降等自由度。 |
| `dt` / `elapsed` / `active_elapsed` / `index` | 控制周期、从循环开始计的仿真秒数、从渐入完成计的仿真秒数、渐入后的周期计数。 |
| `mode` / `position_control` / `comp` | 当前补偿模式、是否使用位置控制、本会话的补偿计算器。 |
| `phase` / `transitioning` / `transition_target` / `gain` | 当前阶段、是否在过渡、过渡目标、0–1 混合比例。 |

以下代码在动力学环境按关节名控制右肘一仿真秒。

```python
from metalbrew_sdk.robot import Runtime

runtime = Runtime(backend="sim", state_machine=False)
control = runtime.prepare(position_control=False, compensation_source="feedback")
axes = control.indices(("right_elbow_joint",))


def step(state):
    state.target[axes] = 0.8


async with runtime.session(control):
    await runtime.run(control, step, duration=1.0)
    print(control.read("right_elbow_joint"))
```

### 逆运动学与补偿

腕部 IK 从期望位置和朝向反推关节角。补偿计算器给出抵消重力等动力学影响所需的力矩。普通控制循环可以直接用 `prepare(mode=…)` 应用补偿。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `await runtime.ik(*, left=None, right=None, lift_height=None)` | 用 Locus 从上一组关节目标向双腕目标推进一步。只给位置时沿用该侧上次朝向，第一次用模型初始朝向。 | 至少一个世界系腕部目标 `(x, y, z)` 或 `(x, y, z, w, qx, qy, qz)`。位置单位为米，四元数实部在前。`lift_height` 为升降机型可选的求解高度（米）。 | `{关节名: 角度}`，角度单位 rad。计算结果可交给关节控制指令。 |
| `runtime.comp()` | 创建独立补偿计算器，供读数、实验或编写控制器使用。 | 无。 | 解析补偿计算器。 |
| `comp.tau(qpos=None, qvel=None, mode="qd", out=None, *, command=None)` | 计算解析补偿力矩。 | `qpos/qvel` 为完整模型状态，省略时读当前状态。`mode` 可为 `"q"`、`"qd"` 或 `"none"`。`command` 可提供五行 MIT 指令，以其中的目标位置和速度计算。 | 默认返回完整模型的复用力矩数组（N·m）。传 `out` 时把受控关节力矩写入并返回该数组。 |
| `comp.reset()` | 清零解析计算器的内部力矩缓冲。 | 无。 | `None`。 |

在控制周期中，可用 `comp.tau(state.feedback[0], mode="q", out=state.command[4])` 将实测姿态对应的重力补偿写入力矩行。`state.feedback[0]` 是完整模型向量。计算器的 `act_names` 是受控关节顺序。`act_qadr` 和 `act_dofs` 分别是它们在完整位置、速度向量中的索引。

### 相机与末端设备

#### 相机预览

带夹爪的 Notebook 可分别打开左腕、右腕和头部窗口，拖动窗口调整位置。SIM 显示模型相机。只要真机保持连接，即使控制模式切回 SIM，预览仍显示带 REAL 标记的设备画面，未提供的通道禁用。头部双目只显示左图。SIM 头部预览使用默认双目焦距，近裁剪面设在镜头前 5 cm 以避开模型外壳。做精确测量时请使用 Python 采集的图像与对应标定。关闭窗口停止预览取帧，断开设备恢复模型相机。预览开关和地平线矫正不影响 Python 读取的原始图像。

#### JPEG 相机

从 `metalbrew_sdk.camera.camera` 导入 `Cameras` 和 `decode_jpeg`。主题为 `observation.images.global`、`observation.images.left_wrist`、`observation.images.right_wrist`。按例程实际装有的主题订阅。编码和解码需要 Pillow。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `Cameras(*names, address=None)` | 配置当前环境的 JPEG 相机访问。 | 可传一个或多个主题，省略时请求全部。`address` 在 Lite 留空。 | 相机对象，可通过 `cameras.names` 查询主题。 |
| `async with Cameras(…) as cameras` | 打开访问会话，退出时关闭。 | 上一行配置的相机对象。 | 已开启的相机对象。 |
| `cameras.snapshot()` | 立即取各主题最近一次读取的帧。 | 无。 | `{主题: (JPEG 字节, 单调时钟秒数)}`。尚未读取的主题没有条目。 |
| `await cameras.next_frame(name)` | 直接读取指定主题当前图像。 | 主题名。 | `(帧序号, JPEG 字节)`。 |
| `cameras.close()` | 停止采集。用 `async with` 时会自动关闭。 | 无。 | `None`。 |
| `decode_jpeg(data)` | 解码一张 JPEG 图片。 | JPEG 字节。 | `H × W × 3` 的 BGR NumPy 数组，类型为 `uint8`。 |

以下代码读取一张右腕画面。

```python
from metalbrew_sdk.camera.camera import Cameras, decode_jpeg

name = "observation.images.right_wrist"
async with Cameras(name) as cameras:
    sequence, jpeg = await cameras.next_frame(name)
    bgr = decode_jpeg(jpeg)
    print(sequence, bgr.shape)
```

#### 夹爪和 Wuji Hand 2

`Runtime` 可以将双侧末端接入控制循环。也可以单独创建一侧的 `DMGripper` 或 `WujiHand`。接口按当前场景装入的末端类型选择。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `runtime.end_effector(spec, robot, *, hands=None)` | 在会话开始前绑定末端，由控制循环管理其目标和反馈。 | `runtime.eef_specs["gripper"]` 或 `runtime.eef_specs["wuji_hand2"]`，以及 `runtime.robot()` 给出的同机型配置。REAL 的 Wuji Hand 2 可通过 `hands={side: options}` 指定侧别与设备参数。 | `EndEffector` 对象。 |
| `eef.start()` | 读取当前位置，并以当前位置作为初始目标。 | 无。 | `None`，初始化 `command` 和 `applied`。 |
| `eef.poll()` | 刷新左右两侧的执行器反馈。 | 无。 | `None`，更新 `position` 和 `effort`。 |
| `eef.update()` | 发送关节目标并刷新反馈。 | 无参数，读取 `eef.command`。仿真中 `command_effort` 保持为零。 | `None`，更新 `applied` 和反馈。 |
| `eef.close()` | 结束末端控制，让目标回到当前位置。 | 无。 | `None`。 |
| `DMGripper(side, config)` | 创建一个单侧夹爪控制器。从 `metalbrew_sdk.eef.gripper` 导入。 | `side` 为 `"left"` 或 `"right"`，Lite 中传 `config=None`。 | `DMGripper` 实例。 |
| `gripper.control_pos(position, *, gain=1.0)` | 设置一侧夹爪的开合目标。 | SDK 驱动角约为 0–1.05 rad，0 为张开。`gain` 在 Lite 取 1.0。 | `None`，夹爪随物理步进移动。 |
| `gripper.close()` | 结束这一侧的控制，保持当前位置。 | 无。 | `None`。 |
| `available_hands()` | 查询当前环境的 Wuji Hand 2 侧别。从 `metalbrew_sdk.eef.wuji_hand2` 导入。 | 无。 | 已注册侧别的元组。 |
| `eef.hand(side)` | 取得配置好的 Wuji Hand 2 对象。 | `side` 为 `"left"` 或 `"right"`。REAL 的序列号、增益及禁用关节经 `Runtime.end_effector(..., hands=...)` 设置。 | `WujiHand` 实例。 |
| `WujiHand(side, control=False)` | 读取已有的手部数据流。 | REAL 需要网关已注册该侧手。 | 无需控制槽的 `WujiHand` 观察对象，设备未开流时反馈为空。 |
| `hand.control_pos(value)` | 更新一只手的关节角目标。 | 20 个弧度值。顺序为拇指、食指、中指、无名指、小指，每指四轴。 | `None`。 |
| `hand.feedback()` | 读取一只手的原始关节反馈。 | 无。 | `(位置列表, 执行器反馈列表, 错误字符串)`。 |
| `hand.get_status()` | 把关节位置按手指分组，便于查看。 | 无。 | `5 × 4` 角度数组，单位 rad。 |
| `hand.get_feedback(position, effort)` | 把反馈写入已有数组，便于循环中复用数组。 | 两个可写的 20 元素 NumPy 数组，分别存位置和执行器反馈。 | `True`，数据写在两个输入数组中。 |
| `hand.close()` | 结束控制，有控制权限时先将目标设为当前位置。 | 无。 | `None`。 |

使用 `Runtime.session()` 和 `Runtime.run()` 时，`Runtime` 会调用 `eef.start()`、`eef.update()` 和 `eef.close()`。在 `step` 中给 `eef.command` 写角度，读 `position` 和 `effort` 获取反馈。数组按 `eef.spec.joint_names` 排列，左侧在前，右侧在后。

`runtime.eef_specs` 与 `metalbrew_sdk.eef.EEF_SPECS` 提供已定义的设备规格。`EEFSpec` 字段为 `type`、`joint_names`、`hand_tracking`、`placeholder` 和 `dof`。

#### 升降柱

从 `metalbrew_sdk.lift.lift` 导入 `LiftControl`。在具有升降设备的环境使用。仿真先使能，再发高度目标。REAL 只读取。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `LiftControl(can_interface)` | 绑定升降柱。 | 仿真传 `None`，REAL 传设备所在的接口标识。 | `LiftControl` 实例。 |
| `lift.enable()` | 开启升降控制，以当前高度作为初始目标。 | 无。 | 成功返回 `True`。 |
| `lift.control_height(height_m)` | 更新升降目标，随后随物理步进移动。 | 有效使能状态和目标高度，单位米。当前模型行程为 0–0.30 m。 | `None`。 |
| `lift.read_height()` | 读取当前高度。 | 无。 | 以米为单位的浮点数。关闭后或真机状态无有效高度时返回 `None`。 |
| `lift.disable()` | 停止追踪目标并保持当前高度。 | 无。 | `True`。 |
| `lift.close(*, disable=True)` | 关闭控制器，默认先禁用升降。 | `disable` 为是否在关闭时同时禁用。 | `None`。 |

## `metalbrew_playground`

### 仿真状态与受力

`Simulation` 提供现场状态、外部扰动和接触信息。约束位置场景可用它开启位置控制。动力学场景用 `Runtime.session()` 开启控制，也可以同时用 `Simulation` 读取状态或施加扰动。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `Simulation(runtime=None)` | 从 `metalbrew_playground` 导入，连接当前仿真环境。 | 可传已有的 `Runtime` 以共享浏览器后端。 | `Simulation` 实例，`sim.model` 提供模型查询。 |
| `sim.snapshot()` | 随时读取一份当前状态。 | 无。 | `Snapshot(time, qpos, qvel, torque)`。含仿真秒、受控关节位置、速度和执行器力矩。约束位置场景的 `torque` 为 `None`。 |
| `sim.dragging` | 判断视口中是否有正在进行的拖拽。 | 只读属性，含支持拖动的工装。 | 布尔值。 |
| `async with sim.session(control_hz=100.0) as controller` | 在支持位置控制的场景开启控制，退出时释放。 | 控制频率，10–1000 Hz。 | 进入时得到同一个 `Simulation`。 |
| `sim.apply_joint_torque(torque)` | 在动力学场景中设置一组外部关节力矩。 | 按受控关节排列的 N·m 向量，传同尺寸零向量可撤销。 | `None`，改变外部扰动。 |
| `sim.apply_wrench(site, force, torque=(0, 0, 0))` | 在动力学场景向指定站点施加世界系外力和外力矩。 | 站点名、三维力（N）、三维力矩（N·m）。传入两个零向量可撤销。 | `None`，改变外部扰动。 |
| `sim.external_torque()` | 读取施加的外力、外力矩和鼠标拖动产生的等效关节力矩。 | 无。 | 按受控关节排列的 N·m 数组。 |
| `sim.constraint_reaction()` | 读取 MuJoCo 约束产生的等效关节力矩。 | 无。 | 按受控关节排列的 N·m 数组。 |
| `sim.contacts()` | 查看当前几何体之间的接触，可用于判断夹爪是否接触物体或机械臂是否碰地。 | 无。 | 列表，每项为 `[几何体名, 几何体名, 法向力_N]`。 |
| `sim.reset()` | 停止仿真控制并恢复场景初态。Python 变量和代码仍保留。 | 无。 | `None`。 |

`sim.running` 为是否有控制会话在运行，`sim.dt` 是位置会话的周期秒数。

### 模型几何与运动

#### 模型和位姿

`sim.model` 是 `RobotModel`。可用 `name` 查机型、用 `n` 查受控关节数、用 `home/lower/upper` 取参考状态和限位。名称与索引见 `joints`、`groups` 和 `sites`。模型查询通常用 `sim.snapshot().qpos` 作为输入。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `sim.model.site_pose(site, qpos)` | 查询指定关节状态下某个站点在世界中的位置和朝向。 | 站点名如 `"right_hand_site"`，以及受控关节位置向量。 | `Pose`，含世界系位置和旋转矩阵。 |
| `sim.model.site_jacobian(site, qpos)` | 计算关节运动如何影响站点的平移和旋转。 | 站点名、受控关节位置向量。 | `6 × N` 雅可比矩阵，前三行为平移，后三行为旋转，列与受控关节顺序一致。 |
| `Pose(position, rotation=None)` | 将空间位置与朝向放进一个对象。从 `metalbrew_playground` 导入。 | 世界系三维位置（米），以及可选的 `3 × 3` 旋转矩阵。省略时用单位矩阵。 | `Pose`，提供 `position` 和 `rotation` 两个数组。 |
| `pose.copy()` | 复制位姿，方便独立调整新目标。 | 无。 | 新的 `Pose`，包含独立的位置和旋转数组。 |
| `rotation_error(current, target)` | 计算从当前朝向转到目标朝向所需的旋转。从 `metalbrew_playground.geometry` 导入。 | 当前和目标的两个 `3 × 3` 旋转矩阵。 | 三维旋转向量，方向为旋转轴，长度为弧度。 |
| `rotation_vector(vector)` | 把轴角形式的旋转向量换成旋转矩阵。从 `metalbrew_playground.geometry` 导入。 | 三维旋转向量。 | `3 × 3` 旋转矩阵。 |

#### 运动与 3D 手柄

在约束位置场景，使用 `sim.move()` 发起一次平滑移动，或在位置会话里用 `sim.step()` 逐周期发指令。动力学实验通过 `Runtime` 发送关节或力矩指令。按腕部位姿求关节角可用 SDK 的 `runtime.ik()`。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `await sim.move(site, target, *, duration=1.5, tolerance=0.003, precision=False)` | 让站点沿平滑路径移动，自动开启会话或复用当前的 `sim.session()`。 | 站点名、世界系 `(x, y, z)` 或 `Pose`。三元组保留当前朝向。可选移动时长（仿真秒）、位置容差（米）和 DAQP 精细拟合开关。 | `None`。达到位置容差和 0.04 rad 的旋转容差后返回，未及时到达则报错。 |
| `await sim.step(q=None)` | 在 `sim.session()` 中更新关节目标、推进一个控制周期。 | 按受控关节顺序排列的角度向量（rad）。省略时沿用上一指令。 | `None`。随后可用 `sim.snapshot()` 读取实际状态。 |
| `sim.model.fit_pose(site, pose, q, *, precision=False)` | 用场景内的 DAQP 从给定初值拟合一个工具或腕部站点的世界位姿。 | 站点名、目标 `Pose`、初始关节角向量。可选精细拟合开关。 | 受控关节角数组（rad），可交给 `sim.step()`。 |
| `sim.target(site=None)` | 读取网页 3D 手柄的目标。 | 省略时用场景默认站点，也可传该站点名。 | 世界系 `Pose`。 |
| `solve_qp(model, H, f, lower, upper)` | 在给定上下界内求使 `0.5 xᵀHx + fᵀx` 最小的变量，可用于自定义限速求解器。从 `metalbrew_playground.kinematics` 导入。 | 模型、`N × N` 二次项矩阵、`N` 维一次项和逐项上下界。 | 长度为 `N` 的最优解数组。 |

以下代码让工具站点沿本地 y 方向移动 2 cm。站点名称以场景模型为准。

```python
from metalbrew_playground import Simulation

sim = Simulation()
site = "grasp_tcp"
pose = sim.model.site_pose(site, sim.snapshot().qpos)
await sim.move(site, pose.position + 0.02 * pose.rotation[:, 1])
```

逐周期控制时，先求关节目标，再推进仿真。这里的 `pose` 可用视觉反馈更新。

```python
async with sim.session():
    q = sim.model.fit_pose(site, pose, sim.snapshot().qpos)
    await sim.step(q)
```

### 双臂例程的离线模型

在四个双臂例程中从 `metalbrew_playground.model` 导入 `PlanningModel`，用 `model = PlanningModel()` 取得当前例程的离线模型。SIM 和 REAL 共用同一套数值查询。模型不读取现场道具，也不向设备发送命令。

- `model.home`、`model.lower`、`model.upper` 提供关节初值和限位。`model.camera(name, q)` 和 `model.tool(side, q)` 用传入的关节向量计算相机外参、工具位姿及相关参数。右臂编号 0，左臂编号 1。
- `Planner(model, geometry, obstacles)` 用传入的局部几何和外部障碍组织碰撞查询。调用 `plan.see(...)` 更新观测，再调用 `plan.route(q, poses, phase)` 求关节路径。底层 `model.configure(spec)` 和 `model.collision(q, grip)` 分别配置碰撞体和查询干涉。
- 启用检测模型的分拣例程可用 `await model.detect(tensor)` 对预处理后的图片推理，输出形状为 `(7, N)`。识别和规划计算见 [manipulation](../../src/python/metalbrew_playground/manipulation/)。

### RGB-D 相机

相机按模型名查找，例如 `right_wrist_camera`，可通过 `sim.camera_names` 查询。本接口同时提供彩色图、深度和相机外参。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `await sim.capture(name, *, depth=True)` | 渲染一帧 RGB-D 图像。 | 当前模型中的相机名。传 `depth=False` 只采集彩色图和相机参数，此时 `depth` 为 `None`，不能用 `deproject`。 | `CameraFrame`。含 `rgb`（`H × W × 3`）、`depth`（`H × W` 米制光轴深度）、`time`（仿真秒）、`position/rotation`（相机外参）及 `focal`（像素焦距）。 |
| `sim.camera_optics(focal_length=…, focus_distance=…)` | 设置头部虚拟双目的投影焦距和对焦距离。 | 焦距单位为毫米，对焦距离单位为米。首次使用默认 2.02 mm 和 0.65 m，省略某项则保留当前值。 | `None`，后续公共相机 SDK 读取的图像应用新设置。 |
| `frame.deproject(pixels)` | 将像素及其深度反投影为世界坐标。 | `N × 2` 的 `[行, 列]` 像素索引。先筛掉 `depth == 0` 的无深度点。 | `N × 3` 的世界坐标，单位米。 |

以下代码读取画面中心的世界坐标。

```python
from metalbrew_playground import Simulation

sim = Simulation()
frame = await sim.capture(sim.camera_names[0])
row, col = (size // 2 for size in frame.depth.shape)
if frame.depth[row, col] > 0:
    point = frame.deproject([[row, col]])[0]
    print(point)
```

### Notebook 输出与控件

使用 `IPython.display` 和 `ipywidgets` 的标准接口。显示对象和 Python 回调由当前内核处理。

```python
from IPython.display import Image, display
import ipywidgets as widgets

scale = widgets.FloatSlider(value=1.0, min=0.2, max=2.0, description="比例")
display(scale)
```

| 调用 | 用法 |
| --- | --- |
| `display(value)` | 显示 Markdown、HTML、图像、Matplotlib 图、控件或其他支持的输出。JPEG 字节可先包装为 `Image(data=jpeg, format="jpeg")`。 |
| `display(value, display_id=True)` | 返回显示句柄，调用 `handle.update(value)` 更新同一输出。 |
| `clear_output(wait=True)` | 用新结果替换当前输出时避免先闪出空白。 |
| `widgets.Text`、`Dropdown`、`FloatSlider`、`IntSlider`、`Checkbox` | 分别提供文本、选项、数值与布尔输入，使用 `value` 读写值。 |
| `widgets.Button`、`Label`、`Output`、`VBox`、`HBox` | 操作、文本、输出和布局。控件经 `display()` 挂载。 |
| `widget.observe(handler, names="value")` | 订阅变更，回调接收含 `old`、`new`、`owner` 等项的字典。 |
| `button.on_click(handler)` | 注册按钮操作，回调接收按钮对象。 |
| `plt.show()` | 在当前 Notebook 输出图表，例程需声明 Matplotlib 依赖。 |

## 将 Notebook 控制代码移到原生 SDK

`Runtime`、`RobotState` 及设备接口的组织与 OS SDK 对齐。关节名、控制周期里的同步 `step(state)`、位置和力矩指令可以沿用。原生 Python 的控制和 JPEG 相机会话使用 `with`，原生 `run()`、`ik()` 和 `next_frame()` 按同步方式调用。上位机的真机连接参数按 OS 的对应机型配置。场景设备能力由所用机型决定。

`metalbrew_playground` 的仿真快照、触地和接触力、虚拟 RGB-D、手柄、场景工件及网页控件依赖 Lite。迁移控制策略时，把这些辅助功能替换为目标环境提供的接口。纯几何函数和只使用 NumPy 的计算可独立复用。有关项目组织及两端边界，见[开发规范](notebook-sdk.md)。
