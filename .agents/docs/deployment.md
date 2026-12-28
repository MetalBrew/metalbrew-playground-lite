# 部署与访问控制

[返回 AGENTS.md](../../AGENTS.md) · [本地运行和离线导出](repository.md#本地运行和离线导出)

## 仓库和构建

生产站点为 `playground.metalbrew.ai`，使用独立仓库 `MetalBrew/metalbrew-playground-lite` 的 `master`。
旧 `main` 已归档，停止同步。Makers 的生产环境应关联 `master` 并使用自动部署。
构建和 Node 版本以 [edgeone.json](../../edgeone.json) 为准，安装运行 `npm ci`，构建运行 `npm run build:edgeone`，产物目录为 `dist`。
Git 部署从完整仓库导入，包含根中间件和 Cloud Functions。浏览器从本站加载模型、WASM 和 Python，Makers 运行服务端函数。
本地 Node 调试入口为 [server.js](../../server.js)。

| 入口 | 职责 |
| --- | --- |
| [middleware.js](../../middleware.js)、[access.mjs](../../resources/edgeone/access.mjs) | 全路由访问许可、HTTPS、登录页、签名 Cookie 与缓存。 |
| [cloud-functions/api/](../../cloud-functions/api/) | 手机和真机配对、礼物码兑换和创意工坊。 |
| [resources/edgeone/](../../resources/edgeone/) | 服务端共享实现、开发适配、构建检查、ZIP 打包和源码副本导出。 |
| [package.json](../../package.json)、[vite.config.js](../../vite.config.js) | 公共构建、资源清单、按内容版本加载以及开发路由。 |

工作台的构建详情随静态产物发布，包含应用版本、构建模式、资源基路径、构建时间和提交编号。开发服务显示启动时间。新增字段须能随前端资产公开。

提交编号依次读取 `PLAYGROUND_BUILD_COMMIT`、`GITHUB_SHA`、构建目录的 Git HEAD 和源码包自带的提交号。
源码内的标记由 `git archive <commit>` 或 `npm run export:edgeone` 写入。收到的源码同时缺少 Git 元数据和有效 SHA 时，提交编号显示「未提供」。
在有本地改动的工作区构建时，Git HEAD 仍指向导出或构建所基于的提交。

GitHub App 的仓库权限须包含组织中的私有仓库。配置自定义域名时按 Makers 控制台给出的 CNAME 和所有权校验记录操作，绑定 Production 并部署匹配域名的证书。
加速区域按目标域名及实际备案条件在控制台配置。

## 访问许可

| 变量 | 用途 |
| --- | --- |
| `PLAYGROUND_PASSWORD` | 非空时启用站点共用密码。留空时不启用登录门槛。 |
| `PLAYGROUND_SESSION_SECRET` | 可选的独立 Cookie 签名密钥。配置访问保护时建议在服务器生成并存储独立随机值。 |
| `ADMIN_PASSWORD` | 统一管理礼物码和社区审核。与站点访问密码独立，未配置时禁用管理接口。 |
| `GIFT_STORAGE_KEY` | 礼物码存储密钥，使用 32 个随机字节的 64 位十六进制表示。每个部署环境独立保存。 |

在需要的 Production 和 Preview 环境设置[服务端变量](../../.env.example)，修改后重新部署。访问凭据和存储密钥禁止使用 `VITE_` 前缀、写入前端或提交到仓库。
变更管理员密码不会影响已配置的礼物码。请单独备份存储密钥，丢失或直接更换会导致旧记录无法读取。

本地 Agent 通过 `/bridge.md` 读取安装说明，从 `/bridge/bridge.mjs` 和 `/bridge/SKILL.md` 下载同一构建的两个文件。只有这三个路径公开 GET 和 HEAD。构建从工具包生成说明，填入文件摘要和 GitHub 备用链接的提交号。
密码许可覆盖页面、脚本、模型、WASM、Python、APK 和受保护 API，也覆盖对应部署的 Makers 默认域名。
登录保留原链接参数和手机配对 fragment，使用同域的 Secure、HttpOnly、SameSite=Lax 签名 Cookie。
内部回源域名与外部访问域名不同时，配对函数按平台提供的外部 Host 报头校验站点许可和 Origin。
认证、信令和兑换响应使用 `no-store`，受保护且带内容版本资源可在浏览器私有缓存，普通文件继续检查更新。

## 平台服务

- **手机配对。** 使用 Makers Blob 的强一致读取交换短期房间、独立角色凭证与 SDP/ICE。数据通道打开后停止轮询，IMU 和控制流走 WebRTC。
  局域网两端须互通，本站没有公共 STUN/TURN。线上二维码使用当前同源 HTTPS 地址，本地 WebSocket 适配按 [server.js](../../server.js) 配置。
- **真机配对。** 入口位于 [cloud-functions/api/sim2real/](../../cloud-functions/api/sim2real/)。
  与手机配对分开命名和授权，设备状态与动作流走网关 WebRTC，机上职责见 [设备手册](devices.md)。
- **管理后台。** 从「设置 → 通用 → 管理后台」在独立标签页打开 `/?admin`。登录后切换「礼物码」和「社区审核」。密码只在当前页面使用，完成操作后退出。
  Vite 本地开发设置 `ADMIN_PASSWORD` 后重启，使用内存存储和临时生成的存储密钥，重启会清空本地记录。

### 礼物码

1. 创建区分大小写的五位 ASCII 码。空格、控制字符可以写成 `\xNN`，后台复制会转义可能与聊天命令冲突的首字符。可在备注中记录分发用途，只有管理员可见。语言模型和语音密钥至少填一项。
   聚焦 HTTPS Base URL 时列出已有地址，也可直接输入新地址。留空模型名称会尝试从供应商获取模型。编辑时密钥默认遮盖，可查看或复制。清空并保存会移除该项，修改地址须重填对应密钥。
2. 分发量是累计可兑换的总次数，留空不限，填 0 暂停。修改上限保留成功计数，低于已兑换次数时停止发放。计数以服务端成功写入发放记录为准，网络中断或浏览器保存失败不会退回次数。删除礼物码会删除该码的记录。
3. 在聊天中单独发送五位 ASCII 码。仅当 Base URL、API Key、模型名至少一项缺失且本次页面访问尚未成功兑换时，前端才尝试验证。兑换成功的码不会发送给模型。未触发或兑换失败时原文按普通 Agent 草稿处理，缺少配置时保留草稿并打开模型设置。撤销或清空配置不重置本次访问的成功记录。开启「覆盖配置」会覆盖对应的浏览器持久配置。关闭时仅在当前页面临时覆盖，可在「设置 → 模型」撤销，刷新后恢复原配置。
   **兑换者始终可以查看和复制密钥。** 删除码、撤销临时配置或刷新页面都不能吊销已发出的密钥。请使用有独立额度的分发专用密钥，需要停用时到供应商处撤销。
4. [服务入口](../../cloud-functions/api/gifts.js) 接收同源 `POST /api/gifts`，兑换只提交 `{"code":"A1b2!"}`。
   校验站点许可，按来源每 15 分钟 5 次、全站每 30 分钟 30 次限制尝试次数。管理列表只返回配置摘要和备注。编辑单条记录时，管理员凭礼物码和当前版本读取密钥，不计入兑换次数。
   强一致 Blob `playground-gifts` 按码存储加密记录，同一码的变更串行写入，存储不可用时停止发放。
   运行 `node --test resources/gifts/*.test.mjs` 检查。

## 部署

经用户授权后执行上线。部署产物每个文件最多 25 MiB。

- Git 部署使用完整仓库。更换生产分支时同步 Makers Production 环境配置。
- 需要直接上传时，先在本地构建再打包。Makers 直接发布 ZIP 内已有的构建时间和提交号。
  打包脚本将静态入口、中间件和依赖已打包的函数置于 ZIP 根目录，产物为 `tmp/edgeone-upload.zip`。同名产物已存在时另取名称。直接上传使用 Production 环境及其访问配置。

```bash
npm run build:edgeone
node resources/edgeone/package.mjs edgeone-upload
```

- 手机函数入口保留命名导出 `onRequest`。
- `npm run export:edgeone` 生成 `tmp/edgeone-repository` 便携源码副本。目录已存在时停止。
  `public/encoded/`、构建、临时输出、凭据和证书不进入该副本。开发手册随源码导出。

平台入口规则和控制台以相应文档为参考。 [Makers 中间件](https://pages.edgeone.ai/document/middleware) ·
[Node Cloud Functions](https://pages.edgeone.ai/document/node-functions) ·
[Blob](https://pages.edgeone.ai/document/blob-storage) ·
[构建指南](https://pages.edgeone.ai/document/build-guide) ·
[构建配置](https://pages.edgeone.ai/document/edgeone-json) ·
[直接上传](https://pages.edgeone.ai/document/direct-upload) ·
[部署限制](https://pages.edgeone.ai/document/limits-and-quotas)

## MetalBrew WorkShop

通过管理后台的「社区审核」处理作品、评论和举报。避免在审核标签页运行任何投稿。

- `/api/workshop/*` 使用 Cloud Functions 和强一致 Blob 存储 metalbrew-workshop。Vite 开发时使用进程内存。
  服务端限制请求体、压缩包 4 MiB、展开 128 MiB、3000 项和封面 300000 字节，检查路径、敏感文件名、双语入口和同源写入，按 IP 摘要和会话限流。
  运行 `node --test resources/workshop/*.test.mjs` 校验。
- 待审文件只允许授权管理员通过检查接口读取。审核先看封面、作者、内容、许可、文件清单和代码。在审核面板按文件名查找并浏览源码。对其余文件在独立环境离线审查。
  检查联网、自动代码、材料授权、个人信息和机器人操作安全。驳回和下架需给作者理由，首次通过时间作为发布时间。评论和例程共用待审核、已发布、已驳回列表。
  评论审核通过后才公开，提交者在原标签页会话中可查看待审核和已驳回状态。管理员可移除评论并处理举报。
- 上线核对社区约定、版权、隐私与移除渠道是否满足实际运营地区要求。公开邮箱可选且不验证。管理码由作者保存，管理员不得索取。审核、格式检查与限流不保证脚本可信。按实际流量监测 Blob 容量、函数请求和待审积压。

### 工坊上线检查

审核页退出时离开当前文档，不持久化密码。详情每页最多返回 8 条可见评论。

发布前在实际 EdgeOne 站点核对接口限频、异常流量处置及日志，尤其是投稿、评论、管理入口和下载。仓库无法确认生产站点规则是否生效。需要挑战时优先在边缘按异常流量启用，确认 API 正常请求、匿名浏览和导入仍可用。
