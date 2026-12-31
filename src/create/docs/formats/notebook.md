# Notebook 文件

将 .ipynb 放在 notebooks/，配套 Python 脚本放在 tasks/。使用 read_file 读取按行记录的 id、cell_type 和 source，按字符 offset 翻页。需要元数据或已有输出时指定 raw=true。write_file 接受整个 JSON 文本，cells 中每项为 code 或 markdown，source 为字符串或行数组。保留已有 ID、元数据和内容。

用 patch_file 一次提交一批 cells 操作。按数组顺序处理，每个 index 从 0 起算，插入时不传 index 则追加。返回的 ids 与操作顺序一致。任一操作失败整批不写入。

```json
{"path":"notebooks/lesson.ipynb","cells":[{"action":"edit","id":"intro","source":"测量关节角度"},{"action":"insert","index":1,"type":"code","source":"print(1)"},{"action":"move","id":"result","index":2},{"action":"delete","id":"draft"}]}
```

用 `run(path="notebooks/lesson.ipynb",cell="init")` 执行指定代码格。省略 cell 从头运行。一般会重建命名空间，遇到 # @skip_run_all 则保留会话并跳过该格。# @run_on_startup 仅用于轻量初始化，指令各自放在首条语句前的独立行。fast 和 background 用于普通脚本。

教学任务读取 /skills/notebook/SKILL.md。用短小的单元格交替展示原理、可改参数与可观察结果。把控制和判断留在可见代码中，纯计算可以放入项目模块。机器人例程按 __REAL__ 和 __SIM__ 选择后端，一般使用同步 SDK，首格初始化，后续格按需重跑。先检查 [SDK](../sdk.md) 和同语言 /examples 示例。
