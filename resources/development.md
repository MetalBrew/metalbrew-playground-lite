# 开发与仓库边界

## 唯一开发入口

Playground Lite 的源码仓库为 `MetalBrew/metalbrew-playground-lite`，本地目录为 `/home/me/dev/metalbrew-playground-lite`，部署分支为 `master`。它是开发仓库，不再是 OS 仓库的部署快照。所有 Lite 代码、SDK、Notebook、Studio、场景、模型、录制和文档只在这里修改，不在 `metalbrew_os_beta` 中重建 `playground_lite/`，不向主仓库同步 Lite 源码或资源。

浏览器运行、Vite 构建和 EdgeOne 部署只依赖本仓库。资源生成后的 `public/models/`、`public/scenes/`、`public/notebook/`、`public/python/` 和 `public/xr/` 是部署输入，随对应源码提交。`public/encoded/` 为自动生成的传输资源，不提交。依赖由 `package.json` 与 `package-lock.json` 一起锁定。

## 本地服务与部署

```bash
cd /home/me/dev/metalbrew-playground-lite
npm ci
npm run dev -- --host 0.0.0.0 --port 5173 --strictPort
```

另一个终端运行手机配对服务：

```bash
npm run dev:phone
```

本地证书、调试文件、录制源文件和日志放在 `tmp/`，不提交。HTTP 和 HTTPS 共用前端实现。线上域名、密码访问许可与配对函数见 [部署说明](edgeone/deployment.md)，SDK、Notebook 与 Studio 组织见 [开发规范](notebook-sdk.md)。

## 离线原生资源生成

`scenarios/` 保留原生场景与资源生成逻辑；部分离线工具仍需 OS 仓库的 `core`、`wbc`、`visualization` 和机器人源模型。它们是显式的离线输入，不是网站运行或部署依赖，不复制 OS 基础库，也不将 Lite 源码放回主仓库。

默认使用相邻 `../metalbrew_os_beta`，也可通过 `METALBREW_OS_ROOT` 指定。统一入口 `resources/native.py` 为离线模块提供 OS 依赖和 Lite 包路径，保留现有原生模块名；依赖使用 OS 已有的 uv 环境。更新 Lite 场景时修改本仓库的 `scenarios/` 和 `resources/`，仅在需要修改公共机器人模型时另行在 OS 仓库开展对应任务。

```bash
uv run --project ../metalbrew_os_beta --no-sync python resources/native.py resources.export --help
uv run --project ../metalbrew_os_beta --no-sync python resources/native.py resources.notebook_model
uv run --project ../metalbrew_os_beta --no-sync python resources/native.py scenarios.application_scenarios.parcel_sorting.parcel_sorting --help
```

不需要重新生成已有资源即可开发和部署。原生场景受 OS 基础库版本约束，资源更新前核对两边依赖和模型版本；导出后提交完整配套资源，不仅提交场景 JSON。XR App 源码继续由独立 `metalbrew_xr_teleop` 仓库维护，将 APK 输出目录显式指定为本仓库的 `public/xr/`。

## 实现与检查

遵循最小改动、单一实现和明确资源所有权；页面布局、过渡、加载、缓存和控制后端优先复用公共能力。实时路径避免文件 IO、重复初始化和无界分配。保留已有修改，不通过放宽约束、伪造反馈或吞掉异常掩盖错误。不添加无必要的代码注释和 README；Notebook 的教学注释按 SDK 规范执行。

Python 工具使用 `uv run --project ../metalbrew_os_beta --no-sync` 调用现有质量工具；检查范围是本 Lite 仓库，不修改 OS 环境或锁文件。`ruff.toml` 显式声明离线输入的模块归属，保留原导入分组，不改变检查规则：

```bash
uv run --project ../metalbrew_os_beta --no-sync ruff check .
uv run --project ../metalbrew_os_beta --no-sync ruff format --check .
uv run --project ../metalbrew_os_beta --no-sync ty check --extra-search-path src/python src/python src/scenes/A06_engraving/io.py src/scenes/A06_engraving/geometry.py
npm run build:edgeone
git diff --check
```

未经用户要求不编写或运行额外测试、不上传、不操作真机。上传前完成全仓库 Ruff/格式、SDK 类型检查和部署构建；说明实际检查结果及环境限制。普通修改检查受影响范围，避免重复运行全部 Notebook。提交使用中文，部署推送至 `origin/master`；私有凭据、证书、依赖目录和临时文件不得进入提交。

## Studio 调试

动作生成 Studio 的开发目录为 `src/studio/`、`src/scenes/D01_motion_generation/` 与 `resources/studio/`，规范及评估命令见 [SDK 与 Notebook 规范](notebook-sdk.md#12-studio-动作生成)。模型 API 由用户在网页显式配置，浏览器直接调用；不新增服务器代理，不将测试凭据写入源码、提示词、场景资源或 QA 记录。调试应运行产品同一 Harness 并检查生成源码、验证报告和实际播放，不能仅以聊天宣称完成或构建通过作为验收。
