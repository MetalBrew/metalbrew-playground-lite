# Lite Python SDK

用 `read_file(path="/sdk/index.jsonl", query="Arm.move")` 查询签名、实现路径和行号。查看完整源码可用 `shell` 的 `rg -n` 或 `sed -n`。
[运行环境](runtime.md) 和 [Notebook 格式](formats/notebook.md) 分别说明执行边界和文件约定。参考 [反馈例程](../../scenes/B01_feedback/notebooks/zh/notebook.ipynb) 和 [自动化例程](../../scenes/C01_tag_pick/notebooks/zh/notebook.ipynb)。

## 跨项目复用

Lite 已内置 `metalbrew`。桌面 Python 3.12 至 3.14 可用 `pip install --index-url https://pypi.org/simple --no-cache-dir --force-reinstall metalbrew==0.0.1.dev0` 安装。两端共用位姿、旋转、夹爪开度换算和相机帧。桌面端使用 OpenCV 或 Pillow 处理图像时安装 `metalbrew[vision]`。

```python
import metalbrew as mb

pose = mb.Pose([0.3, 0, 0.2]).offset(z=0.05)
angle = mb.jaw_angle(0.04)
```

`Robot`、`real` 和 `sim` 依赖各自的运行环境，桌面 pip 包提供远程通信与相机订阅。

## 旧工作区脚本迁移

打开旧 ZIP 或工坊项目后，先检查 Notebook 的初始化格、后续代码格和工作区的 `.py` 文件，包括脚本导入的本地模块。Lite 不会自动改写项目源码。

| 旧写法 | 当前写法 |
| --- | --- |
| 从 `metalbrew_sdk.robot` 导入机器人或位姿 | 按需 `from metalbrew import robot, Robot, sim, real, Pose`。使用面板当前机器人只需导入 `robot`。 |
| 从 `metalbrew_playground` 导入 `scene` | SIM 中用 `from metalbrew import scene`。例程自带的 `metalbrew_playground.scenes.*` 模块保留原路径。 |
| 从 `metalbrew_sdk.camera.camera`、`metalbrew_sdk.client`、`metalbrew_sdk.lift.lift` 导入 | 按需 `from metalbrew import Cameras, available_devices, LiftControl` |
| `metalbrew_sdk.eef.wuji_hand2` | 用 `from metalbrew import available_hands` 枚举，改用 `robot.right.hand` 或 `robot.left.hand` 访问灵巧手。 |
| `metalbrew_sdk.eef.gripper`、`metalbrew_sdk.jaw` | 按需 `from metalbrew import DMGripper, jaw_angle, jaw_width` |
| `robot.right.elbow`、`robot.left.elbow` | `robot.right_elbow`、`robot.left_elbow`。手臂方法仍用 `robot.right.move(...)` 等。 |
| `robot.available_joints()`、`robot.joints.items()` | `robot.joints` 是注册关节名元组。按名用 `getattr(robot, name)` 获取句柄。遍历当前反馈用 `robot.read().items()`。 |
| `robot.model.BUSES` | Lite 不提供物理总线拓扑。型号用 `robot.name`，控制会话的关节顺序和索引用 `state.names`、`state.indices(names)`。 |
| `isinstance(robot, Robot)` | `Robot` 是工厂函数。删除多余的类型判断，确有需要时检查所用接口，如 `callable(getattr(robot, "read", None))`。 |
| `robot.eef.init("wuji_hand2", hands={"right": {}})` | 控制前用 `robot.eef.init("wuji_hand2", hands=["right"])`。只读取时直接用 `robot.right.hand.angles` 或 `robot.right.hand.feedback()`，去掉 `control=False`。 |
| `arm.follow(state, path, seconds, ramp=...)` | 传入 `arm.follow(state, path, timing)`。`timing.duration` 为秒，`timing.at(t)` 返回经过 t 秒时的路点索引，可带小数。见 [C03 的 PassageTiming](../../scenes/C03_slot_pick/notebooks/zh/notebook.ipynb)。 |

例如，遍历有反馈的关节时可以直接读取一次快照。

```python
from metalbrew import robot

for name, (angle, velocity, torque) in robot.read().items():
    print(name, angle)
```

修改后重启内核，从初始化格按顺序运行，检查关节读数和相机输出，再导出更新后的项目。排查不同版本的差异时，可比较会话 ZIP 中 `session.json` 的 `build.commit` 和 `build.sdk`，同一 SDK 版本可能对应不同的 wheel 构建。

## 选择机器人

先核对 [例程配置及 REAL 支持范围](devices.md)。例程、聊天和工作区使用同一个活动后端。切换执行器后重新创建与旧模型绑定的 SDK 对象。

脚本和 Notebook 共用同一入口。按面板选择后端和机器人，需要时创建升降台、灵巧手等对象。

```python
from metalbrew import robot

print(await robot.right_elbow.q)
```

从 `metalbrew` 单独导入 `Robot` 时，`Robot()` 自动绑定面板选择的后端，无需再调 `init()`。切换环境后重新创建句柄。默认使用 KeyIK，可用 `Robot(ik="policyik")` 选择 PolicyIK。遥操和 RUA 分别选择求解器。RUA 的 IK 也可以关闭，下一轮会话生效。PolicyIK 用腰臂联合求解接近目标，再由策略精调双腕位姿。`await robot.right_elbow.q` 读取当前角度，单位为弧度。同步脚本使用 `robot.right_elbow.angle`。
动作和拍照完成后才执行下一行。用 print 或显示函数输出要核对的反馈。

同步等待依赖 WebAssembly JSPI 和可挂起的 Python 执行上下文。浏览器或回调不支持时，等待类调用会在执行前报错，读取当前快照不受影响。
可显式导入 `sim` 或 `real`，必须与面板选择一致。同一机器人只开一个控制会话。不要对同步方法写 `await`，否则动作会先执行，随后等待普通返回值时报错。

浏览器仍提供 `__SIM__` 和 `__REAL__`。下载文件通过 `METALBREW_BACKEND` 设置这两个标记。两端共用 `metalbrew` 入口。
REAL 需要 Notebook 协议 v1 的 Gateway。原生 OS 默认仿真，真机需显式选择 `real`；Lite 专有的教学和浏览器功能不能直接在 OS 运行。

| 能力 | SIM | REAL |
| --- | --- | --- |
| 关节反馈、位置控制、控制会话、灵巧手 | 按场景模型提供 | 取决于设备和网关授权。已接入的动作会驱动真机 |
| 升降台 | 带可动升降台的模型可读写 | 升降柱在线且授权后可读写 |
| 相机取帧 | RGB，可选深度和标定信息 | 网关提供完整 JPEG，无深度 |
| 位姿计算对象 `Pose` | 可用 | 可用 |
| 腕部正逆解、工具中心运动、夹爪快捷操作 | 需要对应模型和末端 | 根据操作使用对应的模型、工具和运动链反馈。动作需要网关控制权 |
| AprilTag 基座定位 | 标定 RGB-D | 使用标签边长、RGB 角点和当前关节估计位姿，不要求静止 |
| Robot.home() | 回到场景初始关节角 | 仅 RUA.home() 可回到首个状态快照 |

## 在同一场景中控制多台机器人

点击 SIM 顶栏的机器人头像，展开「机器人」列表和模拟交互屏。可在列表中添加、选择、编辑或移除机器人。位置、朝向和颜色在工作区 `playground.json` 的 `robots` 数组中设置。
场景道具和约束由 MJCF 定义。编辑完成后重载场景，再按 ID 绑定机器人。详见[工作区配置](formats/playground.md)。

B11 的 Cyan 和 Amber 已在工作区中定义。用 `Robot(instance=...)` 精确选择，切换顶栏选中项不会改变已绑定的目标。读取状态不会申请控制权。
以下代码在 SIM 中同步设置目标，在 REAL 中依次移动两台设备的右肘。

```python
from metalbrew import Robot

ids = ("Cyan", "Amber") if __SIM__ else ("R1", "R2")
cyan = Robot(instance=ids[0])
amber = Robot(instance=ids[1])
print(cyan.instance, amber.instance)

if __SIM__:
    from metalbrew import scene

    def step(left, right):
        for state, angle in ((left, 0.15), (right, 0.25)):
            state.target[state.joint_index["right_elbow_joint"]] = angle

    scene.run([cyan, amber], step, duration=1.0)
else:
    cyan.right_elbow.move(0.15)
    amber.right_elbow.move(0.25)
```

- **分配实例**　`sim(model=None)` 优先使用选中的匹配实例，再分配未使用的实例，不足时自动添加并更新工作区。支持 `semi_lv1` 和 `semi_lv1_lift`。
  明确指定 `Robot(backend="sim")` 也执行分配。只需当前选中项时用 `Robot()`。
- **同步运动**　`scene.run(robots, step, *, duration=None)` 由 [Playground 仿真扩展](../../sdk/metalbrew_sdk/web/scene.py) 提供，仅适用于 Lite SIM。
  参与者使用相同控制频率，回调按传入顺序接收各台机器人的状态。每周期读取全部反馈，写入全部目标，再推进一次共享时钟。与 `Robot.run()` 一样，时长单位为秒，回调返回 `False` 可提前结束。
  每台机器人只允许一个写会话。
- **坐标转换**　腕部与工具位姿相对各自基座。
  SIM 中，`scene.world_pose(cyan, pose)` 转到世界坐标系，`scene.local_pose(amber, pose)` 转到 Amber 基座系。
  工作区位姿不能用作真机外参。
