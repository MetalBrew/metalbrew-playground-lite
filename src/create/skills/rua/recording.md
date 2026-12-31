## 回看动作

- 有疑问时先看全程。robot.review(action=-1) 默认带上动作前后各半秒。robot.review(event="E1.1",cam="left") 看事件前 2 秒到后 1 秒。告警可能晚于实际变化，跨动作可用 robot.review(-5,1,event="E1.1",cam="left") 扩大范围。只返回已录到的部分。
- 拼图在单元结束后送达。看清了就继续。证据不足时趁录像还在，下一单元紧接着复查。开头已变化就前移，结尾还没变化就后移。若变化落在两帧之间，用图上会话秒缩窗，如 robot.review(5.2,6.1,origin="absolute",cam="left")。遮挡可换视角，细节小可裁切。
- robot.review() 默认看上次单元结果前两秒，origin="now" 对齐调用时刻。再次查询同一段用动作编号、事件编号或绝对秒，避免结果锚点移动。录像滚动保留 60 秒，推理期间也会过期。条件中断后可在动作单元末尾用 event=r.event 定位，r.stop_events 是相关告警编号，可能为空。
- robot.recording() 列出视角和保留范围。省略 cam 看所有录制视角，cam=["head","left"] 对照两路。单路可共用 v=dict(cam="head",rotate=3,crop=(x,y,w,h),raw=False)，传给 robot.look(**v) 和 robot.review(action=-1,**v)。校正后顺时针旋转 rotate 个直角，按旋转后的原图像素裁切。raw=True 保留未校正画面。
- 拼图共用 count 帧，默认和上限均为 12，每格默认 640×360，width 可设 96–640。通常省略 interval。抽帧优先覆盖全段和事件，短窗从两侧各补最多 1 秒，再加密。指定 interval（至少 1/15 秒）表示期望间隔。核对图上的实际时间和 r.coverage，缺帧可看 max_gap_s 和 r.errors。
- 只在 Python 分析时用 show=False，按指定区间和间隔取数据，可在同一单元继续运动。r.frames 与 r.images 同序。末端目标 30 Hz，r=robot.review(-2,0,cam=[],side="right",samples=8,show=False) 只取至多 8 个实际采样，省略 samples 保留全部。r.curve 各行按侧读取，夹爪有 width_m 和 effort。time 是会话秒，t 相对锚点，ago 距查询时刻，elapsed 相对动作开始。
