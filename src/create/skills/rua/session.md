# RUA 技能 / Robot use (RUA)

用传感器观测判断现场状态并估计物体位姿。

## 状态与运动

- 三维坐标系均为右手系，X × Y = Z，正旋转遵循右手定则。基座系 +X 向前、+Y 向左、+Z 向上，位置用米。跨坐标系先变换到同一参考系。
- s=robot.state() 提供 .joints、.limits、.arms、.cameras 和可测时的 .at。
  按实际挂载和当前观测选择 side（默认 'right'）。a=s.arms[side] 是字典，a['tool'] 为工具，a.get('tcp') 为工具中心位姿 xyz,wxyz。
- 大幅移动前、连续预演失败或视野被手臂遮住时，全身检查可帮助判断可达性、奇异姿态和遮挡。p=robot.measure_pose() 用实测关节做 FK，p.landmarks 给出腰、头、双肩肘腕和可用的 TCP。传入部分关节角字典可试算候选姿态。
  自算轨迹时一次调用 p=robot.measure_pose(chain=side)，p.angles、p.axes、p.anchors 按 s.chains[side] 给出关节角、基座系转轴和轴上一点（米），无需逐轴扰动。空间受限时可比较收腕、改变肘位或腰向等姿态的净空，也可分段进退并核对实测 TCP。
  比较 p.near_limit_deg（余量不足 8°，负值表示越限）、p.arm_ratio（每臂雅可比最小/最大奇异值比，越接近零越难微调）和两肘、腕的位置。让肘保留弯曲和活动空间，避免腕翻转、腰扭到限位和遮挡。该检查只看指定姿态。
- robot.preview_pose(joints,side=side,cam="head") 在同一张标定图上叠加实测姿态（青色）和候选姿态（橙色），joints 可取预演返回的关节字典。cam 也可传已校正、配准或旋转的帧。用它比较投影与画面的相对位置。视角固定，深度、遮挡和路径碰撞需另行判断。
- robot.keyframes([[.5,pose1],[1.2,pose2]],dry_run=True) 从实测角平滑通过多组关节角字典（弧度），未指定关节沿用前帧。时间为相对起点的递增秒数，步长 .01，最多 120 帧、60 秒。比较 .ok 与 .duration，较长轨迹优先用 robot.launch("keyframes",frames)。预演的 .posture 看 largest_joint、max_delta_deg 和 near_limit_deg。
<!-- ik -->
- robot.write({joint_name:radians},duration=1.) 按完整关节名同步运动。robot.write_chain(angles,side=side,duration=1.) 按 s.chains[side] 顺序传角度，腰部在前。
  两者传 dry_run=True 只规划，检查 .ok、.duration，失败读 .why。可用 robot.launch("write_chain",angles,side=side,duration=2.) 异步执行。实际执行返回关节读数列表。预演和执行前均检查本机自碰撞，不含道具和其他机器人。
- s.time 为采样时间（秒）。s.joints[name] 按 [q,dq,tau] 读取关节位置（rad）、角速度（rad/s）和力矩（N·m），缺测项可能为空或省略。s.error_rad 为目标 s.targets[name] 减实测位置 q。结合连续采样判断运动状态，稳定后再修正残差。
  robot.home() 回到本轮首次 robot.state() 快照，需回位时先取快照再运动。用 robot.wait(seconds) 显式等待。
- 有 s.lift 时可用升降行程调整工作高度，双臂和手持物随基座移动。
  s.lift["height"] 和 s.lift["range"] 单位为米。robot.lift(height) 接受绝对行程并返回实测高度，移动后重新观测。
  静止目标的新基座高度为 old_z + old_height - measured_height，stationary_target_dz 表示相对上次采样的有符号变化量，不适用于手持物。
