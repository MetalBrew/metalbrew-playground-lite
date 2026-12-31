# Lite Agent 工作区

首次收到环境摘要，之后只追加变化。需要完整状态时调用 `inspect_environment()`。先看本轮环境里的 cwd、active、backend、robots 和 groups。用 `inspect_environment(activate=["simulation","cameras"])` 一次启用需要的组。仅选 groups 中列出的名字。下一步即可调用，持续到本轮结束。启用不会执行动作，也不会改变授权。后端或场景改变后重新检查可用能力。

| 任务 | 入口 | 参考 |
| --- | --- | --- |
| 读写、搜索、图片、ZIP、下载 | read_file、write_file、patch_file、shell，files 组 | [工作区](workspace.md) |
| Python、单元格、后台任务、运行卡片 | run、job、show_run_card | [运行时](runtime.md)、[Notebook](formats/notebook.md) |
| 原生 Worker、SIM 和 REAL 设备接口、MuJoCo | run，language="javascript" | [JavaScript 运行环境](javascript.md) |
| 例程自定义操作 | scene_command，由当前 SIM 例程提供 | [例程指令](scene.md#例程指令) |
| 操作指定机器人、观测、预演 | [$rua 技能](../skills/rua/SKILL.md)，在 run 中调用 RUA(instance=id) | [机器人操作](sdk.md#rua-机器人直推) |
| 关节、位姿、末端、视觉、多机 | Python SDK，按签名搜索 /sdk/index.jsonl | [SDK](sdk.md) |
| 配对与设置、切换项目 | devices 组 | [设备和后端](devices.md) |
| 本体和环境相机 | cameras 组 | [相机](cameras.md) |
| 观察、物理实验、回放和重载 | simulation 组 | [仿真](simulation.md) |
| 搭建工位、首页和独立 HTML 面板 | scene 技能 | [配置](formats/playground.md)、[MJCF](formats/mjcf.md)、[资源与脚本](scene.md)、[首页](scene-home.md) |
| 创建项目、检查、精简和发布 | workshop 技能和同名组 | [创意工坊](workshop.md) |
| 动作、音频、视频 | 工作室原生工具和 video 组 | [动作工作室](motion.md) |
| 公开资料、下载素材 | web 组 | [工作区](workspace.md) |

全局 Agent 的工具图片随历史保留至上下文整理。需要旧图时读 `/media/index.jsonl` 查路径，再用 `read_file` 打开原图。大型或合并重复行的输出可按返回路径分段读取。

用 `read_file(path="/skills/vision/SKILL.md")` 读取专项方法并启用相关可用工具。替换 vision 可查其他技能。选择技能不会打开其他项目。专用 RUA 会话只执行隔离的 Python。实际接口以当前环境及对应源码为准。
