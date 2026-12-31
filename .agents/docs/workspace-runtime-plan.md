# 例程工作区与运行时

[开发手册](../../AGENTS.md) · [新增例程](new-scene.md) · [Notebook 和 SDK](notebook-sdk.md)

## 例程包

A、B、C 使用同一工作台。D 实验室、XR 录制和演示播放有独立入口。W 组来自新建和导入，使用相同的工作区。切换例程新开聊天。
参阅[工坊创作与发布](../../src/create/docs/workshop.md)。

目录读取每个内置例程的 `src/scenes/<ID>/playground.json`。
首次打开时，[安装器](../../src/workspace/bundle.js) 合并该例程的双语首页、当前语言 Notebook、脚本、原生网格及已发布资源。此后工作区和导入 ZIP 是运行时的文件来源。
内置目录 ID 只标记当前工作区所在的槽位。导入不改写部署文件。内置例程单独保留本机的 [RUA 能力和模型描述](../../src/create/docs/formats/playground.md#rua-能力)。刷新会丢失其他工作区修改和聊天，离开前导出 ZIP。

目录结构、机器人装配、脚本绑定与配置字段见 [例程包格式](../../src/create/docs/formats/playground.md)。

- 执行器切换按名称迁移关节、道具状态和时钟并更新相机及渲染绑定。工作区、聊天和 Python 保持。修改主模型、脚本、相机或配置后重置场景，应用修改时会重建运行时。重置工作区会回到初始或导入时的文件版本。
- 在 world.xml 按 body 名定位物理对象，在 robot.json 查看关节、初始姿态和绑定，在 scene.gltf 搜索同名节点，沿 mesh、accessor、bufferView 查找实际网格。
  同一例程的两种执行器共享私有网格缓冲区，glTF 使用 EXT_meshopt_compression 记录每段数据的位置。camera.json 控制观察视角。
  直接增删或重排原模型部件需同步修改绑定与视觉资源。优先将新增道具放到 objects.xml，预览和应用时自动生成对应画面。使用具名 body、米、弧度、四元数 wxyz 和半尺寸。附加约束只引用附加对象。

在普通 SIM 聊天中调用 `scene` 的 `reload` 操作或点击顶部重置。重置期间保留宿主栏位、编辑器和原场景画面。先检查输入，再停旧 Worker 并启动新 Worker。首帧、视觉和需要替换的面板就绪后一起接管。准备失败时释放候选资源，已断开的仿真用原配置重新启动。可复用静态下载、未运行过脚本的 MJB 和解码模板，动态对象按例程重建。细粒度仿真重置由 `simulation(action="reset")` 提供。
工作区首帧只准备遥操作所需的关节模型。启用遥操作或 SDK 首次求解时才加载 ONNX 推理，二者共享推理会话并独立维护关节缓冲。工作区与 Agent 各自首次运行 Python 时挂载当时的文件，后续只同步增量。
重载保留聊天与当前轮次，后续工具会等待新场景和启动单元完成。重建后 Python 内存会清空，请把需要保留的数据写进工作区。配置检查出错时，修正文件后再次重载。
有 Python 任务正在执行或机器人被任务占用时，先结束相关任务再重建世界。切换其他例程或切换后端会结束所有轮次。

## 文件交付

见 [Agent 使用参考](../../src/create/docs/workspace.md#文件交付)。

## 编辑和复用几何

见 [Agent 使用参考](../../src/create/docs/scene.md#编辑和复用几何)。

## 摄像机节点

见[相机配置与示例](../../src/create/docs/cameras.md#摄像机节点)和[设备与录制开发](devices.md#摄像机节点与浮窗)。

## 为 RUA 授权物体几何

见 [Agent 使用参考](../../src/create/docs/scene.md#为-rua-授权物体几何)。

## 加载与生命周期

- [配置解析](../../src/workspace/config.js) 从同一份配置派生工位键、机器人布局、遥操、真机和运行环境。
  [文件状态](../../src/workspace/store.js) 保存当前页面内的项目差异，聊天记录由 [会话模块](../../src/create/storage.js) 管理。
- 同一例程并发打开时共享安装任务，完成或失败后释放任务。切换到首个支持遥操的桌面例程时才初始化输入模块。播放当前例程的演示可直接读取活动工作区。播放时收起左右侧栏和顶栏，按演示栏的实际宽度取景。
  退出时先移除演示栏，工作区挂载完成再显示右栏。
- 修改内置资源后重新构建，部署 URL 使用内容版本。共享模型通过只读挂载访问。Agent 列出资料目录时仅读取索引，读取文件时按路径加载。全目录搜索和 Shell 需要实体文件，会读取对应目录的内容。

## 实验室

D01 动作生成和 D03 视频模仿通过 playground.json 的 lab 入口载入各自的 index.js。
两者共享创作侧栏、工作区、聊天、NumPy 执行环境及动作精修技能，保留专用播放器，共用 SDK 控制会话。两者均使用双 Wuji Hand 2。旧夹爪动作在读取时转换为手指关节。顶栏显示当前动作或视频进度，未载入和重置后显示 `--:--`。
空闲预览采样框架的 [OS 桌面呼吸](../../src/simulation/idle.js)，不覆盖选中的时间轴，不向真机发送预览帧。

D03 初始化只取首段。其余示例由列表选择或 show_motion 按需下载。
拍摄和导入也写入 `videos/<id>/` 下的 metadata.json、source.*、motion.npz，可有 poster.webp。
动作与 D01 共享 joint_pos、joint_names、fps 等 NumPy 字段，D03 还保留 projected、projected_hands。
精修必须保留关节顺序、帧率、时长和骨架对齐，保存后重新选取片段读取新轨迹。

创意工坊导入普通项目，不能通过声明 lab 选择内置代码。

## 首页和脚本

页面结构、公共 CSS、图标、跳转和示例见[编写例程首页](../../src/create/docs/scene-home.md)。

工作区的 `scene/` 只放模型、资源、首页、场景标准扩展和遥操演示。按需在根目录并列提供 `notebooks/`、`panels/`、`tasks/`。场景重载、导出和导入均保留这些路径。只有场景标准脚本放在 `scene/scripts/`。
[工作区面板](../../src/create/docs/formats/playground.md#工作区面板)由例程自带 HTML、CSS 和浏览器脚本组成。首项默认打开。面板、工作区、全局 Agent 和 LocalBridge 共用 Worker 脚本执行和控制会话。面板流程和设备逻辑留在例程内。

[例程首页](../../src/ui/home.js) 渲染经清理的 HTML。参考[扩展脚本与动态控件](../../src/create/docs/scene.md#首页和脚本)、[渲染器](../../src/rendering/stage.js)和[保温瓶示例](../../src/scenes/A10_thermos_filling/scripts/physics.js)。

自定义 SIM 操作由例程在 `scene/scripts/index.js` 导出 [sceneCommand](../../src/create/docs/scene.md#例程指令)。面板和全局 Agent、本地桥接的 `scene_command` 共用参数语义和物理消息。状态从帧读取，公共工具不访问 DOM 或按例程 ID 分支。参考 [C02](../../src/scenes/C02_desk_tidy/scripts/index.js)。

[模块加载器](../../src/workspace/modules.js) 支持相对路径静态导入、再导出、three、jolt-physics/wasm 和已注册的公共模块。
每个 import 单独起行，避免循环依赖。用 `import { asset } from '@lite/assets'` 获取 scene/assets 中的本地资源 URL。
共享模块包括 `@lite/shared/status-panel.js`、`@lite/shared/barcode/`、`@lite/shared/liquid/`、`@lite/shared/parcel-pose.js`、`@lite/shared/display-palette.js` 及 [公共索引](shared-resources.md) 中的控件。
加载器按需建立链接，项目销毁时释放。工作区脚本在隔离的 iframe 或其 Worker 内运行，默认禁止任意网络访问。存在 scene/scripts/visual.js 时，工作区在独立 iframe 内运行渲染核心和原生 Three.js。场景树、渲染器及回调留在各自环境。Agent 直接写入或修订的场景 JS、CSS 在重载时按文件路径和当前内容自动放行。
手动修改或直接通过网页下载、文件复制、归档解压工具引入的改动仍需确认。导入第三方例程时保留风险提示。例程可修改自身状态和项目数据，仍需审查第三方代码。

内置脚本直接使用工作区支持的静态导入。私有模块使用相对路径，公共模块使用 `@lite/`。安装器原样复制源码。WebXR、录制和移动预览按需读取同一组脚本，通过同一个加载器链接。
共享工位只决定模型文件的位置，扩展仍属于当前例程。

### 场景坐标与视角

见 [场景坐标与视角](../../src/create/docs/scene.md#场景坐标与视角)。

### 模型引用

将需要引用 MuJoCo 对象的扩展数据写入工位的 `robot.json` 的 `bindings`。
例如 `{"task":{"pad":{"$mj":"geom","name":"objects/pad"}}}` 会在编译后将几何体当前编号写入 `runtime.meta.task.pad`。
可引用 body、joint、geom、site、actuator、pair 和 equality。使用关节名与 `qpos` 或 `dof` 取得位置或速度起始地址。
优先给接触几何体命名，匿名接触面只能通过 `contact`、刚体名与该刚体内唯一的 `contype` 组合引用。缺失或歧义会在加载时报告。

[导出助手](../../src/scenes/shared/build/references.py) 生成的 `layout` 记录原始布局。
[加载器](../../src/simulation/references.js) 在启动时重排初值、控制索引、碰撞掩码和渲染刚体映射。
改变关节类型、删除依赖对象或调整同一刚体内的匿名几何体顺序时，需要同步检查并重新生成相关数据。

## SIM 和交接

[机器人状态](../../src/simulation/robot.js) 在加载、重置和切回 SIM 时进入 IDLE，循环播放 OS 桌面呼吸。每台机器人同时只接受一个控制方，包括工作区、Agent、LocalBridge、RUA 和遥操。
读取状态、观测和预演不申请控制权。首次写入从当前姿态进入 RUN。顶栏有控制方时只显示控制方名称。执行完成后自动释放，点击断开按钮可提前结束当前执行。机器人继续显示 RUN · Playground，保留目标和关节配置，允许下一次执行接管。三轴移动仍可调整自由物体。退出应用时回到 IDLE，从当前姿态平滑恢复呼吸动作。
IDLE 时可重新申请控制，或从「系统状态」缓停至 STBY。顶栏「遥操」作用于当前选中的机器人。键鼠和摄像头手势在选中方式时申请控制权，手机与头显在连接成功时申请。
切换到聊天或工作区时保持遥操。点击「结束遥操」、断开设备、切换机器人或重置场景时释放。SIM 沿用 OS 的 5 秒三次关节插值与末端混合曲线，不增加中间姿态或轨迹偏移。
该插值不感知工作区物体，无法保证避开工具和道具。真机仍由 OS 管理过渡。故障显示 FAULT。遥操演示直接读取录制，无需取得 SIM 任务。播放期间只挂载播放器，状态面板来自录制所属工作区。
保留原侧栏直到目标页面接管，直接打开演示链接时退出走工作区初始加载。

[交互屏](../../src/ui/hmi/screen.js) 沿用 HMI 的点阵、字体、状态色和列波动画。首页随任务伸缩，运行时显示应用、计时、停止和详情。顶栏提供重置。
支持两种执行器的机型可在交互屏首页切换夹爪和 Hand 2。REAL 隐藏模拟交互屏和 Lite 遥操。

- 点「系统状态」直接查看应用、待命操作和设备读数。顶部状态条只显示机器人 ID、机型、执行器、相机数量和 SIM 标识。IDLE 时点「退出待命」查看待机姿态与时长，点「确认退出」后进入 BUSY 缓停。
  5 秒内按七次曲线撤去关节刚度、重力补偿和末端驱动，保留阻尼至缓停结束。STBY 时上身和末端失能，物理世界继续运行，独立升降柱保持高度。
  点「进入待命」后进入 BUSY 缓启，从实测姿态按三次曲线回到 OS 桌面呼吸循环首帧。有腰部与双臂时先启腰部 5 秒，再启双臂及末端 2.5 秒，随后进入 IDLE。以上时间均为仿真秒。
  BUSY 和 STBY 不接收 SDK 或遥操接管。任务发生变更时撤销旧确认。
- 业务阶段、控制来源与异常来自 SIM。控制频率按仿真时间计算，SDK 运行时使用请求周期，其余使用模型控制步长。模拟通道按左右臂组显示，不能用作物理总线诊断。
- 展开相机后选择画面。关节角、夹爪或灵巧手、升降柱和机型按模型显示。离开预览或收起读数后释放订阅。有运行任务或处于 BUSY 时，交互屏和机器人编辑器都禁止切换执行器。

[SIM 关节增益](../../resources/models/gains.py) 按轴定义，由模型导出器写入工作区 robot.json 的 gains，单位为 N·m/rad 和 N·m·s/rad。
SIM 的位置控制和默认 MIT 指令共用这组参数，显式 MIT 参数仍由调用者指定。REAL 使用设备参数。
待命数据 [idle.npz](../../src/simulation/idle.npz) 原样复制自 OS 的 apps/data/semi_lv1/generated/breathing_desk_semi_metalbrew_lv1.npz，随仿真模型加载。
使用文件标记的循环区间 [600, 4200)，以 100 Hz 原始采样按模型步长插值，周期 36 秒。只控制模型具备的关节和当前末端。

## REAL 接口与待联调项

见 [Agent 使用参考](../../src/create/docs/devices.md)。

- 绑定真实设备时，使用设备身份和可信的机型、关节与标定配置。用户编辑的 SIM 关节顺序、动力学参数、home 及相机位置不能直接替代真实设备参数。
- 保持主线程掌握设备会话。连接、读反馈、写控制分开。保留当前只读、询问和授权模式。项目包、HTML、Worker 和 Agent 文本都不能自行授予控制权。
- 导入、打开、重置、下载和恢复项目不执行真机动作。切换项目、设备或后端时清除旧授权和旧命令。真机动作只经用户选择的 REAL 连接及现有权限流程。取消、断开和错误中断必须释放会话。
