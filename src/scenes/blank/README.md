# 我的第一份例程 · My first project

这是一个独立的浏览器工作区。编辑后点击右上角重置，让仿真重新读取配置。刷新或关闭页面会丢失本地文件与聊天，请先在工作区导出 ZIP。左侧「导入」会把 ZIP 作为新例程打开。

## 先改变小船的位置

在 scene/models/objects.xml 找到 benchy。pos 是以米为单位的 x、y、z，桌面高 0.74 m。改变前两个值，保持初始高度略高于桌面。freejoint 让物体能受力移动。
添加一个红色方块时，在 worldbody 里加入下面的内容。size 是半边长，mass 用千克。

    <body name="cargo" pos=".45 -.15 .775">
      <freejoint/>
      <geom type="box" size=".03 .03 .03" mass=".06" rgba=".9 .2 .1 1"/>
    </body>

## 编辑小船的形状

`scene/models/benchy.obj` 保存顶点和三角面。试着让 Agent 把每个顶点的第三个坐标乘以 0.8，压低船舱，再重置场景。
也可以在 Notebook 中用 `from metalbrew_sdk.rua import RUA` 和 `mesh = RUA().model("scene/models/benchy.obj", scale=0.002)` 读出以米为单位的网格，供相机位姿精修使用。
缩放与 objects.xml 一致。

## 加入自己的模型

将 part.step 导入 scene/models/，在 objects.xml 的 asset 中加入 `<mesh name="part" file="part.step"/>`，再在新刚体里写 `<geom type="mesh" mesh="part" mass=".05"/>`。
重置后检查尺寸和接触。STEP、IGES 自动换算成米，BREP 默认按毫米读取，OBJ 和 STL 保留原数值。文件菜单可另存三角 OBJ。发布前确认源文件可公开，保留设计参数和生成脚本，清理临时副本。

## 从道具到完整例程

1. 在 playground.json 的 title、summary 分别填写中英文名称和简介。当前是带升降柱的 LV1 动力学模型。模型、关节绑定和渲染映射须一致。
   遥操需要支持逆运动学的 workcell 基座，仅打开开关不足以切换模型。
2. scene/models/world.xml 引用公共机器人。objects.xml 引用 /assets/worktable.xml，私有网格与纹理按 objects.xml 相对路径加载。
   修改 camera.json 调整初始视角。
3. 编辑 scene/ui/home_zh.html 和 home_en.html。用段落、步骤、图标、实时读数和链接组织页面。
   #chat 填入聊天草稿，#workspace 打开工作区，#file/README.md 打开文件。不要在首页内嵌脚本。
4. scene/ 只放场景标准文件。可新建 notebooks/notebook.ipynb，独立页面放在 panels/，在 playground.json 的 panels 数组中声明。设备操作和计算脚本放在 tasks/。复杂交互可新增 scene/scripts/index.js、physics.js、visual.js。visual.js 导出 initialize(root, invalidate)，可直接使用 Three.js。视觉扩展在 frame.reset 时恢复初始效果，详见 /docs/scene.md。
   让 Agent 读取 /skills/workshop/SKILL.md、/docs/workshop.md、/assets/index.json 和 /docs/home.css，按你的目标创建和测试。
5. 检查重置、碰撞、两种语言、导入与导出。发布会公开工作区文件，请清理凭据、私有图片和无关输出。发布前核对封面、作者、简介和社区约定。公开邮箱可留空。

## English

Edit the boat position in scene/models/objects.xml and reset.
Coordinates are metres, box sizes are half extents and the tabletop is 0.74 m high.
Try adding the cargo body above. Set bilingual titles and summaries in playground.json.
Keep the robot's world, bindings and visuals in sync.
Edit both home pages, link #chat, #workspace or #file/README.md, and optionally add notebooks/notebook.ipynb. Keep HTML panels in panels/, task scripts in tasks/, and only standard scene files in scene/.
Ask the Agent to follow the workshop skill for simulation hooks, shared assets and testing.
Export before refreshing. Publishing shares the workspace publicly.
Remove secrets and private files first. A public contact email is optional.

Try scaling the third coordinate of each vertex in `scene/models/benchy.obj` by 0.8 and reset.
For camera pose fitting, load the same triangles with `RUA().model("scene/models/benchy.obj", scale=0.002)` to
match objects.xml.

Import a STEP file next to objects.xml and reference it in a named mesh as shown above.
STEP and IGES convert to metres. BREP assumes millimetres. OBJ and STL keep their numeric coordinates.
Check dimensions and contacts after reset.
Keep redistributable sources and generators, then remove unnecessary exports before publishing.

3DBenchy by Creative Tools, CC0 1.0.
Reduced and centred mesh from <https://github.com/CreativeTools/3DBenchy/blob/master/Single-part/3DBenchy.stl>

## 封面与发布 · Cover and submission

在工作区点「发布」选择自行发布或由 Agent 检查和精简。自动生成或上传的封面保存在 scene/ui/preview.webp。ZIP 上限为 4 MiB，审核通过后才会公开。请另存管理码，以便查询结果或撤回。

Choose manual or Agent-assisted publishing. The cover is saved to scene/ui/preview.webp.
Packages are limited to 4 MiB. Save your private management code to check the review decision or withdraw.
Only approved projects are public.