- 操作后用新观测核对结果，遮挡时换视角。放置后留意支撑、朝向和后续碰动。
- 重复微调可用 `robot.launch("control",policy,steps=3,cam="left")` 在后台闭环，稍后用 `r=robot.join().result` 收取。短循环可同步用 `r=control(policy,steps=3,cam="left")`。只读 `policy(obs,last)` 从新 `obs.views["left"]`、`obs.s` 与前次 `last.result`（首次 `last=None`）判断；目标丢失、反馈异常或已达标时返回 `None`，否则返回一个动作及参数，如 `("goto", {"by":delta,"side":"left"})`。不需要视觉时省略 cam。检查 `r.reason` 和实际结果，`limit` 只表示耗尽步数。

<!-- gripper -->
<!-- gripper_session -->
<!-- recording -->
<!-- watch_grip -->

<!-- wuji_hand2 -->
<!-- wuji_hand2_ik -->
<!-- wuji_hand2_session -->
<!-- hand_recording -->
<!-- watch_hand -->

## 观测与定位

- 有双轴头时用 robot.gaze('left')、robot.gaze('right') 或 robot.gaze('between') 按当前双手 FK 一次转头，随后 robot.look('head') 验证。可先 dry_run=True 检查 .ok 与 .aim_error_deg。手或腰移动后重新瞄准。也可用空闲腕相机从侧面观察执行侧。
- f=robot.camera('head') 取帧，相机名有 'head'、'left'、'right'。robot.look(f,grid=True,marks=[(x,y),('world',xyz,'goal')]) 显示标注。
  robot.look('all',tile=True) 按名称返回用于测量的帧。crop=(x,y,w,h) 同步调整内参。robot.image() 或 raw=True 读取原始 RGB。
- 帧数据按相机能力提供 f.rgb、f.depth（光轴深度，米）、f.K、f.rotation、f.position。二维像素 (u,v) 以左上角为原点，u 向右、v 向下，数组按 [v,u] 索引。原始帧先用 g=f.calibrated() 再读 g.K、投影或裁剪。外参使用收帧时估计的位姿。
  REAL 头部和双腕默认按各自的针孔内参校正。SIM 查看头部鱼眼边缘时对完整原帧调用 .calibrated(yaw=65) 或设 yaw=-65，此处 yaw 向右、pitch 向下为正（度），仅用于选择校正视角。其他鱼眼用 fisheye=True 并传实测 focal 和 distortion。
  校正会改变像素位置。robot.look(g,grid=True) 上的刻度对应 g 的像素，可直接用于 robot.to_world(g,xy)。细节不足时可在原帧上选取局部 robot.look(g,crop=box,resized=False)。裁剪帧的网格以选区左上角为原点。
- 无标记也可按轮廓、颜色和掩码跨视图识别。模糊时比较同一场景新帧的 f.crop(box).sharpness 或换视角，倒置用 f.rotated(2)。
  f,mask=robot.segment(f,at=xy) 用 SlimSAM 分割，可传 box= 或 exclude=[xy]。有深度时 robot.measure(robot.find(f,at=xy,tolerance=.008)) 返回可见中心、范围、顶部和 box_xy，查找还支持 box=(x,y,w,h)、mask= 或 horizontal=True。
- robot.to_world(f,xy) 使用深度、z=known_plane（观测点在基座系的高度，米）或 pair=(g,uv)。robot.to_pixel(xyz,f) 反向投影。投影与现场不符时先核实平面，用标记或不同视角的同名点三角定位后再规划。
  robot.tags(f,size=.024) 通过深度或 RGB 方形 PnP 将可见 ID 映射为 Pose（.position、.quaternion），size 为黑框边长（米）。
- robot.match(f,g,mask=mask) 返回两幅 RGB 图的匹配像素和距离，已标定的不同视角还返回三维坐标和重投影误差。光滑物体手动匹配同一特征。
  未知视场角时，用 robot.on_plane(pixels,base_xy,uv) 在局部平坦且无畸变的区域内用至少 4 对点映射，仅适用于该平面。已知内参时用至少 4 对点调用 f.registered(base_xyz,pixels)，另取独立点检查 f.project。
  robot.triangulate((f,uv),(g,vw)) 用同一静止特征返回 position、error_px、error_m、condition，有第三视角时检查重投影。robot.locate(local_xyz,(f,uvs),...) 拟合至少 4 个按序对应的特征点。

<!-- cad -->
