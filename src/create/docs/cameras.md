# 相机

启用 cameras 组，用 camera_node 的 list 获取当前模式的本体和环境相机，read 按 id 抓图。SIM 支持 add，edit 可改备注和视场角，access 用 robot 与 enabled 调整环境相机可见性。REAL 配对使用设备提供的四位数字码。专用 RUA 的 `observe()` 和 `robot.look("all")` 按[能力设置](formats/playground.md#rua-能力)一次读取已启用的本体通道和所有已对该机器人开放的环境镜头，包含 REAL 已配对的外部相机。每轮开始时确定通道和深度权限，运行期间的设置更改在下一轮生效。通过 `views["external/Top"]` 读取环境镜头 Top 的原帧。`observe(None)` 不采图。

## 摄像机节点

`playground.json` 的可选 `cameras` 数组定义 SIM 环境相机。省略时提供一台俯视相机 Top，显式空数组不创建。例子中只有 Cyan 的 RUA 默认能读取 Desk。

```json
{
  "cameras": [
    {"id":"Top","position":[0.4,0,1.32],"target":[0.4,0,0.74],"fov":84},
    {"id":"Desk","position":[1.2,-0.65,1.35],"target":[0.4,0,0.74],"fov":60,"note":"桌子前方","robots":["Cyan"]}
  ]
}
```

坐标单位为米，Z 向上。position 为镜头位置，target 为注视点。fov 为垂直视场角，取值 1 到 179 度，默认 60。ID 以英文字母开头，后续可用英文字母、数字、下划线和连字符。可通过相机面板、例程 JSON 或普通 Agent 的 `camera_node` 增删和编辑 SIM 相机。面板内的滑块和数值输入同步调整视场角。拖动时吸附到默认角度，普通相机为 60°，内置 Top 为 84°。方向键和数值输入保留微调。已打开的浮窗及视场线框实时预览，保存后写入例程。REAL 的配对镜头仅在当前页面连接期间存在，不写入例程。接入步骤见连接面板。

## 采集和显示

SIM 的本体、环境和虚拟相机固定输出 1920 × 1080，浮窗目标刷新率为 30 Hz。REAL 按收到的 JPEG 或视频帧实际尺寸取图。曝光沿用渲染器默认值或设备设置。采集接口不接受分辨率或曝光补偿参数。

本地校正、裁剪、标注、跟踪和定位都以采集帧为基准。只有发送给模型的副本会等比缩小，单图默认长边最多 768 像素，三路 1080p 图横拼后默认发送 1440 × 270。图注写明原尺寸和发送尺寸。普通 Agent 的 `observe`、`camera_node` 读取和 `scene` 预览支持 `resized`，填正整数指定发送长边上限，填 `false` 发送原尺寸。保存文件和像素参数沿用原尺寸。

RUA 会话中，`observe("left")` 保留完整的 `views["left"]`。可用 `robot.look(views["left"],crop=(400,200,640,480),resized=False)` 直接放大查看原图局部，无需重新拍摄。用 `robot.source_pixel("I1.2",(u,v))` 从该图号最近一次显示的模型图换算到来源画面，返回相机名和像素坐标。网格刻度已经是对应帧的像素，无需重复换算。

## SIM 头部广角

浮窗默认的 `head_camera` 和 `robot.head.capture(raw=True)` 使用水平 210° 等距鱼眼，光轴左右各 105°，像圈外为黑色。原帧只有 RGB，可用 `frame.calibrated(yaw=65)` 查看右侧。默认 `robot.head.capture()` 返回同一广角镜头的校正 RGB。需要深度时查看腕部相机。210° 是仿真设定，不是真机标定值。

## REAL 相机标定

开启自动观测时，RUA 并行请求头部和左右腕的可用画面，分别记录帧序号，不假定曝光同步。单路请求失败时报告缺失视角并保留其余画面。
`robot.image()` 读取本体相机更新的 JPEG。`raw=True` 返回未校正的 RGB，`sync` 为 `raw`，保留收图时可用的位姿估计。三路相机均按网关提供的完整分辨率读取。
`frame.calibrated()` 复用完整原帧及其序号，无需重拍。校正后重新选点，裁剪放在校正之后。
原始 `Cameras` 返回 JPEG。只有头部使用名义等距鱼眼模型校正 RGB。
焦距取 OS 的 LV1 模型头部设计值（宽 640 px 时约 174.62 px，随宽度缩放），主点取画面中心。无需上传标定。该值未经实机测量，不能据此保证定位精度。

左右腕相机保留网关像素，使用安装模型的垂直视场角估计针孔内参，裁剪只平移主点。腕部实际焦距、光心与网关裁剪模式仍需现场测量。

连接时仅列出在线相机。外参由真机关节反馈和共享 MJCF 的头、腕相机光学位姿计算，夹爪和 Hand 2 各用对应的安装位置，参考系为本机 base_link。
RUA 可使用当前工作区 models 目录中登记的几何，位姿由真机图像估计。

- 网关 v1 的 JPEG 只有序号，没有曝光时间或深度。本体预览、跟踪与观察按镜头共用在途请求。首次取图或空闲超过 2 秒后先读取基准序号，再等待该路更新。停更时预览显示不可用，RUA 报告缺失视角，恢复供帧后继续。标定相机用收到图像时可用的关节反馈估计外参，`frame.sync` 为 `current-state-estimate`。
  运动中也会给出估计，但反馈与曝光不同步，画面延迟会影响定位。
  缺少反馈（`missing-state`）或相机连杆（`missing-link`）时仍返回 RGB，`position` 和 `rotation` 为 `None`。
  REAL 的 `time` 和 `depth` 均为 `None`。
  需要较新帧时用 `Cameras.next_frame(name, after_sequence=序号, timeout=秒数)` 显式请求。

## 无标签与多路 RGB

- 用 `observe("external/Cam1")` 或 `observe("onboard/head_camera")` 单独刷新。全景观察时额外相机单独拼图，原帧仍按名称保存在 `views`。用原帧坐标选点。各路曝光时间可能不同。
- `f.rotated(2)` 将倒置图转正，每一格顺时针 90°，同步旋转主点、深度和已有外参。比较同一机位、同一尺度和区域的 `f.crop(box).sharpness`，优先选清晰帧。失焦严重时换视角。
- 头部原帧用 `f.calibrated(yaw=65)` 查看右侧鱼眼边缘，负值看左侧。pitch 向下为正。其他镜头可传像素焦距 `focal`、光心 `principal=(cx,cy)` 和 OpenCV 畸变系数 `distortion`。等距鱼眼用 `fisheye=True` 和四个系数，缺省系数为零。先校正，再旋转和裁剪。
- 无标签用颜色、轮廓、分割或纹理匹配。未知视场角时，在畸变可忽略的同一平面，用四个以上分散的已知点和 `robot.on_plane(pixels, base_xy, uv)` 换算目标 XY。桌面映射只适用于桌面上的点。
- 已知内参时，`g = f.registered(base_xyz, pixels)` 用至少四个对应点估计外参。优先选分散且不共面的点，用独立点的 `g.project(xyz)` 核对。多个已定位视角可以三角化同一静止特征。镜头移动后重新估计外参。
