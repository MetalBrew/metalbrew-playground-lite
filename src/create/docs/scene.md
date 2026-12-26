# 场景资源与扩展

先读 [例程配置](formats/playground.md) 和 [仿真操作](simulation.md)。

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

工作区导入的模型放在 `scene/models/`。`/file` 附件在 `tmp/attachments/`，`/media` 图片和视频在会话的 `/media/`，需要给例程使用的源文件可复制到模型目录。先确认尺寸、坐标方向和原点。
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
{"action":"export_obj","source":"tmp/attachments/part.step","path":"scene/models/part.obj"}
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
- 位姿精修。使用 [RUA.model 和 RUA.pose](sdk.md#rua-机器人直推)。CAD WASM 以局部三角网格做边缘对齐，不会推断 CAD 草图、约束或参数历史。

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
  修改或撤销声明后，下次调用重新检查授权。详见 [RUA SDK](sdk.md#rua-机器人直推)。

## 首页和脚本

页面结构、公共 CSS、图标、跳转和示例见[编写例程首页](scene-home.md)。

例程面板直接渲染经过清理的 HTML。一级标题显示在面包屑下，能力标签根据配置生成。引导卡与动态控件可以穿插。双语内容应表达相同操作。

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
| scripts/visual.js | 导出 `initialize(root, invalidate)`，可异步。静态效果直接添加到 Z 向上的 root，无需返回值。动态效果返回 `(frame, nodes) => { … }` 或带 `update(frame, nodes)` 方法的对象。渲染器只在存在可调用的帧回调时执行更新。 |
| scripts/physics.js | Worker 的 initialize、reset、beforeStep、step、status、transfer 等钩子。`status(runtime, status)` 可直接写入 status 或返回对象。按需导出，参考 [保温瓶](../../scenes/A10_thermos_filling/scripts/physics.js)。 |

双语动态控件可从 `@lite/locales/index.js` 导入 `sceneMessages`，用 `const msg = sceneMessages(zh, en)` 创建随语言切换的字典。
例程私有文案跟随脚本一起导出，共同词条由页面提供。

模块加载器支持相对路径静态导入、再导出、three、jolt-physics/wasm 和已注册的公共模块。
每个 import 单独起行，避免循环依赖。用 `import { asset } from '@lite/assets'` 获取 scene/assets 中的本地资源 URL。
共享模块包括 `@lite/shared/status-panel.js`、`@lite/shared/barcode/`、`@lite/shared/liquid/`、`@lite/shared/parcel-pose.js`、`@lite/shared/display-palette.js` 及 @lite/ui/ 下的公共控件。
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
