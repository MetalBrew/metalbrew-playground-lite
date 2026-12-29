## 回看动作

- robot.review(action=-1) 展示最近动作的拼图和末端曲线。画面在单元结束后送达，之后的运动放在下一单元。只在 Python 内分析时传 show=False，直接返回数据，可在同一单元继续运动。
- 快速变化优先单路密采。比如 robot.review(-.4,.3,event="E1.1",cam="left",count=12) 覆盖事件前后约 0.7 秒，默认间隔可达 1/15 秒，尽量取全已有帧。短动作按起点向前留约 0.2 秒、终点后留约 0.2 秒。长动作先看全程，再按事件或帧时间缩窗复查。固定 interval=1/15 时，12 帧只跨约 0.73 秒，更长窗口可分段查看。
- 条件中断后可在同一单元按 event=r.event 回看，r.stop_events 记录相关告警编号，可能为空。只返回已录到的画面。robot.review() 默认取上次结果前两秒，origin="now" 取调用时刻，origin="absolute" 用会话秒。滚动保留 60 秒，推理期间也会过期，可在动作单元末尾查询。
- recording 列出视角。cam="left" 看单路，cam=["head","left"] 按列对齐。单路可共用 v=dict(cam="head",rotate=3,crop=(x,y,w,h),raw=False)，传给 robot.look(**v) 和 robot.review(action=-1,**v)。在校正后顺时针旋转 rotate 个直角，再按旋转后的原图像素裁剪。看原始广角用 raw=True。回看可先裁切再用 width=640 放大细节。
- 默认均匀抽帧。所有视角合计 count 最多 12 帧，interval 至少 1/15 秒，width 默认每格 384 像素，可调到 96–640。r.frames 与 r.images 同序。查看 r.coverage[相机名]，若 selected 远少于 frames，改用单路、缩短时段并省略 interval。若原始帧就少或 max_gap_s 较大，可换视角或扩大时段。robot.recording() 查各路保留范围，r.errors 说明缺失，r.truncated 表示截断。
- 末端目标 30 Hz。r=robot.review(-2,0,cam=[],side="right",samples=8,show=False) 只取至多 8 个实际采样，省略 samples 保留全部。r.curve 各行按侧读取，夹爪有 width_m 和 effort。time 是会话秒，t 相对锚点，ago 距查询时刻，elapsed 相对动作开始。可只打印关心的数值。
