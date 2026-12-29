## CAD 视觉定位

- robot.models() 列出可用形状的 ID、描述和对称轴，描述可为空。无初值时 r=robot.estimate(id,(f,mask))，可追加同一静止实例的其他标定视角 (g,other_mask)。逐帧检查 iou、depth_error_m。绕 symmetry 轴的角度可能不唯一。
  相邻帧小幅变化加 initial=r["pose"] 只做局部搜索。已有近似位姿时可直接用 r=robot.pose(f,id,position,quaternion) 做灰度边缘精修。
  检查 residual_px、shift_m、inlier_ratio 或用 robot.outline(g,id,r['pose'],show=True) 查看轮廓。robot.remember(name,id,r) 追加到本轮 robot.objects，旧位姿仅供追溯。
