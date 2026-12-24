# 设备与录制开发

[返回 AGENTS.md](../../AGENTS.md) · [Notebook 与 SDK](notebook-sdk.md) · [头部双目相机参考](head-stereo-camera.md)

## 多设备连接

普通工作区在顶栏切到「真机」或在「机器人」列表连接设备。配对成功后进入 REAL。真机按本页连接顺序获得 `R1`、`R2` 等代号，断线即移除，重连获得新代号。连接不写入工作区。
通过列表、RUA 会话或普通 Agent 选择机器人会切到对应环境。REAL 下仿真场景透明静止，隐藏遥操和模拟交互屏。

Gateway 同时只接受一个 Playground 连接。切回 SIM 或切换例程时结束当前控制任务，保留本页已配对的设备和代号。新例程默认使用 SIM，手动选择 REAL 后才会为新工作区建立设备通道。
控制权限和任务不跨例程继承。刷新、关闭页面或主动断开时释放连接。可控制的连接握手时，机端若尚未启动应用，自动自检并进入桌前呼吸 IDLE。连接本身不会使机器人进入 RUN。工作区、Agent 和 RUA 可以分别占用不同真机，机端统一使用 Playground App。
Notebook、RUA、D 系列和独立动作通道都只下发位置目标。机端以 `qd` 模式和 `command` 数据源执行本体补偿，估算速度只用于补偿，MIT 目标速度始终为 0 rad/s。夹爪和灵巧手按各自的目标角执行。
执行器由机端启动参数 `--eef gripper`（默认）、`--eef wuji2` 或 `--eef none` 决定。
左右不同可用 `--eef gripper,wuji2` 指定左夹爪、右 Hand 2。SDK 任务一次只控制一种执行器，混装时按侧选择工具。D01/D03 单独使用动作通道。
两种通道互不复用，切换时保留原连接。可在动作例程的连接面板断开指定 SDK 设备，或通过动作会话的断开按钮释放设备，再用另一通道配对。

用 `Robot(instance="R1")` 指定真机，或用 `real(ip)` 选已配对地址。句柄固定到设备，断开后失效。切换环境会停止代码并清空 Python 状态，重新运行初始化格后使用目标环境。
多台真机各自计时。SIM 实例 ID 和位姿只用于工作区仿真。

在 `metalbrew_sdk.waist_encoder.waist_encoder` 中用 `WaistEncoder(instance=id)` 读两轴。
`read()` 返回两轴状态，`waist_roll` 和 `waist_pitch` 可分别读取。只提供网关转发的测量与状态字段。总线计数、采样时间和校准在机上查看或操作。
REAL 的 `lift.status` 提供网关解码后的状态，缺失时返回 `None`。SIM 的 `lift.status` 使用 MuJoCo 行程、位置有效性、对应实例的升降使能和仿真故障。
两端都可用 `lift.height` 读取有效行程。温度、电流和总线诊断只在设备提供时使用。

## 真机职责和会话

使能、急停、硬件限位、看门狗、独占仲裁、通信丢失处理和其他真机安全冗余由机上 OS、Gateway 或消费目标的控制程序实现。
Lite 负责页面会话、用户动作输入、协议处理、可选平滑和速度优化，不实现，也不负责真机安全冗余。仿真约束、碰撞分析和轨迹指标用于各自的仿真或生成流程，应当使用简洁高效的实现，无需替真机程序实现任何冗余兜底。
浏览器在退出、异常或断开时清理会话。连接或操作真机前取得用户授权。

- 顶栏的 SIM / REAL 开关和机器人列表共用配对表单。尚未配对时选 REAL 会先打开表单，配对完成后才切换运行环境。点击表单和入口以外的区域会取消配对，未连接设备时开关回到 SIM。
  列表入口将配对表单放在模拟交互屏的位置。Lite 与 S31 MOSAICO 用同一套 Pairing Mono 字形区分数字 0 和字母 O。
- [connection.js](../../src/sim2real/connection.js) 处理 WebRTC。输入或粘贴四位配对码，也可以粘贴带 `pair` 参数的 Playground 链接。
  点击单格可改错。地址查询与 ICE 收集并行，有多个网络路径时优先展示以太网。手动 IP 使用局域网连接并核对六位验证码。设备控制、反馈和相机走各自的数据通道，动作输入使用独立模式。
