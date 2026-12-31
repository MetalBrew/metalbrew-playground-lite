# MetalBrew WorkShop 创作与发布

## 动作

选择「动作」筛选社区作品。导入后在「动作工作室」中校验并创建独立副本，不会自动播放。
工作区的 `actions/<分类>/` 决定列表分组。移动整个动作文件夹即可更换分类。空分类不显示。
`category.json` 可设置 `name`、`order`、`expanded`，用 `inbox: true` 指定一个接收新作品的目录。`preset.json` 标识按需下载的内置动作。

桌面端点击自己的动作右侧的「发布」，或让 Agent 用 `list_motions` 确认 ID，再用 `workshop` 的 `check` 和 `publish` 提交给用户确认。
投稿只含该动作的 metadata.json、motion.json、motion.npz、可选的 speech.flac 和封面。请检查元数据内的脚本、台词、音乐及授权。
需要移除私密信息时先修改并重新生成。内置示例不能直接投稿。管理码仅供用户保存。

## 一份可以交给别人的例程

从「探索」旁的「创意工坊」进入画廊。桌面端点「发布我的例程」或左侧「新例程」，得到空例程。可将例程 ZIP 拖到例程列表，或点左侧「导入」选择文件。
动作 ZIP 在「动作工作室」的动作列表中拖入或导入，在自己的动作右侧点「更多」可导出。画廊的「导入例程」下载公开项目并创建独立副本。本地和画廊导入的例程均分配独立工作区，删除本地副本不会撤回投稿。
刷新会清空本地工作区和聊天。离开前导出 ZIP。

空例程提供 LV1、升降柱、工作台和一艘 3DBenchy。先把小船改到桌面另一侧，添加两条停靠导轨，再做一个引导用户停船的首页。设计目标可以是让用户在一次尝试后看到船是否停稳。
需要遥操时，优先选一个已有遥操模型的工作区作起点，核对分发许可。

作品和评论都需要审核，通过后才对外显示。发现违规内容可以举报。作品管理码用于管理自己的投稿，评论移除由管理员处理。

## 文件与路径

项目根目录是 /workspace/例程ID/。聊天可能绑定另一个目录。用 inspect_environment 查 active、cwd 和 backend，跨项目编辑用绝对路径。
运行、拍摄和检查都作用于当前打开的项目。Agent 的 workshop 的 create 操作 返回独立 ID 和路径。先保存设计和进度再用 open_scene 打开，切换会结束当前轮。

