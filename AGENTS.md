# Playground Lite 开发规范

本仓库是 Playground Lite 的独立部署快照；前端、资源和服务端函数均在本仓库内。

- SDK 与 Notebook 修改遵循 [SDK 与 Notebook 规范](resources/notebook-sdk.md)。
- 部署与访问控制遵循 [EdgeOne 部署说明](resources/edgeone/deployment.md)。
- 保持本地 Vite/Node 调试与线上 Makers 共用前端。
- 页面、资源、API 均须经过全路由访问许可中间件，不得将密码放入 VITE_ 变量。
- 临时文件放 tmp/；不提交密钥、证书、.env、node_modules 或构建输出。
- public/models、场景导出、预览图及 public/python 是部署输入，更新资源时必须一同提交。
