# 执行与交付

## 仿真 Worker

在线全局 Agent 和本地桥接共用 `run`，默认语言是 Python。空闲 SIM 支持 [JavaScript 运行环境](javascript.md)，包括实时 MuJoCo 对象、物理扩展及重置规则。例程面板操作见 [scene_command](scene.md#例程指令)。

## 工作区与 Python

- 文件工具的 cwd 固定在会话目录。Python 的 /workspace 映射到活动项目。线上全局会话随项目切换变为只读，回到对应项目后恢复发送。Local-Bridge 允许跨项目文件操作，执行上下文仍属于当前激活的项目。
- 工作区页面和执行器运行在独立的 iframe 沙箱与 Worker 中，默认禁止访问外部网络。例程代码不能直接调用宿主设置、聊天和桥接服务。Agent 的 `playground`、`web_fetch` 等是单独的宿主工具。REAL 使用独立执行器，通过受聊天权限约束的 SDK 路由操作设备。切换后端会丢弃旧内核。
- `run(code="print(2 + 3)")` 适合计算和探测，`run(path="main.py")` 执行保存的文件。把循环和反馈分支写进一段 Python，按需输出关键结果。运行异常先检查输出和已产生的文件或动作，再决定如何继续。
- 在机器人工作区，普通 Agent 的 Python 变量在本轮内共享，用户编辑器和其他任务有各自的执行状态。跨轮保存脚本和结果，重建模型或切换后端后重新创建句柄。按需导入打包提供的依赖。沙箱内不能依赖在线包索引或远程 wheel。
- 例程可交互后，后台缓存 Pyodide、标准库和 NumPy 等基础资源。节省流量模式按需下载。首次执行 Python 时初始化当前会话。性能模式关闭时，SIM 执行 Python 后会在后台准备一个仅含 MuJoCo、Pyodide、NumPy 和 SDK 源文件的全新 Worker，供下次重置或切换 SIM 例程使用。开启性能模式立即释放备用 Worker，保留当前会话和静态资源缓存。运行 Notebook 单元，或脚本显式导入 IPython、ipywidgets、matplotlib、调用 display 等时，按需加载完整内核。动态导入或封装在其他模块中的富输出可先显式导入 IPython。同一执行会话沿用原有变量与函数，升级内核不会重跑之前的代码。顶栏重置和项目切换会销毁解释器与后台任务，保留已写入工作区的文件。同一例程内未变化的渲染与首页可继续使用，详见[重置边界](scene.md#视觉扩展和重置)。
- Notebook 单元跟随 SIM 时钟进入工作姿态并执行轨迹。单机器人普通脚本可加速执行 SDK 运动。支持加速的 SIM 中，脚本 fast=true 会重置内核。用 background=true 启动长脚本，返回 id 后可用 job 的 read、wait、cancel。一次一个任务，取消不能撤回已经发生的写入或运动。运行中的任务在本轮结束前结算。
- `inspect_environment()` 可查实时状态、关节、输出、设备、编辑器和设置。机器人按实例占用。不要停止别的任务来抢占设备。SIM 真值只用于仿真实验。REAL 先核对授权、真实反馈、单位和参考系，命令完成后根据观测判断任务是否成功。
- 通过 rua_session 的 list、read、send、stop 管理同项目同后端已开启协作的专用会话。send 可唤醒任务，image 可引用单张工作区或 /media 图片。仅按用户要求停止。协作消息不授予权限，避免与直接 SDK 控制重复下发。
- 验证最终入口后用 `show_run_card(path="main.py",title="运行实验")` 交付。每个成品一张卡，用户点击才执行。需要下载时见 [文件交付](workspace.md#文件交付)。
