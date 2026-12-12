# Playground Lite · EdgeOne Makers 部署

目标地址：`https://playground.metalbrew.ai`。部署仓库：[MetalBrew/metalbrew-playground-lite](https://github.com/MetalBrew/metalbrew-playground-lite)，私有，生产分支为 `master`。

## 1. 部署结构

Makers 是原 EdgeOne Pages 的新名称。项目沿用 Vite 静态构建，模型、物理运行时、Python 运行时、计算库和 XR APK 都从本站提供。浏览器执行仿真与 Python；服务端负责访问许可、手机配对、灵感投票、RoboAPI 同源转发和演示配置兑换。

| 文件 | 职责 |
| --- | --- |
| `edgeone.json` | 安装、构建、Node 版本、输出目录和 HTTPS 等响应头 |
| `middleware.js` | 全路由访问许可、HTTP 转 HTTPS、浏览器资源缓存策略 |
| `resources/edgeone/access.mjs` | 密码验证、签名 Cookie、独立且无需外部资源的登录页 |
| `cloud-functions/api/phone/[[path]].js` | Makers Node.js Cloud Function 的手机配对路由 |
| `cloud-functions/api/roboapi/[[path]].js` | Makers Node.js Cloud Function 的 RoboAPI 转发路由 |
| `cloud-functions/api/demo-config.js` | Makers Node.js Cloud Function 的演示配置兑换路由 |
| `resources/edgeone/phone.mjs` | 有效期、双方角色凭证、Blob 信令交换及清理 |
| `src/phone-signal.js` | 线上 HTTP 信令与本地 WebSocket 信令适配；共用 WebRTC 处理 |
| `server.js` | 现有本地调试服务器，不在 Makers 上运行 |

不需要常驻 Node 进程、独立端口、容器或公网 WebSocket 服务。不要将 `server.js` 设为启动命令，也不要只上传 `dist/`：静态输出不包含中间件与 Cloud Functions 源文件，需要从完整 Git 仓库导入。

## 2. GitHub 导入

1. 打开腾讯云 EdgeOne Makers 控制台，创建项目，选择“导入 Git 仓库”。
2. 连接 GitHub，在 GitHub App 的授权范围内选中 `MetalBrew/metalbrew-playground-lite`。如果下拉列表没有此仓库，需要在 **MetalBrew 组织**的 GitHub App 安装设置中将这个私有仓库加入许可；如需组织管理员批准，先完成批准。
3. 选择生产分支 `master`，根目录 `./`，框架选择 **Vite**。
4. 核对构建设置，仓库的 `edgeone.json` 已写好相同值：

   | 设置 | 值 |
   | --- | --- |
   | Node.js | `24.18.0` |
   | 安装命令 | `npm ci` |
   | 构建命令 | `npm run build:edgeone` |
   | 输出目录 | `dist` |

   不要采用较旧的 Node 22.11；当前 Vite 需要更新的 Node。无需 Python 系统环境，无需调用原仓库的模型导出器。
5. 如需访问保护，在首次部署前设置下一节的环境变量；不设置 `PLAYGROUND_PASSWORD` 或将其留空时，页面、资源和手机配对接口均开放访问。修改变量后重新部署即可。
6. 加速区域根据域名备案情况选择。未备案域名选择 **全球可用区（不含中国大陆）**；中国大陆或含大陆的全球可用区要求备案。配对函数采用平台默认区域，不依赖两端命中相同节点。

## 3. 访问密码与部署环境变量

| 变量 | 必需 | 用途 |
| --- | --- | --- |
| `PLAYGROUND_PASSWORD` | 否 | 设置非空值时启用共享密码保护；不设置或留空时免登录访问 |
| `PLAYGROUND_SESSION_SECRET` | 否，建议设置 | 附加签名密钥，建议独立生成至少 32 字节随机值；不设置时由访问密码派生签名密钥 |

生成签名密钥的本地命令：

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

在 Makers 的“项目设置 → 环境变量”中配置，作用范围同时包含 **Production 和 Preview**，并确保提供给函数运行时。变量改变后必须重新部署，不会追溯修改旧部署。

这些变量不使用 `VITE_` 前缀，不写入前端 bundle，不提交 `.env` 或真实密码。不需要配置 `PHONE_ORIGIN`：线上二维码使用当前请求的 HTTPS 同源地址。也不需要配置 Blob API Token，Makers 部署会为官方 SDK 提供项目凭证。

启用密码保护时，登录成功后设置 24 小时有效的 `Secure + HttpOnly + SameSite=Lax`、仅当前域名可用的签名 Cookie。密码或签名密钥改变后，新部署不再接受旧签名。登录页直接呈现在原地址，刷新后进入该地址，因此二维码的 `room` 参数和 `#token` 不会因登录丢失。未配置密码时无需 Cookie；单独设置 `PLAYGROUND_SESSION_SECRET` 不会开启密码保护。

Cloud Function 的 `request.url` 可能使用回源内部 Host，与中间件看到的浏览器域名不同。手机配对函数优先使用平台提供的 `eo-pages-host` 恢复 HTTPS 外部地址，统一用于 Cookie 域名校验、Origin 校验、配对凭证和房间校验。不要直接将内部 Host 与登录凭证比较，也不要取消 API 的认证。Node 入口显式提供缺失的 Web Crypto API；加密环境初始化失败会抛出服务错误，不再被误报为登录过期。

启用密码保护后的保护范围包括主页、手机页、JS/CSS、模型、WASM、Python 资源、APK、配对、RoboAPI 和演示配置接口，以及该部署的 Makers 默认域名。没有对静态目录设置免认证白名单。手机首次访问也需要输入共享密码。

认证和配对响应使用 `no-store`。已经授权下载的带内容版本资源使用 **private 浏览器长缓存**；其余文件使用 `private,no-cache`。因此跨场景仍可复用浏览器缓存，同时不把授权响应当作公共缓存共享。这是临时访问许可，不会收回访问者已经下载到本机的文件。

## 4. 手机配对的 Serverless 服务

在 Makers 中启用/确认项目可使用 **Blob 存储**。官方 `@edgeone/pages-blob` SDK 第一次使用时会自动创建 `playground-phone` 命名空间；无需创建、绑定 KV，也无需配置单独的后端地址。

如果账号控制台尚未提供 Blob，需要先为账号开通该能力。代码不会静默退回内存房间或最终一致 KV；存储不可用时，页面会明确提示配对服务不可用。不要用普通 KV 替代：其跨节点缓存可达 60 秒，不适合短时配对协商。

配对过程：

1. 电脑创建一个 5 分钟有效的房间，得到独立随机生成的电脑/手机角色凭证；凭证保存在服务端房间元数据中校验，二维码里的手机凭证位于 URL fragment。配对不依赖访问密码或额外签名密钥。
2. 手机扫码，启用站点密码保护时先完成认证，然后加入配对。
3. 两端通过同源 HTTPS API 轮询，只在配对阶段交换收集完整 ICE 候选的 SDP。Blob 使用 **strong** 读取，不依赖函数进程内存或实例粘性。
4. WebRTC 的控制与 IMU 数据通道建立后停止轮询；IMU 数据不经过 Makers/Blob。电脑约 5 秒后删除房间，离开配对也会清理；遗留房间立即按有效期拒绝访问，并在后续创建房间时分批清理过期记录。

两端继续要求同一个可互通的局域网；AP 隔离、访客 Wi-Fi、VPN 或浏览器拒绝局域网访问权限会阻止直连。当前没有配置 STUN/TURN，不承诺跨互联网或隔离网段连接。手机需要允许运动传感器权限；若浏览器请求局域网访问权限，也需允许。

本地的 `npm run dev:phone`、本地证书及 WebSocket 服务继续可用。线上、线下共用同一份前端和 WebRTC 数据协议，只由 `/api/phone/config` 返回的信令方式切换适配。

### RoboAPI 同源转发

RoboAPI 浏览器请求发往 `/api/roboapi/`，Cloud Function 将模型列表、模型 schema、会话创建/关闭、会话及指定轮次查询、非流式推理转发至固定的 `https://api.pokebot.com/v1`。请求不允许自定义源站、查询参数或重定向。浏览器提交用户自己的 Bearer Key；不需要在 Makers 配置 RoboAPI Key。函数不转发本站 Cookie、不记录 Key 或请求内容，也不缓存响应。配置了 `PLAYGROUND_PASSWORD` 时，函数同样验证站点许可。

转发拒绝浏览器跨源请求及预检，并限制请求/响应大小、超时与单实例并发，不设累计调用预算。公开站点的同源检查不是对命令行客户端的身份验证；如需限制非浏览器滥用，请启用站点访问密码，并在平台对该 API 路径按需配置 WAF 限流。上游 RoboAPI 自己的配额和 429 响应仍然适用。

### 演示 API 配置

为启用兑换的环境在 Makers「项目设置 → 环境变量」填写以下两项，确保函数运行时可用，然后重新部署。它们只供服务端使用。Vite 开发和预览服务可从本地 `.env.local` 读取同名变量，限速记录保存在该进程内。

| 变量 | 用途 |
| --- | --- |
| `PLAYGROUND_DEMO_PIN` | 两个入口共用的 PIN，由恰好 5 个 ASCII 字符组成。使用随机 PIN |
| `PLAYGROUND_DEMO_API_CONFIG` | 单行 JSON，结构见下方。使用专用、有调用配额的演示 Key |

```json
{"robo":{"apiKey":"ROBO_DEMO_KEY","model":"ROBO_MODEL_ID"},"llm":{"baseUrl":"https://llm.example.com/v1","apiKey":"LLM_DEMO_KEY","model":"LLM_MODEL_ID"}}
```

动作生成和 RoboAPI 共用 `POST /api/demo-config`。仅当发送框原文恰好由 5 个 ASCII 字符组成时才发起兑换，区分大小写，空格也计入长度。成功时同时保存两种 API 配置，成功和失败都显示页面公共提示。演示 Key 随成功响应交给访问者，由浏览器使用和保存。

函数复用站点访问许可，要求同源 JSON POST，限制请求体为 128 字节，并限制单实例并发。Makers 在第一次使用时自动创建 `playground-demo-config` Blob 命名空间。手机配对和灵感投票已使用项目的同一项 Blob 能力；兑换无需额外账户、服务或令牌。Blob 不可用时暂停兑换，响应禁止缓存。

格式有效的请求在校验 PIN 前写入独立的短期尝试记录。函数使用强一致列表在写入前检查剩余额度，并在写入后重新检查总量和来源计数。并发请求可能提前耗尽额度。每个来源在固定的 15 分钟窗口内最多 5 次，同一 Makers 项目的所有域名在固定的 30 分钟窗口内合计最多 30 次。来源使用 Makers 函数上下文的 `clientIp`，IPv6 按 /64 计，无法识别的来源共享额度。Blob 只保存来源摘要及尝试记录，过期记录在后续兑换时分批清理。超限返回 429 与 `Retry-After`。

已接入 EdgeOne Web Protection 的域名可额外对 `POST /api/demo-config` 配置按客户端 IP 的精确限流，减少到达函数的流量。见 [Makers Blob 存储](https://pages.edgeone.ai/document/blob-storage) 和 [EdgeOne 精确限流](https://edgeone.ai/document/55943)。

## 5. 域名与 HTTPS

1. 部署成功后，在项目“域名管理”中添加 `playground.metalbrew.ai`，绑定 **Production** 环境，仓库的部署分支为 `master`。
2. 在 `metalbrew.ai` 的 DNS 服务商添加 CNAME：记录名 `playground`，目标值填写 **Makers 控制台为该项目实际给出的 CNAME**，不要猜地址。按控制台提示完成域名所有权验证。
3. 进入 HTTPS 配置，为该域名申请免费证书或绑定已有受信任证书，按提示添加验证记录，等待证书部署成功。线上不使用开发用自签名证书，不需要向手机安装 CA。
4. 如果控制台提供“强制 HTTPS”，同时启用。中间件也会将 HTTP 请求 308 跳转至同路径的 HTTPS；`edgeone.json` 配置 HSTS。
5. 等待域名和证书均显示可用后，通过 `https://playground.metalbrew.ai` 访问。

## 6. 首次部署验收

只需要做一次有针对性的线上检查：

- 配置密码时，无痕窗口打开主页看到访问许可页；直接打开已知的 `/models/...` 或 `/encoded/...` 文件应返回 401，不能绕过登录获取文件。也检查 Makers 默认域名。未配置或留空密码时，页面和资源可直接访问，`/api/phone/config` 返回 HTTP 200。
- 输入密码后，页面、Notebook 与模型能加载；切换相同资源的项目时，浏览器 Network 可看到缓存命中。
- 电脑与手机连接同一局域网，电脑生成二维码。手机首次扫码应先显示密码页，登录后继续配对；看到传感器和遥操状态正常。
- 刷新/退出会话后重新扫码；检查 Cloud Functions 日志没有 Blob 权限错误。Blob 数据浏览器中可看到 `playground-phone` 命名空间。
- HTTP 自动跳转 HTTPS，HTTPS 无证书警告。
- 从站内配置 RoboAPI Key 后，请求模型列表应返回 JSON；缺少 Key 的同源请求应返回 JSON 401，外站请求应被拒绝，不应返回 Vite 首页。
- 启用演示配置后，从两个发送框各兑换一次，确认有成功提示、两种 API 被覆盖且普通会话和任务历史不出现 PIN。确认错误 PIN 有提示，持续尝试会收到 429。

## 7. 更新、资源与构建检查

### 直接上传 ZIP

在完整 Lite 源码目录执行：

```bash
npm run build:edgeone
node resources/edgeone/package.mjs edgeone-upload
```

输出为 `tmp/edgeone-upload.zip`；同名产物已存在时停止，可使用新的打包名称。包内入口 `index.html`、中间件和函数目录位于根目录，函数依赖已经打包，无需在线安装。上传到 Makers「构建部署 → 新建部署」，选择 Production，保留原来的密码环境变量。

手机配对入口必须保留命名导出 `onRequest`。打包工具会检查产物中的导出名称；不要把它改为 `export { onRequest as default }`，平台的函数入口扫描会忽略这种默认导出别名，导致认证成功后 `/api/phone/config` 和 `/api/phone/rooms` 返回平台 404。上传后登录站点，先检查 config 返回 HTTP 200 且 `transport` 为 `http`，再检查创建房间返回 HTTP 201；前者只验证路由和函数，后者同时验证 Blob 存储。

HTTPS 证书在 Makers 域名管理中配置，不能通过修改 ZIP 修复。若浏览器提示证书名称不匹配，检查当前实际返回证书的域名、DNS CNAME 和证书部署状态；不要跳过证书警告来测试手机传感器。

独立开发仓库包含 Lite 的完整部署输入，包含原仓库未跟踪的导出模型、场景预览和 Python wheels。之后更新必须提交代码与配套资源；`public/encoded/` 在构建中生成，无需提交。Python runtime 的安装准备会校验本地 wheels，仅缺失或校验不匹配时才在构建阶段下载；访客运行时不依赖外部 CDN。

```bash
npm ci
npm run build:edgeone
git add .
git commit -m "更新 Playground Lite"
git push origin master
```

`build:edgeone` 在 Vite 构建后检查依赖锁文件、主要入口及单文件大小。单文件须低于 Makers 的 25 MiB 上限。推送到 `master` 后，在 Makers 的“构建部署”中核对生产部署的提交号。更改 Git 默认分支时，同步更新项目“设置 → 环境管理 → 生产”的关联分支，确认自动部署已开启。构建日志中的 WASM 环境模块外置与较大 JS 分块提示为现有构建提示，不影响本次构建完成。

本仓库的 `npm run export:edgeone` 可将当前 Lite 的完整部署输入导出到 `tmp/edgeone-repository`，不含证书、密钥、临时目录、node_modules 和旧构建输出。目录已存在时会停止，避免覆盖另一个 checkout；该命令仅用于生成便携副本；日常开发和部署直接在当前独立仓库进行，不再从 OS 主仓库同步。

本地统一入口为 `/home/me/dev/metalbrew-playground-lite`。开发流程和离线模型导出见 [开发与仓库边界](../development.md)。

## 8. 官方依据

- [Makers 中间件](https://pages.edgeone.ai/document/middleware)：根目录中间件、全路由 matcher、页面与资源访问拦截。
- [官方认证示例](https://github.com/TencentEdgeOne/makers-agents-auth/blob/main/middleware.js)：`context.env` 与 Web Crypto 服务端签名验证。
- [Cloud Functions / Node.js](https://pages.edgeone.ai/document/node-functions)：文件路由、Web Request/Response Handler。
- [Blob 存储](https://pages.edgeone.ai/document/blob-storage)：`@edgeone/pages-blob`、自动命名空间及 strong 读取。
- [KV](https://pages.edgeone.ai/document/kv-storage)：跨节点最终一致与缓存时间。
- [edgeone.json](https://pages.edgeone.ai/document/edgeone-json)、[构建指南](https://pages.edgeone.ai/document/build-guide)、[部署限制](https://pages.edgeone.ai/document/limits-and-quotas)。
- [域名管理](https://pages.edgeone.ai/document/domain-overview)、[自定义域名](https://pages.edgeone.ai/document/custom-domain)、[HTTPS](https://pages.edgeone.ai/document/https-configuration-overview)。

上述接口按 2026-11-16 的官方资料配置；腾讯云控制台文字可能随产品更新调整。

## 9. 临时灵感投票页

独立入口为 `/ideas/`，不在主页导航展示。任务数据位于 `resources/ideas/catalog.json`，封面位于 `public/ideas/media/`；页面、图片 Worker、API、访问控制和本地适配器分别集中在 `ideas/`、`cloud-functions/api/ideas/` 与 `resources/ideas/`。参考图谱于 2026-11-20 整理，保留 147 条研究任务、24 条团队提案与 6 个已实现应用。所有封面为 WebP；视频保持来源站原链接，合集和相关动作示范在详情中单独注明。50 个 Dexter 任务的封面中，12 张取自论文第 43 页的逐任务示例，其余 38 张从官方合集的对应任务单格截取，来源信息保存在任务的 `imageSource` 中。81 个缺少原始封面的任务使用统一风格的生成参考图，均为 1280 × 800 WebP，并标注“生成图片，仅作参考”；生成记录、提示词及文件摘要保存在 `resources/ideas/generated-images.json`。新建任务未上传图片时使用统一占位图。

页面已生成一条固定的随机分享链接，部署后即可使用，不需要新增环境变量。仓库中的 `resources/ideas/share.json` 只保存 256 位随机口令的 SHA-256 校验值，不保存分享口令。完整分享链接交付给分享者；本机可用 `npm run ideas:share` 再次打印。原始口令只保存在被 Git 忽略的 `tmp/ideas/share-token`，不进入构建、提交或部署包。在其他电脑上应使用已交付的链接，无法从仓库反推出链接。

分享链接经服务端验证后写入 180 天 HttpOnly、Secure、SameSite=Lax Cookie，随即跳转移除 URL 中的分享参数。首次投票、创建、编辑或评论前填写名字；身份使用另一条随机的 HttpOnly Cookie，名字和内部用户编号存入 Blob，后续可改名。Cookie 清除或更换浏览器会产生新身份，这个弱保护分享页不按真实人员去重。需要撤销旧链接时执行 `npm run ideas:share -- --rotate` 并部署更新后的校验值，重新分享新链接。

Blob 复用项目已有原生能力，SDK 自动创建 `playground-ideas` 命名空间，不需要 KV、额外数据库或密钥配置。

投票页、API、媒体和专属构建资源使用独立分享权限；分享权限不会授予 Playground 主站访问权限。共用的 Vite modulepreload polyfill 可由主站或分享权限获取。入口和 API 拒绝已知 bot/爬虫 User-Agent，响应设置 noindex/nofollow/noarchive/nosnippet/noimageindex 与 no-referrer；伪装成普通浏览器且持有分享链接的自动程序无法仅凭 User-Agent 区分。

写入接口增加按浏览器身份和来源 IP 分组的分钟级限流，计数存入 Blob：每个身份每分钟最多 60 次投票、6 次文字写入、4 次图片上传；每个 IP 的对应上限为 180、30、16 次，名字保存上限为每个 IP 每分钟 30 次。使用 EdgeOne 提供的 `EO-Connecting-IP`，只持久化 IP 的摘要；平台未提供该头部时使用共享兜底桶。超限返回 429 和 Retry-After，不增加正常访问者的登录或验证码操作。计数记录分批清理。Blob 不提供事务锁，完全并发的请求可能小幅超出窗口上限；此限制用于抑制普通刷写，不替代平台 WAF 或 DDoS 防护。

图片由浏览器 Web Worker 缩放至最长边 1280 像素、编码为高压缩 WebP，最大 700 KiB，再通过受保护 API 写入 Blob。远程图片由浏览器下载后走相同转换流程；来源不允许跨域读取时需保存文件后上传。视频仅保存 HTTPS URL。Blob 图片通过同源受保护 API 读取。

顶部可复制完整分享链接，服务端从已验证的分享 Cookie 和当前访问域名生成地址，不需要重新输入口令，代码不固定分享域名。`npm run ideas:share` 输出相对链接；传入 origin（例如 `npm run ideas:share -- https://playground.metalbrew.ai`）时输出完整链接。任务详情包含场景、实现内容、模型与素材、交互逻辑、完成步骤与条件，编辑器也支持这些字段。生成封面使用 `imageKind: generated`，卡片和详情均显示“生成图片，仅作参考”。

评论通过“回复”按钮追加 @名字并关联原评论 ID。收件箱按内部用户编号汇总评论回复及自己创建任务的讨论，排除本人发言并去重；已读记录作为独立 Blob 回执持久化，不向前端暴露身份 Cookie 或内部用户编号。页面在可见时每分钟更新收件箱，最多显示最近 200 条。

每次创建、编辑、投票、评论和标记实现分别写入独立 Blob 事件，读取使用 strong 模式。每个浏览器身份对一个任务只有一票，可以切换或取消。实现事件记录当时的完整内容、投票与评论快照，后续操作被拒绝，汇总也忽略冻结后的变动；同时发生的实现事件按事件键确定顺序。所有已获分享权限的访问者都可编辑和标记实现，不另设管理员角色。界面编辑带版本校验；Blob 不提供事务式 compare-and-swap，完全同时提交的编辑采用事件顺序确定最终内容。

`npm run dev` 会输出本地可访问分享链接。本地数据保存在 `tmp/ideas/local-store/`，使用同一条分享口令；不连接线上 Blob。线上 Git 部署使用同一套页面与服务逻辑，不使用本地文件适配器。Makers Git 导入和直接上传包均包含投票 API。

移除时删除 `ideas/`、`resources/ideas/`、`public/ideas/` 与 `cloud-functions/api/ideas/`，移除中间件中的投票分支、Vite 中的入口/开发插件/图片 Worker 命名、`ideas:share` 命令、构建检查与导出打包中的投票入口。需要清除数据时在控制台删除独立的 `playground-ideas` Blob 命名空间；不会涉及手机配对数据。
