## Wuji Hand 2 灵巧手

- 仅用于挂载 wuji_hand2 的一侧。TCP 位于刚性手掌。左右掌均用右手系，+X 指向拇指，−Z 沿伸直的四指。右手掌心朝 +Y，左手掌心朝 −Y。
- p=robot.hand_pose("pinch",side=side,amount=.65) 返回 5×4 弧度矩阵，不执行动作。
  手型可选 open、relax、pinch、tripod、lateral、wrap、sphere、hook、point、fist。amount 从 0（伸直）到 1（默认完整手型）。
  可用 gap_m=.035 代替 amount，沿手型求解拇指与食指指尖标记点间距，实际物体净空需另行确认。三指抓取可用 robot.hand_pose("tripod",side=side,gap_m={"index":.035,"middle":.035})，沿手型路径求各指到拇指间距均不低于指定值的首个边界，用 g.gaps 核实各指。
  用 spread=0.2 调整张开幅度，或单指覆盖，如 index=dict(bend=.6,curl=.3,spread=-.1)、thumb=dict(oppose=.8,curl=.4)。bend、curl、oppose 范围 0–1，spread 范围 −1 到 1，负值朝拇指。
- g=robot.hand_geometry(side,p) 预测 .tips（基座系）、.local_tips（掌坐标系）、.palm、.palm_normal、.finger_direction 和 .gaps["index"] 等，距离单位为米。省略 p 使用实测角度。
- robot.hands(right=p,duration=.35) 可传 left= 或双手。用 frames=[dict(right=p,duration=.3),dict(left=L,right=R,duration=.4)] 编排时序。
  支持局部姿态 right={"index":.5,"thumb":[None,-.3,.25,.1]}。标量设置末两关节，None 或省略的关节保持不动。混装时分开发送夹爪和灵巧手动作。
- h=robot.hand(side) 返回 .angles、.effort（5×4 或 None）、.limits（5×4×2）、.tips（5×3 基座系米值或 None），不可用时查看 .error。
  指序为拇指、食指、中指、无名指、小指。关节依次为弯曲、侧展、近端和远端卷曲，拇指为 CMC 屈曲、外展、MCP、IP。
  负载和重力会使实测与预测偏离，精调时复测并按误差修正 gap_m。提起或交接松手前结合实测间距、负载和视觉确认支撑，effort 不等于接触力。