- REAL 按连接顺序分配独立代号。连接两台后核对当前列表，重连后代号会改变。用 `Robot(instance="R1")` 指定真机，或用 `real(ip)` 按地址选择。
  省略地址时取任务开始时选中的设备。断线后原句柄失效。不同真机的控制周期独立。
- 普通聊天或 Notebook 可以分别创建 `cyan = RUA(instance="Cyan")` 和 `amber = RUA(instance="Amber")`，也可以按当前连接 ID 指定真机。每个对象的动作同步执行，切换顶栏选中项不会改变绑定。设备被替换或重连后，按当前 ID 重新创建对象。需要同一仿真周期控制多机时，用上面的 `Robot` 和 `scene.run`。
  相机返回的 `frame.instance` 可用于检查来源。
- **控制会话**　`session()` 管理当前控制循环。每次执行结束后自动释放控制权，关节设置保留到退出应用。回到 IDLE 需单独退出 Playground。
  SIM 和 REAL 支持 `position_filter`，`loop` 或 `run` 可用 `torque_compensation` 提供补偿上下文。

## Lite 新增接口

以 OS Beta 的 `metalbrew` 为基线。Lite 增加了按部位选择设备、位姿与正解、连续末端动作和相机定位。
OS 已有的 `robot.pose()` 在 Lite 采用本地求解器，和正解一起列在下面。关节与会话沿用 OS 的对象结构。

### 手臂和关节

| 调用 | 作用 |
| --- | --- |
| `arm = robot.right`、`robot.left` | 选择整条手臂，提供 `tool`、`tcp`、`move`、`gripper`、`hand` 和 `camera`。 |
| `elbow = robot.right_elbow` | 选择该侧肘关节。左右两侧分别对应 OS 的 `robot.left_elbow`、`robot.right_elbow`。用 `elbow.name` 取带 `_joint` 的完整名称。 |
| `elbow.angle`、`elbow.move(angle, duration=1.0)` | 读取当前角度，不等待下一帧；移动到绝对目标并返回实测角度（rad）。时长单位为秒。 |
| `elbow.target` | 读写当前控制会话里的目标角度（rad）。写入后用 `robot.loop(duration=1)` 运行一秒。 |
| `elbow.gravity` | 当前姿势下该关节抵消重力需要的力矩（N·m）。 |

### 灵巧手和升降台

| 调用 | 作用 |
| --- | --- |
| `hand = arm.hand`、`hand.angles` | 选灵巧手，读取五行四列的角度表（rad）。每行是一根手指，从拇指到小指。无有效角度时返回 `None`。 |
| `hand.bend(finger, angle, *, duration=0.8)` | 将一根手指末端两个关节设到指定角度（rad），返回这根手指的四个实测角度。名称为 `"thumb"`、`"index"`、`"middle"`、`"ring"`、`"little"`。 |
| `hand.feedback()` | 返回 `angles`、`effort`（5×4）、`limits`（5×4×2）、基座系指尖位置 `tips`（5×3，米）和 `error`。手部反馈不可用时保留关节范围，返回错误说明，其余测量为 `None`。仅缺力矩时 `effort` 为 `None`，缺腰部或本侧手臂反馈时 `tips` 为 `None`。 |
| `hand.move(angles, *, duration=0.8)` | 整手 5×4（rad）或按指指定，如 `{"index": 0.6, "thumb": [None, -0.4, 0.3, 0.2]}`。标量弯末两节，`None` 和未指定的手指保留起始目标。 |
| `robot.hands(left=L, right=R, duration=0.8)` | 两手同步插值，返回实测角度。也可传 `frames=[{"right": {"index": 0.6}, "duration": 0.3}, {"left": {"thumb": 0.2}, "right": {"index": 0}}]`，每帧可指定时长，一次会话执行。 |
| `lift = robot.lift`、`lift.height` | 读取升降台行程（m）。无反馈、位置无效或有故障时返回 `None`。SIM 和 REAL 的 `lift.status` 都提供 `height`、`position_valid`、`motor_enabled`、`faults`，无样本时为 `None`。 |
| `lift.move(height)` | SIM 和 REAL 均在会话外调用，只传绝对高度（m）。按实测高度判断到位，误差在 3 mm 内时返回实测值。 |

### 位姿和腕部运动学

[位姿](../../sdk/metalbrew_sdk/geometry.py)从 `metalbrew` 导入 `Pose`。
SDK 的位置以机器人基座为原点，x 向前、y 向左、z 向上，单位 m。升降时基座一起移动。四元数按 w、x、y、z 排列。腕部逆解和工具移动都接受 xyz、xyz 加 wxyz 或 `Pose`。
只给 xyz 会保留对应部位的当前朝向。

| 调用 | 作用 |
| --- | --- |
| `Pose(position, quaternion=(1, 0, 0, 0))`、`Pose.from_rotation(position, rotation)` | 从位置和四元数或 3 × 3 旋转矩阵构造位姿。属性为 `position`、`quaternion`、`rotation`。 |
| `pose.offset(*, x=0, y=0, z=0)` | 沿基座轴平移，返回新位姿。例如 `wrist.offset(z=0.02)` 将目标抬高 0.02 m。 |
| `robot.fk(side, joints=None)` | 用当前关节角计算左腕或右腕的 `Pose`。传 `"left"` 或 `"right"`，可用关节名字典覆盖部分角度。 |
| `robot.pose(*, left=None, right=None, lift_height=None)` | 求一侧或双侧腕部逆解，不执行运动。传入 Pose、xyz 或 xyz+wxyz，两种求解器都需要腰和双臂的完整位置反馈，返回腰部三轴和双臂共 17 轴关节角字典（rad）。升降型号可指定求解高度。 |

需要底层旋转计算时，从 `metalbrew` 导入 `rotation_error(current, target)` 求两个旋转矩阵之间的旋转向量，或用 `rotation_vector(vector)` 把旋转向量转成矩阵。

### 回位、末端移动与夹爪

| 调用 | 作用 |
| --- | --- |
| `robot.home(*, duration=1.0)` | 本体回到场景初始关节角，保留道具位置和夹爪开度，返回关节角反馈。放在控制会话外调用。 |
| `arm.tcp` | 读取工具中心点（TCP）的基座系位姿。平行夹爪的 TCP 在两指垫之间。WUJI Hand2 使用掌部刚体坐标原点，指尖位置还取决于手指关节角。 |
| `arm.move(target, *, speed=0.15, acceleration=0.8, linear=True)` | 按速度（m/s）和加速度（m/s²）规划并执行 TCP 运动。指令结束即返回实测 `Pose`，反馈不全时为 `None`。 |
| `arm.pick_place(pick, place, *, clearance=0.055)` | 按当前夹爪朝向连续抓放，坐标为基座系 xyz（米）。固定放点时横移高度取较高目标加 clearance。`place` 也可传无参函数，抬起后调用并用返回的 xyz 放置；定位失败会中止，不沿用上次放点。返回抓取开度 `width_m`、释放时 TCP 位置 `at` 和偏差 `error_m`。`stages` 记录闭合、抬升、到达放置点和释放后的开度与驱动力矩。 |
| `arm.gripper`、`arm.gripper.open()`、`arm.gripper.close()` | 选择平行夹爪，张开或合拢，两个动作均返回开度估计值（m）。`width` 是开度，`effort` 是驱动关节力矩（N·m）。 |
| `with robot.motion() as state` | 多步移动和开合共用一次控制会话，搬运时保持夹紧指令。单步调用自动管理会话。 |

[末端移动](../../sdk/metalbrew_sdk/web/arm.py)默认沿直线插点求解。分段计入工具偏心旋转的路程。每段按自身最大关节转角和末端速度确定限速，前后两遍计算各路点可达速度，按末端加速度提前减速和恢复巡航。各段采用梯形或三角形速度曲线，经过中间点无需停车。`linear=False` 只求终点逆解，再做关节插值。
普通 Notebook 的 SIM 检查关节限位和路径自碰撞，REAL 直接传递目标，机端负责执行限制。RUA 的两种后端都在下发动作前检查自碰撞。IK 仍使用模型的关节范围，路径规划不自动绕开外部障碍。动作结束不等待误差收敛，不自动补发修正动作。

### 相机与 AprilTag

Notebook 在缩放的相机预览下方标出当前帧和预览的宽高。全局 Agent 的图片说明还会标出发送时的二次缩放。用实际收到的图像宽高 `w, h` 和 `H, W = frame.rgb.shape[:2]`，将像素中心换回当前帧坐标后再查深度或反投影。

```python
H, W = frame.rgb.shape[:2]
u = (x + 0.5) * W / w - 0.5
v = (y + 0.5) * H / h - 0.5
```

这一步得到裁切或旋转后当前帧的坐标。若需要裁切前的坐标，再加上裁切起点的偏移。不要按网页中图片的排版宽度换算。

