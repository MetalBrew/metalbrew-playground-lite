# 动作与视频

D01 和 D03 随活动工作室加载对应的 motion 指导。用 list_motions 查素材，show_motion 展示播放器卡片。工作室支持 Python 和 NumPy，使用相对路径读取 robot.json。实际播放由用户在播放器操作。

- D01 先核对当前关节表。用 measure_pose 检查空间姿态，analyze_video 提取参考，compose_music 和 synthesize_speech 生成声轨。按 list_motions 给出的路径查询当前引擎说明。deliver_motion 编译、验证并交付版本，通过后展示卡片。
- D03 备份原有 NPZ，用 run 精修，保留帧率、关节顺序、时长和骨架数据，再用 show_motion 复查。
- 普通项目也可启用 video 组，用 inspect_video 按秒抽帧。使用 prompt 时仅向用户选定的模型发送获准分析的素材。
