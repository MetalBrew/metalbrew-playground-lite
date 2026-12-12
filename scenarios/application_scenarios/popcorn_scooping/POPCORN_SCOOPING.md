# 爆米花铲取

把铲子伸进料斗，舀起一铲爆米花，移到纸盒上方，再慢慢倾倒。看起来是个日常小动作，机器人却要同时照顾工具姿态、移动路线和四处滚动的颗粒。

这个场景把操作对象从单个物体换成一堆颗粒，适合探索工具使用和散料搬运。装进纸盒多少、途中洒了多少，都能成为调整动作的直观反馈。

## 可以试试

- 改变铲入角度和深度，看看哪种姿态更容易舀起颗粒。
- 调整搬运时的铲子倾角，尽量把爆米花留在铲里。
- 尝试不同的倾倒高度和方向，观察纸盒中的装填计数。

默认由 MuJoCo 模拟 256 粒颗粒的重力与接触，双臂通过共用的 WBC 神经逆运动学直接更新关节位置。开发者可以用它尝试工具轨迹、容器摆放与装填策略，也可以选择 Warp 颗粒后端比较不同的仿真方式。

## 开始体验

在 Web Visor 中选择本场景，右夹爪已经装好铲子，可以直接拖动手腕控制柄练习舀取。先试着把一小铲运到纸盒上方，再旋转手腕倾倒。点击“重置爆米花”就能补回料堆，接着试下一种动作。

---

## 本地运行

从统一入口 `uv run --no-sync python -m playground.main` 选择本演示，或直接启动：

```bash
uv run --no-sync python -m playground_lite.scenarios.application_scenarios.popcorn_scooping.scene
```

`--free-scoop` 将铲子改为可自由抓取的物体，`--xr` 接入 XR 输入。添加 `--renderer mujoco` 使用本地窗口：以 Ctrl + 鼠标拖动目标，J / K 操作左右夹爪，H 张开，P 重置颗粒，O 重置物体，Backspace 重置场景，Space 暂停，F 切换相机，Q 退出。

## 颗粒后端与开发入口

默认 MuJoCo 路径使用 256 粒、每粒三个平移关节和球形碰撞体，保留颗粒对工具的接触反作用力；颗粒朝向固定，用于控制计算开销。

安装项目的 `popcorn` 可选依赖后，添加 `--particle-physics warp --particle-device cpu` 可启用 484 粒 Warp DEM。该实现由机器人与工具驱动颗粒，颗粒反作用力不反馈到机器人。两种后端共用场景、重置、回收与装填计数；默认运行只使用 MuJoCo。

`scene.py` 组合料斗、铲子、纸盒与颗粒后端。OBJ、PNG 和 MJCF 资源随仓库提供，来源、哈希与授权说明见 `assets/manifest.json`。离线舀取与倾倒检查位于 `resources/validation.py`：

```bash
uv run --no-sync python -m playground_lite.scenarios.application_scenarios.popcorn_scooping.resources.validation
```

添加 `--physics warp --device cpu` 检查 Warp 路径。
