- robot.hand_pose 的手型可选 open、relax、pinch、tripod、lateral、wrap、sphere、hook、point、fist。amount 从 0（伸直）到 1（默认完整手型）。
  可用 gap_m=.035 代替 amount，沿手型求解拇指与食指指尖标记点间距，实际接触位置取决于指面几何。三指抓取可用 robot.hand_pose("tripod",side=side,gap_m={"index":.035,"middle":.035})，沿手型路径求各指到拇指间距均不低于指定值的首个边界，用 g.gaps 核实各指。
  用 spread=0.2 调整张开幅度，或单指覆盖，如 index=dict(bend=.6,curl=.3,spread=-.1)、thumb=dict(oppose=.8,curl=.4)。bend、curl、oppose 范围 0–1，spread 范围 −1 到 1，负值朝拇指。
- robot.hands 支持局部姿态 right={"index":.5,"thumb":[None,-.3,.25,.1]}。标量设置末两关节，None 或省略的关节保持不动。混装时分开发送夹爪和灵巧手动作。
- 指序为拇指、食指、中指、无名指、小指。关节依次为弯曲、侧展、近端和远端卷曲，拇指为 CMC 屈曲、外展、MCP、IP。
  负载和重力会使实测与预测偏离，精调时复测并按误差修正 gap_m。effort 表示关节负载，不能直接换算为接触力。
- observe() 在 hands[side] 保留完整测量，摘要按指序给出各指峰值和拇指间距。
  robot.launch("hands",right=p,duration=.4) 异步执行。
- robot.preview_pose(joints,side=side,hand=p,cam=f) 可同时预览候选手形的五个指尖和掌心法向。
- 根据目标几何选择初始手型，结合实测指距、关节偏差和物体相对手的运动调整手型与接触位置。
- 分阶段双手策略用 `robot.launch("control",program,steps=预算)`，稍后用 `r=robot.join().result` 收取。生成器 `def program(obs):` 内用 `obs,last = yield "预形", "hands", dict(left=L,right=R,duration=.4)` 同步双手，恢复时复测，`return` 返回任务结果。可 `yield from` 组合阶段并用 `@skill` 保存函数。先锁定目标身份，接近后重测再闭合，试提后看物体是否随动；失败时返回阶段和原因，不盲目重放。检查 `r.reason`、`r.get("outcome")`、`r.stages`。
- `h=obs.hands.get(side)` 是该步实测，`h.gaps["index"]` 与 `robot.hand_geometry(side,p).gaps` 同单位，`h.pinch_center`、`h.tripod_center` 为基座系米值。缺臂反馈时几何可能为 None。`h.watch` 是最近监测，不是同步触觉；先看 age_ms、error、warnings。`opposition` 只列与拇指同时出现接触线索的指，不代表抓牢。
