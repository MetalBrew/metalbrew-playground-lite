# playground.json 和例程包

```text
playground.json
notebook.ipynb                  可选
scene/
  ui/                          home_zh.html、home_en.html，可选 panel.css、preview.webp
  models/                      world.xml、objects.xml、robot.json、scene.gltf、camera.json
    mounts.xml、poses.json      可选的任务附件及初始姿态差异
  assets/                      原始几何、图片、许可、meshes/ 和 textures/
  scripts/                     页面、物理、视觉或录制脚本
  teleop/                      可选 demo.json 和 demo.mbxr
  metalbrew_playground/        例程私有的 Python 模块（scenes/<ID>/）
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
  遥操要求工作站模型与匹配的 ONNX KeyIK。
  工作区从 `robots[].effector` 读取每个实例的末端，默认为 `gripper`。两种末端共用同一工位。起始姿态存在差异时，`poses.json` 按末端提供关节初值和 IK 目标。
- `engines` 可声明 Jolt。工位附加的 JSON 放入 `resources` 文件名列表，对应 `runtime.resources` 中去掉后缀的键。
  `assets` 是安装时额外复制到私有目录的站点资源键。`recording` 声明独立演示的录制能力，例程可提供 scripts/recording.js 校验帧。
  `demo` 指向录制清单，清单的 file 为工作区内的轨迹路径。
- cameras 配置见[相机](../cameras.md)。models 声明见[物体几何](../scene.md#为-rua-授权物体几何)。修改主模型、脚本、相机或配置后按[仿真流程](../simulation.md)重载并验证。