- [worker.js](../../src/sim2real/worker.js) 将网关状态接给 Notebook SDK。读取设备不要求电机使能，写入由真实会话申请整机、指定关节或独立手的控制。
  Playground 默认允许已配对的 Wi-Fi 和以太网会话申请控制。Gateway 启用 `--wifi-read-only` 时，Wi-Fi 仅可读取。
  按握手的 `controlAllowed` 判断权限，`link.ethernet` 只标识链路。播放页可发送独立的动作输入。
- Gateway 通过 OS 应用启动器选择 `playground`。SDK 与 RUA 首次控制时进入 RUN。每次控制只申请要写入的关节或末端，复用同一应用与已有目标。
  夹爪随机身按安装配置接入，灵巧手按需接入。任务结束、切换例程或切回 SIM 只释放 Lite 内部占用。连接面板的「结束控制」保留配对并结束 RUN。断开、机端停止和故障同样结束控制。
  控制循环与姿态保持由 OS 应用负责。灵巧手硬件参数在 OS 配置，网页按侧选择 `control`。动作生成和视频模仿仍使用 v1 动作输入，由交互屏启动同一个应用。共享内存按任务互斥。
- 网关推送状态以当前值为准。初始化需要的反馈缺失时明确报错，禁止添加帧新鲜度、反馈序号等待或本地假数据。当前会话协议仍负责能力协商、参数校验、释放控制和有界传输。机上设备状态来自动力执行端。
- 支持真机的例程复用连接面板。工作区例程的环境切换位于品牌旁，其他例程保留右上角入口。
  创作类动作目标流复用 [motion-session.js](../../src/sim2real/motion-session.js)。
  开发可先用仿真或可控信令覆盖实际入口、断线和切换，获授权后再检查真实设备和标定。

## 手机与 XR 输入

顶栏「机器人」选中的实例决定本次遥操目标。IK 目标保留在求解器坐标系中。显示手柄时，先扣除求解器的基座原点，再按该实例当前帧的 `base_link` 位姿变换到场景坐标系。
拖动输入、手势方向和头显的腕姿预览使用反向变换。切换目标时清除待发输入，丢弃与当前目标不匹配的帧和求解结果。

在桌面顶栏的「遥操」中选择手机或头显。手机完成配对且控制和姿态通道都已打开、头显成功建立姿态流后，才为所选机器人申请控制权并打开右侧遥操面板。扫码或连接期间关闭弹层会取消本次配置。
点击顶栏遥操按钮内的「结束」或右栏的「结束遥操」会直接退出遥操。设备断开或切换目标机器人也会结束当前遥操，切换时会提示已释放的机器人名称。再次连接需从顶栏进入。

手机入口沿用 `/phone/`。桌面创建独立配对房间，同源服务器仅传递信令，控制与姿态在两端之间直连。
手机校准后按住使能，以按下时刻为本次积分起点，释放保留最后目标，再次按下重建参考。
[peer.js](../../src/phone/peer.js) 管通道，[pose.js](../../src/phone/pose.js) 管版本、帧布局与时序，[src/imu/](../../src/imu/) 管因果姿态估计、重力补偿和软零速积分。

- 每个输入帧按平台约定映射到会话的校准坐标。滤波与零偏估计可连续运行，位移仅在按住期间积分。切换手、场景、暂停、隐藏或断连应该解除当前使能。
- 纯 IMU 采用每段初始静止假设，低加速度与匀速难以区分，位移可能漂移。Makers 与本地信令配置见 [部署说明](deployment.md)。
- XR 使用 [src/teleop/](../../src/teleop/) 的姿态映射、输入和预览。
  USB 通过 `metalbrew-xr` 接收 `MBXRCTRL`，随后按小端 `uint16` 长度读取 Android 与 UDP 共用的流 8 控制帧。
  偏航和夹爪行程由 Android 给出，手指根据骨架朝向和场景关节限位重定向。相对模式跟随设备端提供的参考，胸部绝对映射在网页侧处理。切换末端后按新场景重建参考，追踪缺失不产生虚拟目标。
  XR App 由独立仓库维护，APK 输出到 Lite 的 `public/xr/`。

## XR 录制

[专用录制页](../../resources/recorder/) 仅通过录制模式提供。普通网站使用共享播放器。

```bash
npm run dev:record
npm run dev:record -- --https
npm run build:record
```

打开服务输出的 `/resources/recorder/`。本机 WebUSB 可使用 localhost，局域网访问使用受信任的 HTTPS。
证书放 `tmp/phone/certificates/` 或用 `RECORDER_CERT`、`RECORDER_KEY` 指定。
选择场景，连接头显，确认追踪和场景就绪后开始，结束后下载 `.mbxr` 放入 `tmp/`。按仿真时间采样。追踪缺失或原点改变处不得跨段插值。

