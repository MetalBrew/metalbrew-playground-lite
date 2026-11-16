# 基础操作

杯子和瓶子就在桌上，试着用机器人的双手拿起它们、换个位置，再稳稳放下。这个场景把 Semi LV1 的腰部、双臂和 WUJI Hand2 灵巧手放在一起，让你直观感受手臂姿态、手指动作和物体接触之间的配合。

## 可以试试

- 调整手腕的位置和朝向，比较不同抓取姿态的效果。
- 用双手分别操作桌面物体，探索双臂协作的动作空间。
- 接入 XR 手部输入，体验从人的手势到机器人手指的动作映射。

场景通过项目 WBC 的神经逆运动学求解关节位置，通过 ONNX Runtime 在 CPU 上推理；MuJoCo 模拟桌面物体与双手的接触。开发者可以从这里尝试新的抓取姿态、输入映射和控制方法，也可以复用这套机器人与末端控制基础，搭建自己的操作场景。

## 开始体验

在 Web Visor 的 `playground_lite/scenarios/application_scenarios` 系列中选择 `basic_operation`，拖动左右手腕的三维控制柄，再点击“左手抓取 / 松开”或“右手抓取 / 松开”。在「IK 解算器」中可以切换 WBC 和 Mink，比较同一目标下的手臂姿态，默认使用 WBC。先从靠近杯子、调整手掌朝向开始；随时可以暂停观察，或重置物体再来一次。

---

## 本地运行与输入

在项目根目录运行统一入口，选择本演示：

```bash
uv run --no-sync python -m playground.main
```

也可以直接启动：

```bash
uv run --no-sync python -m playground_lite.scenarios.application_scenarios.basic_operation.scene
```

默认使用网页查看器（`--renderer web`）。添加 `--renderer mujoco` 打开本地 MuJoCo 窗口；以 Ctrl + 鼠标拖动目标，J / K 切换左右手抓取，H 张开双手，Space 暂停，O 重置物体，Backspace 重置场景，Q 退出，W / M 选择 WBC / Mink。

添加 `--xr` 接入 XR，R 重置输入参考。`--ip`、`--port` 设置 XR UDP 接收地址与端口；网页端口使用 `WEB_VIEWER_PORT`。

灵巧手场景仅接受头显 App 的灵巧手模式。该模式自动使用系统识别的视觉手或手柄，由 App 将手柄 skill 转成相同的 26 节点骨架；上位机统一重定向，不再解释手柄按键生成手型。夹爪及 Glove 模式不会驱动本场景的灵巧手。

## 开发入口

`controllers.py` 负责手部输入映射和手指／夹爪控制，`kinematics.py` 对接 WBC、Mink 与场景坐标，`scene.py` 组合机器人、关节位置驱动与接触仿真，`environment.py` 定义桌面物体，`runtime.py` 组织运行和交互。其他 Playground 可以直接复用这些基础实现；末端目标通过五秒过渡平滑接入。

派生机器人网格与惯量统一保存在 `visualization/assets/Semi_MetalBrew_LV1/end_effectors`，由场景与遥操显示共用，来源哈希见其中的 `manifest.json`。更新原始模型后，可重新生成：

```bash
uv run --no-sync python -m playground_lite.scenarios.application_scenarios.basic_operation.resources.prepare_robot
```
