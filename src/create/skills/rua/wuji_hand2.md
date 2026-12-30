## Wuji Hand 2 灵巧手

- 仅用于挂载 wuji_hand2 的一侧。TCP 位于刚性手掌。左右掌均用右手系，+X 指向拇指，−Z 沿伸直的四指。右手掌心朝 +Y，左手掌心朝 −Y。
- p=robot.hand_pose("pinch",side=side,amount=.65) 返回 5×4 弧度矩阵，不执行动作。
- g=robot.hand_geometry(side,p) 预测 .tips（基座系）、.local_tips（掌坐标系）、.palm、.palm_normal、.finger_direction 和 .gaps["index"] 等，距离单位为米。省略 p 使用实测角度。
- robot.hands(right=p,duration=.35) 可传 left= 或双手。用 frames=[dict(right=p,duration=.3),dict(left=L,right=R,duration=.4)] 编排时序。
- h=robot.hand(side) 返回 .angles、.effort（5×4 或 None）、.limits（5×4×2）、.tips（5×3 基座系米值或 None），不可用时查看 .error。
