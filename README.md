# MetalBrew Playground Lite

在浏览器中运行机器人仿真、编辑场景和执行 Python。打开「探索」选择例程，或从「创意工坊」新建、导入项目。桌面左栏并排显示例程列表和说明。点击划线图钉可取消固定列表，再从「例程」弹窗点图钉恢复。
侧栏图标可将整个左栏收成简介卡片，点击卡片展开。

右栏提供「聊天」和「工作区」。支持遥操时，在顶栏选定机器人并打开「遥操」。有录制的例程可在同一菜单中点击「观看 VR 遥操演示」。启动遥操后，右栏会显示对应的控制面板。要查看腕部画面，请打开顶栏「相机」。
点击顶栏遥操按钮内的「结束」或面板底部的「结束遥操」即可退出。

桌面工作区可从顶栏「真机」或「机器人」连接设备。真机按本次访问的连接顺序编号，例如 `Robot(instance="R1")`。切换 SIM / REAL 会停止代码，请重新运行初始化格。
切回仿真会保留连接，断线后重连将获得新编号。动作生成和视频模仿共用 SDK 连接。详见[设备说明](.agents/docs/devices.md)。

「设置 → 通用」中的「节日装扮」默认开启，开关对所有例程即时生效，并保存在当前浏览器。

点击聊天顶部的「导出会话」，即可下载当前全局、仿真 RUA 或真机 RUA 会话的 ZIP，无需开启调试模式。运行中导出只包含当时已有的记录。文件含对话、附件、代码、工具结果、工作区变更和会话中的相机图像，分享前请检查。

「设置 → 通用」中的「Agent 调试模式」从下一轮额外记录模型请求、响应和流式片段。关闭开关会停止采集这些细节，不影响导出已记录的内容。只有开关保存在浏览器中。

解压后从 `session.json` 查看会话信息。`conversation/turns.json` 按轮次列出对话和用量，`recording` 标记模型调试记录为开启、部分或关闭。`context` 和压缩前的 `contexts` 指向 `conversation/messages.json` 的数组下标，`records` 列出该轮的分类文件。

- `api/` 分开存放请求、响应和流式片段。请求的 `body` 包含发给模型的系统指令、上下文和工具定义。
- `tools/` 存放工具调用和执行事件，`rua/` 存放 RUA 运行记录。分类文件按轮次编号，事件时间使用 Unix 毫秒。同一轮按 `id` 可还原顺序，`request` 和 `operation` 指向该轮起始事件的 `id`。
- `workspace/changes/` 存放各轮追踪到的文件变更。`media/` 存放图片、二进制附件、媒体索引和超长工具输出。`$media` 是相对 ZIP 根目录的文件路径。

**刷新前请导出 ZIP。** 本地项目和聊天只保留在当前页面内。导入第三方例程前请确认来源，项目可能包含可执行脚本。

## 本地启动

使用仓库锁文件安装依赖，安装和启动时会准备浏览器 Python 资源。

```sh
npm ci
npm run dev
```

打开终端给出的本地地址，默认端口为 5173。可用 `/?scene=B01_feedback&lang=zh` 直接查看 SDK 入门例程。SIM 无需真机，聊天需在设置中配置模型服务。

| 任务 | 入口 |
| --- | --- |
| 新建内置例程 | [新例程工作流](.agents/docs/new-scene.md) 和 [首页组件与样式](src/create/docs/scene-home.md) |
| 配置模型、执行器、脚本与遥操 | [例程工作区与运行时](.agents/docs/workspace-runtime-plan.md) |
| 导入 CAD、编辑网格、复用几何做仿真和定位 | [编辑和复用几何](.agents/docs/workspace-runtime-plan.md#编辑和复用几何) |
| 编写和运行 Python | [Notebook 与 SDK](.agents/docs/notebook-sdk.md) 和 [API 速查](src/create/docs/sdk.md) |
| 发布或审核作品 | [创意工坊](src/create/docs/workshop.md) 和 [部署说明](.agents/docs/deployment.md) |
| 维护前端和工具链 | [仓库目录](.agents/docs/repository.md) 和 [公共实现索引](.agents/docs/shared-resources.md) |

## 验证

- `npm test` 运行工作区、Agent、仿真状态、工坊和动作预设测试。
- `npm run build:edgeone` 构建网站并检查部署文件，`npm run preview` 在本机预览该构建。
- `npm run build:record` 单独构建 [XR 录制工具](.agents/docs/devices.md#xr-录制)，输出到 `tmp/recorder-dist/`。
