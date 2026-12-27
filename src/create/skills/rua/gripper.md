## 平行夹爪

- TCP 在两夹垫中点。夹圆柱时让两垫面跨轴对准柱身中部，避开桌面，勿把顶部标记当抓取中心。张开至超过物宽并核实净空，对准后再闭合。
- robot.gripper('open',side=side) 也可传 'close' 或开度（0–0.105 米）。读取 .width_m、.effort 和 .jaw_state。reached 表示到位，stationary 可能接触或受阻，unconfirmed 表示未确认。
- 对比开度与物厚、负载与空载读数。未传 grip= 时观察 .delta_width_m 和 .delta_effort，间隙缩小且负载减弱可能打滑。短距离试提，确认物体跟随且开度稳定。打滑时先放低，在物体更深处重新对中再调整闭合量，遵守材料和力限值。
