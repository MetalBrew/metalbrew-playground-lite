# Lite Notebook Python API 使用手册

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
| 读取曲面或控制刻刀 | [A05 雕刻接口](#a05-雕刻) |

## `metalbrew_sdk`

### 整机控制

从 `metalbrew_sdk.robot` 导入 `Runtime`。通常先准备控制，再开启会话，在每个控制周期根据反馈更新指令。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `Runtime(application="application", idle_motion=None, *, robot=None, backend="sim", state_machine=True)` | 创建当前例程的整机控制入口。默认平滑渐入，正常退出时过渡到保持姿态。教学实验可关闭过渡。 | `application` 为控制阶段名称。`robot` 省略时使用当前机型，可给 `"dual_arm_lv1"` 等型号核对。`backend` 用 `"sim"`。`state_machine=False` 直接控制。`idle_motion` 在 Lite 保持 `None`。 | `Runtime` 实例。`runtime.settings` 包含默认 `control_hz` 和 `default_mode`。 |
| `runtime.robot(name=None)` | 查看当前机型的关节配置。 | 可选型号 `name`，传入时核对当前机型。 | 配置对象，包含 `NAME`、`JOINT_KPKD`（默认增益）、`JOINT_TARGET`（参考关节角）和 `BUSES`（关节分组）。 |
| `runtime.prepare(args=None, *, robot=None, torque_actuator=None, gains=None, **options)` | 在开始会话前配置控制器。 | `args` 可传含选项的命名空间，或直接传下面列出的关键字。`robot` 可核对机型。`gains` 用 `{关节名: (kp, kd)}` 覆盖指定关节的默认增益。`torque_actuator` 在 Lite 保持 `None`。 | `RobotState`，通常赋给 `control`。 |
| `async with runtime.session(control, …) as state` | 开启控制，把目标设为当前姿态，退出时释放会话。同一个例程只能同时运行一个控制会话。 | `prepare()` 返回的 `control`，可选回调和过渡选项见下文。 | 进入时得到同一个 `RobotState`。 |
| `await runtime.run(control, step, *, duration=None)` | 每周期读反馈，执行同步回调 `step(state)`，再发出指令。回调返回 `False` 会结束循环。 | 活跃会话的 `control` 和同步回调。`step=None` 持续发送已有指令。`duration` 为渐入后的仿真秒数，省略时等待停止。 | `None`，运行中的状态通过回调和 `control` 读取。 |
| `await runtime.control_mit(*, kp=None, kd=None, dq=0.0, tau=None, duration=1.0, mode=None, **joints)` | 临时开一个 MIT 控制会话，按关节名设置目标，运行指定时间。 | 目标写成 `right_elbow_joint=0.8` 等关键字，单位 rad。`kp/kd/dq/tau` 可为标量或按传入关节顺序排列。`duration` 为仿真秒。传 `tau` 时使用显式前馈，`mode` 留空或填 `"none"`。 | `None`，关节随仿真推进。 |
| `runtime.request_shutdown()` | 请求停止当前控制循环。退出会话后可以重新开始。 | 无。 | `None`。 |
| `runtime.stopped()` | 查询循环是否收到停止请求，或 `running()` 回调是否已要求结束。 | 无。 | 布尔值。 |

`prepare()` 的常用输入

| 参数 | 含义 |
| --- | --- |
| `position_control=True` | 使用模型内置的位置增益。传 `False` 可直接控制 MIT 的增益、速度和力矩。A02 等约束位置例程使用 `position_control=True, mode="none"`，也可用 [`Simulation.session()`](#仿真状态与受力)。 |
| `mode="qd"` | `"q"` 算重力，`"qd"` 加上与速度有关的动力学项，`"cadence"` 使用模型推理，`"none"` 给零补偿。使用自己写入的前馈力矩时，准备完成后设 `control.mode = None`（Python 空值）。 |
| `control_hz=100` | 控制频率，可设 10–1000 Hz。浏览器负载高时，同一段仿真可能需要更多实际时间。 |
| `compensation_source="command"` | 默认按目标状态算补偿。传 `"feedback"` 改用实测关节状态。 |
| `comp=False` | 关闭自动补偿，等同于 `mode="none"`。 |
| `backend="sim"` / `view=False` | Lite 使用当前仿真和 Notebook 内置视图。`view` 接受 `False`、`True` 或 `"web"`。 |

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

B02 中按关节名控制右肘一仿真秒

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
| `await runtime.ik(*, left=None, right=None, lift_height=None)` | 用 Locus 求双腕目标对应的关节角。只给位置时沿用该侧上次朝向，第一次用模型初始朝向。 | 至少一个世界系腕部目标 `(x, y, z)` 或 `(x, y, z, w, qx, qy, qz)`。位置单位为米，四元数实部在前。`lift_height` 为升降机型可选的求解高度（米）。 | `{关节名: 角度}`，角度单位 rad。只有求解结果，发送运动指令需另行调用。 |
| `runtime.comp(cadence=False)` | 创建独立补偿计算器，供读数、实验或编写控制器使用。 | 默认用解析模型。支持 Cadence 的完整动力学模型可传 `cadence=True`。 | 解析计算器 `comp` 或 Cadence 计算器 `cadence`。 |
| `comp.tau(qpos=None, qvel=None, mode="qd", out=None, *, command=None)` | 计算解析补偿力矩。 | `qpos/qvel` 为完整模型状态，省略时读当前状态。`mode` 可为 `"q"`、`"qd"` 或 `"none"`。`command` 可提供五行 MIT 指令，以其中的目标位置和速度计算。 | 默认返回完整模型的复用力矩数组（N·m）。传 `out` 时把受控关节力矩写入并返回该数组。 |
| `comp.reset()` | 清零解析计算器的内部力矩缓冲。 | 无。 | `None`。 |
| `await cadence.tau(qpos=None, qvel=None, mode="qd", out=None, *, command=None, gains=None)` | 用近几帧状态估计补偿力矩。 | 用神经模型时传 `mode="cadence"`。`qpos/qvel` 或 `command` 与解析计算器相同。`gains` 可传两行 `kp/kd`，用于零增益关节的摩擦修正。 | `"cadence"` 模式下返回受控关节力矩（N·m）。给 `out` 时填入并返回该数组。 |
| `cadence.set_period(dt)` | 告诉计算器两次调用相隔多久，用来安排模型推理频率。 | 调用周期 `dt`，单位秒。 | `None`。 |
| `cadence.reset()` | 清空补偿历史，让下一次计算从新状态开始。 | 无。 | `None`。 |

在控制周期中，可用 `comp.tau(state.feedback[0], mode="q", out=state.command[4])` 将实测姿态对应的重力补偿写入力矩行。`state.feedback[0]` 是完整模型向量。计算器的 `act_names` 是受控关节顺序。`act_qadr` 和 `act_dofs` 分别是它们在完整位置、速度向量中的索引。

### 相机与末端设备

#### JPEG 相机

从 `metalbrew_sdk.camera.camera` 导入 `Cameras` 和 `decode_jpeg`。主题为 `observation.images.global`、`observation.images.left_wrist`、`observation.images.right_wrist`。按例程实际装有的主题订阅。编码和解码需要 Pillow。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `Cameras(*names, address=None, timeout=3.0)` | 配置当前仿真的 JPEG 相机订阅。 | 可传一个或多个主题，省略时请求全部。`address` 在 Lite 留空。`timeout` 指进入会话时的首帧等待秒数，`0` 跳过等待。 | 相机对象，可通过 `cameras.names` 查询主题。 |
| `async with Cameras(…) as cameras` | 开始采集，退出时停止。 | 上一行配置的相机对象。 | 已开启的相机对象。 |
| `cameras.snapshot()` | 立即取各主题已经收到的最新帧。 | 无。 | `{主题: (JPEG 字节, 单调时钟秒数)}`。尚无帧的主题没有条目。 |
| `await cameras.next_frame(name, after_sequence=None, timeout=None)` | 等待指定主题的图像。 | 主题名。可传上一次的 `after_sequence` 等新帧，以及最长等待秒数 `timeout`。 | `(帧序号, JPEG 字节)`。等待超时或相机已关闭时返回 `None`。 |
| `cameras.close()` | 停止采集。用 `async with` 时会自动关闭。 | 无。 | `None`。 |
| `decode_jpeg(data)` | 解码一张 JPEG 图片。 | JPEG 字节。 | `H × W × 3` 的 BGR NumPy 数组，类型为 `uint8`。 |

在 A02 中读取一张右腕画面

```python
from metalbrew_sdk.camera.camera import Cameras, decode_jpeg

name = "observation.images.right_wrist"
async with Cameras(name) as cameras:
    frame = await cameras.next_frame(name, timeout=2)
    if frame is not None:
        sequence, jpeg = frame
        bgr = decode_jpeg(jpeg)
        print(sequence, bgr.shape)
```

#### 夹爪和 Wuji Hand 2

`Runtime` 可以将双侧末端接入控制循环。也可以单独创建一侧的 `DMGripper` 或 `WujiHand`。接口按当前场景装入的末端类型选择。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `runtime.end_effector(spec, robot)` | 在会话开始前绑定双侧末端，由控制循环管理其目标和反馈。 | `runtime.eef_specs["gripper"]` 或 `runtime.eef_specs["wuji_hand2"]`，以及 `runtime.robot()` 给出的同机型配置。 | `EndEffector` 对象。 |
| `eef.start()` | 读取当前位置，并以当前位置作为初始目标。 | 无。 | `None`，初始化 `command` 和 `applied`。 |
| `eef.poll()` | 刷新左右两侧的执行器反馈。 | 无。 | `None`，更新 `position` 和 `effort`。 |
| `eef.update()` | 发送关节目标并刷新反馈。 | 无参数，读取 `eef.command`。仿真中 `command_effort` 保持为零。 | `None`，更新 `applied` 和反馈。 |
| `eef.close()` | 结束末端控制，让目标回到当前位置。 | 无。 | `None`。 |
| `DMGripper(side, config)` | 创建一个单侧夹爪控制器。从 `metalbrew_sdk.eef.gripper` 导入。 | `side` 为 `"left"` 或 `"right"`，Lite 中传 `config=None`。 | `DMGripper` 实例。 |
| `gripper.control_pos(position, *, gain=1.0)` | 设置一侧夹爪的开合目标。 | SDK 驱动角约为 0–1.05 rad，0 为张开。`gain` 在 Lite 取 1.0。 | `None`，夹爪随物理步进移动。 |
| `gripper.close()` | 结束这一侧的控制，保持当前位置。 | 无。 | `None`。 |
| `WujiHand(side=None, serial_number=None, effort_limit=1.0, kp=1.8, kd=0.09, disabled_joint=None, control=True)` | 创建一只 Wuji Hand 2 的控制或读取对象。从 `metalbrew_sdk.eef.wuji_hand2` 导入。 | `side` 为左右手，默认右手。`control=False` 只读。序列号、增益、力限和禁用关节参数在 Lite 保持默认值。 | `WujiHand` 实例。 |
| `hand.control_pos(value)` | 更新一只手的关节角目标。 | 20 个弧度值。顺序为拇指、食指、中指、无名指、小指，每指四轴。 | `None`。 |
| `hand.feedback()` | 读取一只手的原始关节反馈。 | 无。 | `(位置列表, 执行器反馈列表, 状态字符串)`，Lite 的状态字符串为空。 |
| `hand.get_status()` | 把关节位置按手指分组，便于查看。 | 无。 | `5 × 4` 角度数组，单位 rad。 |
| `hand.get_feedback(position, effort)` | 把反馈写入已有数组，便于循环中复用数组。 | 两个可写的 20 元素 NumPy 数组，分别存位置和执行器反馈。 | `True`，数据写在两个输入数组中。 |
| `hand.close()` | 结束控制，有控制权限时先将目标设为当前位置。 | 无。 | `None`。 |

使用 `Runtime.session()` 和 `Runtime.run()` 时，`Runtime` 会调用 `eef.start()`、`eef.update()` 和 `eef.close()`。在 `step` 中给 `eef.command` 写角度，读 `position` 和 `effort` 获取反馈。数组按 `eef.spec.joint_names` 排列，左侧在前，右侧在后。

`runtime.eef_specs` 与 `metalbrew_sdk.eef.EEF_SPECS` 提供已定义的设备规格。`EEFSpec` 字段为 `type`、`joint_names`、`hand_tracking`、`placeholder` 和 `dof`。

#### 升降柱

从 `metalbrew_sdk.lift.lift` 导入 `LiftControl`。在装入升降模型的 Notebook 使用，例如 D04。先使能，再发高度目标。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `LiftControl(can_interface=None)` | 绑定当前模型的升降柱。 | Lite 中 `can_interface` 留空。 | `LiftControl` 实例。 |
| `lift.enable()` | 开启升降控制，以当前高度作为初始目标。 | 无。 | 成功返回 `True`。 |
| `lift.control_height(height_m)` | 更新升降目标，随后随物理步进移动。 | 有效使能状态和目标高度，单位米。当前模型行程为 0–0.30 m。 | `None`。 |
| `lift.read_height()` | 读取当前仿真高度。 | 无。 | 以米为单位的浮点数。关闭后返回 `None`。 |
| `lift.disable()` | 停止追踪目标并保持当前高度。 | 无。 | `True`。 |
| `lift.close(*, disable=True)` | 关闭控制器，默认先禁用升降。 | `disable` 为是否在关闭时同时禁用。 | `None`。 |

## `metalbrew_playground`

### 仿真状态与受力

`Simulation` 提供现场状态、外部扰动和接触信息。A02、A05 等约束位置场景可用它开启位置控制。B 组动力学场景用 `Runtime.session()` 开启控制，也可以同时用 `Simulation` 读取状态或施加扰动。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `Simulation(runtime=None)` | 从 `metalbrew_playground` 导入，连接当前仿真环境。 | 可传已有的 `Runtime` 以共享浏览器后端。 | `Simulation` 实例，`sim.model` 提供模型查询。 |
| `sim.snapshot()` | 随时读取一份当前状态。 | 无。 | `Snapshot(time, qpos, qvel, torque)`。含仿真秒、受控关节位置、速度和执行器力矩。约束位置场景的 `torque` 为 `None`。 |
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

`sim.model` 是 `RobotModel`。可用 `name` 查机型、用 `n` 查受控关节数、用 `home/lower/upper` 取参考状态和限位。名称与索引见 `joints`、`groups`、`sites` 和 `bodies`。模型查询通常用 `sim.snapshot().qpos` 作为输入。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `sim.model.site_pose(site, qpos)` | 查询指定关节状态下某个站点在世界中的位置和朝向。 | 站点名如 `"right_hand_site"`，以及受控关节位置向量。 | `Pose`，含世界系位置和旋转矩阵。 |
| `sim.model.site_jacobian(site, qpos)` | 计算关节运动如何影响站点的平移和旋转。 | 站点名、受控关节位置向量。 | `6 × N` 雅可比矩阵，前三行为平移，后三行为旋转，列与受控关节顺序一致。 |
| `sim.model.copy()` | 取得一份可编辑的质心参数，供质心辨识等实验使用。 | 无。 | `ParameterModel`，下文记作 `params`。其 `com` 每行是一个刚体的局部质心，可用 `sim.model.bodies` 查索引。 |
| `params.gravity(qpos)` | 用修改后的质心参数重新估算重力。 | 受控关节位置向量，质心从 `params.com` 取。 | 按受控轴排列的 N·m 数组。 |
| `Pose(position, rotation=None)` | 将空间位置与朝向放进一个对象。从 `metalbrew_playground` 导入。 | 世界系三维位置（米），以及可选的 `3 × 3` 旋转矩阵。省略时用单位矩阵。 | `Pose`，提供 `position` 和 `rotation` 两个数组。 |
| `pose.copy()` | 复制位姿，方便独立调整新目标。 | 无。 | 新的 `Pose`，包含独立的位置和旋转数组。 |
| `rotation_error(current, target)` | 计算从当前朝向转到目标朝向所需的旋转。从 `metalbrew_playground.geometry` 导入。 | 当前和目标的两个 `3 × 3` 旋转矩阵。 | 三维旋转向量，方向为旋转轴，长度为弧度。 |
| `rotation_vector(vector)` | 把轴角形式的旋转向量换成旋转矩阵。从 `metalbrew_playground.geometry` 导入。 | 三维旋转向量。 | `3 × 3` 旋转矩阵。 |

#### 运动与 3D 手柄

在 A02、A05、D05 这类约束位置场景，使用 `sim.move()` 发起一次平滑移动，或在位置会话里用 `sim.step()` 逐周期发指令。动力学实验通过 `Runtime` 发送关节或力矩指令。按腕部位姿求关节角可用 SDK 的 `runtime.ik()`。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `await sim.move(site, target, *, duration=1.5, tolerance=0.003, precision=False)` | 让站点沿平滑路径移动，自动开启会话或复用当前的 `sim.session()`。 | 站点名、世界系 `(x, y, z)` 或 `Pose`。三元组保留当前朝向。可选移动时长（仿真秒）、位置容差（米）和 DAQP 精细拟合开关。 | `None`。达到位置容差和 0.04 rad 的旋转容差后返回，未及时到达则报错。 |
| `await sim.step(q=None)` | 在 `sim.session()` 中更新关节目标、推进一个控制周期。 | 按受控关节顺序排列的角度向量（rad）。省略时沿用上一指令。 | `None`。随后可用 `sim.snapshot()` 读取实际状态。 |
| `sim.model.fit_pose(site, pose, q, *, precision=False)` | 用场景内的 DAQP 从给定初值拟合一个工具或腕部站点的世界位姿。 | 站点名、目标 `Pose`、初始关节角向量。可选精细拟合开关。 | 受控关节角数组（rad），可交给 `sim.step()`。 |
| `sim.target(site=None)` | 读取网页 3D 手柄的目标。 | 省略时用场景默认站点，也可传该站点名。 | 世界系 `Pose`。 |
| `solve_qp(model, H, f, lower, upper)` | 在给定上下界内求使 `0.5 xᵀHx + fᵀx` 最小的变量，可用于自定义限速求解器。从 `metalbrew_playground.kinematics` 导入。 | 模型、`N × N` 二次项矩阵、`N` 维一次项和逐项上下界。 | 长度为 `N` 的最优解数组。 |

在 D05 中让指针沿工具的局部 y 方向移动 2 cm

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

### RGB-D 相机

相机按模型名查找，例如 `right_wrist_camera`，可通过 `sim.camera_names` 查询。本接口同时提供彩色图、深度和相机外参。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `await sim.capture(name)` | 渲染一帧 RGB-D 图像。 | 当前模型中的相机名。 | `CameraFrame`。含 `rgb`（`H × W × 3`）、`depth`（`H × W` 米制光轴深度）、`time`（仿真秒）、`position/rotation`（相机外参）及 `focal`（像素焦距）。 |
| `sim.camera_optics(focal_length=…, focus_distance=…)` | 设置头部虚拟双目的投影焦距和对焦距离。 | 焦距单位为毫米，对焦距离单位为米。首次使用默认 2.02 mm 和 0.65 m，省略某项则保留当前值。 | `None`，后续公共相机 SDK 读取的图像应用新设置。 |
| `frame.deproject(pixels)` | 将像素及其深度反投影为世界坐标。 | `N × 2` 的 `[行, 列]` 像素索引。先筛掉 `depth == 0` 的无深度点。 | `N × 3` 的世界坐标，单位米。 |

在 A02 中读取画面中心的世界坐标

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

从 `metalbrew_playground.notebook` 导入 `display, widgets`。先创建控件，再传给 `display()` 显示。`widget.value` 和 `widget.disabled` 是控件的当前值与禁用状态，在 Python 赋值会更新界面。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `display(*values, display_id=None)` | 在单元格中显示内容。重复使用同一 `display_id` 可更新已有非控件输出，例如刷新相机画面。 | 一个或多个文本、Pillow 图片、Matplotlib 图、控件或其他支持的富输出。 | `None`，内容显示在当前单元格。 |
| `widgets.Text(value="", **kwargs)` | 创建文本输入框。 | 初始文本，可选 `description` 和 `disabled`。 | `Text` 控件。`value` 是字符串。 |
| `widgets.Dropdown(options=(), value=None, **kwargs)` | 创建下拉选择框。 | 字符串选项列表、可选初始值和标签。省略初始值时选首项。 | `Dropdown` 控件。`value` 是所选字符串。 |
| `widgets.FloatSlider(value=0.0, min=0.0, max=1.0, step=0.01, **kwargs)` | 创建小数滑块。 | 初始值、最小值、最大值、步长和可选标签。 | `FloatSlider` 控件，拖动后 `value` 为浮点数。 |
| `widgets.IntSlider(value=0, min=0, max=10, step=1)` | 创建整数滑块。这里示范 0 到 10、步长 1 的用法。 | 初始值、最小值、最大值、步长和可选标签。 | `IntSlider` 控件，拖动后 `value` 为整数。 |
| `widgets.Checkbox(value=False, **kwargs)` | 创建开关或勾选框。 | 初始布尔值和可选标签。 | `Checkbox` 控件。`value` 为布尔值。 |
| `widgets.Button(description="…")` | 创建可点击的按钮。 | 按钮文字，可选 `disabled`。 | `Button` 控件，用 `on_click()` 注册操作。 |
| `widgets.Label(value="…")` | 创建静态文本。 | 要显示的文字。 | `Label` 控件。 |
| `widgets.Output()` | 创建一个可追加或清空的文本区域。 | 无必填参数。 | `Output` 控件。 |
| `output.append_stdout(text)` | 将文本追加到已有内容末尾。 | 要追加的文本。 | `None`，更新输出区。 |
| `output.clear_output()` | 清空文本输出区。 | 无。 | `None`。 |
| `widgets.VBox(children)` | 从上到下排列多个控件。 | 子控件序列。 | `VBox` 容器，可传给 `display()`。 |
| `widgets.HBox(children)` | 从左到右排列多个控件。 | 子控件序列。 | `HBox` 容器，可传给 `display()`。 |
| `widget.observe(handler, names="value")` | 注册用户修改控件值时执行的回调。`handler` 可为同步或异步函数。 | 接收 `change` 字典的函数，`names` 用 `"value"`。字典的 `old/new/owner` 分别是旧值、新值和控件。 | `None`，用户修改时调用已注册的函数。 |
| `button.on_click(handler)` | 注册按钮点击时执行的回调。 | 接收按钮对象的同步或异步函数 `handler(button)`。 | `None`，用户点击时调用已注册的函数。 |
| `plt.show()` | 显示当前 Matplotlib 图表。Lite 的图表后端实现位于 `metalbrew_playground.notebook.plot.show(*, block=None)`。 | 常用调用无须参数。 | `None`，图表送到单元格输出。 |

Notebook 宿主还调用下列函数管理控件和图表。编写普通例程时使用上表的接口。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `notebook.begin(cell)` | 将输出绑定到指定单元格，移除该单元格先前创建的控件。 | 单元格 ID。 | `None`。 |
| `notebook.clear()` | 清空 Notebook 的全部已注册控件。 | 无。 | `None`。 |
| `await notebook.dispatch(event)` | 将前端的点击或值变化分发给 Python 回调。 | 含控件 ID 和事件类型的 JSON 字符串，值变化事件还含新值。 | `None`，等待异步回调后刷新控件。 |
| `notebook.install()` | 在解释器启动时配置 Matplotlib 的 Notebook 后端。 | 无。 | `None`。 |
| `widget.tree()` | 取得可发给网页渲染的控件状态。 | 无。 | 字典，容器还包含子控件列表。 |
| `widget.refresh()` | 将当前控件状态发给网页更新。 | 无。 | `None`。 |

### A05 雕刻

曲面采样和工具装配都来自 A05「曲面文字雕刻」。

| 调用 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `Stock()` | 取得当前雕刻工件的操作入口。从 `metalbrew_playground.scenes.A05_engraving.io` 导入。 | 无。 | `Stock` 对象。 |
| `stock.surface` | 查看选中的工件曲面。 | 读取时无输入。 | 当前曲面名称。 |
| `stock.surface = name` | 切换曲面并重置工件。 | `stock.surfaces` 中的一个曲面名。 | 无返回值，场景工件更新。 |
| `stock.surfaces` | 查看可供选择的曲面。 | 无。 | 曲面名称列表。 |
| `stock.mount` | 查询刀具在腕部的安装信息。 | 无。 | 含 `tip`（刀尖位置）和 `inverse`（装配逆变换矩阵）的字典。 |
| `stock.sample((x, y))` | 查询曲面上指定位置的几何信息。 | 世界坐标系中的二维位置，单位米。 | 包含 `height`（米）和 `normal`（三维法线）的字典。 |
| `stock.cutting(enabled)` | 开关仿真的材料去除。 | 布尔值，`True` 开启。 | `None`。 |
| `tool_pose(point, sample, mount)` | 根据曲面法线和工具装配求腕部位姿。从 `metalbrew_playground.scenes.A05_engraving.geometry` 导入。 | `point=(x, y, 沿法线偏移)`、`stock.sample()` 返回的采样、`stock.mount` 提供的装配参数。 | 腕部 `Pose`，可继续交给 IK。 |

## 将 Notebook 控制代码移到原生 SDK

`Runtime`、`RobotState` 及设备接口的组织与 OS SDK 对齐。关节名、控制周期里的同步 `step(state)`、位置和力矩指令可以沿用。原生 Python 的控制和 JPEG 相机会话使用 `with`，原生 `run()`、`ik()` 和 `next_frame()` 按同步方式调用。上位机的真机连接参数按 OS 的对应机型配置。场景设备能力同样需要和实际机器核对。

`metalbrew_playground` 的仿真快照、触地和接触力、虚拟 RGB-D、手柄、场景工件及网页控件依赖 Lite。迁移控制策略时，把这些辅助功能替换为目标环境提供的接口。纯几何函数和只使用 NumPy 的计算可独立复用。有关项目组织及两端边界，见[开发规范](notebook-sdk.md)。
