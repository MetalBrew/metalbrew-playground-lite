让运动、感知和推理重叠执行- goto 或 arc 用 hand=p 在运动中变换手型，双手同步用 goto(...,hands={"left":L,"right":R})。
  单臂 goto(xyz,side=side,hand=p,anchor="index_tip") 在转腕或屈指时规划指尖直线路径，linear=False 只约束终点。锚点支持 <finger>_tip、pinch_center、tripod_center，by= 相对当前锚点偏移。.anchor_ik_error_m 为规划残差，.get("anchor_at") 和 .get("anchor_error_m") 与 TCP 反馈分开读取。
