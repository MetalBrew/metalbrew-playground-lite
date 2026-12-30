- observe() 在 hands[side] 保留完整测量，摘要按指序给出各指峰值和拇指间距。
  robot.launch("hands",right=p,duration=.4) 异步执行。
- robot.preview_pose(joints,side=side,hand=p,cam=f) 可同时预览候选手形的五个指尖和掌心法向。
- 根据目标几何选择初始手型，结合实测指距、关节偏差和物体相对手的运动调整手型与接触位置。
- 分阶段双手策略用 `robot.launch("control",program,steps=预算)`，稍后用 `r=robot.join().result` 收取。生成器 `def program(obs):` 内用 `obs,last = yield "预形", "hands", dict(left=L,right=R,duration=.4)` 同步双手，恢复时复测，`return` 返回任务结果。可 `yield from` 组合阶段并用 `@skill` 保存函数。先锁定目标身份，接近后重测再闭合，试提后看物体是否随动；失败时返回阶段和原因，不盲目重放。检查 `r.reason`、`r.get("outcome")`、`r.stages`。
- `h=obs.hands.get(side)` 是该步实测，`h.gaps["index"]` 与 `robot.hand_geometry(side,p).gaps` 同单位，`h.pinch_center`、`h.tripod_center` 为基座系米值。缺臂反馈时几何可能为 None。`h.watch` 是最近监测，不是同步触觉；先看 age_ms、error、warnings。`opposition` 只列与拇指同时出现接触线索的指，不代表抓牢。
