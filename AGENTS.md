# Playground Lite 开发规范

本仓库是 Playground Lite 唯一的开发与部署仓库，位于 `/home/me/dev/metalbrew-playground-lite`。前端、SDK、场景、资源和服务端函数均在本仓库维护；不得在 OS 主仓库重建或提交 `playground_lite/`。

- SDK 与 Notebook 修改遵循 [SDK 与 Notebook 规范](resources/notebook-sdk.md)。
- 部署与访问控制遵循 [EdgeOne 部署说明](resources/edgeone/deployment.md)。
- 保持本地 Vite/Node 调试与线上 Makers 共用前端。
- 页面、资源、API 均须经过全路由访问许可中间件，不得将密码放入 VITE_ 变量。
- 临时文件放 tmp/；不提交密钥、证书、.env、node_modules 或构建输出。
- public/models、场景导出、预览图及 public/python 是部署输入，更新资源时必须一同提交。

- 开发流程遵循 [开发与仓库边界](resources/development.md)，修改前必须完整阅读。
- 逻辑设计与代码实现均优先复用仓库已有的公共实现，保持最小改动、清晰依赖和单一实现。没有明确的特殊要求时，使用同一套通用、可泛化的规则处理所有情况。不得为完成某个任务而硬编码流程或结果，也不得为个别场景、模型或输入增设特例。确有明确差异要求时，优先以数据或参数表达差异，由公共逻辑处理。
- 定位并修复问题的根因，不得用临时补丁、放宽约束、伪造反馈或吞掉异常来掩盖问题。
- 不添加代码注释或 README，Notebook 的教学注释按 SDK 规范执行。
- 不经用户要求不新增或运行测试、不上传、不操作真机；上传前完成全仓库静态检查和部署构建。
- 原生模型导出可显式只读使用相邻 `../metalbrew_os_beta` 的机器人基础库与模型；不通过软链接、复制整个 OS 仓库或将 Lite 放回 OS 仓库解决依赖。
