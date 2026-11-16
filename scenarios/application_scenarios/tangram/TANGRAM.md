# 五形拼板

圆形、三角形、正方形、长方形和椭圆散落在木质托盘两侧。用双夹爪把它们逐一送回对应的槽位：有的需要旋转，有的需要先翻面，最后还得放稳。

这是一个小巧的桌面操作场景，适合练习抓取、姿态调整和精确放置。形状很熟悉，但换成机器人来做，每一步都有值得琢磨的细节。

## 可以试试

- 挑一块拼板，从抓取到入槽完成一次完整操作。
- 换一组布局，比较不同朝向下的抓取和翻面方法。
- 观察侧栏的左右手腕画面，换个视角看看夹爪如何靠近、对齐拼板。

场景使用 MuJoCo 模拟拼板接触，共用 WBC 神经逆运动学将末端目标转换为关节位置。初始布局由简单几何分区生成，支持种子复现；放置评估结合槽位、接触和静止状态，让“放进去”和“放稳了”都能被观察到。

## 开始体验

在 Web Visor 中选择本场景，拖动手腕控制柄靠近拼板，再用左右抓取按钮夹取和释放。可以先挑圆形熟悉操作，再挑战需要对齐的形状。侧栏会同步显示左右手腕相机画面。点击“重置物体”就能换一组布局，重新试一遍。

---

## 本地运行与布局

从统一入口 `uv run --no-sync python -m playground.main` 选择本演示，或直接启动：

```bash
uv run --no-sync python -m playground_lite.scenarios.application_scenarios.tangram.scene --seed 7
```

`--orientation upright|inverted|mixed` 选择正放、倒放或混合，`--assembled` 从全部入槽的状态开始。固定种子与布局编号可以复现初始位姿。

添加 `--renderer mujoco` 使用本地窗口：J / K 操作左右夹爪，H 张开，O 生成新布局，Backspace 重置机器人与布局，Space 暂停，Q 退出。`--xr` 接入 XR 输入。

## 相机预览与开发入口

双末端相机随场景启动，网页侧栏和本地窗口均显示实时预览。两种可视化后端共用同一相机实现。

`layout.py` 根据旋转后的物体边界、模型原点偏移与桌面高度直接生成布局；准备阶段只做几何计算。`scene.py` 管理物体、槽位和放置评估，`observation.py` 负责双目实时预览。模型、纹理和来源信息位于 `assets`。

几何检查入口如下，默认检查三种朝向各 100 个布局、种子复现及生成耗时：

```bash
uv run --no-sync python -m playground_lite.scenarios.application_scenarios.tangram.resources.validate_layouts
```