```bash
npm run integrate:demo -- tmp/recordings/demo.mbxr --scene "<例程ID>"
```

用可选的 `--trim-start`、`--trim-end` 裁掉两端的秒数。
以 [整合工具](../../resources/recorder/integrate-demo.mjs) 为支持例程和格式的依据。
工具校验模型内容、关节、刚体、形变和时间布局，生成 `src/scenes/<ID>/teleop/` 内的 `demo.mbxr` 与 `demo.json`，工作区在 `scene/teleop/` 中提供同一份文件。
录制从 `?scene=<例程ID>&demo=1` 进入。布局变更导致旧数据失效时重录。

轨迹的 `scene` 对应例程 ID，`model` 对应配置中的模型键及末端变体。整合工具从例程读取脚本、写入录制，从模型所属目录校验 glTF 和物理版本。
默认接受 `config.model`，录制多个变体时在 `recording.models` 中列出完整键。
可选的 `scripts/recording.js` 默认导出钩子对象，`validate(recording, helpers)` 和 `validateFrame(frame, helpers)` 的第二个参数提供 `msg`、`vector`、`assetVersion`。
录制钩子由浏览器和 Node 共用，保持独立，避免引入页面依赖。

顶栏「遥操」会根据工作区 `playground.json` 的 `demo` 字段显示「观看 VR 遥操演示」。
整合录制后在中英文首页的遥操入口后添加 `#demo` 卡片，写法见[例程首页](scene-home.md)。

[录制清单](../../resources/recorder/specs.js) 只列出同时声明 teleop 和 recording 的例程。
录制工具用独立的 [编码 Worker](../../resources/recorder/encode-worker.js)，普通页面按需加载 [解码 Worker](../../src/demos/decode-worker.js)。
双方共用 [轨迹校验与采样](../../src/demos/trajectory.js)。
模型与录制版本可从 [录制格式](../../src/demos/recording-format.js) 和工具追踪。
显示层的控制器和 Emoji 从 [public/xr/](../../public/xr/) 读取，源资产处理脚本在 [resources/xr/](../../resources/xr/)，保留 GLB 元数据和 [Emoji 署名](../../public/xr/emoji-license.json)。
手柄转换脚本的默认源文件和生成输出以 [prepare_controller.py](../../resources/xr/prepare_controller.py) 为准。

## REAL 相机标定

RUA 自动观察并行请求头部和左右腕的可用画面，分别记录帧序号，不假定曝光同步。单路请求失败时报告缺失视角并保留其余画面。
`robot.image()` 直接读取最新 JPEG。`raw=True` 返回未校正的 RGB，`sync` 为 `raw`，保留收图时可用的位姿估计。三路相机均按网关提供的完整分辨率读取。
`frame.calibrated()` 复用完整原帧及其序号，无需重拍。校正后重新选点，裁剪放在校正之后。
原始 `Cameras` 返回 JPEG，SDK 的 `capture()` 用相同的名义等距鱼眼参数校正 RGB。
焦距取 OS 的 LV1 模型头部设计值（宽 640 px 时约 174.62 px，随宽度缩放），主点取画面中心。无需上传标定。该值未经实机测量，不能据此保证定位精度。

连接时仅列出在线相机。外参由真机关节反馈和共享 MJCF 的头、腕相机光学位姿计算，夹爪和 Hand 2 各用对应的安装位置，参考系为本机 base_link。
RUA 可使用当前工作区 models 目录中登记的几何，位姿由真机图像估计。

- 网关 v1 的 JPEG 只有序号，没有曝光时间或深度。标定相机只读一次最新 JPEG，用收到图像时可用的关节反馈估计外参，`frame.sync` 为 `current-state-estimate`。
  运动中也会给出估计，但反馈与曝光不同步，画面延迟会影响定位。
  缺少反馈（`missing-state`）或相机连杆（`missing-link`）时仍返回校正 RGB，`position` 和 `rotation` 为 `None`。
  REAL 的 `time` 和 `depth` 均为 `None`。
  需要较新帧时用 `Cameras.next_frame(name, after_sequence=序号, timeout=秒数)` 显式请求。
- 离线回放测试用 `VITE_PORT=5173 uv run --with playwright python resources/notebook/rua_real.py`，它替换网关并屏蔽真实 WebRTC。
  浏览器可通过 CHROMIUM 指定。真机标定精度和动态同步另行实测。
