## 平行夹爪

- TCP 在两夹垫之间，指尖沿工具 +X 伸出。按物体在夹持方向上的厚度设置初始开度，两垫对准接触面后闭合。
- robot.gripper('open',side=side) 也可传 'close' 或开度（0–0.105 米）。.width_m 和 .effort 是指令结束时的实测值，缺测为 None，不代表夹爪已停稳。
