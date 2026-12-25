# SIM 观察和实验

在可用时启用 simulation 组。先读 inspect_environment 的 simulation 和 robots。进入 REAL 后只使用实际设备反馈。

- `simulation(action="inspect")` 查看关节地址、qpos 和接触。save、restore 共用 key，reset 重置仿真，forward 设置 qpos。step 的 steps 是步数，stride 控制记录间隔，可对 body ID 施加世界系 force。返回轨迹时用 `replay(path="runs/trajectory.json")` 播放，结束后恢复。重编译后重新保存检查点。
- `observe(position=[1,0,1.4],target=[0,0,.7])` 使用独立视角，世界坐标以米计，Z 向上。可用 view 选视觉层相机，camera 选本体相机。可输出 depth、按 rgb 和 tolerance 找中心、用 pixel 求世界点或用 save 保存 PNG。工作室只使用独立视角。
- 修改世界、布局、脚本或配置前读 /skills/scene/SKILL.md 和 playground.json。附加几何可以先 preview 再 apply。成组修改完成后用 `scene(action="reload")`，等待返回后重新检查实例、接触、启动输出和画面。完整重载清空 Python 内存，保留本轮会话。修改失败时修复源文件再重载。
- 控制代码与评估分开。视觉策略使用真实可用的传感器输入，仿真状态可供独立评分。场景重载、应用物体和重置需要空闲的 SIM。
