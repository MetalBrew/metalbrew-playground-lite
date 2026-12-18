# Notebook API 速查

[编写约定](notebook-sdk.md) · [SDK 源码](../../src/python/metalbrew_sdk/) · [基本例程](../../src/scenes/B01_feedback/zh/notebook.ipynb) · [自动化例程](sim2real-workcells.md)

## 选择机器人

每个机器人例程从独立的初始化代码格开始。按面板选一次机器人，需要时创建升降台、灵巧手等对象。下一格再读取、计算或移动。

```python
# 导入机器人
from metalbrew_sdk.robot import Robot

# 创建机器人，使用面板选中的仿真或真机
robot = Robot()

# 核对机器人型号
robot.model.NAME
```

`Robot()` 自动绑定面板选择的后端，无需再调 `init()`。切换环境后重跑初始化格。下文默认使用 Lite 的同步接口。动作和拍照完成后才执行下一行，直接在单元格末尾写调用即可看到返回值。

同步等待依赖 WebAssembly JSPI 和可挂起的 Python 执行上下文。浏览器或回调不支持时，等待类调用会在执行前报错，读取当前快照不受影响。可显式导入 `sim` 或 `real`，必须与面板选择一致。同一机器人只开一个控制会话。不要对同步方法写 `await`，否则动作会先执行，随后等待普通返回值时报错。

浏览器仍提供 `__SIM__` 和 `__REAL__`。下载文件通过 `METALBREW_BACKEND` 设置这两个标记。两端共用 `metalbrew_sdk.robot` 入口。REAL 需要 Notebook 协议 v2 的 Gateway，旧版握手会被拒绝。原生 OS 默认仿真，真机需显式选择 `real`；Lite 专有的教学和浏览器功能不能直接在 OS 运行。

| 能力 | SIM | REAL |
| --- | --- | --- |
| 关节反馈、位置控制、控制会话、灵巧手 | 按场景模型提供 | 取决于设备和网关授权。已接入的动作会驱动真机 |
| 升降台 | 带可动升降台的模型可读写 | 只读 |
| 相机取帧 | RGB，可选深度和标定信息 | RGB |
| 位姿计算对象 `Pose` | 可用 | 可用 |
| 腕部正逆解、回位、工具中心运动、夹爪快捷操作、AprilTag 基座定位 | 需要对应模型和传感器 | 尚未实现，调用会报错 |

## Lite 新增接口

以 OS Beta 的 `metalbrew_sdk.robot` 为基线。Lite 增加了按部位选择设备、位姿与正解、连续末端动作和相机定位。OS 已有的 `robot.pose()` 在 Lite 采用本地求解器，和正解一起列在下面。关节与会话沿用 OS 的对象结构。

### 手臂和关节

| 调用 | 作用 |
| --- | --- |
| `arm = robot.right`、`robot.left` | 选择整条手臂，提供 `elbow`、`tcp`、`move`、`gripper`、`hand` 和 `camera`。 |
| `elbow = arm.elbow` | 选择该侧肘关节。左右两侧分别对应 OS 的 `robot.left_elbow`、`robot.right_elbow`。用 `elbow.name` 取带 `_joint` 的完整名称。 |
| `elbow.angle`、`elbow.move(angle, duration=1.0)` | 读取当前角度，不等待下一帧；移动到绝对目标并返回实测角度（rad）。时长单位为秒。 |
| `elbow.target` | 读写当前控制会话里的目标角度（rad）。写入后用 `robot.loop(duration=1)` 运行一秒。 |
| `elbow.gravity` | 当前姿势下该关节抵消重力需要的力矩（N·m）。 |

### 灵巧手和升降台

| 调用 | 作用 |
| --- | --- |
| `hand = arm.hand`、`hand.angles` | 选灵巧手，读取五行四列的角度表（rad）。每行是一根手指，从拇指到小指。 |
| `hand.bend(finger, angle, *, duration=0.8)` | 将一根手指末端两个关节设到指定角度（rad），返回这根手指的四个实测角度。名称为 `"thumb"`、`"index"`、`"middle"`、`"ring"`、`"little"`。 |
| `hand.move(angles, *, duration=0.8)` | 设置整只手的五行四列角度（rad），返回实测角度表。 |
| `lift = robot.lift`、`lift.read_height()` | 选择升降台，读取行程（m）。无有效反馈时返回 `None`。 |
| `lift.move(height, *, duration=2)` | 在会话外调用，自动启停，运行指定秒数并返回此时的行程（m）。 |

### 位姿和腕部运动学

[位姿](../../src/python/metalbrew_sdk/geometry.py)从 `metalbrew_sdk.robot` 导入 `Pose`。SDK 的位置以机器人基座为原点，x 向前、y 向左、z 向上，单位 m。升降时基座一起移动。四元数按 w、x、y、z 排列。腕部逆解和工具移动都接受 xyz、xyz 加 wxyz 或 `Pose`。只给 xyz 会保留对应部位的当前朝向。

