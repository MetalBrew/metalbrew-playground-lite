- 重要夹取在闭爪前 robot.record('left') 录执行侧腕相机和同侧夹爪（右手换 right）。也可 robot.record('head',side='left') 或用空闲腕。试提或转移后在同一单元 robot.stop_recording() 冻结最近 10 秒，避免推理期间覆盖。仅一路，目标 30 Hz，60 秒自动停，新录制替换上次。
  r=robot.review(-2,0,origin='end',action=-1,interval=.2,count=12,width=256) 显示末次动作结束前两秒拼图和曲线。起止偏移用秒，origin 可选 start、end（按 robot.recording()['actions'] 索引，跳过预演）、latest（默认）、observe、previous（最近或上一次 observe）。最多 12 帧，间隔至少 1/30 秒，宽 96–320。按帧上实际时间比较物体相对指尖的位移与 r.curve 中 tcp_m、width_m、effort。无图、掉帧或被遮挡时换视角验证。
- 在同一 Python 单元内连续执行相关动作，用实测开度和负载决定下一步。出现异常时返回对应阶段和读数，依据新观测调整方案。
