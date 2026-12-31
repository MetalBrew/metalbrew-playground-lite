# JavaScript 运行环境

工作区的 .js 文件、[HTML 面板](formats/playground.md#工作区面板)、在线全局 Agent 和 LocalBridge 在同一类 Worker 会话执行原生 JavaScript。SIM 和 REAL 都可通过 `deviceBridge` 操作当前设备，无需启动 Python 内核。独立 RUA 会话使用自己的工具。

- [调用与版本](#调用与版本) · [runtime](#runtime) · [runtime.meta](#元数据) · [runtime.instances](#机器人实例)
- [model 与 data](#模型与状态) · [接触](#接触) · [extension](#物理扩展) · [重置与所有权](#生命周期与所有权)

## 调用与版本

```json
{"language":"javascript","code":"const d = deviceBridge.resolve(); return {id:d.id, joints:d.meta.joints}"}
```

也可传 `{"path":"tasks/probe.js"}`，.js 文件自动选择 JavaScript。源码作为严格模式异步函数体执行，可直接 `await` 和 `return`，没有页面 DOM。工具参数 runtime 指定活动项目，脚本里的同名变量指向仿真上下文。

- `code` 与 `path` 二选一。JS 不支持 Notebook 单元格、`fast`、`background` 或静态导入。
- 成功返回 `{success:true, output, result}`。显式 `return` 提供结果，缺省为 `null`。上限为序列化后 1,000,000 字符。数值 TypedArray 转数组，Map、Set 可用展开语法转数组，非有限数转 `null`，循环引用和 BigInt 会报错。
- `console.log/info/warn/error` 合并到 `output`，保留末尾 12,000 字符。函数体或结果序列化异常返回 `{success:false, output, reason}`。工具参数、占用或 Worker 故障也可能直接导致工具调用失败。
- **只运行可信代码**。已下发的动作和对 SIM 内存的修改无法回滚。执行结束或停止后本次设备句柄失效，控制权释放。长任务用 `await` 让出执行，阻塞 Worker 心跳 10 秒可能触发重启。

## 设备与文件

```javascript
const d = deviceBridge.resolve()
const positions = Object.fromEntries(d.meta.joints.map(name => [name, d.joint(name)[0]]))
workspace.write('recordings/pose.json', JSON.stringify(positions, null, 2))
return {id: d.id, time: d.sampleTime, positions}
```

- `deviceBridge.environment` 为 sim 或 real。`deviceBridge.resolve(id)` 默认使用本次执行选中的设备，显式 ID 必须存在。`d.joint(name)` 返回位置、速度和力矩，`d.cameraInfo` 列出机载相机。REAL 的 `d.deviceInfo()` 和 `d.deviceSnapshot()` 分别提供关节顺序与反馈。
- `await d.jointConfig()` 读取本次 RUN 的配置。`await d.jointConfig({joints, kp, kd, mode, compensation_source, transition})` 按关节名数组更新，增益接受标量或等长数组。脚本结束后配置继续生效。用 `await d.jointConfig({joints, reset:true, target:'measured', transition:0.4})` 按当前实测位置恢复默认配置。
- 周期控制用 `const {id} = await d.start(dt, true, null, [], true, joints)`，dt 单位为秒。用 `d.control(command)` 提交按模型关节顺序排列的五段数值向量（kp、kd、目标位置、目标速度、前馈力矩），`await d.cycle(false)` 等待下一周期，在 finally 中 `await d.stop(id)`。
- `args` 接收页面传入的结构化参数。`signal` 是本次执行的 AbortSignal。通过 `workspace.write(path, textOrUint8Array)` 暂存项目相对路径的文本或二进制内容。脚本成功时整批写入，失败或中止时丢弃。文件对后续 Python 和 Agent 可见，刷新前请导出。
- 以下示例使用空闲 SIM 的 MuJoCo 上下文。在 REAL 或仿真控制被占用时 `runtime` 为空，使用设备接口读取和控制。

## MuJoCo 版本

Lite 使用 `@mujoco/mujoco@4.2.0` 默认单线程 WASM。当前引擎报告 `mj.mj_versionString() === "4.2.0"` 和 `mj.mj_version() === 4002000`。不同部署可用下方代码核对。

| 参考 | 内容 |
| --- | --- |
| [官方 JS 绑定说明](https://github.com/google-deepmind/mujoco/blob/4.2.0/wasm/README.md) · [4.2.0 类型声明](https://cdn.jsdelivr.net/npm/@mujoco/mujoco@4.2.0/mujoco.d.ts) | 导出名、参数、枚举、缓冲区与内存管理。Lite 仓库安装后对应 `node_modules/@mujoco/mujoco/mujoco.d.ts` |
| [结构与枚举](https://mujoco.readthedocs.io/en/4.2.0/APIreference/APItypes.html) · [函数](https://mujoco.readthedocs.io/en/4.2.0/APIreference/APIfunctions.html) | C API 字段含义、维度和计算语义。JS 签名及可用范围以绑定为准 |

```js
return {
  version: mj.mj_versionString(), number: mj.mj_version(),
  fields: Object.keys(runtime), meta: Object.keys(runtime.meta),
  robots: runtime.instances?.map(r => r.id) ?? [],
  exports: Object.keys(extension)
}
```

## runtime

仿真上下文还提供 `runtime, mj, model, data, extension, console`。其中 `mj` 是已加载的 WASM 模块。`model`、`data`、`extension` 分别与 `runtime` 上的同名字段引用相同。局部变量只活到本次调用结束。

**所有项目的四个字段**

| 字段 | 类型及含义 |
| --- | --- |
| `model` | `mj.MjModel`，当前已编译的整个世界 |
| `data` | `mj.MjData`，与该模型配套的实时状态和计算结果 |
| `meta` | 对象，场景元数据或精简场景描述，见下节 |
| `extension` | 当前物理模块的导出对象，无模块时为空对象 |

**完整上下文**用于 `workcell` 和含 `scene/scripts/physics.js` 的 `dynamics`。下表列出框架创建或后续写入的其余字段。同一世界的物理钩子和多次调用共享该对象。其他项目每次调用临时组装上面四个字段，给临时对象新增的属性不会保留，底层模型与状态仍共享。

| 字段 | 类型、初值与更新时机 |
| --- | --- |
| `instances` | 机器人描述数组，按配置顺序，可为空。见[机器人实例](#机器人实例) |
| `resources` | `scene/models/` 下直接存放的 JSON 文件解析结果，排除 `robot.json`。键为不含扩展名的文件名，如 `poses` |
| `name` | 环境的 `scene` 名，可能与当前项目 ID 不同 |
| `rate`、`layout`、`stable` | 初值分别为数字 1、0 和含 5 个 NaN 的数组。具体用途由例程决定，改 `rate` 不会配置 Worker 时钟 |
| `hands` | 与 `meta.hand_a` 同形的二维数值数组。初值全零，每个物理步开始时按执行器 ID 从 `data.ctrl` 采样 |
| `targets` | `meta.targets` 的深拷贝，可能为 `undefined`。与控制器维护的实时目标分开 |
| `skin` | 仅 workcell，蒙皮缓存数组，每项含 `size` 和 `bones`。绑定后移除 `meta.skin` |
| `paused`、`robotStatus` | 发布帧时写入的暂停标志和 `{robot, robots}`。其中 `robot` 为选中机器人状态，`robots` 按 ID 索引。状态含 `state, phase, task, elapsed, hz, error`，经过时间用秒。首帧前可缺省 |

例程可以另加私有字段。例如 C02 的 `deskSeed`、`reference`、`settled`（物体 ID 到稳定起始仿真时间的 Map）由其物理脚本维护。其他例程可完全没有这些字段。

## 元数据

完整上下文的 `runtime.meta` 从 `scene/models/robot.json` 深拷贝而来。模型装配后按当前名称与关节布局重映射，再执行扩展绑定。下面各组按项目出现。模型变更后地址和数量均可能变化。

| 字段 | 含义 |
| --- | --- |
| `name, robotName, grippers` | 源场景名、机器人名与默认夹爪配置。实际装配以各实例和 `gripperSides` 为准 |
| `gains, joint_targets, torque_limits, servo_velocity_feedforward` | 工位关节控制参数，含增益、目标配置、力矩限制和速度前馈系数。实例使用的顺序见 `instances` |
| `hand_limits, hand_commands, wrist_offsets, head_position` | 工位末端控制范围、初始指令、腕部偏移及头部位置。多机或更换末端后按实例读取 |
| `dt`、`initial` | 绑定时的物理步长（秒），以及按 `data` 字段名组织的初值。重置时展平一层，长度匹配才写入，如 `qpos`、`qvel` |
| `objects`、`object_q`、`object_v` | 可重置物体的 body ID，及待恢复的全局位置、速度地址列表。一个自由关节分别占 7 和 6 个槽位 |
| `controlled_q`、`driven_q`、`driven_v`、`servo_a` | 工位控制或驱动相关的 qpos 地址、DOF 地址和执行器 ID。多机映射见各实例 |
| `wrists`、`gripperSides`、`hand_a`、`hand_q` | 通过扩展筛选的工具按实例、左、右依次排列。每侧对应腕部 body ID、是否夹爪、执行器 ID 数组、qpos 地址数组 |
| `targets`、`ikOrigin`、`ik_body_pos` | 例程目标与可选遥操逆运动学模型的基座原点、刚体位置，单位 m |
| `visualBodies`、`visualGeoms`、`sharedGeoms` | 旧视觉索引到当前 body、geom ID 的映射及共享几何 ID 集合。移除对象可能留下无效项 |
| `render_bodies`、`renderCount`、`staticGeoms`、`removedBodies` | 渲染映射和数量、静态几何变化、缺失刚体名。工作区重映射后 body 与渲染序号对齐 |
| `motion_eq`、`collision_meta` | 运动约束的 equality ID 和碰撞辅助数据，如按 geom ID 标记机器人几何的 `robot` |
| 例程绑定 | `bindings` 中的字段解析到顶层。例如 C02 的 `desk[key]` 有 `id, q, v, target`，`supports` 记录承托刚体 ID |

`{"$mj":"qpos","name":"…"}` 取命名关节的位置首地址，`dof` 取速度首地址。`body, joint, geom, site, pair, equality, actuator` 返回各自类别的 ID。`contact` 按刚体名和 `contype` 解析唯一 geom ID。绑定完成后 `bindings`、旧 `layout` 和 `collision_masks` 不再作为查询入口。

**精简上下文**的 `runtime.meta` 含 `dt`、`visualBodies`、按 body ID 标记本体或祖先是否可动的 `movable`、场景对象列表 `sceneObjects`、引擎配置 `simulation`（步长、重力、求解器、积分器等）、`render_bodies` 和 `robots`（含身份、型号和相机名的实例描述）。完整上下文另有供界面使用的场景描述，界面字段未必存在于物理扩展的 `meta`。

## 机器人实例

`runtime.instances` 中的每个元素描述一台机器人在当前复合模型中的位置。按配置 `id` 查找，当前选择可从 `inspect_environment` 核对。实例保存绑定信息，实时反馈来自 `data`。数组下标和 MuJoCo ID 均从 0 起。

| 字段 | 含义 |
| --- | --- |
| `id, robot, robotName, mode` | 实例名前缀、型号、显示名和实例模式。模型内通常以 `id/` 开头 |
| `effector, tools, color, wrist_offsets, end_effector` | 末端配置、工具、配色、腕部偏移及 SDK 末端类型（`gripper`、`wuji_hand2` 或 null）。可选配置可能缺省 |
| `nq, nv, dt, base` | 整个模型的位置和速度维数、步长（秒）、该实例 `base_link` 的 body ID |
| `joints[i], qadr[i], dofs[i]` | 第 i 个受控单轴关节的局部名称、全局 qpos 地址、全局 qvel 地址。末端和独立升降另列 |
| `groups` | 组名到本地 `i` 数组的映射。组内元素再经 `qadr` 或 `dofs` 取地址 |
| `home, lower, upper, gains, torque_limits, joint_targets, speed` | 初始位置、关节范围、控制增益、力矩范围、控制目标配置和工位速度配置。按机型提供，范围是否生效取决于限制标志 |
| `lift` | 无独立升降时为 null，否则含配置与 `home`、`qadr`（高度，m）、`actuator`（执行器 ID） |
| `hand_a[s][k], hand_q[s][k], hand_limits[s][k]` | 侧 s（0 左、1 右）的第 k 个末端执行器 ID、对应 qpos 地址和控制范围 [min,max]。空侧可无元素。`handHome` 为两侧展平的初值 |
| `feedback` | `{name,q,slide}[]`，反馈关节局部名、qpos 地址、是否为移动关节。顺序按模型遍历，包含可反馈末端 |
| `wrists, sites` | 左右腕 body ID，以及局部 site 名到 ID 的映射。`left_wrist=-1`、`right_wrist=-2` 是 Lite 虚拟腕部标记，不能作为 MuJoCo 数组下标 |
| `cameras, cameraMounts` | 按名称记录相机 ID、分辨率及视场参数。安装位姿按左腕、右腕、头部排列，头部仅有广角镜头。缺失位可为空 |
| `targets, head_position` | 有对应姿态配置的非独立升降实例可提供初始目标与头部位置 |

读取全部机器人的首个受控关节和独立升降高度，无机器人时返回空数组。

```js
return (runtime.instances ?? []).map(r => ({
  id: r.id,
  joint: r.joints[0],
  position: data.qpos[r.qadr[0]],
  velocity: data.qvel[r.dofs[0]],
  lift_m: r.lift ? data.qpos[r.lift.qadr] : null
}))
```

## 模型与状态

Lite 世界坐标为右手系，Z 向上。以下使用 m、kg、s、rad，四元数顺序为 **w,x,y,z**。多维字段按行展平，宽度 w 的第 i 行范围为 `[w*i, w*(i+1))`。各类 ID、位置地址、速度地址分别编号。

`mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, name)` 返回 body ID，未找到为 -1。反查用 `mj.mj_id2name(model, type, id)`，匿名对象可能无名。枚举取 `.value`。下面使用第一个具有关节的刚体示范索引链。

```js
const b = model.body_jntnum.findIndex(n => n > 0)
if (b < 0) return null
const j = model.body_jntadr[b]
const q = model.jnt_qposadr[j], v = model.jnt_dofadr[j]
const kind = model.jnt_type[j]
return {
  body: mj.mj_id2name(model, mj.mjtObj.mjOBJ_BODY.value, b),
  b, j, q, v, kind,
  xyz: data.xpos.slice(3*b, 3*b+3),
  position: data.qpos.slice(q, q+[7,4,1,1][kind]),
  velocity: data.qvel.slice(v, v+[6,3,1,1][kind])
}
```

| `jnt_type[j]` | 从 `jnt_qposadr[j]` 起 | 从 `jnt_dofadr[j]` 起 |
| --- | --- | --- |
| 0 free | 7，世界位置 xyz 和单位四元数 | 6，世界线速度 m/s 和局部角速度 rad/s |
| 1 ball | 4，单位四元数 | 3，角速度 rad/s |
| 2 slide | 1，位移 m | 1，线速度 m/s |
| 3 hinge | 1，角度 rad | 1，角速度 rad/s |

### model · MjModel

| 字段 | JS 类型 | 索引、形状和单位 |
| --- | --- | --- |
| `nbody, njnt, ngeom, nsite, ncam, nsensor` | number | 刚体（含 world 0）、关节、几何、站点、相机、传感器数量 |
| `nq, nv, nu, na, nsensordata` | number | 位置、速度、控制输入、激活状态、传感器标量维数 |
| `opt.timestep, opt.gravity` | number、Float64Array | 步长 s、世界重力向量 m/s²。临时 opt 包装需释放 |
| `body_parentid, body_jntadr, body_jntnum, body_geomadr, body_geomnum` | Int32Array | 每个 body 的父 ID、直属关节和几何的起点与数量。空段先检查数量 |
| `body_mass, body_pos, body_quat` | Float64Array | 每刚体 1、3、4 项。质量 kg，相对父级的模型位置 m 和朝向 |
| `jnt_bodyid, jnt_type, jnt_qposadr, jnt_dofadr` | Int32Array | 每个关节所属 body、类型、两个状态首地址 |
| `qpos0, jnt_range` | Float64Array | 模型参考位置（nq）和每关节 2 项范围，单位由关节类型决定 |
| `jnt_limited, actuator_ctrllimited` | Uint8Array | 每个关节或执行器一项，非零表示限制启用 |
| `geom_bodyid, geom_type, site_bodyid` | Int32Array | geom 的 body ID、形状枚举，site 的 body ID |
| `geom_size, geom_friction` | Float64Array | 每 geom 3 项。尺寸依形状而定，box 为半长 m。摩擦依次为滑动、扭转、滚动系数 |
| `geom_rgba` | Float32Array | 每 geom 4 个 0–1 分量。Lite 的独立 glTF 材质可另有来源 |
| `actuator_trntype, actuator_trnid` | Int32Array | 每执行器 1 个传动类型和 2 个目标 ID。仅对应关节传动时可把首项解释为关节 ID |
| `actuator_ctrlrange, actuator_forcerange` | Float64Array | 每执行器 2 项，分别为输入和输出范围，单位由驱动和传动定义 |
| `sensor_adr, sensor_dim` | Int32Array | 按传感器 ID 取 `sensordata` 的起点和长度 |

### data · MjData

| 字段 | JS 类型 | 索引、形状和单位 |
| --- | --- | --- |
| `time, ncon` | number | 仿真秒数、当前接触条数 |
| `qpos, qvel` | Float64Array | 长度 nq、nv，按关节表取值。含四元数时两者长度不同 |
| `qacc, qacc_warmstart` | Float64Array | 各 nv 项，广义加速度及求解器热启动值，m/s² 或 rad/s² |
| `ctrl, act, actuator_force` | Float64Array | 长度 nu、na、nu。输入和输出按执行器 ID，激活状态独立编号。输入可为位置、速度或力等 |
| `qfrc_applied, qfrc_actuator, qfrc_bias` | Float64Array | 各 nv 项，按 DOF 的外加力、驱动力和偏置力，N 或 N·m |
| `xfrc_applied` | Float64Array | 每 body 6 项，世界系力 xyz（N）与力矩 xyz（N·m） |
| `xpos, xquat, xmat, xipos` | Float64Array | 每 body 3、4、9、3 项，世界系刚体原点、朝向、行主序旋转矩阵和质心位置 |
| `geom_xpos, geom_xmat, site_xpos, site_xmat` | Float64Array | 按 geom 或 site ID，世界位置 3 项、旋转矩阵 9 项 |
| `sensordata` | Float64Array | 长度 nsensordata，单位、坐标系和更新时机由传感器决定 |
| `contact` | WASM 列表包装 | 当前接触按 `get(i)` 读取，索引只在当前接触列表有效 |

`qpos`、`qvel` 等为实时视图。写入后若本次函数内要读取新位姿、接触或传感器，需在读取前调用 `mj.mj_forward(model,data)`。Worker 在函数结果已序列化后还会做一次 forward 并发布帧，包括普通脚本报错时。forward 不推进时间。直接调用 `mj.mj_step` 会推进 MuJoCo，但会跳过 Lite 的机器人控制、例程钩子和时钟调度。

## 接触

接触位置为世界坐标（m），`dist` 为有符号间距（m），负值表示穿透。接触记录可以有间隙，不能仅凭条数认定物件已受力或静止。例子只取第一条。涉及 flex 时某一侧的 geom ID 可能为负。

```js
if (!data.ncon) return null
const list = data.contact
try {
  const c = list.get(0)
  try {
    const geoms = [c.geom1, c.geom2]
    return {
      geoms, bodies: geoms.map(g => g >= 0 ? model.geom_bodyid[g] : null),
      distance_m: c.dist, point_m: c.pos.slice()
    }
  } finally { c.delete() }
} finally { list.delete() }
```

## 物理扩展

`extension` 对应活动项目 `scene/scripts/physics.js` 的模块导出，含该文件显式再导出的函数。模块内部的局部变量和未导出的函数不可通过它访问。页面 `scene/scripts/index.js` 的 `sceneCommand`、`observe` 和绘制脚本 `scene/scripts/visual.js` 都在其他上下文中。可通过 `read_file` 对照当前项目文件与只读模板 [C02 物理脚本](../../scenes/C02_desk_tidy/scripts/physics.js)、[面板](../../scenes/C02_desk_tidy/scripts/index.js)、[布局算法](../../scenes/C02_desk_tidy/scripts/layout.js)。共享代码位于 `/examples/shared/`。

以下均为可选入口，`r` 表示当前完整 runtime。实际可用函数由项目导出决定。直接调用会跳过框架外围处理，也可能改变扩展自身状态。

| 阶段 | 调用与效果 |
| --- | --- |
| 绑定 | `supportsTool(instance)` 返回 false 时将该实例排除出工具列表。`bind(meta, indices, tools, scoped, model)` 可修改绑定。indices 包含 body、geom、q、v 索引映射。tools 为带 `body(name)`、`fingers(tips)` 辅助函数的实例副本。`scoped(refs,id)` 给引用加实例前缀 |
| 建立世界 | 等待 `initialize(r, downloads)` 完成。随后框架重置世界并初始化控制器。初始化时不能依赖已发布的帧状态 |
| 重置 | `reset(r, objectsOnly, initial)` 后执行 forward，再调用 `resetAfter(r)`。工作区创建与常规重置均使用默认 initial=false。仅重置物体时 objectsOnly=true |
| 控制 | `message(r, msg)` 处理例程消息。`resetMotion(r)` 在选中机器人重置动作时调用。`input(r, input)` 可处理未由框架消费的遥操输入 |
| 物理步 | Lite 更新机器人后调用 `beforeStep(r)`，执行 mj_step。有 `step(r)` 时先更新 mj_kinematics 再调用它。常规批次结束时 forward，然后 `afterSteps(r)`、`control(r, elapsed)`，elapsed 为该批仿真秒数 |
| 发布帧 | `snapshot(r, poses)` 可返回附加状态，workcell 还传 buffers、type。`status(r, out)` 可修改 out 或返回需合并的字段。workcell 还有 `sceneRevision(status)` 和 `field(r, buffer)` |
| 迁移与释放 | 保留状态并更换模型时可调用 `transfer(source, target)`，参数是旧、新 runtime。`checkpoint(r)` 返回可克隆状态，保存值非空时由 `restore(r, state)` 还原。替换世界时调用旧扩展的 `dispose(r)` |

例如 C02 的 [scene_command](scene.md#例程指令) 输入 `{"action":"clutter","seed":42}` 经页面模块变成 `{type:"desk-layout",seed:42,reference:false,cluttered:true}`，由物理模块的 `message` 处理。其 `status` 会更新稳定计时，整理数在静止 0.35 仿真秒后才计入。已发布结果可读 `inspect_environment().simulation`。下面的查询直接取出手账位置。函数返回后发布帧时仍会执行计分钩子。

```js
const item = runtime.meta.desk?.journal_1
if (!item) return null
return {
  seed: runtime.deskSeed, reference: runtime.reference,
  body: item.id, pose: data.qpos.slice(item.q, item.q+7),
  velocity: data.qvel.slice(item.v, item.v+6), target: item.target
}
```

## 生命周期与所有权

- Worker 持有 `mj`、`model`、`data`、`runtime`、扩展和控制器。不要释放或替换这些对象。模型的拓扑、尺寸、引用关系由编译器建立，直接改字段可能令内部缓存失效。修改模型源文件并重编译才能可靠改变结构。
- 数值数组通常指向 WASM 内存。`subarray()` 共享存储，`slice()` 复制。跨内存增长、模型切换或重启后旧视图可能失效。读取临时包装对象（如 `model.opt`、`data.contact` 和列表元素）及自行创建的 `new mj.MjData(model)`、`new mj.DoubleBuffer(n)` 需用 `finally` 各释放一次。绑定的数值缓冲区用 `GetView()` 获取视图，释放前可用 `slice()` 复制。TypedArray 无需 delete。
- JS 修改内存不会回写项目文件。若要复现模型、绑定、初始状态和钩子，来源分别是项目 MJCF、`scene/models/robot.json` 及 `scene/scripts/physics.js` 等文件。

| 事件 | 保留与失效 |
| --- | --- |
| 下一次调用或物理步 | 同一世界继续使用当前状态。控制器可覆盖 `ctrl` 和外力输入，forward 或物理步重算派生量。完整 runtime 的私有属性由扩展管理 |
| 仅重置物体 | 标准路径按 `object_q` 恢复初始位置，按 `object_v` 清零速度和热启动，再运行重置钩子。例程也可定义专用消息 |
| `simulation(action="reset")` | 同一模型执行 mj_resetData，完整世界覆盖初值并执行重置钩子，重新初始化机器人。模型参数和未被覆盖的私有字段可能保留。例如 C02 保留种子，退出参考摆放并重建稳定计时 |
| `simulation` 的 save / restore | 在同一模型内按 key 保存与恢复 `mjSTATE_INTEGRATION`、`eq_data`、`eq_solref`、`actuator_biasprm`、控制器、选择与遥操状态，以及扩展明确保存的内容。任意模型修改、私有字段、Python 变量均无完整快照保证。C02 未导出 checkpoint，保存位姿不能单独保证恢复对应的种子标签 |
| 模型重编译 | 新建 model、data、绑定和实例，清空命名检查点，释放旧句柄。仅保留模式会迁移匹配关节、控制器和扩展明确转移的状态 |
| `scene(action="reload")` | 与顶栏「重置」相同。保留项目文件和聊天，替换仿真 Worker、MuJoCo 实例和 Python 环境。未修改的[渲染和首页模块](scene.md#视觉扩展和重置)保留并接收重置信号。重新查询当前 ID、字段和工具 |
| 超时或刷新 | 超时重启尝试恢复上次检查点，未存入其中的写入可能丢失。页面刷新会销毁内存对象并更换本地桥接 tab ID，不能依赖 Worker 检查点跨页面恢复 |

更多工具见 [SIM 观察和实验](simulation.md)，工程文件与加载规则见 [场景](scene.md)。