| 调用 | 作用 |
| --- | --- |
| `Pose(position, quaternion=(1, 0, 0, 0))`、`Pose.from_rotation(position, rotation)` | 从位置和四元数或 3 × 3 旋转矩阵构造位姿。属性为 `position`、`quaternion`、`rotation`。 |
| `pose.offset(*, x=0, y=0, z=0)` | 沿基座轴平移，返回新位姿。例如 `wrist.offset(z=0.02)` 将目标抬高 0.02 m。 |
| `robot.fk(side, joints=None)` | 用当前关节角计算左腕或右腕的 `Pose`。传 `"left"` 或 `"right"`，可用关节名字典覆盖部分角度。 |
| `robot.pose(*, left=None, right=None, lift_height=None)` | 求一侧或双侧腕部逆解，返回完整关节名到角度（rad）的字典，手臂保持原位。Lite 不接收 `solver`，可选的 `lift_height` 只校验行程。 |

需要底层旋转计算时，从 `metalbrew_sdk.geometry` 导入 `rotation_error(current, target)` 求两个旋转矩阵之间的旋转向量，或用 `rotation_vector(vector)` 把旋转向量转成矩阵。

### 回位、末端移动与夹爪

| 调用 | 作用 |
| --- | --- |
| `robot.home(*, duration=1.0)` | 本体回到场景初始关节角，保留道具位置和夹爪开度，返回关节角反馈。放在控制会话外调用。 |
| `arm.tcp` | 读取工具中心点（TCP）的基座系位姿。平行夹爪的 TCP 在两指之间。 |
| `arm.move(target, *, speed=0.18, acceleration=0.8, linear=True, tolerance=0.001, timeout=10)` | 自动求解并执行 TCP 移动，返回实测 `Pose`。速度用 m/s，加速度用 m/s²，位置容差用 m，超时用仿真秒。 |
| `arm.gripper`、`arm.gripper.open()`、`arm.gripper.close()` | 选择平行夹爪，张开或合拢，两个动作均返回开度估计值（m）。`width` 是开度，`effort` 是驱动关节力矩（N·m）。 |
| `with robot.motion() as state` | 多步移动和开合共用一次控制会话，搬运时保持夹紧指令。单步调用自动管理会话。 |

[末端移动](../../src/python/metalbrew_sdk/_arm.py)默认沿直线插点求解。`linear=False` 只求终点逆解，再做关节插值。两种方式均检查关节限位与采样点自碰撞，未实现外部障碍自动绕行。到达时还要求朝向误差小于 0.01 rad。

### 相机与 AprilTag

| 调用 | 作用 |
| --- | --- |
| `camera = robot.head`、`robot.left.camera`、`robot.right.camera` | 选择头部单目、左腕或右腕。头部在 SIM 用左目，在 REAL 取拼图左半幅。 |
| `frame = camera.capture(*, depth=True)` | 返回 `CameraFrame`。有 Pillow 时，在单元格末尾写 `robot.head.capture()` 或 `frame` 会直接显示彩色预览，原图尺寸不变。`frame.rgb` 为 H × W × 3，`frame.depth` 为光轴深度（m）。设置 `depth=False` 或使用 REAL 时深度为 `None`。 |
| `frame.center` | 原图中心的像素坐标 `(x, y)`。使用 `frame.rgb[y, x]` 读取颜色。 |
| `frame.position`、`frame.rotation`、`frame.focal`、`frame.time` | SIM 提供相机在基座系的位置、朝向、像素焦距和仿真秒数。REAL 这四项为 `None`。 |
| `frame.rays(uv)`、`frame.deproject(uv)` | 前者用标定数据求基座系射线方向（沿光轴深度为 1，未归一化），后者再用深度求三维点（m）。输入 `[u, v]` 或 N × 2，均返回 N × 3。单点用 `frame.deproject([u, v])[0]`，像素数组用 `[v, u]`。 |
| `camera.tags(*, size=0.024, family="36h11", samples=1, frame=None)` | 在 RGB-D 上定位 AprilTag，返回整数 ID 到基座系 `Pose` 的字典。`size` 是黑框外边长（m）。在例程环境声明 `opencv-python`。 |

已知 1 号标签可见时，`robot.head.tags()[1].position` 直接给出位置。未识别的 ID 不出现在结果中，同帧重复 ID 会报错。复用已有 RGB-D 帧时传 `frame=frame` 并保持 `samples=1`。多帧时按 ID 对各坐标取中位数，朝向取最接近中位位置的样本。见[相机实现](../../src/python/metalbrew_sdk/camera/__init__.py)和[定位算法](../../src/python/metalbrew_sdk/camera/_tags.py)。

## 关节与控制会话

[机器人入口](../../src/python/metalbrew_sdk/robot.py)导出 `Robot`、`real`、`sim` 和 `Pose`。以下用同步入口举例。

