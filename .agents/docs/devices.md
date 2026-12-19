# 设备与录制开发

[返回 AGENTS.md](../../AGENTS.md) · [Notebook 与 SDK](notebook-sdk.md) · [头部双目相机参考](head-stereo-camera.md)

## 真机职责和会话

使能、急停、硬件限位、看门狗、独占仲裁、通信丢失处理和其他真机安全冗余由机上 OS、Gateway 或消费目标的控制程序实现。Lite 负责页面会话、用户动作输入、协议处理、可选平滑和速度优化，不实现，也不负责真机安全冗余。仿真约束、碰撞分析和轨迹指标用于各自的仿真或生成流程，应当使用简洁高效的实现，无需替真机程序实现任何冗余兜底。浏览器在退出、异常或断开时清理会话。连接或操作真机前取得用户授权。

- [connection.js](../../src/sim2real/connection.js) 处理 WebRTC。配对码经同源信令交换 SDP 和 ICE，有多个网络路径时优先展示以太网。手动 IP 使用局域网连接并核对握手确认码。设备控制、反馈和相机走各自的数据通道，动作输入使用独立模式。
- [worker.js](../../src/sim2real/worker.js) 将网关状态接给 Notebook SDK。读取设备不要求电机使能，写入由真实会话申请整机、指定关节或独立手的控制。Notebook 的 Wi-Fi 链路可只读，写入由网关根据设备与链路授予。播放页可发送独立的动作输入。
- 网关推送状态以当前值为准。初始化需要的反馈缺失时明确报错，禁止添加帧新鲜度、反馈序号等待或本地假数据。当前会话协议仍负责能力协商、参数校验、释放控制和有界传输。机上设备状态来自动力执行端。
- 支持真机的例程复用连接面板。Create 例程的环境切换位于品牌旁，其他例程保留右上角入口。创作类动作目标流复用 [motion-session.js](../../src/sim2real/motion-session.js)。开发可先用仿真或可控信令覆盖实际入口、断线和切换，获授权后再检查真实设备和标定。

## 手机与 XR 输入

手机入口沿用 `/phone/`。桌面创建独立配对房间，同源服务器仅传递信令，控制与姿态在两端之间直连。手机校准后按住使能，以按下时刻为本次积分起点，释放保留最后目标，再次按下重建参考。 [peer.js](../../src/phone/peer.js) 管通道，[pose.js](../../src/phone/pose.js) 管版本、帧布局与时序，[src/imu/](../../src/imu/) 管因果姿态估计、重力补偿和软零速积分。

- 每个输入帧按平台约定映射到会话的校准坐标。滤波与零偏估计可连续运行，位移仅在按住期间积分。切换手、场景、暂停、隐藏或断连应该解除当前使能。
- 纯 IMU 采用每段初始静止假设，低加速度与匀速难以区分，位移可能漂移。Makers 与本地信令配置见 [部署说明](deployment.md)。
- XR 使用 [src/teleop/](../../src/teleop/) 的姿态映射、输入和预览。USB 通过 `metalbrew-xr` 接收 `MBXRCTRL`，随后按小端 `uint16` 长度读取 Android 与 UDP 共用的流 8 控制帧。偏航和夹爪行程由 Android 给出，手指根据骨架朝向和场景关节限位重定向。相对模式跟随设备端提供的参考，胸部绝对映射在网页侧处理。切换末端后按新场景重建参考，追踪缺失不产生虚拟目标。XR App 由独立仓库维护，APK 输出到 Lite 的 `public/xr/`。

## XR 录制

[专用录制页](../../resources/recorder/) 仅通过录制模式提供。普通网站使用共享播放器。

```bash
npm run dev:record
npm run dev:record -- --https
npm run build:record
```

打开服务输出的 `/resources/recorder/`。本机 WebUSB 可使用 localhost，局域网访问使用受信任的 HTTPS。证书放 `tmp/phone/certificates/` 或用 `RECORDER_CERT`、`RECORDER_KEY` 指定。选择场景，连接头显，确认追踪和场景就绪后开始，结束后下载 `.mbxr` 放入 `tmp/`。按仿真时间采样。追踪缺失或原点改变处不得跨段插值。

```bash
npm run integrate:demo -- tmp/recordings/demo.mbxr --scene "<例程ID>"
```

用可选的 `--trim-start`、`--trim-end` 裁掉两端的秒数。以 [整合工具](../../resources/recorder/integrate-demo.mjs) 为支持例程和格式的依据。工具校验模型内容、关节、刚体、形变和时间布局，生成例程部署目录内的 `xr-demo.mbxr` 与 `demo.json`。录制从 `?scene=<例程ID>&demo=1` 进入。布局变更导致旧数据失效时重录。

录制和演示复用公共缓冲与 Worker，压缩、解压、解析和校验在后台执行。模型与录制版本可从 [录制格式](../../src/demos/recording-format.js) 和工具追踪。显示层的控制器和 Emoji 从 [public/xr/](../../public/xr/) 读取，源资产处理脚本在 [resources/xr/](../../resources/xr/)，保留 GLB 元数据和 [Emoji 署名](../../public/xr/emoji-license.json)。手柄转换脚本的默认源文件和生成输出以 [prepare_controller.py](../../resources/xr/prepare_controller.py) 为准。
