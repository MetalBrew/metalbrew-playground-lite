# 例程工作区与运行时

[开发手册](../../AGENTS.md) · [新增例程](new-scene.md) · [Notebook 和 SDK](notebook-sdk.md)

## 例程包

A、B、C 使用同一工作台。D 实验室、移动只读演示、XR 录制和演示播放有独立入口。动作生成和视频模仿保持专用控制通道。W 组来自新建和导入，使用相同的工作区。切换例程新开聊天。
参阅[工坊创作与发布](workshop.md)。

目录读取每个内置例程的 `src/scenes/<ID>/playground.json`。
首次打开时，[安装器](../../src/workspace/bundle.js) 合并该例程的双语首页、当前语言 Notebook、脚本、原生网格及已发布资源。此后工作区和导入 ZIP 是运行时的文件来源。
内置目录 ID 只标记当前工作区所在的槽位。导入不改写部署文件。刷新会丢失工作区和聊天，离开前导出 ZIP。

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
- `model` 用于内置安装源和模型标识。导入后可改名。工作区内 `scene` 指向主 XML，`objects` 指向附加文件。
  主 XML 的 include 相对 `scene/models/`，网格 file 相对 `scene/`。附加文件的网格和纹理相对于该文件。
  例如 `<include file="meshes.xml" />` 引用同目录下的网格定义。
  仅机器人、标准桌等通用资源在只读挂载中。Agent 可用 `list_files`、`read_file`、`copy_file` 访问 `/assets/index.json` 列出的内容。
  视觉缓存按资源哈希共享，ZIP 仍需兼容的 Lite 运行时。