| 调用 | 作用 |
| --- | --- |
| `robot.init(model=None, ip=None)` | 可选初始化。可核对型号，连接地址由面板设置，`ip` 保持默认值。 |
| `robot.model`、`robot.available_joints()` | 查看型号、总线、增益、参考位置和已注册关节名。 |
| `robot.read(name=None)` | 如 `robot.read("right_elbow")` 返回角度、角速度、力矩。省略名字返回按完整关节名索引的字典。本体控制会话内只返回本周期已选关节的反馈，受控关节反馈缺失会中止控制。真机会话外只返回有反馈的关节。约束位置后端力矩为 `None`。 |
| `robot.write(*, kp=None, kd=None, dq=None, tau=None, duration=1.0, **joints)` | 如 `robot.write(right_elbow=0.8, left_elbow=0.9)` 同时设置两肘，按参数顺序返回实测角度。时长用秒。动力学支持增益、速度和前馈力矩，显式 `tau` 替代自动补偿。REAL 只发目标角，不接受 `kp`、`kd`、`dq`、`tau`，由机上计算增益、速度和补偿。 |
| `state = robot.prepare()` | 准备控制器。可设置 `start_zero=False`、`joints`、`gains`、`control_hz`（默认 100）、`compensation_source`。`gains`、`compensation_source` 仅用于动力学仿真。动力学仿真支持 `position_control=False` 和 `mode`（`q`、`qd`、`none`）。 |
| `robot.run(step=None, *, duration=None, **session)` | 自动开关会话，循环调用同步函数 `step(state)`，回调返回 `False` 结束。省略回调时保持目标。 |
| `with robot.session() as state`、`robot.loop(step=None, *, duration=None)` | 默认以当前反馈保持姿态。传入 `initialize=回调` 时由回调设置初始目标，需保留其他轴时先调用 `state.hold()`。`start_zero=True` 时在初始化后将目标角清零，每段循环开始时将目标角和目标角速度清零。该选项会改变实际运动目标。用 `robot.request_shutdown()` 请求停止，`robot.stopped()` 查询停止状态。 |
| `state.names`、`state.indices(names)`、`state.q` | 关节顺序、按完整名称查下标、当前角度向量。跨周期保存数组用 `.copy()`。REAL 子集控制时，未受控且无反馈的轴以 `NaN` 标记。 |
| `state.read(group=None)`、`state.hold()` | 会话内读取单关节三元组或关节组反馈。批量读取要求力矩反馈。`hold()` 把当前关节角写入位置目标。 |
| `state.check_target(name, angle)` | 按完整关节名校验弧度值。非有限值或超出关节范围时抛出 `ValueError`，不改变目标。 |
| `state.target`、`state.command` | 目标指向五行指令 kp、kd、q、dq、tau 的 q 行。REAL 只发送 q 行。周期、运行时间和序号用 `state.dt`、`state.active_elapsed`、`state.index`。 |
| `robot.comp()`、`state.comp.tau(mode="q")` | 获得补偿器或从控制器计算重力补偿。默认 `mode="qd"` 包含速度效应。用 `state.comp.act_dofs` 将完整自由度结果映射到关节顺序。 |

## 设备层

- `arm.gripper` 的开合动作和 `hand.move()`、`hand.bend()` 会自动配置对应末端。直接使用底层控制时，在控制会话前用 `robot.eef.init("gripper")` 或 `robot.eef.init("wuji_hand2")` 配置匹配的末端。会话中使用 `position`、`effort` 和 `command`。真机灵巧手可传 `hands=` 配置左右手。
- [灵巧手](../../src/python/metalbrew_sdk/eef/wuji_hand2.py)用 `available_hands()` 枚举，`WujiHand("right", control=False)` 只读。控制用 `robot.eef.hand("right")` 的 `get_status()` 和 `control_pos(target)`，角度按五行四列排列。底层夹爪见 [DMGripper](../../src/python/metalbrew_sdk/eef/gripper.py)。
- [升降台](../../src/python/metalbrew_sdk/lift/lift.py)用 `LiftControl("can2")` 创建对象，`read_height()` 返回行程（m）。可动仿真模型用 `enable()`、`control_height(height)` 和 `disable()`，调节期间需要推进仿真。
- [原始相机](../../src/python/metalbrew_sdk/camera/camera.py)可从 `metalbrew_sdk.camera.camera` 导入 `Cameras`，用 `with Cameras(name) as cameras` 和 `cameras.next_frame(name, after_sequence=None, timeout=None)` 读取序号及 JPEG。等待超时（秒）或已关闭时返回 `None`。REAL 可指定上次序号，SIM 每次请求渲染。原始头部流是双目拼图。`decode_jpeg(data)` 返回 BGR，高层 `capture()` 返回 RGB。
- REAL 诊断入口有 `client.available_devices()`、`motor.DM_CANFD.MotorControl` 和 `waist_encoder.waist_encoder.ExoSystem`。详见[设备说明](devices.md)。
