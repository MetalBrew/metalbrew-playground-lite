# playground.json 和例程包

```text
playground.json
notebooks/notebook.ipynb       可选
panels/<名称>/                 index.html、页面 JS、样式和页面资源
tasks/                         Python 模块和 Worker JS 脚本
recordings/                    可选的采集输出
scene/
  ui/                          home_zh.html、home_en.html，可选 panel.css、preview.webp
  models/                      world.xml、objects.xml、robot.json、scene.gltf、camera.json
    mounts.xml、poses.json      可选的任务附件及初始姿态差异
  assets/                      原始几何、图片、许可、meshes/ 和 textures/
  scripts/                     页面、物理、视觉或录制脚本
  teleop/                      可选 demo.json 和 demo.mbxr
```

- `title` 和 `summary` 分中英文，`gallery` 提供目录构图和推荐顺序。`home` 支持 `{lang}` 占位。路径相对项目根目录。
  双语首页始终随包导出，Notebook 作为独立用户文件保留当前内容。
- `visual` 指定 JSON 图层。需要原生 Three.js 时使用 `scene/scripts/visual.js`，详见[视觉扩展和重置](../scene.md#视觉扩展和重置)。
- `model` 用于内置安装源和模型标识。导入后可改名。工作区内 `scene` 指向主 XML，`objects` 指向附加文件。
  主 XML 的 include 相对 `scene/models/`，网格 file 相对 `scene/`。附加文件的网格和纹理相对于该文件。
  例如 `<include file="meshes.xml" />` 引用同目录下的网格定义。
  仅机器人、标准桌等通用资源在只读挂载中。Agent 可用 `read_file` 和 `write_file` 的 from 参数访问 `/assets/index.json` 列出的内容。
  视觉缓存按资源哈希共享，ZIP 仍需兼容的 Lite 运行时。
- `robots` 描述实例。省略时创建一台 Cyan，设为 `[]` 可只保留环境。所有 ID 地位相同，包括 `main`。ID 以英文字母开头，后接字母、数字、下划线或短横线，在场景内唯一。
  例如 `[{"id":"Cyan","color":"#25c5ce"},{"id":"Amber","model":"semi_lv1","effector":"hand","pos":[0,1.4,0.72],"quat":[1,0,0,0]}]`。
  机型还可选 `semi_lv1_lift`，升降版使用夹爪。根节点位置单位为米，旋转按 wxyz。颜色可用六位十六进制 RGB 指定。ZIP 保留布局，REAL 配对和运行期身份只在当前会话中有效。
- 可选的 [`ruaCapabilities`](#rua-能力) 按机器人 ID 设置专用 RUA 的默认能力。
- `ruaPrompts` 为 SIM 机器人的 RUA 欢迎页配置推荐卡片，每项用 `robot` 绑定当前项目的机器人 ID。
  `images` 是按附加顺序排列的项目相对路径列表，支持 PNG、JPEG、WebP 和 GIF。`prompt` 是可编辑的提示词字符串，也可按 `zh` 和 `en` 提供译文。
  图片和文字至少提供一项。点击卡片只将显示的内容加入草稿，确认后再发送。
  例如 `"ruaPrompts": [{"robot":"Cyan","images":["scene/assets/target.webp"],"prompt":"请按图摆放。"}]`。
- 点击顶栏的机器人头像，同时打开「机器人」列表和模拟交互屏。机器人型号和执行器分别由 `model` 和 `effector` 指定。可在列表中点选、添加、编辑或移除一行。
  位置和朝向在 `playground.json` 中设置。多机时可点头顶的名字切换当前视图。标签位于场景图层，拍摄的图片中不含标签。
- 主 XML 只描述环境，例如 `<mujoco><compiler angle="radian"/><worldbody/></mujoco>`。装配器从共享模型加载所需机型。
  工作站附件和任务约束放入 `mounts.xml`，按机器人实例绑定。每台机器人在编译时获得 `ID/` 前缀，SDK 使用实例内的关节名。
  时钟、场景脚本、物体和传感器按世界运行，控制器、遥操目标和升降目标按实例保存。重编译会使旧的实验快照失效。
- 物理脚本可在 `bind(meta, indices, tools, scoped, model)` 中解析当前场景的引用。
  按工具访问 `tool.effector`、`tool.body(name)` 和 `tool.fingers(tips)` 并用 `scoped(ref, tool.id)` 限定具名引用。工具列表可能为空。
  视觉脚本的帧回调接收 `(frame, nodes)`，用 `nodes.body(id)` 和 `nodes.geom(id)` 从当前物理 ID 查找原始 glTF 节点。
- 模型装配给各实例的关节、相机、末端和约束分配独立名称，复用网格。已有道具可在 world.xml 内移除、调整或重排，同步维护脚本引用和装饰网格。新增道具优先放入 objects.xml。
  Agent 先用 `inspect_environment` 查看运行实例，再读取工作区配置。
  将一组布局和 MJCF 修改写入文件后，调用 `scene(action="reload")`，核对生效的实例、位置和场景。
  重载后重新创建 [SDK 句柄](../sdk.md#在同一场景中控制多台机器人)。
- `mode` 为升降机器人 `dynamics` 或带场景控制器的 `workcell`。两者均由 MuJoCo 推进，并支持工作区内的 `scene/scripts/physics.js`。
  升降版须关闭 `teleop`。重载时先在候选 Worker 验证初始化和首帧，失败时保留当前场景。`teleop` 和 `real` 独立声明。
  遥操要求工作站模型与匹配的 KeyIK 或 PolicyIK 权重。
  工作区从 `robots[].effector` 读取每个实例的末端，默认为 `gripper`。两种末端共用同一工位。起始姿态存在差异时，`poses.json` 按末端提供关节初值和 IK 目标。
- `engines` 可声明 Jolt。工位附加的 JSON 放入 `resources` 文件名列表，对应 `runtime.resources` 中去掉后缀的键。
  `assets` 是安装时额外复制到私有目录的站点资源键。`recording` 声明独立演示的录制能力，例程可提供 scripts/recording.js 校验帧。
  `demo` 指向录制清单，清单的 file 为工作区内的轨迹路径。
- cameras 配置见[相机](../cameras.md)。models 声明见[物体几何](../scene.md#为-rua-授权物体几何)。修改主模型、脚本、相机或配置后按[仿真流程](../simulation.md)重载并验证。

## 工作区面板

`scene/` 只放场景标准文件。首页和场景扩展保留在 `scene/ui/` 和 `scene/scripts/`，独立面板和任务脚本放在项目根目录的 `panels/` 和 `tasks/`。Python 可直接导入 `tasks/` 中的模块。文件工具和 ZIP 保留这些路径。

在 playground.json 加入下列字段，重载后按数组顺序显示一级标签，默认打开第一项。声明的入口须在 `panels/` 下，每个路径只声明一次，标题可以是单个字符串或中英文字典。未声明的 HTML 也可以从工作区打开，切换源码和页面预览。

```json
{
  "panels": [
    {"path":"panels/readings/index.html","title":{"zh":"读数","en":"Readings"},"params":{"joint":"left_elbow_joint"}}
  ]
}
```

页面在独立沙箱运行，可自行组织 DOM、画布、交互和样式。Lite 注入主题、字体和基础控件样式，页面 CSS 可直接覆盖。HTML 中的样式表、脚本和图片相对页面解析，使用项目内文件。页面脚本可直接操作 DOM，设备操作通过用户点击调用[工作区 Worker](../javascript.md)。例如在 `panels/readings/index.html` 中写入

```html
<button class="primary" id="read">读取</button>
<output id="value"></output>
<script>
  document.querySelector('#read').onclick = async () => {
    const {result} = await lite.run('return deviceBridge.resolve().joint(args.joint)', lite.params)
    document.querySelector('#value').textContent = result[0] + ' rad'
  }
</script>
```

- `lite.run(code, args)` 和 `lite.script('tasks/read.js', args)` 运行异步 JS，返回含 `result` 和 `output` 的 Promise。`lite.python(code)` 运行工作区 Python。失败会抛出异常，`lite.stop()` 停止本页启动的任务。
- `lite.status` 提供 backend、selected、ready、busy。监听 window 的 `lite-status` 和 `lite-output`，通过 event.detail 读取状态、文本或图像帧。图像帧包含 mediaType 和 Base64 编码的 data。
- `lite.asset(path)` 读取项目文本或二进制文件，`lite.open(path)` 打开工作区文件。这两个方法和 `lite.script` 使用项目根目录相对路径。首页可通过 `#file/panels/readings/index.html` 跳转到对应侧栏。

## RUA 能力

在 `playground.json` 顶层按机器人 ID 配置。各字段可省略。例如下面的 Cyan 使用 KeyIK、关闭右腕相机、只读左腕 RGB，并隐藏模型 `part_b`。

```json
{
  "ruaCapabilities": {
    "Cyan": {
      "cameras": { "right": { "enabled": false }, "left": { "depth": false } },
      "recording": true,
      "recordCameras": { "external/Top": false },
      "ik": "keyik",
      "cad": true,
      "models": { "part_b": false },
      "gripDetection": true,
      "autoObserve": true,
      "team": true
    }
  }
}
```

| 字段 | 省略时 | 作用 |
| --- | --- | --- |
| `cameras` | 本体全开 | `head`、`left`、`right` 可独立设置 `enabled` 和 `depth`。深度默认随设备能力，仅在支持深度的通道显示复选框。SIM 环境相机继续用顶层 [`cameras[].robots`](../cameras.md#摄像机节点)，REAL 外部镜头权限随连接。 |
| `recording` | 开 | 录制最近 60 秒视频及夹爪和灵巧手的末端反馈。本轮结束自动释放。 |
| `recordCameras` | SIM 本体相机，REAL 全部相机 | 按 `head`、`left`、`right` 或 `external/<ID>` 设置布尔值。仅影响录像，不授予相机访问权。 |
| `ik` | `"keyik"` | 选择 `"keyik"` 或 `"policyik"` 求解末端位姿。`"off"` 关闭 `goto` 和 `arc`，关节角控制始终保留。 |
| `cad` | 开 | 控制 CAD 清单、模型获取、位姿估计、精修与轮廓投影。普通图像分割独立可用。 |
| `models` | 已声明的全部模型 | 按[顶层模型 ID](../scene.md#为-rua-授权物体几何)开关。关闭单个模型不删除几何。描述保存在顶层 `models.<ID>.description`，由例程内所有机器人共享。 |
| `gripDetection` | 开 | 控制夹爪与灵巧手自动监测、滑脱提示和 `watch_grip`、`watch_hand`。原始反馈及末端控制仍可用。 |
| `autoObserve` | 开 | 控制任务开始及动作单元结束时的自动观测。关闭后由模型主动调用 `observe()` 或 `observe(None)`。 |
| `team` | 开 | 存在开启协作的同伴时启用团队接口。关闭后仍可由用户直接操作该会话。 |

在 RUA 顶栏打开「能力」。点击相机或 CAD 行进入二级菜单。在相机页顶部切换「启用滚动录制」，用每路的「录制」复选框选择视角。每路设置优先于默认值，只录制已启用的相机。取消所有勾选可只保留末端曲线。执行摘要中正在录制的相机显示红点和 REC。总开关关闭时，RUA 不会收到录制提示或回看接口。相机按路设置，至少保留一路可用的本体或已授权环境相机。启动任务时若没有可用相机，请先启用或连接相机。CAD 可整体关闭。CAD 网格可拖动旋转和缩放，选择模型后在描述框编辑，失焦保存。左右末端按实际挂载注入，能力面板只读展示。
更改写入当前工作区，随 ZIP 导出。内置例程在本浏览器恢复能力设置和描述，重置工作区可清除。导入项目以自己的文件为准。所有更改从下一轮会话生效。当前轮使用启动时的设置，包括环境相机授权、协作和 CAD 描述。执行期间追加消息不会开启新一轮。空闲时按新设置决定是否允许唤醒。
