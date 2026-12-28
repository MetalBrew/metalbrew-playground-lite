# RUA 技能 / Robot use (RUA)

只通过传感器感知，不读取场景内部状态。模型描述只提供型号、外观和尺寸等信息，不能据此判断位置或获得操作权限。
仿真首次使用时进入工作姿态，真机读取不接管控制。

## 状态与运动

- 真机和仿真的所有三维坐标系均为右手系，X × Y = Z，正旋转遵循右手定则。基座系 +X 向前、+Y 向左、+Z 向上，位置用米。跨坐标系先变换到同一参考系。
- s=robot.state() 提供 .joints、.limits、.arms、.cameras 和可测时的 .at。
  按实际挂载和当前观测选择 side（默认 'right'）。a=s.arms[side] 是字典，a['tool'] 为工具，a.get('tcp') 为工具中心位姿 xyz,wxyz。
- 大幅移动前、连续预演失败或视野被手臂遮住时，先做全身检查。p=robot.measure_pose() 用实测关节做 FK，p.landmarks 给出腰、头、双肩肘腕和可用的 TCP。传入部分关节角字典可试算候选姿态。
  比较 p.near_limit_deg（余量不足 8°，负值表示越限）、p.arm_ratio（每臂雅可比最小/最大奇异值比，越接近零越难微调）和两肘、腕的位置。让肘保留弯曲和活动空间，避免腕翻转、腰扭到限位和遮挡。该检查只看指定姿态。
- robot.keyframes([[.5,pose1],[1.2,pose2]],dry_run=True) 从实测角平滑通过多组关节角字典（弧度），未指定关节沿用前帧。时间为相对起点的递增秒数，步长 .01，最多 120 帧、60 秒。检查 .ok 后去掉 dry_run 执行。预演的 .posture 看 largest_joint、max_delta_deg 和 near_limit_deg。
<!-- keyik -->
- robot.write({joint_name:radians},duration=1.) 按完整关节名同步运动。robot.write_chain(angles,side=side,duration=1.) 按 s.chains[side] 顺序传角度，腰部在前。
  两者传 dry_run=True 只规划，先判断 .ok，失败读 .why。实际执行返回关节读数列表。预演和执行前均检查本机自碰撞，不含道具和其他机器人。
- s.time 为采样时间（秒）。s.joints[name] 按 [q,dq,tau] 读取关节位置（rad）、角速度（rad/s）和力矩（N·m），缺测项可能为空或省略。s.error_rad 为目标 s.targets[name] 减实测位置 q。结合连续采样判断运动状态，稳定后再修正残差。
  robot.home() 回到本轮首次 robot.state() 快照，需回位时先取快照再运动。用 robot.wait(seconds) 显式等待。
- 有 s.lift 时统筹接近、接触和撤离高度。伸臂或弯腰前先考虑升降行程，双臂和手持物随基座移动，先检查净空。
  s.lift["height"] 和 s.lift["range"] 单位为米。robot.lift(height) 接受绝对行程并返回实测高度，移动后重新观测。
  静止目标的新基座高度为 old_z + old_height - measured_height，stationary_target_dz 表示相对上次采样的有符号变化量，不适用于手持物。
- 搬运前辨认正反面、底面及支撑关系。松手并撤离后换视角确认位置、朝向、稳定性和原有成果，堆叠时逐层复核。反复失败时先查环境遮挡，换抓法或先做独立子任务。

<!-- gripper -->
<!-- gripper_session -->

<!-- wuji_hand2 -->
<!-- wuji_hand2_keyik -->
<!-- wuji_hand2_session -->

## 观测与定位

- 有双轴头时用 robot.gaze('left')、robot.gaze('right') 或 robot.gaze('between') 按当前双手 FK 一次转头，随后 robot.look('head') 验证。可先 dry_run=True 检查 .ok 与 .aim_error_deg。手或腰移动后重新瞄准。也可把空闲腕相机移到侧面看执行侧，先给夹持和撤手路径留空。
- f=robot.camera('head') 取帧，相机名有 'head'、'left'、'right'。robot.look(f,grid=True,marks=[(x,y),('world',xyz,'goal')]) 显示标注。
  robot.look('all',tile=True) 按名称返回原帧，在原帧上测量，勿用拼图。crop=(x,y,w,h) 同步调整内参。仿真支持 resolution=(w,h)、ev=stops。真机可用 robot.image() 或 raw=True 快速读取未校正 RGB。
- 帧含 f.rgb、f.depth（光轴深度，米）、f.K、f.rotation、f.position。二维像素 (u,v) 以左上角为原点，u 向右、v 向下，数组按 [v,u] 索引。真机无深度，g=views['head'].calibrated() 使用收帧时估计的位姿。
  查看头部边缘时对完整原帧调用 .calibrated(yaw=65) 或设 yaw=-65，此处 yaw 向右、pitch 向下为正（度），仅用于选择校正视角。其他鱼眼用 fisheye=True 并传实测 focal 和 distortion。
  校正会改变像素位置。缩小查看时用 h=g.resized(640)、robot.look(h,grid=True)，在 h 上选点并将 h 传给 to_world。保留 g 做全分辨率标记检测。裁剪后显示和几何计算也用同一帧。
- 无标记也可按轮廓、颜色和掩码跨视图识别。模糊时比较同一场景新帧的 f.crop(box).sharpness 或换视角，倒置用 f.rotated(2)。
  f,mask=robot.segment(f,at=xy) 用 SlimSAM 分割，可传 box= 或 exclude=[xy]。有深度时 robot.measure(robot.find(f,at=xy,tolerance=.008)) 返回可见中心、范围、顶部和 box_xy，查找还支持 box=(x,y,w,h)、mask= 或 horizontal=True。
- robot.to_world(f,xy) 使用深度、z=known_plane（观测点在基座系的高度，米）或 pair=(g,uv)。robot.to_pixel(xyz,f) 反向投影。投影与现场不符时先核实平面，用标记或不同视角的同名点三角定位后再规划。
  robot.tags(f,size=.024) 通过深度或 RGB 方形 PnP 将可见 ID 映射为 Pose（.position、.quaternion），size 为黑框边长（米）。
- robot.match(f,g,mask=mask) 返回两幅 RGB 图的匹配像素和距离，已标定的不同视角还返回三维坐标和重投影误差。光滑物体手动匹配同一特征。
  未知视场角时，用 robot.on_plane(pixels,base_xy,uv) 在局部平坦且无畸变的桌面上用至少 4 对点映射，仅适用于该平面。已知内参时用至少 4 对点调用 f.registered(base_xyz,pixels)，另取独立点检查 f.project。
  robot.triangulate((f,uv),(g,vw)) 用同一静止特征返回 position、error_px、error_m、condition，有第三视角时检查重投影。robot.locate(local_xyz,(f,uvs),...) 拟合至少 4 个按序对应的特征点。
- robot.models() 列出获准使用的形状，不代表现场物体。无初值时 r=robot.estimate(id,(f,mask))，可追加同一静止实例的其他标定视角 (g,other_mask)。逐帧检查 iou、depth_error_m。绕 symmetry 轴的角度可能不唯一。
  相邻帧小幅变化加 initial=r["pose"] 只做局部搜索。已有近似位姿时可直接用 r=robot.pose(f,id,position,quaternion) 做灰度边缘精修。
  检查 residual_px、shift_m、inlier_ratio 或用 robot.outline(g,id,r['pose'],show=True) 查看轮廓。robot.remember('cup-A',id,r) 追加到本轮 robot.objects，旧位姿仅供追溯。