| 调用 | 作用 |
| --- | --- |
| `camera = robot.head`、`robot.left.camera`、`robot.right.camera` | 选择头部、左腕或右腕。REAL 三路按各自内参默认校正，`raw=True` 保留原帧。SIM 头部为鱼眼。 |
| `frame = camera.capture(*, depth=True, crop=None, raw=False)` | 返回 `CameraFrame`。有 Pillow 时，在单元格末尾写 `robot.head.capture()` 或 `frame` 会直接显示彩色预览，原图尺寸不变。`frame.rgb` 为 H × W × 3，`frame.depth` 为光轴深度（m）。设置 `depth=False` 或设备未提供深度时为 `None`。 |
| `frame.center` | 当前帧中心的像素坐标 `(x, y)`。使用 `frame.rgb[y, x]` 读取颜色。 |
| `crop=(x,y,宽,高)` | 在原图像素上裁剪。SIM 固定 1920 × 1080，REAL 取设备实际输出，曝光使用默认或自动设置。 |
| `frame.crop(roi)`、`frame.frame_id`、`frame.K`、`frame.project(xyz)` | 裁剪保留帧 ID，主点随裁剪平移。标定帧可读内参并把基座系坐标投影为 N × 2 像素。反投影无效深度得到 NaN，越界时抛出异常。 |
| `frame.position`、`frame.rotation`、`frame.focal`、`frame.time` | 相机在基座系的位置、朝向、像素焦距和采集时间（秒）。REAL 未提供曝光时间时，普通 SDK 的 time 为 None，专用 RUA 会话使用本地收帧时刻。外参的适用范围见[相机标定](cameras.md#real-相机标定)。 |
| `frame.rays(uv)`、`frame.deproject(uv)` | 前者用标定数据求基座系射线方向（沿光轴深度为 1，未归一化），后者再用深度求三维点（m）。输入 `[u, v]` 或 N × 2，均返回 N × 3。单点用 `frame.deproject([u, v])[0]`，像素数组用 `[v, u]`。 |
| `camera.tags(*, size=0.024, family="36h11", samples=1, frame=None)` | 用标定 RGB-D 的深度平面或标定 RGB 的正方形 PnP 定位 AprilTag，返回整数 ID 到基座系 `Pose` 的字典。`size` 是黑框外边长（m）。OpenCV 按需加载。 |

已知 1 号标签可见时，`robot.head.tags()[1].position` 直接给出位置。未识别的 ID 不出现在结果中，同帧重复 ID 会报错。
复用已有 RGB-D 帧时传 `frame=frame` 并保持 `samples=1`。多帧时按 ID 对各坐标取中位数，朝向取最接近中位位置的样本。
见[相机实现](../../sdk/metalbrew_sdk/web/camera.py)和[定位算法](../../sdk/metalbrew_sdk/camera/tags.py)。

### RUA 机器人直推

升降版在 `s = robot.state()` 中提供 `s.lift["height"]` 和 `s.lift["range"]`（米）。`robot.lift(0.16)` 设置绝对行程，返回动作结束时的实测高度。

全局 Agent 可选择 `$rua` 或读取 [RUA 技能](../skills/rua/SKILL.md)。`inspect_environment()` 的 `robots` 列出设备 ID 与左右末端，`rua` 列出可选 IK、本体相机、深度支持与例程模型 ID。用 `run` 调用下列 Python 接口，变量在本轮内保留。Notebook 使用相同入口。

```python
from metalbrew import RUA

robot = RUA(instance="Cyan")
s = robot.observe()
f = robot.look("head", grid=True)
p = robot.goto(by=[0, 0, .01], side="left", dry_run=True)
if p.ok:
    overlay = robot.preview_pose(p.joints, side="left", cam=f)
else:
    print(p.why)
```

- `RUA()` 绑定创建时的选中设备。默认 KeyIK，可传 `ik="policyik"`。每次调用沿用全局会话的权限和设备占用。同步动作、手部几何和视觉定位见 [RUA SDK](../../sdk/metalbrew_sdk/rua/__init__.py)。`Robot.pose` 求腕部逆解，`RUA.pose` 精修物体的 CAD 位姿。
- 全局 Agent 与 Notebook 的 [robot.observe()](../../python/metalbrew_harness/workspace.py) 打印设备、时间、相机、双臂 TCP 和可用的末端反馈，返回含灵巧手数据的完整状态。默认不拍照，传 `cam="left"` 或 `cam="all"` 同时显示视图。静默读取用 `robot.state(hands=True)`、`robot.camera("left")`。需要图像数组时用 `f = robot.look("left")` 或 `f = robot.camera("left")` 后读 `f.rgb`。
- 全局和专用会话共用 [look 与 preview_pose](../../python/metalbrew_harness/views.py)。模型侧单图默认长边 768，三张 1080p 拼图默认 1440 × 270，`resized=False` 发送原尺寸。全局聊天可用 [source_pixel 工具](cameras.md) 换算坐标。
- `p=robot.preview_pose(joints, side="right", cam="head")` 只读预览。传部分关节角字典或预演的 .joints，可加 hand=手形。青色为实测 FK，橙色为候选，标出肩肘腕、可用的 TCP、按实测开度估计的夹爪两侧位置，或指尖和 5 cm 掌心法向。p.xyz 为基座米，p.pixels 为正深度点在固定帧的像素，可在画面外。cam 可传带内外参的 CameraFrame。预览不模拟相机跟随、遮挡或物体碰撞。参考[相机标定](cameras.md#real-相机标定)。
- `/RUA` 打开单台机器人的专用会话，预置 `robot`，按能力提供自动观察、异步动作、监测与回看。全局会话使用同步接口，操作不会启动专用会话。
- `views = robot.look("all", tile=True)` 按原尺寸从左至右顶端对齐拼接，较矮的视图底部留黑。
  SIM 默认把各视角的 RGB、腕部深度和相机位姿放在同一批次，使用相同的仿真时间。
  用 `views["head"]`、`views["left"]` 和 `views["right"]` 原帧测量，不用拼图坐标。
- 全局会话选「附加文件」或输入 `/file`，任意文件都先存到工作区 `tmp/attachments/`，只发送路径。
- 「附加媒体」或 `/media` 将图片、视频随消息发送，原件和相机截图保存在本次会话的 `/media/`。粘贴或拖入图片、视频优先按媒体处理，其他文件按文件处理。
- 压缩后可用 `read_file` 查看 `/media/index.jsonl`，按原路径读取图片，或启用 video 工具组后用 `inspect_video` 按时间抽帧。要把原件保存到工作区，调用 `write_file`，将 `from` 设为索引中的路径，`path` 设为项目目标路径。
- RUA 通过「+」或 `/media` 直接接收图片和视频，不写入工作区。
- 点聊天框的「相机」。全局会话可选场景中的所有镜头、仿真画面和对话图片，RUA 仅能选本机镜头和已授权的环境相机。
- 点选或拖框后可写备注，点原标记可修改。跨镜头连续编号，每个标记独立附加，可按编号描述「把 1 放到 2 上面」。没有标记时附加当前整图。
- 点击「框选」或「标注点」可预览和编辑。点击空白处收起备注，再点添加新点，也可直接拖框。选中相机预览后点击聊天框中的虚线标签，截取当时的画面。全局会话同时收到相机信息，RUA 只收到一帧图片。
- 视频默认尝试模型原生理解，不支持时按时间抽帧。也可点视频附件进入时间轴，用「保留此帧」继续选取，最后点「附加」以选中帧替换视频。机器人执行前应核对当前画面。
- 在仿真中点选物体，用浮动工具栏或聊天框里的虚线标签向全局 Agent 附加物体链接。拖拽可施加外力。用手柄移动自由物体仅改变当前仿真，物理信息中的修改会写回场景文件，场景重力对整个场景生效。
- RUA 聊天的 `observe()` 更新 `s`、`views`、`f` 和灵巧手反馈 `hands`。
  `start` 和 `before` 分别保存本轮首次和上一次观测的 `s`、`views`、`hands`。`history` 按时间顺序保留最近 10 次。可用 `start.s.arms["left"]`、`before.views`、`history[-2].hands`，也保留 `start["s"]` 和 `start.arms`。结构化 Result 支持 `.keys()` 和 `.get()`。单元异常会标明代码位置和动作状态，已经执行的动作不会回滚。
  专用会话的 `s.time` 是从本轮开始计的秒数，SIM 跟随仿真，REAL 使用本地单调时钟。`s.targets` 为最近一次关节或 TCP 运动的指令角，`s.error_rad` 为指令角减实测角，仅含有反馈的目标关节。指令不是执行回执。
- RUA 顶栏的[「能力」](formats/playground.md#rua-能力)管理相机和深度、滚动录制、IK、CAD 模型、夹持检测、自动观测与多机协作。以下接口按当前能力提供。至少启用一路可用相机。关闭自动观测后先显式调用 `observe()` 再使用 `s`、`views` 等变量。
- RUA 会话的 `observe()` 和 `robot.look("all")` 只自动读取每个本体通道一次，另加已开放的环境相机。其他镜头按需用 `robot.onboard(镜头名)` 读取。环境镜头用 `external/<ID>`，例如 `views["external/Top"]`。这两类画面在 tile 模式下合并为另一张拼图，只有 RGB 和可用的内参信息，不提供外参和深度。`robot.onboard("left")` 和 `robot.onboard("left_wrist_camera")` 指向同一镜头，返回 `CameraFrame`，用 `.rgb` 读取数组。右腕和头部同样接受 `right`、`head` 和完整名称。用 `robot.external_cameras()` 查看已开放的环境镜头 ID、备注和可用的垂直视场角。用 `e = robot.external("Top")` 单独取一帧，`robot.look(e, resized=640)` 显示，无需标定。反复观察局部时可用 `robot.external("Top", crop=(x,y,w,h))`，按原图像素裁剪后传输。
- RUA 会话在聊天中逐行展示实际运行的外层 SDK 调用。点开可查看参数、反馈和这段 Python 代码。预演不会驱动机器人，指令完成也不代表任务成功。
- 任务摘要按模型最终回复区分已完成、已停止和待解决。未声明结果时显示已结束，用户停止显示已停止，运行异常显示已中断。调试导出保留每轮的 `outcome`。
- `robot.state().cameras` 按 head、left、right 给出 depth、calibrated 和声明的 resolution。实际尺寸以帧的 `rgb.shape` 为准。
  真机 `s.arms[side]["tool"]` 表示安装工具，电动工具的 `online` 表示网关已注册相应通道。动力学与自碰撞按安装侧装配夹爪、灵巧手、球拍或空腕。旧网关只能按在线通道推断安装配置。
  REAL 下默认观测使用[本体相机内参](cameras.md#real-相机标定)。`robot.image()` 和 `robot.camera("head", raw=True)` 直接读取最新 RGB。
  `g = views["head"].calibrated()` 可直接校正已有完整原帧，再在 `g` 中选点和裁剪。已校正帧直接返回自身。SIM 的 `observe()` 默认取 1920 × 1080 头部广角原帧、左右腕和已开放的环境相机图像。读取状态和观测不接管仿真控制，不执行回位。
  默认标定帧用当前关节估计外参，`sync="current-state-estimate"`，不保证与曝光同步。缺少外参仍能读 RGB。
- RUA 会话的 `observe`、`robot.look`、`display`、`robot.recall` 只在发送给模型时缩图。单图默认长边上限 768，三路 1080p 拼图默认发送 1440 × 270。传 `resized=False` 查看原尺寸，或填正整数设置发送长边上限，小图不放大。
  `robot.source_pixel("I1.2",(u,v))` 根据最近一次显示的尺寸和像素中心返回 `{"camera":相机名,"xy":[x,y]}`，自动扣除拼图偏移并加回显示时的裁剪偏移。坐标基于传给 look 的帧。校正、旋转或预先裁剪后，用对应帧计算。网格刻度直接对应显示选区的原像素。
- `robot.to_world(f, xy)` 用深度反投影，`z=高度` 与已知水平平面求交，`pair=(g,uv)` 用两帧对应像素三角化。
  `robot.to_pixel(xyz,f)` 做相反的投影。光滑物体、重复纹理和近似平行的射线容易产生误差。
- `f, mask = robot.segment(f, at=(x,y))` 在浏览器按需加载量化 SlimSAM，返回原图大小的布尔掩码。
  支持多个正点、`exclude=[(x,y)]` 负点和 `box=(x,y,w,h)`。点和框均使用当前帧像素。相同图片更换提示时复用编码。
  RGB-D 下可用 `robot.measure(robot.find(f, mask=mask))` 估算可见表面。
  纯 RGB 下 `robot.find(f,at=xy)` 或 `box=` 使用分割。无标定时用 `robot.tag_pixels(f)` 获取可选的 AprilTag 角点。
  按深度连通区域选取用 `find(f, at=xy)`，水平面加 `horizontal=True`。
- `robot.match(f,g,mask=None,other_mask=None,max_error=np.inf)` 在缺少内外参或同一机位时用 SIFT 近邻距离比筛选，只返回 pixels、distance。见[无标签与多路 RGB](cameras.md#无标签与多路-rgb)。
  指定掩码时只在目标附近提取特征，坐标仍为原帧像素。有标定和基线时用双向 SIFT 匹配，按重投影误差排序。可指定像素误差上限。
  结果含 pixels、position、distance、error_px、error_m、condition。
  `robot.triangulate((f,uv),(g,vw),...)` 解多条射线的最近点。平行或落在相机后方的交点不可用。
- `robot.locate(points,(f,uvs),(g,other_uvs),initial=None)` 用各视角的 PnP 解在全部帧上择优，传入 initial 时从该 Pose 开始。联合优化时降低大误差点的权重，返回的像素误差保留原值。
  至少四个非共线点，顺序一致，允许单帧或多帧。返回 pose、frames 和每帧各点的 error_px。多视角观测期间物体与基座的相对位姿须保持不变。
- `robot.models()` 列出[授权模型](scene.md#为-rua-授权物体几何)，`robot.model(id)` 按需读取拟合句柄，包含局部包围盒 bounds 和尺寸 size（米）。
  同一型号可以有多个实例。RUA 会话不挂载工作区。Notebook 与普通聊天还能通过 `robot.model("scene/models/part.step",scale=1.0)` 读取局部网格。
  支持 STEP、IGES、BREP、OBJ、STL、内嵌静态 GLB。也可直接提供包含米制 vertices、零起始 triangles 的字典，均为 N×3，各最多 50 万行。
- `r = robot.estimate(id, robot.segment(f, at=xy))` 从实例掩码估计模型原点的基座系位姿（米、wxyz）。有现成掩码时直接传 `(f, mask)`，无需分割模型。传入 `initial=r["pose"]` 仅作局部搜索，适合相邻帧小幅运动。
  `robot.estimate(id, (f, mask), (g, other_mask))` 联合使用 1–8 个已标定视角。各帧须在同一基座坐标系中指向同一个静止实例，掩码与各自画面同尺寸。可混用 RGB 和 RGB-D。深度按光轴 Z 计，单位米。
  返回 pose、frames、symmetry、score，以及按输入顺序排列的 iou 和 depth_error_m。后两者是在 96×96 目标区域计算的轮廓重叠率和重叠区有效深度绝对误差中位数（米，无数据为 None）。score 综合轮廓和深度，仅用于同组观测的候选排序。
  优先搜索常见桌面摆放方向。单视角、遮挡或裁边时可能有多解，轴对称物体绕 symmetry 轴的转角无法由轮廓确定。用独立视角的 `robot.outline` 复核。B09 相机例程末尾有完整示例。
- `r = robot.pose(f,id,position,quaternion)` 用灰度边缘精修基座系近似位姿，支持模型 ID、句柄或网格。
  检查 pose、shift_m、converged、residual_px 和 inlier_ratio。收敛只描述图像匹配。
  使用不同视角的 `robot.outline(g,id,r["pose"],show=True)` 查看轮廓、clipped、mask、轮廓到图像边缘距离的中位数 median_px 和第 90 百分位 p90_px。
  传入该帧实例 `mask=` 时改与掩码边界比较并返回 iou。
- `robot.remember("cup-A",id,r)` 把结果追加到 `robot.objects["cup-A"]`。按实例自行命名，记录模型、位姿、帧号和收敛状态。历史观测不会自动跟随物体运动。
  记录仅属于当前 RUA 对象，RUA 会话每轮重新创建。
- `s = robot.state()` 的 `s.targets` 是最近一次完成的本体动作目标角，`s.error_rad` 为目标减实测角。REAL 和 SIM 的 `s.joints[name]` 按 `[q,dq,tau]` 返回关节位置（rad）、角速度（rad/s）和力矩（N·m），缺测项可能为空或省略。仅 SIM 提供末帧指令 `s.command[name] = [kp,kd,q,dq,tau]`。
- RUA 聊天默认开启 KeyIK。可用 `goto`、`arc` 指定末端目标，用 `write`、`write_chain` 或 `keyframes` 直接调整关节角，也可先调整关节姿态，再根据实测位置用 IK 精修末端。「能力 → IK」的更改从下一轮生效。关闭后仍可控制关节角、升降杆、夹爪和灵巧手。
  两种求解器都联合求解腰和双臂。单目标保持对侧腕部在基座坐标系的位姿。`goto(left=xyz, right=xyz)` 同步移动两个 TCP，两侧均可传 xyz 或 xyz+wxyz，返回 `tcps`。
- `robot.measure_pose(joints=None, chain=None)` 默认读取实测姿态，可覆盖部分关节角试算。指定 `chain="right"` 或 `"left"` 时，按 `s.chains[chain]` 顺序额外返回 `.angles`（rad）、基座系单位转轴 `.axes` 和轴上一点 `.anchors`（m）。`near_limit_deg` 为负表示越限，运动指令仍检查限位。用本机 FK 返回基座系 `landmarks`、头朝向、相机光轴和双臂 `arm_ratio`（6D 雅可比平移分量按 0.30 m 归一后最小与最大奇异值之比）。越接近零越要留意奇异姿态。两轴头可用 `robot.gaze("left", duration=.6, dry_run=True)` 预演一次瞄准左手，另可选 right 或 between。去掉预演参数执行，再用 `robot.look("head")` 核实。
- `robot.keyframes([[.4,q1],[1.2,q2]], dry_run=True)` 以实测角为起点，按递增秒数和关节弧度字典做 100 Hz 保形三次插值，缺省沿用前帧。限 1–120 帧、0.01 秒刻度、总长 60 秒。预演检查自碰撞，去掉预演参数执行。可先调整腰、双臂、头部，实测后再用短段 IK 精修。关节和末端路径成功预演的 `posture` 提供相对起点最大的角变化及对应关节、沿途低于 8° 的限位余量。单点 FK 和自碰撞检查都无法判断道具净空。
- `robot.goto(xyz, by=delta, side="right")` 的 `by` 用米，省略 xyz 时相对当前 TCP。
  `robot.arc(center, angle, axis="z")` 绕轴转动位置和姿态。弧角及 yaw、pitch、roll 用度，关节用弧度，四元数顺序 wxyz。
  可选 `dry_run=True` 只规划路径，读 `.ok` 和失败时的 `.why`。预演不预测道具接触。
  升降柱上升 Δh 后，静止物体在基座系的 z 减少 Δh，应重新观测。
  手臂和夹爪按轨迹时长执行，结束时返回当前读数，不等待新反馈或停稳。
  姿态可调时，`goto(..., yaw=[0,-15,-30], pitch=[10,5], dry_run=True)` 一次请求按偏航角顺序逐组预演俯仰角。可只给一个轴传列表。首个可行组合在 `.yaw`、`.pitch`，此前失败原因在 `.rejected`。实际移动只接受单个角度。逆解未收敛时，`segment/segments` 标出失败路径步，`ik_error` 为该步残差。
  两种求解器都需要腰部和双臂的实测关节角。其他关节反馈缺失时跳过受影响的下游连杆，仍检查可测部分，预演返回 `warning`。
  RUA 在 SIM 和 REAL 按关节路径采样估计本机自碰撞，按最大关节变化 0.025 弧度细分，不另加间隙。模型穿透超过 1 毫米会拒绝动作，允许从已有接触中退出。预演返回 `.ok=False` 和 `.why`，实际调用在该动作下发前抛错，需调整目标或增加途经点。检查不涵盖环境、其他机器人或采样点间的连续碰撞。
  成功预演还返回 `joints` 和 `duration`。执行结果的 `ik_error` 为规划残差，`time`、`at` 和 `error_m` 为指令结束时的反馈。纠偏前应比较更新的实测状态。实际执行时规划失败抛出异常，不下发轨迹。已下发后中断则需读取最新反馈。
- 两种后端的 `ok` 均只表示指令完成。实测 `at`、`tcp` 在反馈不全时为 `None`，有测量时返回 `error_m`、`err_deg`。
  夹爪报告实测开度 `width_m` 和驱动力矩 `effort`。未指定 `grip=` 的夹爪侧移动有反馈时返回 `delta_width_m` 和 `delta_effort`，均为运动后减运动前。试提时若开度缩小且夹持力矩减弱，结合物体是否跟随判断滑脱。
  `robot.hand(side)` 返回与 `arm.hand.feedback()` 相同的数据，支持 `.angles`、`.effort`、`.limits`、`.tips`、`.error`。
  `goto` 和 `arc` 可用 `hand=` 同步改变同侧手型。
- `robot.write_chain(angles, side="left", duration=1)` 按 `robot.state().chains["left"]` 顺序一次同步写入腰和左臂。用 `write` 字典可选关节或同步双臂，共用腰部目标。两者均可在 SIM 和 REAL 传 `dry_run=True`，从当前反馈检查限位和自碰撞，不申请真机写入权。成功返回 `.ok`、`.joints`、`.duration`（秒），反馈不全时查看 `.get("warning")`，预检成功时 `.why` 为 None，失败时给出原因。
- `robot.write(joints, duration=1)`、`robot.hands(left=L, right=R)`、`robot.gripper("open")` 和 `robot.home()` 都会驱动设备。
  `gripper` 和带 `grip=` 的移动返回实测 `width_m` 和 `effort`，缺测项为 `None`。结合开度和试提时物体是否跟随判断是否抓牢。
  需要回位时，移动前先用 `robot.state()` 记录本轮起点。REAL 读取状态和相机不申请控制，不用仿真数据补全。SIM 首次使用时进入工作姿态。
  REAL 首次控制进入 Playground RUN。同页任务结束或取消后保留最后目标。离开例程或点击「退出 Playground」时恢复待机，保留配对，不请求失能。切页回位期间，新控制申请等待机端允许。网关拒绝单帧时，RUA 结束当前动作并返回原因；根据实测状态重新规划，不自动重发被拒动作。
- `goto` 和 `arc` 共用两档。默认 `profile="normal"` 的末端规划加速度为 0.8 m/s²、角加速度为 15 rad/s²。持物可选 `profile="gentle"`，分别为 0.25 m/s² 和 5 rad/s²。两档保留 `speed` 指定的巡航上限（默认 0.15 m/s）。圆弧同时计入切向和向心加速度。上述数值用于目标轨迹的时间规划，实际跟踪受 IK 误差、负载和控制周期影响。`linear=False` 为关节插值，末端只指定终点。
- `goto` 和 `arc` 的 `dry_run=True` 返回末点关节解的正运动学残差。用 `ik_error[side]` 读取位置误差 `error_m` 和旋转误差 `err_deg`。该值不包含真机跟踪误差。预演时长 `duration` 包含夹爪行程所需时间，向上取整到控制周期。预演的 `timing` 给出总段数 `segments`、受关节速度限制的段数 `joint_limited` 及最大单步转角 `peak_step_rad` 和对应关节 `peak_joint`。
- `robot.tags()` 从头部相机直接返回标签 ID 到 `Pose` 的映射。
  RUA 用 `goto`、`arc`、`gripper` 等原子操作组合阶段，在 Python 中按实测反馈分支。Notebook 的 `arm.pick_place` 仍可使用。
  用实测位置和物体尺寸计算目标，不读取道具真值。
- 从机器人头像或 `/RUA` 进入会话。只开放隔离的 Python 工具，不挂载工作区或仿真检查接口。每轮预置 `robot`、`np`、`math`、`display`。默认 SIM 首轮自动观察，REAL 首轮仅 `observe(None)`，按任务顺序取图。动作单元结束时自动观察；最后一次动作后显式调用 `observe` 则以该次为准。
  首个调用里换行结束的顶层赋值、导入和表达式可边生成边执行。复合语句与协作调用等完整代码，按序执行且同轮保留变量。`/stop` 或断流不回滚、不重放已发送动作。
  RUA 在 SIM 和 REAL 中均对绑定机器人保持完整访问，不显示权限菜单。首次启动 REAL RUA 前，本浏览器会显示现场责任提示。阅读 3 秒后可以确认，取消则不开始任务。普通聊天仍使用原权限设置。
- 以下是隔离 RUA 会话专用接口。
  - 收到上下文提醒后，可在当前阶段完成、动作基本稳定时，在 Python 单元末调用 `compact()`。无需松手或回位。单元成功且本批工具执行完毕后整理历史，保留 Python 变量、已提交的动作和待取结果。整理时推理暂停，时间仍可能推进。恢复后可用 `robot.monitor()` 查看状态，用 `robot.join()` 收取异步结果。默认约 70% 提醒，90% 起择机整理，97% 强制整理。具体阈值见会话的上下文窗口。
  - 用户参考图随任务跨压缩保留。观测图按视觉 token 预算分批整理，默认软上限 16,384，整理后目标 6,144。至少积累 24 张观测图才按视觉预算整理，整理后至少保留最近 8 张，优先保留完整动作组。历史摘要也遵循这两个下限，用户参考图不计入张数。服务商明确规定的请求上限优先。图注含图号、关联动作、可用的相机名和采集时间 t。图注的相对秒数从关联动作开始计，拼图取最晚一帧。REAL 使用本地取帧时间，不保证等于曝光时间。录像回看图标注 Review 和时间原点，按动作起止时间回看时关联原动作。
  - 仅在需要反复核对或交付时调用 `robot.mark("I1.2", "初始位置")` 标记当前可见图，标签用 1 至 40 个字母、汉字、数字、下划线或短横线。同一标签只能指向一张图。`robot.marks()` 列出当前会话的标记。`robot.recall("初始位置")` 或 `robot.recall("I1.2")` 重显历史图。最终回复可写 `[image:初始位置]` 展示标记图。标记不占用永久图片位置。
  - `robot.recall("A1.2")` 查看动作起止时间（会话秒）、关联图号和记录数量。传 `section="input"`、`"result"`、`"states"` 或 `"samples"` 查看命令、结果、采集的状态或监测样本。超长输出按返回的编号调用 `robot.recall("O1.2", offset=0)`，分页用返回的 next 作为下一个 offset。
  - 首次观测显示完整摘要，之后按上次实际报告的值累计变化。可用 `observe(None, detail="full")` 重看。默认阈值为 TCP 平移 2 mm 或转动 1°、关节 0.5°、升降 1 mm、开度和指距 0.5 mm。姿态进入限位余量 8° 内、越限或灵活度比低于 0.03 时单独报告变化。
  - `observe(None, detail="silent")` 只刷新状态和历史，不打印或展示图像，不重置摘要基准。指定单个相机时还静默保留完整帧。最近十次完整快照在 `history` 中。需要核实时读取 `s`、`history` 或调用 `robot.state()` 获取新状态。`robot.environment()` 按需查看本轮能力、相机、最新监测、标记与可用技能，读取环境信息不会执行动作或消费告警。
  - REAL 允许单独指定腰部横滚或俯仰，未选轴保持原目标。
  - REAL 自动观察包含已开放的外部相机。本体通道读取网关当前帧，不保证曝光晚于动作结束。专用会话将本地收帧时刻记为会话秒。外部相机读取当前画面，各镜头和关节采样不保证同步。单路取图或解码失败时保留其他有效帧。所有镜头都不可用时，仍可读取关节和夹爪状态。
  - `observe("left", crop=(x,y,w,h))` 仅发送局部图，`views["left"]` 仍保留这次完整标定帧。`observe(None)` 只刷新状态。要复用已有帧可调用 `robot.look(views["head"].calibrated(), crop=box)`。
  - `r = control(policy, steps=4, cam=None)` 在当前 RUA 单元内逐步采样、决策、同步执行。每次 `policy(obs, last)` 读取新的 `obs.s`、`obs.hands`，指定单路相机时还有 `obs.views[cam]`（SIM 头部为原帧，REAL 使用校正帧）。图像与状态分别采集，可比较 `frame.time` 和 `obs.s.time`，REAL 时间不保证曝光同步。中间采样不展示、不覆盖 `s` 或 `history`，单元结束沿用自动观测设置。
    策略只做判断，返回 `None` 停止或返回 `(动作名, 关键字参数字典)`，可用 `launch` 支持的单个动作，不嵌套闭环或预演。首次 `last=None`，之后 `last.action`、`last.result` 为上次动作名和原始回执，`sample_ms`、`decision_ms`、`action_ms` 为该步本地单调时钟耗时。`r.steps` 为已执行步数，`r.last` 为最后回执。`r.reason` 为 `stop`、`limit` 或 `failed`（回执 `ok=False`）。普通策略达到上限后结束。分阶段生成器会再接收一次末步反馈以便返回 `outcome`，不会超额执行动作。
  - `robot.launch("control", policy, steps=4, cam="left", stop_if=stop)` 在后台运行同一闭环，支持普通策略和分阶段生成器。相机与中断条件可省略。可先结束单元，稍后用 `done=robot.join()` 收取，检查 `done.motion` 和 `r=done.result`。每轮每台机器人同时保留一个待收取任务。中断后 `r.steps` 只计已收到回执的步骤，`r.stages` 记录已完成阶段的步数和耗时。策略打印和异常在收取时反馈。前后台共享 Python 变量，等待 SDK 时可交错运行，耗时的纯计算会延迟其他回调。
  - `robot.track("head", (x,y,w,h), threshold=.65)` 用该相机默认分辨率选框，REAL 采用校正像素，SIM 采用原始像素，每路同时一个目标。后台按首帧纹理做局部归一化相关匹配。查看 `track.head` 的 `box`、`score`、`lost` 和 `age_ms`。大位移、尺度变化、遮挡和重复纹理可能导致丢失或误匹配。传入 `None` 取消。
  - 每轮使用同一条时间轴。图像 `I1.2`、动作 `A1.2`、事件 `E1.2` 的首个数字标识轮次。动作开始对应首次发送控制指令，等待下发或被拒绝时用请求时间。结束对应执行返回。每个 Python 单元回传 `result t`，推理期间保持为下一单元的默认回看锚点。`robot.monitor()` 的 `time` 为当前时间，`anchor` 为上次结果时间。
  - 「能力」相机页的滚动录制默认开启。SIM 默认录制已启用的本体相机，REAL 默认录制全部已启用的相机。更改在下一轮会话生效，关闭后不提供以下接口。滚动保留最近 60 秒，视频目标 15 Hz，夹爪及灵巧手反馈目标 30 Hz。结束本轮释放录像。用 `robot.recording()` 查看各相机实际范围、帧数、编码、字节数、丢帧、最近动作和事件。回看使用压缩画面，定位仍用原尺寸观测。
  - 执行摘要的流式列表单独显示录制状态查询和回看。回看行标注所选视角、实际区间与采样数量。展开可区分本次查询的执行时间与被回看的时间段。
  - `r=robot.review(-2,0,cam=["left","head"])` 查看上次单元结果前两秒。省略 cam 查看全部录制通道，也可传单个相机名或 `external/Top`。多视角共用时间格 slot，按图注的实际时间对照。传 `cam=[]` 只看曲线。默认显示双侧曲线，传 `side="left"` 选择一侧。拼图合计默认和上限均为 12 帧，也可指定 `count=9`。每格默认 640×360，`width` 可设 96–640。
  - `robot.review(-3,0,origin="now")` 查询调用前 3 秒，`robot.review(5,7,origin="absolute")` 查询本轮第 5 到 7 秒。动作以开始为零点，`robot.review(action="A1.2")` 默认展示全程及前后各 0.5 秒。`robot.review(-1,.5,action=-1,origin="end")` 查看末次动作结束前后。`robot.review(event="E1.2")` 默认展示事件前 2 秒到后 1 秒。异步动作中也可回看，只返回已录到的部分。
  - 先看较宽区间，确认变化发生在哪两帧之间。画面足以判断时可继续动作。若错过变化，在下个单元及时移动或扩展窗口。细节不清可换单路、缩窗或裁切。使用事件编号或会话秒可避免再次查询时默认锚点改变。
  - 视觉回看优先覆盖全段及事件，`interval` 表示期望间隔（至少 1/15 秒）。过密时拉开间隔覆盖首尾，过疏或实际帧不足时，先在两侧各扩展最多 1 秒，再用不同的实录帧补齐空位。图像、曲线和事件共用调整后的 `r["from"]` 至 `r.to`，锚点不变。拼图在单元结束后交给模型，展示后本单元新的运动请求在提交前返回错误。
  - 传 `show=False` 只在 Python 取数据，保留指定区间和固定间隔，允许继续编程控制。纯曲线和数据查询默认按动作起止或事件前两秒取样，不自动扩窗。单路视图可复用 `v=dict(cam="head", rotate=3, crop=(x,y,w,h), raw=False)`，分别调用 `robot.look(**v)` 和 `robot.review(action=-1, **v)`。先校正，再顺时针旋转若干个 90°，最后按旋转后的原图像素裁剪。raw=True 跳过校正。未指定变换时，REAL 本体相机按当前内参校正，SIM 和外部相机沿用录制画面。
  - `r.coverage[cam]` 返回窗口内 first、last、frames、max_gap_s 和选中数 selected。selected_first 和 selected_last 给出实际选中的首末帧会话秒。回执会指出指定事件是否落在所有视角的展示范围之外。可用帧不足两帧时最大间隔为 None。没有新反馈时不重复计样。r.frame_age_s 和 r.curve_age_s 分别是返回的最新画面和末端反馈距查询的秒数，无对应采样时为 None。用 `robot.recall("I1.2")` 调出历史拼图时默认保留拼图尺寸，也可传 resized 指定长边。
  - `r=robot.review(-2,0,cam=[],side="right",samples=8,show=False)` 只取至多八个均匀分布的实际采样，省略 samples 取全部。灵巧手按侧读取 angles、target（弧度）和 effort，均为可用时的 5×4 数组。gaps_m 为拇指到其余指尖的距离，图上 T-I 展示拇食指距。例 `[(x["t"], x["right"].get("gaps_m")) for x in r.curve]`。
  - `r.frames` 和 `r.images` 是逐帧元数据与同序的回看 RGB 数组，`r.curve` 的每项按 left 和 right 区分末端，夹爪保存 width_m 与 effort。图像、曲线和事件均含会话秒 time、相对查询锚点的 t、距查询时刻的 ago，动作内还有 action 和 elapsed。图上的红线表示事件。掉帧或异步采样时按实际时间对照。truncated 表示查询超出保留时间或固定间隔取样达到帧数上限，errors 说明缺失通道，已过期的区间不自动替换为当前画面。
  - `robot.watch_joints(names)` 订阅一组关节，空参取消。`m["sensors"]["joints"]` 中的 `joints` 与 `s.joints` 格式一致；`time` 为快照秒数，`age_ms` 为距该样本的会话毫秒数。检查缺测与 `error`。
  - RUA 聊天中，闭爪指令结束时实测开度大于 2 毫米且大于目标开度，自动订阅该侧夹持监测。下一次成功调爪会重新评估自动订阅。手动订阅优先，直到显式取消或任务结束。
  - 调爪期间监测区分指令中 `commanded`、收敛中 `settling` 和稳定 `settled`。连续反馈的开度稳定后建立基准，不阻塞动作。用 `robot.monitor()["sensors"].get("grip.left")` 查看 `phase`、目标 `target`、基准 `baseline_m`、实测开度与力矩。稳定本身不能证明抓牢。
  - `goto` 或 `arc` 的位置误差超过 12 毫米提示 `position_error`。未指定夹爪目标时，动作回执可报告 `possible_slip`。自动监测按稳定基准判断收窄，默认阈值 2 毫米。未订阅时比较运动前后开度。后台的 `closing_trend` 和动作回执对同一次收窄只提醒一次，重新稳定后可再次触发。`closed` 表示接近闭合，反馈缺失另报。告警不会改变 `.ok`、中断动作或收紧夹爪。
  - `robot.watch_grip("left", window_s=1, drop_m=.002, closed_m=.002)` 手动订阅实测开度和驱动力矩，可用 `enabled=False` 取消。窗口至多 20 秒或 512 个样本。手动订阅从当前开度开始观察趋势，后续调爪会重新建立基准。
  - 持物或跨较大范围前先预演，核对 `.duration` 和姿态。一个单元中如有预计达到 5 秒的预演，回执会标明其中最长的一次，仅作提示。可先单独返回预演结果，比较其他方案。普通动作直接同步调用，较长动作优先异步。持物期间可在启动后立即按传感器反馈判断是否中断，避免等待模型推理。
  - `robot.launch("goto", xyz, side="left", profile="gentle")` 异步提交一个动作，也支持 `arc`、`write`、`write_chain`、`keyframes`、`gripper`、`hands` 和 `lift`。`m=robot.monitor(timeout=.25, history=True)` 读取最近状态和未消费事件，有事件即返回。用 `m["sensors"]["grip.left"]["history"]` 查看时间、开度与力矩。未消费的事件随下一次推理发送。需要快速干预时让模型在本地 Python 写判断。
  - 单个动作和闭环都可用 `robot.launch(..., stop_if=判断函数)` 从提交时开始监测，模型推理期间继续生效。启动时未指定，也可在 `r=robot.join(stop_if=判断函数)` 时开始。本地对当前快照及后续传感器更新调用判断函数，返回真即请求中断，并停止后续步骤。判断函数只读快照，不调用机器人。条件触发后，`r.stop_events` 包含该快照内的告警编号，按采样值中断时可能为空。可用 `r.event` 定位本次动作结束。未订阅或未收到新样本时不能靠它检测停更。
  - 动作执行期间可做本地计算，或用 `robot.onboard(name)`、`robot.external(id)` 读取单路图像。用 `v = robot.look("all", live=True, tile=True)` 并发读取本体和已授权环境相机，按卡片中的本体通道名和 `external/<ID>` 取帧。只提供原始 RGB，不提供深度和外参。各帧不同步，缺失镜头不会用旧帧补齐。可以先结束代码单元，让模型在动作期间继续判断。动作结束后用新观测核实结果。
  - 读取 SDK 状态、调用 `observe()` 或下发下一动作前用 `robot.join()` 等待结果或 `robot.interrupt()` 中断本任务的当前异步动作。检查 `.motion` 和 `.get("result")`。同步与异步的 goto、arc、gripper 在单元结果中按动作编号自动汇报实测误差、夹持反馈及告警（按可用字段）。等待失败时抛出异常，已有运动不回滚。结束任务会释放订阅。
- 仅在 RUA 聊天里，可用 `@skill` 标记独立的顶层函数（无其他装饰器、类型注解或动态默认值）。整格成功才保存，同名替换。下一轮只恢复函数定义，不自动执行。执行成功只表示代码没有报错，动作结果仍需核实。
  技能不得依赖本轮临时全局变量。编辑历史消息时，技能回退到该轮之前。重置会话清空技能，切换项目重建 SIM 会话，REAL 会话和技能跟随本页同一连接。`/new` 开普通聊天，`/delete` 删除普通聊天或请求重置当前 RUA 会话。

#### 按安装侧使用末端

专用会话按绑定机器人的 `tools.left`、`tools.right` 加载夹爪和灵巧手能力。混装时同时提供两种引导，空腕不加载末端能力。用 `s.arms[side]["tool"]` 核对实际设备，每次控制只选择一种执行器。混装时分开下发夹爪与灵巧手动作。两类动作均沿用同一套轨迹、自碰撞检查和中断机制。

Wuji Hand 2 的手形、几何和指尖求解均可在 Notebook 与 RUA 会话中使用。下面先根据指尖标记间距生成候选，再执行和复测。

```python
p = robot.hand_pose("pinch", side="right", gap_m=0.035)
predicted = robot.hand_geometry("right", p)
robot.hands(right=p, duration=0.4)
measured = robot.hand_geometry("right")
print(predicted.gaps["index"], measured.gaps["index"])
```

- `hand_pose` 返回 5×4 弧度矩阵，依次是拇指、食指、中指、无名指、小指。可选 `open`、`relax`、`pinch`、`tripod`、`lateral`、`wrap`、`sphere`、`hook`、`point` 和 `fist`。用 `amount` 从零位插值到完整手形，范围 0 到 1，默认 1。也可用 `gap_m` 在该手形路径上搜索拇指到食指的目标距离，找不到时抛错。也可传 `gap_m={"index":.035,"middle":.035}`，按手形路径搜索各指到拇指间距均满足下限的第一个边界。可指定 index、middle、ring、little，通常只有一个间距触及下限，用 `hand_geometry` 核实其余间距。标记间距与指腹净空有差异，重力和接触也会影响实测值。
- `robot.hand_pose("wrap", amount=.7, spread=.1, index=dict(bend=.15, curl=0), thumb=dict(oppose=.8, curl=.4))` 将食指伸出，其余手指保持包握。整体 `spread` 控制四指张开，单指 `spread` 控制侧摆，范围 −1 到 1。四指负侧摆朝拇指。屈曲、卷曲、拇指对掌均用 0 到 1。单指给标量时按该指的包握姿态缩放。精确角度仍可传给 `hands`，例如 `right={"index": [None, None, .4, .2]}`，此处的单指标量是末两轴的弧度。
- `g=robot.hand_geometry(side, pose)` 省略 pose 时使用当前手指反馈。读 `g.local_tips`、`g.tips`、`g.gaps`、`g.palm`、`g.palm_normal` 和 `g.finger_direction`。掌坐标与灵巧手 TCP 一致，+X 指向拇指，−Z 沿伸直的四指，右手掌心朝 +Y，左手朝 −Y。缺少腰臂反馈时，基座系几何为 None。没有手指反馈仍可传完整候选手形预演。
- 单臂 `goto(xyz, side=side, anchor="index_tip", hand=p)` 可用 `palm`（默认 TCP）、任一 `<finger>_tip`、`pinch_center` 或 `tripod_center`。后两者取前两指或前三指的标记均值。省略 xyz 时 `by` 从当前参考点起算。默认 `linear=True` 按参考点走直线，每个规划点按当前插值手形和朝向反推掌心位置，需要起始手指角度。`linear=False` 只换算终点。预演另返 `anchor_target`、`anchor_ik_error_m`，执行后反馈可用时另返 `anchor_at`、`anchor_error_m`。
- `robot.hands(frames=[dict(left=L, right=R, duration=.4), dict(left=L2, duration=.3)])` 支持双手同步关键帧。`goto(..., hands={"left": L, "right": R})` 可在手臂运动期间同时改变两手手形，支持双臂目标。与 `hand=`、`grip=` 互斥。
- RUA 聊天的 `observe` 和 `control` 为每只有反馈的手提供 `h.gaps`（拇指到其余各指的距离字典，米）、`h.pinch_center` 和 `h.tripod_center`（基座系米值）；无指尖坐标时三者为 `None`。`h.watch` 附带最近一次手部监测，不消费事件，未订阅为 `None`。先检查 `age_ms`、`error` 与 `warnings`。`opposition` 列出与拇指同时成为接触候选的其他手指，不代表持物成功。
- 需要在动作之间复测时，将生成器函数传给 `control`。每次 `yield` 给出阶段、动作、参数，收到新观测和回执；最后一步也复测一次，只允许返回结果，不再执行新动作。`r.reason == "stop"` 时 `r.outcome` 为函数返回值。`r.stages` 按连续阶段记录动作数和耗时（毫秒，含动作前采样与决策，不含最终复测）。失败不自动重试。

```python
def shape(obs):
    if not {"left", "right"} <= obs.hands.keys():
        return {"ok": False, "why": "缺少双手反馈"}
    targets = {side: robot.hand_pose("relax", side=side) for side in obs.hands}
    obs, last = yield "预形", "hands", targets
    return {side: h.gaps for side, h in obs.hands.items()}

r = control(shape, steps=1)
```
- RUA 聊天中，`observe()` 完整摘要含手指角度、捏合中心和三指中心，之后报告各指角度、峰值 effort 和指距的变化。启用夹持检测后，首次发出手形目标开始自动监测该侧五指。手动订阅优先，显式取消后本轮不再自动开启。用 `hands[side]` 读取完整反馈。也可用 `robot.state(hands=True).hands` 一次获取双手和本体状态。`robot.watch_hand("right", fingers=["thumb","index"], window_s=.8, drop_m=.003, error_rad=.12)` 订阅保持期间的反馈，传 `enabled=False` 取消。用 `robot.monitor(history=True)["sensors"]["hand.right"]` 查看各指与拇指距离、角度偏差和 effort。连续保持目标 150 毫秒后统计三个以上样本。持续偏差提示可能接触，偏差回落提示接触消失，间距持续或突然缩小提示闭合，伴随接触线索时提示可能滑落。无目标时只报告可测变化。effort 不等于指尖接触力。事件只供模型判断，不自动中断或收紧。

- 可选空手标定仅用于当前订阅。确认空手且周围有净空后，先 `robot.watch_hand("right")`，按计划抓取的完整目标手形空合。确认停稳且 `robot.monitor()["sensors"]["hand.right"]["baseline_ready"]` 为真，调用 `robot.watch_hand("right", empty=True)` 记录最新样本。自定义监测手指时两次传入相同的 fingers。标定不会发动作。再次抓取时整手目标与基线各轴相差不超过 0.001 弧度且反馈齐全才有 `calibrated=True`。此时接触候选使用 `excess_rad`，即各关节绝对跟随误差减去空载误差后取各指最大正值。`extra_gap_m` 为实测指距减空手指距。目标不匹配时暂停接触判断，仍可读原始偏差。取消或重新订阅会清除标定。结合试提画面核实物体是否随手移动。

### RUA 会话协作

RUA 的 Python 环境提供 `team`。可用 `display(frame)` 将拍摄的照片展示在聊天回复中。单机也可以休眠，多机可在同一例程、同一环境中互发消息。
传递坐标时注明机器人、参考系与单位，收到消息后结合自身观察核实。

任务委派由 Lite 附上本轮用户原话（`userTask`），队友的 `text` 说明分工。例如 `team.wake("Amber", "请检查右侧托盘")`。
接收方在用户要求的范围内直接执行，无需用户逐台重复指示。继续委派沿用原话，用户唤醒时以新消息为准。
没有用户任务时只发送协作信息。历史记录不会触发执行，委派不改变设备控制权限。

仅开启多机协作的机器人参与通信。当前轮结束后按新设置决定是否接收同伴唤醒。关闭后退出同伴列表并停用团队方法。
Notebook 和原生 SDK 不提供页面会话工具。

| 调用 | 语义 |
| --- | --- |
| `team.peers()` | 返回其他机器人的 `id`、`active` 和 `last_direct_id`。active 表示 RUA 正在运行，不代表机器人已获得控制权。没有私聊时，最近私信编号为 None。 |
| `team.sleep()` | 等待用户或其他 RUA 发来会话消息。保留本轮变量和已有占用，等待时不请求模型。仅在无动作待执行时使用，并在此结束当前代码单元。 |
| `team.wake(peer, text, image=None, *, delegate=True)` | 默认附上用户原话。启动空闲会话、唤醒休眠会话，或向活动会话追加消息。image 可为相机帧或 RGB 数组。 |
| `team.broadcast(text, image=None)` | 发布公共留言，返回消息编号。 |
| `team.send(peer, text, image=None, *, delegate=False)` | 私信留言，返回消息编号。传入 `delegate=True` 附上用户原话。不会唤醒对方。 |
| `team.history(peer=None, after=0, before=None)` | 默认读取公共留言，传入对方 ID 则读取双方往来。返回编号在指定范围内的最近 12 条，不含边界。将最早一条的编号传入 before 可向前翻页。 |
| `team.wait_for(after, peer=None, timeout=15)` | 等待指定私聊或公共留言中编号大于 after 的第一条他人消息。超时返回 None。最长等待 60 秒，任务停止时取消。 |

每条消息含 `id`、`time`（Unix 毫秒）、`from`、`to`（公共留言为 None）和 `text`。发送成功只表示写入记录。每条最多 1000 个字符。历史记录可分页读取。
下一次模型请求自动附带未读总数及最近 8 条，更多内容可主动查看。等待回复时使用发送返回的编号，这样对方在等待开始前发来的回复也能读到。

记录保存在页面内存，不进入工作区或导出文件。刷新页面后清空。SIM 和 REAL 各自独立。公共留言跟随项目，切走再返回、重置会话、移除或替换机器人都保留已有广播。私聊跟随双方的连接组，同一组重置会话后仍可查阅。REAL 同一组连接可跨项目延续，任一方重连后新建私聊。
已经送入对方聊天上下文的内容不会被撤回。私聊仅在两个 RUA 之间投递，消息也会进入相应的模型请求。页面上的用户可以在聊天列表查看完整记录。公共留言和私信都会在发送机器人头顶短暂显示，私信标有收件人。
这些气泡与名称标签只在页面显示，不进入机器人相机画面。

## 关节与控制会话

单纯读取反馈或相机不会占用机器人。首次控制后进入 RUN。每台机器人同时只接受一个控制方。

- **结束执行**　单元、脚本、控件回调或工具执行完成后自动释放控制权。RUA 后台动作完成后才释放。机器人显示 `RUN · Playground` 时，下一次执行沿用当前目标和关节设置。
- **停止当前控制方**　点控制方旁的断开图标。正在运行的代码或遥操会停止，Playground 仍处于 RUN。这个操作会影响本次执行控制的所有机器人。
- **回到 IDLE**　先取下工具，清空回程路径。REAL 在机器人菜单点「退出 Playground」，SIM 在机器人交互屏退出应用。回程中手臂会移动，夹爪可能张开。REAL 保留配对，等机器人实际停稳后再靠近。

用 `configure_joints` 在控制循环外设置一个关节、关节组或名称列表。增益 `kp`、`kd` 可填标量或按关节顺序给值。省略的设置保持不变。`mode` 可选重力补偿 `q`、带速度项的 `qd` 或 `none`。`compensation_source` 指定按目标 `command` 或反馈 `feedback` 计算。增益过渡时间以秒为单位。

需要手动移动右臂时，先托稳，再运行下面的代码。等执行完成后再移动。

```python
from metalbrew import robot
robot.configure_joints(
    "right_arm", kp=0, kd=0.1, mode="q", compensation_source="feedback", transition=0.5
)
print(robot.joint_config("right_arm"))
```

右臂保留阻尼，位置刚度降为零。SIM 或机端按反馈逐周期重算重力矩。拍照、读取关节、执行其他关节的动作时，这组参数都保留。载荷、摩擦和模型误差可能引起漂移，全程扶稳。结束时运行下一格，等恢复位置控制后再松手。

```python
robot.reset_joint_config("right_arm", target="measured", transition=0.5)
```

`joint_config()` 只读，应用尚未运行时返回 `None`。省略关节选择时，读取和复位作用于全部本体关节。恢复刚度时从实测角度接管，避免拉回旧位置。

[机器人入口](../../sdk/metalbrew.py)导出 `Robot`、`real`、`sim` 和 `Pose`。以下用同步入口举例。

| 调用 | 作用 |
| --- | --- |
| `robot.init(model=None, ip=None)` | 可选初始化。可核对型号，`ip` 只选择已配对设备。 |
| `robot.name`、`robot.dt`、`robot.joints` | 查看型号、控制周期（秒）和已注册关节名。 |
| `robot.read(name=None)` | 如 `robot.read("right_elbow")` 返回角度、角速度、力矩。省略名字返回按完整关节名索引的字典。会话内读取已选关节。真机会话外批量读取只返回有位置反馈的关节，按名查询缺失位置会报出关节名。不等待新帧。约束位置后端力矩为 `None`。 |
| `robot.write(*, kp=None, kd=None, dq=None, tau=None, duration=1.0, **joints)` | 如 `robot.write(right_elbow=0.8, left_elbow=0.9)` 同时设置两肘，按参数顺序返回实测角度。时长用秒。显式 `dq` 或 `tau` 直接设置 MIT 目标，不插值。显式 `tau` 替代自动补偿，REAL 与原生 SDK 一样不接受手动注入非零力矩。 |
| `state = robot.prepare()` | SIM、REAL 共用 `start_zero=False`、`joints`、`gains`、`control_hz=100`、`compensation_source="command"`、`mode="q"`（也可用 `qd`、`none`）。显式选择 `qd` 后位置轨迹从相邻指令估算补偿速度，MIT 目标速度为零。`position_control=False` 直接采用指令速度。 |
| `robot.run(step=None, *, duration=None, **session)` | 自动开关会话，循环调用同步函数 `step(state)`，回调返回 `False` 结束。省略回调时保持目标。 |
| `with robot.session() as state`、`robot.loop(step=None, *, duration=None)` | 默认以当前反馈保持姿态。传入 `initialize=回调` 时由回调设置初始目标，需保留其他轴时先调用 `state.hold()`。`start_zero=True` 时在初始化后将目标角清零，每段循环开始时将目标角和目标角速度清零。该选项会改变实际运动目标。用 `robot.request_shutdown()` 请求停止，`robot.stopped()` 查询停止状态。 |
| `state.names`、`state.indices(names)`、`state.q` | 关节顺序、按完整名称查下标、当前角度向量。跨周期保存数组用 `.copy()`。REAL 子集控制时，未受控且无反馈的轴以 `NaN` 标记。 |
| `state.read(group=None)`、`state.hold()` | 会话内读取单关节三元组或关节组反馈。批量读取要求力矩反馈。`hold()` 把当前关节角写入位置目标。 |
| `state.check_target(name, angle)` | 按完整关节名校验弧度值。非有限值或超出关节范围时抛出 `ValueError`，不改变目标。 |
| `state.target`、`state.command`、`state.applied` | `target` 指向五行指令 kp、kd、q、dq、tau 的 q 行。`applied` 是 Lite 补偿后的 MIT 指令，不是执行回执。周期、运行时间和序号用 `state.dt`、`state.elapsed`、`state.index`。SIM 按物理时间、REAL 按本地单调时钟推进，不等待反馈时间戳变化。 |
| `robot.comp()`、`state.comp.tau(mode="q")` | 获得补偿器或从控制器计算重力补偿。SIM 和 REAL 默认 `q`。显式选择 `qd` 可包含速度效应。用 `state.comp.act_dofs` 将完整自由度结果映射到关节顺序。 |

## 设备层

- `arm.gripper` 的开合动作和 `hand.move()`、`hand.bend()` 会自动配置对应末端。
  直接使用底层控制时，在控制会话前用 `robot.eef.init("gripper")` 或 `robot.eef.init("wuji_hand2")` 配置匹配的末端。
  会话中使用 `position`、`effort` 和 `command`。灵巧手可传 `hands=` 配置左右手。
- [灵巧手](../../sdk/metalbrew_sdk/web/eef.py)用 `available_hands()` 枚举，用 `robot.eef.init("wuji_hand2", hands=["right"])` 选择右手。
  `robot.eef.hand("right")` 的 `control_pos(target)` 接收五行四列的关节角。`get_status()` 和 `get_feedback(position, effort)` 读最近一次采样的缓存，连续调用期间若控制循环未推进，读数可能不变。需要当前设备快照时用 `robot.right.hand.angles` 或 `robot.right.hand.feedback()`。
  `DMGripper.control_pos(target)` 发送目标电机角度。
  底层夹爪见 [DMGripper](../../sdk/metalbrew_sdk/web/eef.py)。
- [升降台](../../sdk/metalbrew_sdk/web/lift.py)用 `LiftControl("can2")` 创建对象，`height` 返回行程（m）。
  可动仿真模型用 `enable()`、`control_height(height)` 和 `disable()`，调节期间需要推进仿真。
- [原始相机](../../sdk/metalbrew_sdk/web/camera.py)可从 `metalbrew` 导入 `Cameras`，用 `with Cameras(name) as cameras` 和 `cameras.next_frame(name, after_sequence=None, timeout=None)` 读取序号及 JPEG。
  等待超时（秒）或已关闭时返回 `None`。REAL 可指定上次序号，SIM 每次请求渲染。SIM 原始头部流为 1920 × 1080、水平 210° 的等距鱼眼单帧。REAL 原始 JPEG 按设备输出。
  `metalbrew_sdk.camera.frame.jpeg_rgb(data)` 和高层 `capture()` 都返回 RGB。
- REAL 设备列表用 `metalbrew.available_devices()` 获取。
  详见[设备说明](devices.md)。
