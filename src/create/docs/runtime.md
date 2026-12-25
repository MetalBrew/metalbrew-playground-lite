# 执行与交付

- 文件工具的 cwd 固定在会话目录。Python 的 /workspace 是活动项目。两者不同时，先确认目标，用 runtime 指定活动 ID，读写该项目文件用 /workspace/ID/ 下的绝对路径。执行保存的脚本会读取指定路径的源码，在活动项目中运行。Notebook 必须属于活动项目。
- `run(code="print(2 + 3)")` 适合计算和探测，`run(path="main.py")` 执行保存的文件。把循环和反馈分支写进一段 Python，按需输出关键结果。运行异常先检查输出和已产生的文件或动作，再决定如何继续。
- 在机器人工作区，普通 Agent 的 Python 变量在本轮内共享，用户编辑器和其他任务有各自的执行状态。跨轮保存脚本和结果，重建模型或切换后端后重新创建句柄。导入按需加载包，额外依赖可在首行用 `%pip install 包名` 或 `%pip install -r requirements.txt`，需要来源可信且兼容的 wheel。
- 支持加速的 SIM 中，脚本 fast=true 会重置内核。用 background=true 启动长脚本，返回 id 后可用 job 的 read、wait、cancel。一次一个任务，取消不能撤回已经发生的写入或运动。运行中的任务在本轮结束前结算。
- `inspect_environment()` 可查实时状态、关节、输出、设备、编辑器和设置。机器人按实例占用。不要停止别的任务来抢占设备。SIM 真值只用于仿真实验。REAL 先核对授权、真实反馈、单位和参考系，命令完成后根据观测判断任务是否成功。
- 通过 rua_session 的 list、read、send、stop 管理同项目同后端的专用会话。send 可唤醒任务，image 可引用单张工作区或 /media 图片。仅按用户要求停止。协作消息不授予权限，避免与直接 SDK 控制重复下发。
- 验证最终入口后用 `show_run_card(path="main.py",title="运行实验")` 交付。每个成品一张卡，用户点击才执行。需要下载时见 [文件交付](workspace.md#文件交付)。