| 文件 | 编辑方式 |
| --- | --- |
| playground.json | title 和 summary 提供 zh、en。home 使用 scene/ui/home_{lang}.html。scene 和 objects 指向模型入口。mode、model、teleop、real 描述工位与能力。每台机器人的机型和末端写在 robots[].model 和 robots[].effector。 |
| README.md、notebooks/notebook.ipynb | 说明场景目标、复现步骤、依赖、素材作者及许可。Notebook 可选。用稳定的 cell id，重启后从第一格运行。 |
| panels/、tasks/ | [工作区面板](formats/playground.md#工作区面板)的 HTML、CSS 和页面 JS 放在 panels/。Worker JS 和 Python 任务脚本放在 tasks/。scene/ 仅放场景标准文件。 |
| scene/models/world.xml、objects.xml | 前者是基础世界，后者放可独立应用的增量物体、灯、相机与约束。主世界网格相对 scene/，增量 CAD、网格和 PNG 相对物体文件所在目录。 |
| scene/models/robot.json、scene.gltf、camera.json | 动力学关节 home、工作站 initial.qpos 与控制映射随模型而定。同步维护 glTF 节点、网格、关节索引。camera.position 与 target 是渲染器的相机和目标。需要时检查 mounts.xml 中的任务附件和 poses.json 中的起始姿态。 |
| scene/ui/ | home_zh.html、home_en.html、可选 panel.css 和 preview.webp。预览图随 ZIP 导出。 |
| scene/assets/ | 例程独有网格、纹理、说明及授权文件。自定义脚本可从 @lite/assets 导入 asset 后调用 asset('label.png')。 |
| scene/scripts/ | 仅放首页、物理、渲染、录制等场景标准扩展。 |
| scene/teleop/ | 可选 demo.json 与 demo.mbxr。清单的 file 使用工作区路径。轨迹须与模型、物体顺序和末端一致。 |

新道具优先保留 CAD、MJCF、参数化脚本或可读网格。可将内置刚体[导出为局部网格](scene.md#编辑和复用几何)，按需用于物理、视觉或位姿精修。发布前按下文核查中间副本。

只读公共资源的完整清单在 /assets/index.json。
机器人入口 /assets/models/lift.xml、标准桌 /assets/worktable.xml、其他道具和 CAD 模型都以实际清单为准。
用 read_file 查询，用 write_file 的 from 参数复制。公共模型直接引用，需要改动时再复制。
IconPark 按 /assets/icons/index.txt 查名称，页面根据 data-icon 按需加载。
共享模块和脚本契约见 /docs/scene.md。

## 添加一件可抓取的货物

在 objects.xml 的 worldbody 内加入下列内容。坐标为米，姿态用弧度或 wxyz 四元数，box 的 size 是半尺寸。桌面高度是 0.74 m。货物初始底面比桌面高 5 mm，避免穿插。
先预览，再应用，检查 contacts 和静置后的高度。

```xml
<body name="parcel" pos=".42 -.13 .775">
  <freejoint/>
  <geom type="box" size=".02 .02 .03" mass=".05" rgba=".85 .4 .12 1"/>
</body>
```

用 scene preview / apply 指定物体 XML。增量约束只关联增量对象。大范围改动主世界、相机、脚本或配置后重置。SDK 从真实模拟状态读取反馈，默认 IDLE 播放 OS 桌面呼吸。
检查从待命到工作姿态的往返路径，以及 RUN 时的工作姿态。抓取前测量目标和手腕姿态，为手指留出净空。退出待命并重新启用时也要检查手腕是否擦过桌子。
RUA 会话只通过相机与机器人自身反馈观察，适合验证不依赖世界状态的操作。普通聊天可编辑工作区、运行 Notebook、分析接触和修正场景。

仅用于显示的物体可另存为 scene/assets/guide.json，使用 scene preview / apply 或把路径写入 playground.json 的 visual。
物理几何和显示层可共存，显示层不会自动参与碰撞。相机和显示层的虚拟视角使用 Z 向上。

```json
{"nodes":[{"id":"mark","type":"box","size":[0.1,0.08,0.002],"position":[0.48,0.16,0.742],"color":"#ef943c"}],"cameras":[{"id":"dock","position":[0.9,-0.45,1.1],"target":[0.48,0.16,0.74]}]}
```

## 写一个有操作入口的首页

先写目标、初始条件和一个可以验证的结果。再穿插小标题、富文本、按钮、数据和代码链接。
完整公共 CSS 在 /docs/home.css，支持的标记、链接及例程参考见 /docs/scene-home.md 与 /examples/。两个语言文件提供相同的能力，不内嵌脚本。只展示实际可用的入口。

```html
<h1>把小船停进码头</h1>
<p>拖动船身，让船头进入两条导轨之间。松手后观察船尾有没有碰到导轨。</p>
<nav class="guide-stack">
  <a class="guide-card" href="#chat"><i data-icon="Sailboat"></i>
    <span><strong>再造一个泊位</strong><small>在桌面另一侧添加第二组导轨，检查两艘船能否并排停靠。</small></span>
  </a>
  <a class="guide-inline" href="#file/scene/models/objects.xml">查看船和导轨的尺寸</a>
</nav>
<output data-state="time"></output>
```

聊天链接填入草稿。#workspace 打开文件面板。#teleop、#teleop/headset 和 #demo 需要匹配的遥操或录制能力。
按钮 data-run 指向工作区 .py 或 .js 文件，只由用户在空闲 SIM 中点击运行。

### 动态行为

可在首页放置 `<output id="elapsed"></output>`，在 scene/scripts/index.js 读取状态。用 textContent 更新值，不把第三方文字写成 HTML。
状态更新频繁，避免逐帧重建页面。

```js
export function observe(status, { detail }) {
  const output = detail.querySelector('#elapsed');
  if (output && Number.isFinite(status.time)) output.textContent = status.time.toFixed(1) + ' s';
}
```

工作站自定义命令可在 data-panel 中用 data-command，页面端 action(name, button, { command }) 发送参数，scene/scripts/physics.js 在 Worker 侧处理，status 返回可显示的状态，再由 observe 渲染。
Agent 可查阅 `/examples/A03_parcel/scripts/index.js` 和同目录的 `physics.js`。渲染效果用 scripts/visual.js。
主线程和物理 Worker 不共享 DOM。使用相对路径的静态 ESM 导入，每条 import 独立一行，避免循环。可用 three、@lite/shared/status-panel.js 等已注册库。
涉及液体等功能先检查所需引擎和资源。不要植入外部跟踪、自动下载或后台控制。

## 发布前逐项验收

1. 在空闲 SIM 中重置，检查工作台、物体、灯光、相机、碰撞、关节和各机器人末端。仅声明实际可用的功能。不要用真机测试第三方脚本。
2. 切换中英文、浅深色，逐个点开入口。检查脚本报错、Notebook 重启运行和资源路径。导出后重新导入独立副本，确认不依赖原槽位或私有缓存。
3. 整理 README 与许可，逐个核对包内文件。去掉个人信息、设备地址、密钥、未授权图片及私有数据。发布会排除 runs/、聊天和 Notebook 输出。其他工作区文件会进入 ZIP。
   自动检查无法判断文件内容是否含秘密。
4. Agent 用 workshop 的 check 操作检查文件、配置、导入和当前机器人布局的模型编译，检查返回的路径与体积。ZIP 最多 4 MiB，展开最多 128 MiB、3000 项。
   过大时精简网格、图片或录制，保留依赖和许可。
5. 点击工作区「发布」，选择「我自己发布」或「Agent 帮我发布」。后者打开聊天并填入可编辑的发布任务，发送后开始检查。默认从场景相机取景，已有自定义封面可复用。
   可拍摄当前视角、上传 PNG/JPEG/WebP 或恢复默认视角。图片会裁为 16:9，保存到 scene/ui/preview.webp。
   Agent 应在用户明确要求后调用 workshop 的 publish，拍摄当前视角并在聊天输入框上方展示发布确认面板。普通提问使用 ask_user，可传入 options 供用户点选，也可自由回答。
   回答问题不会授权投稿。
6. 用户本人核对封面、标题和简介，填写用户名，勾选一次确认已阅读文件清单、同意社区约定并公开内容，再提交审核。清单和约定按需展开。可展开文本查看内容，长文件显示前 200 KB，请在工作区核对全文。
   授权仅限当前压缩包，更换封面需重新确认，文件变更需重新发起发布。取消面板不会提交。只在愿意公开联系方式时填邮箱。保存私密管理码，用画廊「管理我的投稿」查看审核结果或撤回。审核通过后才公开。
   驳回后根据原因修改再提交。新评论提交后显示「待审核」，仅管理员和提交评论的标签页会话可见。刷新或重新打开作品仍能查看状态，会话结束后不再显示未公开评论。
   管理员从「设置 → 通用 → 管理后台 → 社区审核」按状态浏览例程与评论，点击带「评论」标签的条目可逐条通过或驳回。通过后其他访客才能看到。评论无法自行撤回，可通过举报申请管理员移除。
   请勿把管理码写进工作区或聊天。
7. 画廊按标签页会话去重统计成功导入和点赞，公开汇总数。导入例程时，阅读风险提示并选择「取消」或「继续导入」。
   导入器检查配置、双语首页、Notebook、场景脚本语法与引用、模型和资源，在独立 Worker 中编译各执行器的 MJCF，通过后才创建工作区。导入前确认来源和许可。社区审核不能保证代码安全。
   例程在沙箱中运行，自动运行的代码仍能改动项目文件和仿真。导入前检查 ZIP。发现异常时使用详情内的举报入口，涉及评论请附原文。

## Agent 的体积精简流程

先用 workshop 的 check 查看 ZIP 总字节数、上限、最大的 15 个源文件和路径。ZIP 已超过限额时仍会返回体积排序。先查清谁在使用大文件，再调整。

- 工坊检查、公开文件清单和提交共用同一份筛选结果。自动排除 runs/ 和有 CAD 原件、带 Lite 标识的预编译压缩网格。工作区与常规导出保留缓存。
  检查会从发布包重新加载场景，确认接收者只用包内文件和公共资源就能运行。Meshopt 渲染数据、独立 OBJ、运动关节和碰撞体不会按同名规则删除。
- 查看 `geometry.cad`、`geometry.meshes` 和 `geometry.matchingCADNames`。最后一项只提示哪些网格与 CAD 同名。
  对照实际引用、变换和几何，确认网格是否承担碰撞、材质或独立修改。异名文件也可能重复。
- **优先保留可再编辑的源件。** 核查 CAD 的作者、路径、客户信息等元数据和再分发许可，明确用户允许公开哪些内容。保留设计参数、生成脚本、MJCF、必要的纹理与碰撞体。
  能直接使用 STEP 等原件时，让物理、视觉和定位共用它，移除经授权且可再生成的临时导出。仅有网格时优先选可读的表示，几何允许才减面。不得为压缩体积丢掉唯一源件。
- 搜索 playground.json、MJCF include、glTF buffer 和 image、脚本、Notebook、首页、演示清单中的引用。动态拼出的路径也要核对。识别重复副本、测试截图和缓存。
  只清理确定无需交付且获得授权的文件。公共机器人和桌子直接使用资源挂载，例程专用资源不能移到站点外。
- 根据展示尺寸缩小超大图片。保留透明通道、标定图、二维码和纹理细节。确认网格和脚本采用新路径后再清理旧文件。不要把二进制嵌入 Notebook 或 JSON。不要删除许可、英文首页或正常运行所需的录制来凑体积。
- 对只有顶点、三角面和注释的 OBJ，先生成独立副本。例如调用 workshop 时传入下列参数。

```json
{"action":"simplify","path":"scene/models/benchy.obj","output":"scene/models/benchy-small.obj","faces":4800}
```

工具按需加载 meshoptimizer，保留边界和注释。faces 为目标值，几何误差约束可能让实际面数更高。带 UV、法线、材质或非三角面的文件不能用此操作。
不要对机器人关节、精密接触面、标定物或带绑定的 glTF 盲目减面。

- 把引用指向新文件，在原视角比较轮廓、比例和遮挡。重新编译并检查质量、接触、静置和抓取。若结果退化就恢复原路径。验证通过后按授权处理旧资源、再次 check，记录成包前后的字节数。
  仍超限时解释最大来源和可选取舍，停止投稿。
