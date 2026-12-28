# 编写例程首页

编辑工作区里的 `scene/ui/home_zh.html` 和 `scene/ui/home_en.html`，保存后重置场景。切换语言会直接读取工作区的另一份 HTML。
页面运行在独立 iframe 中。宿主同步主题、字体和图标，CSS 仅作用于当前页面。面板与物理扩展、视觉脚本使用不同的模块实例，通过状态和指令交换数据。
页面可以包含普通 HTML、示意图、动态数据、控件和跳转。两种语言保留相同的链接目标、状态路径和控件标识。
仅在可操作页面有意义的引导文字可标记 `data-interactive`，只读预览会一并隐藏它和操作入口。内置例程的源文件放在 `src/scenes/<ID>/ui/`，安装时进入工作区。

用当前工位的一件具体任务开场，说明从哪里开始、怎样判断成功。把实时读数、操作入口和步骤放在需要它们的段落附近。聊天草稿写成能实际执行的任务，例如操控机器人、修改场景、补充 Notebook 或测量结果。
区分 SIM 与 REAL 的实际能力。建议首屏就有可用的入口或实时控件。桌面选中例程后会先显示首页，场景就绪后启用交互。按说明区宽 275 至 450 像素检查明暗主题。
常用内容约占 0.7 至 1.5 个面板高度。把可选原理和长表格放进原生 `details`，正文默认可见。

## 可复制的起点

```html
<h1>把杯子放稳</h1>
<p>把杯子搬到桌子另一侧。放开后，观察杯底是否仍贴住桌面。</p>

<a class="guide-card" href="#teleop">
  <i data-icon="GameHandle"></i>
  <span><strong>开始遥操</strong><small>选择输入方式，试着让夹爪靠近杯身。</small></span>
  <i data-icon="Right"></i>
</a>

<h2><i data-icon="Aiming"></i>第一次搬运</h2>
<ol class="guide-steps">
  <li>从侧面接近杯身，留出手指合拢的空间。</li>
  <li>夹住后先抬高一点，确认杯子没有滑动。</li>
</ol>

<section class="guide-grid">
  <div class="guide-stat">机器人<output data-state="robot.state">—</output></div>
  <div class="guide-stat">接触数<output data-state="contacts">—</output></div>
</section>

<aside class="guide-note">
  <i data-icon="Tips"></i>
  <p>想换一个物体？查看<a class="guide-inline" href="#file/scene/models/objects.xml">物体定义</a>。</p>
</aside>

<nav class="guide-stack" data-interactive>
  <a class="guide-card" href="#chat">
    `<i data-icon="Camera"></i>`
    <span>在仿真里把杯子移到右侧，用腕部相机检查杯子是否直立。</span>
  </a>
  <a class="guide-inline" href="#workspace">浏览工作区</a>
</nav>
```

## 通用样式

[公共 CSS](../../ui/home.css) 在例程正文内生效，自动跟随 Lite 配色、字号、圆角和间距。普通标题、段落、列表、引用、代码、表格、图片和折叠说明直接用 HTML 标签。
布局类可以自由嵌套和组合。

| 写法 | 效果 |
| --- | --- |
| `guide-stack`、`guide-row`、`guide-grid` | 纵向排列、可换行的横排、按可用宽度分栏 |
| `guide-box`、`guide-note` | 自由内容面板、紧凑图文提示。提示的正文放入一个 p 或 div |
| `guide-stat`、`guide-tag`、`guide-caption` | 强调 strong 或 output 内的读数、短标签、图注 |
| `guide-steps` | 给 ol 的直接子项自动编号 |
| `<i data-icon="Camera"></i>` | 在指定位置显示 IconPark 图标，区分大小写。用 `<i data-icon="Skill"></i>` 的写法表示聊天技能。按单个 SVG 从源站加载。用 search 在 `/assets/icons/index.txt` 搜索中英文名称、分类或关键词。用 read_file 读取 `/assets/icons/Camera.svg` |
| `guide-card`、`guide-inline` | 统一入口卡片、行内链接。图标、标题、正文和容器均由页面作者排布 |
| `<img src="assets/part.webp" alt="夹持位置">` | 显示工作区 scene/assets/part.webp。支持 img、video、audio、source 的 src。私有媒体跟随 ZIP |

正文使用 HTML 的 `strong`、`code`、`pre`、`ol` 等元素。
用 `guide-card` 包含图标、文字和箭头，文字区的 `strong` 和 `small` 分别表示标题和可选副标题。并排的短入口用 `nav.guide-grid`，窄栏自动换行。
用 `guide-stack` 组合多个聊天任务。

标题、小标题、正文和卡片行高分别使用 `--guide-title-line`、`--guide-heading-line`、`--guide-body-line` 和 `--guide-card-line`。
正文顶层按相邻元素分配间距。
章节前、标题下、段落间、卡片间、步骤间分别使用 `--guide-section-gap`、`--guide-heading-gap`、`--guide-paragraph-gap`、`--guide-card-gap`、`--guide-step-gap`。
避免用空段落或多层外边距撑开版面。

链接使用 `#teleop`（顶栏输入方式与 IK 选择）、`#teleop/headset`（顶栏头显配置）、`#demo`（播放本例程的遥操录制）、`#workspace`、`#file/项目内路径` 或 `#chat`。
文件路径从项目根开始，目标必须存在。遥操未启用时自动移除对应入口。有录制的例程将 `#demo` 紧接在遥操入口后面，并保留在 `data-interactive` 容器外，让手机只读预览也能直接播放。
没有配置 demo 时不显示播放链接。图标和文字在 HTML 中直接写出。聊天只填入草稿，默认使用正文，指定 data-prompt 时采用该属性。

## 动态内容和扩展

- `output[data-state]` 支持点分字段，如 time、contacts、robot.state、robot.task 或物理扩展提供的状态。缺失时显示长横线。
- `<button data-run="scene/scripts/check.py">检查</button>` 在用户点击且 SIM 空闲时运行项目脚本。不要在页面加载时自动执行。
- 自定义交互可将一组控件放入 `<section data-panel>`，用 data-command 和例程模块响应。用于挂载的 data-panel 只取第一处。其余说明、状态输出和操作链接可随意穿插。
  自定义 SIM 操作同时通过 [scene_command](scene.md#例程指令) 提供给 Agent。面板与工具复用消息构造逻辑，控制值跟随仿真状态同步，保留用户正在编辑的输入。
- 为自定义元素加类，在 `scene/ui/panel.css` 中编写样式，样式作用域为 `#example-page`。切换例程时，桌面预览会同时读取当前语言的 HTML 和面板样式。
  首屏控件的样式应放在该文件中，避免依赖运行脚本初始化。
  可复用变量 `--guide-gap`、`--guide-pad`、`--guide-radius`、`--guide-bg`、`--guide-tint`、`--guide-accent` 和 `--ink`。
  优先用容器查询适配可调整宽度的面板。HTML 会清理内联样式、脚本和事件属性。仅运行可信来源的扩展。
- 参考[标签定位](../../scenes/B10_tags/ui/home_zh.html)和[传送带](../../scenes/A03_parcel/ui/home_zh.html)。
  工作区聊天可读取 `/docs/scene-home.md`、`/docs/home.css` 和 `/examples/<ID>/ui/home_zh.html`。
