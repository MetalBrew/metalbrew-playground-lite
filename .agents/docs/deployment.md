# 部署与访问控制

[返回 AGENTS.md](../../AGENTS.md) · [本地运行和离线导出](repository.md#本地运行和离线导出)

## 仓库和构建

生产站点为 `playground.metalbrew.ai`，使用独立仓库 `MetalBrew/metalbrew-playground-lite` 的 `master`。旧 `main` 已归档，停止同步。Makers 的生产环境应关联 `master` 并使用自动部署。构建和 Node 版本以 [edgeone.json](../../edgeone.json) 为准，安装运行 `npm ci`，构建运行 `npm run build:edgeone`，产物目录为 `dist`。Git 部署从完整仓库导入，包含根中间件和 Cloud Functions。浏览器从本站加载模型、WASM 和 Python，Makers 运行服务端函数。本地 Node 调试入口为 [server.js](../../server.js)。

| 入口 | 职责 |
| --- | --- |
| [middleware.js](../../middleware.js)、[access.mjs](../../resources/edgeone/access.mjs) | 全路由访问许可、HTTPS、登录页、签名 Cookie 与缓存。 |
| [cloud-functions/api/](../../cloud-functions/api/) | 手机和真机配对、RoboAPI 转发、演示配置兑换和灵感投票。 |
| [resources/edgeone/](../../resources/edgeone/) | 服务端共享实现、开发适配、构建检查、ZIP 打包和源码副本导出。 |
| [package.json](../../package.json)、[vite.config.js](../../vite.config.js) | 公共构建、资源清单、按内容版本加载以及开发路由。 |

工作台的构建详情随静态产物发布，包含应用版本、构建模式、资源基路径、构建时间和提交编号。开发服务显示启动时间。新增字段须能随前端资产公开。

提交编号依次读取 `PLAYGROUND_BUILD_COMMIT`、`GITHUB_SHA`、构建目录的 Git HEAD 和源码包自带的提交号。源码内的标记由 `git archive <commit>` 或 `npm run export:edgeone` 写入。收到的源码同时缺少 Git 元数据和有效 SHA 时，提交编号显示「未提供」。在有本地改动的工作区构建时，Git HEAD 仍指向导出或构建所基于的提交。

GitHub App 的仓库权限须包含组织中的私有仓库。配置自定义域名时按 Makers 控制台给出的 CNAME 和所有权校验记录操作，绑定 Production 并部署匹配域名的证书。加速区域按目标域名及实际备案条件在控制台配置。

## 访问许可

| 变量 | 用途 |
| --- | --- |
| `PLAYGROUND_PASSWORD` | 非空时启用站点共用密码。留空时不启用登录门槛。 |
| `PLAYGROUND_SESSION_SECRET` | 可选的独立 Cookie 签名密钥。配置访问保护时建议在服务器生成并存储独立随机值。 |
| `PLAYGROUND_DEMO_PIN`、`PLAYGROUND_DEMO_API_CONFIG` | 可选的演示配置兑换。PIN 使用五个 ASCII 字符，配置包含 `robo` 与 `llm` 项，由当前函数校验。演示 Key 使用专门的配额。 |

在需保护的 Production 和 Preview 设置服务端环境变量并重新部署。访问凭据和签名密钥从服务端读取，禁止使用 `VITE_`、写入前端和提交真实环境文件。兑换成功后演示 Key 会交给浏览器使用，服务端签名密钥仍留在服务端。演示配置的数据结构见 [.env.example](../../.env.example) 和 [函数入口](../../cloud-functions/api/demo-config.js)。

密码许可覆盖页面、脚本、模型、WASM、Python、APK 和受保护 API，也覆盖对应部署的 Makers 默认域名。登录保留原链接参数和手机配对 fragment，使用同域的 Secure、HttpOnly、SameSite=Lax 签名 Cookie。内部回源域名与外部访问域名不同时，配对函数按平台提供的外部 Host 报头校验站点许可和 Origin。认证、信令和兑换响应使用 `no-store`，受保护且带内容版本资源可在浏览器私有缓存，普通文件继续检查更新。灵感投票使用独立分享许可，权限边界由根中间件统一处理。

## 平台服务

- **手机配对。** 使用 Makers Blob 的强一致读取交换短期房间、独立角色凭证与 SDP/ICE。数据通道打开后停止轮询，IMU 和控制流走 WebRTC。局域网两端须互通，本站没有公共 STUN/TURN。线上二维码使用当前同源 HTTPS 地址，本地 WebSocket 适配按 [server.js](../../server.js) 配置。
- **真机配对。** 入口位于 [cloud-functions/api/sim2real/](../../cloud-functions/api/sim2real/)。与手机配对分开命名和授权，设备状态与动作流走网关 WebRTC，机上职责见 [设备手册](devices.md)。
- **RoboAPI。** 同源函数转发到配置固定的上游，用用户提供的 Bearer Key。转发保留站点许可、请求大小、接口范围和错误语义，不缓存响应、不记录 Key 或请求内容。
- **演示配置。** Create Agent（含动作生成）和 RoboAPI 共享 `/api/demo-config`，服务端校验站点许可、同源请求、PIN 和短期尝试额度。Blob 不可用时返回明确错误。演示配置与 Key 的客户端存储遵循相应创作模块。
- **灵感投票。** 独立入口 `/ideas/`。数据与封面分别位于 [resources/ideas/](../../resources/ideas/) 和 [public/ideas/](../../public/ideas/)。线上记录使用独立 Blob 命名空间，本地适配数据留 `tmp/ideas/local-store/`。分享口令只留本地忽略目录，仓库保存验证值。已存在的分享链接可通过 `npm run ideas:share` 获取，轮换用 `--rotate` 并部署新校验值。导入或 ZIP 部署都需要包含独立 API 和访问许可。

## 部署

经用户授权后执行上线。部署产物每个文件最多 25 MiB。

- Git 部署使用完整仓库。更换生产分支时同步 Makers Production 环境配置。
- 需要直接上传时，先在本地构建再打包。Makers 直接发布 ZIP 内已有的构建时间和提交号。打包脚本将静态入口、中间件和依赖已打包的函数置于 ZIP 根目录，产物为 `tmp/edgeone-upload.zip`。同名产物已存在时另取名称。直接上传使用 Production 环境及其访问配置。

```bash
npm run build:edgeone
node resources/edgeone/package.mjs edgeone-upload
```

- 手机函数入口保留命名导出 `onRequest`。
- `npm run export:edgeone` 生成 `tmp/edgeone-repository` 便携源码副本。目录已存在时停止。`public/encoded/`、构建、临时输出、凭据和证书不进入该副本。开发手册随源码导出。

平台入口规则和控制台以相应文档为参考。 [Makers 中间件](https://pages.edgeone.ai/document/middleware) · [Node Cloud Functions](https://pages.edgeone.ai/document/node-functions) · [Blob](https://pages.edgeone.ai/document/blob-storage) · [构建指南](https://pages.edgeone.ai/document/build-guide) · [构建配置](https://pages.edgeone.ai/document/edgeone-json) · [直接上传](https://pages.edgeone.ai/document/direct-upload) · [部署限制](https://pages.edgeone.ai/document/limits-and-quotas)