- `robots` 描述实例。省略时创建一台 Cyan，设为 `[]` 可只保留环境。所有 ID 地位相同，包括 `main`。ID 以英文字母开头，后接字母、数字、下划线或短横线，在场景内唯一。
  例如 `[{"id":"Cyan","color":"#25c5ce"},{"id":"Amber","model":"semi_lv1","effector":"hand","pos":[0,1.4,0.72],"quat":[1,0,0,0]}]`。
  机型还可选 `semi_lv1_lift`，升降版使用夹爪。根节点位置单位为米，旋转按 wxyz。颜色可用六位十六进制 RGB 指定。ZIP 保留布局，REAL 配对和运行期身份只在当前会话中有效。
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
  重载后重新创建 [SDK 句柄](notebook-api.md#在同一场景中控制多台机器人)。
- `mode` 为升降机器人 `dynamics` 或带场景控制器的 `workcell`。两者均由 MuJoCo 推进，并支持工作区内的 `scene/scripts/physics.js`。
  升降版须关闭 `teleop`。重载时先在候选 Worker 验证初始化和首帧，失败时保留当前场景。`teleop` 和 `real` 独立声明。
  遥操要求工作站模型与匹配的 IK，`solver` 选 KeyIK、DAQP 或 SuperSonicLite。
  工作区从 `robots[].effector` 读取每个实例的末端，默认为 `gripper`。两种末端共用同一工位。起始姿态存在差异时，`poses.json` 按末端提供关节初值和 IK 目标。
- `engines` 可声明 Jolt。工位附加的 JSON 放入 `resources` 文件名列表，对应 `runtime.resources` 中去掉后缀的键。
  `assets` 是安装时额外复制到私有目录的站点资源键。`recording` 声明独立演示的录制能力，例程可提供 scripts/recording.js 校验帧。
  `demo` 指向录制清单，清单的 file 为工作区内的轨迹路径。
- 执行器切换按名称迁移关节、道具状态和时钟并更新相机及渲染绑定。工作区、聊天和 Python 保持。修改主模型、脚本、相机或配置后重置场景，应用修改时会重建运行时。重置工作区会回到初始或导入时的文件版本。
- 在 world.xml 按 body 名定位物理对象，在 robot.json 查看关节、初始姿态和绑定，在 scene.gltf 搜索同名节点，沿 mesh、accessor、bufferView 查找实际网格。
  同一例程的两种执行器共享私有网格缓冲区，glTF 使用 EXT_meshopt_compression 记录每段数据的位置。camera.json 控制观察视角。
  直接增删或重排原模型部件需同步修改绑定与视觉资源。优先将新增道具放到 objects.xml，预览和应用时自动生成对应画面。使用具名 body、米、弧度、四元数 wxyz 和半尺寸。附加约束只引用附加对象。

在普通 SIM 聊天中调用 `scene` 的 `reload` 操作或点击顶部重置。首页 HTML 和附加物体可直接重读。更改主模型、脚本或运行参数时，先检查脚本、资源和物理模型，再重建运行时。
重载保留聊天与当前轮次，后续工具会等待新场景和启动单元完成。重建后 Python 内存会清空，请把需要保留的数据写进工作区。配置检查出错时，修正文件后再次重载。
有 Python 任务正在执行或机器人被任务占用时，先结束相关任务再重建世界。切换其他例程或切换后端会结束所有轮次。

## 文件交付

普通聊天通过 `archive` 工具处理文件。打包选择会话目录下的文件或目录，保留相对路径。解压到新目录，不覆盖已有文件。下载由浏览器处理，用户可按浏览器设置保存或取消。

| 操作 | 工具参数 |
| --- | --- |
| 选择性打包 | `{"action":"pack","paths":["README.md","scene/models"],"path":"parts.zip"}` |
| 解压 | `{"action":"import","path":"parts.zip","folder":"out"}` |
| 下载任意可读文件 | `{"action":"download","path":"out/README.md"}` |
| 下载整个例程 | `{"action":"export"}` |

Shell 可用 `zip -r parts.zip scene/models`、`unzip -l parts.zip`、`unzip parts.zip -d out`、`gzip` 和 `gunzip`。
Python 可用标准库 `zipfile` 和 `tarfile`。ZIP 解压最多 3000 项、总计 128 MiB。向创意工坊提交例程另有 4 MiB 压缩包限制。

## 编辑和复用几何

### 根据用途选择保存方式

| 模型 | 工作区文件 | 默认打开方式 |
| --- | --- | --- |
| 简单参数化物体 | MJCF 基本体、参数或生成脚本 | 直接加载 |
| 普通网格 | 经检查的三角 OBJ，按需要减面 | 直接加载 |
| 少量 CAD | STEP 等源件 | 首次使用时在浏览器三角化 |
| 大型 CAD、复杂装配 | CAD 原件及预编译压缩网格 | 直接读取匹配的网格 |
| 内置高精度模型 | 可编辑原件、绑定和 Meshopt 压缩的 glTF | 直接加载 glTF |

对于重复使用的大型 CAD，在工作区文件菜单选「预编译压缩网格」，或让普通聊天调用 `scene`。

```json
{"action":"precompile","source":"scene/models/part.step"}
```

源件同目录会生成 `part.step.lite.obj.gz`。MJCF、视觉图层和 Notebook 继续引用 `part.step`。
来源或内容改变、缓存不匹配或损坏时重新转换，需要把新网格带到其他浏览器时再执行一次预编译。普通工作区 ZIP 保留预编译文件，工坊发布包会省略有源件的 Lite 自动生成缓存。
需要修改网格时单独另存为 OBJ，不直接编辑缓存。

仅存放 CAD 文件不会加载 OCCT。首次需要三角化时下载、解压和编译一次 WASM。物理、视觉、Notebook 和 Agent 共用队列。同一工作区复用相同格式和内容的结果。
根据设备报告的处理器和内存、当前任务量启用 1 至 4 个 Worker，每个 CAD Worker 复用一个 OCCT 实例。单个实例异常时只淘汰该实例，失败任务可单独重试。
Worker 空闲 30 秒后释放，已转换结果仍可随工作区复用。

### 从外部文件开始

工作区导入的模型放在 `scene/models/`。普通聊天附件在 `upload/`，需要给例程使用的源文件可复制到模型目录。先确认尺寸、坐标方向和原点。
多个零件在转换时会合并成一份静态几何，需要相对运动的零件应分开导入并用 MJCF 设置关节。

| 输入 | 转换后的几何 |
| --- | --- |
| STEP、STP、IGES、IGS | 浏览器按需加载 OCCT，在独立 Worker 中三角化。按文件单位读入，统一换算成米 |
| BREP | 按毫米解释，换算成米。核对导出工具的单位 |
| OBJ、STL | 保留坐标数值。毫米模型的 MJCF 缩放应为 `scale=".001 .001 .001"`，RUA 使用 `scale=.001` |
| 内嵌资源的静态 GLB | 提取几何时由 Y 朝上转成 Z 朝上。需要保留原材质与层级的显示使用 `type: "glb"` |

例如把 `part.step` 放在 objects.xml 旁，在 asset 下加 `<mesh name="part" file="part.step"/>`，在 body 下加 `<geom type="mesh" mesh="part" mass=".05"/>`。
world.xml 里的路径相对 scene/，写成 `file="models/part.step"`。始终显式指定 mesh 名称。
视觉图层的 mesh 和普通 Notebook 的 `RUA().model("scene/models/part.step")` 也可直接使用原件。重置或导入时按需转换，临时网格不会进入 ZIP。
转换在本机运行，发布工作区则会公开其中的源文件。

需要编辑顶点时，在文件菜单另存三角 OBJ，或在普通聊天调用 scene。

```json
{"action":"export_obj","source":"upload/part.step","path":"scene/models/part.obj"}
```

返回的 min 和 max 是局部包围盒。带材质、法线或多边面的 OBJ 可先这样生成纯几何副本，再用于减面、视觉图层或定位。另存的文件会随工作区打包。
保留可分发的原件、许可与独立编辑，按[发布前检查](workshop.md#agent-的体积精简流程)处理冗余副本。

### 自建与内置模型

新道具优先保存成可读的 MJCF 基本体或 OBJ。若由脚本生成，把参数和脚本一起放在工作区，便于下次重建。单个 OBJ 可同时供 MuJoCo、Three.js 和 CAD 定位使用。
通用子集支持注释、每行三个坐标的 `v`、从 1 开始的正整数三角面 `f`。使用米和 Z 轴向上，原点选在物体局部坐标系。保留材质、纹理和法线时继续使用原 glTF。

例如用下面的 Python 在工作区生成一个三角斜坡。保留脚本和三项尺寸，调整参数后重新运行，再将 ramp.obj 作为命名 mesh 引入 objects.xml。

```python
from pathlib import Path

length, width, height = 0.12, 0.08, 0.03
points = [(0, 0, 0), (length, 0, 0), (length, 0, height)]
rows = [f"v {x} {y} {z}" for y in (0, width) for x, _, z in points]
faces = [(1, 2, 3), (4, 6, 5), (1, 4, 5), (1, 5, 2),
         (2, 5, 6), (2, 6, 3), (3, 6, 4), (3, 4, 1)]
rows += [f"f {a} {b} {c}" for a, b, c in faces]
Path("scene/models/ramp.obj").write_text("\n".join(rows) + "\n")
```

内置例程中，打开 `scene/assets/meshes/geometry.bin`，选择刚体即可在 `scene/models/` 另存 OBJ。此操作取当前加载的模型，重置后才会反映文件中的新改动。
Agent 在普通聊天的 SIM 中也能用以下参数导出网格。

```json
{"action":"export_obj","body":"objects/cylinder","path":"scene/models/part.obj"}
```

这是 C01 上的 `scene` 工具参数。导出合并同一刚体的多个几何，包含几何相对刚体的变换，排除场景中的摆放、贴图和物理属性。只写新文件。编辑副本后可选择以下用法。

- 独立物体。
  在同目录的 objects.xml 的 asset 内加入 `<mesh name="part" file="part.obj"/>`，在相应 body 内加入 `<geom type="mesh" mesh="part" mass=".05"/>`，检查尺度、惯量和接触。
  凹形物体可保留详细外观，另做简单的凸碰撞体。
- 替换显示。
  创建 visual.json，内容为 `{"nodes":[{"type":"mesh","id":"part","body":"objects/cylinder","replace":true,"file":"scene/models/part.obj","color":"#da8032"}]}`。
  用 scene preview、apply，或将 playground.json 的 visual 指向该文件并重置。replace 隐藏原刚体的显示，撤销图层时恢复。
  原有碰撞几何由 MJCF 独立定义，改变尺寸时需同步修改。
- 位姿精修。使用 [RUA.model 和 RUA.pose](notebook-api.md#rua-机器人直推)。CAD WASM 以局部三角网格做边缘对齐，不会推断 CAD 草图、约束或参数历史。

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

坐标单位为米，Z 向上。position 为镜头位置，target 为注视点。fov 为垂直视场角，取值 1 到 179 度，默认 60。ID 以英文字母开头，后续可用英文字母、数字、下划线和连字符。可通过相机面板、例程 JSON 或普通 Agent 的 `camera_node` 增删和编辑 SIM 相机。面板内的滑块和数值输入同步调整视场角。拖动时吸附到默认角度，普通相机为 60°，内置 Top 为 84°。方向键和数值输入保留微调。已打开的浮窗及视场线框实时预览，保存后写入例程。REAL 的配对镜头仅在当前页面连接期间存在，不写入例程。接入步骤见[设备与录制开发](devices.md#摄像机节点与浮窗)。

## 为 RUA 授权物体几何

在 playground.json 增加可选的 models。每个 ID 指一种已知形状。SIM 和 REAL 用相同声明，真机请先核对型号、装配和实际尺寸。

```json
{
  "models": {
    "part": { "source": "scene/models/part.step", "description": "电机支架" },
    "cup": { "body": "objects/mug" },
    "housing": { "node": "housing-group" },
    "scan": { "source": "scene/models/scan.stl", "scale": 0.001, "largest": true, "faces": 30000 }
  }
}
```

- source、body、node 三选一。source 是工作区根目录相对路径。可单独授权未安装进仿真的实物模型。body 取已加载刚体的局部几何，适用于内置刚体和 objects.xml 中新增的几何。
  node 取已应用视觉层中的静态节点及其子树。根节点的位置、朝向和祖先变换不参与拟合。加载新场景、附加几何或视觉层后再调用。
- ID 由英文字母、数字、下划线或短横线组成，最长 80 字符。description 只写型号特性。不要写实例数量、状态、当前位姿、任务答案或隐私信息。
  拟合使用局部几何，RUA 会话只得到描述、局部尺寸、测量结果和投影。授权会允许多次投影，不能用来保护机密形状。
- 可选 scale 为归一化后的倍率，默认 1。CAD 已转换为米，GLB 已转为 Z 向上。无单位扫描网格可用实测长度除以对应网格长度定标。origin 是缩放后源坐标系中的局部基准（米），默认零。
  quaternion 以 wxyz 排列，默认单位旋转。计算顺序为 `R @ (scale * vertex - origin)`。
  绕局部某轴对称时，symmetry 填 x、y 或 z，表示该轴转角可能不唯一。
- 扫描件先分离物体和背景。largest 只保留面数最多的连通分量，无法分离相互连接的物体。faces 为可选减面目标，保留开放边界、限制相对几何误差，可能无法减到指定面数。处理仅作用于拟合副本。
  核对包围盒、单位和朝向后再用。软体分件或运动关节需分别处理。
- 使用 `robot.models()` 查看声明，`robot.model("part")` 核对局部边界。解析、减面和 Edge-ICP 准备按需进行。同一型号可用于任意多个观测实例。
  修改或撤销声明后，下次调用重新检查授权。详见 [RUA SDK](notebook-api.md#rua-机器人直推)。

## 加载与生命周期

- [配置解析](../../src/workspace/config.js) 从同一份配置派生工位键、机器人布局、遥操、真机和运行环境。
  [文件状态](../../src/workspace/store.js) 保存当前页面内的项目差异，聊天记录由 [会话模块](../../src/create/storage.js) 管理。
- 同一例程并发打开时共享安装任务，完成或失败后释放任务。切换到首个支持遥操的桌面例程时才初始化输入模块。播放当前例程的演示可直接读取活动工作区。播放时收起左右侧栏和顶栏，按演示栏的实际宽度取景。
  退出时先移除演示栏，工作区挂载完成再显示右栏。
- 修改内置资源后重新构建，部署 URL 使用内容版本。共享模型通过只读挂载访问。Agent 列出资料目录时仅读取索引，读取文件时按路径加载。全目录搜索和 Shell 需要实体文件，会读取对应目录的内容。

## 实验室

D01 动作生成和 D03 视频模仿通过 playground.json 的 lab 入口载入各自的 index.js。
两者共享创作侧栏、工作区、聊天、NumPy 执行环境及动作精修技能，保留专用播放器和动作通道。两者均使用双 Wuji Hand 2。旧夹爪动作在读取时转换为手指关节。顶栏显示当前动作或视频进度，未载入和重置后显示 `--:--`。
空闲预览采样框架的 [OS 桌面呼吸](../../src/simulation/idle.js)，不覆盖选中的时间轴，不向真机发送预览帧。

D03 初始化只取首段。其余示例由列表选择或 show_motion 按需下载。
拍摄和导入也写入 `videos/<id>/` 下的 metadata.json、source.*、motion.npz，可有 poster.webp。
动作与 D01 共享 joint_pos、joint_names、fps 等 NumPy 字段，D03 还保留 projected、projected_hands。
精修必须保留关节顺序、帧率、时长和骨架对齐，保存后重新选取片段读取新轨迹。

创意工坊导入普通项目，不能通过声明 lab 选择内置代码。

## 首页和脚本

页面结构、公共 CSS、图标、跳转和示例见[编写例程首页](scene-home.md)。

[例程面板](../../src/ui/home.js) 直接渲染经过清理的 HTML。一级标题显示在面包屑下，能力标签根据配置生成。引导卡与动态控件可以穿插。双语内容应表达相同操作。

```html
<h1>装箱练习</h1>
<a class="guide-card" href="#teleop"><i data-icon="GameHandle"></i><span>选择输入方式</span></a>
<a class="guide-card" href="#teleop/headset"><i data-icon="VrGlasses"></i><span>配置头显</span></a>
<a class="guide-card" href="#chat"><i data-icon="ChartLine"></i><span>读取两只机械臂的关节角度，绘制对比图。</span></a>
<a class="guide-inline" href="#file/notebook.ipynb">运行第一格读取关节</a>
<a href="#workspace">查看场景文件</a>
<output data-state="time"></output>
<button data-run="scene/scripts/check.py">在 SIM 检查</button>
```

聊天卡只填草稿。data-run 只在 SIM 空闲时响应用户点击。动态状态用 data-state 读取帧状态的点分字段。
复杂控件可在带 data-panel 的节点中使用 data-command，由例程的物理扩展和页面模块处理。

| 工作区模块 | 入口与职责 |
| --- | --- |
| scripts/index.js | 主线程页面逻辑。可导出 observe(status, context)，使用 context.detail 查询当前首页。 |
| scripts/visual.js | 导出 `initialize(root, invalidate)`，可异步。静态效果直接添加到 Z 向上的 root，无需返回值。动态效果返回 `(frame, nodes) => { … }` 或带 `update(frame, nodes)` 方法的对象。[渲染器](../../src/rendering/stage.js) 只在存在可调用的帧回调时执行更新。 |
| scripts/physics.js | Worker 的 initialize、reset、beforeStep、step、status、transfer 等钩子。`status(runtime, status)` 可直接写入 status 或返回对象。按需导出，参考 [保温瓶](../../src/scenes/A10_thermos_filling/scripts/physics.js)。 |

双语动态控件可从 `@lite/locales/index.js` 导入 `sceneMessages`，用 `const msg = sceneMessages(zh, en)` 创建随语言切换的字典。
例程私有文案跟随脚本一起导出，共同词条由页面提供。

[模块加载器](../../src/workspace/modules.js) 支持相对路径静态导入、再导出、three、jolt-physics/wasm 和已注册的公共模块。
每个 import 单独起行，避免循环依赖。用 `import { asset } from '@lite/assets'` 获取 scene/assets 中的本地资源 URL。
共享模块包括 `@lite/shared/status-panel.js`、`@lite/shared/barcode/`、`@lite/shared/liquid/`、`@lite/shared/parcel-pose.js`、`@lite/shared/display-palette.js` 及 [公共索引](shared-resources.md) 中的控件。
加载器按需建立链接，项目销毁时释放。脚本具有所在页面或 Worker 的权限。Agent 直接写入或修订的场景 JS、CSS 在重载时按文件路径和当前内容自动放行。
手动修改或直接通过网页下载、文件复制、归档解压工具引入的改动仍需确认。导入第三方例程时保留风险提示。HTML 清理和文件挂载不提供脚本沙箱。

内置脚本直接使用工作区支持的静态导入。私有模块使用相对路径，公共模块使用 `@lite/`。安装器原样复制源码。WebXR、录制和移动预览按需读取同一组脚本，通过同一个加载器链接。
共享工位只决定模型文件的位置，扩展仍属于当前例程。

### 场景坐标与视角

MJCF、视觉 JSON、`visual.js` 的 `root`、`observe` 和视觉 JSON 相机共用以米为单位的右手坐标系，Z 向上。未旋转的机器人朝 +X，左方为 +Y。
多机时先用各自的基座位姿把局部坐标转换到世界坐标。附着在 `nodes.body(id)` 下的对象用该刚体的局部坐标。

- `root.add(mesh)` 直接使用仿真坐标。
  Three.js 的 `getWorldPosition` 读到的是外层 Y 向上的坐标，可以用 `root.worldToLocal(point)` 转回。
  外层观察相机 `scene/models/camera.json` 的 position 和 target 使用 `[x,z,-y]`，其中 `[x,y,z]` 是仿真坐标。
- MJCF 和帧姿态的四元数顺序为 wxyz，Three.js 使用 `quaternion.set(x,y,z,w)`。视觉 JSON 使用 XYZ 内禀欧拉角，单位为弧度。
  MJCF 的 box 写半尺寸，视觉 JSON 和 Three.js 的 box 写全尺寸。
- 原生 Three.js 的圆柱沿 Y 轴，用 `geometry.rotateX(Math.PI / 2)` 使其竖直。视觉 JSON 圆柱以及 GLB 的直接显示和网格提取已统一为 Z 向上，无需额外旋转。

### 模型引用

将需要引用 MuJoCo 对象的扩展数据写入工位的 `robot.json` 的 `bindings`。
例如 `{"task":{"pad":{"$mj":"geom","name":"objects/pad"}}}` 会在编译后将几何体当前编号写入 `runtime.meta.task.pad`。
可引用 body、joint、geom、site、actuator、pair 和 equality。使用关节名与 `qpos` 或 `dof` 取得位置或速度起始地址。
优先给接触几何体命名，匿名接触面只能通过 `contact`、刚体名与该刚体内唯一的 `contype` 组合引用。缺失或歧义会在加载时报告。

[导出助手](../../src/scenes/shared/build/references.py) 生成的 `layout` 记录原始布局。
[加载器](../../src/simulation/references.js) 在启动时重排初值、控制索引、碰撞掩码和渲染刚体映射。
改变关节类型、删除依赖对象或调整同一刚体内的匿名几何体顺序时，需要同步检查并重新生成相关数据。

## SIM 和交接

[机器人状态](../../src/simulation/robot.js) 在加载、重置和切回 SIM 时进入 IDLE，循环播放 OS 桌面呼吸。各机器人分别接受遥操、工作区、全局会话或 RUA 任务。
首次 SDK 控制或 RUA 观测申请该机器人的独占控制权，交互屏按任务来源显示。机器人从当前姿态过渡到工作区初始姿态并进入 RUN。应用持有控制权期间，RUN 始终显示应用名称。释放控制权或取消启动时立即回到 IDLE，从当前姿态平滑恢复呼吸动作。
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

所有普通工作区共用桌面连接入口。D01/D03 单独使用动作通道。以下按浏览器 SDK 与 Gateway 接口列出实际支持范围。真机动作验收需另行授权。

| 例程 | 当前路径和缺口 | 建议实现 |
| --- | --- | --- |
| B01 反馈 | 已有真实关节反馈 | 只读连接即可，缺失反馈逐项显示 |
| B02 关节 | 已有位置目标与关节子集 | 验证关节名、实测角度、子集申请与释放 |
| B03 循环 | 已有 session / loop | 使用真实反馈和实际周期，核对连续运行、停止与异常释放 |
| B04 动力学 | 示例使用 kp、dq 和重力，REAL 不接受这些 MIT 参数 | 重力计算可用匹配模型。完整教学依赖 OS/Gateway 提供受支持的动力学命令和反馈。禁止静默忽略参数 |
| B05 升降台 | REAL 只读，例程调用 lift.move | 读高度保持可用。写入需要机上协议和授权支持，未具备时明确提示 |
| B06 位姿 | 机型对应的 FK、IK | 核对基座、实测关节和工具变换 |
| B07 末端动作 | 根据网关反馈选择末端 | 核对 TCP 与末端控制 |
| B08 灵巧手 | 已有真实手部控制与反馈路径 | 核对实际手型号、左右映射和 bend 使用的控制范围，单手操作避免额外占用不需要的设备 |
| B09 相机 | REAL 能取 RGB，Notebook 已处理深度缺失 | RGB 格可用。深度和反投影按能力执行，缺少深度时明确说明。需要完整深度时另接真实深度来源 |
| B10 标签 | 使用当前画面和已知边长做 PnP | 核对三路相机名义参数、运动时序和实测定位偏差 |
| C01 自动化 | 依赖 home、tags、motion、TCP 和夹爪 | 合并 B06、B07、B09、B10 能力，校验机型、工具、回位目标和标定，再以真实相机完成定位与抓放。禁用 SIM 道具真值 |

B04、B05 以及缺失的标定或深度数据列入独立的 OS/Gateway 联调清单。完整真机验收须有相应设备及机上支持。

- 绑定真实设备时，使用设备身份和可信的机型、关节与标定配置。用户编辑的 SIM 关节顺序、动力学参数、home 及相机位置不能直接替代真实设备参数。
- 保持主线程掌握设备会话。连接、读反馈、写控制分开。保留当前只读、询问和授权模式。项目包、HTML、Worker 和 Agent 文本都不能自行授予控制权。
- 导入、打开、重置、下载和恢复项目不执行真机动作。切换项目、设备或后端时清除旧授权和旧命令。真机动作只经用户选择的 REAL 连接及现有权限流程。取消、断开和错误中断必须释放会话。
