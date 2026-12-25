---
name: lite-cleanup
description: Use before committing medium or large Playground Lite changes, or when asked to clean up a Lite change (大扫除). Review the actual commit scope, consolidate scene-owned code and resources, reuse shared UI and logic, and remove compatibility and redundancy.
---

# 大扫除

中大型改动提交前执行，例如新增例程、修改公共流程或重组跨模块实现。用户要求整理时也可执行。
先用 `git status --short`、`git diff` 和 `git diff --cached` 找出拟提交文件，再查实际调用方，保留其他工作。
阅读 [仓库规范](../../docs/repository.md)，按改动打开 [例程流程](../../docs/new-scene.md)、[公共索引](../../docs/shared-resources.md) 或根 [AGENTS.md](../../../AGENTS.md) 指向的专项资料。

## 就地整理

- 跟踪正常运行入口。从 catalog、UI、Worker、Notebook、导出工具或资源清单定位命名、导入和实际归属。单例程的辅助实现、模型、文案和依赖收回同 ID 目录。共享实现和资源按真实调用方合并。
- 复用现有模型、UI、动画、状态和业务流程，重复控件用配置列表。删除无实际作用的回调、重算、重复检查、缓存、等待、转发层、日志和死分支。状态和失败语义集中在负责的模块。
- 查找本次涉及的旧名字、旧 URL、API 别名及兼容分支。同步当前调用方，删除废弃实现，保留现行协议的错误处理、资源释放与必要输入校验。统一例程 ID、页面、Notebook、录制、导出和发布资源的命名与引用。
- 例程 UI 按新例程工作流组织右侧栏、简介和标签，复用公共控件与动效。真机安全冗余由机上逻辑负责。
- 清理本次产生的运行日志、临时截图和本地配置。临时文件可留 `tmp/`，不暂存凭据、证书、依赖或构建临时输出。保留部署所需的导出输入和无关工作区文件。
- 当架构发生改动时，彻底清理旧版实现，默认不兼容旧版接口、协议和资源。如有必要，宁愿按新接口重构整体框架和调用方，也不要保留旧版实现。
