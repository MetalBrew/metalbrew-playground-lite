# 曲面文字雕刻

给机器人一支雕刻棒，在蓝色曲面厚块上刻下文字。刀具始终沿局部曲面法线定向，先刻出字符的内外轮廓，再用往复刀路铣去笔画内部，留下清楚的凹槽。

## 可以试试

先在「曲面类型」选框选择**球面、波浪面、复合函数面或圆柱弧面**，再从「雕刻文字」选择 **M、A、B、8、MB、CNC 或 2026**。预览工件后，点击「开始雕刻」，右侧夹爪就会握着雕刻棒开始加工。留意 B 和 8 的内部留白，以及刀具沿曲面不断变化的倾角。

想靠近看？直接旋转、缩放三维视角。点击「暂停 / 继续」观察某次进刀；点击「重置物体」更换工件，再点击「开始雕刻」重做一次，或用「自动 / 手动」接管右臂，拖动目标体验贴面雕刻。整个场景都可以通过浏览器操作。

## 能用它做什么

这是一个从字形到机器人运动的完整小例子：把二维填充路径映射到曲面，计算刀具朝向，再让机械臂执行。你可以用它尝试曲面标记、机器人铣切路径、不同字体和走刀顺序，也可以替换工件形状，观察轨迹跟随的变化。

场景复用项目的 WBC 逆运动学与夹爪控制，用 Pillow 生成字形，ContourPy 提取轮廓，再用往复扫描生成内部填充刀路，MuJoCo 高度场记录刀尖经过后的表面变化；网页查看器和本地 MuJoCo 展示同一份雕刻结果。

---

## 本地运行

在仓库根目录启动统一入口：

```bash
uv run --no-sync python -m playground.main
```

进入 `playground_lite/scenarios/application_scenarios`，选择 `surface_engraving/scene.py`，点击「运行 / 重置实验」，打开独立实验页面。默认主页端口为 8080，独立演示为 8081。

也可以直接运行：

```bash
uv run --no-sync python -m playground_lite.scenarios.application_scenarios.surface_engraving.scene
uv run --no-sync python -m playground_lite.scenarios.application_scenarios.surface_engraving.scene --text MB
uv run --no-sync python -m playground_lite.scenarios.application_scenarios.surface_engraving.scene --renderer mujoco
```

`--surface 球面`（也可选波浪面、复合函数面、圆柱弧面）设置初始曲面。`--text` 接受 1–4 个英文字母或数字，可含空格。`--no-auto` 从手动模式开始，`--xr` 接入已配置的 XR 输入。网页端口使用 `WEB_VIEWER_PORT`。

本地窗口按 F1–F4 选择曲面，1–7 选择文字，E 开始雕刻，A 切换自动／手动，O 更换工件，Space 暂停，Backspace 重置场景，Q 退出。

## 实现入口

- `scene.py`：命令行入口、工件、固定工具、刀尖驱动的高度场切削及自动刀路跟随。
- `toolpath.py`：曲面高度与法线、字形掩码、刀具半径偏置、轮廓与填充刀路，球面及函数曲面解析法线。

切削时仅同步当前局部高度场到碰撞模型；刀路累计长度在重置时计算，控制周期只做常数时间的进度查询。

字符使用 Matplotlib 自带的 DejaVu Sans Bold 字体。直径 4 mm 的平底刀先沿半径偏置后的内外轮廓走刀，再以 3 mm 行距填充笔画，切深 6 mm，进给速度 87.5 mm/s；起步保留五秒目标渐入，后续按刀路移动。夹爪与雕刻棒采用固定装配，手动张开夹爪不会掉落工具。

表面去除采用几何高度场模型，保留工件厚度并更新实际表面，不计算切削力、切屑或材料断裂。机器人与桌面、工件的固定碰撞约束继续生效，刀具切削端通过几何去除材料，刀杆仍参与碰撞约束。
