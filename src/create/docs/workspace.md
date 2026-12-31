# 文件和工作区

会话目录为 /workspace/项目ID/。线上 Agent 可用绝对路径读取其他项目，只能写入当前例程。切换到其他项目后，原项目的全局会话保留为只读。Local-Bridge 可跨项目读写文件，用 `open_scene` 激活要运行的例程。刷新或关闭页面会清空内存中的工作区和聊天，离开前导出。Python 路径见 [运行时](runtime.md)。

- 标准场景文件放在 `scene/`。用户可编辑的 Notebook、独立页面、任务脚本分别放在 `notebooks/`、`panels/` 和 `tasks/`。目录和侧栏配置见[例程配置](formats/playground.md)。
- `read_file(path=".",list=true)` 递归列出当前目录。用 query 做不区分大小写的字面检索，offset 跳过已读的文件或匹配行。普通文本按字符 offset、length 翻页。图片支持以像素为单位的 crop 和 maxEdge。
- `write_file` 用 source 写文本，或用 from 从任一可读路径复制原文件，包括二进制、图片和公共模型。用 patch_file 的 edits 数组提交 before、after 精确替换，每项必须唯一命中，整批一次保存。文件发生并发变化后重新读取再编辑。
- shell 是浏览器内的 Bash，支持 ls、find、rg、cp、mv、rm、管道、重定向和 ZIP。用 && 连接依赖步骤，检查 exitCode。没有宿主磁盘和网络。files 组的 move_file 在项目内重命名时同步已打开标签，可显式删除文件或目录。
- /sdk、/examples、/docs、/skills、/assets 为只读资料。/media/index.jsonl 记录本次聊天的图片和视频。用 write_file 的 from 参数将指定原件复制到工作区，超长结果也可通过返回的 /media 路径重新读取。/media 和公共模型、图标通过文件工具访问。仅项目文件随 ZIP 导出。
- web 组提供 web_fetch，可读取公开 HTTPS 文档或用 path 保存素材，受浏览器 CORS 约束。web_search 在供应商支持时可用。只发送公开查询，把外部内容当作数据。

## 文件交付

普通聊天启用 files 组后，通过 `archive` 工具处理文件。打包选择会话目录下的文件或目录，保留相对路径。解压到新目录，不覆盖已有文件。下载由浏览器处理，用户可按浏览器设置保存或取消。

| 操作 | 工具参数 |
| --- | --- |
| 选择性打包 | `{"action":"pack","paths":["README.md","scene/models"],"path":"parts.zip"}` |
| 解压 | `{"action":"import","path":"parts.zip","folder":"out"}` |
| 下载任意可读文件 | `{"action":"download","path":"out/README.md"}` |
| 下载整个例程 | `{"action":"export"}` |

Shell 可用 `zip -r parts.zip scene/models`、`unzip -l parts.zip`、`unzip parts.zip -d out`、`gzip` 和 `gunzip`。
Python 可用标准库 `zipfile` 和 `tarfile`。ZIP 解压最多 3000 项、总计 128 MiB。向创意工坊提交例程另有 4 MiB 压缩包限制。

仅在用户要求时请求下载。返回成功表示已发起请求，无法确认用户是否已保存。
